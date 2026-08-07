import { z } from "zod";
import {
  CountUnitSchema,
  CURATED_RECIPE_TEMPLATES,
  IngredientUnitSchema,
  MassUnitSchema,
  QuantityDimensionSchema,
  DensityConversionSchema,
  PackageCoverageSchema,
  PackageDescriptorSchema,
  QuantitySchema,
  RecipeCategorySchema,
  RecipeComponentSchema,
  RecipeIngredientLineSchema,
  RecipeManifestOutputSchema,
  VolumeUnitSchema,
  YieldQuantitySchema,
} from "@smartcart/recipe-core";

export {
  DensityConversionSchema,
  PackageCoverageSchema,
  PackageDescriptorSchema,
  QuantitySchema,
  RecipeManifestInputSchema,
  RecipeManifestOutputSchema,
} from "@smartcart/recipe-core";
export type {
  ConsolidatedIngredientRequirement,
  DensityConversion,
  PackageCoverage,
  PackageDescriptor,
  Quantity,
  RecipeManifestInput,
  RecipeManifestOutput,
} from "@smartcart/recipe-core";

const modelRecipeTemplateIds = CURATED_RECIPE_TEMPLATES.map((template) => template.templateId);
if (modelRecipeTemplateIds.length === 0) {
  throw new Error("SmartCart recipe template registry must contain at least one template.");
}
export const MODEL_RECIPE_TEMPLATE_IDS = modelRecipeTemplateIds as [string, ...string[]];
export const ModelRecipeTemplateIdSchema = z.enum(MODEL_RECIPE_TEMPLATE_IDS);
export type ModelRecipeTemplateId = z.infer<typeof ModelRecipeTemplateIdSchema>;

export const MODEL_RECIPE_CATEGORIES = RecipeCategorySchema.options;
export const MODEL_INGREDIENT_UNITS = [
  ...MassUnitSchema.options,
  ...VolumeUnitSchema.options,
  ...CountUnitSchema.options,
] as const;

const ModelYieldQuantitySchema = YieldQuantitySchema;
const ModelQuantitySchema = QuantitySchema;

export const ModelRecipeDemandSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("shared_service_group"),
      groupId: z.string().min(1).max(80),
      shareWithinGroup: z.number().min(0).max(1),
      roundingPolicy: z.enum(["none", "ceil", "nearest"]),
    })
    .strict(),
  z
    .object({
      mode: z.literal("independent"),
      audienceSegmentIds: z.array(z.string().min(1).max(80)).min(1).max(20),
      participationRate: z.number().min(0).max(1),
      servingsPerParticipatingGuest: z.number().min(0),
      bufferPercent: z.number().min(0).max(200),
      roundingPolicy: z.enum(["none", "ceil", "nearest"]),
    })
    .strict(),
  z
    .object({
      mode: z.literal("fixed"),
      target: ModelYieldQuantitySchema,
      roundingPolicy: z.enum(["none", "ceil", "nearest"]),
    })
    .strict(),
]);
export type ModelRecipeDemand = z.infer<typeof ModelRecipeDemandSchema>;

export const ModelAudienceSegmentSchema = z
  .object({
    segmentId: z.string().min(1).max(80),
    label: z.string().min(1).max(120),
    count: z.number().int().min(0),
    servingMultiplier: z.number().min(0).max(5),
  })
  .strict();
export type ModelAudienceSegment = z.infer<typeof ModelAudienceSegmentSchema>;

export const ModelServiceGroupSchema = z
  .object({
    groupId: z.string().min(1).max(80),
    label: z.string().min(1).max(120),
    audienceSegmentIds: z.array(z.string().min(1).max(80)).min(1).max(20),
    servingsPerGuestEquivalent: z.number().min(0),
    bufferPercent: z.number().min(0).max(200),
  })
  .strict();
export type ModelServiceGroup = z.infer<typeof ModelServiceGroupSchema>;

export const ModelDishDefinitionSchema = z
  .object({
    dishId: z.string().min(1).max(100),
    name: z.string().min(1).max(160),
    recipeId: z.string().min(1).max(120),
    demand: ModelRecipeDemandSchema,
    required: z.boolean(),
  })
  .strict();
export type ModelDishDefinition = z.infer<typeof ModelDishDefinitionSchema>;

export const ModelGeneratedRecipeIngredientLineSchema = RecipeIngredientLineSchema.required({
  displayName: true,
  form: true,
  preparation: true,
});
export type ModelGeneratedRecipeIngredientLine = z.infer<
  typeof ModelGeneratedRecipeIngredientLineSchema
>;

export const ModelRecipeComponentSchema = RecipeComponentSchema;
export type ModelRecipeComponent = z.infer<typeof ModelRecipeComponentSchema>;

export const ModelTemplateRecipeReferenceSchema = z
  .object({
    mode: z.literal("template"),
    recipeId: z.string().min(1).max(120),
    name: z.string().min(1).max(180),
    templateId: ModelRecipeTemplateIdSchema,
  })
  .strict();
export type ModelTemplateRecipeReference = z.infer<typeof ModelTemplateRecipeReferenceSchema>;

export const ModelGeneratedRecipeSchema = z
  .object({
    mode: z.literal("generated"),
    recipeId: z.string().min(1).max(120),
    name: z.string().min(1).max(180),
    category: RecipeCategorySchema,
    confidence: z.enum(["medium", "low"]),
    baseYield: ModelYieldQuantitySchema,
    ingredients: z.array(ModelGeneratedRecipeIngredientLineSchema).max(80),
    components: z.array(ModelRecipeComponentSchema).max(40),
    notes: z.string().max(600),
  })
  .strict();
export type ModelGeneratedRecipe = z.infer<typeof ModelGeneratedRecipeSchema>;

export const ModelRecipeDefinitionSchema = z.discriminatedUnion("mode", [
  ModelTemplateRecipeReferenceSchema,
  ModelGeneratedRecipeSchema,
]);
export type ModelRecipeDefinition = z.infer<typeof ModelRecipeDefinitionSchema>;

export const ModelPantryInventoryItemSchema = z.discriminatedUnion("status", [
  z
    .object({
      ingredientId: z.string().min(1).max(120),
      status: z.literal("known_quantity"),
      quantity: ModelQuantitySchema,
    })
    .strict(),
  z
    .object({
      ingredientId: z.string().min(1).max(120),
      status: z.literal("available_unspecified"),
    })
    .strict(),
]);
export type ModelPantryInventoryItem = z.infer<typeof ModelPantryInventoryItemSchema>;

export const ModelCustomIngredientSchema = z
  .object({
    ingredientId: z.string().min(1).max(120),
    displayName: z.string().min(1).max(160),
    aliases: z.array(z.string().min(1).max(120)).max(20),
    dimension: QuantityDimensionSchema,
    form: z.string().max(120).nullable(),
    preparation: z.string().max(120).nullable(),
    substitutionGroup: z.string().max(120).nullable(),
    densityReference: z.string().max(120).nullable(),
    preferredSearchQuery: z.string().min(1).max(160),
    shoppingUnit: IngredientUnitSchema,
    packagePreference: z.string().max(160),
    ambiguousMergeOf: z.array(z.string().max(120)).max(20),
  })
  .strict();
export type ModelCustomIngredient = z.infer<typeof ModelCustomIngredientSchema>;

export const ModelRecipeManifestInputSchema = z
  .object({
    planningMetadata: z
      .object({
        planId: z.string().max(120),
        title: z.string().max(180),
        eventType: z.string().max(120),
      })
      .strict(),
    audienceSegments: z.array(ModelAudienceSegmentSchema).min(1).max(20),
    serviceGroups: z.array(ModelServiceGroupSchema).max(40),
    dishes: z.array(ModelDishDefinitionSchema).min(1).max(120),
    recipes: z.array(ModelRecipeDefinitionSchema).min(1).max(160),
    pantryInventory: z.array(ModelPantryInventoryItemSchema).max(120),
    customIngredients: z.array(ModelCustomIngredientSchema).max(120),
  })
  .strict();
export type ModelRecipeManifestInput = z.infer<typeof ModelRecipeManifestInputSchema>;

export const WalmartPageTypeSchema = z.enum([
  "home",
  "search",
  "product",
  "cart",
  "login",
  "challenge",
  "unknown",
]);
export type WalmartPageType = z.infer<typeof WalmartPageTypeSchema>;

export const WalmartFulfillmentModeSchema = z.enum([
  "pickup",
  "delivery",
  "shipping",
  "in-store",
  "unknown",
]);
export type WalmartFulfillmentMode = z.infer<typeof WalmartFulfillmentModeSchema>;

export const StoreVerificationStatusSchema = z.enum([
  "CONFIRMED_SAME_STORE",
  "CONFIRMED_DIFFERENT_STORE",
  "STORE_CONTEXT_TEMPORARILY_UNAVAILABLE",
  "STORE_CONTEXT_UNCONFIRMED",
  "STORE_NOT_SELECTED",
  "FULFILLMENT_CHANGED",
  "STALE_STORE_CONTEXT",
]);
export type StoreVerificationStatus = z.infer<typeof StoreVerificationStatusSchema>;

export const ConfidenceSchema = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof ConfidenceSchema>;
export const ProposalModeSchema = z.enum(["direct", "recipe_manifest"]);
export type ProposalMode = z.infer<typeof ProposalModeSchema>;

export const WalmartSafeUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname === "www.walmart.com";
    } catch {
      return false;
    }
  }, "URL must be an https://www.walmart.com URL");

export const WalmartStoreSnapshotSchema = z
  .object({
    fulfillmentMode: WalmartFulfillmentModeSchema,
    selectedStoreText: z.string().min(1).max(160),
    normalizedStoreKey: z.string().min(1).max(160),
    visibleStoreId: z.string().max(40).nullable(),
    selectedStoreConfirmed: z.literal(true),
    detectionSource: z.string().max(80),
    tabId: z.number().int().nonnegative().nullable(),
    documentNonce: z.string().max(120).nullable(),
    observedAt: z.string().datetime(),
  })
  .strict();
export type WalmartStoreSnapshot = z.infer<typeof WalmartStoreSnapshotSchema>;

export const RetailerContextSchema = z.object({
  isWalmart: z.boolean(),
  pageType: WalmartPageTypeSchema,
  fulfillmentMode: WalmartFulfillmentModeSchema.default("unknown"),
  selectedStoreText: z.string().max(120).nullable(),
  selectedStoreConfirmed: z.boolean().default(false),
  storeDetectionSource: z.string().max(80).default("none"),
  normalizedStoreKey: z.string().max(160).nullable().optional(),
  visibleStoreId: z.string().max(40).nullable().optional(),
  storeContext: WalmartStoreSnapshotSchema.nullable().optional(),
  documentNonce: z.string().max(120).nullable().optional(),
  signedInHint: z.boolean(),
  challengeDetected: z.boolean(),
  currentUrl: WalmartSafeUrlSchema.or(z.literal("about:blank")).nullable(),
  diagnostic: z.string().max(120).optional(),
});
export type RetailerContext = z.infer<typeof RetailerContextSchema>;

export const StoreVerificationResultSchema = z
  .object({
    status: StoreVerificationStatusSchema,
    pageType: WalmartPageTypeSchema,
    expectedStore: WalmartStoreSnapshotSchema.nullable(),
    observedStore: WalmartStoreSnapshotSchema.nullable(),
    observedFulfillmentMode: WalmartFulfillmentModeSchema,
    currentUrl: WalmartSafeUrlSchema.or(z.literal("about:blank")).nullable(),
    documentNonce: z.string().max(120).nullable(),
    checkedAt: z.string().datetime(),
    message: z.string().max(300),
    diagnostic: z.string().max(160).optional(),
  })
  .strict();
export type StoreVerificationResult = z.infer<typeof StoreVerificationResultSchema>;

export const SearchWalmartProductsInputSchema = z.object({
  query: z.string().trim().min(1).max(120),
});
export type SearchWalmartProductsInput = z.infer<typeof SearchWalmartProductsInputSchema>;

export const SearchStatusSchema = z.object({
  query: z.string().max(120),
  pageLoaded: z.boolean(),
  challengeDetected: z.boolean(),
  startingPageType: WalmartPageTypeSchema.optional(),
  resultingPageType: WalmartPageTypeSchema.optional(),
  startingUrl: WalmartSafeUrlSchema.nullable().optional(),
  resultingUrl: WalmartSafeUrlSchema.nullable().optional(),
  fulfillmentMode: WalmartFulfillmentModeSchema.optional(),
  selectedStoreText: z.string().max(120).nullable().optional(),
  storeDetectionSource: z.string().max(80).optional(),
  normalizedStoreKey: z.string().max(160).nullable().optional(),
  visibleStoreId: z.string().max(40).nullable().optional(),
  storeContext: WalmartStoreSnapshotSchema.nullable().optional(),
  searchMethod: z.enum(["visible-search-box", "direct-url-fallback", "none"]).optional(),
  contentScriptReady: z.boolean().optional(),
  productCardCount: z.number().int().min(0).max(200).optional(),
  code: z
    .enum(["SEARCH_REDIRECTED_TO_HOME", "SEARCH_NOT_READY", "SEARCH_NAVIGATION_FAILED"])
    .optional(),
  diagnostic: z.string().max(400).optional(),
  diagnostics: z.record(z.string(), z.unknown()).optional(),
});
export type SearchStatus = z.infer<typeof SearchStatusSchema>;

export const CandidateRequestSchema = z.object({
  requestedItem: z.string().trim().min(1).max(120),
  maximumResults: z.number().int().min(1).max(12).default(8),
});
export type CandidateRequest = z.infer<typeof CandidateRequestSchema>;

export const ProductCandidateSchema = z.object({
  candidateId: z.string().min(6).max(80),
  itemId: z.string().max(80).nullable(),
  title: z.string().min(1).max(180),
  brand: z.string().max(80).nullable(),
  sizeText: z.string().max(80).nullable(),
  currentPrice: z.number().nonnegative().nullable(),
  unitPriceText: z.string().max(80).nullable(),
  rating: z.number().min(0).max(5).nullable(),
  reviewCount: z.number().int().nonnegative().nullable(),
  sponsored: z.boolean(),
  inStock: z.boolean(),
  fulfillmentText: z.string().max(120).nullable(),
  productUrl: WalmartSafeUrlSchema,
  addButtonVisible: z.boolean(),
});
export type ProductCandidate = z.infer<typeof ProductCandidateSchema>;

export const GetVisibleProductCandidatesOutputSchema = z.object({
  requestedItem: z.string().max(120),
  candidates: z.array(ProductCandidateSchema).max(12),
  challengeDetected: z.boolean(),
  diagnostic: z.string().max(400).optional(),
});
export type GetVisibleProductCandidatesOutput = z.infer<
  typeof GetVisibleProductCandidatesOutputSchema
>;

export const RevalidateWalmartCandidateRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(80),
    manifestId: z.string().min(1).max(120).nullable().optional(),
    requirementId: z.string().min(1).max(120).nullable().optional(),
    expectedStore: WalmartStoreSnapshotSchema.nullable().optional(),
    expectedStoreKey: z.string().min(1).max(160).nullable().optional(),
    expectedFulfillmentMode: WalmartFulfillmentModeSchema.optional(),
    manifestGeneration: z.number().int().nonnegative().optional(),
    catalogGeneration: z.number().int().nonnegative().optional(),
    candidate: ProductCandidateSchema,
  })
  .strict();
export type RevalidateWalmartCandidateRequest = z.infer<
  typeof RevalidateWalmartCandidateRequestSchema
>;

export const RevalidateWalmartCandidatesInputSchema = z
  .object({
    jobId: z.string().trim().min(1).max(80),
    manifestId: z.string().min(1).max(120).nullable().optional(),
    requests: z.array(RevalidateWalmartCandidateRequestSchema).min(1).max(25),
  })
  .strict();
export type RevalidateWalmartCandidatesInput = z.infer<
  typeof RevalidateWalmartCandidatesInputSchema
>;

export const ModelRevalidateWalmartCandidatesInputSchema = z
  .object({
    jobId: z.string().trim().min(1).max(80),
    manifestId: z.string().min(1).max(120),
    requirementIds: z.array(z.string().min(1).max(120)).min(1).max(25),
  })
  .strict();
export type ModelRevalidateWalmartCandidatesInput = z.infer<
  typeof ModelRevalidateWalmartCandidatesInputSchema
>;

export const RevalidateWalmartCandidateResultSchema = z
  .object({
    requestId: z.string().trim().min(1).max(80),
    manifestId: z.string().min(1).max(120).nullable(),
    requirementId: z.string().min(1).max(120).nullable(),
    status: z.enum([
      "complete",
      "identity_verified_context_unconfirmed",
      "unavailable",
      "challenge",
      "failed",
    ]),
    candidate: ProductCandidateSchema.nullable(),
    identityVerified: z.boolean().default(false),
    packageVerified: z.boolean().default(false),
    priceObserved: z.boolean().default(false),
    availabilityObserved: z.boolean().default(false),
    storeVerificationStatus: StoreVerificationStatusSchema.nullable().default(null),
    observedStoreKey: z.string().max(160).nullable().default(null),
    observedFulfillmentMode: WalmartFulfillmentModeSchema.default("unknown"),
    contextConfirmed: z.boolean().default(false),
    challengeDetected: z.boolean(),
    diagnosticCode: z.string().max(160).nullable(),
  })
  .strict();
export type RevalidateWalmartCandidateResult = z.infer<
  typeof RevalidateWalmartCandidateResultSchema
>;

export const RevalidateWalmartCandidatesOutputSchema = z
  .object({
    jobId: z.string().trim().min(1).max(80),
    manifestId: z.string().min(1).max(120).nullable(),
    status: z.enum(["complete", "partial", "challenge"]),
    results: z.array(RevalidateWalmartCandidateResultSchema).max(25),
    storeKey: z.string().max(160).nullable(),
    fulfillmentMode: WalmartFulfillmentModeSchema,
    zeroWriteActions: z.literal(true),
    checkoutInvoked: z.literal(false),
  })
  .strict();
export type RevalidateWalmartCandidatesOutput = z.infer<
  typeof RevalidateWalmartCandidatesOutputSchema
>;

export const CartLineSchema = z.object({
  itemId: z.string().max(80).nullable(),
  title: z.string().min(1).max(180),
  quantity: z.number().int().min(0).max(99),
  unitPrice: z.number().nonnegative().nullable(),
  lineTotal: z.number().nonnegative().nullable(),
  productUrl: WalmartSafeUrlSchema.nullable(),
});
export type CartLine = z.infer<typeof CartLineSchema>;

export const CartSnapshotSchema = z.object({
  items: z.array(CartLineSchema).max(200),
  subtotal: z.number().nonnegative().nullable(),
  itemCount: z.number().int().nonnegative(),
  challengeDetected: z.boolean(),
});
export type CartSnapshot = z.infer<typeof CartSnapshotSchema>;

export const BatchSearchWalmartRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(80),
    query: z.string().trim().min(1).max(120),
    ingredient: z.string().trim().min(1).max(120).optional(),
    quantityNeededText: z.string().trim().max(160),
    preferredPackageText: z.string().trim().max(160),
    maximumCandidates: z.number().int().min(1).max(5).default(5),
    required: z.boolean().default(true),
    mealUses: z.array(z.string().max(120)).max(12).default([]),
    manifestId: z.string().min(1).max(120).nullable().optional(),
    requirementId: z.string().min(1).max(120).nullable().optional(),
    recipeRequirement: z
      .object({
        manifestId: z.string().min(1).max(120),
        requirementId: z.string().min(1).max(120),
        ingredientId: z.string().min(1).max(120),
        displayName: z.string().min(1).max(160),
        form: z.string().max(120).nullable().optional(),
        requiredQuantity: QuantitySchema,
        remainingQuantity: QuantitySchema,
        requiredQuantityDisplay: z.string().min(1).max(120),
        remainingQuantityDisplay: z.string().min(1).max(120),
        densityRegistry: z.array(DensityConversionSchema).max(80).default([]),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
export type BatchSearchWalmartRequest = z.infer<typeof BatchSearchWalmartRequestSchema>;

const BatchSearchWalmartProductsInputBaseSchema = z
  .object({
    mode: z.enum(["direct", "recipe_manifest"]).optional(),
    jobId: z.string().trim().min(1).max(80),
    manifestId: z.string().min(1).max(120).nullable().optional(),
    requirementIds: z.array(z.string().min(1).max(120)).max(25).optional(),
    requests: z.array(BatchSearchWalmartRequestSchema).max(25),
    refresh: z.boolean().default(false),
  })
  .strict();

function refineBatchSearchWalmartProductsInput(
  value: z.infer<typeof BatchSearchWalmartProductsInputBaseSchema>,
  context: z.RefinementCtx,
): void {
  const mode = value.mode ?? "direct";
  const requirementIds = value.requirementIds ?? [];
  if (mode === "direct") {
    if (value.manifestId || requirementIds.length > 0) {
      context.addIssue({
        code: "custom",
        message: "Direct batch search cannot include recipe manifest linkage.",
      });
    }
    if (value.requests.length < 1) {
      context.addIssue({
        code: "custom",
        message: "Direct batch search requires 1 to 25 shopping requests.",
      });
    }
    return;
  }
  if (!value.manifestId || requirementIds.length < 1) {
    context.addIssue({
      code: "custom",
      message: "Recipe-manifest batch search requires manifestId and requirementIds.",
    });
  }
}

export const BatchSearchWalmartProductsInputSchema =
  BatchSearchWalmartProductsInputBaseSchema.superRefine(refineBatchSearchWalmartProductsInput);
export type BatchSearchWalmartProductsInput = z.infer<typeof BatchSearchWalmartProductsInputSchema>;

export const BatchSearchInternalProgressSchema = z
  .object({
    overallTotalRequirements: z.number().int().nonnegative().nullable(),
    overallCompletedRequirements: z.number().int().nonnegative().nullable(),
    totalBatchCount: z.number().int().nonnegative().nullable(),
    currentBatchIndex: z.number().int().nonnegative().nullable(),
    currentBatchSize: z.number().int().nonnegative().nullable(),
    currentBatchCompleted: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type BatchSearchInternalProgress = z.infer<typeof BatchSearchInternalProgressSchema>;

export const BatchSearchWalmartProductsExecutionInputSchema =
  BatchSearchWalmartProductsInputBaseSchema.extend({
    internalProgress: BatchSearchInternalProgressSchema.optional(),
  })
    .strict()
    .superRefine(refineBatchSearchWalmartProductsInput);
export type BatchSearchWalmartProductsExecutionInput = z.infer<
  typeof BatchSearchWalmartProductsExecutionInputSchema
>;

export function parseBatchSearchExecutionInput(
  value: unknown,
): BatchSearchWalmartProductsExecutionInput {
  return BatchSearchWalmartProductsExecutionInputSchema.parse(value);
}

export function stripInternalBatchProgress(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const { internalProgress: _internalProgress, ...rest } = value as Record<string, unknown>;
  return rest;
}

export function toCanonicalBatchSearchInput(
  executionInput: BatchSearchWalmartProductsExecutionInput,
): BatchSearchWalmartProductsInput {
  return BatchSearchWalmartProductsInputSchema.parse(stripInternalBatchProgress(executionInput));
}

export const RankedProductCandidateSchema = ProductCandidateSchema.extend({
  localScore: z.number(),
  localScoreExplanation: z.string().max(240),
});
export type RankedProductCandidate = z.infer<typeof RankedProductCandidateSchema>;

export const BatchSearchResultStatusSchema = z.enum([
  "complete",
  "already_satisfied",
  "no_results",
  "failed",
  "canceled",
]);
export type BatchSearchResultStatus = z.infer<typeof BatchSearchResultStatusSchema>;

export const ManifestCartCoverageStatusSchema = z.enum([
  "not_present",
  "partially_covered",
  "fully_covered",
  "unresolved",
]);
export type ManifestCartCoverageStatus = z.infer<typeof ManifestCartCoverageStatusSchema>;

export const ManifestCartCoverageSchema = z
  .object({
    requirementId: z.string().min(1).max(120),
    status: ManifestCartCoverageStatusSchema,
    matchedCartLines: z.array(CartLineSchema).max(20),
    parsedExistingPackageContents: z.array(PackageDescriptorSchema).max(20),
    existingPackageCount: z.number().int().min(0).max(999),
    existingCoveredQuantity: QuantitySchema,
    remainingQuantity: QuantitySchema,
    existingCoveredQuantityDisplay: z.string().max(120),
    remainingQuantityDisplay: z.string().max(120),
    diagnosticCodes: z.array(z.string().max(120)).max(20).default([]),
  })
  .strict();
export type ManifestCartCoverage = z.infer<typeof ManifestCartCoverageSchema>;

export const BatchSearchResultSchema = z
  .object({
    requestId: z.string().max(80),
    query: z.string().max(120),
    status: BatchSearchResultStatusSchema,
    candidates: z.array(RankedProductCandidateSchema).max(5),
    diagnosticCode: z.string().max(120).nullable(),
    alreadySatisfiedBy: CartLineSchema.nullable().optional(),
    manifestCartCoverage: ManifestCartCoverageSchema.nullable().optional(),
    cacheHit: z.boolean().default(false),
    retryCount: z.number().int().min(0).max(3).default(0),
  })
  .strict();
export type BatchSearchResult = z.infer<typeof BatchSearchResultSchema>;

export const BatchSearchWalmartProductsOutputSchema = z
  .object({
    jobId: z.string().max(80),
    batchId: z.string().max(120),
    status: z.enum(["complete", "partial", "challenge", "failed", "canceled"]),
    results: z.array(BatchSearchResultSchema).max(25),
    completedCount: z.number().int().min(0).max(25),
    failedCount: z.number().int().min(0).max(25),
    elapsedMs: z.number().int().min(0),
    internalSearchCount: z.number().int().min(0).max(75),
    searchConcurrency: z.number().int().min(1).max(4),
    candidateCount: z.number().int().min(0).max(125),
    cacheHitCount: z.number().int().min(0).max(25).default(0),
    retryCount: z.number().int().min(0).max(25).default(0),
    storeKey: z.string().max(160).nullable().optional(),
    fulfillmentMode: WalmartFulfillmentModeSchema.optional(),
    extensionSchemaVersion: z.string().max(160).optional(),
    existingCartItems: z.array(CartLineSchema).max(200).default([]),
    zeroWriteActions: z.literal(true),
    checkoutInvoked: z.literal(false),
  })
  .strict();
export type BatchSearchWalmartProductsOutput = z.infer<
  typeof BatchSearchWalmartProductsOutputSchema
>;

export const ShoppingJobPhaseSchema = z.enum([
  "GATHERING_REQUIREMENTS",
  "PLANNING_MEALS",
  "CONSOLIDATING_INGREDIENTS",
  "READING_EXISTING_CART",
  "BATCH_SEARCHING",
  "COOLING_DOWN",
  "HUMAN_VERIFICATION_REQUIRED",
  "DEGRADED_PAUSE",
  "OPTIMIZING_CART",
  "PROPOSAL_READY",
  "AWAITING_APPROVAL",
  "COMMITTING",
  "VERIFYING",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "CANCELED",
]);
export type ShoppingJobPhase = z.infer<typeof ShoppingJobPhaseSchema>;

export const CartProposalAlternativeSchema = ProductCandidateSchema.pick({
  candidateId: true,
  itemId: true,
  title: true,
  brand: true,
  sizeText: true,
  currentPrice: true,
  unitPriceText: true,
  inStock: true,
  fulfillmentText: true,
  productUrl: true,
  addButtonVisible: true,
});
export type CartProposalAlternative = z.infer<typeof CartProposalAlternativeSchema>;

export const ModelCartProposalItemSchema = z
  .object({
    requestId: z.string().min(1).max(80),
    requestedItem: z.string().min(1).max(120),
    manifestId: z.string().min(1).max(120).nullable().optional(),
    requirementId: z.string().min(1).max(120).nullable().optional(),
    candidateId: z.string().min(6).max(80),
    quantity: z.number().int().min(1).max(99).nullable().default(null),
    reason: z.string().min(1).max(400),
    confidence: ConfidenceSchema,
    alternativeCandidateIds: z.array(z.string().min(6).max(80)).max(8).default([]),
  })
  .strict();
export type ModelCartProposalItem = z.infer<typeof ModelCartProposalItemSchema>;

export const ModelCartProposalSchema = z
  .object({
    proposalMode: ProposalModeSchema.optional(),
    manifestId: z.string().min(1).max(120).nullable().optional(),
    summary: z.string().min(1).max(240),
    budget: z.number().nonnegative().nullable(),
    items: z.array(ModelCartProposalItemSchema).min(1).max(80),
    estimatedSavingsNotes: z.array(z.string().max(240)).max(20).default([]),
    warnings: z.array(z.string().max(240)).max(20).default([]),
  })
  .strict();
export type ModelCartProposal = z.infer<typeof ModelCartProposalSchema>;

const ShortTextSchema = z.string().trim().min(1).max(180);
const OptionalShortTextSchema = z.string().trim().max(240);

const MealPlanItemBaseSchema = z
  .object({
    mealId: z.string().trim().min(1).max(100),
    title: ShortTextSchema,
    shortDescription: z.string().trim().min(1).max(360),
    mealType: z.enum([
      "breakfast",
      "lunch",
      "dinner",
      "appetizer",
      "snack",
      "entree",
      "side",
      "dessert",
      "late_night",
    ]),
    cuisine: OptionalShortTextSchema,
    servings: z.number().int().min(1).max(1000),
    expectedLeftoverServings: z.number().int().min(0).max(1000),
    estimatedPrepMinutes: z.number().int().min(0).max(1440),
    estimatedCookMinutes: z.number().int().min(0).max(1440),
    difficulty: z.enum(["easy", "moderate", "involved"]),
    keyIngredients: z.array(ShortTextSchema).min(1).max(12),
    dietaryTags: z.array(z.string().trim().min(1).max(40)).max(12),
    whyItFits: z.string().trim().min(1).max(360),
    selectionStatus: z.enum(["keep", "replace", "remove"]).default("keep"),
    recipeMode: z.enum(["curated_template", "generated"]),
    templateId: z.string().trim().min(1).max(120).nullable().default(null),
    imagePresentation: z.enum(["placeholder", "ready", "unavailable"]).default("placeholder"),
    imageAssetId: z.string().trim().min(1).max(160).nullable().default(null),
    imageAltText: OptionalShortTextSchema,
    visualDescription: OptionalShortTextSchema,
  })
  .strict();

export const MealPlanItemSchema = MealPlanItemBaseSchema.superRefine((item, context) => {
    if (item.recipeMode === "curated_template") {
      const parsedTemplateId = ModelRecipeTemplateIdSchema.safeParse(item.templateId);
      if (!parsedTemplateId.success) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["templateId"],
          message: "curated_template meals require a valid SmartCart templateId",
        });
      }
    }
    if (item.recipeMode === "generated" && item.templateId !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["templateId"],
        message: "generated meals must not claim a curated templateId",
      });
    }
  });
export type MealPlanItem = z.infer<typeof MealPlanItemSchema>;

export const ModelMealPlanItemSchema = z
  .object({
    mealId: z.string().trim().min(1).max(100),
    title: ShortTextSchema,
    shortDescription: z.string().trim().min(1).max(360),
    mealType: z.enum([
      "breakfast",
      "lunch",
      "dinner",
      "appetizer",
      "snack",
      "entree",
      "side",
      "dessert",
      "late_night",
    ]),
    cuisine: OptionalShortTextSchema,
    servings: z.number().int().min(1).max(1000),
    expectedLeftoverServings: z.number().int().min(0).max(1000),
    estimatedPrepMinutes: z.number().int().min(0).max(1440),
    estimatedCookMinutes: z.number().int().min(0).max(1440),
    difficulty: z.enum(["easy", "moderate", "involved"]),
    keyIngredients: z.array(ShortTextSchema).min(1).max(12),
    dietaryTags: z.array(z.string().trim().min(1).max(40)).max(12),
    whyItFits: z.string().trim().min(1).max(360),
    recipeMode: z.enum(["curated_template", "generated"]),
    templateId: z.string().trim().min(1).max(120).nullable(),
    replacesMealId: z.string().trim().min(1).max(100).nullable(),
    imageAltText: OptionalShortTextSchema,
    visualDescription: OptionalShortTextSchema,
  })
  .strict()
  .transform((item): MealPlanItem & { replacesMealId?: string | null } => {
    const {
      mealId,
      title,
      shortDescription,
      mealType,
      cuisine,
      servings,
      expectedLeftoverServings,
      estimatedPrepMinutes,
      estimatedCookMinutes,
      difficulty,
      keyIngredients,
      dietaryTags,
      whyItFits,
      recipeMode,
      templateId,
      replacesMealId,
      imageAltText,
      visualDescription,
    } = item;
    const parsed = MealPlanItemSchema.parse({
      mealId,
      title,
      shortDescription,
      mealType,
      cuisine,
      servings,
      expectedLeftoverServings,
      estimatedPrepMinutes,
      estimatedCookMinutes,
      difficulty,
      keyIngredients,
      dietaryTags,
      whyItFits,
      recipeMode,
      templateId,
      imageAltText,
      visualDescription,
      selectionStatus: "keep",
      imagePresentation: "placeholder",
      imageAssetId: null,
    });
    return { ...parsed, replacesMealId };
  });
export type ModelMealPlanItem = z.infer<typeof ModelMealPlanItemSchema>;

export const ModelMealPlanDraftSchema = z
  .object({
    title: ShortTextSchema,
    summary: z.string().trim().min(1).max(600),
    servingContext: z.string().trim().min(1).max(600),
    constraintsSummary: z.string().trim().min(1).max(600),
    meals: z.array(ModelMealPlanItemSchema).min(1).max(40),
  })
  .strict()
  .transform((draft) => ({
    title: draft.title,
    summary: draft.summary,
    servingContext: draft.servingContext,
    constraintsSummary: draft.constraintsSummary,
    meals: draft.meals,
  }));
export type ModelMealPlanDraft = z.infer<typeof ModelMealPlanDraftSchema>;

export const MealPlanDraftSchema = z
  .object({
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    title: ShortTextSchema,
    summary: z.string().trim().min(1).max(600),
    servingContext: z.string().trim().min(1).max(600),
    constraintsSummary: z.string().trim().min(1).max(600),
    status: z.enum(["draft", "revising", "approved", "superseded"]).default("draft"),
    meals: z.array(MealPlanItemSchema).min(1).max(40),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type MealPlanDraft = z.infer<typeof MealPlanDraftSchema>;

export const MealPlanApprovalRequestSchema = z
  .object({
    conversationId: z.string().uuid(),
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    planHash: z.string().length(64),
  })
  .strict();
export type MealPlanApprovalRequest = z.infer<typeof MealPlanApprovalRequestSchema>;

export const MealPlanApprovalResponseSchema = z
  .object({
    ok: z.literal(true),
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    planHash: z.string().length(64),
    approvedAt: z.string().datetime(),
    approvedMealIds: z.array(z.string().trim().min(1).max(100)).max(40),
    status: z.literal("approved"),
    mealPlanDraft: MealPlanDraftSchema,
  })
  .strict();
export type MealPlanApprovalResponse = z.infer<typeof MealPlanApprovalResponseSchema>;

export const MealPlanSelectionSchema = z
  .object({
    mealId: z.string().trim().min(1).max(100),
    selectionStatus: z.enum(["keep", "replace", "remove"]),
  })
  .strict();
export type MealPlanSelection = z.infer<typeof MealPlanSelectionSchema>;

export const MealPlanSelectionUpdateRequestSchema = z
  .object({
    conversationId: z.string().uuid(),
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    currentPlanHash: z.string().length(64),
    selections: z.array(MealPlanSelectionSchema).min(1).max(40),
  })
  .strict();
export type MealPlanSelectionUpdateRequest = z.infer<typeof MealPlanSelectionUpdateRequestSchema>;

export const MealPlanSelectionUpdateResponseSchema = z
  .object({
    ok: z.literal(true),
    mealPlanDraft: MealPlanDraftSchema,
    planHash: z.string().length(64),
    status: z.enum(["draft", "revising"]),
  })
  .strict();
export type MealPlanSelectionUpdateResponse = z.infer<typeof MealPlanSelectionUpdateResponseSchema>;

export const MealPlanCancelRequestSchema = z
  .object({
    conversationId: z.string().uuid(),
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    planHash: z.string().length(64),
  })
  .strict();
export type MealPlanCancelRequest = z.infer<typeof MealPlanCancelRequestSchema>;

export const MealPlanCancelResponseSchema = z
  .object({
    ok: z.literal(true),
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    planHash: z.string().length(64),
    status: z.literal("superseded"),
    canceledAt: z.string().datetime(),
  })
  .strict();
export type MealPlanCancelResponse = z.infer<typeof MealPlanCancelResponseSchema>;

export const MealPlanRegenerateRequestSchema = z
  .object({
    conversationId: z.string().uuid(),
    planId: z.string().trim().min(1).max(120),
    version: z.number().int().min(1).max(1000),
    planHash: z.string().length(64),
    replaceMealIds: z.array(z.string().trim().min(1).max(100)).max(40),
    removeMealIds: z.array(z.string().trim().min(1).max(100)).max(40).default([]),
    userInstruction: z.string().trim().max(600).nullable().optional(),
    operationId: z.string().trim().min(1).max(120),
  })
  .strict();
export type MealPlanRegenerateRequest = z.infer<typeof MealPlanRegenerateRequestSchema>;

export const MealPlanRegenerateResponseSchema = z
  .object({
    ok: z.literal(true),
    status: z.enum(["replacement_ready", "kept_previous"]),
    retryable: z.boolean(),
    mealPlanDraft: MealPlanDraftSchema,
    planHash: z.string().length(64),
    priorPlanHash: z.string().length(64),
    validationCode: z.string().max(120).nullable(),
    repaired: z.boolean(),
    message: z.string().max(240),
  })
  .strict();
export type MealPlanRegenerateResponse = z.infer<typeof MealPlanRegenerateResponseSchema>;

export const SmartCartApiErrorEnvelopeSchema = z
  .object({
    ok: z.literal(false),
    code: z.string().trim().min(1).max(120),
    userMessage: z.string().trim().min(1).max(240),
    retryable: z.boolean(),
    operation: z.string().trim().min(1).max(120),
  })
  .strict();
export type SmartCartApiErrorEnvelope = z.infer<typeof SmartCartApiErrorEnvelopeSchema>;

export function canonicalMealPlanContent(value: MealPlanDraft): unknown {
  return {
    planId: value.planId,
    version: value.version,
    title: value.title,
    summary: value.summary,
    servingContext: value.servingContext,
    constraintsSummary: value.constraintsSummary,
    meals: value.meals.map((meal) => ({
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
      selectionStatus: meal.selectionStatus,
      recipeMode: meal.recipeMode,
      templateId: meal.templateId,
      imageAltText: meal.imageAltText,
      visualDescription: meal.visualDescription,
    })),
  };
}

export const CartProposalItemSchema = z.object({
  requestId: z.string().min(1).max(80),
  requestedItem: z.string().min(1).max(120),
  candidateId: z.string().min(6).max(80),
  itemId: z.string().max(80).nullable(),
  title: z.string().min(1).max(180),
  brand: z.string().max(80).nullable().optional(),
  sizeText: z.string().max(80).nullable().optional(),
  productUrl: WalmartSafeUrlSchema,
  quantity: z.number().int().min(1).max(99),
  unitPrice: z.number().nonnegative().nullable(),
  estimatedLineTotal: z.number().nonnegative().nullable(),
  reason: z.string().min(1).max(400),
  confidence: ConfidenceSchema,
  availability: z.string().max(120).nullable().optional(),
  alternatives: z.array(CartProposalAlternativeSchema).max(8).default([]),
  manifestId: z.string().min(1).max(120).nullable().optional(),
  requirementId: z.string().min(1).max(120).nullable().optional(),
  requiredQuantityDisplay: z.string().max(120).nullable().optional(),
  packageContents: PackageDescriptorSchema.nullable().optional(),
  packageCoverage: PackageCoverageSchema.nullable().optional(),
  calculatedPackageCount: z.number().int().min(0).max(999).nullable().optional(),
  minimumPackageCount: z.number().int().min(0).max(999).nullable().optional(),
  totalPurchasedQuantityDisplay: z.string().max(120).nullable().optional(),
  coverageStatus: z.enum(["covered", "undercovered", "blocked", "review_required"]).nullable().optional(),
  existingCartCoverage: ManifestCartCoverageSchema.nullable().optional(),
  existingCoverageDisplay: z.string().max(120).nullable().optional(),
  remainingQuantityAfterExistingDisplay: z.string().max(120).nullable().optional(),
  finalCoverageDisplay: z.string().max(120).nullable().optional(),
  contributionSummary: z.string().max(240).nullable().optional(),
  contributingRecipes: z.array(z.string().max(180)).max(80).optional(),
  packageParseConfidence: ConfidenceSchema.nullable().optional(),
  variableWeight: z.boolean().optional(),
  purchaseLimit: z.number().int().min(1).max(999).nullable().optional(),
  approvalBlockingIssues: z.array(z.string().max(240)).max(20).optional(),
  mathematicallyCovered: z.boolean().optional(),
  approvalEligible: z.boolean().optional(),
  currentWriterSupported: z.boolean().optional(),
  quantityAwareWriteRequired: z.boolean().optional(),
});
export type CartProposalItem = z.infer<typeof CartProposalItemSchema>;

export const CartProposalSchema = z.object({
  proposalMode: ProposalModeSchema.optional(),
  summary: z.string().min(1).max(240),
  budget: z.number().nonnegative().nullable(),
  estimatedSubtotal: z.number().nonnegative().nullable(),
  items: z.array(CartProposalItemSchema).min(1).max(80),
  expectedStore: WalmartStoreSnapshotSchema.nullable().optional(),
  estimatedSavingsNotes: z.array(z.string().max(240)).max(20).default([]),
  warnings: z.array(z.string().max(240)).max(20).default([]),
  manifestId: z.string().min(1).max(120).nullable().optional(),
  recipePlanSummary: z
    .object({
      guestEquivalents: z.number(),
      dishCount: z.number().int().min(0),
      recipeCount: z.number().int().min(0),
      uniqueIngredientCount: z.number().int().min(0),
      auditStatus: z.enum(["passed", "review_required", "blocked"]),
      requiredSearchBatchSizes: z.array(z.number().int().min(0).max(25)).max(40),
      blockingWarningCount: z.number().int().min(0),
    })
    .strict()
    .nullable()
    .optional(),
  approvalEligible: z.boolean().optional(),
  quantityAwareWriteRequired: z.boolean().optional(),
  approvalBlockingIssues: z.array(z.string().max(240)).max(30).optional(),
});
export type CartProposal = z.infer<typeof CartProposalSchema>;

export const ApprovedCartPlanItemSchema = z.object({
  requestId: z.string().min(1).max(80),
  requestedItem: z.string().min(1).max(120),
  candidateId: z.string().min(6).max(80),
  itemId: z.string().max(80).nullable(),
  title: z.string().min(1).max(180),
  sizeText: z.string().max(80).nullable().optional(),
  productUrl: WalmartSafeUrlSchema,
  canonicalProductUrl: WalmartSafeUrlSchema,
  quantity: z.number().int().min(1).max(99),
  unitPrice: z.number().nonnegative().nullable(),
  estimatedLineTotal: z.number().nonnegative().nullable(),
  manifestId: z.string().min(1).max(120).nullable().optional(),
  requirementId: z.string().min(1).max(120).nullable().optional(),
  calculatedPackageCount: z.number().int().min(0).max(999).nullable().optional(),
  quantityAwareWriteRequired: z.boolean().optional(),
  currentWriterSupported: z.boolean().optional(),
  approvalBlockingIssues: z.array(z.string().max(240)).max(20).optional(),
});
export type ApprovedCartPlanItem = z.infer<typeof ApprovedCartPlanItemSchema>;

export const ApprovedCartPlanSchema = z.object({
  planId: z.string().uuid(),
  summary: z.string().min(1).max(240),
  budget: z.number().nonnegative().nullable(),
  estimatedSubtotal: z.number().nonnegative().nullable(),
  items: z.array(ApprovedCartPlanItemSchema).min(1).max(80),
  expectedStore: WalmartStoreSnapshotSchema.nullable().optional(),
  sourceHash: z.string().length(64),
  approvalToken: z.string().min(40).max(240),
});
export type ApprovedCartPlan = z.infer<typeof ApprovedCartPlanSchema>;

export const CurrentWriterEligibilityCodeSchema = z.enum([
  "CURRENT_WRITER_QUANTITY_UNSUPPORTED",
  "CURRENT_WRITER_PROPOSAL_INELIGIBLE",
  "CURRENT_WRITER_RECIPE_QUANTITY_REQUIRED",
]);
export type CurrentWriterEligibilityCode = z.infer<typeof CurrentWriterEligibilityCodeSchema>;

export interface CurrentWriterEligibility {
  eligible: boolean;
  codes: CurrentWriterEligibilityCode[];
  messages: string[];
}

export class CurrentWriterEligibilityError extends Error {
  public readonly codes: CurrentWriterEligibilityCode[];

  public constructor(result: CurrentWriterEligibility) {
    super(result.messages[0] ?? "CURRENT_WRITER_PROPOSAL_INELIGIBLE");
    this.name = "CurrentWriterEligibilityError";
    this.codes = result.codes;
  }
}

export function evaluateCurrentWriterEligibility(
  proposalOrPlan:
    | Pick<CartProposal, "approvalEligible" | "approvalBlockingIssues" | "items">
    | Pick<ApprovedCartPlan, "items">,
): CurrentWriterEligibility {
  const codes = new Set<CurrentWriterEligibilityCode>();
  const messages = new Set<string>();
  const maybeProposal = proposalOrPlan as Partial<CartProposal>;
  if (maybeProposal.approvalEligible === false || (maybeProposal.approvalBlockingIssues?.length ?? 0) > 0) {
    codes.add("CURRENT_WRITER_PROPOSAL_INELIGIBLE");
    messages.add("CURRENT_WRITER_PROPOSAL_INELIGIBLE: proposal is not approval eligible.");
  }
  for (const item of proposalOrPlan.items) {
    if (item.quantity !== 1) {
      codes.add("CURRENT_WRITER_QUANTITY_UNSUPPORTED");
      messages.add("CURRENT_WRITER_QUANTITY_UNSUPPORTED: current writer supports quantity-one items only.");
    }
    if (item.quantityAwareWriteRequired === true || (item.calculatedPackageCount ?? 1) > 1) {
      codes.add("CURRENT_WRITER_RECIPE_QUANTITY_REQUIRED");
      messages.add("CURRENT_WRITER_RECIPE_QUANTITY_REQUIRED: recipe-backed multi-package proposals are review-only.");
    }
    if ((item as Partial<CartProposalItem>).currentWriterSupported === false) {
      codes.add("CURRENT_WRITER_PROPOSAL_INELIGIBLE");
      messages.add("CURRENT_WRITER_PROPOSAL_INELIGIBLE: proposal item is not supported by the current writer.");
    }
    if (((item as Partial<CartProposalItem>).approvalBlockingIssues?.length ?? 0) > 0) {
      codes.add("CURRENT_WRITER_PROPOSAL_INELIGIBLE");
      messages.add("CURRENT_WRITER_PROPOSAL_INELIGIBLE: proposal has approval-blocking issues.");
    }
  }
  return {
    eligible: codes.size === 0,
    codes: [...codes],
    messages: [...messages],
  };
}

export function assertCurrentWriterEligibleProposal(proposal: CartProposal): void {
  const result = evaluateCurrentWriterEligibility(proposal);
  if (!result.eligible) {
    throw new CurrentWriterEligibilityError(result);
  }
}

export function assertCurrentWriterEligiblePlan(plan: ApprovedCartPlan): void {
  const result = evaluateCurrentWriterEligibility(plan);
  if (!result.eligible) {
    throw new CurrentWriterEligibilityError(result);
  }
}

export const CartExecutionItemResultSchema = z.object({
  requestId: z.string().max(80),
  itemId: z.string().max(80).nullable(),
  title: z.string().max(180),
  requestedQuantity: z.number().int().min(1).max(99),
  verifiedQuantity: z.number().int().min(0).max(99).nullable(),
  status: z.enum(["added", "already_present", "failed", "skipped", "ready_to_add"]),
  message: z.string().max(300),
});
export type CartExecutionItemResult = z.infer<typeof CartExecutionItemResultSchema>;

export const CartExecutionReportSchema = z.object({
  planId: z.string().uuid(),
  status: z.enum(["completed", "partial", "failed", "blocked", "read_only"]),
  checkoutInvoked: z.literal(false),
  results: z.array(CartExecutionItemResultSchema),
  finalCart: CartSnapshotSchema.nullable(),
  subtotalVerified: z.boolean(),
  warnings: z.array(z.string().max(240)).max(20),
  storeVerification: z.array(StoreVerificationResultSchema).max(12).optional(),
});
export type CartExecutionReport = z.infer<typeof CartExecutionReportSchema>;

export const SmartCartToolNameSchema = z.enum([
  "get_walmart_context",
  "present_meal_plan",
  "calculate_recipe_manifest",
  "search_walmart_products",
  "get_visible_product_candidates",
  "batch_search_walmart_products",
  "revalidate_walmart_candidates",
  "get_current_cart_snapshot",
  "present_cart_proposal",
]);
export type SmartCartToolName = z.infer<typeof SmartCartToolNameSchema>;

export const ToolCallSchema = z.object({
  callId: z.string().min(1).max(120),
  toolName: SmartCartToolNameSchema,
  arguments: z.record(z.string(), z.unknown()),
  turnId: z.string().uuid(),
  openAIResponseId: z.string().min(1).max(120),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ToolOutputSchema = z.object({
  callId: z.string().min(1).max(120),
  toolName: SmartCartToolNameSchema,
  turnId: z.string().uuid(),
  openAIResponseId: z.string().min(1).max(120),
  output: z.unknown(),
});
export type ToolOutput = z.infer<typeof ToolOutputSchema>;

export const SmartCartErrorCodeSchema = z.enum([
  "CONVERSATION_EXPIRED",
  "INVALID_REQUEST",
  "INVALID_TOOL_OUTPUT",
  "TOOL_OUTPUT_CONFLICT",
  "TURN_IN_PROGRESS",
  "UNEXPECTED_TOOL_OUTPUT",
  "OPENAI_API_KEY_MISSING",
  "OPENAI_REQUEST_FAILED",
  "RECIPE_MANIFEST_REQUIRED",
  "RECIPE_MANIFEST_NOT_FOUND",
  "RECIPE_MANIFEST_STALE",
  "RECIPE_MANIFEST_BLOCKED",
  "RECIPE_MANIFEST_REQUIREMENT_MISMATCH",
  "RECIPE_MANIFEST_INCOMPLETE",
  "RECIPE_CANDIDATE_NOT_ALLOWED",
  "RECIPE_CANDIDATE_STALE",
  "RECIPE_CANDIDATE_MANIFEST_MISMATCH",
  "RECIPE_ALTERNATIVE_NOT_ALLOWED",
  "RECIPE_CANDIDATE_INGREDIENT_MISMATCH",
  "RECIPE_CANDIDATE_FORM_MISMATCH",
  "RECIPE_CANDIDATE_REVIEW_REQUIRED",
  "RECIPE_MANIFEST_REVISION_LIMIT",
  "RECIPE_MANIFEST_REPEATED_BLOCKED_OUTPUT",
  "CURRENT_WRITER_QUANTITY_UNSUPPORTED",
  "CURRENT_WRITER_PROPOSAL_INELIGIBLE",
  "CURRENT_WRITER_RECIPE_QUANTITY_REQUIRED",
]);
export type SmartCartErrorCode = z.infer<typeof SmartCartErrorCodeSchema>;

export const ChatRequestSchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    message: z.string().max(4000).optional(),
    toolOutputs: z.array(ToolOutputSchema).default([]),
    approvedPlan: ApprovedCartPlanSchema.nullable().optional(),
  })
  .refine((value) => Boolean(value.message?.trim()) || value.toolOutputs.length > 0, {
    message: "message or toolOutputs is required",
  });
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export const ChatResponseSchema = z.object({
  conversationId: z.string().uuid(),
  turnId: z.string().uuid().nullable(),
  assistantText: z.string().nullable(),
  toolCalls: z.array(ToolCallSchema),
  mealPlanDraft: MealPlanDraftSchema.nullable().optional(),
  cartProposal: CartProposalSchema.nullable(),
  approvedPlan: ApprovedCartPlanSchema.nullable().optional(),
  status: z.enum(["completed", "requires_tools", "meal_plan_ready", "proposal_ready", "error"]),
  error: z.string().max(400).optional(),
  errorCode: SmartCartErrorCodeSchema.optional(),
  diagnostics: z.record(z.string(), z.unknown()).optional(),
});
export type ChatResponse = z.infer<typeof ChatResponseSchema>;

export const ProposalApprovalRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  proposal: CartProposalSchema,
});
export type ProposalApprovalRequest = z.infer<typeof ProposalApprovalRequestSchema>;

export function normalizeWalmartStoreKey(value: string | null | undefined): string | null {
  const normalized = String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bstore\s*(?:#|number|no\.?)?\s*\d{3,6}\b/gi, " ")
    .replace(/\b#\s*\d{3,6}\b/g, " ")
    .replace(/\b(?:walmart|supercenter|neighborhood\s+market)\b/gi, " ")
    .replace(/\.{2,}/g, " ")
    .replace(/[^a-z0-9]+/gi, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-");
  return normalized || null;
}

export function extractVisibleWalmartStoreId(value: string | null | undefined): string | null {
  const text = String(value ?? "");
  const match =
    text.match(/\bstore\s*(?:#|number|no\.?)?\s*(\d{3,6})\b/i) ?? text.match(/\b#\s*(\d{3,6})\b/);
  return match?.[1] ?? null;
}

export function walmartStoreSnapshotsMatch(
  expected: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null | undefined,
  observed: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null | undefined,
): boolean {
  if (!expected || !observed) {
    return false;
  }
  if (expected.visibleStoreId && observed.visibleStoreId) {
    return expected.visibleStoreId === observed.visibleStoreId;
  }
  const expectedKey = normalizeWalmartStoreKey(expected.normalizedStoreKey);
  const observedKey = normalizeWalmartStoreKey(observed.normalizedStoreKey);
  if (!expectedKey || !observedKey) {
    return false;
  }
  if (expectedKey === observedKey) {
    return true;
  }
  const [shorter, longer] =
    expectedKey.length <= observedKey.length
      ? [expectedKey, observedKey]
      : [observedKey, expectedKey];
  return shorter.length >= 12 && longer.startsWith(shorter);
}

export function getToolInputSchema(toolName: SmartCartToolName): z.ZodTypeAny {
  switch (toolName) {
    case "get_walmart_context":
    case "get_current_cart_snapshot":
      return z.object({}).strict();
    case "search_walmart_products":
      return SearchWalmartProductsInputSchema.strict();
    case "present_meal_plan":
      return ModelMealPlanDraftSchema;
    case "calculate_recipe_manifest":
      return ModelRecipeManifestInputSchema;
    case "get_visible_product_candidates":
      return CandidateRequestSchema.strict();
    case "batch_search_walmart_products":
      return BatchSearchWalmartProductsInputSchema;
    case "revalidate_walmart_candidates":
      return ModelRevalidateWalmartCandidatesInputSchema;
    case "present_cart_proposal":
      return ModelCartProposalSchema.strict();
  }
}

export function getToolOutputSchema(toolName: SmartCartToolName): z.ZodTypeAny {
  switch (toolName) {
    case "get_walmart_context":
      return RetailerContextSchema;
    case "search_walmart_products":
      return SearchStatusSchema;
    case "present_meal_plan":
      return MealPlanDraftSchema;
    case "calculate_recipe_manifest":
      return RecipeManifestOutputSchema;
    case "get_visible_product_candidates":
      return GetVisibleProductCandidatesOutputSchema;
    case "batch_search_walmart_products":
      return BatchSearchWalmartProductsOutputSchema;
    case "revalidate_walmart_candidates":
      return RevalidateWalmartCandidatesOutputSchema;
    case "get_current_cart_snapshot":
      return CartSnapshotSchema;
    case "present_cart_proposal":
      return CartProposalSchema;
  }
}
