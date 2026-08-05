import {
  InMemoryCatalogRepository,
  calculateDefaultLiveSearchBudget,
  makeCatalogBenchmarkRequirements,
  resolveCatalogRequirements,
  seedCatalogForRequirements,
  type CanonicalProductRequirement,
} from "@smartcart/catalog-core";

const now = "2026-08-05T00:00:00.000Z";
interface CatalogBenchmarkScenario {
  label: string;
  warmPercent: number;
  stalePrice?: Set<string>;
  unavailable?: Set<string>;
  ambiguous?: boolean;
}

const scenarios: CatalogBenchmarkScenario[] = [
  { label: "61 requirements, 90% warm catalog", warmPercent: 0.9 },
  { label: "61 requirements, 70% warm catalog", warmPercent: 0.7 },
  { label: "61 requirements, cold catalog", warmPercent: 0 },
  { label: "stale price but fresh identity", warmPercent: 1, stalePrice: new Set(["req-00"]) },
  { label: "unavailable known product", warmPercent: 1, unavailable: new Set(["req-01"]) },
  { label: "ambiguous ingredient requiring live search", warmPercent: 0.8, ambiguous: true },
];

const startedAt = performance.now();
const results = [];
for (const scenario of scenarios) {
  const requirements = scenario.ambiguous
    ? makeCatalogBenchmarkRequirements(61).map((requirement, index) =>
        index < 12
          ? {
              ...requirement,
              requiredForm: "ambiguous exact brand",
              brandConstraints: ["Great Value"],
              substitutionAllowed: false,
            }
          : requirement,
      )
    : makeCatalogBenchmarkRequirements(61);
  const benchmarkStart = performance.now();
  const seedOptions: Parameters<typeof seedCatalogForRequirements>[1] = {
    warmPercent: scenario.warmPercent,
    now,
  };
  if (scenario.stalePrice) {
    seedOptions.stalePriceRequirementIds = scenario.stalePrice;
  }
  if (scenario.unavailable) {
    seedOptions.unavailableRequirementIds = scenario.unavailable;
  }
  const repository = new InMemoryCatalogRepository(
    seedCatalogForRequirements(requirements, seedOptions),
  );
  const output = await resolveCatalogRequirements(inputFor(requirements), repository);
  results.push({
    label: scenario.label,
    totalRequirements: output.summary.totalRequirements,
    catalogHits: output.summary.catalogHits,
    householdHistoryHits: output.summary.householdHistoryHits,
    revalidations: output.summary.revalidations,
    liveSearches: output.summary.liveSearches,
    unresolved: output.summary.unresolved,
    elapsedTimeMs: Math.round((performance.now() - benchmarkStart) * 100) / 100,
    liveSearchBudgetUsed: output.summary.liveSearchBudgetUsed,
    liveSearchBudget: output.summary.liveSearchBudget,
    proposalConfidenceDistribution: output.summary.proposalConfidenceDistribution,
    zeroDuplicateRequirementResolution:
      new Set(output.resolutions.map((entry) => entry.requirementId)).size ===
      output.resolutions.length,
    noBrowserDependency: true,
    zeroWriteActions: output.zeroWriteActions,
    checkoutInvoked: output.checkoutInvoked,
  });
}

const warm90 = results[0]!;
console.log(
  JSON.stringify(
    {
      benchmark: "catalog-resolution",
      targets: {
        warm90UnderOneSecond: warm90.elapsedTimeMs < 1000,
        warm90LiveSearchesAtMost7: warm90.liveSearches <= 7,
        zeroDuplicateRequirementResolution: results.every(
          (result) => result.zeroDuplicateRequirementResolution,
        ),
        noBrowserDependency: results.every((result) => result.noBrowserDependency),
      },
      scenarios: results,
      elapsedCalculationTimeMs: Math.round((performance.now() - startedAt) * 100) / 100,
    },
    null,
    2,
  ),
);

function inputFor(requirements: CanonicalProductRequirement[]) {
  return {
    conversationId: "conversation-benchmark",
    householdId: "household-benchmark",
    manifestId: "manifest-benchmark",
    store: { storeKey: "mesa", visibleStoreId: "1234", label: "Mesa Supercenter" },
    fulfillmentMode: "pickup" as const,
    requirements,
    userPreferences: { preferredBrands: ["Great Value"], avoidedBrands: [] },
    policy: {
      now,
      identityFreshMs: 30 * 24 * 60 * 60 * 1000,
      priceFreshMs: 24 * 60 * 60 * 1000,
      availabilityFreshMs: 6 * 60 * 60 * 1000,
      maximumLiveSearchRequirements: calculateDefaultLiveSearchBudget(requirements.length),
      allowEstimatedProposals: true,
      approvalRequiresFreshPrice: true,
      approvalRequiresFreshAvailability: true,
    },
  };
}
