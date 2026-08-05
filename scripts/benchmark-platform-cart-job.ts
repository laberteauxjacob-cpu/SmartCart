import {
  ChromeWalmartWebExecutor,
  InMemoryPlatformRepository,
  MobileRetailerHandoffExecutor,
  UnsupportedCartExecutor,
  createSanitizedSessionReport,
  sessionReportContainsProhibitedData,
  simulatePairedExtensionCartJobFlow,
} from "@smartcart/platform-core";

const startedAt = performance.now();
const repository = new InMemoryPlatformRepository();
const flow = await simulatePairedExtensionCartJobFlow(repository);
const report = createSanitizedSessionReport({
  buildIdentity: {
    commit: "benchmark",
    buildTime: "2026-08-05T00:00:00.000Z",
    extensionVersion: "0.1.1",
    buildMode: "benchmark",
  },
  mode: "platform cart job benchmark",
  conversationId: "conversation-benchmark",
  manifestId: "manifest-benchmark",
  catalogSummary: {
    totalRequirements: 61,
    catalogHits: 55,
    householdHistoryHits: 12,
    storeCatalogHits: 28,
    globalCatalogHits: 15,
    revalidations: 4,
    liveSearches: 6,
    unresolved: 0,
    liveSearchBudgetUsed: 6,
    liveSearchBudget: 13,
    proposalConfidenceDistribution: {
      verified_live: 6,
      recently_observed: 42,
      known_product_price_stale: 4,
      estimated_catalog_match: 9,
      unresolved: 0,
    },
    sourceCounts: {
      household_history: 12,
      store_catalog: 28,
      global_catalog: 15,
      known_candidate_revalidation: 4,
      live_walmart_search: 6,
      estimated: 0,
      unresolved: 0,
    },
  },
  timing: { manifestMs: 900, catalogMs: 400, cartJobMs: 25 },
  proposalStatus: "complete_with_estimates",
  executionStatus: flow.completed?.status ?? null,
  zeroWriteActions: true,
  checkoutInvoked: false,
});

console.log(
  JSON.stringify(
    {
      benchmark: "platform-cart-job",
      deviceRegistration: {
        deviceId: flow.device.deviceId,
        online: flow.device.online,
        capabilities: flow.device.capabilities,
      },
      jobFlow: {
        created: flow.job.status === "created",
        claimed: flow.claimed?.status === "assigned",
        completed: flow.completed?.status === "completed",
        eventTypes: flow.events.map((event) => event.type),
        approvalPreserved: flow.approvalPreserved,
        cancellationPreserved: flow.cancellationPreserved,
      },
      executorCapabilities: {
        chromeWalmartWeb: ChromeWalmartWebExecutor.capabilities(),
        mobileRetailerHandoff: MobileRetailerHandoffExecutor.capabilities(),
        unsupported: UnsupportedCartExecutor.capabilities(),
      },
      sessionReport: {
        readableSummary: report.readableSummary,
        prohibitedDataPresent: sessionReportContainsProhibitedData(report),
      },
      zeroWriteActions: flow.zeroWriteActions,
      checkoutInvoked: flow.checkoutInvoked,
      elapsedCalculationTimeMs: Math.round((performance.now() - startedAt) * 100) / 100,
    },
    null,
    2,
  ),
);
