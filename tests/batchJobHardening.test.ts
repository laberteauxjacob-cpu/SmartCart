import type {
  BatchSearchResult,
  BatchSearchWalmartRequest,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  ToolCall,
} from "@smartcart/contracts";
import { BatchSearchCache } from "@smartcart/retailer-core/walmart-batch-shopping";
import { describe, expect, it } from "vitest";
import {
  BatchJobTimeoutError,
  cancelWalmartBatchJob,
  getWalmartBatchJob,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  withTimeout,
  type BatchJobStorage,
  type PersistedBatchJob,
  type WalmartBatchJobDeps,
} from "../apps/extension/src/background/walmartBatchJob.js";
import type { BatchSearchTabResult } from "../apps/extension/src/background/walmartBatchSearch.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

describe("persistent Walmart batch job runner", () => {
  it("runs a 15 item batch in five persisted waves with real progress snapshots", async () => {
    const harness = makeHarness(makeRequests(15));
    const start = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    expect(start.completed).toBe(0);
    expect(start.total).toBe(15);
    expect(start.currentWave).toBeNull();
    expect(harness.stats.searches).toEqual([]);
    expect(harness.stats.cartReads).toBe(1);

    const completedByWave: number[] = [];
    for (let wave = 0; wave < 5; wave += 1) {
      harness.advance(1000);
      const snapshot = await runNextWalmartBatchWave(harness.deps);
      if ("job" in snapshot) {
        throw new Error("Expected an active batch job.");
      }
      completedByWave.push(snapshot.completed);
      expect(snapshot.currentWave).toBe(wave + 1);
      expect(snapshot.elapsedMs).toBeGreaterThanOrEqual((wave + 1) * 1000);
    }

    const finalSnapshot = await getWalmartBatchJob(harness.deps);
    if ("job" in finalSnapshot) {
      throw new Error("Expected a terminal batch job.");
    }
    expect(completedByWave).toEqual([3, 6, 9, 12, 15]);
    expect(finalSnapshot.terminalOutput?.status).toBe("complete");
    expect(finalSnapshot.terminalOutput?.zeroWriteActions).toBe(true);
    expect(finalSnapshot.terminalOutput?.checkoutInvoked).toBe(false);
    expect(harness.stats.createdTabs).toHaveLength(3);
    expect(harness.stats.maxActiveSearches).toBeLessThanOrEqual(3);
    expect(harness.stats.closedTabs.sort()).toEqual(harness.stats.createdTabs.sort());
  });

  it("cancels a nonterminal job, closes worker tabs, and returns a canceled tool output", async () => {
    const harness = makeHarness(makeRequests(5));
    await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const firstWave = await runNextWalmartBatchWave(harness.deps);
    if ("job" in firstWave) {
      throw new Error("Expected batch progress.");
    }
    expect(firstWave.completed).toBe(3);
    expect(harness.stats.closedTabs).toEqual([]);

    const canceled = await cancelWalmartBatchJob(harness.deps);
    if ("job" in canceled) {
      throw new Error("Expected a canceled batch job.");
    }

    expect(canceled.status).toBe("canceled");
    expect(canceled.terminalOutput?.status).toBe("canceled");
    expect(canceled.terminalOutput?.results.filter((result) => result.status === "canceled")).toHaveLength(2);
    expect(harness.stats.closedTabs.sort()).toEqual(harness.stats.createdTabs.sort());
  });

  it("repairs active request state after a service worker interruption without duplicating completed results", async () => {
    const harness = makeHarness(makeRequests(5));
    await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    await runNextWalmartBatchWave(harness.deps);
    const interrupted = harness.storage.peek();
    if (!interrupted) {
      throw new Error("Expected persisted batch job.");
    }
    interrupted.activeRequests = [
      {
        requestId: "item-3",
        tabId: 999,
        slot: 0,
        attempt: 0,
        startedAt: "2026-08-01T00:00:03.000Z",
      },
    ];
    interrupted.pendingRequestIds = ["item-4"];
    interrupted.workerTabIds = [999];
    harness.storage.replace(interrupted);

    const resumedHarness = makeHarness(makeRequests(5), { storage: harness.storage });
    const resumed = await runNextWalmartBatchWave(resumedHarness.deps);
    if ("job" in resumed) {
      throw new Error("Expected resumed batch progress.");
    }

    expect(resumed.diagnosticCode).toBe("BATCH_JOB_RESUMED_AFTER_INTERRUPTION");
    expect(resumed.completed).toBe(5);
    expect(resumed.terminalOutput?.status).toBe("complete");
    expect(resumedHarness.stats.closedTabs).toContain(999);
    expect(resumedHarness.stats.searches.filter((requestId) => requestId === "item-0")).toHaveLength(0);
    expect(resumedHarness.stats.searches.filter((requestId) => requestId === "item-3")).toHaveLength(1);
  });

  it("stops stale build resumes before running another wave", async () => {
    const harness = makeHarness(makeRequests(4), {
      buildIdentity: buildIdentity("oldbuild"),
    });
    await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    const newBuildHarness = makeHarness(makeRequests(4), {
      storage: harness.storage,
      buildIdentity: buildIdentity("newbuild"),
    });
    const snapshot = await runNextWalmartBatchWave(newBuildHarness.deps);
    if ("job" in snapshot) {
      throw new Error("Expected stale-build terminal snapshot.");
    }

    expect(snapshot.status).toBe("failed");
    expect(snapshot.diagnosticCode).toBe("BATCH_JOB_STALE_EXTENSION_BUILD");
    expect(snapshot.terminalOutput?.status).toBe("failed");
    expect(newBuildHarness.stats.searches).toEqual([]);
  });

  it("rejects a second distinct active batch without clearing the existing job", async () => {
    const harness = makeHarness(makeRequests(4));
    await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const secondToolCall = makeToolCall("second-job", makeRequests(2));

    await expect(startWalmartBatchJob(secondToolCall, "conversation-a", harness.deps)).rejects.toThrow(
      "BATCH_JOB_ALREADY_RUNNING",
    );

    const existing = await getWalmartBatchJob(harness.deps);
    if ("job" in existing) {
      throw new Error("Expected existing batch job.");
    }
    expect(existing.jobId).toBe("weekly");
    expect(existing.status).toBe("running");
  });

  it("uses typed timeouts for promises that would otherwise never settle", async () => {
    await expect(withTimeout(new Promise(() => undefined), 5, "BATCH_REQUEST_TIMEOUT")).rejects.toBeInstanceOf(
      BatchJobTimeoutError,
    );
  });
});

function makeHarness(
  requests: BatchSearchWalmartRequest[],
  options: {
    storage?: ReturnType<typeof makeStorage>;
    buildIdentity?: SmartCartBuildIdentity;
    searchRequestInTab?: WalmartBatchJobDeps["searchRequestInTab"];
  } = {},
) {
  const stats = {
    createdTabs: [] as number[],
    closedTabs: [] as number[],
    navigations: [] as Array<{ tabId: number; url: string }>,
    searches: [] as string[],
    activeSearches: 0,
    maxActiveSearches: 0,
    cartReads: 0,
    nextTabId: 100,
  };
  let now = Date.parse("2026-08-01T00:00:00.000Z");
  const storage = options.storage ?? makeStorage();
  const build = options.buildIdentity ?? buildIdentity("builda");
  const toolCall = makeToolCall("weekly", requests);
  const deps: WalmartBatchJobDeps = {
    storage: storage.storage,
    concurrency: 3,
    schemaVersion: `${build.extensionVersion}:${build.commit}`,
    buildIdentity: build,
    now: () => now,
    buildSearchUrl: (query) => `https://www.walmart.com/search?q=${encodeURIComponent(query)}`,
    createSearchTab: async () => {
      const id = stats.nextTabId;
      stats.nextTabId += 1;
      stats.createdTabs.push(id);
      return { id };
    },
    navigateSearchTab: async (tabId, url) => {
      stats.navigations.push({ tabId, url });
    },
    closeTab: async (tabId) => {
      stats.closedTabs.push(tabId);
    },
    readCurrentCart: async () => {
      stats.cartReads += 1;
      return emptyCart();
    },
    readCurrentContext: async () => storeContext(),
    searchRequestInTab:
      options.searchRequestInTab ??
      (async (_tabId, request) => {
        stats.searches.push(request.requestId);
        stats.activeSearches += 1;
        stats.maxActiveSearches = Math.max(stats.maxActiveSearches, stats.activeSearches);
        stats.activeSearches -= 1;
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        } satisfies BatchSearchTabResult;
      }),
    cache: new BatchSearchCache<BatchSearchResult>(10 * 60 * 1000, () => now),
    requestTimeoutMs: 100,
    waveTimeoutMs: 200,
  };
  return {
    deps,
    storage,
    stats,
    toolCall,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function makeStorage() {
  let stored: PersistedBatchJob | null = null;
  const storage: BatchJobStorage = {
    get: async () => clone(stored),
    set: async (job) => {
      stored = clone(job);
    },
    clear: async () => {
      stored = null;
    },
  };
  return {
    storage,
    peek: () => clone(stored),
    replace: (job: PersistedBatchJob | null) => {
      stored = clone(job);
    },
  };
}

function makeToolCall(jobId: string, requests: BatchSearchWalmartRequest[]): ToolCall {
  return {
    callId: `call-${jobId}`,
    toolName: "batch_search_walmart_products",
    arguments: { jobId, requests, refresh: false },
    turnId: "00000000-0000-4000-8000-000000000099",
    openAIResponseId: `response-${jobId}`,
  };
}

function makeRequests(count: number): BatchSearchWalmartRequest[] {
  return Array.from({ length: count }, (_entry, index) => ({
    requestId: `item-${index}`,
    query: `item ${index}`,
    ingredient: `item ${index}`,
    quantityNeededText: "1 package",
    preferredPackageText: "standard package",
    maximumCandidates: 3,
    required: true,
    mealUses: ["weekly plan"],
  }));
}

function candidate(candidateId: string, title: string): ProductCandidate {
  return {
    candidateId,
    itemId: candidateId.replace(/[^0-9]/g, "") || "1000",
    title,
    brand: "Great Value",
    sizeText: "12 oz",
    currentPrice: 2.5,
    unitPriceText: "$0.20/oz",
    rating: 4.5,
    reviewCount: 100,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup",
    productUrl: "https://www.walmart.com/ip/test-product/1000",
    addButtonVisible: true,
  };
}

function emptyCart(): CartSnapshot {
  return {
    items: [],
    subtotal: 0,
    itemCount: 0,
    challengeDetected: false,
  };
}

function storeContext(): RetailerContext {
  return {
    isWalmart: true,
    pageType: "search",
    fulfillmentMode: "pickup",
    selectedStoreText: "Mesa Supercenter",
    selectedStoreConfirmed: true,
    storeDetectionSource: "header",
    normalizedStoreKey: "mesa",
    visibleStoreId: "1234",
    storeContext: {
      fulfillmentMode: "pickup",
      selectedStoreText: "Mesa Supercenter",
      normalizedStoreKey: "mesa",
      visibleStoreId: "1234",
      selectedStoreConfirmed: true,
      detectionSource: "header",
      tabId: null,
      documentNonce: "doc-a",
      observedAt: "2026-08-01T00:00:00.000Z",
    },
    documentNonce: "doc-a",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/search?q=item",
  };
}

function buildIdentity(commit: string): SmartCartBuildIdentity {
  return {
    commit,
    buildTime: "2026-08-01T00:00:00.000Z",
    extensionVersion: "0.1.1",
    buildMode: "production",
  };
}

function clone<T>(value: T): T {
  return value === null ? value : JSON.parse(JSON.stringify(value));
}
