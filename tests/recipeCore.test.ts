import { describe, expect, it } from "vitest";
import {
  badWeddingRecipeManifestInput,
  auditCuratedTemplates,
  calibratedWeddingExpectedSharedTotals,
  calibratedWeddingRecipeManifestInput,
  calculateDishDemand,
  calculatePackageCoverage,
  calculateRecipeManifest,
  canonicalIngredientId,
  convertQuantity,
  CURATED_RECIPE_TEMPLATES,
  hashRecipeManifestInput,
  normalizeRecipeCategory,
  parsePackageDescriptor,
  partitionManifestRequirements,
  RecipeManifestInputSchema,
  structuralWeddingRecipeManifestInput,
  validWeddingExpectedSharedTotals,
  validWeddingRecipeManifestInput,
  type ConsolidatedIngredientRequirement,
  type IngredientUnit,
  type PackageDescriptor,
  type Quantity,
  type RecipeManifestInput,
} from "@smartcart/recipe-core";

function cloneInput(input: RecipeManifestInput): RecipeManifestInput {
  return RecipeManifestInputSchema.parse(JSON.parse(JSON.stringify(input)));
}

function amountFor(
  requirement: ConsolidatedIngredientRequirement,
  unit: IngredientUnit,
): number {
  const converted = convertQuantity(requirement.remainingQuantity, unit, {
    ingredientId: requirement.ingredientId,
  });
  expect(converted.ok).toBe(true);
  return converted.ok ? converted.quantity.value : Number.NaN;
}

function templateIngredients(templateId: string): string[] {
  const template = CURATED_RECIPE_TEMPLATES.find((entry) => entry.templateId === templateId);
  expect(template, templateId).toBeTruthy();
  return template?.ingredients.map((line) => line.ingredientId) ?? [];
}

function templateOnlyInput(templateId: string): RecipeManifestInput {
  return RecipeManifestInputSchema.parse({
    planningMetadata: { planId: `template-${templateId}` },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 30, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: [
      {
        dishId: "dish-template",
        name: "Template dish",
        recipeId: "recipe-template",
        demand: { mode: "fixed", target: { value: 30, unit: "serving" }, roundingPolicy: "none" },
        required: true,
      },
    ],
    recipes: [
      {
        recipeId: "recipe-template",
        name: "Template recipe",
        templateId,
        category: "custom",
        provenance: { type: "generated", label: "model reference" },
        confidence: "medium",
        baseYield: { value: 1, unit: "serving" },
        ingredients: [],
        components: [],
      },
    ],
    pantryInventory: [],
    customIngredients: [],
    densityRegistry: [],
  });
}

function requirementFor(
  requirementId: string,
  quantity: Quantity,
): Pick<ConsolidatedIngredientRequirement, "requirementId" | "ingredientId" | "remainingQuantity" | "displayName"> {
  return {
    requirementId: `req-${requirementId}`,
    ingredientId: requirementId,
    displayName: requirementId,
    remainingQuantity: quantity,
  };
}

describe("recipe quantity core", () => {
  it("calculates deterministic audience demand, service groups, scaling, subrecipes, and golden totals", () => {
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    const dishDemand = calculateDishDemand(validWeddingRecipeManifestInput);

    expect(dishDemand.guestEquivalents).toBe(92);
    expect(manifest.auditStatus).toBe("passed");
    expect(manifest.zeroWriteActions).toBe(true);
    expect(manifest.checkoutInvoked).toBe(false);
    expect(manifest.internalSearchBatchPlan.map((batch) => batch.requirementIds.length)).toEqual([
      25,
      22,
    ]);

    expect(manifest.dishTargets.find((target) => target.dishId === "herb-roasted-chicken"))
      .toMatchObject({ targetOutput: { value: 66, unit: "serving" } });
    expect(manifest.dishTargets.find((target) => target.dishId === "baked-ziti"))
      .toMatchObject({ targetOutput: { value: 36, unit: "serving" } });
    expect(manifest.dishTargets.find((target) => target.dishId === "caprese-skewers"))
      .toMatchObject({ targetOutput: { value: 150, unit: "piece" } });
    expect(manifest.recipeScaleFactors["herb-roasted-chicken"]).toBe(1);

    const byIngredient = new Map(
      manifest.ingredientRequirements.map((requirement) => [requirement.ingredientId, requirement]),
    );
    for (const [ingredientId, expected] of Object.entries(validWeddingExpectedSharedTotals)) {
      const requirement = byIngredient.get(ingredientId);
      expect(requirement, ingredientId).toBeTruthy();
      expect(amountFor(requirement!, expected.unit)).toBeCloseTo(expected.value, 5);
    }

    expect(byIngredient.get("butter-salted")?.requirementId).not.toBe(
      byIngredient.get("butter-unsalted")?.requirementId,
    );
    expect(byIngredient.get("mozzarella-fresh")?.requirementId).not.toBe(
      byIngredient.get("mozzarella-shredded")?.requirementId,
    );
    expect(byIngredient.get("milk-whole")?.requirementId).not.toBe(
      byIngredient.get("buttermilk")?.requirementId,
    );
    expect(byIngredient.get("olive-oil")?.requirementId).not.toBe(
      byIngredient.get("neutral-oil")?.requirementId,
    );
    expect(byIngredient.get("sugar-granulated")?.requirementId).not.toBe(
      byIngredient.get("sugar-brown")?.requirementId,
    );
    expect(byIngredient.get("sugar-powdered")?.requirementId).not.toBe(
      byIngredient.get("sugar-brown")?.requirementId,
    );

    const vinaigrette = byIngredient.get("vinegar");
    expect(vinaigrette?.traceabilityPaths).toEqual([
      "Mixed salad -> Mixed salad -> Vinaigrette -> Vinegar",
    ]);
    expect(new Set(manifest.ingredientRequirements.map((requirement) => requirement.requirementId)).size)
      .toBe(manifest.ingredientRequirements.length);
  });

  it("scales predictably when guest counts change and keeps child-only dishes scoped to children", () => {
    const base = calculateRecipeManifest(validWeddingRecipeManifestInput);
    const larger = cloneInput(validWeddingRecipeManifestInput);
    larger.audienceSegments = larger.audienceSegments.map((segment) =>
      segment.segmentId === "adults" ? { ...segment, count: 120 } : segment,
    );
    const largerManifest = calculateRecipeManifest(larger);

    expect(largerManifest.guestEquivalents).toBe(132);
    expect(largerManifest.dishTargets.find((target) => target.dishId === "herb-roasted-chicken"))
      .toMatchObject({ targetOutput: { value: 95, unit: "serving" } });
    expect(largerManifest.dishTargets.find((target) => target.dishId === "chicken-tenders"))
      .toEqual(base.dishTargets.find((target) => target.dishId === "chicken-tenders"));
  });

  it("blocks invalid service groups, subrecipe cycles, missing recipes, bad quantities, unknown density, and absurd ratios", () => {
    const bad = calculateRecipeManifest(badWeddingRecipeManifestInput);
    const codes = bad.auditIssues.map((issue) => issue.code);

    expect(bad.auditStatus).toBe("blocked");
    expect(codes).toContain("INVALID_SERVICE_GROUP_SHARE");
    expect(codes).toContain("INCOMPATIBLE_INGREDIENT_MERGE");
    expect(codes).toContain("DENSITY_REQUIRED");
    expect(codes.filter((code) => code === "IMPLAUSIBLE_RECIPE_RATIO").length).toBeGreaterThanOrEqual(7);
    expect(bad.auditIssues.some((issue) => /egg-to-meat/i.test(issue.message))).toBe(true);
    expect(bad.auditIssues.some((issue) => /brownies.*egg/i.test(issue.message))).toBe(true);
    expect(bad.auditIssues.some((issue) => /cookies.*egg/i.test(issue.message))).toBe(true);
    expect(bad.auditIssues.some((issue) => /hummus.*salt/i.test(issue.message))).toBe(true);
    expect(bad.auditIssues.some((issue) => /chicken.*dried-herb/i.test(issue.message))).toBe(true);
    expect(bad.auditIssues.some((issue) => /buttercream.*liquid/i.test(issue.message))).toBe(true);

    const cycle = cloneInput(validWeddingRecipeManifestInput);
    cycle.dishes = [
      {
        dishId: "cycle-a-dish",
        name: "Cycle A",
        recipeId: "cycle-a",
        demand: {
          mode: "fixed",
          target: { value: 1, unit: "batch" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ];
    cycle.recipes = [
      {
        recipeId: "cycle-a",
        name: "Cycle A",
        category: "sauce",
        provenance: { type: "curated", label: "test" },
        confidence: "high",
        baseYield: { value: 1, unit: "batch" },
        ingredients: [],
        components: [{ recipeId: "cycle-b", batchesPerBaseYield: 1 }],
      },
      {
        recipeId: "cycle-b",
        name: "Cycle B",
        category: "sauce",
        provenance: { type: "curated", label: "test" },
        confidence: "high",
        baseYield: { value: 1, unit: "batch" },
        ingredients: [],
        components: [{ recipeId: "cycle-a", batchesPerBaseYield: 1 }],
      },
    ];
    expect(calculateRecipeManifest(cycle).auditIssues.map((issue) => issue.code)).toContain(
      "SUBRECIPE_CYCLE",
    );

    const missing = cloneInput(validWeddingRecipeManifestInput);
    missing.dishes = [{ ...missing.dishes[0]!, recipeId: "missing-recipe" }];
    expect(calculateRecipeManifest(missing).auditIssues.map((issue) => issue.code)).toContain(
      "MISSING_RECIPE",
    );

    const invalid = cloneInput(validWeddingRecipeManifestInput);
    invalid.recipes[0] = {
      ...invalid.recipes[0]!,
      baseYield: { value: 0, unit: "serving" },
      ingredients: [{ ...invalid.recipes[0]!.ingredients[0]!, quantity: { value: -1, unit: "pound" } }],
    };
    const invalidCodes = calculateRecipeManifest(invalid).auditIssues.map((issue) => issue.code);
    expect(invalidCodes).toContain("INVALID_RECIPE_YIELD");
    expect(invalidCodes).toContain("INVALID_INGREDIENT_QUANTITY");
  });

  it("converts units only within dimensions unless ingredient density is explicit", () => {
    expect(convertQuantity({ value: 2, unit: "pound" }, "ounce")).toMatchObject({
      ok: true,
      quantity: { value: 32, unit: "ounce" },
    });
    expect(convertQuantity({ value: 1, unit: "gallon" }, "quart")).toMatchObject({
      ok: true,
      quantity: { value: 4, unit: "quart" },
    });
    expect(convertQuantity({ value: 3, unit: "dozen" }, "each")).toMatchObject({
      ok: true,
      quantity: { value: 36, unit: "each" },
    });
    expect(convertQuantity({ value: 1, unit: "cup" }, "pound", { ingredientId: "butter-unsalted" }).ok)
      .toBe(true);
    const flour = convertQuantity({ value: 1, unit: "cup" }, "pound", {
      ingredientId: "flour-all-purpose",
    });
    expect(flour.ok).toBe(false);
    expect(flour.ok ? null : flour.issue.code).toBe("DENSITY_REQUIRED");
  });

  it("applies pantry inventory conservatively and keeps stable manifest hashes", () => {
    const withPantry = cloneInput(validWeddingRecipeManifestInput);
    withPantry.pantryInventory = [
      {
        ingredientId: "flour-bread",
        status: "known_quantity",
        quantity: { value: 40, unit: "pound" },
      },
      { ingredientId: "kosher-salt", status: "available_unspecified" },
    ];
    const manifest = calculateRecipeManifest(withPantry);
    const breadFlour = manifest.ingredientRequirements.find(
      (requirement) => requirement.ingredientId === "flour-bread",
    );
    const salt = manifest.ingredientRequirements.find(
      (requirement) => requirement.ingredientId === "kosher-salt",
    );

    expect(breadFlour?.remainingQuantity.value).toBe(0);
    expect(salt?.remainingQuantity.value).toBe(0);
    expect(manifest.auditStatus).toBe("review_required");
    expect(manifest.auditIssues.some((issue) => issue.severity === "warning")).toBe(true);
    expect(hashRecipeManifestInput(validWeddingRecipeManifestInput)).toBe(
      hashRecipeManifestInput(validWeddingRecipeManifestInput),
    );
    expect(partitionManifestRequirements(Array.from({ length: 70 }, (_, index) => `req-${index}`)).map(
      (batch) => batch.requirementIds.length,
    )).toEqual([25, 25, 20]);
  });

  it("canonicalizes category aliases and ingredient aliases before consolidation", () => {
    expect(normalizeRecipeCategory("brownie_bites")).toBe("brownies");
    expect(normalizeRecipeCategory("roasted chicken")).toBe("roasted_meat");
    expect(normalizeRecipeCategory("frosting")).toBe("buttercream");
    expect(normalizeRecipeCategory("chef special")).toBe("custom");
    expect(canonicalIngredientId("eggs")).toBe("eggs-whole");
    expect(canonicalIngredientId("whole eggs")).toBe("eggs-whole");
    expect(canonicalIngredientId("AP flour")).toBe("flour-all-purpose");

    const aliasInput = cloneInput(validWeddingRecipeManifestInput);
    aliasInput.serviceGroups = [];
    aliasInput.dishes = [
      {
        dishId: "alias-brownies",
        name: "Alias brownies",
        recipeId: "alias-brownies",
        demand: {
          mode: "fixed",
          target: { value: 12, unit: "piece" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ];
    aliasInput.recipes = [
      {
        recipeId: "alias-brownies",
        name: "Alias brownies",
        category: "brownie" as any,
        provenance: { type: "generated", label: "test" },
        confidence: "medium",
        baseYield: { value: 12, unit: "piece" },
        ingredients: [
          { ingredientId: "eggs", quantity: { value: 2, unit: "each" }, required: true },
          { ingredientId: "unsalted butter", quantity: { value: 1, unit: "pound" }, required: true },
          { ingredientId: "white sugar", quantity: { value: 1, unit: "pound" }, required: true },
          { ingredientId: "AP flour", quantity: { value: 1, unit: "pound" }, required: true },
        ],
        components: [],
      },
    ];

    const manifest = calculateRecipeManifest(aliasInput);
    expect(manifest.auditStatus).toBe("passed");
    expect(manifest.ingredientRequirements.map((requirement) => requirement.ingredientId).sort())
      .toEqual(["butter-unsalted", "eggs-whole", "flour-all-purpose", "sugar-granulated"]);
  });

  it("blocks built-in custom overrides, custom prefix violations, and unknown generated large ingredients", () => {
    const collision = cloneInput(validWeddingRecipeManifestInput);
    collision.customIngredients = [
      {
        ingredientId: "butter-unsalted",
        displayName: "Fake unsalted butter",
        aliases: [],
        dimension: "mass",
        form: null,
        preparation: null,
        substitutionGroup: null,
        densityReference: null,
        preferredSearchQuery: "fake butter",
        shoppingUnit: "pound",
        packagePreference: "",
        ambiguousMergeOf: [],
      },
      {
        ingredientId: "guest-special",
        displayName: "Guest special",
        aliases: [],
        dimension: "mass",
        form: null,
        preparation: null,
        substitutionGroup: null,
        densityReference: null,
        preferredSearchQuery: "guest special",
        shoppingUnit: "pound",
        packagePreference: "",
        ambiguousMergeOf: [],
      },
    ];
    const collisionCodes = calculateRecipeManifest(collision).auditIssues.map((issue) => issue.code);
    expect(collisionCodes).toContain("BUILTIN_INGREDIENT_OVERRIDE");
    expect(collisionCodes).toContain("CUSTOM_INGREDIENT_PREFIX_REQUIRED");

    const unknown = cloneInput(validWeddingRecipeManifestInput);
    unknown.dishes = [
      {
        dishId: "large-generated",
        name: "Large generated",
        recipeId: "large-generated",
        demand: {
          mode: "fixed",
          target: { value: 80, unit: "serving" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ];
    unknown.recipes = [
      {
        recipeId: "large-generated",
        name: "Large generated",
        category: "custom",
        provenance: { type: "generated", label: "test" },
        confidence: "medium",
        baseYield: { value: 80, unit: "serving" },
        ingredients: [
          { ingredientId: "mystery-eggs", quantity: { value: 10, unit: "each" }, required: true },
        ],
        components: [],
      },
    ];
    const unknownManifest = calculateRecipeManifest(unknown);
    expect(unknownManifest.auditStatus).toBe("blocked");
    expect(unknownManifest.auditIssues.map((issue) => issue.code)).toContain(
      "UNKNOWN_GENERATED_INGREDIENT",
    );
  });

  it("blocks duplicate structural IDs, unknown references, and incompatible yield units", () => {
    const invalid = cloneInput(validWeddingRecipeManifestInput);
    invalid.audienceSegments = [
      { segmentId: "adults", label: "Adults A", count: 10, servingMultiplier: 1 },
      { segmentId: "adults", label: "Adults B", count: 10, servingMultiplier: 1 },
    ];
    invalid.serviceGroups = [
      {
        groupId: "mains",
        label: "Mains A",
        audienceSegmentIds: ["missing-segment"],
        servingsPerGuestEquivalent: 1,
        bufferPercent: 0,
      },
      {
        groupId: "mains",
        label: "Mains B",
        audienceSegmentIds: ["adults"],
        servingsPerGuestEquivalent: 1,
        bufferPercent: 0,
      },
    ];
    invalid.dishes = [
      {
        dishId: "dish-a",
        name: "Dish A",
        recipeId: "recipe-a",
        demand: {
          mode: "shared_service_group",
          groupId: "missing-group",
          shareWithinGroup: 1,
          roundingPolicy: "ceil",
        },
        required: true,
      },
      {
        dishId: "dish-a",
        name: "Dish A duplicate",
        recipeId: "recipe-a",
        demand: {
          mode: "fixed",
          target: { value: 12, unit: "piece" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ];
    invalid.recipes = [
      {
        recipeId: "recipe-a",
        name: "Recipe A",
        category: "appetizer",
        provenance: { type: "generated", label: "test" },
        confidence: "medium",
        baseYield: { value: 12, unit: "serving" },
        ingredients: [{ ingredientId: "eggs-whole", quantity: { value: 2, unit: "each" }, required: true }],
        components: [{ recipeId: "missing-component", batchesPerBaseYield: 1 }],
      },
      {
        recipeId: "recipe-a",
        name: "Recipe A duplicate",
        category: "appetizer",
        provenance: { type: "generated", label: "test" },
        confidence: "medium",
        baseYield: { value: 12, unit: "serving" },
        ingredients: [{ ingredientId: "eggs-whole", quantity: { value: 2, unit: "each" }, required: true }],
        components: [],
      },
    ];
    const codes = calculateRecipeManifest(invalid).auditIssues.map((issue) => issue.code);
    expect(codes).toContain("DUPLICATE_AUDIENCE_SEGMENT_ID");
    expect(codes).toContain("DUPLICATE_SERVICE_GROUP_ID");
    expect(codes).toContain("DUPLICATE_DISH_ID");
    expect(codes).toContain("DUPLICATE_RECIPE_ID");
    expect(codes).toContain("UNKNOWN_AUDIENCE_SEGMENT_REFERENCE");
    expect(codes).toContain("UNKNOWN_SERVICE_GROUP_REFERENCE");
    expect(codes).toContain("UNKNOWN_COMPONENT_RECIPE");
    expect(codes).toContain("YIELD_UNIT_MISMATCH");
  });

  it("keeps separate dish usage scale factors when two dishes share one recipe", () => {
    const shared = cloneInput(validWeddingRecipeManifestInput);
    shared.dishes = [
      {
        dishId: "small-cookies",
        name: "Small cookies",
        recipeId: "cookies",
        demand: { mode: "fixed", target: { value: 90, unit: "piece" }, roundingPolicy: "none" },
        required: true,
      },
      {
        dishId: "large-cookies",
        name: "Large cookies",
        recipeId: "cookies",
        demand: { mode: "fixed", target: { value: 180, unit: "piece" }, roundingPolicy: "none" },
        required: true,
      },
    ];
    shared.recipes = [
      {
        recipeId: "cookies",
        name: "Cookies",
        category: "cookies",
        provenance: { type: "curated", label: "test" },
        confidence: "high",
        baseYield: { value: 180, unit: "piece" },
        ingredients: [{ ingredientId: "eggs-whole", quantity: { value: 12, unit: "each" }, required: true }],
        components: [],
      },
    ];
    const manifest = calculateRecipeManifest(shared);
    expect(manifest.recipeUsages).toEqual([
      expect.objectContaining({ dishId: "small-cookies", recipeId: "cookies", scaleFactor: 0.5 }),
      expect.objectContaining({ dishId: "large-cookies", recipeId: "cookies", scaleFactor: 1 }),
    ]);
    expect(manifest.dishScaleFactors).toMatchObject({
      "small-cookies": 0.5,
      "large-cookies": 1,
    });
    expect(manifest.recipeScaleFactors.cookies).toBe(0.5);
  });

  it("enforces density provenance consistently", () => {
    const densityInput = cloneInput(validWeddingRecipeManifestInput);
    densityInput.serviceGroups = [];
    densityInput.customIngredients = [
      {
        ingredientId: "custom:jam",
        displayName: "Jam",
        aliases: [],
        dimension: "mass",
        form: null,
        preparation: null,
        substitutionGroup: null,
        densityReference: "user supplied",
        preferredSearchQuery: "jam",
        shoppingUnit: "pound",
        packagePreference: "",
        ambiguousMergeOf: [],
      },
    ];
    densityInput.dishes = [
      {
        dishId: "jam",
        name: "Jam",
        recipeId: "jam",
        demand: { mode: "fixed", target: { value: 1, unit: "batch" }, roundingPolicy: "none" },
        required: true,
      },
    ];
    densityInput.recipes = [
      {
        recipeId: "jam",
        name: "Jam",
        category: "custom",
        provenance: { type: "user_provided", label: "test" },
        confidence: "medium",
        baseYield: { value: 1, unit: "batch" },
        ingredients: [{ ingredientId: "custom:jam", quantity: { value: 2, unit: "cup" }, required: true }],
        components: [],
      },
    ];

    const generated = cloneInput(densityInput);
    generated.densityRegistry = [
      {
        ingredientId: "custom:jam",
        gramsPerMilliliter: 1.35,
        reference: "model guess",
        source: "generated",
      },
    ];
    expect(calculateRecipeManifest(generated).auditIssues.map((issue) => issue.code)).toContain(
      "DENSITY_REQUIRED",
    );

    const userProvided = cloneInput(densityInput);
    userProvided.densityRegistry = [
      {
        ingredientId: "custom:jam",
        gramsPerMilliliter: 1.35,
        reference: "owner-provided jar label conversion",
        source: "user_provided",
      },
    ];
    const userManifest = calculateRecipeManifest(userProvided);
    expect(userManifest.auditStatus).toBe("review_required");
    expect(userManifest.auditIssues.some((issue) => /User-provided density/i.test(issue.message))).toBe(true);
    expect(userManifest.ingredientRequirements[0]?.remainingQuantity.unit).toBe("gram");

    const override = cloneInput(validWeddingRecipeManifestInput);
    override.densityRegistry = [
      {
        ingredientId: "butter-unsalted",
        gramsPerMilliliter: 5,
        reference: "should not override",
        source: "user_provided",
      },
    ];
    const overrideManifest = calculateRecipeManifest(override);
    expect(overrideManifest.auditIssues.map((issue) => issue.code)).toContain("DUPLICATE_DENSITY_ENTRY");
    expect(overrideManifest.densityRegistry.find((entry) => entry.ingredientId === "butter-unsalted"))
      .toMatchObject({ gramsPerMilliliter: 0.959, source: "built_in" });
  });

  it("keeps curated templates complete, source-labeled, and able to materialize components", () => {
    const templateIssues = auditCuratedTemplates();
    expect(templateIssues.map((issue) => issue.code)).not.toContain("TEMPLATE_INCOMPLETE");
    expect(templateIssues.map((issue) => issue.code)).not.toContain("TEMPLATE_COMPONENT_MISSING");
    expect(templateIssues.map((issue) => issue.code)).not.toContain("TEMPLATE_SOURCE_UNVERIFIED");

    for (const template of CURATED_RECIPE_TEMPLATES) {
      expect(template.sourceMetadata.sourceType).toBe("internally_authored");
      expect(template.sourceMetadata.sourceTitle.length).toBeGreaterThan(0);
      expect(template.sourceMetadata.sourceOrganization).toMatch(/SmartCart/i);
      expect(template.sourceMetadata.formulaVersion).toBeTruthy();
    }

    expect(templateIngredients("hummus")).toEqual(
      expect.arrayContaining(["chickpeas-canned", "tahini", "lemon-juice"]),
    );
    expect(templateIngredients("dinner-rolls")).toEqual(
      expect.arrayContaining(["flour-bread", "yeast-active-dry", "milk-whole"]),
    );
    expect(templateIngredients("brownie-bites")).toEqual(
      expect.arrayContaining(["cocoa-powder", "chocolate-chips"]),
    );
    expect(templateIngredients("cookies")).toEqual(expect.arrayContaining(["chocolate-chips", "baking-soda"]));
    expect(templateIngredients("mini-cupcakes")).toContain("baking-powder");
    expect(templateIngredients("barbecue-sauce")).toEqual(
      expect.arrayContaining(["ketchup", "vinegar-apple-cider", "mustard", "worcestershire-sauce"]),
    );
    expect(templateIngredients("barbecue-sauce")).not.toContain("bbq-sauce");

    const componentManifest = calculateRecipeManifest(templateOnlyInput("barbecue-meatballs"));
    expect(componentManifest.auditStatus).toBe("passed");
    expect(componentManifest.normalizedRecipePlan[0]?.scaledComponents.map((entry) => entry.recipeId))
      .toContain("barbecue-sauce");
    expect(componentManifest.ingredientRequirements.map((requirement) => requirement.ingredientId))
      .toEqual(expect.arrayContaining(["ketchup", "vinegar-apple-cider", "worcestershire-sauce"]));
    expect(componentManifest.auditIssues.map((issue) => issue.code)).not.toContain(
      "TEMPLATE_COMPONENT_MISSING",
    );

    const unknownTemplate = calculateRecipeManifest(templateOnlyInput("missing-template"));
    expect(unknownTemplate.auditStatus).toBe("blocked");
    expect(unknownTemplate.auditIssues.map((issue) => issue.code)).toContain("UNKNOWN_RECIPE_TEMPLATE");
  });

  it("keeps the structural fixture deterministic and validates the calibrated wedding fixture", () => {
    const structural = calculateRecipeManifest(structuralWeddingRecipeManifestInput);
    const structuralRepeat = calculateRecipeManifest(structuralWeddingRecipeManifestInput);
    const calibrated = calculateRecipeManifest(calibratedWeddingRecipeManifestInput);

    expect(structural.sourceHash).toBe(structuralRepeat.sourceHash);
    expect(calibrated.auditStatus).toBe("passed");
    expect(calibrated.guestEquivalents).toBe(92);
    expect(calibrated.internalSearchBatchPlan.map((batch) => batch.requirementIds.length)).toEqual([
      25,
      25,
      13,
    ]);
    expect(calibrated.ingredientRequirements.length).toBe(63);
    expect(calibrated.perServingPlausibility.every((entry) => entry.issueCodes.length === 0)).toBe(true);

    const byIngredient = new Map(
      calibrated.ingredientRequirements.map((requirement) => [requirement.ingredientId, requirement]),
    );
    for (const [ingredientId, expected] of Object.entries(calibratedWeddingExpectedSharedTotals)) {
      const requirement = byIngredient.get(ingredientId);
      expect(requirement, ingredientId).toBeTruthy();
      expect(amountFor(requirement!, expected.unit)).toBeCloseTo(expected.value, 5);
    }
    expect(amountFor(byIngredient.get("butter-unsalted")!, "pound")).toBeLessThan(
      validWeddingExpectedSharedTotals["butter-unsalted"].value,
    );
    expect(amountFor(byIngredient.get("flour-all-purpose")!, "pound")).toBeLessThan(
      validWeddingExpectedSharedTotals["flour-all-purpose"].value,
    );
    expect(amountFor(byIngredient.get("sugar-powdered")!, "pound")).toBeLessThan(
      validWeddingExpectedSharedTotals["sugar-powdered"].value,
    );
  });

  it("fails calibrated-style recipes when broad plausibility bands are inflated", () => {
    const inflated = cloneInput(calibratedWeddingRecipeManifestInput);
    inflated.recipes = inflated.recipes.map((recipe) =>
      recipe.recipeId === "brownie-bites"
        ? {
            recipeId: "brownie-bites",
            name: "Inflated brownie bites",
            category: "brownie_bites" as any,
            provenance: { type: "generated", label: "test" },
            confidence: "medium",
            baseYield: { value: 120, unit: "piece" },
            ingredients: [
              { ingredientId: "eggs", quantity: { value: 60, unit: "each" }, required: true },
              { ingredientId: "unsalted butter", quantity: { value: 20, unit: "pound" }, required: true },
              { ingredientId: "AP flour", quantity: { value: 30, unit: "pound" }, required: true },
              { ingredientId: "white sugar", quantity: { value: 30, unit: "pound" }, required: true },
            ],
            components: [],
          }
        : recipe,
    );
    const manifest = calculateRecipeManifest(inflated);
    const messages = manifest.auditIssues.map((issue) => issue.message).join("\n");
    expect(manifest.auditStatus).toBe("blocked");
    expect(messages).toMatch(/eggs per piece/i);
    expect(messages).toMatch(/butter per piece/i);
    expect(messages).toMatch(/flour per piece/i);
    expect(messages).toMatch(/sugar per piece/i);
  });
});

describe("package descriptors and coverage", () => {
  it.each([
    ["4 lb", 4, "pound", 1],
    ["3 lb Roll", 3, "pound", 1],
    ["16 oz Box, 4 Sticks", 16, "ounce", 1],
    ["8 oz Block, 2 Pack", 16, "ounce", 2],
    ["32 oz Bag", 32, "ounce", 1],
    ["60 Count", 60, "each", 1],
    ["12 Count", 12, "each", 1],
    ["1 Gallon", 1, "gallon", 1],
    ["gallon", 1, "gallon", 1],
    ["15.5 oz Can", 15.5, "ounce", 1],
    ["12 oz Frozen", 12, "ounce", 1],
    ["2 x 16 oz", 32, "ounce", 2],
    ["Value 2-Pack, 16 oz total", 16, "ounce", 2],
    ["6 Pack, 8 oz each", 48, "ounce", 6],
  ])("parses %s conservatively", (text, amount, unit, unitsPerPackage) => {
    const parsed = parsePackageDescriptor(text);
    expect(parsed.ok).toBe(true);
    expect(parsed.descriptor?.totalContents).toMatchObject({ value: amount, unit });
    expect(parsed.descriptor?.unitsPerPackage).toBe(unitsPerPackage);
  });

  it("excludes unit price/review/popularity text and flags ambiguous package text", () => {
    for (const text of ["8.1¢/oz", "123 reviews", "bought 5 times", "family size pack"]) {
      const parsed = parsePackageDescriptor(text);
      expect(parsed.ok).toBe(false);
      expect(parsed.issues[0]?.code).toBe("PACKAGE_CONTENT_UNRESOLVED");
    }
    const variable = parsePackageDescriptor("approximately 4-6 lb, price varies");
    expect(variable.ok).toBe(true);
    expect(variable.descriptor?.variableWeight).toBe(true);
    expect(variable.descriptor?.minimumContents).toMatchObject({ value: 4, unit: "pound" });
  });

  it("calculates minimum package coverage without under-shooting requirements", () => {
    const cases: Array<[Quantity, string, number]> = [
      [{ value: 53.75, unit: "pound" }, "16 oz", 54],
      [{ value: 60, unit: "pound" }, "4 lb", 15],
      [{ value: 33, unit: "pound" }, "3 lb", 11],
      [{ value: 30, unit: "dozen" }, "60 count", 6],
      [{ value: 28, unit: "pound" }, "32 oz", 14],
    ];
    for (const [required, packageText, expectedCount] of cases) {
      const descriptor = parsePackageDescriptor(packageText).descriptor!;
      const coverage = calculatePackageCoverage(requirementFor("flour-all-purpose", required), descriptor);
      expect(coverage.packageCount).toBe(expectedCount);
      expect(coverage.coverageStatus).toBe("covered");
      expect(coverage.shortageAmount.value).toBe(0);
    }

    const butterCoverage = calculatePackageCoverage(
      requirementFor("butter-unsalted", { value: 53.75, unit: "pound" }),
      parsePackageDescriptor("16 oz").descriptor!,
    );
    expect(butterCoverage.overageAmount).toMatchObject({ value: 0.25, unit: "pound" });

    const incompatible = calculatePackageCoverage(
      requirementFor("eggs-whole", { value: 12, unit: "each" }),
      parsePackageDescriptor("16 oz").descriptor!,
    );
    expect(incompatible.coverageStatus).toBe("blocked");
    expect(incompatible.issues[0]?.code).toBe("PACKAGE_DIMENSION_MISMATCH");

    const limitedDescriptor = {
      ...parsePackageDescriptor("16 oz").descriptor!,
      purchaseLimit: 2,
    } satisfies PackageDescriptor;
    const limited = calculatePackageCoverage(
      requirementFor("butter-unsalted", { value: 5, unit: "pound" }),
      limitedDescriptor,
    );
    expect(limited.coverageStatus).toBe("blocked");
    expect(limited.issues.map((issue) => issue.code)).toContain("PURCHASE_LIMIT_EXCEEDED");

    const variable = parsePackageDescriptor("approximately 4-6 lb, price varies").descriptor!;
    expect(calculatePackageCoverage(
      requirementFor("chicken-thigh-bone-in", { value: 8, unit: "pound" }),
      variable,
    ).packageCount).toBe(2);

    const unknownVariable = {
      ...parsePackageDescriptor("4 lb").descriptor!,
      variableWeight: true,
      minimumContents: null,
    } satisfies PackageDescriptor;
    const review = calculatePackageCoverage(
      requirementFor("chicken-thigh-bone-in", { value: 4, unit: "pound" }),
      unknownVariable,
    );
    expect(review.coverageStatus).toBe("review_required");
    expect(review.issues[0]?.code).toBe("VARIABLE_WEIGHT_REVIEW_REQUIRED");
  });

  it("uses authoritative density context for package coverage conversions", () => {
    const descriptor = parsePackageDescriptor("2 cup").descriptor!;
    const requirement = requirementFor("custom:jam", { value: 600, unit: "gram" });

    const withoutDensity = calculatePackageCoverage(requirement, descriptor);
    expect(withoutDensity.coverageStatus).toBe("blocked");
    expect(withoutDensity.issues.map((issue) => issue.code)).toContain("PACKAGE_DIMENSION_MISMATCH");

    const withDensity = calculatePackageCoverage(requirement, descriptor, {
      densityRegistry: [
        {
          ingredientId: "custom:jam",
          gramsPerMilliliter: 1.35,
          reference: "owner-provided jar label conversion",
          source: "user_provided",
        },
      ],
    });
    expect(withDensity.coverageStatus).toBe("covered");
    expect(withDensity.packageCount).toBe(1);
  });
});
