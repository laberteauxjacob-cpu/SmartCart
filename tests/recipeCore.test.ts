import { describe, expect, it } from "vitest";
import {
  badWeddingRecipeManifestInput,
  calculateDishDemand,
  calculatePackageCoverage,
  calculateRecipeManifest,
  convertQuantity,
  hashRecipeManifestInput,
  parsePackageDescriptor,
  partitionManifestRequirements,
  RecipeManifestInputSchema,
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
    cycle.dishes = [{ ...cycle.dishes[0]!, recipeId: "cycle-a" }];
    cycle.recipes = [
      {
        recipeId: "cycle-a",
        name: "Cycle A",
        category: "sauces",
        provenance: { type: "curated", label: "test" },
        confidence: "high",
        baseYield: { value: 1, unit: "batch" },
        ingredients: [],
        components: [{ recipeId: "cycle-b", batchesPerBaseYield: 1 }],
      },
      {
        recipeId: "cycle-b",
        name: "Cycle B",
        category: "sauces",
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
});
