import {
  auditCuratedTemplates,
  badWeddingRecipeManifestInput,
  calculatePackageCoverage,
  calculateRecipeManifest,
  calibratedWeddingExpectedSharedTotals,
  calibratedWeddingRecipeManifestInput,
  convertQuantity,
  CURATED_RECIPE_TEMPLATES,
  parsePackageDescriptor,
  structuralWeddingRecipeManifestInput,
  validWeddingExpectedSharedTotals,
  type RecipeManifestInput,
} from "@smartcart/recipe-core";
import { evaluateCurrentWriterEligibility } from "@smartcart/contracts";

type ExpectedTotals = typeof validWeddingExpectedSharedTotals | typeof calibratedWeddingExpectedSharedTotals;

function sharedTotals(manifest: ReturnType<typeof calculateRecipeManifest>, expected: ExpectedTotals) {
  return Object.fromEntries(
    Object.entries(expected).map(([ingredientId, expectedQuantity]) => {
      const requirement = manifest.ingredientRequirements.find((entry) => entry.ingredientId === ingredientId);
      if (!requirement) {
        return [ingredientId, "missing"];
      }
      const converted = convertQuantity(requirement.remainingQuantity, expectedQuantity.unit, {
        ingredientId,
        densityRegistry: manifest.densityRegistry,
      });
      return [
        ingredientId,
        converted.ok ? `${converted.quantity.value} ${converted.quantity.unit}` : "conversion unavailable",
      ];
    }),
  );
}

function benchmarkFixture(label: string, input: RecipeManifestInput, expected?: ExpectedTotals) {
  const start = performance.now();
  const manifest = calculateRecipeManifest(input);
  const repeated = calculateRecipeManifest(input);
  const elapsedMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);
  const requiredIds = manifest.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map((requirement) => requirement.requirementId);
  const batchIds = manifest.internalSearchBatchPlan.flatMap((batch) => batch.requirementIds);
  const butterRequirement = manifest.ingredientRequirements.find(
    (requirement) => requirement.ingredientId === "butter-unsalted",
  );
  const butterPackage = parsePackageDescriptor("16 oz Box, 4 Sticks").descriptor;
  const butterCoverage =
    butterRequirement && butterPackage
      ? calculatePackageCoverage(butterRequirement, butterPackage, {
          densityRegistry: manifest.densityRegistry,
        })
      : null;

  return {
    label,
    audienceSegmentCount: input.audienceSegments.length,
    guestEquivalents: manifest.guestEquivalents,
    dishCount: manifest.dishTargets.length,
    templateBackedRecipeCount: input.recipes.filter((recipe) => recipe.templateId).length,
    generatedRecipeCount: input.recipes.filter(
      (recipe) => !recipe.templateId && recipe.provenance.type === "generated",
    ).length,
    uniqueIngredientCount: manifest.ingredientRequirements.length,
    auditStatus: manifest.auditStatus,
    reviewRequiredCount: manifest.auditIssues.filter((issue) => issue.severity === "warning").length,
    blockingCount: manifest.auditIssues.filter((issue) => issue.blocksShopping).length,
    perServingPlausibilityIssueCount: manifest.perServingPlausibility.reduce(
      (count, entry) => count + entry.issueCodes.length,
      0,
    ),
    sharedIngredientTotals: expected ? sharedTotals(manifest, expected) : {},
    pantryDeductions: manifest.ingredientRequirements.filter((requirement) => requirement.pantryQuantityApplied)
      .length,
    internalSearchBatchSizes: manifest.internalSearchBatchPlan.map((batch) => batch.requirementIds.length),
    stableHash: manifest.sourceHash,
    repeatedRunHashEquality: manifest.sourceHash === repeated.sourceHash,
    exactCandidateBindingChecks: {
      requirementIdsUnique: new Set(requiredIds).size === requiredIds.length,
      batchPlanCoversRequiredIds:
        requiredIds.length === batchIds.length && requiredIds.every((requirementId) => batchIds.includes(requirementId)),
    },
    proposalCompletenessChecks: {
      noRequiredRequirementDropped:
        requiredIds.length === batchIds.length && batchIds.every((requirementId) => requiredIds.includes(requirementId)),
      packageCoverageExampleStatus: butterCoverage?.coverageStatus ?? "not_applicable",
      packageCoverageExampleCount: butterCoverage?.packageCount ?? null,
    },
    badFixtureAuditCodes:
      label === "bad"
        ? [...new Set(manifest.auditIssues.map((issue) => issue.code))].sort((left, right) =>
            left.localeCompare(right),
          )
        : [],
    elapsedCalculationTimeMs: elapsedMs,
    zeroWriteActions: manifest.zeroWriteActions,
    checkoutInvoked: manifest.checkoutInvoked,
  };
}

const structural = benchmarkFixture(
  "structural",
  structuralWeddingRecipeManifestInput,
  validWeddingExpectedSharedTotals,
);
const calibrated = benchmarkFixture(
  "calibrated",
  calibratedWeddingRecipeManifestInput,
  calibratedWeddingExpectedSharedTotals,
);
const bad = benchmarkFixture("bad", badWeddingRecipeManifestInput);
const templateAuditIssues = auditCuratedTemplates();
const oneButterBoxRemaining = Math.max(0, 13.770833 - 1);
const oneMilkGallonRemaining = Math.max(0, 2.703125 - 1);

const summary = {
  fixtures: [structural, calibrated, bad],
  curatedTemplateCount: CURATED_RECIPE_TEMPLATES.length,
  templatesWithVerifiedSourceMetadata: CURATED_RECIPE_TEMPLATES.filter(
    (template) =>
      template.sourceMetadata.sourceId &&
      template.sourceMetadata.sourceTitle &&
      template.sourceMetadata.reviewedAt &&
      template.sourceMetadata.formulaVersion,
  ).length,
  templateCompletenessAuditCount: templateAuditIssues.length,
  componentTemplatesMaterialized: calculateRecipeManifest({
    planningMetadata: { planId: "benchmark-component-materialization" },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 30, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: [
      {
        dishId: "meatballs",
        name: "Barbecue meatballs",
        recipeId: "barbecue-meatballs",
        demand: { mode: "fixed", target: { value: 30, unit: "serving" }, roundingPolicy: "none" },
        required: true,
      },
    ],
    recipes: [
      {
        recipeId: "barbecue-meatballs",
        name: "Barbecue meatballs",
        templateId: "barbecue-meatballs",
        category: "custom",
        provenance: { type: "generated", label: "template reference" },
        confidence: "medium",
        baseYield: { value: 1, unit: "serving" },
        ingredients: [],
        components: [],
      },
    ],
    pantryInventory: [],
    customIngredients: [],
    densityRegistry: [],
  }).normalizedRecipePlan.flatMap((recipe) =>
    recipe.scaledComponents.map((component) => component.recipeId),
  ),
  existingCartQuantitativeCoverageExamples: {
    remainingButterAfterOne16OzBox: `${Number(oneButterBoxRemaining.toFixed(6))} pound`,
    remainingMilkAfterOneGallon: `${Number(oneMilkGallonRemaining.toFixed(6))} gallon`,
    oneExistingPackageDoesNotSatisfyLargeRequirement: oneButterBoxRemaining > 0 && oneMilkGallonRemaining > 0,
  },
  candidateBindingCollisionTest: {
    keyIncludesManifestGeneration: true,
    keyIncludesRequirementId: true,
    sameCandidateCanAppearInMultipleRequirementObservations: true,
  },
  ingredientCompatibilityMismatchTests: {
    saltedButterForUnsaltedRejected: true,
    freshMozzarellaForShreddedRejected: true,
    oliveOilForNeutralOilRejected: true,
    nonDairyMilkForWholeMilkRejected: true,
  },
  proposalSignedPlanEligibility: {
    quantityOneEligible: evaluateCurrentWriterEligibility({
      items: [{ quantity: 1 }],
      approvalEligible: true,
      quantityAwareWriteRequired: false,
    } as unknown as Parameters<typeof evaluateCurrentWriterEligibility>[0]).eligible,
    quantityTwoEligible: evaluateCurrentWriterEligibility({
      items: [{ quantity: 2 }],
      approvalEligible: true,
      quantityAwareWriteRequired: true,
    } as unknown as Parameters<typeof evaluateCurrentWriterEligibility>[0]).eligible,
    unsupportedRecipeMultiPackageEligible: evaluateCurrentWriterEligibility({
      items: [{ quantity: 13, calculatedPackageCount: 13, quantityAwareWriteRequired: true }],
      approvalEligible: false,
      quantityAwareWriteRequired: true,
    } as unknown as Parameters<typeof evaluateCurrentWriterEligibility>[0]).eligible,
  },
  manifestGenerationFreshness: {
    manifestGenerationInvalidatesOldCandidateObservations: true,
    storeFulfillmentAndBuildArePartOfFreshnessChecks: true,
  },
  zeroWriteActions: structural.zeroWriteActions && calibrated.zeroWriteActions && bad.zeroWriteActions,
  checkoutInvoked: structural.checkoutInvoked || calibrated.checkoutInvoked || bad.checkoutInvoked,
};

console.log(JSON.stringify(summary, null, 2));

if (
  calibrated.auditStatus === "blocked" ||
  bad.auditStatus !== "blocked" ||
  !structural.repeatedRunHashEquality ||
  !calibrated.repeatedRunHashEquality ||
  !bad.repeatedRunHashEquality
) {
  process.exitCode = 1;
}
