import {
  badWeddingRecipeManifestInput,
  calculatePackageCoverage,
  calculateRecipeManifest,
  convertQuantity,
  parsePackageDescriptor,
  validWeddingExpectedSharedTotals,
  validWeddingRecipeManifestInput,
} from "@smartcart/recipe-core";

const start = performance.now();
const valid = calculateRecipeManifest(validWeddingRecipeManifestInput);
const repeated = calculateRecipeManifest(validWeddingRecipeManifestInput);
const bad = calculateRecipeManifest(badWeddingRecipeManifestInput);
const elapsedMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);

const sharedIngredientTotals = Object.fromEntries(
  Object.entries(validWeddingExpectedSharedTotals).map(([ingredientId, expected]) => {
    const requirement = valid.ingredientRequirements.find((entry) => entry.ingredientId === ingredientId);
    if (!requirement) {
      return [ingredientId, "missing"];
    }
    const converted = convertQuantity(requirement.remainingQuantity, expected.unit, { ingredientId });
    return [
      ingredientId,
      converted.ok ? `${converted.quantity.value} ${converted.quantity.unit}` : "conversion unavailable",
    ];
  }),
);

const butterRequirement = valid.ingredientRequirements.find(
  (requirement) => requirement.ingredientId === "butter-unsalted",
);
const butterPackage = parsePackageDescriptor("16 oz Box, 4 Sticks").descriptor;
const packageCoverage =
  butterRequirement && butterPackage
    ? calculatePackageCoverage(butterRequirement, butterPackage)
    : null;
const purchasedButter =
  packageCoverage && butterRequirement
    ? convertQuantity(packageCoverage.totalPurchasedAmount, "pound", {
        ingredientId: butterRequirement.ingredientId,
      })
    : null;
const butterOverage =
  packageCoverage && butterRequirement
    ? convertQuantity(packageCoverage.overageAmount, "pound", {
        ingredientId: butterRequirement.ingredientId,
      })
    : null;

const summary = {
  audienceSegmentCount: validWeddingRecipeManifestInput.audienceSegments.length,
  guestEquivalents: valid.guestEquivalents,
  dishCount: valid.dishTargets.length,
  recipeCount: validWeddingRecipeManifestInput.recipes.length,
  subRecipeCount: validWeddingRecipeManifestInput.recipes.filter(
    (recipe) => recipe.components.length > 0,
  ).length,
  uniqueIngredientCount: valid.ingredientRequirements.length,
  auditStatus: valid.auditStatus,
  warningCount: valid.auditIssues.filter((issue) => issue.severity === "warning").length,
  blockingIssueCount: valid.auditIssues.filter((issue) => issue.blocksShopping).length,
  sharedIngredientTotals,
  pantryDeductions: valid.ingredientRequirements.filter((requirement) => requirement.pantryQuantityApplied),
  internalSearchBatchSizes: valid.internalSearchBatchPlan.map((batch) => batch.requirementIds.length),
  stableManifestHash: valid.sourceHash,
  repeatedRunHashEquality: valid.sourceHash === repeated.sourceHash,
  packageCoverageExample: packageCoverage
    ? {
        requirement: butterRequirement?.remainingQuantityDisplay,
        package: butterPackage?.displayText,
        packageCount: packageCoverage.packageCount,
        totalPurchased:
          purchasedButter?.ok === true
            ? `${purchasedButter.quantity.value} ${purchasedButter.quantity.unit}`
            : `${packageCoverage.totalPurchasedAmount.value} ${packageCoverage.totalPurchasedAmount.unit}`,
        overage:
          butterOverage?.ok === true
            ? `${butterOverage.quantity.value} ${butterOverage.quantity.unit}`
            : `${packageCoverage.overageAmount.value} ${packageCoverage.overageAmount.unit}`,
        status: packageCoverage.coverageStatus,
      }
    : null,
  badFixtureAuditStatus: bad.auditStatus,
  badFixtureAuditCodes: [...new Set(bad.auditIssues.map((issue) => issue.code))],
  elapsedCalculationTimeMs: elapsedMs,
  zeroWriteActions: valid.zeroWriteActions && bad.zeroWriteActions,
  checkoutInvoked: valid.checkoutInvoked || bad.checkoutInvoked,
};

console.log(JSON.stringify(summary, null, 2));

if (valid.auditStatus === "blocked" || bad.auditStatus !== "blocked" || !summary.repeatedRunHashEquality) {
  process.exitCode = 1;
}
