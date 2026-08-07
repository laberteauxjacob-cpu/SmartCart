import {
  InMemoryCatalogRepository,
  productionCandidateProviders,
  type CatalogResolution,
  type ProductFamily,
  type ResolveCatalogRequirementsInput,
  type ResolveCatalogRequirementsOutput,
  type RetailerOffer,
  type StoreOfferObservation,
} from "@smartcart/catalog-core";
import {
  ModelMealPlanDraftSchema,
  RevalidateWalmartCandidatesInputSchema,
  parseBatchSearchExecutionInput,
  toCanonicalBatchSearchInput,
  type BatchSearchWalmartProductsInput,
  type BatchSearchWalmartProductsOutput,
  type MealPlanDraft,
  type ModelRecipeManifestInput,
  type ProductCandidate,
  type RevalidateWalmartCandidatesInput,
  type RevalidateWalmartCandidatesOutput,
  type RetailerContext,
  type ToolCall,
  type ToolOutput,
  type WalmartStoreSnapshot,
} from "@smartcart/contracts";
import { type RecipeManifestOutput } from "@smartcart/recipe-core";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import {
  canonicalRequirementsFromManifest,
  type CatalogResolutionService,
  type RecipeCatalogResolutionResult,
} from "../apps/server/src/catalog/catalogResolutionService.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import type {
  OpenAiToolSelection,
  ResponsesStepResult,
} from "../apps/server/src/openai/openaiResponsesClient.js";
import { ConversationStore } from "../apps/server/src/sessions/conversationStore.js";

const config: SmartCartConfig = {
  openAiApiKey: "benchmark-key",
  openAiModel: "benchmark-model",
  port: 4317,
  allowedOrigin: "chrome-extension://benchmark",
  approvalSecret: "benchmark-approved-meal-shopping-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

async function runBenchmark(): Promise<void> {
const startedAt = performance.now();
const mealPlan = makeMealPlan();
const manifestInput = makeBlockedManifestInput(mealPlan);
const store = new ConversationStore();
const mealPlanAgent = new SmartCartAgent(config, {
  conversationStore: store,
  responsesClientFactory: () => new MealPlanClient(mealPlan),
});
const mealPlanResponse = await mealPlanAgent.chat({
  message:
    "Plan three affordable dinners for two adults with leftovers. No fish, pork, or beans. I already have rice, oil, salt, pepper, and common spices. Keep the meals fairly easy and show me the meal plan before shopping.",
  toolOutputs: [],
});
const returnedDraft = mealPlanResponse.mealPlanDraft;
if (!returnedDraft) {
  throw new Error("Expected meal plan draft.");
}
await mealPlanAgent.approveMealPlan({
  conversationId: mealPlanResponse.conversationId,
  planId: returnedDraft.planId,
  version: returnedDraft.version,
  planHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
});

const catalogService = new BenchmarkCatalogService();
const agent = new SmartCartAgent(config, {
  conversationStore: store,
  responsesClientFactory: () => new ManifestClient(manifestInput),
  catalogResolutionService: catalogService,
});
const contextResponse = await agent.chat({
  conversationId: mealPlanResponse.conversationId,
  message: "Approve meals and build the proposal.",
  toolOutputs: [],
});
if (contextResponse.toolCalls[0]?.toolName !== "get_walmart_context") {
  throw new Error("Expected deterministic store-context request.");
}

const revalidationResponse = await agent.chat({
  conversationId: mealPlanResponse.conversationId,
  toolOutputs: [toolOutput(contextResponse.toolCalls[0], retailerContext())],
});
const revalidationCall = revalidationResponse.toolCalls[0];
if (revalidationCall?.toolName !== "revalidate_walmart_candidates") {
  throw new Error("Expected deterministic revalidation request.");
}
const revalidationInput = RevalidateWalmartCandidatesInputSchema.parse(revalidationCall.arguments);
const firstBatchResponse = await agent.chat({
  conversationId: mealPlanResponse.conversationId,
  toolOutputs: [toolOutput(revalidationCall, revalidationOutput(revalidationInput))],
});
const firstBatchCall = firstBatchResponse.toolCalls[0];
if (firstBatchCall?.toolName !== "batch_search_walmart_products") {
  throw new Error("Expected first broad-search tranche.");
}
const firstBatchInput = toCanonicalBatchSearchInput(
  parseBatchSearchExecutionInput(firstBatchCall.arguments),
);

const secondBatchResponse = await agent.chat({
  conversationId: mealPlanResponse.conversationId,
  toolOutputs: [toolOutput(firstBatchCall, batchOutput(firstBatchInput))],
});
const secondBatchCall = secondBatchResponse.toolCalls[0];
if (secondBatchCall?.toolName !== "batch_search_walmart_products") {
  throw new Error("Expected second broad-search tranche.");
}
const secondBatchInput = toCanonicalBatchSearchInput(
  parseBatchSearchExecutionInput(secondBatchCall.arguments),
);

const proposalResponse = await agent.chat({
  conversationId: mealPlanResponse.conversationId,
  toolOutputs: [toolOutput(secondBatchCall, batchOutput(secondBatchInput))],
});
const session = store.get(mealPlanResponse.conversationId);
const report = agent.createSessionReport({
  conversationId: mealPlanResponse.conversationId,
  extensionBuildIdentity: {
    commit: "benchmark",
    buildTime: "2026-08-06T00:00:00.000Z",
    extensionVersion: "0.1.1",
    buildMode: "benchmark",
  },
  backendBuildIdentity: {
    commit: "benchmark",
    buildTime: "2026-08-06T00:00:00.000Z",
    extensionVersion: "0.1.1",
    buildMode: "benchmark",
  },
  zeroWriteActions: true,
  checkoutInvoked: false,
});
const purchaseRequirements =
  session?.recipeManifest?.output.ingredientRequirements.filter(
    (requirement) => requirement.required && requirement.remainingQuantity.value > 0,
  ) ?? [];
const purchaseIngredientIds = purchaseRequirements.map((requirement) => requirement.ingredientId);

console.log(
  JSON.stringify(
    {
      benchmark: "approved-meal-shopping-pipeline",
      approvedMealCount: mealPlan.meals.length,
      approvedMealIds: mealPlan.meals.map((meal) => meal.mealId),
      manifestLifecycleStatus: report.json.manifestLifecycleStatus,
      manifestShoppingReady: report.json.manifestShoppingReady,
      manifestRepairAttempts: report.json.manifestRepairAttempts,
      manifestRepairSucceeded: report.json.manifestRepairSucceeded,
      approvedMealSemanticMatch: report.json.approvedMealSemanticMatch,
      pantryReconciliationPassed: report.json.pantryReconciliationPassed,
      pantryExcludedRequirementLabels: report.json.pantryExcludedRequirementLabels,
      purchaseRequirementCount: purchaseRequirements.length,
      turkeyPresent: purchaseIngredientIds.includes("custom:ground-turkey"),
      spinachPresent: purchaseIngredientIds.includes("custom:baby-spinach"),
      pantryRiceExcluded: !purchaseIngredientIds.includes("custom:rice"),
      pantryOilExcluded: !purchaseIngredientIds.includes("neutral-oil"),
      pantrySaltExcluded: !purchaseIngredientIds.includes("kosher-salt"),
      pantryPepperExcluded: !purchaseIngredientIds.includes("custom:black-pepper"),
      targetedRevalidationCount: revalidationInput.requests.length,
      broadSearchTrancheSizes: [firstBatchInput.requests.length, secondBatchInput.requests.length],
      broadSearchTotal: firstBatchInput.requests.length + secondBatchInput.requests.length,
      duplicateBroadSearches:
        new Set([
          ...firstBatchInput.requests.map((request) => request.requestId),
          ...secondBatchInput.requests.map((request) => request.requestId),
        ]).size !==
        firstBatchInput.requests.length + secondBatchInput.requests.length,
      proposalStatus: proposalResponse.status,
      proposalCreated: Boolean(proposalResponse.cartProposal),
      cartPreviewItemCount: proposalResponse.cartProposal?.items.length ?? 0,
      catalogResolutionStatus: report.json.catalogResolutionStatus,
      zeroWriteActions: true,
      checkoutInvoked: false,
      elapsedMs: Math.round(performance.now() - startedAt),
      note: "Deterministic mocked benchmark; no Walmart, cart, checkout, or OpenAI access.",
    },
    null,
    2,
  ),
);
}

class MealPlanClient {
  constructor(private readonly draft: MealPlanDraft) {}

  async runUserMessage(
    _turnId: string,
    _message: string,
    _previousResponseId: string | null,
    _toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-benchmark-meal-plan",
      outputItems: [],
      assistantText: "Review these meals first.",
      toolCalls: [],
      mealPlanDraft: ModelMealPlanDraftSchema.parse({
        title: this.draft.title,
        summary: this.draft.summary,
        servingContext: this.draft.servingContext,
        constraintsSummary: this.draft.constraintsSummary,
        meals: this.draft.meals.map((meal) => ({
          mealId: meal.mealId,
          title: meal.title,
          shortDescription: meal.shortDescription,
          mealType: meal.mealType,
          cuisine: meal.cuisine,
          servings: meal.servings,
          expectedLeftoverServings: meal.expectedLeftoverServings,
          estimatedPrepMinutes: meal.estimatedPrepMinutes,
          estimatedCookMinutes: meal.estimatedCookMinutes,
          difficulty: meal.difficulty,
          keyIngredients: meal.keyIngredients,
          dietaryTags: meal.dietaryTags,
          whyItFits: meal.whyItFits,
          recipeMode: meal.recipeMode,
          templateId: meal.templateId,
          replacesMealId: null,
          imageAltText: meal.imageAltText,
          visualDescription: meal.visualDescription,
        })),
      }),
      cartProposal: null,
      terminalMealPlanCallId: "call-benchmark-meal-plan",
      terminalMealPlanResponseId: "resp-benchmark-meal-plan",
    };
  }

  async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("No meal-plan tool outputs expected.");
  }
}

class ManifestClient {
  constructor(private readonly input: ModelRecipeManifestInput) {}

  async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-benchmark-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-benchmark-manifest",
          toolName: "calculate_recipe_manifest",
          arguments: this.input as unknown as Record<string, unknown>,
          turnId,
          openAIResponseId: "resp-benchmark-manifest",
        },
      ],
      cartProposal: null,
    };
  }

  async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("Deterministic scheduler should take over.");
  }
}

class BenchmarkCatalogService implements CatalogResolutionService {
  readonly repository = new InMemoryCatalogRepository();
  readonly productionProviders = productionCandidateProviders();
  readonly revalidated = new Set<string>();
  readonly searched = new Set<string>();
  private targeted: Set<string> | null = null;

  resolveCatalogRequirements(_input: ResolveCatalogRequirementsInput): Promise<ResolveCatalogRequirementsOutput> {
    throw new Error("Direct catalog resolution is not part of this benchmark.");
  }

  async resolveRecipeManifest(input: {
    conversationId: string;
    manifest: RecipeManifestOutput;
    broadLiveSearchBudget?: number;
    store: WalmartStoreSnapshot | null;
  }): Promise<RecipeCatalogResolutionResult> {
    return this.resolve(input.conversationId, input.manifest, input.store, input.broadLiveSearchBudget ?? 16);
  }

  async ingestBatchSearchOutput(input: BatchSearchWalmartProductsInput): Promise<number> {
    for (const request of input.requests) {
      this.searched.add(request.requestId);
    }
    return input.requests.length;
  }

  async ingestRevalidationOutput(input: RevalidateWalmartCandidatesInput): Promise<number> {
    for (const request of input.requests) {
      if (request.requirementId) {
        this.revalidated.add(request.requirementId);
      }
    }
    return input.requests.length;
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

  private resolve(
    conversationId: string,
    manifest: RecipeManifestOutput,
    store: WalmartStoreSnapshot | null,
    budget: number,
  ): RecipeCatalogResolutionResult {
    const requirements = canonicalRequirementsFromManifest(manifest);
    const targeted = this.targetedIds(requirements);
    const resolutions = requirements.map((requirement) => {
      const family = productFamily(requirement);
      const offer = offerFor(requirement, family);
      const observation = observationFor(offer, store?.normalizedStoreKey ?? "mesa");
      const isTargeted = targeted.has(requirement.requirementId);
      const fresh = this.revalidated.has(requirement.requirementId) || this.searched.has(requirement.requirementId);
      if (isTargeted || fresh) {
        return resolutionFor(requirement.requirementId, family, offer, observation, {
          source: this.searched.has(requirement.requirementId)
            ? "live_walmart_search"
            : "known_candidate_revalidation",
          fresh,
          liveVerificationRequired: isTargeted && !fresh,
          liveSearchRequired: false,
        });
      }
      return resolutionFor(requirement.requirementId, family, null, null, {
        source: "unresolved",
        fresh: false,
        liveVerificationRequired: false,
        liveSearchRequired: true,
      });
    });
    const browserWorkItems = resolutions
      .filter((resolution) => resolution.liveSearchRequired || resolution.liveVerificationRequired)
      .map((resolution) => {
        const requirement = requirements.find((entry) => entry.requirementId === resolution.requirementId)!;
        return {
          requirementId: requirement.requirementId,
          label: requirement.displayName,
          workType: resolution.liveVerificationRequired
            ? ("targeted_revalidation" as const)
            : ("live_search" as const),
          reason: resolution.liveVerificationRequired ? "refresh exact product" : "discover product",
          query: requirement.preferredSearchQuery ?? requirement.displayName,
          preferredPackageText: requirement.preferredPackageText ?? "",
          selectedCandidateId: resolution.selectedOffer?.offerId ?? null,
          itemId: resolution.selectedOffer?.retailerIdentity.itemId ?? null,
          canonicalProductUrl: resolution.selectedOffer?.retailerIdentity.canonicalProductUrl ?? null,
        };
      });
    const unresolved = browserWorkItems.length;
    return {
      manifestId: manifest.manifestId,
      catalogGeneration: this.revalidated.size + this.searched.size + 1,
      output: {
        conversationId,
        householdId: "local-household",
        manifestId: manifest.manifestId,
        status: unresolved > 0 ? "complete_with_estimates" : "complete",
        resolutions,
        summary: {
          totalRequirements: requirements.length,
          catalogHits: requirements.length - unresolved,
          householdHistoryHits: 0,
          storeCatalogHits: 0,
          globalCatalogHits: 0,
          revalidations: this.revalidated.size,
          liveSearches: this.searched.size,
          unresolved,
          liveSearchBudgetUsed: this.searched.size,
          liveSearchBudget: budget,
          proposalConfidenceDistribution: {
            verified_live: 0,
            recently_observed: requirements.length - unresolved,
            known_product_price_stale: 0,
            estimated_catalog_match: 0,
            unresolved,
          },
          sourceCounts: {
            household_history: 0,
            store_catalog: 0,
            global_catalog: 0,
            known_candidate_revalidation: this.revalidated.size,
            live_walmart_search: this.searched.size,
            estimated: 0,
            unresolved,
          },
        },
        zeroWriteActions: true,
        checkoutInvoked: false,
        elapsedMs: 0,
      },
      canonicalRequirements: requirements,
      browserWorkItems,
      broadLiveSearchBudget: budget,
      broadLiveSearchUsed: this.searched.size,
      broadLiveSearchRemaining: Math.max(0, budget - this.searched.size),
      unresolvedRequirementIds: browserWorkItems.map((item) => item.requirementId),
      createdAt: "2026-08-06T00:00:00.000Z",
      updatedAt: "2026-08-06T00:00:00.000Z",
    };
  }

  private targetedIds(requirements: ReturnType<typeof canonicalRequirementsFromManifest>): Set<string> {
    if (this.targeted) {
      return this.targeted;
    }
    const preferred = new Set(["custom:boneless-chicken-thighs", "pasta-ziti", "mozzarella-shredded"]);
    this.targeted = new Set(
      requirements
        .filter((requirement) => preferred.has(requirement.canonicalIngredientId))
        .slice(0, 3)
        .map((requirement) => requirement.requirementId),
    );
    return this.targeted;
  }
}

function makeMealPlan(): MealPlanDraft {
  return {
    planId: "owner-three-dinner-plan",
    version: 1,
    title: "Affordable Dinners With Leftovers",
    summary: "Three easy dinners for two adults with leftovers.",
    servingContext: "Two adults, with leftovers from each dinner.",
    constraintsSummary:
      "No fish, pork, or beans. Pantry already has rice, oil, salt, pepper, and common spices.",
    status: "draft",
    meals: [
      meal("dinner-chicken-fajita-rice-bowls", "Chicken Fajita Rice Bowls", [
        "boneless chicken thighs",
        "bell peppers",
        "yellow onion",
        "pantry rice",
        "plain Greek yogurt",
        "lime",
      ]),
      meal("dinner-turkey-spinach-baked-ziti", "Turkey & Spinach Baked Ziti", [
        "ziti",
        "ground turkey",
        "marinara sauce",
        "baby spinach",
        "mozzarella",
        "yellow onion",
      ]),
      meal("dinner-sheet-pan-chicken-potatoes-broccoli", "Sheet-Pan Chicken, Potatoes & Broccoli", [
        "chicken thighs",
        "potatoes",
        "broccoli",
        "yellow onion",
        "lemon",
      ]),
    ],
    createdAt: "2026-08-06T00:00:00.000Z",
    updatedAt: "2026-08-06T00:00:00.000Z",
  };
}

function meal(mealId: string, title: string, keyIngredients: string[]): MealPlanDraft["meals"][number] {
  return {
    mealId,
    title,
    shortDescription: `${title} benchmark meal.`,
    mealType: "dinner",
    cuisine: "American",
    servings: 4,
    expectedLeftoverServings: 2,
    estimatedPrepMinutes: 15,
    estimatedCookMinutes: 30,
    difficulty: "easy",
    keyIngredients,
    dietaryTags: [],
    whyItFits: "Affordable and easy.",
    selectionStatus: "keep",
    recipeMode: "generated",
    templateId: null,
    imagePresentation: "placeholder",
    imageAssetId: null,
    imageAltText: title,
    visualDescription: `${title} placeholder.`,
  };
}

function makeBlockedManifestInput(plan: MealPlanDraft): ModelRecipeManifestInput {
  return {
    planningMetadata: { planId: plan.planId, title: plan.title, eventType: "weekly_dinners" },
    audienceSegments: [{ segmentId: "adults", label: "Adults", count: 2, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: plan.meals.map((entry) => ({
      dishId: entry.mealId,
      name: entry.title,
      recipeId: `${entry.mealId}-recipe`,
      demand: { mode: "fixed", target: { value: 4, unit: "serving" }, roundingPolicy: "none" },
      required: true,
    })),
    recipes: [
      recipe("dinner-chicken-fajita-rice-bowls-recipe", "Chicken Fajita Rice Bowls", [
        line("custom:boneless-chicken-thighs", "Boneless chicken thighs", 1.5, "pound", "boneless"),
        line("custom:bell-peppers", "Bell peppers", 1, "pound", "fresh"),
        line("onions-yellow", "Yellow onion", 0.5, "pound", "fresh"),
        line("custom:rice", "Rice", 1, "pound", "dry"),
        line("custom:plain-greek-yogurt", "Plain Greek yogurt", 8, "ounce", "plain"),
        line("lime-juice", "Lime", 0.125, "quart", null),
        line("kosher-salt", "Kosher salt", 0.02, "pound", "kosher"),
      ]),
      recipe("dinner-turkey-spinach-baked-ziti-recipe", "Turkey & Spinach Baked Ziti", [
        line("pasta-ziti", "Ziti pasta", 1, "pound", "dry"),
        line("custom:marinara-sauce", "Marinara sauce", 1, "quart", "jarred"),
        line("mozzarella-shredded", "Shredded mozzarella", 1, "pound", "shredded"),
        line("parmesan-grated", "Grated Parmesan", 0.25, "pound", "grated"),
        line("garlic", "Garlic", 0.1, "pound", "fresh"),
        line("tomatoes-crushed-canned", "Crushed tomatoes", 1, "pound", "canned"),
      ]),
      recipe("dinner-sheet-pan-chicken-potatoes-broccoli-recipe", "Sheet-Pan Chicken", [
        line("custom:boneless-chicken-thighs", "Boneless chicken thighs", 1.5, "pound", "boneless"),
        line("potatoes-russet", "Russet potatoes", 2, "pound", "fresh"),
        line("custom:broccoli", "Broccoli", 1.25, "pound", "fresh"),
        line("onions-yellow", "Yellow onion", 0.5, "pound", "fresh"),
        line("lemon-juice", "Lemon", 0.125, "quart", null),
        line("kosher-salt", "Kosher salt", 0.02, "pound", "kosher"),
        line("custom:black-pepper", "Black pepper", 0.5, "ounce", "ground"),
      ]),
    ],
    pantryInventory: [],
    customIngredients: [
      custom("custom:boneless-chicken-thighs", "Boneless chicken thighs", "mass", "boneless", "pound"),
      custom("custom:bell-peppers", "Bell peppers", "mass", "fresh", "pound"),
      custom("custom:rice", "Rice", "mass", "dry", "pound"),
      custom("custom:plain-greek-yogurt", "Plain Greek yogurt", "mass", "plain", "ounce"),
      custom("custom:marinara-sauce", "Marinara sauce", "volume", "jarred", "quart"),
      custom("custom:broccoli", "Broccoli", "mass", "fresh", "pound"),
      custom("custom:black-pepper", "Black pepper", "mass", "ground", "ounce"),
    ],
  };
}

function recipe(recipeId: string, name: string, ingredients: ReturnType<typeof line>[]) {
  return {
    mode: "generated" as const,
    recipeId,
    name,
    category: "custom" as const,
    confidence: "medium" as const,
    baseYield: { value: 4, unit: "serving" as const },
    ingredients,
    components: [],
    notes: "Benchmark fixture.",
  };
}

function line(
  ingredientId: string,
  displayName: string,
  value: number,
  unit: ReturnType<typeof custom>["shoppingUnit"],
  form: string | null,
) {
  return {
    ingredientId,
    quantity: { value, unit },
    required: true,
    displayName,
    form,
    preparation: null,
  };
}

function custom(
  ingredientId: string,
  displayName: string,
  dimension: "mass" | "volume" | "count",
  form: string | null,
  shoppingUnit: "pound" | "ounce" | "quart" | "each",
) {
  return {
    ingredientId,
    displayName,
    aliases: [displayName],
    dimension,
    form,
    preparation: null,
    substitutionGroup: null,
    densityReference: null,
    preferredSearchQuery: displayName.toLowerCase(),
    shoppingUnit,
    packagePreference: dimension === "count" ? "count" : shoppingUnit,
    ambiguousMergeOf: [],
  };
}

function retailerContext(): RetailerContext {
  const store: WalmartStoreSnapshot = {
    selectedStoreText: "Mesa Supercenter",
    selectedStoreConfirmed: true,
    detectionSource: "test",
    normalizedStoreKey: "mesa",
    visibleStoreId: "1234",
    fulfillmentMode: "pickup",
    tabId: null,
    documentNonce: "test-document",
    observedAt: "2026-08-06T00:00:00.000Z",
  };
  return {
    isWalmart: true,
    pageType: "search",
    fulfillmentMode: "pickup",
    selectedStoreText: store.selectedStoreText,
    selectedStoreConfirmed: true,
    storeDetectionSource: "test",
    normalizedStoreKey: store.normalizedStoreKey,
    visibleStoreId: store.visibleStoreId,
    storeContext: store,
    documentNonce: "test-document",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/search?q=test",
  };
}

function toolOutput(call: ToolCall, output: unknown): ToolOutput {
  return {
    callId: call.callId,
    toolName: call.toolName,
    turnId: call.turnId,
    openAIResponseId: call.openAIResponseId,
    output,
  };
}

function revalidationOutput(input: RevalidateWalmartCandidatesInput): RevalidateWalmartCandidatesOutput {
  return {
    jobId: input.jobId,
    manifestId: input.manifestId ?? null,
    status: "complete",
    results: input.requests.map((request) => ({
      requestId: request.requestId,
      manifestId: request.manifestId ?? input.manifestId ?? null,
      requirementId: request.requirementId ?? null,
      status: "complete",
      candidate: { ...request.candidate, currentPrice: 3.99, inStock: true, fulfillmentText: "pickup" },
      identityVerified: true,
      packageVerified: true,
      priceObserved: true,
      availabilityObserved: true,
      storeVerificationStatus: "CONFIRMED_SAME_STORE",
      observedStoreKey: "mesa",
      observedFulfillmentMode: "pickup",
      contextConfirmed: true,
      challengeDetected: false,
      diagnosticCode: null,
    })),
    storeKey: "mesa",
    fulfillmentMode: "pickup",
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function batchOutput(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const results = input.requests.map((request, index) => {
    const candidate: ProductCandidate & { localScore: number; localScoreExplanation: string } = {
      candidateId: `live-${request.requirementId ?? request.requestId}`,
      itemId: `77${String(index).padStart(5, "0")}`,
      title: `${request.ingredient ?? request.query} Walmart result`,
      brand: "Great Value",
      sizeText: sizeTextForUnit(request.recipeRequirement?.remainingQuantity.unit ?? "each"),
      currentPrice: 2.5,
      unitPriceText: null,
      rating: null,
      reviewCount: null,
      sponsored: false,
      inStock: true,
      fulfillmentText: "pickup",
      productUrl: `https://www.walmart.com/ip/benchmark/${77_000 + index}`,
      addButtonVisible: false,
      localScore: 100,
      localScoreExplanation: "benchmark",
    };
    return {
      requestId: request.requestId,
      query: request.query,
      status: "complete" as const,
      candidates: [candidate],
      diagnosticCode: null,
      cacheHit: false,
      retryCount: 0,
    };
  });
  return {
    jobId: input.jobId,
    batchId: `batch-${input.jobId}`,
    status: "complete",
    results,
    completedCount: results.length,
    failedCount: 0,
    elapsedMs: results.length * 500,
    internalSearchCount: results.length,
    searchConcurrency: 1,
    candidateCount: results.length,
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

function productFamily(
  requirement: ReturnType<typeof canonicalRequirementsFromManifest>[number],
): ProductFamily {
  return {
    productFamilyId: `family-${requirement.requirementId}`,
    canonicalIngredientId: requirement.canonicalIngredientId,
    displayName: requirement.displayName,
    productCategory: requirement.productCategory,
    requiredForm: requirement.requiredForm,
    compatiblePackageDimensions: requirement.compatibleDimensions,
    compatibleBrandNames: [],
    substitutionGroup: null,
    dietaryTags: [],
  };
}

function offerFor(
  requirement: ReturnType<typeof canonicalRequirementsFromManifest>[number],
  family: ProductFamily,
): RetailerOffer {
  const dimension = knownDimension(requirement.compatibleDimensions[0]);
  const itemId = String(900_000 + Math.abs(hash(requirement.requirementId)) % 100_000);
  return {
    offerId: `catalog-${requirement.requirementId}`,
    retailerIdentity: {
      retailer: "walmart",
      itemId,
      productId: null,
      canonicalProductUrl: `https://www.walmart.com/ip/benchmark/${itemId}`,
    },
    title: `${requirement.displayName} Walmart result`,
    brand: "Great Value",
    package: {
      displayText: sizeTextForDimension(dimension),
      dimension,
      amount: dimension === "volume" ? 5 : dimension === "count" ? 200 : 20,
      unit: dimension === "volume" ? "gallon" : dimension === "count" ? "each" : "pound",
      unitsPerPackage: 1,
      variableWeight: false,
    },
    compatibleProductFamilyIds: [family.productFamilyId],
    lastVerifiedIdentityAt: "2026-08-06T00:00:00.000Z",
    source: "store_catalog",
    sponsored: false,
  };
}

function observationFor(offer: RetailerOffer, storeKey: string): StoreOfferObservation {
  return {
    observationId: `obs-${offer.offerId}`,
    offerId: offer.offerId,
    store: { storeKey, visibleStoreId: "1234", label: "Mesa Supercenter" },
    fulfillmentMode: "pickup",
    price: 4.99,
    availability: "in_stock",
    observedPackage: offer.package,
    observedAt: "2026-08-06T00:00:00.000Z",
    source: "store_catalog",
    schemaVersion: "catalog-core.v1",
  };
}

function resolutionFor(
  requirementId: string,
  productFamily: ProductFamily,
  offer: RetailerOffer | null,
  observation: StoreOfferObservation | null,
  options: {
    source: CatalogResolution["source"];
    fresh: boolean;
    liveVerificationRequired: boolean;
    liveSearchRequired: boolean;
  },
): CatalogResolution {
  return {
    requirementId,
    status: offer ? "resolved" : "unresolved",
    proposalState: offer && options.fresh ? "recently_observed" : "unresolved",
    productFamily,
    selectedOffer: offer,
    alternatives: offer
      ? [
          {
            requirementId,
            productFamily,
            offer,
            storeObservation: observation,
            source: options.source,
            confidence: "high",
            verificationRequired: options.liveVerificationRequired ? ["price", "availability", "store"] : [],
            diagnostics: [],
            elapsedMs: 0,
          },
        ]
      : [],
    source: options.source,
    confidence: offer ? "high" : "low",
    freshness: {
      identity: offer ? "fresh" : "missing",
      price: options.fresh ? "fresh" : offer ? "stale" : "missing",
      availability: options.fresh ? "fresh" : offer ? "stale" : "missing",
      store: options.fresh ? "fresh" : offer ? "stale" : "missing",
      package: offer ? "fresh" : "missing",
    },
    liveVerificationRequired: options.liveVerificationRequired,
    liveSearchRequired: options.liveSearchRequired,
    unresolvedReason: offer ? null : "live_search_required",
    diagnostics: [],
    elapsedMs: 0,
  };
}

function sizeTextForUnit(unit: string): string {
  return ["milliliter", "liter", "teaspoon", "tablespoon", "fluid_ounce", "cup", "pint", "quart", "gallon"].includes(unit)
    ? "5 gallon"
    : ["each", "dozen"].includes(unit)
      ? "200 count"
      : "20 lb";
}

function sizeTextForDimension(dimension: "mass" | "volume" | "count"): string {
  return dimension === "volume" ? "5 gallon" : dimension === "count" ? "200 count" : "20 lb";
}

function knownDimension(
  dimension: "mass" | "volume" | "count" | "unknown" | undefined,
): "mass" | "volume" | "count" {
  return dimension === "mass" || dimension === "volume" || dimension === "count" ? dimension : "count";
}

function hash(value: string): number {
  let result = 0;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) | 0;
  }
  return result;
}

await runBenchmark();
