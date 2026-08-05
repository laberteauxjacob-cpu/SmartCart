import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  InMemoryCatalogRepository,
  defaultCandidateProviders,
  productionCandidateProviders,
  seedCatalogForRequirements,
  type CatalogResolution,
  type ProductFamily,
  type ResolveCatalogRequirementsInput,
  type ResolveCatalogRequirementsOutput,
  type RetailerOffer,
  type StoreOfferObservation,
} from "@smartcart/catalog-core";
import type {
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  CartExecutionReport,
  CartProposal,
  ModelCartProposal,
  ProductCandidate,
} from "@smartcart/contracts";
import {
  RecipeManifestOutputSchema,
  type RecipeManifestOutput,
} from "@smartcart/recipe-core";
import { sessionReportContainsProhibitedData } from "@smartcart/platform-core";
import { SmartCartAgent, type SmartCartResponsesClient } from "../apps/server/src/agent/smartCartAgent.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import {
  FileBackedCatalogRepository,
  canonicalRequirementsFromManifest,
  createCatalogResolutionService,
  type CatalogResolutionService,
  type RecipeCatalogResolutionResult,
} from "../apps/server/src/catalog/catalogResolutionService.js";
import { ConversationStore, expandRecipeManifestBatchSearchInput, recordCatalogResolutionState, recordRecipeManifestOutput } from "../apps/server/src/sessions/conversationStore.js";
import type { ResponsesStepResult, ValidatedToolOutputForOpenAI } from "../apps/server/src/openai/openaiResponsesClient.js";
import { createApprovedCartPlan } from "../apps/server/src/security/approval.js";

const now = "2026-08-05T00:00:00.000Z";
const testConfig: SmartCartConfig = {
  openAiApiKey: "test-key",
  openAiModel: "gpt-test",
  port: 4317,
  allowedOrigin: "chrome-extension://test",
  approvalSecret: "catalog-live-integration-test-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

describe("catalog live workflow integration", () => {
  it("SmartCartAgent calls catalog resolution after recipe manifest creation and can propose from catalog candidates", async () => {
    const catalogService = new FreshManifestCatalogService();
    const client = new CatalogAwareRecipeClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: new ConversationStore(),
      responsesClientFactory: () => client,
      catalogResolutionService: catalogService,
    });

    const response = await agent.chat({
      message: "Plan hummus for a small party and build a Walmart proposal.",
      toolOutputs: [],
    });

    expect(catalogService.resolveRecipeManifestCalls).toBe(1);
    expect(client.catalogCandidateCount).toBeGreaterThan(0);
    expect(response.status).toBe("proposal_ready");
    expect(response.cartProposal?.proposalMode).toBe("recipe_manifest");
    expect(response.cartProposal?.items.length).toBe(client.catalogCandidateCount);
    expect(response.cartProposal?.items.every((item) => item.candidateId.startsWith("catalog-"))).toBe(true);
    expect(response.approvedPlan).toBeNull();
  });

  it("does not expand Walmart search requests for fresh catalog hits", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(3);
    recordRecipeManifestOutput(session, manifest, "turn-catalog-fresh");
    recordCatalogResolutionState(session, makeFreshResolutionResult(session.id, manifest));

    const expanded = expandRecipeManifestBatchSearchInput(session, {
      mode: "recipe_manifest",
      jobId: "job-1",
      manifestId: manifest.manifestId,
      requirementIds: manifest.ingredientRequirements.map((requirement) => requirement.requirementId),
      requests: [],
      refresh: false,
    });

    expect(expanded.requests).toHaveLength(0);
    expect(expanded.requirementIds).toEqual([]);
  });

  it("creates targeted revalidation work for stale known candidates", async () => {
    const manifest = makeManifest(1);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, {
        warmPercent: 1,
        now,
        stalePriceRequirementIds: new Set(["req-00"]),
      }),
    );
    const service = createCatalogResolutionService({ repository });

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-stale",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.browserWorkItems).toEqual([
      expect.objectContaining({
        requirementId: "req-00",
        workType: "targeted_revalidation",
      }),
    ]);
  });

  it("bounds cold live-search work for a 61-requirement manifest", async () => {
    const manifest = makeManifest(61);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-cold",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.browserWorkItems.filter((item) => item.workType === "live_search")).toHaveLength(13);
    expect(result.browserWorkItems).toHaveLength(13);
    expect(result.unresolvedRequirementIds).toHaveLength(48);
    expect(result.output.summary.liveSearches).toBe(0);
  });

  it("persists verified live-search observations and reuses them after repository reconstruction", async () => {
    const dir = await mkdtemp(join(tmpdir(), "smartcart-catalog-"));
    const catalogPath = join(dir, "catalog-v1.json");
    const manifest = makeManifest(1);
    const input = makeBatchInput(manifest);
    const output = makeBatchOutput(input);
    const first = createCatalogResolutionService({
      repository: new FileBackedCatalogRepository(catalogPath),
    });

    expect(await first.ingestBatchSearchOutput(input, output)).toBe(1);

    const second = createCatalogResolutionService({
      repository: new FileBackedCatalogRepository(catalogPath),
    });
    const result = await second.resolveRecipeManifest({
      conversationId: "conversation-second-run",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.catalogHits).toBe(1);
    expect(result.browserWorkItems).toHaveLength(0);
    expect(result.unresolvedRequirementIds).toHaveLength(0);
  });

  it("ingests already-satisfied existing-cart lines when exact package evidence is present", async () => {
    const manifest = makeManifest(1);
    const input = makeBatchInput(manifest);
    const output = makeAlreadySatisfiedBatchOutput(input);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });

    expect(await service.ingestBatchSearchOutput(input, output)).toBe(1);

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-existing-cart",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.householdHistoryHits).toBe(1);
    expect(result.browserWorkItems).toHaveLength(0);
  });

  it("ingests server-approved recipe proposal selections as household history", async () => {
    const manifest = makeManifest(1);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    const proposal = makeApprovedSelectionProposal(manifest);

    expect(
      await service.ingestApprovedProposalSelections(proposal, manifest, walmartStore("mesa", "pickup")),
    ).toBe(1);

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-approved-selection",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.householdHistoryHits).toBe(1);
    expect(result.output.resolutions[0]?.selectedOffer?.offerId).toBe("selected-alt-req-00");
  });

  it("ingests successful post-add cart verification through the signed execution-report boundary", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(1);
    recordRecipeManifestOutput(session, manifest, "turn-cart-report");
    const repository = new InMemoryCatalogRepository();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new CatalogAwareRecipeClient(),
      catalogResolutionService: createCatalogResolutionService({ repository }),
    });
    const proposal = makeApprovedSelectionProposal(manifest);
    const approvedPlan = createApprovedCartPlan(proposal, testConfig.approvalSecret, walmartStore("mesa", "pickup"));
    const report = makeSuccessfulCartExecutionReport(approvedPlan);

    const result = await agent.ingestCartExecutionReport({
      conversationId: session.id,
      approvedPlan,
      report,
    });

    expect(result.ingestedCount).toBe(1);
    const diagnostics = await repository.exportDiagnostics();
    expect(diagnostics.retailerOffers.map((offer) => offer.offerId)).toContain("selected-alt-req-00");
    expect(diagnostics.storeObservations).toHaveLength(1);
  });

  it("invalidates store and fulfillment observations without losing product identity", async () => {
    const manifest = makeManifest(1);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, { warmPercent: 1, now }),
    );
    const service = createCatalogResolutionService({ repository });

    const storeChanged = await service.resolveRecipeManifest({
      conversationId: "conversation-store-change",
      manifest,
      store: walmartStore("tempe", "pickup"),
      now: new Date(now),
    });
    const fulfillmentChanged = await service.resolveRecipeManifest({
      conversationId: "conversation-fulfillment-change",
      manifest,
      store: walmartStore("mesa", "delivery"),
      now: new Date(now),
    });

    expect(storeChanged.output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(storeChanged.output.resolutions[0]?.freshness.store).toBe("missing");
    expect(storeChanged.browserWorkItems[0]?.workType).toBe("targeted_revalidation");
    expect(fulfillmentChanged.output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(fulfillmentChanged.output.resolutions[0]?.freshness.availability).toBe("missing");
    expect(fulfillmentChanged.browserWorkItems[0]?.workType).toBe("targeted_revalidation");
  });

  it("keeps synthetic live providers out of production provider paths", () => {
    expect(productionCandidateProviders().map((provider) => provider.name)).not.toContain(
      "SyntheticLiveWalmartSearchProvider",
    );
    expect(defaultCandidateProviders().map((provider) => provider.name)).toContain(
      "SyntheticLiveWalmartSearchProvider",
    );
  });

  it("keeps warm 61-requirement integration work within the documented live-search budget", async () => {
    const manifest = makeManifest(61);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const service = createCatalogResolutionService({
      repository: new InMemoryCatalogRepository(
        seedCatalogForRequirements(requirements, { warmPercent: 0.9, now }),
      ),
    });

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-warm",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.catalogHits).toBe(54);
    expect(result.browserWorkItems.filter((item) => item.workType === "live_search")).toHaveLength(7);
    expect(result.browserWorkItems.filter((item) => item.workType === "live_search").length).toBeLessThanOrEqual(7);
  });

  it("session report includes the 61-item diagnostic fixture without prohibited fields", () => {
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: new ConversationStore(),
      responsesClientFactory: () => new CatalogAwareRecipeClient(),
      catalogResolutionService: new FreshManifestCatalogService(),
    });

    const report = agent.createSessionReport({
      conversationId: null,
      extensionBuildIdentity: {
        commit: "1814eee",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      backendBuildIdentity: {
        commit: "1814eee",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      batchJob: makeOwnerDiagnosticBatchSnapshot(),
      proposalStatus: "incomplete_review_required",
      executionStatus: null,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.readableSummary).toContain("22/61");
    expect(report.json.browserTelemetry?.totalAttempts).toBe(31);
    expect(report.json.browserTelemetry?.poisonedAttempts).toBe(9);
    expect(report.json.browserTelemetry?.retryCount).toBe(6);
    expect(report.json.browserTelemetry?.failedRequirements.map((entry) => entry.label)).toEqual([
      "Fresh basil",
      "Vegetarian gravy",
      "Mini dessert cups",
    ]);
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
    expect(sessionReportContainsProhibitedData(report)).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/cookie|token|secret|address|payment|raw html|<html/i);
  });
});

class CatalogAwareRecipeClient implements SmartCartResponsesClient {
  public catalogCandidateCount = 0;

  async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-manifest",
          toolName: "calculate_recipe_manifest",
          arguments: hummusModelManifestInput(),
          turnId,
          openAIResponseId: "resp-manifest",
        },
      ],
      cartProposal: null,
    };
  }

  async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    const manifest = RecipeManifestOutputSchema.parse(outputs[0]!.output);
    const candidates = manifest.catalogResolution?.catalogCandidates ?? [];
    this.catalogCandidateCount = candidates.length;
    const cartProposal: ModelCartProposal = {
      proposalMode: "recipe_manifest",
      manifestId: manifest.manifestId,
      summary: "Catalog-first recipe proposal.",
      budget: null,
      items: candidates.map((candidate) => ({
        requestId: candidate.requirementId.slice(0, 80),
        requestedItem:
          manifest.ingredientRequirements.find((requirement) => requirement.requirementId === candidate.requirementId)
            ?.displayName ?? candidate.requirementId,
        manifestId: manifest.manifestId,
        requirementId: candidate.requirementId,
        candidateId: candidate.candidateId,
        quantity: null,
        reason: "Catalog match.",
        confidence: "high",
        alternativeCandidateIds: [],
      })),
      estimatedSavingsNotes: [],
      warnings: [],
    };
    return {
      responseId: "resp-proposal",
      outputItems: [],
      assistantText: "I found catalog-backed products for review.",
      toolCalls: [],
      cartProposal,
    };
  }
}

class FreshManifestCatalogService implements CatalogResolutionService {
  readonly repository = new InMemoryCatalogRepository();
  readonly productionProviders = productionCandidateProviders();
  public resolveRecipeManifestCalls = 0;

  resolveCatalogRequirements(
    input: ResolveCatalogRequirementsInput,
  ): Promise<ResolveCatalogRequirementsOutput> {
    const manifest = makeManifest(input.requirements.length || 1);
    return Promise.resolve(makeFreshResolutionResult(input.conversationId, manifest).output);
  }

  async resolveRecipeManifest(input: {
    conversationId: string;
    manifest: RecipeManifestOutput;
  }): Promise<RecipeCatalogResolutionResult> {
    this.resolveRecipeManifestCalls += 1;
    return makeFreshResolutionResult(input.conversationId, input.manifest);
  }

  async ingestBatchSearchOutput(): Promise<number> {
    return 0;
  }

  async ingestRevalidationOutput(): Promise<number> {
    return 0;
  }

  async ingestApprovedProposalSelections(): Promise<number> {
    return 0;
  }

  async ingestCartExecutionReport(): Promise<number> {
    return 0;
  }

  exportSanitizedCatalog() {
    return this.repository.exportDiagnostics();
  }

  async clearCatalog(): Promise<void> {
    await this.repository.importDiagnostics({
      schemaVersion: "catalog-core.v1",
      productFamilies: [],
      retailerOffers: [],
      storeObservations: [],
      exportedAt: new Date(0).toISOString(),
    });
  }
}

function hummusModelManifestInput() {
  return {
    planningMetadata: {
      planId: "catalog-live-hummus",
      title: "Catalog live hummus",
      eventType: "party",
    },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 12, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: [
      {
        dishId: "hummus",
        name: "Hummus",
        recipeId: "hummus",
        demand: {
          mode: "fixed",
          target: { value: 12, unit: "serving" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ],
    recipes: [{ mode: "template", recipeId: "hummus", name: "Hummus", templateId: "hummus" }],
    pantryInventory: [],
    customIngredients: [],
  };
}

function makeManifest(count: number): RecipeManifestOutput {
  const requirementIds = Array.from({ length: count }, (_entry, index) => `req-${String(index).padStart(2, "0")}`);
  return RecipeManifestOutputSchema.parse({
    manifestId: `manifest-${count}`,
    sourceHash: "0".repeat(64),
    normalizedInputHash: "1".repeat(64),
    auditStatus: "passed",
    guestEquivalents: count,
    dishTargets: [],
    dishScaleFactors: {},
    recipeUsages: [],
    recipeScaleFactors: {},
    normalizedRecipePlan: [],
    perServingPlausibility: [],
    densityRegistry: [],
    ingredientRequirements: requirementIds.map((requirementId, index) => ({
      requirementId,
      ingredientId: `ingredient-${String(index).padStart(2, "0")}`,
      displayName: `Ingredient ${index}`,
      form: "standard",
      dimension: "count",
      requiredQuantity: { value: 1, unit: "each" },
      requiredQuantityDisplay: "1 each",
      pantryQuantityApplied: null,
      remainingQuantity: { value: 1, unit: "each" },
      remainingQuantityDisplay: "1 each",
      required: true,
      usedBy: ["Test dish"],
      contributingRecipes: ["Test recipe"],
      contributions: [],
      preferredSearchQuery: `Ingredient ${index}`,
      preferredPackageText: "1 count",
      confidence: "high",
      auditStatus: "passed",
      traceabilityPaths: [`Test dish -> Ingredient ${index}`],
    })),
    auditIssues: [],
    internalSearchBatchPlan: Array.from({ length: Math.ceil(count / 25) }, (_entry, index) => ({
      batchIndex: index,
      requirementIds: requirementIds.slice(index * 25, index * 25 + 25),
    })),
    zeroWriteActions: true,
    checkoutInvoked: false,
  });
}

function makeFreshResolutionResult(
  conversationId: string,
  manifest: RecipeManifestOutput,
): RecipeCatalogResolutionResult {
  const requirements = canonicalRequirementsFromManifest(manifest);
  const resolutions = requirements.map((requirement) => {
    const productFamily = productFamilyFor(requirement.requirementId, requirement.displayName);
    const offer = offerFor(requirement.requirementId, requirement.displayName, productFamily);
    const observation = observationFor(offer, "mesa", "pickup");
    return {
      requirementId: requirement.requirementId,
      status: "resolved",
      proposalState: "recently_observed",
      productFamily,
      selectedOffer: offer,
      alternatives: [
        {
          requirementId: requirement.requirementId,
          productFamily,
          offer,
          storeObservation: observation,
          source: "store_catalog",
          confidence: "high",
          verificationRequired: [],
          diagnostics: [],
          elapsedMs: 0,
        },
      ],
      source: "store_catalog",
      confidence: "high",
      freshness: {
        identity: "fresh",
        price: "fresh",
        availability: "fresh",
        store: "fresh",
        package: "fresh",
      },
      liveVerificationRequired: false,
      liveSearchRequired: false,
      unresolvedReason: null,
      diagnostics: [],
      elapsedMs: 0,
    } satisfies CatalogResolution;
  });
  return {
    manifestId: manifest.manifestId,
    catalogGeneration: 1,
    output: {
      conversationId,
      householdId: "local-household",
      manifestId: manifest.manifestId,
      status: "complete",
      resolutions,
      summary: {
        totalRequirements: requirements.length,
        catalogHits: requirements.length,
        householdHistoryHits: 0,
        storeCatalogHits: requirements.length,
        globalCatalogHits: 0,
        revalidations: 0,
        liveSearches: 0,
        unresolved: 0,
        liveSearchBudgetUsed: 0,
        liveSearchBudget: Math.max(10, Math.ceil(requirements.length * 0.2)),
        proposalConfidenceDistribution: {
          verified_live: 0,
          recently_observed: requirements.length,
          known_product_price_stale: 0,
          estimated_catalog_match: 0,
          unresolved: 0,
        },
        sourceCounts: {
          household_history: 0,
          store_catalog: requirements.length,
          global_catalog: 0,
          known_candidate_revalidation: 0,
          live_walmart_search: 0,
          estimated: 0,
          unresolved: 0,
        },
      },
      zeroWriteActions: true,
      checkoutInvoked: false,
      elapsedMs: 0,
    },
    canonicalRequirements: requirements,
    browserWorkItems: [],
    broadLiveSearchBudget: Math.max(10, Math.ceil(requirements.length * 0.2)),
    broadLiveSearchUsed: 0,
    unresolvedRequirementIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

function productFamilyFor(requirementId: string, displayName: string): ProductFamily {
  return {
    productFamilyId: `family-${requirementId}`,
    canonicalIngredientId: requirementId,
    displayName,
    productCategory: "count",
    requiredForm: "standard",
    compatiblePackageDimensions: ["count"],
    compatibleBrandNames: [],
    substitutionGroup: null,
    dietaryTags: [],
  };
}

function offerFor(
  requirementId: string,
  displayName: string,
  productFamily: ProductFamily,
): RetailerOffer {
  const itemId = `10${requirementId.replace(/\D/g, "").padStart(5, "0")}`;
  return {
    offerId: `catalog-${requirementId}`,
    retailerIdentity: {
      retailer: "walmart",
      itemId,
      productId: itemId,
      canonicalProductUrl: `https://www.walmart.com/ip/smartcart/${itemId}`,
    },
    title: `${displayName} catalog item`,
    brand: "Great Value",
    package: {
      displayText: "999 count",
      dimension: "count",
      amount: 999,
      unit: "each",
      unitsPerPackage: 1,
      variableWeight: false,
    },
    compatibleProductFamilyIds: [productFamily.productFamilyId],
    lastVerifiedIdentityAt: now,
    source: "store_catalog",
    sponsored: false,
  };
}

function observationFor(
  offer: RetailerOffer,
  storeKey: string,
  fulfillmentMode: "pickup" | "delivery",
): StoreOfferObservation {
  return {
    observationId: `obs-${offer.offerId}-${storeKey}-${fulfillmentMode}`,
    offerId: offer.offerId,
    store: { storeKey, visibleStoreId: "1234", label: "Mesa Supercenter" },
    fulfillmentMode,
    price: 4.99,
    availability: "in_stock",
    observedPackage: offer.package,
    observedAt: now,
    source: "store_catalog",
    schemaVersion: "catalog-core.v1",
  };
}

function makeBatchInput(manifest: RecipeManifestOutput): BatchSearchWalmartProductsInput {
  const requirement = manifest.ingredientRequirements[0]!;
  return {
    mode: "recipe_manifest",
    jobId: "job-ingest",
    manifestId: manifest.manifestId,
    requirementIds: [requirement.requirementId],
    requests: [
      {
        requestId: requirement.requirementId,
        query: requirement.preferredSearchQuery,
        ingredient: requirement.displayName,
        quantityNeededText: requirement.remainingQuantityDisplay,
        preferredPackageText: requirement.preferredPackageText,
        maximumCandidates: 5,
        required: true,
        mealUses: requirement.usedBy,
        manifestId: manifest.manifestId,
        requirementId: requirement.requirementId,
        recipeRequirement: {
          manifestId: manifest.manifestId,
          requirementId: requirement.requirementId,
          ingredientId: requirement.ingredientId,
          displayName: requirement.displayName,
          form: requirement.form,
          requiredQuantity: requirement.requiredQuantity,
          remainingQuantity: requirement.remainingQuantity,
          requiredQuantityDisplay: requirement.requiredQuantityDisplay,
          remainingQuantityDisplay: requirement.remainingQuantityDisplay,
          densityRegistry: [],
        },
      },
    ],
    refresh: false,
  };
}

function makeBatchOutput(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const request = input.requests[0]!;
  const candidate: ProductCandidate & { localScore: number; localScoreExplanation: string } = {
    candidateId: "live-req-00",
    itemId: "100000",
    title: "Ingredient 0 live result",
    brand: "Great Value",
    sizeText: "1 count",
    currentPrice: 1.23,
    unitPriceText: null,
    rating: null,
    reviewCount: null,
    sponsored: false,
    inStock: true,
    fulfillmentText: "pickup",
    productUrl: "https://www.walmart.com/ip/live/100000",
    addButtonVisible: false,
    localScore: 100,
    localScoreExplanation: "fixture",
  };
  return {
    jobId: input.jobId,
    batchId: "batch-ingest",
    status: "complete",
    results: [
      {
        requestId: request.requestId,
        query: request.query,
        status: "complete",
        candidates: [candidate],
        diagnosticCode: null,
        cacheHit: false,
        retryCount: 0,
      },
    ],
    completedCount: 1,
    failedCount: 0,
    candidateCount: 1,
    elapsedMs: 1000,
    internalSearchCount: 1,
    searchConcurrency: 1,
    cacheHitCount: 0,
    retryCount: 0,
    storeKey: "mesa",
    fulfillmentMode: "pickup",
    extensionSchemaVersion: "test",
    existingCartItems: [],
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function makeAlreadySatisfiedBatchOutput(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const request = input.requests[0]!;
  const line = {
    itemId: "100000",
    title: "Ingredient 0 live result, 1 count",
    quantity: 1,
    unitPrice: 1.23,
    lineTotal: 1.23,
    productUrl: "https://www.walmart.com/ip/live/100000",
  };
  return {
    ...makeBatchOutput(input),
    results: [
      {
        requestId: request.requestId,
        query: request.query,
        status: "already_satisfied",
        candidates: [],
        diagnosticCode: null,
        alreadySatisfiedBy: line,
        manifestCartCoverage: {
          requirementId: request.requirementId!,
          status: "fully_covered",
          matchedCartLines: [line],
          parsedExistingPackageContents: [packageDescriptor("cart-line-package")],
          existingPackageCount: 1,
          existingCoveredQuantity: { value: 1, unit: "each" },
          remainingQuantity: { value: 0, unit: "each" },
          existingCoveredQuantityDisplay: "1 each",
          remainingQuantityDisplay: "0 each",
          diagnosticCodes: [],
        },
        cacheHit: false,
        retryCount: 0,
      },
    ],
    existingCartItems: [line],
  };
}

function makeApprovedSelectionProposal(manifest: RecipeManifestOutput): CartProposal {
  const requirement = manifest.ingredientRequirements[0]!;
  return {
    proposalMode: "recipe_manifest",
    summary: "Approved catalog alternative.",
    budget: null,
    estimatedSubtotal: 2.5,
    manifestId: manifest.manifestId,
    recipePlanSummary: null,
    approvalEligible: true,
    quantityAwareWriteRequired: false,
    approvalBlockingIssues: [],
    expectedStore: walmartStore("mesa", "pickup"),
    items: [
      {
        requestId: requirement.requirementId,
        requestedItem: requirement.displayName,
        manifestId: manifest.manifestId,
        requirementId: requirement.requirementId,
        candidateId: "selected-alt-req-00",
        itemId: "100000",
        title: "Ingredient 0 selected alternative",
        brand: "Great Value",
        sizeText: "1 count",
        productUrl: "https://www.walmart.com/ip/live/100000",
        quantity: 1,
        unitPrice: 2.5,
        estimatedLineTotal: 2.5,
        reason: "Selected by the user from returned Walmart alternatives.",
        confidence: "high",
        availability: "pickup",
        alternatives: [],
        requiredQuantityDisplay: requirement.requiredQuantityDisplay,
        packageContents: packageDescriptor("selected-alt-req-00"),
        coverageStatus: "covered",
        approvalBlockingIssues: [],
        mathematicallyCovered: true,
        approvalEligible: true,
        currentWriterSupported: true,
        quantityAwareWriteRequired: false,
      },
    ],
    estimatedSavingsNotes: [],
    warnings: [],
  };
}

function makeSuccessfulCartExecutionReport(
  approvedPlan: ReturnType<typeof createApprovedCartPlan>,
): CartExecutionReport {
  const item = approvedPlan.items[0]!;
  return {
    planId: approvedPlan.planId,
    status: "completed",
    checkoutInvoked: false,
    results: [
      {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: 1,
        verifiedQuantity: 1,
        status: "added",
        message: "Verified cart delta. No repeat Add click or checkout.",
      },
    ],
    finalCart: {
      items: [
        {
          itemId: item.itemId,
          title: item.title,
          quantity: 1,
          unitPrice: item.unitPrice,
          lineTotal: item.unitPrice,
          productUrl: item.canonicalProductUrl,
        },
      ],
      subtotal: item.unitPrice,
      itemCount: 1,
      challengeDetected: false,
    },
    subtotalVerified: true,
    warnings: [],
  };
}

function packageDescriptor(packageId: string) {
  return {
    packageId,
    dimension: "count" as const,
    amountPerUnit: { value: 1, unit: "each" as const },
    unitsPerPackage: 1,
    totalContents: { value: 1, unit: "each" as const },
    displayText: "1 count",
    variableWeight: false,
    minimumContents: null,
    maximumContents: null,
    purchaseLimit: null,
    confidence: "high" as const,
    parseSource: "manual" as const,
  };
}

function walmartStore(storeKey: string, fulfillmentMode: "pickup" | "delivery") {
  return {
    fulfillmentMode,
    selectedStoreText: `${storeKey} Supercenter`,
    normalizedStoreKey: storeKey,
    visibleStoreId: "1234",
    selectedStoreConfirmed: true as const,
    detectionSource: "test",
    tabId: null,
    documentNonce: null,
    observedAt: now,
  };
}

function makeOwnerDiagnosticBatchSnapshot() {
  const requests = Array.from({ length: 25 }, (_entry, index) => ({
    requestId: `req-${String(index).padStart(2, "0")}`,
    query: `Ingredient ${index}`,
    ingredient:
      index === 22
        ? "Fresh basil"
        : index === 23
          ? "Vegetarian gravy"
          : index === 24
            ? "Mini dessert cups"
            : `Ingredient ${index}`,
  }));
  const requestAttempts = Object.fromEntries(
    requests.map((request, index) => [
      request.requestId,
      {
        totalAttempts: index >= 22 ? 3 : 1,
        lastDiagnosticCode: index >= 22 ? "SEARCH_NAVIGATION_FAILED" : null,
        terminal: index >= 22,
      },
    ]),
  );
  return {
    ok: true,
    status: "partial",
    elapsedMs: 28 * 60 * 1000,
    startedAt: now,
    updatedAt: now,
    overallTotalRequirements: 61,
    overallCompletedRequirements: 22,
    total: 25,
    completed: 22,
    failed: 3,
    internalSearchCount: 31,
    poisonedWorkerTabCount: 9,
    retryCount: 6,
    challengedRequestCount: 0,
    automaticCooldownCount: 0,
    manualResumeCount: 0,
    customerMessage: "No challenge detected. Three ingredients failed after retries.",
    diagnosticCode: "PARTIAL_TERMINAL_FAILURES",
    toolCall: {
      arguments: { requests },
    },
    terminalOutput: {
      results: requests.slice(22).map((request) => ({
        requestId: request.requestId,
        status: "failed",
        diagnosticCode: "SEARCH_NAVIGATION_FAILED",
      })),
    },
    requestAttempts,
    attemptTimings: requests.map((request) => ({
      requestId: request.requestId,
      totalMs: request.requestId >= "req-22" ? 45000 : 12000,
    })),
  };
}
