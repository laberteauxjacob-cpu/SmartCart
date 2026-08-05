import Decimal from "decimal.js";
import { z } from "zod";

Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

export const MassUnitSchema = z.enum(["milligram", "gram", "kilogram", "ounce", "pound"]);
export const VolumeUnitSchema = z.enum([
  "milliliter",
  "liter",
  "teaspoon",
  "tablespoon",
  "fluid_ounce",
  "cup",
  "pint",
  "quart",
  "gallon",
]);
export const CountUnitSchema = z.enum(["each", "dozen"]);
export const IngredientUnitSchema = z.union([MassUnitSchema, VolumeUnitSchema, CountUnitSchema]);
export const YieldUnitSchema = z.enum(["serving", "piece", "batch", "each", "dozen"]);
export const QuantityDimensionSchema = z.enum(["mass", "volume", "count"]);
export const AuditSeveritySchema = z.enum(["info", "warning", "error"]);
export const AuditStatusSchema = z.enum(["passed", "review_required", "blocked"]);
export const RecipeConfidenceSchema = z.enum(["high", "medium", "low"]);
export const RecipeProvenanceTypeSchema = z.enum(["curated", "user_provided", "generated"]);
export const RoundingPolicySchema = z.enum(["none", "ceil", "nearest"]);
export const RecipeCategorySchema = z.enum([
  "grazing",
  "hummus",
  "cold_dip",
  "hot_dip",
  "meatballs",
  "sauce",
  "dressing",
  "appetizer",
  "roasted_meat",
  "fried_meat",
  "casserole",
  "pasta",
  "potato_side",
  "vegetable_side",
  "salad",
  "yeast_bread",
  "quick_bread",
  "macaroni_and_cheese",
  "fruit_service",
  "brownies",
  "cookies",
  "cupcakes",
  "buttercream",
  "popcorn",
  "snack",
  "custom",
]);
export const DensitySourceSchema = z.enum(["built_in", "user_provided", "generated"]);

export type MassUnit = z.infer<typeof MassUnitSchema>;
export type VolumeUnit = z.infer<typeof VolumeUnitSchema>;
export type CountUnit = z.infer<typeof CountUnitSchema>;
export type IngredientUnit = z.infer<typeof IngredientUnitSchema>;
export type QuantityDimension = z.infer<typeof QuantityDimensionSchema>;
export type AuditStatus = z.infer<typeof AuditStatusSchema>;
export type RecipeConfidence = z.infer<typeof RecipeConfidenceSchema>;
export type RoundingPolicy = z.infer<typeof RoundingPolicySchema>;
export type RecipeCategory = z.infer<typeof RecipeCategorySchema>;
export type DensitySource = z.infer<typeof DensitySourceSchema>;

export const RecipeAuditIssueCodeSchema = z.enum([
  "INVALID_RECIPE_YIELD",
  "INVALID_INGREDIENT_QUANTITY",
  "UNKNOWN_INGREDIENT",
  "UNIT_DIMENSION_MISMATCH",
  "DENSITY_REQUIRED",
  "SUBRECIPE_CYCLE",
  "MISSING_RECIPE",
  "INVALID_SERVICE_GROUP_SHARE",
  "EMPTY_AUDIENCE",
  "IMPLAUSIBLE_RECIPE_RATIO",
  "GENERATED_LARGE_SCALE_REVIEW_REQUIRED",
  "MANIFEST_REQUIREMENT_MISSING",
  "PANTRY_CONVERSION_UNAVAILABLE",
  "PACKAGE_CONTENT_UNRESOLVED",
  "PACKAGE_DIMENSION_MISMATCH",
  "PACKAGE_UNDERCOVERAGE",
  "VARIABLE_WEIGHT_REVIEW_REQUIRED",
  "PURCHASE_LIMIT_EXCEEDED",
  "INCOMPATIBLE_INGREDIENT_MERGE",
  "BUILTIN_INGREDIENT_OVERRIDE",
  "DUPLICATE_INGREDIENT_ID",
  "UNKNOWN_GENERATED_INGREDIENT",
  "CUSTOM_INGREDIENT_PREFIX_REQUIRED",
  "INGREDIENT_ALIAS_AMBIGUOUS",
  "DUPLICATE_AUDIENCE_SEGMENT_ID",
  "DUPLICATE_SERVICE_GROUP_ID",
  "DUPLICATE_DISH_ID",
  "DUPLICATE_RECIPE_ID",
  "DUPLICATE_DENSITY_ENTRY",
  "UNKNOWN_AUDIENCE_SEGMENT_REFERENCE",
  "UNKNOWN_SERVICE_GROUP_REFERENCE",
  "UNKNOWN_COMPONENT_RECIPE",
  "YIELD_UNIT_MISMATCH",
  "ZERO_EFFECTIVE_DISH_DEMAND",
  "EMPTY_SERVICE_GROUP",
  "UNKNOWN_RECIPE_TEMPLATE",
  "TEMPLATE_INCOMPLETE",
  "TEMPLATE_COMPONENT_MISSING",
  "TEMPLATE_SOURCE_UNVERIFIED",
]);
export type RecipeAuditIssueCode = z.infer<typeof RecipeAuditIssueCodeSchema>;

export const QuantitySchema = z
  .object({
    value: z.number().finite(),
    unit: IngredientUnitSchema,
  })
  .strict();
export type Quantity = z.infer<typeof QuantitySchema>;

export const YieldQuantitySchema = z
  .object({
    value: z.number().finite(),
    unit: YieldUnitSchema,
  })
  .strict();
export type YieldQuantity = z.infer<typeof YieldQuantitySchema>;

export const RecipeAuditIssueSchema = z
  .object({
    code: RecipeAuditIssueCodeSchema,
    severity: AuditSeveritySchema,
    message: z.string().min(1).max(360),
    blocksShopping: z.boolean(),
    recipeId: z.string().max(120).nullable().default(null),
    requirementId: z.string().max(120).nullable().default(null),
    dishId: z.string().max(120).nullable().default(null),
    context: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type RecipeAuditIssue = z.infer<typeof RecipeAuditIssueSchema>;

export const IngredientDefinitionSchema = z
  .object({
    ingredientId: z.string().min(1).max(120),
    displayName: z.string().min(1).max(160),
    aliases: z.array(z.string().min(1).max(120)).default([]),
    dimension: QuantityDimensionSchema,
    form: z.string().max(120).nullable().default(null),
    preparation: z.string().max(120).nullable().default(null),
    substitutionGroup: z.string().max(120).nullable().default(null),
    densityReference: z.string().max(120).nullable().default(null),
    preferredSearchQuery: z.string().min(1).max(160),
    shoppingUnit: IngredientUnitSchema.optional(),
    packagePreference: z.string().max(160).optional(),
    ambiguousMergeOf: z.array(z.string().max(120)).default([]),
  })
  .strict();
export type IngredientDefinition = z.infer<typeof IngredientDefinitionSchema>;

export const DensityConversionSchema = z
  .object({
    ingredientId: z.string().min(1).max(120),
    gramsPerMilliliter: z.number().positive(),
    reference: z.string().min(1).max(160),
    source: DensitySourceSchema.default("generated"),
  })
  .strict();
export type DensityConversion = z.infer<typeof DensityConversionSchema>;

export const AudienceSegmentSchema = z
  .object({
    segmentId: z.string().min(1).max(80),
    label: z.string().min(1).max(120),
    count: z.number().int().min(0),
    servingMultiplier: z.number().min(0).max(5),
  })
  .strict();
export type AudienceSegment = z.infer<typeof AudienceSegmentSchema>;

export const ServiceGroupSchema = z
  .object({
    groupId: z.string().min(1).max(80),
    label: z.string().min(1).max(120),
    audienceSegmentIds: z.array(z.string().min(1).max(80)).min(1),
    servingsPerGuestEquivalent: z.number().min(0),
    bufferPercent: z.number().min(0).max(200).default(0),
  })
  .strict();
export type ServiceGroup = z.infer<typeof ServiceGroupSchema>;

export const DishDemandSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("shared_service_group"),
      groupId: z.string().min(1).max(80),
      shareWithinGroup: z.number().min(0).max(1),
      roundingPolicy: RoundingPolicySchema.default("ceil"),
    })
    .strict(),
  z
    .object({
      mode: z.literal("independent"),
      audienceSegmentIds: z.array(z.string().min(1).max(80)).min(1),
      participationRate: z.number().min(0).max(1),
      servingsPerParticipatingGuest: z.number().min(0),
      bufferPercent: z.number().min(0).max(200).default(0),
      roundingPolicy: RoundingPolicySchema.default("ceil"),
    })
    .strict(),
  z
    .object({
      mode: z.literal("fixed"),
      target: YieldQuantitySchema,
      roundingPolicy: RoundingPolicySchema.default("none"),
    })
    .strict(),
]);
export type DishDemand = z.infer<typeof DishDemandSchema>;

export const DishDefinitionSchema = z
  .object({
    dishId: z.string().min(1).max(100),
    name: z.string().min(1).max(160),
    recipeId: z.string().min(1).max(120),
    demand: DishDemandSchema,
    required: z.boolean().default(true),
  })
  .strict();
export type DishDefinition = z.infer<typeof DishDefinitionSchema>;

export const RecipeIngredientLineSchema = z
  .object({
    ingredientId: z.string().min(1).max(120),
    quantity: QuantitySchema,
    required: z.boolean().default(true),
    displayName: z.string().max(160).optional(),
    form: z.string().max(120).nullable().optional(),
    preparation: z.string().max(120).nullable().optional(),
  })
  .strict();
export type RecipeIngredientLine = z.infer<typeof RecipeIngredientLineSchema>;

export const RecipeComponentSchema = z
  .object({
    recipeId: z.string().min(1).max(120),
    batchesPerBaseYield: z.number().positive(),
  })
  .strict();
export type RecipeComponent = z.infer<typeof RecipeComponentSchema>;

export const RecipeDefinitionSchema = z
  .object({
    recipeId: z.string().min(1).max(120),
    name: z.string().min(1).max(180),
    category: z.preprocess(
      (value) => (typeof value === "string" ? normalizeRecipeCategory(value) : value),
      RecipeCategorySchema,
    ),
    templateId: z.string().min(1).max(120).nullable().optional(),
    provenance: z
      .object({
        type: RecipeProvenanceTypeSchema,
        label: z.string().min(1).max(160),
      })
      .strict(),
    confidence: RecipeConfidenceSchema,
    baseYield: YieldQuantitySchema,
    ingredients: z.array(RecipeIngredientLineSchema).default([]),
    components: z.array(RecipeComponentSchema).default([]),
    notes: z.string().max(600).optional(),
  })
  .strict();
export type RecipeDefinition = z.infer<typeof RecipeDefinitionSchema>;

export const RecipeTemplateSchema = z
  .object({
    templateId: z.string().min(1).max(120),
    canonicalName: z.string().min(1).max(180),
    category: RecipeCategorySchema,
    version: z.string().min(1).max(40),
    provenance: z
      .object({
        type: z.literal("curated"),
        label: z.string().min(1).max(160),
      })
      .strict(),
    sourceLabel: z.string().min(1).max(240),
    sourceMetadata: z
      .object({
        sourceId: z.string().min(1).max(120),
        sourceType: z.enum(["public_domain", "institutional", "internally_authored"]),
        sourceTitle: z.string().min(1).max(180),
        sourceOrganization: z.string().min(1).max(180),
        sourceUrl: z.string().url().nullable(),
        reviewedAt: z.string().min(1).max(40),
        formulaVersion: z.string().min(1).max(40),
        notes: z.string().max(300),
      })
      .strict(),
    baseYield: YieldQuantitySchema,
    ingredients: z.array(RecipeIngredientLineSchema).default([]),
    components: z.array(RecipeComponentSchema).default([]),
    essentialIngredientGroups: z.array(z.array(z.string().min(1).max(120)).min(1)).default([]),
    supportedYieldUnits: z.array(YieldUnitSchema).min(1),
    confidence: z.literal("high"),
  })
  .strict();
export type RecipeTemplate = z.infer<typeof RecipeTemplateSchema>;

export const PantryInventoryItemSchema = z.discriminatedUnion("status", [
  z
    .object({
      ingredientId: z.string().min(1).max(120),
      status: z.literal("known_quantity"),
      quantity: QuantitySchema,
    })
    .strict(),
  z
    .object({
      ingredientId: z.string().min(1).max(120),
      status: z.literal("available_unspecified"),
    })
    .strict(),
]);
export type PantryInventoryItem = z.infer<typeof PantryInventoryItemSchema>;

export const RecipeManifestInputSchema = z
  .object({
    planningMetadata: z
      .object({
        planId: z.string().max(120).optional(),
        title: z.string().max(180).optional(),
        eventType: z.string().max(120).optional(),
      })
      .strict()
      .default({}),
    audienceSegments: z.array(AudienceSegmentSchema).min(1),
    serviceGroups: z.array(ServiceGroupSchema).default([]),
    dishes: z.array(DishDefinitionSchema).min(1),
    recipes: z.array(RecipeDefinitionSchema).min(1),
    pantryInventory: z.array(PantryInventoryItemSchema).default([]),
    customIngredients: z.array(IngredientDefinitionSchema).default([]),
    densityRegistry: z.array(DensityConversionSchema).default([]),
  })
  .strict();
export type RecipeManifestInput = z.infer<typeof RecipeManifestInputSchema>;

export const DishTargetSchema = z
  .object({
    dishId: z.string().max(100),
    recipeId: z.string().max(120),
    name: z.string().max(160),
    mode: z.enum(["shared_service_group", "independent", "fixed"]),
    targetOutput: YieldQuantitySchema,
    unroundedTarget: z.number(),
    scaleFactor: z.number(),
    audienceGuestEquivalents: z.number(),
    bufferPercent: z.number(),
    sourceSummary: z.string().max(240),
  })
  .strict();
export type DishTarget = z.infer<typeof DishTargetSchema>;

export const RequirementContributionSchema = z
  .object({
    dishId: z.string().max(100),
    dishName: z.string().max(160),
    recipeId: z.string().max(120),
    recipeName: z.string().max(180),
    path: z.array(z.string().max(180)).min(1),
    quantity: QuantitySchema,
    canonicalQuantity: QuantitySchema,
    scaleFactor: z.number(),
  })
  .strict();
export type RequirementContribution = z.infer<typeof RequirementContributionSchema>;

export const ConsolidatedIngredientRequirementSchema = z
  .object({
    requirementId: z.string().min(1).max(120),
    ingredientId: z.string().min(1).max(120),
    displayName: z.string().min(1).max(160),
    form: z.string().max(120).nullable(),
    dimension: QuantityDimensionSchema,
    requiredQuantity: QuantitySchema,
    requiredQuantityDisplay: z.string().min(1).max(120),
    pantryQuantityApplied: QuantitySchema.nullable(),
    remainingQuantity: QuantitySchema,
    remainingQuantityDisplay: z.string().min(1).max(120),
    required: z.boolean(),
    usedBy: z.array(z.string().max(160)).max(80),
    contributingRecipes: z.array(z.string().max(180)).max(80),
    contributions: z.array(RequirementContributionSchema).max(200),
    preferredSearchQuery: z.string().min(1).max(160),
    preferredPackageText: z.string().max(160),
    confidence: RecipeConfidenceSchema,
    auditStatus: AuditStatusSchema,
    traceabilityPaths: z.array(z.string().max(320)).max(200),
  })
  .strict();
export type ConsolidatedIngredientRequirement = z.infer<
  typeof ConsolidatedIngredientRequirementSchema
>;

export const ManifestSearchBatchSchema = z
  .object({
    batchIndex: z.number().int().min(0),
    requirementIds: z.array(z.string().max(120)).max(25),
  })
  .strict();
export type ManifestSearchBatch = z.infer<typeof ManifestSearchBatchSchema>;

export const RecipeCatalogCandidateSummarySchema = z
  .object({
    requirementId: z.string().min(1).max(120),
    candidateId: z.string().min(1).max(120),
    title: z.string().min(1).max(180),
    brand: z.string().max(80).nullable(),
    sizeText: z.string().max(120).nullable(),
    currentPrice: z.number().nonnegative().nullable(),
    providerSource: z.string().min(1).max(80),
    proposalState: z.string().min(1).max(80),
  })
  .strict();
export type RecipeCatalogCandidateSummary = z.infer<
  typeof RecipeCatalogCandidateSummarySchema
>;

export const RecipeCatalogResolutionSummarySchema = z
  .object({
    status: z.enum(["complete", "complete_with_estimates", "incomplete_review_required", "blocked"]),
    totalRequirements: z.number().int().nonnegative(),
    catalogHits: z.number().int().nonnegative(),
    staleHits: z.number().int().nonnegative(),
    revalidations: z.number().int().nonnegative(),
    broadLiveSearchRequired: z.number().int().nonnegative(),
    liveSearchBudget: z.number().int().nonnegative(),
    liveSearchBudgetUsed: z.number().int().nonnegative(),
    unresolvedRequirementIds: z.array(z.string().min(1).max(120)).max(200),
    browserWorkRequirementIds: z.array(z.string().min(1).max(120)).max(200),
    targetedRevalidationRequirementIds: z.array(z.string().min(1).max(120)).max(200),
    liveSearchRequirementIds: z.array(z.string().min(1).max(120)).max(200),
    catalogCandidates: z.array(RecipeCatalogCandidateSummarySchema).max(200),
    zeroWriteActions: z.literal(true),
    checkoutInvoked: z.literal(false),
  })
  .strict();
export type RecipeCatalogResolutionSummary = z.infer<
  typeof RecipeCatalogResolutionSummarySchema
>;

export const RecipeUsageSchema = z
  .object({
    dishId: z.string().max(100),
    recipeId: z.string().max(120),
    targetOutput: YieldQuantitySchema,
    baseYield: YieldQuantitySchema,
    scaleFactor: z.number(),
  })
  .strict();
export type RecipeUsage = z.infer<typeof RecipeUsageSchema>;

export const PerServingPlausibilityMetricSchema = z
  .object({
    recipeId: z.string().max(120),
    recipeName: z.string().max(180),
    category: RecipeCategorySchema,
    dishId: z.string().max(100).nullable(),
    outputValue: z.number(),
    outputUnit: YieldUnitSchema,
    metrics: z.record(z.string(), z.number().nullable()),
    issueCodes: z.array(RecipeAuditIssueCodeSchema).default([]),
  })
  .strict();
export type PerServingPlausibilityMetric = z.infer<typeof PerServingPlausibilityMetricSchema>;

export const NormalizedRecipeIngredientSchema = z
  .object({
    ingredientId: z.string().min(1).max(120),
    displayName: z.string().min(1).max(160),
    quantity: QuantitySchema,
    quantityDisplay: z.string().min(1).max(120),
    required: z.boolean(),
  })
  .strict();
export type NormalizedRecipeIngredient = z.infer<typeof NormalizedRecipeIngredientSchema>;

export const NormalizedRecipePlanSchema = z
  .object({
    recipeId: z.string().min(1).max(120),
    dishId: z.string().min(1).max(120),
    name: z.string().min(1).max(180),
    templateId: z.string().min(1).max(120).nullable(),
    category: RecipeCategorySchema,
    provenance: z.object({ type: RecipeProvenanceTypeSchema, label: z.string().min(1).max(160) }).strict(),
    sourceMetadata: RecipeTemplateSchema.shape.sourceMetadata.nullable(),
    baseYield: YieldQuantitySchema,
    targetYield: YieldQuantitySchema,
    scaleFactor: z.number(),
    scaledIngredients: z.array(NormalizedRecipeIngredientSchema).max(200),
    scaledComponents: z.array(RecipeComponentSchema).max(40),
    auditStatus: AuditStatusSchema,
    warnings: z.array(z.string().max(240)).max(40),
  })
  .strict();
export type NormalizedRecipePlan = z.infer<typeof NormalizedRecipePlanSchema>;

export const RecipeManifestOutputSchema = z
  .object({
    manifestId: z.string().min(1).max(120),
    sourceHash: z.string().length(64),
    normalizedInputHash: z.string().length(64),
    auditStatus: AuditStatusSchema,
    guestEquivalents: z.number(),
    dishTargets: z.array(DishTargetSchema),
    dishScaleFactors: z.record(z.string(), z.number()),
    recipeUsages: z.array(RecipeUsageSchema),
    recipeScaleFactors: z.record(z.string(), z.number()),
    normalizedRecipePlan: z.array(NormalizedRecipePlanSchema),
    perServingPlausibility: z.array(PerServingPlausibilityMetricSchema),
    densityRegistry: z.array(DensityConversionSchema),
    ingredientRequirements: z.array(ConsolidatedIngredientRequirementSchema),
    auditIssues: z.array(RecipeAuditIssueSchema),
    internalSearchBatchPlan: z.array(ManifestSearchBatchSchema),
    catalogResolution: RecipeCatalogResolutionSummarySchema.optional(),
    zeroWriteActions: z.literal(true),
    checkoutInvoked: z.literal(false),
  })
  .strict();
export type RecipeManifestOutput = z.infer<typeof RecipeManifestOutputSchema>;

export const PackageDescriptorSchema = z
  .object({
    packageId: z.string().min(1).max(120),
    dimension: QuantityDimensionSchema,
    amountPerUnit: QuantitySchema,
    unitsPerPackage: z.number().int().min(1).max(999),
    totalContents: QuantitySchema,
    displayText: z.string().min(1).max(160),
    variableWeight: z.boolean(),
    minimumContents: QuantitySchema.nullable(),
    maximumContents: QuantitySchema.nullable(),
    purchaseLimit: z.number().int().min(1).max(999).nullable(),
    confidence: RecipeConfidenceSchema,
    parseSource: z.enum(["sizeText", "title", "manual"]),
  })
  .strict();
export type PackageDescriptor = z.infer<typeof PackageDescriptorSchema>;

export const PackageDescriptorParseResultSchema = z
  .object({
    ok: z.boolean(),
    descriptor: PackageDescriptorSchema.nullable(),
    issues: z.array(RecipeAuditIssueSchema),
  })
  .strict();
export type PackageDescriptorParseResult = z.infer<typeof PackageDescriptorParseResultSchema>;

export const PackageCoverageSchema = z
  .object({
    packageCount: z.number().int().min(0).max(999),
    requiredCanonicalAmount: QuantitySchema,
    contentsPerPackage: QuantitySchema,
    totalPurchasedAmount: QuantitySchema,
    coverageAmount: QuantitySchema,
    overageAmount: QuantitySchema,
    overagePercent: z.number(),
    shortageAmount: QuantitySchema,
    purchaseLimitStatus: z.enum(["ok", "exceeded", "unknown"]),
    variableWeightStatus: z.enum(["fixed", "conservative_minimum", "review_required"]),
    coverageStatus: z.enum(["covered", "undercovered", "blocked", "review_required"]),
    confidence: RecipeConfidenceSchema,
    issues: z.array(RecipeAuditIssueSchema),
  })
  .strict();
export type PackageCoverage = z.infer<typeof PackageCoverageSchema>;

export interface ConversionFailure {
  ok: false;
  issue: RecipeAuditIssue;
}

export interface ConversionSuccess {
  ok: true;
  quantity: Quantity;
}

export type ConversionResult = ConversionFailure | ConversionSuccess;

const MASS_FACTORS_TO_GRAM: Record<MassUnit, Decimal> = {
  milligram: new Decimal("0.001"),
  gram: new Decimal(1),
  kilogram: new Decimal(1000),
  ounce: new Decimal("28.349523125"),
  pound: new Decimal("453.59237"),
};

const VOLUME_FACTORS_TO_MILLILITER: Record<VolumeUnit, Decimal> = {
  milliliter: new Decimal(1),
  liter: new Decimal(1000),
  teaspoon: new Decimal("4.92892159375"),
  tablespoon: new Decimal("14.78676478125"),
  fluid_ounce: new Decimal("29.5735295625"),
  cup: new Decimal("236.5882365"),
  pint: new Decimal("473.176473"),
  quart: new Decimal("946.352946"),
  gallon: new Decimal("3785.411784"),
};

const COUNT_FACTORS_TO_EACH: Record<CountUnit, Decimal> = {
  each: new Decimal(1),
  dozen: new Decimal(12),
};

const MASS_UNITS = new Set<IngredientUnit>(MassUnitSchema.options);
const VOLUME_UNITS = new Set<IngredientUnit>(VolumeUnitSchema.options);

function issue(
  code: RecipeAuditIssueCode,
  severity: "info" | "warning" | "error",
  message: string,
  context: Record<string, unknown> = {},
  ids: Partial<Pick<RecipeAuditIssue, "recipeId" | "requirementId" | "dishId">> = {},
): RecipeAuditIssue {
  return RecipeAuditIssueSchema.parse({
    code,
    severity,
    message,
    blocksShopping: severity === "error",
    recipeId: ids.recipeId ?? null,
    requirementId: ids.requirementId ?? null,
    dishId: ids.dishId ?? null,
    context,
  });
}

function decimal(value: number | string | Decimal): Decimal {
  return value instanceof Decimal ? value : new Decimal(String(value));
}

function toStableNumber(value: Decimal, decimalPlaces = 6): number {
  return Number(value.toDecimalPlaces(decimalPlaces).toString());
}

function normalizeDecimalString(value: Decimal, decimalPlaces = 6): string {
  const fixed = value.toDecimalPlaces(decimalPlaces).toFixed();
  return fixed.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function positiveOrZero(value: Decimal): Decimal {
  return value.isNegative() ? new Decimal(0) : value;
}

function ceilDecimal(value: Decimal): Decimal {
  return value.ceil();
}

function roundDecimal(value: Decimal): Decimal {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

function applyRounding(value: Decimal, policy: RoundingPolicy): Decimal {
  if (policy === "ceil") {
    return ceilDecimal(value);
  }
  if (policy === "nearest") {
    return roundDecimal(value);
  }
  return value;
}

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

const RECIPE_CATEGORY_ALIASES: Record<string, RecipeCategory> = {
  brownie: "brownies",
  brownie_bites: "brownies",
  "brownie-bites": "brownies",
  dips: "cold_dip",
  dip: "cold_dip",
  "cold dip": "cold_dip",
  "hot dip": "hot_dip",
  sauces: "sauce",
  dressing: "dressing",
  dressings: "dressing",
  side: "vegetable_side",
  sides: "vegetable_side",
  kids: "fruit_service",
  frosting: "buttercream",
  frostings: "buttercream",
  "roasted chicken": "roasted_meat",
  "roasted-meat": "roasted_meat",
  roasted_meats: "roasted_meat",
  "yeast breads": "yeast_bread",
  yeast_breads: "yeast_bread",
  rolls: "yeast_bread",
  "mac and cheese": "macaroni_and_cheese",
  macaroni_cheese: "macaroni_and_cheese",
  fruit: "fruit_service",
};

export function normalizeRecipeCategory(raw: string): RecipeCategory {
  const direct = raw.trim().toLowerCase().replace(/\s+/g, "_");
  const aliasKey = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const hyphenKey = raw.trim().toLowerCase().replace(/\s+/g, "-");
  const normalized = RECIPE_CATEGORY_ALIASES[direct] ?? RECIPE_CATEGORY_ALIASES[aliasKey] ?? RECIPE_CATEGORY_ALIASES[hyphenKey] ?? direct;
  return RecipeCategorySchema.safeParse(normalized).success ? (normalized as RecipeCategory) : "custom";
}

const MANUAL_INGREDIENT_ALIASES: Record<string, string> = {
  eggs: "eggs-whole",
  "whole eggs": "eggs-whole",
  "large eggs": "eggs-whole",
  "unsalted butter": "butter-unsalted",
  "salted butter": "butter-salted",
  "whole milk": "milk-whole",
  buttermilk: "buttermilk",
  "heavy whipping cream": "cream-heavy",
  "heavy cream": "cream-heavy",
  "powdered sugar": "sugar-powdered",
  "confectioners sugar": "sugar-powdered",
  "confectioners' sugar": "sugar-powdered",
  "brown sugar": "sugar-brown",
  "white sugar": "sugar-granulated",
  "granulated sugar": "sugar-granulated",
  "all purpose flour": "flour-all-purpose",
  "all-purpose flour": "flour-all-purpose",
  "ap flour": "flour-all-purpose",
  "bread flour": "flour-bread",
  "olive oil": "olive-oil",
  "vegetable oil": "neutral-oil",
  "canola oil": "neutral-oil",
  "neutral oil": "neutral-oil",
  "fresh mozzarella": "mozzarella-fresh",
  "shredded mozzarella": "mozzarella-shredded",
  "fresh tomatoes": "tomatoes-fresh",
  "roma tomatoes": "tomatoes-roma-fresh",
  "fresh roma tomatoes": "tomatoes-roma-fresh",
  "crushed canned tomatoes": "tomatoes-crushed-canned",
  "canned crushed tomatoes": "tomatoes-crushed-canned",
  onions: "onions-yellow",
  "yellow onions": "onions-yellow",
  "lemon juice": "lemon-juice",
  "lime juice": "lime-juice",
  "active dry yeast": "yeast-active-dry",
  yeast: "yeast-active-dry",
  vanilla: "vanilla-extract",
  "vanilla extract": "vanilla-extract",
  cocoa: "cocoa-powder",
  "cocoa powder": "cocoa-powder",
  chocolate: "chocolate-chips",
  "chocolate chips": "chocolate-chips",
  breadcrumbs: "breadcrumbs-panko",
  panko: "breadcrumbs-panko",
  "apple cider vinegar": "vinegar-apple-cider",
  "white vinegar": "vinegar-white",
  ketchup: "ketchup",
  mustard: "mustard",
  tahini: "tahini",
};

function ingredientAliasMap(): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const definition of BUILT_IN_INGREDIENTS) {
    for (const value of [definition.ingredientId, definition.displayName, ...definition.aliases]) {
      aliases.set(slug(value), definition.ingredientId);
    }
  }
  for (const [alias, ingredientId] of Object.entries(MANUAL_INGREDIENT_ALIASES)) {
    aliases.set(slug(alias), ingredientId);
  }
  return aliases;
}

export function canonicalIngredientId(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("custom:")) {
    return `custom:${slug(trimmed.slice("custom:".length))}`;
  }
  return ingredientAliasMap().get(slug(trimmed)) ?? trimmed;
}

export function unitDimension(unit: IngredientUnit): QuantityDimension {
  if (MASS_UNITS.has(unit)) {
    return "mass";
  }
  if (VOLUME_UNITS.has(unit)) {
    return "volume";
  }
  return "count";
}

function canonicalUnitForDimension(dimension: QuantityDimension): IngredientUnit {
  if (dimension === "mass") {
    return "gram";
  }
  if (dimension === "volume") {
    return "milliliter";
  }
  return "each";
}

function factorToCanonical(unit: IngredientUnit): Decimal {
  if (MassUnitSchema.safeParse(unit).success) {
    return MASS_FACTORS_TO_GRAM[unit as MassUnit];
  }
  if (VolumeUnitSchema.safeParse(unit).success) {
    return VOLUME_FACTORS_TO_MILLILITER[unit as VolumeUnit];
  }
  return COUNT_FACTORS_TO_EACH[unit as CountUnit];
}

function convertWithinDimension(value: Decimal, fromUnit: IngredientUnit, toUnit: IngredientUnit) {
  return value.mul(factorToCanonical(fromUnit)).div(factorToCanonical(toUnit));
}

function densityFor(
  ingredientId: string | null | undefined,
  registry: DensityConversion[] = DEFAULT_DENSITY_REGISTRY,
): DensityConversion | null {
  if (!ingredientId) {
    return null;
  }
  return (
    registry.find(
      (entry) => entry.ingredientId === ingredientId && entry.source !== "generated",
    ) ?? null
  );
}

export function convertQuantity(
  quantity: Quantity,
  toUnit: IngredientUnit,
  options: { ingredientId?: string | null; densityRegistry?: DensityConversion[] } = {},
): ConversionResult {
  const parsed = QuantitySchema.parse(quantity);
  const fromDimension = unitDimension(parsed.unit);
  const toDimension = unitDimension(toUnit);
  const value = decimal(parsed.value);

  if (fromDimension === toDimension) {
    return {
      ok: true,
      quantity: {
        value: toStableNumber(convertWithinDimension(value, parsed.unit, toUnit)),
        unit: toUnit,
      },
    };
  }

  const density = densityFor(options.ingredientId, options.densityRegistry);
  if (!density || fromDimension === "count" || toDimension === "count") {
    return {
      ok: false,
      issue: issue(
        "DENSITY_REQUIRED",
        "error",
        "A mass-to-volume conversion requires an ingredient-specific density.",
        {
          ingredientId: options.ingredientId ?? null,
          fromUnit: parsed.unit,
          toUnit,
        },
      ),
    };
  }

  if (fromDimension === "volume" && toDimension === "mass") {
    const milliliters = convertWithinDimension(value, parsed.unit, "milliliter");
    const grams = milliliters.mul(density.gramsPerMilliliter);
    return {
      ok: true,
      quantity: {
        value: toStableNumber(grams.div(factorToCanonical(toUnit))),
        unit: toUnit,
      },
    };
  }

  if (fromDimension === "mass" && toDimension === "volume") {
    const grams = convertWithinDimension(value, parsed.unit, "gram");
    const milliliters = grams.div(density.gramsPerMilliliter);
    return {
      ok: true,
      quantity: {
        value: toStableNumber(milliliters.div(factorToCanonical(toUnit))),
        unit: toUnit,
      },
    };
  }

  return {
    ok: false,
    issue: issue("UNIT_DIMENSION_MISMATCH", "error", "Quantity units are not compatible.", {
      fromUnit: parsed.unit,
      toUnit,
    }),
  };
}

function canonicalizeQuantity(
  quantity: Quantity,
  options: { ingredientId?: string | null; densityRegistry?: DensityConversion[] } = {},
): ConversionResult {
  return convertQuantity(quantity, canonicalUnitForDimension(unitDimension(quantity.unit)), options);
}

function quantityDecimal(quantity: Quantity): Decimal {
  return decimal(quantity.value);
}

function makeQuantity(value: Decimal | number | string, unit: IngredientUnit): Quantity {
  return {
    value: toStableNumber(decimal(value)),
    unit,
  };
}

function addQuantities(left: Quantity, right: Quantity): Quantity {
  if (left.unit !== right.unit) {
    throw new Error("Cannot add quantities with different canonical units.");
  }
  return makeQuantity(quantityDecimal(left).plus(right.value), left.unit);
}

export const BUILT_IN_INGREDIENTS: IngredientDefinition[] = [
  ingredient("butter-salted", "Salted butter", "mass", "salted", "salted butter", "pound", [
    "salted butter",
  ]),
  ingredient("butter-unsalted", "Unsalted butter", "mass", "unsalted", "unsalted butter", "pound", [
    "unsalted butter",
  ]),
  ingredient("butter-generic-mixed", "Mixed butter", "mass", "ambiguous", "butter", "pound", [
    "butter",
  ], ["butter-salted", "butter-unsalted"]),
  ingredient("mozzarella-fresh", "Fresh mozzarella", "mass", "fresh", "fresh mozzarella", "pound"),
  ingredient(
    "mozzarella-shredded",
    "Shredded mozzarella",
    "mass",
    "shredded",
    "shredded mozzarella",
    "pound",
  ),
  ingredient("parmesan-grated", "Grated Parmesan", "mass", "grated", "grated parmesan", "pound"),
  ingredient("milk-whole", "Whole milk", "volume", "whole", "whole milk", "gallon", ["whole milk"]),
  ingredient("buttermilk", "Buttermilk", "volume", null, "buttermilk", "gallon"),
  ingredient("cream-heavy", "Heavy cream", "volume", null, "heavy cream", "quart"),
  ingredient("sour-cream", "Sour cream", "mass", null, "sour cream", "pound"),
  ingredient("cream-cheese", "Cream cheese", "mass", null, "cream cheese", "pound"),
  ingredient("olive-oil", "Olive oil", "volume", null, "olive oil", "gallon"),
  ingredient("neutral-oil", "Neutral frying oil", "volume", null, "vegetable oil", "gallon", [
    "vegetable oil",
    "canola oil",
  ]),
  ingredient("sugar-granulated", "Granulated sugar", "mass", "granulated", "granulated sugar", "pound"),
  ingredient("sugar-brown", "Brown sugar", "mass", "brown", "brown sugar", "pound"),
  ingredient("sugar-powdered", "Powdered sugar", "mass", "powdered", "powdered sugar", "pound"),
  ingredient("flour-all-purpose", "All-purpose flour", "mass", "all-purpose", "all purpose flour", "pound"),
  ingredient("flour-bread", "Bread flour", "mass", "bread", "bread flour", "pound"),
  ingredient("tomatoes-fresh", "Fresh tomatoes", "mass", "fresh", "fresh tomatoes", "pound"),
  ingredient(
    "tomatoes-roma-fresh",
    "Fresh Roma tomatoes",
    "mass",
    "fresh roma",
    "roma tomatoes",
    "pound",
  ),
  ingredient(
    "tomatoes-crushed-canned",
    "Canned crushed tomatoes",
    "mass",
    "canned crushed",
    "crushed tomatoes canned",
    "pound",
  ),
  ingredient("tomato-paste", "Tomato paste", "mass", "canned", "tomato paste", "ounce"),
  ingredient("herbs-fresh", "Fresh herbs", "mass", "fresh", "fresh herbs", "ounce"),
  ingredient("herbs-dried", "Dried herbs", "mass", "dried", "dried herbs", "ounce"),
  ingredient("rosemary-dried", "Dried rosemary", "mass", "dried", "dried rosemary", "ounce"),
  ingredient("thyme-dried", "Dried thyme", "mass", "dried", "dried thyme", "ounce"),
  ingredient("eggs-whole", "Whole eggs", "count", "whole", "large eggs", "dozen", ["eggs"]),
  ingredient("egg-whites", "Egg whites", "count", "whites", "egg whites", "each"),
  ingredient("kosher-salt", "Kosher salt", "mass", "kosher", "kosher salt", "pound"),
  ingredient("garlic", "Garlic", "mass", "fresh", "garlic", "pound"),
  ingredient("onions-yellow", "Yellow onions", "mass", "fresh", "yellow onions", "pound", [
    "onions",
    "yellow onions",
  ]),
  ingredient("jalapenos", "Jalapenos", "mass", "fresh", "jalapenos", "pound"),
  ingredient("cilantro", "Cilantro", "mass", "fresh", "cilantro", "ounce"),
  ingredient("lemon-juice", "Lemon juice", "volume", null, "lemon juice", "quart"),
  ingredient("lime-juice", "Lime juice", "volume", null, "lime juice", "quart"),
  ingredient("tahini", "Tahini", "mass", null, "tahini", "pound"),
  ingredient("mayonnaise", "Mayonnaise", "volume", null, "mayonnaise", "quart"),
  ingredient("mustard", "Mustard", "volume", null, "mustard", "quart"),
  ingredient("worcestershire-sauce", "Worcestershire sauce", "volume", null, "worcestershire sauce", "fluid_ounce"),
  ingredient("ketchup", "Ketchup", "volume", null, "ketchup", "quart"),
  ingredient("vinegar-apple-cider", "Apple cider vinegar", "volume", null, "apple cider vinegar", "quart"),
  ingredient("vinegar-white", "White vinegar", "volume", null, "white vinegar", "quart"),
  ingredient("baking-powder", "Baking powder", "mass", null, "baking powder", "ounce"),
  ingredient("baking-soda", "Baking soda", "mass", null, "baking soda", "ounce"),
  ingredient("yeast-active-dry", "Active dry yeast", "mass", null, "active dry yeast", "ounce", [
    "active dry yeast",
    "yeast",
  ]),
  ingredient("vanilla-extract", "Vanilla extract", "volume", null, "vanilla extract", "fluid_ounce"),
  ingredient("cocoa-powder", "Cocoa powder", "mass", null, "cocoa powder", "pound"),
  ingredient("chocolate-chips", "Chocolate chips", "mass", null, "chocolate chips", "pound"),
  ingredient("breadcrumbs-panko", "Panko breadcrumbs", "mass", null, "panko breadcrumbs", "pound", [
    "breadcrumbs",
    "panko",
  ]),
  ingredient("ground-beef", "Ground beef", "mass", "ground", "ground beef", "pound"),
  ingredient("ground-pork", "Ground pork", "mass", "ground", "ground pork", "pound"),
  ingredient("chicken-thigh-bone-in", "Bone-in chicken thighs", "mass", "bone-in", "chicken thighs", "pound"),
  ingredient("chicken-tenders", "Chicken tenders", "mass", "frozen", "chicken tenders", "pound"),
  ingredient("chickpeas-canned", "Canned chickpeas", "mass", "canned", "canned chickpeas", "pound"),
  ingredient("pasta-ziti", "Ziti pasta", "mass", "dry", "ziti pasta", "pound"),
  ingredient("potatoes-russet", "Russet potatoes", "mass", "fresh", "russet potatoes", "pound"),
  ingredient("green-beans", "Green beans", "mass", "fresh", "green beans", "pound"),
  ingredient("lettuce-mixed", "Mixed salad greens", "mass", "fresh", "mixed salad greens", "pound"),
  ingredient("fruit-assorted", "Assorted fruit", "mass", "fresh", "fresh fruit", "pound"),
  ingredient("vegetables-assorted", "Assorted vegetables", "mass", "fresh", "fresh vegetables", "pound"),
  ingredient("cheese-assorted", "Assorted cheese", "mass", "assorted", "cheese tray", "pound"),
  ingredient("crackers", "Crackers", "mass", null, "crackers", "pound"),
  ingredient("spinach-frozen", "Frozen spinach", "mass", "frozen", "frozen spinach", "pound"),
  ingredient("artichoke-hearts", "Artichoke hearts", "mass", "jarred", "artichoke hearts", "pound"),
  ingredient("ranch-seasoning", "Ranch seasoning", "mass", "dry", "ranch seasoning", "ounce"),
  ingredient("bbq-sauce", "Barbecue sauce", "volume", null, "barbecue sauce", "quart"),
  ingredient("basil-fresh", "Fresh basil", "mass", "fresh", "fresh basil", "ounce"),
  ingredient("flour-tortillas", "Flour tortillas", "count", null, "flour tortillas", "each"),
  ingredient("macaroni", "Elbow macaroni", "mass", "dry", "elbow macaroni", "pound"),
  ingredient("cheddar-shredded", "Shredded cheddar", "mass", "shredded", "shredded cheddar", "pound"),
  ingredient("popcorn-kernels", "Popcorn kernels", "mass", "dry", "popcorn kernels", "pound"),
  ingredient("vinegar", "Vinegar", "volume", null, "vinegar", "gallon"),
  ingredient("rolls-dinner", "Dinner rolls", "count", null, "dinner rolls", "each"),
];

function ingredient(
  ingredientId: string,
  displayName: string,
  dimension: QuantityDimension,
  form: string | null,
  preferredSearchQuery: string,
  shoppingUnit?: IngredientUnit,
  aliases: string[] = [],
  ambiguousMergeOf: string[] = [],
): IngredientDefinition {
  return IngredientDefinitionSchema.parse({
    ingredientId,
    displayName,
    aliases,
    dimension,
    form,
    preparation: null,
    substitutionGroup: displayName.toLowerCase().split(" ")[0] ?? null,
    densityReference: null,
    preferredSearchQuery,
    ...(shoppingUnit ? { shoppingUnit } : {}),
    packagePreference: "",
    ambiguousMergeOf,
  });
}

export const DEFAULT_DENSITY_REGISTRY: DensityConversion[] = [
  {
    ingredientId: "butter-unsalted",
    gramsPerMilliliter: 0.959,
    reference: "US butter density approximation for explicit butter conversions only.",
    source: "built_in",
  },
  {
    ingredientId: "butter-salted",
    gramsPerMilliliter: 0.959,
    reference: "US butter density approximation for explicit butter conversions only.",
    source: "built_in",
  },
  {
    ingredientId: "milk-whole",
    gramsPerMilliliter: 1.03,
    reference: "Whole milk density approximation.",
    source: "built_in",
  },
  {
    ingredientId: "neutral-oil",
    gramsPerMilliliter: 0.92,
    reference: "Neutral cooking oil density approximation.",
    source: "built_in",
  },
  {
    ingredientId: "olive-oil",
    gramsPerMilliliter: 0.91,
    reference: "Olive oil density approximation.",
    source: "built_in",
  },
];

function builtInIngredientIds(): Set<string> {
  return new Set(BUILT_IN_INGREDIENTS.map((entry) => entry.ingredientId));
}

function catalogFor(input: RecipeManifestInput): Map<string, IngredientDefinition> {
  const catalog = new Map<string, IngredientDefinition>();
  const builtIns = builtInIngredientIds();
  for (const definition of BUILT_IN_INGREDIENTS) {
    catalog.set(definition.ingredientId, definition);
  }
  for (const definition of input.customIngredients) {
    if (!definition.ingredientId.startsWith("custom:") || builtIns.has(definition.ingredientId)) {
      continue;
    }
    if (!catalog.has(definition.ingredientId)) {
      catalog.set(definition.ingredientId, definition);
    }
  }
  return catalog;
}

function findIngredientDefinition(
  ingredientId: string,
  catalog: Map<string, IngredientDefinition>,
  fallbackDimension: QuantityDimension,
): { definition: IngredientDefinition; unknown: boolean; customUnknown: boolean } {
  const known = catalog.get(ingredientId);
  if (known) {
    return { definition: known, unknown: false, customUnknown: false };
  }
  const displayName = ingredientId.startsWith("custom:")
    ? ingredientId.slice("custom:".length).replace(/-/g, " ")
    : ingredientId.replace(/-/g, " ");
  return {
    unknown: !ingredientId.startsWith("custom:"),
    customUnknown: ingredientId.startsWith("custom:"),
    definition: IngredientDefinitionSchema.parse({
      ingredientId,
      displayName,
      aliases: [],
      dimension: fallbackDimension,
      form: "custom",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: displayName,
      shoppingUnit: canonicalUnitForDimension(fallbackDimension),
      packagePreference: "",
      ambiguousMergeOf: [],
    }),
  };
}

export function normalizeRecipeManifestInput(input: RecipeManifestInput): RecipeManifestInput {
  const parsed = RecipeManifestInputSchema.parse(input);
  const templated = applyCuratedRecipeTemplates(parsed);
  const normalized: RecipeManifestInput = {
    ...templated,
    recipes: templated.recipes.map((recipe) =>
      RecipeDefinitionSchema.parse({
        ...recipe,
        category: normalizeRecipeCategory(recipe.category),
        ingredients: recipe.ingredients.map((line) => ({
          ...line,
          ingredientId: canonicalIngredientId(line.ingredientId),
        })),
      }),
    ),
    pantryInventory: templated.pantryInventory.map((item) =>
      item.status === "known_quantity"
        ? { ...item, ingredientId: canonicalIngredientId(item.ingredientId) }
        : { ...item, ingredientId: canonicalIngredientId(item.ingredientId) },
    ),
    customIngredients: templated.customIngredients.map((definition) =>
      IngredientDefinitionSchema.parse({
        ...definition,
        ingredientId: canonicalIngredientId(definition.ingredientId),
      }),
    ),
    densityRegistry: templated.densityRegistry.map((entry) =>
      DensityConversionSchema.parse({
        ...entry,
        ingredientId: canonicalIngredientId(entry.ingredientId),
      }),
    ),
  };
  return RecipeManifestInputSchema.parse(normalized);
}

function authoritativeDensityRegistry(input: RecipeManifestInput): {
  registry: DensityConversion[];
  issues: RecipeAuditIssue[];
} {
  const parsed = RecipeManifestInputSchema.parse(input);
  const issues: RecipeAuditIssue[] = [];
  const registry = new Map<string, DensityConversion>();
  for (const entry of DEFAULT_DENSITY_REGISTRY) {
    registry.set(entry.ingredientId, entry);
  }
  const seenInput = new Set<string>();
  for (const entry of parsed.densityRegistry) {
    const normalized = DensityConversionSchema.parse({
      ...entry,
      ingredientId: canonicalIngredientId(entry.ingredientId),
    });
    if (seenInput.has(normalized.ingredientId)) {
      issues.push(
        issue(
          "DUPLICATE_DENSITY_ENTRY",
          "error",
          "Density registry contains duplicate ingredient entries.",
          { ingredientId: normalized.ingredientId },
        ),
      );
      continue;
    }
    seenInput.add(normalized.ingredientId);
    if (registry.has(normalized.ingredientId)) {
      issues.push(
        issue(
          "DUPLICATE_DENSITY_ENTRY",
          normalized.source === "generated" ? "error" : "warning",
          "Custom density cannot replace a built-in density; the built-in value is retained.",
          { ingredientId: normalized.ingredientId, source: normalized.source },
        ),
      );
      continue;
    }
    if (normalized.source === "generated") {
      issues.push(
        issue(
          "DENSITY_REQUIRED",
          "warning",
          "Generated density data is not authoritative for shopping coverage.",
          { ingredientId: normalized.ingredientId, source: normalized.source },
        ),
      );
      continue;
    }
    if (normalized.source === "user_provided") {
      issues.push(
        issue(
          "GENERATED_LARGE_SCALE_REVIEW_REQUIRED",
          "warning",
          "User-provided density data requires visible review.",
          { ingredientId: normalized.ingredientId, source: normalized.source },
        ),
      );
    }
    registry.set(normalized.ingredientId, normalized);
  }
  return {
    registry: [...registry.values()].sort((left, right) =>
      left.ingredientId.localeCompare(right.ingredientId),
    ),
    issues,
  };
}

function audienceGuestEquivalents(
  segments: AudienceSegment[],
  segmentIds: string[] | null = null,
): Decimal {
  const ids = segmentIds ? new Set(segmentIds) : null;
  return segments.reduce((sum, segment) => {
    if (ids && !ids.has(segment.segmentId)) {
      return sum;
    }
    return sum.plus(decimal(segment.count).mul(segment.servingMultiplier));
  }, new Decimal(0));
}

function duplicateIds<T>(items: T[], readId: (item: T) => string): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of items) {
    const id = readId(item);
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  return [...duplicates].sort((left, right) => left.localeCompare(right));
}

function yieldUnitFamily(unit: YieldQuantity["unit"]): "serving" | "batch" | "count" {
  if (unit === "serving") {
    return "serving";
  }
  if (unit === "batch") {
    return "batch";
  }
  return "count";
}

function yieldUnitsCompatible(fromUnit: YieldQuantity["unit"], toUnit: YieldQuantity["unit"]): boolean {
  return yieldUnitFamily(fromUnit) === yieldUnitFamily(toUnit);
}

function convertYieldQuantity(
  quantity: YieldQuantity,
  toUnit: YieldQuantity["unit"],
): { ok: true; quantity: YieldQuantity } | { ok: false; issue: RecipeAuditIssue } {
  if (!yieldUnitsCompatible(quantity.unit, toUnit)) {
    return {
      ok: false,
      issue: issue(
        "YIELD_UNIT_MISMATCH",
        "error",
        "Dish target yield unit is incompatible with recipe base yield.",
        { targetUnit: quantity.unit, baseYieldUnit: toUnit },
      ),
    };
  }
  if (quantity.unit === toUnit) {
    return { ok: true, quantity: { value: quantity.value, unit: toUnit } };
  }
  if ((quantity.unit === "piece" || quantity.unit === "each" || quantity.unit === "dozen") &&
      (toUnit === "piece" || toUnit === "each" || toUnit === "dozen")) {
    const converted = convertQuantity(
      { value: quantity.value, unit: quantity.unit === "piece" ? "each" : quantity.unit },
      toUnit === "piece" ? "each" : toUnit,
    );
    if (!converted.ok) {
      return converted;
    }
    return { ok: true, quantity: { value: converted.quantity.value, unit: toUnit } };
  }
  return {
    ok: false,
    issue: issue(
      "YIELD_UNIT_MISMATCH",
      "error",
      "Dish target yield unit is incompatible with recipe base yield.",
      { targetUnit: quantity.unit, baseYieldUnit: toUnit },
    ),
  };
}

function auditStructuralIntegrity(input: RecipeManifestInput): RecipeAuditIssue[] {
  const parsed = RecipeManifestInputSchema.parse(input);
  const issues: RecipeAuditIssue[] = [...auditCuratedTemplates()];
  const builtIns = builtInIngredientIds();
  for (const recipe of parsed.recipes) {
    if (!recipe.templateId) {
      continue;
    }
    const selectedTemplate = getCuratedRecipeTemplate(recipe.templateId);
    if (!selectedTemplate) {
      issues.push(
        issue(
          "UNKNOWN_RECIPE_TEMPLATE",
          "error",
          "Recipe references an unknown SmartCart curated template.",
          { templateId: recipe.templateId },
          { recipeId: recipe.recipeId },
        ),
      );
      continue;
    }
    issues.push(...auditTemplateCompleteness(selectedTemplate, recipe.recipeId));
  }
  for (const id of duplicateIds(parsed.audienceSegments, (segment) => segment.segmentId)) {
    issues.push(issue("DUPLICATE_AUDIENCE_SEGMENT_ID", "error", "Audience segment IDs must be unique.", { segmentId: id }));
  }
  for (const id of duplicateIds(parsed.serviceGroups, (group) => group.groupId)) {
    issues.push(issue("DUPLICATE_SERVICE_GROUP_ID", "error", "Service group IDs must be unique.", { groupId: id }));
  }
  for (const id of duplicateIds(parsed.dishes, (dish) => dish.dishId)) {
    issues.push(issue("DUPLICATE_DISH_ID", "error", "Dish IDs must be unique.", { dishId: id }, { dishId: id }));
  }
  for (const id of duplicateIds(parsed.recipes, (recipe) => recipe.recipeId)) {
    issues.push(issue("DUPLICATE_RECIPE_ID", "error", "Recipe IDs must be unique.", { recipeId: id }, { recipeId: id }));
  }
  for (const id of duplicateIds(parsed.customIngredients, (definition) => definition.ingredientId)) {
    issues.push(issue("DUPLICATE_INGREDIENT_ID", "error", "Custom ingredient IDs must be unique.", { ingredientId: id }));
  }
  for (const id of duplicateIds(parsed.densityRegistry, (entry) => entry.ingredientId)) {
    issues.push(issue("DUPLICATE_DENSITY_ENTRY", "error", "Density entries must be unique.", { ingredientId: id }));
  }

  for (const definition of parsed.customIngredients) {
    if (builtIns.has(definition.ingredientId)) {
      issues.push(
        issue(
          "BUILTIN_INGREDIENT_OVERRIDE",
          "error",
          "Custom ingredients may not replace built-in SmartCart ingredient identities.",
          { ingredientId: definition.ingredientId },
        ),
      );
    }
    if (!definition.ingredientId.startsWith("custom:")) {
      issues.push(
        issue(
          "CUSTOM_INGREDIENT_PREFIX_REQUIRED",
          "error",
          "Custom ingredient IDs must begin with custom:.",
          { ingredientId: definition.ingredientId },
        ),
      );
    }
  }

  const audienceIds = new Set(parsed.audienceSegments.map((segment) => segment.segmentId));
  const groupIds = new Set(parsed.serviceGroups.map((group) => group.groupId));
  const recipeIds = new Set(parsed.recipes.map((recipe) => recipe.recipeId));
  const allocatedGroups = new Set<string>();
  for (const group of parsed.serviceGroups) {
    if (group.audienceSegmentIds.length === 0) {
      issues.push(issue("EMPTY_SERVICE_GROUP", "error", "Service groups must reference at least one audience segment.", { groupId: group.groupId }));
    }
    for (const segmentId of group.audienceSegmentIds) {
      if (!audienceIds.has(segmentId)) {
        issues.push(
          issue(
            "UNKNOWN_AUDIENCE_SEGMENT_REFERENCE",
            "error",
            "Service group references an unknown audience segment.",
            { groupId: group.groupId, segmentId },
          ),
        );
      }
    }
  }
  for (const dish of parsed.dishes) {
    if (!recipeIds.has(dish.recipeId)) {
      issues.push(issue("MISSING_RECIPE", "error", "Dish references a recipe that is not present.", {}, { dishId: dish.dishId }));
    }
    if (dish.demand.mode === "shared_service_group") {
      allocatedGroups.add(dish.demand.groupId);
      if (!groupIds.has(dish.demand.groupId)) {
        issues.push(
          issue(
            "UNKNOWN_SERVICE_GROUP_REFERENCE",
            "error",
            "Dish references an unknown service group.",
            { groupId: dish.demand.groupId },
            { dishId: dish.dishId },
          ),
        );
      }
    }
    if (dish.demand.mode === "independent") {
      for (const segmentId of dish.demand.audienceSegmentIds) {
        if (!audienceIds.has(segmentId)) {
          issues.push(
            issue(
              "UNKNOWN_AUDIENCE_SEGMENT_REFERENCE",
              "error",
              "Independent dish demand references an unknown audience segment.",
              { segmentId },
              { dishId: dish.dishId },
            ),
          );
        }
      }
    }
  }
  for (const group of parsed.serviceGroups) {
    if (!allocatedGroups.has(group.groupId)) {
      issues.push(
        issue(
          "EMPTY_SERVICE_GROUP",
          "error",
          "Service group has no allocated dishes.",
          { groupId: group.groupId },
        ),
      );
    }
  }
  for (const recipe of parsed.recipes) {
    const componentIds = recipe.components.map((component) => component.recipeId);
    for (const componentRecipeId of duplicateIds(recipe.components, (component) => component.recipeId)) {
      issues.push(
        issue(
          "UNKNOWN_COMPONENT_RECIPE",
          "error",
          "Recipe references the same component more than once.",
          { componentRecipeId, duplicate: true },
          { recipeId: recipe.recipeId },
        ),
      );
    }
    for (const componentRecipeId of componentIds) {
      if (!recipeIds.has(componentRecipeId)) {
        issues.push(
          issue(
            "UNKNOWN_COMPONENT_RECIPE",
            "error",
            "Recipe references an unknown component recipe.",
            { componentRecipeId },
            { recipeId: recipe.recipeId },
          ),
        );
        if (recipe.templateId) {
          const selectedTemplate = getCuratedRecipeTemplate(recipe.templateId);
          if (selectedTemplate?.components.some((component) => component.recipeId === componentRecipeId)) {
            issues.push(
              issue(
                "TEMPLATE_COMPONENT_MISSING",
                "error",
                "Curated template component could not be materialized.",
                { templateId: recipe.templateId, componentRecipeId },
                { recipeId: recipe.recipeId },
              ),
            );
          }
        }
      }
    }
  }
  return issues;
}

export function auditCuratedTemplates(
  templates: RecipeTemplate[] = CURATED_RECIPE_TEMPLATES,
): RecipeAuditIssue[] {
  return templates.flatMap((template) => auditTemplateCompleteness(template, template.templateId));
}

function auditTemplateCompleteness(template: RecipeTemplate, recipeId: string): RecipeAuditIssue[] {
  const issues: RecipeAuditIssue[] = [];
  if (
    template.sourceMetadata.sourceType !== "internally_authored" &&
    !template.sourceMetadata.sourceUrl
  ) {
    issues.push(
      issue(
        "TEMPLATE_SOURCE_UNVERIFIED",
        "warning",
        "External template source metadata must include a source URL or reference.",
        { templateId: template.templateId, sourceType: template.sourceMetadata.sourceType },
        { recipeId },
      ),
    );
  }
  const ingredientIds = new Set(template.ingredients.map((entry) => canonicalIngredientId(entry.ingredientId)));
  for (const group of template.essentialIngredientGroups) {
    if (!group.some((ingredientId) => ingredientIds.has(canonicalIngredientId(ingredientId)))) {
      issues.push(
        issue(
          "TEMPLATE_INCOMPLETE",
          "error",
          "Curated template is missing a declared essential ingredient group.",
          { templateId: template.templateId, group },
          { recipeId },
        ),
      );
    }
  }
  for (const component of template.components) {
    if (!getCuratedRecipeTemplate(component.recipeId)) {
      issues.push(
        issue(
          "TEMPLATE_COMPONENT_MISSING",
          "error",
          "Curated template references a component with no curated template.",
          { templateId: template.templateId, componentRecipeId: component.recipeId },
          { recipeId },
        ),
      );
    }
  }
  return issues;
}

export function calculateDishDemand(input: RecipeManifestInput): {
  guestEquivalents: number;
  dishTargets: DishTarget[];
  issues: RecipeAuditIssue[];
} {
  const parsed = normalizeRecipeManifestInput(input);
  const issues: RecipeAuditIssue[] = [...auditStructuralIntegrity(parsed)];
  if (parsed.audienceSegments.length === 0 || audienceGuestEquivalents(parsed.audienceSegments).lte(0)) {
    issues.push(issue("EMPTY_AUDIENCE", "error", "Audience must include at least one serving equivalent."));
  }

  const recipes = new Map(parsed.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const serviceGroups = new Map(parsed.serviceGroups.map((group) => [group.groupId, group]));
  const groupShares = new Map<string, Decimal>();
  for (const dish of parsed.dishes) {
    if (dish.demand.mode === "shared_service_group") {
      groupShares.set(
        dish.demand.groupId,
        (groupShares.get(dish.demand.groupId) ?? new Decimal(0)).plus(dish.demand.shareWithinGroup),
      );
    }
  }
  for (const [groupId, share] of groupShares) {
    if (share.minus(1).abs().gt("0.0001")) {
      issues.push(
        issue(
          "INVALID_SERVICE_GROUP_SHARE",
          "error",
          "Shared service group dish shares must sum to 100%.",
          { groupId, share: toStableNumber(share, 8) },
        ),
      );
    }
  }

  const dishTargets: DishTarget[] = [];
  for (const dish of parsed.dishes) {
    const recipe = recipes.get(dish.recipeId);
    if (!recipe) {
      issues.push(
        issue("MISSING_RECIPE", "error", "Dish references a recipe that is not present.", {}, {
          dishId: dish.dishId,
        }),
      );
      continue;
    }
    const target = calculateSingleDishTarget(dish, parsed.audienceSegments, serviceGroups, issues);
    let scaleFactor = new Decimal(0);
    if (target.targetOutput.value <= 0) {
      issues.push(
        issue(
          "ZERO_EFFECTIVE_DISH_DEMAND",
          "error",
          "Dish demand resolves to zero servings or pieces.",
          { targetOutput: target.targetOutput },
          { dishId: dish.dishId, recipeId: dish.recipeId },
        ),
      );
    }
    const convertedTarget = convertYieldQuantity(target.targetOutput, recipe.baseYield.unit);
    if (!convertedTarget.ok) {
      issues.push({
        ...convertedTarget.issue,
        recipeId: recipe.recipeId,
        dishId: dish.dishId,
      });
    } else {
      scaleFactor =
        recipe.baseYield.value > 0
          ? decimal(convertedTarget.quantity.value).div(recipe.baseYield.value)
          : new Decimal(0);
    }
    dishTargets.push(
      DishTargetSchema.parse({
        ...target,
        dishId: dish.dishId,
        recipeId: dish.recipeId,
        name: dish.name,
        scaleFactor: toStableNumber(scaleFactor, 10),
      }),
    );
  }

  return {
    guestEquivalents: toStableNumber(audienceGuestEquivalents(parsed.audienceSegments), 4),
    dishTargets,
    issues,
  };
}

function calculateSingleDishTarget(
  dish: DishDefinition,
  segments: AudienceSegment[],
  serviceGroups: Map<string, ServiceGroup>,
  issues: RecipeAuditIssue[],
): Omit<DishTarget, "dishId" | "recipeId" | "name" | "scaleFactor"> {
  if (dish.demand.mode === "fixed") {
    const rounded = applyRounding(decimal(dish.demand.target.value), dish.demand.roundingPolicy);
    return {
      mode: "fixed",
      targetOutput: { value: toStableNumber(rounded, 4), unit: dish.demand.target.unit },
      unroundedTarget: toStableNumber(decimal(dish.demand.target.value), 8),
      audienceGuestEquivalents: 0,
      bufferPercent: 0,
      sourceSummary: `Fixed ${formatDecimal(rounded)} ${dish.demand.target.unit}`,
    };
  }

  if (dish.demand.mode === "independent") {
    const guestEquivalents = audienceGuestEquivalents(segments, dish.demand.audienceSegmentIds);
    const unrounded = guestEquivalents
      .mul(dish.demand.participationRate)
      .mul(dish.demand.servingsPerParticipatingGuest)
      .mul(new Decimal(1).plus(decimal(dish.demand.bufferPercent).div(100)));
    const rounded = applyRounding(unrounded, dish.demand.roundingPolicy);
    return {
      mode: "independent",
      targetOutput: { value: toStableNumber(rounded, 4), unit: "serving" },
      unroundedTarget: toStableNumber(unrounded, 8),
      audienceGuestEquivalents: toStableNumber(guestEquivalents, 4),
      bufferPercent: dish.demand.bufferPercent,
      sourceSummary: `${formatDecimal(guestEquivalents)} guest equivalents x ${dish.demand.participationRate} participation`,
    };
  }

  const group = serviceGroups.get(dish.demand.groupId);
  if (!group) {
    issues.push(
      issue("INVALID_SERVICE_GROUP_SHARE", "error", "Dish references a missing service group.", {
        groupId: dish.demand.groupId,
      }, { dishId: dish.dishId }),
    );
    return {
      mode: "shared_service_group",
      targetOutput: { value: 0, unit: "serving" },
      unroundedTarget: 0,
      audienceGuestEquivalents: 0,
      bufferPercent: 0,
      sourceSummary: "Missing service group",
    };
  }
  const guestEquivalents = audienceGuestEquivalents(segments, group.audienceSegmentIds);
  const groupTarget = guestEquivalents
    .mul(group.servingsPerGuestEquivalent)
    .mul(new Decimal(1).plus(decimal(group.bufferPercent).div(100)));
  const unrounded = groupTarget.mul(dish.demand.shareWithinGroup);
  const rounded = applyRounding(unrounded, dish.demand.roundingPolicy);
  return {
    mode: "shared_service_group",
    targetOutput: { value: toStableNumber(rounded, 4), unit: "serving" },
    unroundedTarget: toStableNumber(unrounded, 8),
    audienceGuestEquivalents: toStableNumber(guestEquivalents, 4),
    bufferPercent: group.bufferPercent,
    sourceSummary: `${group.label}: ${formatDecimal(groupTarget)} total servings x ${dish.demand.shareWithinGroup}`,
  };
}

export function scaleRecipe(recipe: RecipeDefinition, targetOutput: YieldQuantity): {
  recipeId: string;
  scaleFactor: number;
  targetOutput: YieldQuantity;
  issues: RecipeAuditIssue[];
} {
  const parsed = RecipeDefinitionSchema.parse(recipe);
  const issues: RecipeAuditIssue[] = [];
  if (parsed.baseYield.value <= 0) {
    issues.push(
      issue("INVALID_RECIPE_YIELD", "error", "Recipe base yield must be positive.", {}, {
        recipeId: parsed.recipeId,
      }),
    );
  }
  const convertedTarget = convertYieldQuantity(targetOutput, parsed.baseYield.unit);
  if (!convertedTarget.ok) {
    issues.push({ ...convertedTarget.issue, recipeId: parsed.recipeId });
  }
  const scaleFactor =
    parsed.baseYield.value > 0 && convertedTarget.ok
      ? decimal(convertedTarget.quantity.value).div(parsed.baseYield.value)
      : new Decimal(0);
  return {
    recipeId: parsed.recipeId,
    scaleFactor: toStableNumber(scaleFactor, 10),
    targetOutput,
    issues,
  };
}

export function expandSubrecipes(input: RecipeManifestInput, dishTargets?: DishTarget[]): {
  contributions: Array<{
    ingredientId: string;
    definition: IngredientDefinition;
    required: boolean;
    contribution: RequirementContribution;
  }>;
  issues: RecipeAuditIssue[];
} {
  const parsed = normalizeRecipeManifestInput(input);
  const demand = dishTargets ?? calculateDishDemand(parsed).dishTargets;
  const recipeMap = new Map(parsed.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const catalog = catalogFor(parsed);
  const densityContext = authoritativeDensityRegistry(parsed);
  const densityRegistry = densityContext.registry;
  const contributions: Array<{
    ingredientId: string;
    definition: IngredientDefinition;
    required: boolean;
    contribution: RequirementContribution;
  }> = [];
  const issues: RecipeAuditIssue[] = [...densityContext.issues];

  for (const target of demand) {
    const recipe = recipeMap.get(target.recipeId);
    if (!recipe) {
      issues.push(
        issue("MISSING_RECIPE", "error", "Dish references a recipe that is not present.", {}, {
          dishId: target.dishId,
        }),
      );
      continue;
    }
    if (target.scaleFactor <= 0) {
      continue;
    }
    expandRecipe({
      recipe,
      dishTarget: target,
      scaleFactor: decimal(target.scaleFactor),
      path: [target.name, recipe.name],
      recipeMap,
      catalog,
      densityRegistry,
      contributions,
      issues,
      stack: [],
    });
  }

  return { contributions, issues };
}

function expandRecipe(options: {
  recipe: RecipeDefinition;
  dishTarget: DishTarget;
  scaleFactor: Decimal;
  path: string[];
  recipeMap: Map<string, RecipeDefinition>;
  catalog: Map<string, IngredientDefinition>;
  densityRegistry: DensityConversion[];
  contributions: Array<{
    ingredientId: string;
    definition: IngredientDefinition;
    required: boolean;
    contribution: RequirementContribution;
  }>;
  issues: RecipeAuditIssue[];
  stack: string[];
}): void {
  const {
    recipe,
    dishTarget,
    scaleFactor,
    path,
    recipeMap,
    catalog,
    densityRegistry,
    contributions,
    issues,
    stack,
  } = options;
  if (stack.includes(recipe.recipeId)) {
    issues.push(
      issue(
        "SUBRECIPE_CYCLE",
        "error",
        "Sub-recipe expansion contains a cycle.",
        { path: [...path, recipe.name] },
        { recipeId: recipe.recipeId, dishId: dishTarget.dishId },
      ),
    );
    return;
  }
  if (recipe.baseYield.value <= 0) {
    issues.push(
      issue("INVALID_RECIPE_YIELD", "error", "Recipe base yield must be positive.", {}, {
        recipeId: recipe.recipeId,
      }),
    );
  }
  if (recipe.ingredients.length === 0 && recipe.components.length === 0) {
    issues.push(
      issue("MANIFEST_REQUIREMENT_MISSING", "error", "Recipe has no required ingredients.", {}, {
        recipeId: recipe.recipeId,
      }),
    );
  }
  for (const line of recipe.ingredients) {
    if (line.quantity.value <= 0) {
      issues.push(
        issue(
          "INVALID_INGREDIENT_QUANTITY",
          "error",
          "Ingredient amounts must be positive.",
          { ingredientId: line.ingredientId, quantity: line.quantity },
          { recipeId: recipe.recipeId },
        ),
      );
      continue;
    }
    const scaledQuantity = makeQuantity(decimal(line.quantity.value).mul(scaleFactor), line.quantity.unit);
    const fallbackDimension = unitDimension(line.quantity.unit);
    const canonicalIngredient = canonicalIngredientId(line.ingredientId);
    const { definition, unknown, customUnknown } = findIngredientDefinition(canonicalIngredient, catalog, fallbackDimension);
    if (unknown || customUnknown) {
      const largeGenerated =
        recipe.provenance.type === "generated" && dishTarget.targetOutput.value > 50 && unknown;
      issues.push(
        issue(
          largeGenerated ? "UNKNOWN_GENERATED_INGREDIENT" : "UNKNOWN_INGREDIENT",
          largeGenerated ? "error" : "warning",
          largeGenerated
            ? "Generated large-scale recipe uses an unknown non-custom ingredient identity."
            : "Unknown ingredient identity was kept separate for review.",
          { ingredientId: canonicalIngredient },
          { recipeId: recipe.recipeId },
        ),
      );
    }
    if (definition.ambiguousMergeOf.length > 0) {
      issues.push(
        issue(
          "INCOMPATIBLE_INGREDIENT_MERGE",
          "error",
          "Ingredient identity combines incompatible ingredients that must remain separate.",
          { ingredientId: definition.ingredientId, ambiguousMergeOf: definition.ambiguousMergeOf },
          { recipeId: recipe.recipeId },
        ),
      );
    }
    const canonical = canonicalizeQuantity(scaledQuantity, {
      ingredientId: definition.ingredientId,
      densityRegistry,
    });
    if (!canonical.ok) {
      issues.push({
        ...canonical.issue,
        recipeId: recipe.recipeId,
        dishId: dishTarget.dishId,
      });
      continue;
    }
    if (unitDimension(canonical.quantity.unit) !== definition.dimension) {
      const converted = convertQuantity(scaledQuantity, canonicalUnitForDimension(definition.dimension), {
        ingredientId: definition.ingredientId,
        densityRegistry,
      });
      if (!converted.ok) {
        issues.push({
          ...converted.issue,
          recipeId: recipe.recipeId,
          dishId: dishTarget.dishId,
        });
        continue;
      }
      canonical.quantity = converted.quantity;
    }
    const contributionPath = [...path, definition.displayName];
    contributions.push({
      ingredientId: definition.ingredientId,
      definition,
      required: line.required,
      contribution: RequirementContributionSchema.parse({
        dishId: dishTarget.dishId,
        dishName: dishTarget.name,
        recipeId: recipe.recipeId,
        recipeName: recipe.name,
        path: contributionPath,
        quantity: scaledQuantity,
        canonicalQuantity: canonical.quantity,
        scaleFactor: toStableNumber(scaleFactor, 10),
      }),
    });
  }

  for (const component of recipe.components) {
    const componentRecipe = recipeMap.get(component.recipeId);
    if (!componentRecipe) {
      issues.push(
        issue("MISSING_RECIPE", "error", "Component recipe is missing.", {
          componentRecipeId: component.recipeId,
        }, { recipeId: recipe.recipeId, dishId: dishTarget.dishId }),
      );
      continue;
    }
    expandRecipe({
      recipe: componentRecipe,
      dishTarget,
      scaleFactor: scaleFactor.mul(component.batchesPerBaseYield),
      path: [...path, componentRecipe.name],
      recipeMap,
      catalog,
      densityRegistry,
      contributions,
      issues,
      stack: [...stack, recipe.recipeId],
    });
  }
}

export function consolidateIngredientRequirements(
  input: RecipeManifestInput,
  expanded?: ReturnType<typeof expandSubrecipes>,
): {
  requirements: ConsolidatedIngredientRequirement[];
  issues: RecipeAuditIssue[];
} {
  const parsed = normalizeRecipeManifestInput(input);
  const expansion = expanded ?? expandSubrecipes(parsed);
  const issues = [...expansion.issues];
  const densityContext = authoritativeDensityRegistry(parsed);
  issues.push(...densityContext.issues);
  const byIngredient = new Map<
    string,
    {
      definition: IngredientDefinition;
      required: boolean;
      canonicalUnit: IngredientUnit;
      canonicalQuantity: Quantity;
      contributions: RequirementContribution[];
    }
  >();

  for (const entry of expansion.contributions) {
    const existing = byIngredient.get(entry.ingredientId);
    if (existing) {
      existing.canonicalQuantity = addQuantities(
        existing.canonicalQuantity,
        entry.contribution.canonicalQuantity,
      );
      existing.required = existing.required || entry.required;
      existing.contributions.push(entry.contribution);
      continue;
    }
    byIngredient.set(entry.ingredientId, {
      definition: entry.definition,
      required: entry.required,
      canonicalUnit: entry.contribution.canonicalQuantity.unit,
      canonicalQuantity: entry.contribution.canonicalQuantity,
      contributions: [entry.contribution],
    });
  }

  const requirements = [...byIngredient.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([ingredientId, entry]) => {
      const requirementId = requirementIdForIngredient(ingredientId);
      const displayUnit = entry.definition.shoppingUnit ?? canonicalUnitForDimension(entry.definition.dimension);
      const displayRequired = convertQuantity(entry.canonicalQuantity, displayUnit, {
        ingredientId,
        densityRegistry: densityContext.registry,
      });
      const requiredQuantityForDisplay = displayRequired.ok
        ? displayRequired.quantity
        : entry.canonicalQuantity;
      const usedBy = uniqueSorted(entry.contributions.map((contribution) => contribution.dishName));
      const contributingRecipes = uniqueSorted(
        entry.contributions.map((contribution) => contribution.recipeName),
      );
      return ConsolidatedIngredientRequirementSchema.parse({
        requirementId,
        ingredientId,
        displayName: entry.definition.displayName,
        form: entry.definition.form,
        dimension: entry.definition.dimension,
        requiredQuantity: entry.canonicalQuantity,
        requiredQuantityDisplay: formatRecipeQuantity(requiredQuantityForDisplay),
        pantryQuantityApplied: null,
        remainingQuantity: entry.canonicalQuantity,
        remainingQuantityDisplay: formatRecipeQuantity(requiredQuantityForDisplay),
        required: entry.required,
        usedBy,
        contributingRecipes,
        contributions: entry.contributions,
        preferredSearchQuery: entry.definition.preferredSearchQuery,
        preferredPackageText: entry.definition.packagePreference ?? "",
        confidence: lowestConfidenceForContributions(input, entry.contributions),
        auditStatus: "passed",
        traceabilityPaths: entry.contributions.map((contribution) => contribution.path.join(" -> ")),
      });
    });

  return { requirements, issues };
}

function lowestConfidenceForContributions(
  input: RecipeManifestInput,
  contributions: RequirementContribution[],
): RecipeConfidence {
  const order: RecipeConfidence[] = ["low", "medium", "high"];
  const recipes = new Map(input.recipes.map((recipe) => [recipe.recipeId, recipe.confidence]));
  let lowest: RecipeConfidence = "high";
  for (const contribution of contributions) {
    const confidence = recipes.get(contribution.recipeId) ?? "low";
    if (order.indexOf(confidence) < order.indexOf(lowest)) {
      lowest = confidence;
    }
  }
  return lowest;
}

export function subtractPantryInventory(
  requirements: ConsolidatedIngredientRequirement[],
  pantryInventory: PantryInventoryItem[],
  options: { densityRegistry?: DensityConversion[] } = {},
): { requirements: ConsolidatedIngredientRequirement[]; issues: RecipeAuditIssue[] } {
  const pantry = new Map(pantryInventory.map((item) => [item.ingredientId, item]));
  const issues: RecipeAuditIssue[] = [];
  const nextRequirements = requirements.map((requirement) => {
    const pantryItem = pantry.get(requirement.ingredientId);
    if (!pantryItem) {
      return requirement;
    }
    if (pantryItem.status === "available_unspecified") {
      issues.push(
        issue(
          "GENERATED_LARGE_SCALE_REVIEW_REQUIRED",
          "warning",
          `${requirement.displayName} was removed because the user explicitly marked it available.`,
          { ingredientId: requirement.ingredientId, pantryStatus: pantryItem.status },
          { requirementId: requirement.requirementId },
        ),
      );
      const zero = makeQuantity(0, requirement.remainingQuantity.unit);
      return {
        ...requirement,
        pantryQuantityApplied: requirement.requiredQuantity,
        remainingQuantity: zero,
        remainingQuantityDisplay: formatRecipeQuantity(zero),
        auditStatus: "review_required" as AuditStatus,
      };
    }

    const converted = convertQuantity(pantryItem.quantity, requirement.requiredQuantity.unit, {
      ingredientId: requirement.ingredientId,
      ...(options.densityRegistry ? { densityRegistry: options.densityRegistry } : {}),
    });
    if (!converted.ok) {
      issues.push({
        ...converted.issue,
        code: "PANTRY_CONVERSION_UNAVAILABLE",
        message: "Pantry quantity could not be converted to the requirement unit.",
        requirementId: requirement.requirementId,
      });
      return { ...requirement, auditStatus: "blocked" as AuditStatus };
    }
    const required = quantityDecimal(requirement.requiredQuantity);
    const appliedValue = Decimal.min(required, quantityDecimal(converted.quantity));
    const remainingValue = positiveOrZero(required.minus(appliedValue));
    const applied = makeQuantity(appliedValue, requirement.requiredQuantity.unit);
    const remaining = makeQuantity(remainingValue, requirement.requiredQuantity.unit);
    const displayUnit = displayUnitForRequirement(requirement);
    const displayRemaining = convertQuantity(remaining, displayUnit, {
      ingredientId: requirement.ingredientId,
      ...(options.densityRegistry ? { densityRegistry: options.densityRegistry } : {}),
    });
    return {
      ...requirement,
      pantryQuantityApplied: applied,
      remainingQuantity: remaining,
      remainingQuantityDisplay: formatRecipeQuantity(displayRemaining.ok ? displayRemaining.quantity : remaining),
    };
  });
  return { requirements: nextRequirements, issues };
}

function displayUnitForRequirement(requirement: ConsolidatedIngredientRequirement): IngredientUnit {
  const match = requirement.requiredQuantityDisplay.match(/\b(milligram|gram|kilogram|ounce|pound|milliliter|liter|teaspoon|tablespoon|fluid_ounce|cup|pint|quart|gallon|each|dozen)\b/);
  return IngredientUnitSchema.safeParse(match?.[1]).success
    ? (match?.[1] as IngredientUnit)
    : requirement.requiredQuantity.unit;
}

export function auditRecipePlan(input: RecipeManifestInput): {
  status: AuditStatus;
  issues: RecipeAuditIssue[];
} {
  const parsed = normalizeRecipeManifestInput(input);
  const densityContext = authoritativeDensityRegistry(parsed);
  const issues: RecipeAuditIssue[] = [
    ...auditStructuralIntegrity(parsed),
    ...densityContext.issues,
  ];
  const demand = calculateDishDemand(parsed);
  issues.push(...demand.issues);
  const recipes = new Map(parsed.recipes.map((recipe) => [recipe.recipeId, recipe]));
  for (const recipe of parsed.recipes) {
    if (recipe.baseYield.value <= 0) {
      issues.push(
        issue("INVALID_RECIPE_YIELD", "error", "Recipe base yield must be positive.", {}, {
          recipeId: recipe.recipeId,
        }),
      );
    }
    if (recipe.ingredients.length === 0 && recipe.components.length === 0) {
      issues.push(
        issue("MANIFEST_REQUIREMENT_MISSING", "error", "Recipe has no required ingredients.", {}, {
          recipeId: recipe.recipeId,
        }),
      );
    }
    for (const line of recipe.ingredients) {
      if (line.quantity.value <= 0) {
        issues.push(
          issue(
            "INVALID_INGREDIENT_QUANTITY",
            "error",
            "Ingredient amounts must be positive.",
            { ingredientId: line.ingredientId, quantity: line.quantity },
            { recipeId: recipe.recipeId },
          ),
        );
      }
    }
  }
  for (const dish of parsed.dishes) {
    if (!recipes.has(dish.recipeId)) {
      issues.push(
        issue("MISSING_RECIPE", "error", "Dish references a recipe that is not present.", {}, {
          dishId: dish.dishId,
        }),
      );
    }
  }
  const expansion = expandSubrecipes(parsed, demand.dishTargets);
  issues.push(...expansion.issues);
  issues.push(...runRatioValidators(parsed, demand.dishTargets, expansion.contributions));
  const plausibility = calculatePerServingPlausibility(parsed, demand.dishTargets, expansion.contributions);
  issues.push(...plausibility.issues);
  for (const target of demand.dishTargets) {
    const recipe = recipes.get(target.recipeId);
    if (
      recipe?.provenance.type === "generated" &&
      target.targetOutput.value > 50
    ) {
      issues.push(
        issue(
          "GENERATED_LARGE_SCALE_REVIEW_REQUIRED",
          "warning",
          "Generated large-scale recipe assumptions require visible review.",
          {
            targetOutput: target.targetOutput,
            confidence: recipe.confidence,
          },
          { recipeId: recipe.recipeId, dishId: target.dishId },
        ),
      );
    }
  }
  return {
    status: statusFromIssues(issues),
    issues,
  };
}

export function calculateRecipeManifest(input: RecipeManifestInput): RecipeManifestOutput {
  const parsed = normalizeRecipeManifestInput(input);
  const normalizedInputHash = hashRecipeManifestInput(parsed);
  const densityContext = authoritativeDensityRegistry(parsed);
  const demand = calculateDishDemand(parsed);
  const expansion = expandSubrecipes(parsed, demand.dishTargets);
  const consolidated = consolidateIngredientRequirements(parsed, expansion);
  const pantry = subtractPantryInventory(consolidated.requirements, parsed.pantryInventory, {
    densityRegistry: densityContext.registry,
  });
  const audit = auditRecipePlan(parsed);
  const plausibility = calculatePerServingPlausibility(parsed, demand.dishTargets, expansion.contributions);
  const issues = dedupeIssues([
    ...densityContext.issues,
    ...demand.issues,
    ...consolidated.issues,
    ...pantry.issues,
    ...audit.issues,
    ...plausibility.issues,
  ]);
  const status = statusFromIssues(issues);
  const requirements = pantry.requirements.map((requirement) => ({
    ...requirement,
    auditStatus: statusForRequirement(requirement, issues),
  }));
  const requiredRequirementIds = requirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map((requirement) => requirement.requirementId);
  const dishScaleFactors = Object.fromEntries(
    demand.dishTargets.map((target) => [target.dishId, target.scaleFactor]),
  );
  const recipesById = new Map(parsed.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const recipeUsages = demand.dishTargets.map((target) => {
    const recipe = recipesById.get(target.recipeId);
    return RecipeUsageSchema.parse({
      dishId: target.dishId,
      recipeId: target.recipeId,
      targetOutput: target.targetOutput,
      baseYield: recipe?.baseYield ?? { value: 0, unit: target.targetOutput.unit },
      scaleFactor: target.scaleFactor,
    });
  });
  const recipeScaleFactors: Record<string, number> = {};
  for (const target of demand.dishTargets) {
    recipeScaleFactors[target.recipeId] ??= target.scaleFactor;
  }
  return RecipeManifestOutputSchema.parse({
    manifestId: `manifest-${normalizedInputHash.slice(0, 16)}`,
    sourceHash: normalizedInputHash,
    normalizedInputHash,
    auditStatus: status,
    guestEquivalents: demand.guestEquivalents,
    dishTargets: demand.dishTargets,
    dishScaleFactors,
    recipeUsages,
    recipeScaleFactors,
    normalizedRecipePlan: buildNormalizedRecipePlan(parsed, demand.dishTargets, issues),
    perServingPlausibility: plausibility.metrics,
    densityRegistry: densityContext.registry,
    ingredientRequirements: requirements,
    auditIssues: issues,
    internalSearchBatchPlan: partitionManifestRequirements(requiredRequirementIds),
    zeroWriteActions: true,
    checkoutInvoked: false,
  });
}

function statusForRequirement(
  requirement: ConsolidatedIngredientRequirement,
  issues: RecipeAuditIssue[],
): AuditStatus {
  const relevant = issues.filter((entry) => entry.requirementId === requirement.requirementId);
  return statusFromIssues(relevant);
}

function buildNormalizedRecipePlan(
  input: RecipeManifestInput,
  dishTargets: DishTarget[],
  issues: RecipeAuditIssue[],
): NormalizedRecipePlan[] {
  const recipes = new Map(input.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const catalog = catalogFor(input);
  return dishTargets.flatMap((target) => {
    const recipe = recipes.get(target.recipeId);
    if (!recipe) {
      return [];
    }
    const template = recipe.templateId ? getCuratedRecipeTemplate(recipe.templateId) : null;
    const scale = decimal(target.scaleFactor);
    const scaledIngredients = recipe.ingredients.flatMap((line) => {
      if (quantityDecimal(line.quantity).lte(0)) {
        return [];
      }
      const ingredientId = canonicalIngredientId(line.ingredientId);
      const definition = catalog.get(ingredientId);
      const quantity = makeQuantity(quantityDecimal(line.quantity).mul(scale), line.quantity.unit);
      return [NormalizedRecipeIngredientSchema.parse({
        ingredientId,
        displayName: line.displayName ?? definition?.displayName ?? ingredientId.replace(/-/g, " "),
        quantity,
        quantityDisplay: formatRecipeQuantity(quantity),
        required: line.required,
      })];
    });
    const scaledComponents = recipe.components.flatMap((component) => {
      const batchesPerBaseYield = decimal(component.batchesPerBaseYield).mul(scale);
      if (batchesPerBaseYield.lte(0)) {
        return [];
      }
      return [RecipeComponentSchema.parse({
        recipeId: component.recipeId,
        batchesPerBaseYield: toStableNumber(batchesPerBaseYield),
      })];
    });
    const relevantIssues = issues.filter(
      (entry) => entry.recipeId === recipe.recipeId || entry.dishId === target.dishId,
    );
    return [
      NormalizedRecipePlanSchema.parse({
        recipeId: recipe.recipeId,
        dishId: target.dishId,
        name: recipe.name,
        templateId: recipe.templateId ?? null,
        category: recipe.category,
        provenance: recipe.provenance,
        sourceMetadata: template?.sourceMetadata ?? null,
        baseYield: recipe.baseYield,
        targetYield: target.targetOutput,
        scaleFactor: target.scaleFactor,
        scaledIngredients,
        scaledComponents,
        auditStatus: statusFromIssues(relevantIssues),
        warnings: relevantIssues
          .filter((entry) => entry.severity !== "info")
          .map((entry) => entry.message)
          .slice(0, 40),
      }),
    ];
  });
}

function statusFromIssues(issues: RecipeAuditIssue[]): AuditStatus {
  if (issues.some((entry) => entry.severity === "error" || entry.blocksShopping)) {
    return "blocked";
  }
  if (issues.some((entry) => entry.severity === "warning")) {
    return "review_required";
  }
  return "passed";
}

function dedupeIssues(issues: RecipeAuditIssue[]): RecipeAuditIssue[] {
  const seen = new Set<string>();
  const result: RecipeAuditIssue[] = [];
  for (const entry of issues) {
    const key = stableStringify({
      code: entry.code,
      recipeId: entry.recipeId,
      requirementId: entry.requirementId,
      dishId: entry.dishId,
      message: entry.message,
      context: entry.context,
    });
    if (!seen.has(key)) {
      seen.add(key);
      result.push(entry);
    }
  }
  return result;
}

function runRatioValidators(
  input: RecipeManifestInput,
  dishTargets: DishTarget[],
  contributions: Array<{
    ingredientId: string;
    definition: IngredientDefinition;
    required: boolean;
    contribution: RequirementContribution;
  }>,
): RecipeAuditIssue[] {
  const issues: RecipeAuditIssue[] = [];
  const recipes = new Map(input.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const targetsByRecipe = new Map(dishTargets.map((target) => [target.recipeId, target]));
  const byRecipe = new Map<string, typeof contributions>();
  for (const contribution of contributions) {
    const bucket = byRecipe.get(contribution.contribution.recipeId) ?? [];
    bucket.push(contribution);
    byRecipe.set(contribution.contribution.recipeId, bucket);
  }
  for (const [recipeId, entries] of byRecipe) {
    const recipe = recipes.get(recipeId);
    if (!recipe) {
      continue;
    }
    const target = targetsByRecipe.get(recipeId);
    const massLb = (ingredientIds: string[]) =>
      sumIngredient(entries, ingredientIds, "pound", input.densityRegistry);
    const countEach = (ingredientIds: string[]) =>
      sumIngredient(entries, ingredientIds, "each", input.densityRegistry);
    const volumeMl = (ingredientIds: string[]) =>
      sumIngredient(entries, ingredientIds, "milliliter", input.densityRegistry);
    const category = recipe.category;
    if (category === "meatballs") {
      const meat = massLb(["ground-beef", "ground-pork"]);
      const eggs = countEach(["eggs-whole"]);
      if (meat.gt(0) && eggs.div(meat).gt("0.3")) {
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            "Meatball recipe has an implausibly high egg-to-meat ratio.",
            { eggs: toStableNumber(eggs), meatPounds: toStableNumber(meat) },
            { recipeId },
          ),
        );
      }
    }
    if (category === "brownies" || category === "cookies" || category === "cupcakes") {
      const output = decimal(target?.targetOutput.value ?? recipe.baseYield.value);
      const eggs = countEach(["eggs-whole"]);
      const thresholds: Record<string, Decimal> = {
        brownies: new Decimal("0.18"),
        cookies: new Decimal("0.15"),
        cupcakes: new Decimal("0.3"),
      };
      if (output.gt(0) && eggs.div(output).gt(thresholds[category]!)) {
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            `${recipe.name} has an implausibly high egg ratio.`,
            { eggs: toStableNumber(eggs), output: toStableNumber(output) },
            { recipeId },
          ),
        );
      }
    }
    if (category === "hummus" || category === "cold_dip" || category === "hot_dip") {
      const salt = massLb(["kosher-salt"]);
      const base = massLb(["chickpeas-canned", "sour-cream", "cream-cheese"]);
      const threshold = category === "hummus" ? new Decimal("0.04") : new Decimal("0.06");
      if (base.gt(0) && salt.div(base).gt(threshold)) {
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            `${recipe.name} has an implausibly high salt ratio.`,
            { saltPounds: toStableNumber(salt), basePounds: toStableNumber(base) },
            { recipeId },
          ),
        );
      }
    }
    if (category === "roasted_meat") {
      const meat = massLb(["chicken-thigh-bone-in"]);
      const salt = massLb(["kosher-salt"]);
      const herbs = massLb(["herbs-dried", "rosemary-dried", "thyme-dried"]);
      if (meat.gt(0) && salt.div(meat).gt("0.04")) {
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            `${recipe.name} has an implausibly high salt ratio.`,
            { saltPounds: toStableNumber(salt), meatPounds: toStableNumber(meat) },
            { recipeId },
          ),
        );
      }
      if (meat.gt(0) && herbs.div(meat).gt("0.025")) {
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            `${recipe.name} has an implausibly high dried-herb ratio.`,
            { herbPounds: toStableNumber(herbs), meatPounds: toStableNumber(meat) },
            { recipeId },
          ),
        );
      }
    }
    if (category === "buttercream") {
      const sugar = massLb(["sugar-powdered"]);
      const liquid = volumeMl(["milk-whole", "cream-heavy"]);
      if (sugar.gt(0) && liquid.div(sugar.mul(MASS_FACTORS_TO_GRAM.pound)).gt("0.45")) {
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            "Buttercream has an implausibly high liquid-to-sugar ratio.",
            { liquidMilliliters: toStableNumber(liquid), powderedSugarPounds: toStableNumber(sugar) },
            { recipeId },
          ),
        );
      }
    }
  }
  return issues;
}

function sumIngredient(
  entries: Array<{
    ingredientId: string;
    contribution: RequirementContribution;
  }>,
  ingredientIds: string[],
  targetUnit: IngredientUnit,
  densityRegistry: DensityConversion[],
): Decimal {
  const ids = new Set(ingredientIds);
  return entries.reduce((sum, entry) => {
    if (!ids.has(entry.ingredientId)) {
      return sum;
    }
    const converted = convertQuantity(entry.contribution.canonicalQuantity, targetUnit, {
      ingredientId: entry.ingredientId,
      densityRegistry: [...DEFAULT_DENSITY_REGISTRY, ...densityRegistry],
    });
    return converted.ok ? sum.plus(converted.quantity.value) : sum;
  }, new Decimal(0));
}

function calculatePerServingPlausibility(
  input: RecipeManifestInput,
  dishTargets: DishTarget[],
  contributions: Array<{
    ingredientId: string;
    definition: IngredientDefinition;
    required: boolean;
    contribution: RequirementContribution;
  }>,
): { metrics: PerServingPlausibilityMetric[]; issues: RecipeAuditIssue[] } {
  const issues: RecipeAuditIssue[] = [];
  const targetsByRecipe = new Map(dishTargets.map((target) => [target.recipeId, target]));
  const byRecipe = new Map<string, typeof contributions>();
  for (const contribution of contributions) {
    const bucket = byRecipe.get(contribution.contribution.recipeId) ?? [];
    bucket.push(contribution);
    byRecipe.set(contribution.contribution.recipeId, bucket);
  }
  const metrics: PerServingPlausibilityMetric[] = [];
  for (const recipe of input.recipes) {
    const entries = byRecipe.get(recipe.recipeId) ?? [];
    const target = targetsByRecipe.get(recipe.recipeId);
    const output = decimal(target?.targetOutput.value ?? recipe.baseYield.value);
    const outputUnit = target?.targetOutput.unit ?? recipe.baseYield.unit;
    const massLb = (ingredientIds: string[]) =>
      sumIngredient(entries, ingredientIds, "pound", input.densityRegistry);
    const countEach = (ingredientIds: string[]) =>
      sumIngredient(entries, ingredientIds, "each", input.densityRegistry);
    const volumeMl = (ingredientIds: string[]) =>
      sumIngredient(entries, ingredientIds, "milliliter", input.densityRegistry);
    const primaryMass = primaryMassForCategory(recipe.category, massLb);
    const butter = massLb(["butter-unsalted", "butter-salted"]);
    const flour = massLb(["flour-all-purpose", "flour-bread"]);
    const sugar = massLb(["sugar-granulated", "sugar-brown", "sugar-powdered"]);
    const eggs = countEach(["eggs-whole"]);
    const salt = massLb(["kosher-salt"]);
    const herbs = massLb(["herbs-dried", "rosemary-dried", "thyme-dried"]);
    const liquidMl = volumeMl(["milk-whole", "cream-heavy", "buttermilk"]);
    const safeOutput = output.gt(0) ? output : new Decimal(1);
    const recipeMetrics: Record<string, number | null> = {
      primaryIngredientPoundsPerServing: primaryMass.gt(0) ? toStableNumber(primaryMass.div(safeOutput), 6) : null,
      eggsPerServingOrPiece: eggs.gt(0) ? toStableNumber(eggs.div(safeOutput), 6) : null,
      butterPoundsPerServingOrPiece: butter.gt(0) ? toStableNumber(butter.div(safeOutput), 6) : null,
      flourPoundsPerServingOrPiece: flour.gt(0) ? toStableNumber(flour.div(safeOutput), 6) : null,
      sugarPoundsPerServingOrPiece: sugar.gt(0) ? toStableNumber(sugar.div(safeOutput), 6) : null,
      saltPercentOfPrimaryMass: primaryMass.gt(0) && salt.gt(0)
        ? toStableNumber(salt.div(primaryMass).mul(100), 6)
        : null,
      driedHerbPercentOfMeatMass: primaryMass.gt(0) && herbs.gt(0)
        ? toStableNumber(herbs.div(primaryMass).mul(100), 6)
        : null,
      liquidMillilitersPerDryGram: sugar.gt(0) || flour.gt(0)
        ? toStableNumber(liquidMl.div(sugar.plus(flour).mul(MASS_FACTORS_TO_GRAM.pound)), 6)
        : null,
    };
    const metricIssueCodes: RecipeAuditIssueCode[] = [];
    const addRangeIssue = (
      metric: string,
      value: number | null,
      max: number,
      message: string,
    ) => {
      if (value !== null && value > max) {
        metricIssueCodes.push("IMPLAUSIBLE_RECIPE_RATIO");
        issues.push(
          issue(
            "IMPLAUSIBLE_RECIPE_RATIO",
            "error",
            message,
            { metric, value, max, category: recipe.category },
            target ? { recipeId: recipe.recipeId, dishId: target.dishId } : { recipeId: recipe.recipeId },
          ),
        );
      }
    };
    if (recipe.category === "meatballs") {
      addRangeIssue("eggsPerServingOrPiece", recipeMetrics["eggsPerServingOrPiece"] ?? null, 0.75, "Meatballs have too many eggs per serving.");
    }
    if (recipe.category === "brownies") {
      addRangeIssue("eggsPerServingOrPiece", recipeMetrics["eggsPerServingOrPiece"] ?? null, 0.18, "Brownies have too many eggs per piece.");
      addRangeIssue("flourPoundsPerServingOrPiece", recipeMetrics["flourPoundsPerServingOrPiece"] ?? null, 0.15, "Brownies have too much flour per piece.");
      addRangeIssue("butterPoundsPerServingOrPiece", recipeMetrics["butterPoundsPerServingOrPiece"] ?? null, 0.09, "Brownies have too much butter per piece.");
      addRangeIssue("sugarPoundsPerServingOrPiece", recipeMetrics["sugarPoundsPerServingOrPiece"] ?? null, 0.13, "Brownies have too much sugar per piece.");
    }
    if (recipe.category === "cookies") {
      addRangeIssue("eggsPerServingOrPiece", recipeMetrics["eggsPerServingOrPiece"] ?? null, 0.15, "Cookies have too many eggs per piece.");
      addRangeIssue("flourPoundsPerServingOrPiece", recipeMetrics["flourPoundsPerServingOrPiece"] ?? null, 0.13, "Cookies have too much flour per piece.");
      addRangeIssue("butterPoundsPerServingOrPiece", recipeMetrics["butterPoundsPerServingOrPiece"] ?? null, 0.07, "Cookies have too much butter per piece.");
      addRangeIssue("sugarPoundsPerServingOrPiece", recipeMetrics["sugarPoundsPerServingOrPiece"] ?? null, 0.14, "Cookies have too much sugar per piece.");
    }
    if (recipe.category === "cupcakes") {
      addRangeIssue("eggsPerServingOrPiece", recipeMetrics["eggsPerServingOrPiece"] ?? null, 0.3, "Cupcakes have too many eggs per piece.");
      addRangeIssue("flourPoundsPerServingOrPiece", recipeMetrics["flourPoundsPerServingOrPiece"] ?? null, 0.13, "Cupcakes have too much flour per piece.");
      addRangeIssue("sugarPoundsPerServingOrPiece", recipeMetrics["sugarPoundsPerServingOrPiece"] ?? null, 0.12, "Cupcakes have too much sugar per piece.");
    }
    if (recipe.category === "yeast_bread") {
      addRangeIssue("flourPoundsPerServingOrPiece", recipeMetrics["flourPoundsPerServingOrPiece"] ?? null, 0.35, "Yeast bread has too much flour per piece.");
    }
    if (recipe.category === "buttercream") {
      addRangeIssue("liquidMillilitersPerDryGram", recipeMetrics["liquidMillilitersPerDryGram"] ?? null, 0.45, "Buttercream has too much liquid for the dry sugar.");
    }
    if (recipe.category === "hummus" || recipe.category === "cold_dip" || recipe.category === "hot_dip" || recipe.category === "roasted_meat") {
      addRangeIssue("saltPercentOfPrimaryMass", recipeMetrics["saltPercentOfPrimaryMass"] ?? null, recipe.category === "roasted_meat" ? 4 : 6, "Savory recipe has too much salt for its primary ingredient.");
    }
    if (recipe.category === "roasted_meat") {
      addRangeIssue("driedHerbPercentOfMeatMass", recipeMetrics["driedHerbPercentOfMeatMass"] ?? null, 2.5, "Roasted meat has too many dried herbs for its meat weight.");
    }
    if (recipe.category === "custom" && recipe.provenance.type === "generated" && output.gt(50)) {
      metricIssueCodes.push("IMPLAUSIBLE_RECIPE_RATIO");
      issues.push(
        issue(
          "IMPLAUSIBLE_RECIPE_RATIO",
          "error",
          "Large generated recipes must use a canonical category so plausibility validation can run.",
          { category: recipe.category, output: toStableNumber(output) },
          target ? { recipeId: recipe.recipeId, dishId: target.dishId } : { recipeId: recipe.recipeId },
        ),
      );
    }
    metrics.push(
      PerServingPlausibilityMetricSchema.parse({
        recipeId: recipe.recipeId,
        recipeName: recipe.name,
        category: recipe.category,
        dishId: target?.dishId ?? null,
        outputValue: toStableNumber(output),
        outputUnit,
        metrics: recipeMetrics,
        issueCodes: uniqueSorted(metricIssueCodes),
      }),
    );
  }
  return { metrics, issues };
}

function primaryMassForCategory(
  category: RecipeCategory,
  massLb: (ingredientIds: string[]) => Decimal,
): Decimal {
  const primary: Partial<Record<RecipeCategory, string[]>> = {
    hummus: ["chickpeas-canned"],
    cold_dip: ["sour-cream", "cream-cheese", "spinach-frozen", "artichoke-hearts"],
    hot_dip: ["sour-cream", "cream-cheese", "spinach-frozen", "artichoke-hearts"],
    meatballs: ["ground-beef", "ground-pork"],
    roasted_meat: ["chicken-thigh-bone-in"],
    fried_meat: ["chicken-tenders"],
    potato_side: ["potatoes-russet"],
    vegetable_side: ["green-beans", "vegetables-assorted"],
    salad: ["lettuce-mixed", "vegetables-assorted"],
    fruit_service: ["fruit-assorted"],
  };
  return massLb(primary[category] ?? []);
}

export function partitionManifestRequirements(
  requirementIds: string[],
  batchSize = 25,
): ManifestSearchBatch[] {
  const ids = [...requirementIds].sort((left, right) => left.localeCompare(right));
  const batches: ManifestSearchBatch[] = [];
  for (let index = 0; index < ids.length; index += batchSize) {
    batches.push({
      batchIndex: batches.length,
      requirementIds: ids.slice(index, index + batchSize),
    });
  }
  return batches;
}

export function formatRecipeQuantity(quantity: Quantity): string {
  return `${formatDecimal(decimal(quantity.value))} ${quantity.unit}`;
}

function formatDecimal(value: Decimal): string {
  return normalizeDecimalString(value, 4);
}

export function requirementIdForIngredient(ingredientId: string): string {
  return `req-${slug(ingredientId)}`;
}

export function hashRecipeManifestInput(input: RecipeManifestInput): string {
  return stableHash64(stableStringify(normalizeRecipeManifestInput(input)));
}

export function stableStringify(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(",")}}`;
}

function stableHash64(text: string): string {
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  return seeds.map((seed) => fnv1a64(text, seed)).join("").slice(0, 64);
}

function fnv1a64(text: string, seed: number): string {
  let hash = BigInt(seed) & BigInt("0xffffffff");
  const prime = BigInt("1099511628211");
  const mask = BigInt("0xffffffffffffffff");
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

export function parsePackageDescriptor(input: {
  packageId?: string;
  sizeText?: string | null;
  title?: string | null;
  purchaseLimit?: number | null;
} | string): PackageDescriptorParseResult {
  const raw =
    typeof input === "string"
      ? { packageId: `pkg-${stableHash64(input).slice(0, 12)}`, sizeText: input, title: null, purchaseLimit: null }
      : {
          packageId: input.packageId ?? `pkg-${stableHash64(`${input.sizeText ?? ""}:${input.title ?? ""}`).slice(0, 12)}`,
          sizeText: input.sizeText ?? null,
          title: input.title ?? null,
          purchaseLimit: input.purchaseLimit ?? null,
        };
  const source = raw.sizeText?.trim() ? "sizeText" : raw.title?.trim() ? "title" : "manual";
  const text = sanitizePackageText(raw.sizeText?.trim() || raw.title?.trim() || "");
  const parsed = parsePackageText(text);
  if (!parsed) {
    return {
      ok: false,
      descriptor: null,
      issues: [
        issue("PACKAGE_CONTENT_UNRESOLVED", "error", "Package contents could not be resolved conservatively.", {
          source,
        }),
      ],
    };
  }
  const descriptor = PackageDescriptorSchema.parse({
    packageId: raw.packageId,
    dimension: unitDimension(parsed.total.unit),
    amountPerUnit: parsed.amountPerUnit,
    unitsPerPackage: parsed.unitsPerPackage,
    totalContents: parsed.total,
    displayText: raw.sizeText?.trim() || raw.title?.trim() || parsed.displayText,
    variableWeight: parsed.variableWeight,
    minimumContents: parsed.minimumContents,
    maximumContents: parsed.maximumContents,
    purchaseLimit: raw.purchaseLimit,
    confidence: parsed.confidence,
    parseSource: source,
  });
  return { ok: true, descriptor, issues: [] };
}

function sanitizePackageText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\$?\d+(?:\.\d+)?\s*(?:cents?|¢)?\s*\/\s*(?:oz|ounce|lb|pound|count|ct)\b/g, " ")
    .replace(/\b\d+(?:,\d+)?\s+(?:reviews?|ratings?)\b/g, " ")
    .replace(/\bbought\s+\d+\s+times?\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parsePackageText(text: string): {
  amountPerUnit: Quantity;
  unitsPerPackage: number;
  total: Quantity;
  displayText: string;
  variableWeight: boolean;
  minimumContents: Quantity | null;
  maximumContents: Quantity | null;
  confidence: RecipeConfidence;
} | null {
  if (!text || /^(\d+\s*)?$/.test(text)) {
    return null;
  }
  const variable = /\b(variable|estimated|average|approximately|approx\.?|price varies|sold by weight)\b/.test(text);
  const range = text.match(/(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(lb|pound|pounds|oz|ounce|ounces)\b/);
  if (variable && range) {
    const unit = normalizePackageUnit(range[3]!);
    if (!unit) {
      return null;
    }
    const min = makeQuantity(range[1]!, unit);
    const max = makeQuantity(range[2]!, unit);
    return {
      amountPerUnit: max,
      unitsPerPackage: 1,
      total: max,
      displayText: text,
      variableWeight: true,
      minimumContents: min,
      maximumContents: max,
      confidence: "medium",
    };
  }
  if (variable && !range) {
    return null;
  }

  const totalPack = text.match(/(\d+)\s*[- ]?pack\b.*?(\d+(?:\.\d+)?)\s*(lb|pound|pounds|oz|ounce|ounces|gallon|gal|quart|qt|cup|count|ct)\s*total\b/);
  if (totalPack) {
    const unit = normalizePackageUnit(totalPack[3]!);
    if (!unit) {
      return null;
    }
    const total = makeQuantity(totalPack[2]!, unit);
    return {
      amountPerUnit: makeQuantity(decimal(total.value).div(Number(totalPack[1])), unit),
      unitsPerPackage: Number(totalPack[1]),
      total,
      displayText: text,
      variableWeight: false,
      minimumContents: null,
      maximumContents: null,
      confidence: "high",
    };
  }

  const packEach = text.match(/(\d+)\s*[- ]?pack\b.*?(\d+(?:\.\d+)?)\s*(lb|pound|pounds|oz|ounce|ounces|gallon|gal|quart|qt|cup|count|ct)\s*(?:each|ea)\b/);
  if (packEach) {
    return packageFromMultiplier(Number(packEach[1]), packEach[2]!, packEach[3]!, text);
  }

  const xPack = text.match(/(\d+)\s*(?:x|\u00d7)\s*(\d+(?:\.\d+)?)\s*(lb|pound|pounds|oz|ounce|ounces|gallon|gal|quart|qt|cup|count|ct)\b/);
  if (xPack) {
    return packageFromMultiplier(Number(xPack[1]), xPack[2]!, xPack[3]!, text);
  }

  const amountThenPack = text.match(/(\d+(?:\.\d+)?)\s*(lb|pound|pounds|oz|ounce|ounces|gallon|gal|quart|qt|cup)\b.*?(\d+)\s*[- ]?pack\b/);
  if (amountThenPack) {
    return packageFromMultiplier(Number(amountThenPack[3]), amountThenPack[1]!, amountThenPack[2]!, text);
  }

  const count = text.match(/\b(\d+)\s*(?:count|ct)\b/);
  if (count) {
    const total = makeQuantity(count[1]!, "each");
    return {
      amountPerUnit: total,
      unitsPerPackage: 1,
      total,
      displayText: text,
      variableWeight: false,
      minimumContents: null,
      maximumContents: null,
      confidence: "high",
    };
  }

  const gallon = text.match(/\b(?:(\d+(?:\.\d+)?)\s*)?(?:gallon|gal)\b/);
  if (gallon) {
    const total = makeQuantity(gallon[1] ?? 1, "gallon");
    return {
      amountPerUnit: total,
      unitsPerPackage: 1,
      total,
      displayText: text,
      variableWeight: false,
      minimumContents: null,
      maximumContents: null,
      confidence: "high",
    };
  }

  const simple = text.match(/\b(\d+(?:\.\d+)?)\s*(lb|pound|pounds|oz|ounce|ounces|kg|kilogram|kilograms|g|gram|grams|liter|litre|l|ml|milliliter|millilitre|quart|qt|pint|pt|cup|fluid ounce|fl oz|tablespoon|tbsp|teaspoon|tsp)\b/);
  if (!simple) {
    return null;
  }
  const unit = normalizePackageUnit(simple[2]!);
  if (!unit) {
    return null;
  }
  const total = makeQuantity(simple[1]!, unit);
  return {
    amountPerUnit: total,
    unitsPerPackage: 1,
    total,
    displayText: text,
    variableWeight: false,
    minimumContents: null,
    maximumContents: null,
    confidence: "medium",
  };
}

function packageFromMultiplier(
  unitsPerPackage: number,
  amount: string | number,
  rawUnit: string,
  displayText: string,
) {
  const unit = normalizePackageUnit(rawUnit);
  if (!unit) {
    return null;
  }
  const amountPerUnit = makeQuantity(amount, unit);
  const total = makeQuantity(decimal(amount).mul(unitsPerPackage), unit);
  return {
    amountPerUnit,
    unitsPerPackage,
    total,
    displayText,
    variableWeight: false,
    minimumContents: null,
    maximumContents: null,
    confidence: "high" as RecipeConfidence,
  };
}

function normalizePackageUnit(raw: string): IngredientUnit | null {
  const value = raw.toLowerCase().trim();
  const map: Record<string, IngredientUnit> = {
    lb: "pound",
    pound: "pound",
    pounds: "pound",
    oz: "ounce",
    ounce: "ounce",
    ounces: "ounce",
    kg: "kilogram",
    kilogram: "kilogram",
    kilograms: "kilogram",
    g: "gram",
    gram: "gram",
    grams: "gram",
    gallon: "gallon",
    gal: "gallon",
    quart: "quart",
    qt: "quart",
    pint: "pint",
    pt: "pint",
    cup: "cup",
    "fluid ounce": "fluid_ounce",
    "fl oz": "fluid_ounce",
    tablespoon: "tablespoon",
    tbsp: "tablespoon",
    teaspoon: "teaspoon",
    tsp: "teaspoon",
    liter: "liter",
    litre: "liter",
    l: "liter",
    ml: "milliliter",
    milliliter: "milliliter",
    millilitre: "milliliter",
    count: "each",
    ct: "each",
  };
  return map[value] ?? null;
}

export function calculatePackageCoverage(
  requirement: Pick<
    ConsolidatedIngredientRequirement,
    "requirementId" | "ingredientId" | "remainingQuantity" | "displayName"
  >,
  descriptor: PackageDescriptor,
  options: { densityRegistry?: DensityConversion[] } = {},
): PackageCoverage {
  const issues: RecipeAuditIssue[] = [];
  const required = requirement.remainingQuantity;
  const contents = descriptor.variableWeight && descriptor.minimumContents
    ? descriptor.minimumContents
    : descriptor.totalContents;
  if (descriptor.variableWeight && !descriptor.minimumContents) {
    issues.push(
      issue(
        "VARIABLE_WEIGHT_REVIEW_REQUIRED",
        "warning",
        "Variable-weight package has no reliable minimum contents.",
        { packageId: descriptor.packageId },
        { requirementId: requirement.requirementId },
      ),
    );
  }
  const converted = convertQuantity(contents, required.unit, {
    ingredientId: requirement.ingredientId,
    ...(options.densityRegistry ? { densityRegistry: options.densityRegistry } : {}),
  });
  if (!converted.ok) {
    issues.push({
      ...converted.issue,
      code: "PACKAGE_DIMENSION_MISMATCH",
      message: "Package contents are not compatible with the ingredient requirement.",
      requirementId: requirement.requirementId,
    });
    return zeroCoverage(required, contents, issues, descriptor);
  }
  if (quantityDecimal(converted.quantity).lte(0)) {
    issues.push(
      issue("PACKAGE_CONTENT_UNRESOLVED", "error", "Package contents must be positive.", {
        packageId: descriptor.packageId,
      }, { requirementId: requirement.requirementId }),
    );
    return zeroCoverage(required, converted.quantity, issues, descriptor);
  }
  const requiredValue = quantityDecimal(required);
  const perPackage = quantityDecimal(converted.quantity);
  const packageCount = requiredValue.lte(0) ? 0 : Number(ceilDecimal(requiredValue.div(perPackage)).toString());
  if (descriptor.purchaseLimit !== null && packageCount > descriptor.purchaseLimit) {
    issues.push(
      issue(
        "PURCHASE_LIMIT_EXCEEDED",
        "error",
        "Required package count exceeds the known purchase limit.",
        { packageCount, purchaseLimit: descriptor.purchaseLimit },
        { requirementId: requirement.requirementId },
      ),
    );
  }
  const purchased = perPackage.mul(packageCount);
  const shortage = positiveOrZero(requiredValue.minus(purchased));
  if (shortage.gt(0)) {
    issues.push(
      issue("PACKAGE_UNDERCOVERAGE", "error", "Package count would not cover the requirement.", {
        required: required.value,
        purchased: toStableNumber(purchased),
      }, { requirementId: requirement.requirementId }),
    );
  }
  const overage = positiveOrZero(purchased.minus(requiredValue));
  const overagePercent = requiredValue.gt(0) ? overage.div(requiredValue).mul(100) : new Decimal(0);
  const status = statusFromIssues(issues);
  return PackageCoverageSchema.parse({
    packageCount,
    requiredCanonicalAmount: required,
    contentsPerPackage: converted.quantity,
    totalPurchasedAmount: makeQuantity(purchased, required.unit),
    coverageAmount: makeQuantity(Decimal.min(requiredValue, purchased), required.unit),
    overageAmount: makeQuantity(overage, required.unit),
    overagePercent: toStableNumber(overagePercent, 4),
    shortageAmount: makeQuantity(shortage, required.unit),
    purchaseLimitStatus:
      descriptor.purchaseLimit !== null && packageCount > descriptor.purchaseLimit ? "exceeded" : "ok",
    variableWeightStatus: descriptor.variableWeight
      ? descriptor.minimumContents
        ? "conservative_minimum"
        : "review_required"
      : "fixed",
    coverageStatus:
      status === "blocked" ? "blocked" : status === "review_required" ? "review_required" : "covered",
    confidence: descriptor.confidence,
    issues,
  });
}

function zeroCoverage(
  required: Quantity,
  contents: Quantity,
  issues: RecipeAuditIssue[],
  descriptor: PackageDescriptor,
): PackageCoverage {
  return PackageCoverageSchema.parse({
    packageCount: 0,
    requiredCanonicalAmount: required,
    contentsPerPackage: contents,
    totalPurchasedAmount: makeQuantity(0, required.unit),
    coverageAmount: makeQuantity(0, required.unit),
    overageAmount: makeQuantity(0, required.unit),
    overagePercent: 0,
    shortageAmount: required,
    purchaseLimitStatus: "unknown",
    variableWeightStatus: descriptor.variableWeight ? "review_required" : "fixed",
    coverageStatus: "blocked",
    confidence: descriptor.confidence,
    issues,
  });
}

export const validWeddingRecipeManifestInput: RecipeManifestInput = RecipeManifestInputSchema.parse({
  planningMetadata: {
    planId: "golden-wedding-menu",
    title: "Golden Wedding Buffet",
    eventType: "wedding",
  },
  audienceSegments: [
    { segmentId: "adults", label: "Adults", count: 80, servingMultiplier: 1 },
    { segmentId: "children", label: "Children", count: 20, servingMultiplier: 0.6 },
  ],
  serviceGroups: [
    {
      groupId: "adult-mains",
      label: "Adult mains group",
      audienceSegmentIds: ["adults", "children"],
      servingsPerGuestEquivalent: 1,
      bufferPercent: 10,
    },
  ],
  dishes: [
    independentDish("grazing-table", "Cheese, crackers, fruit, and vegetables", "grazing-table", 0.75, 0.5, 10),
    independentDish("hummus", "Hummus", "hummus", 0.55, 0.35, 10),
    independentDish("spinach-artichoke-dip", "Spinach-artichoke dip", "spinach-artichoke-dip", 0.5, 0.3, 10),
    independentDish("barbecue-meatballs", "Barbecue meatballs", "barbecue-meatballs", 0.65, 0.5, 10),
    fixedDish("caprese-skewers", "Caprese skewers", "caprese-skewers", 150, "piece"),
    independentDish("mini-chicken-quesadillas", "Mini chicken quesadillas", "mini-chicken-quesadillas", 0.45, 0.5, 10),
    {
      dishId: "herb-roasted-chicken",
      name: "Herb-roasted chicken",
      recipeId: "herb-roasted-chicken",
      demand: {
        mode: "shared_service_group",
        groupId: "adult-mains",
        shareWithinGroup: 0.65,
        roundingPolicy: "ceil",
      },
      required: true,
    },
    {
      dishId: "baked-ziti",
      name: "Baked ziti",
      recipeId: "baked-ziti",
      demand: {
        mode: "shared_service_group",
        groupId: "adult-mains",
        shareWithinGroup: 0.35,
        roundingPolicy: "ceil",
      },
      required: true,
    },
    independentDish("mashed-potatoes", "Mashed potatoes", "mashed-potatoes", 0.8, 0.75, 10),
    independentDish("lemon-green-beans", "Lemon green beans", "lemon-green-beans", 0.8, 0.75, 10),
    independentDish("mixed-salad", "Mixed salad", "mixed-salad", 0.7, 0.75, 10),
    fixedDish("dinner-rolls", "Dinner rolls", "dinner-rolls", 140, "piece"),
    childDish("chicken-tenders", "Chicken tenders", "chicken-tenders", 1, 1.2, 5),
    childDish("mac-and-cheese", "Mac and cheese", "mac-and-cheese", 1, 1.2, 5),
    childDish("fruit-cups", "Fruit cups", "fruit-cups", 1, 1, 5),
    fixedDish("brownie-bites", "Brownie bites", "brownie-bites", 120, "piece"),
    fixedDish("cookies", "Cookies", "cookies", 180, "piece"),
    fixedDish("mini-cupcakes", "Mini cupcakes", "mini-cupcakes", 120, "piece"),
    fixedDish("popcorn", "Popcorn", "popcorn", 100, "serving"),
  ],
  recipes: [
    recipe("grazing-table", "Cheese, crackers, fruit, and vegetables", "grazing", 38, [
      line("cheese-assorted", 12, "pound"),
      line("crackers", 10, "pound"),
      line("fruit-assorted", 30, "pound"),
      line("vegetables-assorted", 22, "pound"),
    ]),
    recipe("hummus", "Hummus", "hummus", 20, [
      line("chickpeas-canned", 12, "pound"),
      line("olive-oil", 0.75, "gallon"),
      line("garlic", 1, "pound"),
      line("kosher-salt", 0.25, "pound"),
    ]),
    recipe("spinach-artichoke-dip", "Spinach-artichoke dip", "dips", 16, [
      line("cream-cheese", 3, "pound"),
      line("sour-cream", 2, "pound"),
      line("mozzarella-shredded", 3, "pound"),
      line("spinach-frozen", 4, "pound"),
      line("artichoke-hearts", 3, "pound"),
      line("kosher-salt", 0.25, "pound"),
    ]),
    {
      ...recipe("barbecue-meatballs", "Barbecue meatballs", "meatballs", 33, [
        line("ground-beef", 20, "pound"),
        line("ground-pork", 10, "pound"),
        line("eggs-whole", 8, "each"),
        line("flour-all-purpose", 4, "pound"),
        line("kosher-salt", 0.4, "pound"),
      ]),
      components: [{ recipeId: "barbecue-sauce", batchesPerBaseYield: 1 }],
    },
    recipe("barbecue-sauce", "Barbecue sauce", "sauces", 1, [
      line("bbq-sauce", 1.5, "quart"),
      line("sugar-brown", 6, "pound"),
      line("sugar-granulated", 4, "pound"),
    ], "batch"),
    recipe("caprese-skewers", "Caprese skewers", "appetizer", 150, [
      line("mozzarella-fresh", 8, "pound"),
      line("tomatoes-roma-fresh", 12, "pound"),
      line("basil-fresh", 8, "ounce"),
      line("olive-oil", 0.25, "gallon"),
      line("kosher-salt", 0.1, "pound"),
    ], "piece"),
    {
      ...recipe("mini-chicken-quesadillas", "Mini chicken quesadillas", "appetizer", 23, [
        line("chicken-tenders", 10, "pound"),
        line("cheddar-shredded", 8, "pound"),
        line("flour-tortillas", 72, "each"),
        line("sour-cream", 3, "pound"),
      ]),
      components: [{ recipeId: "salsa", batchesPerBaseYield: 1 }],
    },
    recipe("salsa", "Salsa", "sauces", 1, [
      line("tomatoes-fresh", 10, "pound"),
      line("garlic", 0.5, "pound"),
      line("kosher-salt", 0.1, "pound"),
    ], "batch"),
    recipe("herb-roasted-chicken", "Herb-roasted chicken", "roasted_meat", 66, [
      line("chicken-thigh-bone-in", 60, "pound"),
      line("olive-oil", 1, "gallon"),
      line("garlic", 2, "pound"),
      line("kosher-salt", 1.5, "pound"),
      line("rosemary-dried", 10, "ounce"),
      line("thyme-dried", 8, "ounce"),
    ]),
    recipe("baked-ziti", "Baked ziti", "casserole", 36, [
      line("pasta-ziti", 30, "pound"),
      line("tomatoes-crushed-canned", 20, "pound"),
      line("mozzarella-shredded", 12, "pound"),
      line("parmesan-grated", 4, "pound"),
      line("eggs-whole", 12, "each"),
      line("milk-whole", 1, "gallon"),
      line("flour-all-purpose", 12, "pound"),
      line("garlic", 1, "pound"),
      line("kosher-salt", 0.4, "pound"),
    ]),
    recipe("mashed-potatoes", "Mashed potatoes", "side", 61, [
      line("potatoes-russet", 50, "pound"),
      line("butter-unsalted", 18, "pound"),
      line("milk-whole", 2, "gallon"),
      line("sour-cream", 3, "pound"),
      line("kosher-salt", 0.4, "pound"),
    ]),
    recipe("lemon-green-beans", "Lemon green beans", "side", 61, [
      line("green-beans", 30, "pound"),
      line("olive-oil", 0.5, "gallon"),
      line("garlic", 1, "pound"),
      line("kosher-salt", 0.25, "pound"),
    ]),
    {
      ...recipe("mixed-salad", "Mixed salad", "salad", 54, [
        line("lettuce-mixed", 18, "pound"),
        line("vegetables-assorted", 12, "pound"),
      ]),
      components: [{ recipeId: "vinaigrette", batchesPerBaseYield: 1 }],
    },
    recipe("vinaigrette", "Vinaigrette", "sauces", 1, [
      line("olive-oil", 0.5, "gallon"),
      line("vinegar", 0.5, "gallon"),
      line("kosher-salt", 0.1, "pound"),
    ], "batch"),
    recipe("dinner-rolls", "Dinner rolls", "yeast_breads", 140, [
      line("flour-bread", 33, "pound"),
      line("butter-unsalted", 12, "pound"),
      line("eggs-whole", 12, "each"),
      line("sugar-granulated", 3, "pound"),
      line("kosher-salt", 0.25, "pound"),
    ], "piece"),
    recipe("chicken-tenders", "Chicken tenders", "fried_meat", 16, [
      line("chicken-tenders", 18, "pound"),
      line("buttermilk", 2, "gallon"),
      line("flour-all-purpose", 10, "pound"),
      line("neutral-oil", 2, "gallon"),
      line("eggs-whole", 16, "each"),
      line("kosher-salt", 0.25, "pound"),
    ]),
    recipe("mac-and-cheese", "Mac and cheese", "side", 16, [
      line("macaroni", 15, "pound"),
      line("cheddar-shredded", 12, "pound"),
      line("cream-cheese", 3, "pound"),
      line("milk-whole", 2, "gallon"),
      line("eggs-whole", 6, "each"),
      line("kosher-salt", 0.2, "pound"),
    ]),
    recipe("fruit-cups", "Fruit cups", "kids", 13, [line("fruit-assorted", 16, "pound")]),
    recipe("brownie-bites", "Brownie bites", "brownies", 120, [
      line("butter-unsalted", 8, "pound"),
      line("eggs-whole", 18, "each"),
      line("flour-all-purpose", 15, "pound"),
      line("sugar-granulated", 10, "pound"),
      line("kosher-salt", 0.1, "pound"),
    ], "piece"),
    recipe("cookies", "Cookies", "cookies", 180, [
      line("butter-unsalted", 8, "pound"),
      line("eggs-whole", 24, "each"),
      line("flour-all-purpose", 20, "pound"),
      line("sugar-granulated", 16, "pound"),
      line("sugar-brown", 6, "pound"),
      line("kosher-salt", 0.1, "pound"),
    ], "piece"),
    {
      ...recipe("mini-cupcakes", "Mini cupcakes", "cupcakes", 120, [
        line("butter-unsalted", 2, "pound"),
        line("eggs-whole", 24, "each"),
        line("milk-whole", 1, "gallon"),
        line("flour-all-purpose", 14, "pound"),
        line("sugar-granulated", 7, "pound"),
        line("kosher-salt", 0.05, "pound"),
      ], "piece"),
      components: [{ recipeId: "buttercream", batchesPerBaseYield: 1 }],
    },
    recipe("buttercream", "Buttercream", "buttercream", 1, [
      line("butter-unsalted", 5.75, "pound"),
      line("sugar-powdered", 25, "pound"),
      line("cream-heavy", 2, "quart"),
    ], "batch"),
    recipe("popcorn", "Popcorn", "snack", 100, [
      line("popcorn-kernels", 8, "pound"),
      line("butter-salted", 4, "pound"),
      line("neutral-oil", 1, "gallon"),
      line("kosher-salt", 0.05, "pound"),
    ]),
  ],
  pantryInventory: [],
  customIngredients: [],
  densityRegistry: [],
});

export const structuralWeddingRecipeManifestInput = validWeddingRecipeManifestInput;

export const badWeddingRecipeManifestInput: RecipeManifestInput = RecipeManifestInputSchema.parse({
  planningMetadata: {
    planId: "bad-wedding-menu",
    title: "Blocked Wedding Menu Regression",
    eventType: "wedding",
  },
  audienceSegments: [
    { segmentId: "adults", label: "Adults", count: 80, servingMultiplier: 1 },
    { segmentId: "children", label: "Children", count: 20, servingMultiplier: 0.6 },
  ],
  serviceGroups: [
    {
      groupId: "bad-mains",
      label: "Bad main group",
      audienceSegmentIds: ["adults", "children"],
      servingsPerGuestEquivalent: 1,
      bufferPercent: 10,
    },
  ],
  dishes: [
    {
      dishId: "bad-chicken",
      name: "Overseasoned chicken",
      recipeId: "bad-chicken",
      demand: {
        mode: "shared_service_group",
        groupId: "bad-mains",
        shareWithinGroup: 0.7,
        roundingPolicy: "ceil",
      },
      required: true,
    },
    {
      dishId: "bad-ziti",
      name: "Bad ziti",
      recipeId: "bad-ziti",
      demand: {
        mode: "shared_service_group",
        groupId: "bad-mains",
        shareWithinGroup: 0.6,
        roundingPolicy: "ceil",
      },
      required: true,
    },
    fixedDish("bad-meatballs", "Bad meatballs", "bad-meatballs", 1, "batch"),
    fixedDish("bad-brownies", "Bad brownies", "bad-brownies", 120, "piece"),
    fixedDish("bad-cookies", "Bad cookies", "bad-cookies", 180, "piece"),
    fixedDish("bad-hummus", "Bad hummus", "bad-hummus", 1, "batch"),
    fixedDish("bad-buttercream", "Bad buttercream", "bad-buttercream", 1, "batch"),
    fixedDish("bad-merged-butter", "Bad merged butter", "bad-merged-butter", 1, "batch"),
    fixedDish("bad-density", "Bad density conversion", "bad-density", 1, "batch"),
  ],
  recipes: [
    recipe("bad-chicken", "Overseasoned chicken", "roasted_meat", 71, [
      line("chicken-thigh-bone-in", 60, "pound"),
      line("kosher-salt", 5, "pound"),
      line("rosemary-dried", 2, "pound"),
      line("thyme-dried", 2, "pound"),
    ]),
    recipe("bad-ziti", "Bad ziti", "casserole", 61, [line("pasta-ziti", 30, "pound")]),
    recipe("bad-meatballs", "Bad meatballs", "meatballs", 1, [
      line("ground-beef", 20, "pound"),
      line("eggs-whole", 60, "each"),
    ], "batch"),
    recipe("bad-brownies", "Bad brownies", "brownies", 120, [
      line("eggs-whole", 60, "each"),
      line("flour-all-purpose", 10, "pound"),
    ], "piece"),
    recipe("bad-cookies", "Bad cookies", "cookies", 180, [
      line("eggs-whole", 60, "each"),
      line("flour-all-purpose", 12, "pound"),
    ], "piece"),
    recipe("bad-hummus", "Bad hummus", "hummus", 1, [
      line("chickpeas-canned", 20, "pound"),
      line("kosher-salt", 2, "pound"),
    ], "batch"),
    recipe("bad-buttercream", "Bad buttercream", "buttercream", 1, [
      line("sugar-powdered", 25, "pound"),
      line("milk-whole", 3, "gallon"),
    ], "batch"),
    recipe("bad-merged-butter", "Bad merged butter", "frosting", 1, [
      line("butter-generic-mixed", 10, "pound"),
    ], "batch"),
    recipe("bad-density", "Bad density conversion", "sauces", 1, [
      line("flour-all-purpose", 8, "cup"),
    ], "batch"),
  ],
  pantryInventory: [],
  customIngredients: [],
  densityRegistry: [],
});

export const validWeddingExpectedSharedTotals = {
  "butter-unsalted": { value: 53.75, unit: "pound" },
  "butter-salted": { value: 4, unit: "pound" },
  "eggs-whole": { value: 120, unit: "each" },
  "milk-whole": { value: 6, unit: "gallon" },
  buttermilk: { value: 2, unit: "gallon" },
  "sour-cream": { value: 8, unit: "pound" },
  "cream-cheese": { value: 6, unit: "pound" },
  "flour-all-purpose": { value: 75, unit: "pound" },
  "flour-bread": { value: 33, unit: "pound" },
  "sugar-granulated": { value: 40, unit: "pound" },
  "sugar-brown": { value: 12, unit: "pound" },
  "sugar-powdered": { value: 25, unit: "pound" },
  "neutral-oil": { value: 3, unit: "gallon" },
  "olive-oil": { value: 3, unit: "gallon" },
  garlic: { value: 5.5, unit: "pound" },
  "kosher-salt": { value: 4.75, unit: "pound" },
} as const;

function independentDish(
  dishId: string,
  name: string,
  recipeId: string,
  participationRate: number,
  servingsPerParticipatingGuest: number,
  bufferPercent: number,
): DishDefinition {
  return {
    dishId,
    name,
    recipeId,
    demand: {
      mode: "independent",
      audienceSegmentIds: ["adults", "children"],
      participationRate,
      servingsPerParticipatingGuest,
      bufferPercent,
      roundingPolicy: "ceil",
    },
    required: true,
  };
}

function childDish(
  dishId: string,
  name: string,
  recipeId: string,
  participationRate: number,
  servingsPerParticipatingGuest: number,
  bufferPercent: number,
): DishDefinition {
  return {
    dishId,
    name,
    recipeId,
    demand: {
      mode: "independent",
      audienceSegmentIds: ["children"],
      participationRate,
      servingsPerParticipatingGuest,
      bufferPercent,
      roundingPolicy: "ceil",
    },
    required: true,
  };
}

function fixedDish(
  dishId: string,
  name: string,
  recipeId: string,
  value: number,
  unit: YieldQuantity["unit"],
): DishDefinition {
  return {
    dishId,
    name,
    recipeId,
    demand: {
      mode: "fixed",
      target: { value, unit },
      roundingPolicy: "none",
    },
    required: true,
  };
}

function recipe(
  recipeId: string,
  name: string,
  category: string,
  baseYieldValue: number,
  ingredients: RecipeIngredientLine[],
  baseYieldUnit: YieldQuantity["unit"] = "serving",
): RecipeDefinition {
  return RecipeDefinitionSchema.parse({
    recipeId,
    name,
    category,
    provenance: { type: "curated", label: "SmartCart sanitized fixture" },
    confidence: "high",
    baseYield: { value: baseYieldValue, unit: baseYieldUnit },
    ingredients,
    components: [],
  });
}

function line(
  ingredientId: string,
  value: number,
  unit: IngredientUnit,
  required = true,
): RecipeIngredientLine {
  return RecipeIngredientLineSchema.parse({
    ingredientId,
    quantity: { value, unit },
    required,
  });
}

function template(
  templateId: string,
  canonicalName: string,
  category: RecipeCategory,
  baseYield: YieldQuantity,
  ingredients: RecipeIngredientLine[],
  components: RecipeComponent[] = [],
  essentialIngredientGroups: string[][] = ingredients.map((entry) => [entry.ingredientId]),
): RecipeTemplate {
  return RecipeTemplateSchema.parse({
    templateId,
    canonicalName,
    category,
    version: "2026.08",
    provenance: {
      type: "curated",
      label: "SmartCart curated baseline recipes requiring owner review for final event execution.",
    },
    sourceLabel:
      "SmartCart internally authored baseline formula; factual ratios only, no copied recipe prose.",
    sourceMetadata: {
      sourceId: `smartcart-${templateId}-2026-08`,
      sourceType: "internally_authored",
      sourceTitle: canonicalName,
      sourceOrganization: "SmartCart",
      sourceUrl: null,
      reviewedAt: "2026-08-03",
      formulaVersion: "2026.08",
      notes: "SmartCart curated baseline recipes requiring owner review for final event execution.",
    },
    baseYield,
    ingredients,
    components,
    essentialIngredientGroups,
    supportedYieldUnits: [baseYield.unit],
    confidence: "high",
  });
}

export const CURATED_RECIPE_TEMPLATES: RecipeTemplate[] = [
  template("grazing-table", "Cheese, crackers, fruit, and vegetables", "grazing", { value: 40, unit: "serving" }, [
    line("cheese-assorted", 8, "pound"),
    line("crackers", 6, "pound"),
    line("fruit-assorted", 20, "pound"),
    line("vegetables-assorted", 16, "pound"),
  ]),
  template("hummus", "Hummus", "hummus", { value: 20, unit: "serving" }, [
    line("chickpeas-canned", 5, "pound"),
    line("tahini", 1, "pound"),
    line("lemon-juice", 0.25, "quart"),
    line("olive-oil", 0.25, "gallon"),
    line("garlic", 0.15, "pound"),
    line("kosher-salt", 0.08, "pound"),
  ], [], [["chickpeas-canned"], ["tahini"], ["lemon-juice", "lime-juice"], ["garlic"]]),
  template("spinach-artichoke-dip", "Spinach-artichoke dip", "hot_dip", { value: 16, unit: "serving" }, [
    line("cream-cheese", 2, "pound"),
    line("sour-cream", 2, "pound"),
    line("mayonnaise", 0.5, "quart"),
    line("mozzarella-shredded", 1, "pound"),
    line("spinach-frozen", 2, "pound"),
    line("artichoke-hearts", 2, "pound"),
    line("garlic", 0.08, "pound"),
    line("kosher-salt", 0.08, "pound"),
  ]),
  template("barbecue-meatballs", "Barbecue meatballs", "meatballs", { value: 30, unit: "serving" }, [
    line("ground-beef", 8, "pound"),
    line("ground-pork", 4, "pound"),
    line("eggs-whole", 3, "each"),
    line("breadcrumbs-panko", 1.25, "pound"),
    line("onions-yellow", 1, "pound"),
    line("kosher-salt", 0.12, "pound"),
  ], [{ recipeId: "barbecue-sauce", batchesPerBaseYield: 1 }]),
  template("barbecue-sauce", "Homemade barbecue sauce", "sauce", { value: 1, unit: "batch" }, [
    line("ketchup", 0.75, "quart"),
    line("vinegar-apple-cider", 0.25, "quart"),
    line("mustard", 0.125, "quart"),
    line("worcestershire-sauce", 4, "fluid_ounce"),
    line("sugar-brown", 0.5, "pound"),
    line("garlic", 0.05, "pound"),
  ], [], [["ketchup"], ["vinegar-apple-cider", "vinegar-white"], ["mustard"], ["worcestershire-sauce"]]),
  template("caprese-skewers", "Caprese skewers", "appetizer", { value: 150, unit: "piece" }, [
    line("mozzarella-fresh", 5, "pound"),
    line("tomatoes-roma-fresh", 10, "pound"),
    line("basil-fresh", 4, "ounce"),
    line("olive-oil", 0.125, "gallon"),
    line("kosher-salt", 0.05, "pound"),
  ]),
  template("mini-chicken-quesadillas", "Mini chicken quesadillas", "appetizer", { value: 24, unit: "serving" }, [
    line("chicken-tenders", 5, "pound"),
    line("cheddar-shredded", 3, "pound"),
    line("flour-tortillas", 48, "each"),
    line("sour-cream", 1, "pound"),
  ], [{ recipeId: "salsa", batchesPerBaseYield: 1 }]),
  template("salsa", "Salsa", "sauce", { value: 1, unit: "batch" }, [
    line("tomatoes-fresh", 4, "pound"),
    line("onions-yellow", 1, "pound"),
    line("jalapenos", 0.25, "pound"),
    line("cilantro", 2, "ounce"),
    line("lime-juice", 0.125, "quart"),
    line("garlic", 0.1, "pound"),
    line("kosher-salt", 0.04, "pound"),
  ]),
  template("herb-roasted-chicken", "Herb-roasted chicken", "roasted_meat", { value: 12, unit: "serving" }, [
    line("chicken-thigh-bone-in", 8, "pound"),
    line("olive-oil", 0.125, "gallon"),
    line("garlic", 0.15, "pound"),
    line("kosher-salt", 0.14, "pound"),
    line("rosemary-dried", 0.2, "ounce"),
    line("thyme-dried", 0.2, "ounce"),
  ]),
  template("baked-ziti", "Baked ziti", "casserole", { value: 12, unit: "serving" }, [
    line("pasta-ziti", 3, "pound"),
    line("tomatoes-crushed-canned", 4, "pound"),
    line("mozzarella-shredded", 2, "pound"),
    line("parmesan-grated", 0.5, "pound"),
    line("eggs-whole", 2, "each"),
    line("milk-whole", 0.25, "gallon"),
    line("garlic", 0.15, "pound"),
    line("kosher-salt", 0.08, "pound"),
  ]),
  template("mashed-potatoes", "Mashed potatoes", "potato_side", { value: 12, unit: "serving" }, [
    line("potatoes-russet", 5, "pound"),
    line("butter-unsalted", 0.75, "pound"),
    line("milk-whole", 0.1875, "gallon"),
    line("sour-cream", 0.75, "pound"),
    line("kosher-salt", 0.08, "pound"),
  ]),
  template("lemon-green-beans", "Lemon green beans", "vegetable_side", { value: 12, unit: "serving" }, [
    line("green-beans", 4.5, "pound"),
    line("olive-oil", 0.08, "gallon"),
    line("garlic", 0.1, "pound"),
    line("kosher-salt", 0.05, "pound"),
  ]),
  template("mixed-salad", "Mixed salad", "salad", { value: 12, unit: "serving" }, [
    line("lettuce-mixed", 3, "pound"),
    line("vegetables-assorted", 2, "pound"),
  ], [{ recipeId: "vinaigrette", batchesPerBaseYield: 1 }]),
  template("vinaigrette", "Vinaigrette", "dressing", { value: 1, unit: "batch" }, [
    line("olive-oil", 0.05, "gallon"),
    line("vinegar-apple-cider", 0.05, "gallon"),
    line("mustard", 0.02, "quart"),
    line("kosher-salt", 0.01, "pound"),
  ]),
  template("dinner-rolls", "Dinner rolls", "yeast_bread", { value: 24, unit: "piece" }, [
    line("flour-bread", 2, "pound"),
    line("yeast-active-dry", 0.25, "ounce"),
    line("milk-whole", 0.25, "gallon"),
    line("butter-unsalted", 0.25, "pound"),
    line("eggs-whole", 1, "each"),
    line("sugar-granulated", 0.125, "pound"),
    line("kosher-salt", 0.05, "pound"),
  ], [], [["flour-bread"], ["yeast-active-dry"], ["milk-whole"], ["butter-unsalted"]]),
  template("chicken-tenders", "Chicken tenders", "fried_meat", { value: 16, unit: "serving" }, [
    line("chicken-tenders", 4, "pound"),
    line("buttermilk", 0.5, "gallon"),
    line("flour-all-purpose", 1.5, "pound"),
    line("breadcrumbs-panko", 1, "pound"),
    line("neutral-oil", 1, "gallon"),
    line("eggs-whole", 4, "each"),
    line("kosher-salt", 0.05, "pound"),
  ]),
  template("mac-and-cheese", "Mac and cheese", "macaroni_and_cheese", { value: 16, unit: "serving" }, [
    line("macaroni", 3, "pound"),
    line("cheddar-shredded", 2.5, "pound"),
    line("cream-cheese", 0.5, "pound"),
    line("milk-whole", 0.5, "gallon"),
    line("eggs-whole", 2, "each"),
    line("kosher-salt", 0.05, "pound"),
  ]),
  template("fruit-cups", "Fruit cups", "fruit_service", { value: 16, unit: "serving" }, [
    line("fruit-assorted", 8, "pound"),
  ]),
  template("brownie-bites", "Brownie bites", "brownies", { value: 120, unit: "piece" }, [
    line("butter-unsalted", 2, "pound"),
    line("eggs-whole", 12, "each"),
    line("flour-all-purpose", 3, "pound"),
    line("sugar-granulated", 5, "pound"),
    line("cocoa-powder", 1.5, "pound"),
    line("chocolate-chips", 1.5, "pound"),
    line("vanilla-extract", 4, "fluid_ounce"),
    line("kosher-salt", 0.05, "pound"),
  ], [], [["cocoa-powder", "chocolate-chips"]]),
  template("cookies", "Chocolate chip cookies", "cookies", { value: 180, unit: "piece" }, [
    line("butter-unsalted", 3, "pound"),
    line("eggs-whole", 12, "each"),
    line("flour-all-purpose", 5, "pound"),
    line("sugar-granulated", 4, "pound"),
    line("sugar-brown", 3, "pound"),
    line("chocolate-chips", 4, "pound"),
    line("vanilla-extract", 4, "fluid_ounce"),
    line("baking-soda", 3, "ounce"),
    line("kosher-salt", 0.05, "pound"),
  ], [], [["chocolate-chips"], ["baking-soda"]]),
  template("mini-cupcakes", "Mini cupcakes", "cupcakes", { value: 120, unit: "piece" }, [
    line("butter-unsalted", 1.5, "pound"),
    line("eggs-whole", 12, "each"),
    line("milk-whole", 0.5, "gallon"),
    line("flour-all-purpose", 4, "pound"),
    line("sugar-granulated", 5, "pound"),
    line("baking-powder", 4, "ounce"),
    line("vanilla-extract", 4, "fluid_ounce"),
    line("kosher-salt", 0.04, "pound"),
  ], [{ recipeId: "buttercream", batchesPerBaseYield: 1 }], [["baking-powder"]]),
  template("buttercream", "Buttercream", "buttercream", { value: 1, unit: "batch" }, [
    line("butter-unsalted", 2, "pound"),
    line("sugar-powdered", 6, "pound"),
    line("cream-heavy", 0.5, "quart"),
    line("vanilla-extract", 2, "fluid_ounce"),
  ]),
  template("popcorn", "Popcorn", "popcorn", { value: 100, unit: "serving" }, [
    line("popcorn-kernels", 4, "pound"),
    line("butter-salted", 1, "pound"),
    line("neutral-oil", 0.25, "gallon"),
    line("kosher-salt", 0.04, "pound"),
  ]),
];

export function getCuratedRecipeTemplate(templateId: string): RecipeTemplate | null {
  return CURATED_RECIPE_TEMPLATES.find((candidate) => candidate.templateId === templateId) ?? null;
}

function applyCuratedRecipeTemplates(input: RecipeManifestInput): RecipeManifestInput {
  const recipesById = new Map(input.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const outputRecipes: RecipeDefinition[] = [];
  const materializedComponentIds = new Set<string>();
  const resolveRecipe = (recipe: RecipeDefinition): RecipeDefinition => {
    const selectedTemplate = recipe.templateId ? getCuratedRecipeTemplate(recipe.templateId) : null;
    return selectedTemplate
      ? RecipeDefinitionSchema.parse({
          ...recipe,
          name: recipe.name || selectedTemplate.canonicalName,
          category: selectedTemplate.category,
          provenance: selectedTemplate.provenance,
          confidence: selectedTemplate.confidence,
          baseYield: selectedTemplate.baseYield,
          ingredients: selectedTemplate.ingredients,
          components: selectedTemplate.components,
          notes: recipe.notes ?? selectedTemplate.sourceLabel,
        })
      : recipe;
  };
  const ensureComponents = (recipe: RecipeDefinition): void => {
    for (const component of recipe.components) {
      if (
        outputRecipes.some((entry) => entry.recipeId === component.recipeId) ||
        materializedComponentIds.has(component.recipeId)
      ) {
        continue;
      }
      if (recipesById.has(component.recipeId)) {
        continue;
      }
      const componentTemplate = getCuratedRecipeTemplate(component.recipeId);
      if (componentTemplate) {
        materializedComponentIds.add(component.recipeId);
        const resolvedComponent = resolveRecipe(
          templateReferenceRecipe(component.recipeId, componentTemplate.canonicalName, componentTemplate.templateId),
        );
        outputRecipes.push(resolvedComponent);
        ensureComponents(resolvedComponent);
      }
    }
  };
  for (const recipe of input.recipes) {
    const resolved = resolveRecipe(recipe);
    outputRecipes.push(resolved);
    ensureComponents(resolved);
  }
  return RecipeManifestInputSchema.parse({ ...input, recipes: outputRecipes });
}

function templateReferenceRecipe(recipeId: string, name: string, templateId = recipeId): RecipeDefinition {
  return RecipeDefinitionSchema.parse({
    recipeId,
    name,
    templateId,
    category: "custom",
    provenance: { type: "generated", label: "SmartCart template reference" },
    confidence: "medium",
    baseYield: { value: 1, unit: "serving" },
    ingredients: [],
    components: [],
    notes: "Uses a SmartCart curated baseline template.",
  });
}

function templateRecipe(recipeId: string, name: string, templateId = recipeId): RecipeDefinition {
  return templateReferenceRecipe(recipeId, name, templateId);
}

export const calibratedWeddingRecipeManifestInput: RecipeManifestInput = RecipeManifestInputSchema.parse({
  ...validWeddingRecipeManifestInput,
  planningMetadata: {
    planId: "calibrated-wedding-menu",
    title: "Calibrated Wedding Buffet",
    eventType: "wedding",
  },
  recipes: [
    templateRecipe("grazing-table", "Cheese, crackers, fruit, and vegetables"),
    templateRecipe("hummus", "Hummus"),
    templateRecipe("spinach-artichoke-dip", "Spinach-artichoke dip"),
    templateRecipe("barbecue-meatballs", "Barbecue meatballs"),
    templateRecipe("barbecue-sauce", "Barbecue sauce"),
    templateRecipe("caprese-skewers", "Caprese skewers"),
    templateRecipe("mini-chicken-quesadillas", "Mini chicken quesadillas"),
    templateRecipe("salsa", "Salsa"),
    templateRecipe("herb-roasted-chicken", "Herb-roasted chicken"),
    templateRecipe("baked-ziti", "Baked ziti"),
    templateRecipe("mashed-potatoes", "Mashed potatoes"),
    templateRecipe("lemon-green-beans", "Lemon green beans"),
    templateRecipe("mixed-salad", "Mixed salad"),
    templateRecipe("vinaigrette", "Vinaigrette"),
    templateRecipe("dinner-rolls", "Dinner rolls"),
    templateRecipe("chicken-tenders", "Chicken tenders"),
    templateRecipe("mac-and-cheese", "Mac and cheese"),
    templateRecipe("fruit-cups", "Fruit cups"),
    templateRecipe("brownie-bites", "Brownie bites"),
    templateRecipe("cookies", "Cookies"),
    templateRecipe("mini-cupcakes", "Mini cupcakes"),
    templateRecipe("buttercream", "Buttercream"),
    templateRecipe("popcorn", "Popcorn"),
  ],
});

export const calibratedWeddingExpectedSharedTotals = {
  "butter-unsalted": { value: 13.770833, unit: "pound" },
  "butter-salted": { value: 1, unit: "pound" },
  "eggs-whole": { value: 57.133333, unit: "each" },
  "milk-whole": { value: 4.161458, unit: "gallon" },
  buttermilk: { value: 0.5, unit: "gallon" },
  "sour-cream": { value: 6.770833, unit: "pound" },
  "cream-cheese": { value: 2.5, unit: "pound" },
  "flour-all-purpose": { value: 13.5, unit: "pound" },
  "flour-bread": { value: 11.666667, unit: "pound" },
  "sugar-granulated": { value: 14.729167, unit: "pound" },
  "sugar-brown": { value: 3.55, unit: "pound" },
  "sugar-powdered": { value: 6, unit: "pound" },
  "neutral-oil": { value: 1.25, unit: "gallon" },
  "olive-oil": { value: 1.694167, unit: "gallon" },
  garlic: { value: 2.164167, unit: "pound" },
  "kosher-salt": { value: 2.667834, unit: "pound" },
} as const;
