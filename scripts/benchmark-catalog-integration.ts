import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryCatalogRepository,
  seedCatalogForRequirements,
} from "@smartcart/catalog-core";
import type {
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  ProductCandidate,
} from "@smartcart/contracts";
import { RecipeManifestOutputSchema, type RecipeManifestOutput } from "@smartcart/recipe-core";
import {
  FileBackedCatalogRepository,
  canonicalRequirementsFromManifest,
  createCatalogResolutionService,
} from "../apps/server/src/catalog/catalogResolutionService.js";

const now = "2026-08-05T00:00:00.000Z";
const manifest = makeManifest(61);
const requirements = canonicalRequirementsFromManifest(manifest);
const startedAt = performance.now();

const warmRepository = new InMemoryCatalogRepository(
  seedCatalogForRequirements(requirements, {
    warmPercent: 0.9,
    now,
    stalePriceRequirementIds: new Set(["req-00", "req-01", "req-02", "req-03", "req-04"]),
  }),
);
const warmStart = performance.now();
const warm = await createCatalogResolutionService({ repository: warmRepository }).resolveRecipeManifest({
  conversationId: "benchmark-warm",
  manifest,
  store: walmartStore("mesa", "pickup"),
  now: new Date(now),
});

const coldStart = performance.now();
const cold = await createCatalogResolutionService({
  repository: new InMemoryCatalogRepository(),
}).resolveRecipeManifest({
  conversationId: "benchmark-cold",
  manifest,
  store: walmartStore("mesa", "pickup"),
  now: new Date(now),
});

const dir = await mkdtemp(join(tmpdir(), "smartcart-catalog-integration-"));
const catalogPath = join(dir, "catalog-v1.json");
const firstRun = createCatalogResolutionService({
  repository: new FileBackedCatalogRepository(catalogPath),
});
for (const requirement of manifest.ingredientRequirements.slice(0, 40)) {
  const batchInput = makeBatchInput(manifest, requirement.requirementId);
  await firstRun.ingestBatchSearchOutput(batchInput, makeBatchOutput(batchInput, requirement.requirementId));
}
const secondStart = performance.now();
const secondRun = createCatalogResolutionService({
  repository: new FileBackedCatalogRepository(catalogPath),
});
const second = await secondRun.resolveRecipeManifest({
  conversationId: "benchmark-second-run",
  manifest,
  store: walmartStore("mesa", "pickup"),
  now: new Date(now),
});

console.log(
  JSON.stringify(
    {
      benchmark: "catalog-integration",
      profiles: {
        warmIntegrated: summarize("warm 90% durable catalog", warm, performance.now() - warmStart),
        coldIntegrated: summarize("cold bounded browser work", cold, performance.now() - coldStart),
        secondRun: summarize("second run after durable observations", second, performance.now() - secondStart),
      },
      targets: {
        warmBroadLiveSearchesAtMost7:
          warm.browserWorkItems.filter((item) => item.workType === "live_search").length <= 7,
        coldDoesNotLaunch61Searches: cold.browserWorkItems.length < 61,
        coldUsesBudget13: cold.browserWorkItems.length === 13,
        secondRunHasMaterialCatalogReuse: second.output.summary.catalogHits >= 40,
      },
      zeroWriteActions: [warm, cold, second].every((result) => result.output.zeroWriteActions),
      checkoutInvoked: [warm, cold, second].some((result) => result.output.checkoutInvoked),
      elapsedCalculationTimeMs: round(performance.now() - startedAt),
      note: "This benchmark uses deterministic catalog fixtures and mocked observations; it does not claim real Walmart latency.",
    },
    null,
    2,
  ),
);

function summarize(label: string, result: Awaited<ReturnType<ReturnType<typeof createCatalogResolutionService>["resolveRecipeManifest"]>>, elapsedMs: number) {
  const targetedRevalidationCount = result.browserWorkItems.filter(
    (item) => item.workType === "targeted_revalidation",
  ).length;
  const broadLiveSearchCount = result.browserWorkItems.filter(
    (item) => item.workType === "live_search",
  ).length;
  return {
    label,
    pureResolverTimeMs: round(result.output.elapsedMs),
    elapsedMs: round(elapsedMs),
    totalRequirements: result.output.summary.totalRequirements,
    catalogHits: result.output.summary.catalogHits,
    catalogHitRate: round(result.output.summary.catalogHits / result.output.summary.totalRequirements),
    targetedRevalidationCount,
    broadLiveSearchCount,
    totalBrowserWorkCount: result.browserWorkItems.length,
    unresolvedCount: result.unresolvedRequirementIds.length,
    proposalState:
      result.unresolvedRequirementIds.length > 0 ? "incomplete_review_required" : result.output.status,
    liveSearchBudget: result.broadLiveSearchBudget,
    liveSearchBudgetUsed: result.broadLiveSearchUsed,
    zeroWriteActions: result.output.zeroWriteActions,
    checkoutInvoked: result.output.checkoutInvoked,
  };
}

function makeManifest(count: number): RecipeManifestOutput {
  const requirementIds = Array.from({ length: count }, (_entry, index) => `req-${String(index).padStart(2, "0")}`);
  return RecipeManifestOutputSchema.parse({
    manifestId: `benchmark-manifest-${count}`,
    sourceHash: "2".repeat(64),
    normalizedInputHash: "3".repeat(64),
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
      form: index % 7 === 0 ? "ambiguous" : "standard",
      dimension: "count",
      requiredQuantity: { value: 1, unit: "each" },
      requiredQuantityDisplay: "1 each",
      pantryQuantityApplied: null,
      remainingQuantity: { value: 1, unit: "each" },
      remainingQuantityDisplay: "1 each",
      required: true,
      usedBy: ["Benchmark dish"],
      contributingRecipes: ["Benchmark recipe"],
      contributions: [],
      preferredSearchQuery: `Ingredient ${index}`,
      preferredPackageText: "1 count",
      confidence: "high",
      auditStatus: "passed",
      traceabilityPaths: [`Benchmark dish -> Ingredient ${index}`],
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

function makeBatchInput(
  sourceManifest: RecipeManifestOutput,
  requirementId: string,
): BatchSearchWalmartProductsInput {
  const requirement = sourceManifest.ingredientRequirements.find((entry) => entry.requirementId === requirementId)!;
  return {
    mode: "recipe_manifest",
    jobId: `job-${requirementId}`,
    manifestId: sourceManifest.manifestId,
    requirementIds: [requirementId],
    requests: [
      {
        requestId: requirementId,
        query: requirement.preferredSearchQuery,
        ingredient: requirement.displayName,
        quantityNeededText: requirement.remainingQuantityDisplay,
        preferredPackageText: requirement.preferredPackageText,
        maximumCandidates: 5,
        required: true,
        mealUses: requirement.usedBy,
        manifestId: sourceManifest.manifestId,
        requirementId,
        recipeRequirement: {
          manifestId: sourceManifest.manifestId,
          requirementId,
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

function makeBatchOutput(
  input: BatchSearchWalmartProductsInput,
  requirementId: string,
): BatchSearchWalmartProductsOutput {
  const request = input.requests[0]!;
  const itemId = `20${requirementId.replace(/\D/g, "").padStart(5, "0")}`;
  const candidate: ProductCandidate & { localScore: number; localScoreExplanation: string } = {
    candidateId: `live-${requirementId}`,
    itemId,
    title: `${request.ingredient ?? request.query} live result`,
    brand: "Great Value",
    sizeText: "1 count",
    currentPrice: 1.5,
    unitPriceText: null,
    rating: null,
    reviewCount: null,
    sponsored: false,
    inStock: true,
    fulfillmentText: "pickup",
    productUrl: `https://www.walmart.com/ip/live/${itemId}`,
    addButtonVisible: false,
    localScore: 100,
    localScoreExplanation: "benchmark",
  };
  return {
    jobId: input.jobId,
    batchId: `batch-${requirementId}`,
    status: "complete",
    results: [
      {
        requestId: requirementId,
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
    extensionSchemaVersion: "benchmark",
    existingCartItems: [],
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function walmartStore(storeKey: string, fulfillmentMode: "pickup" | "delivery") {
  return {
    fulfillmentMode,
    selectedStoreText: `${storeKey} Supercenter`,
    normalizedStoreKey: storeKey,
    visibleStoreId: "1234",
    selectedStoreConfirmed: true as const,
    detectionSource: "benchmark",
    tabId: null,
    documentNonce: null,
    observedAt: now,
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
