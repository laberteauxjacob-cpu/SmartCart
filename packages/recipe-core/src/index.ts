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

export type MassUnit = z.infer<typeof MassUnitSchema>;
export type VolumeUnit = z.infer<typeof VolumeUnitSchema>;
export type CountUnit = z.infer<typeof CountUnitSchema>;
export type IngredientUnit = z.infer<typeof IngredientUnitSchema>;
export type QuantityDimension = z.infer<typeof QuantityDimensionSchema>;
export type AuditStatus = z.infer<typeof AuditStatusSchema>;
export type RecipeConfidence = z.infer<typeof RecipeConfidenceSchema>;
export type RoundingPolicy = z.infer<typeof RoundingPolicySchema>;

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
    category: z.string().min(1).max(80),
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

export const RecipeManifestOutputSchema = z
  .object({
    manifestId: z.string().min(1).max(120),
    sourceHash: z.string().length(64),
    normalizedInputHash: z.string().length(64),
    auditStatus: AuditStatusSchema,
    guestEquivalents: z.number(),
    dishTargets: z.array(DishTargetSchema),
    recipeScaleFactors: z.record(z.string(), z.number()),
    ingredientRequirements: z.array(ConsolidatedIngredientRequirementSchema),
    auditIssues: z.array(RecipeAuditIssueSchema),
    internalSearchBatchPlan: z.array(ManifestSearchBatchSchema),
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
  return registry.find((entry) => entry.ingredientId === ingredientId) ?? null;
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
  },
  {
    ingredientId: "butter-salted",
    gramsPerMilliliter: 0.959,
    reference: "US butter density approximation for explicit butter conversions only.",
  },
  {
    ingredientId: "milk-whole",
    gramsPerMilliliter: 1.03,
    reference: "Whole milk density approximation.",
  },
  {
    ingredientId: "neutral-oil",
    gramsPerMilliliter: 0.92,
    reference: "Neutral cooking oil density approximation.",
  },
  {
    ingredientId: "olive-oil",
    gramsPerMilliliter: 0.91,
    reference: "Olive oil density approximation.",
  },
];

function catalogFor(input: RecipeManifestInput): Map<string, IngredientDefinition> {
  const catalog = new Map<string, IngredientDefinition>();
  for (const definition of BUILT_IN_INGREDIENTS) {
    catalog.set(definition.ingredientId, definition);
  }
  for (const definition of input.customIngredients) {
    catalog.set(definition.ingredientId, definition);
  }
  return catalog;
}

function findIngredientDefinition(
  ingredientId: string,
  catalog: Map<string, IngredientDefinition>,
  fallbackDimension: QuantityDimension,
): { definition: IngredientDefinition; unknown: boolean } {
  const known = catalog.get(ingredientId);
  if (known) {
    return { definition: known, unknown: false };
  }
  const displayName = ingredientId.startsWith("custom:")
    ? ingredientId.slice("custom:".length).replace(/-/g, " ")
    : ingredientId.replace(/-/g, " ");
  return {
    unknown: !ingredientId.startsWith("custom:"),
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

export function calculateDishDemand(input: RecipeManifestInput): {
  guestEquivalents: number;
  dishTargets: DishTarget[];
  issues: RecipeAuditIssue[];
} {
  const parsed = RecipeManifestInputSchema.parse(input);
  const issues: RecipeAuditIssue[] = [];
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
    const scaleFactor =
      recipe.baseYield.value > 0
        ? decimal(target.targetOutput.value).div(recipe.baseYield.value)
        : new Decimal(0);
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
  const scaleFactor =
    parsed.baseYield.value > 0
      ? decimal(targetOutput.value).div(parsed.baseYield.value)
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
  const parsed = RecipeManifestInputSchema.parse(input);
  const demand = dishTargets ?? calculateDishDemand(parsed).dishTargets;
  const recipeMap = new Map(parsed.recipes.map((recipe) => [recipe.recipeId, recipe]));
  const catalog = catalogFor(parsed);
  const densityRegistry = [...DEFAULT_DENSITY_REGISTRY, ...parsed.densityRegistry];
  const contributions: Array<{
    ingredientId: string;
    definition: IngredientDefinition;
    required: boolean;
    contribution: RequirementContribution;
  }> = [];
  const issues: RecipeAuditIssue[] = [];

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
    const { definition, unknown } = findIngredientDefinition(line.ingredientId, catalog, fallbackDimension);
    if (unknown) {
      issues.push(
        issue(
          "UNKNOWN_INGREDIENT",
          "warning",
          "Unknown ingredient identity was kept separate for review.",
          { ingredientId: line.ingredientId },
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
  const parsed = RecipeManifestInputSchema.parse(input);
  const expansion = expanded ?? expandSubrecipes(parsed);
  const issues = [...expansion.issues];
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
        densityRegistry: [...DEFAULT_DENSITY_REGISTRY, ...parsed.densityRegistry],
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
  const parsed = RecipeManifestInputSchema.parse(input);
  const issues: RecipeAuditIssue[] = [];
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
  const parsed = RecipeManifestInputSchema.parse(input);
  const normalizedInputHash = hashRecipeManifestInput(parsed);
  const demand = calculateDishDemand(parsed);
  const expansion = expandSubrecipes(parsed, demand.dishTargets);
  const consolidated = consolidateIngredientRequirements(parsed, expansion);
  const pantry = subtractPantryInventory(consolidated.requirements, parsed.pantryInventory, {
    densityRegistry: [...DEFAULT_DENSITY_REGISTRY, ...parsed.densityRegistry],
  });
  const audit = auditRecipePlan(parsed);
  const issues = dedupeIssues([
    ...demand.issues,
    ...consolidated.issues,
    ...pantry.issues,
    ...audit.issues,
  ]);
  const status = statusFromIssues(issues);
  const requirements = pantry.requirements.map((requirement) => ({
    ...requirement,
    auditStatus: statusForRequirement(requirement, issues),
  }));
  const requiredRequirementIds = requirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map((requirement) => requirement.requirementId);
  const recipeScaleFactors = Object.fromEntries(
    demand.dishTargets.map((target) => [target.recipeId, target.scaleFactor]),
  );
  return RecipeManifestOutputSchema.parse({
    manifestId: `manifest-${normalizedInputHash.slice(0, 16)}`,
    sourceHash: normalizedInputHash,
    normalizedInputHash,
    auditStatus: status,
    guestEquivalents: demand.guestEquivalents,
    dishTargets: demand.dishTargets,
    recipeScaleFactors,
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
    if (category === "hummus" || category === "dips") {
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
  return stableHash64(stableStringify(RecipeManifestInputSchema.parse(input)));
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
  const converted = convertQuantity(contents, required.unit, { ingredientId: requirement.ingredientId });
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
