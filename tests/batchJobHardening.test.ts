import type {
  BatchSearchResult,
  BatchSearchWalmartProductsOutput,
  BatchSearchWalmartRequest,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  ToolCall,
} from "@smartcart/contracts";
import { BatchSearchWalmartProductsOutputSchema } from "@smartcart/contracts";
import { BatchSearchCache } from "@smartcart/retailer-core/walmart-batch-shopping";
import { beforeEach, describe, expect, it } from "vitest";
import {
  BatchJobTimeoutError,
  cancelWalmartBatchJob,
  clearWalmartBatchJob,
  getWalmartBatchJob,
  markWalmartBatchJobOutputDelivered,
  resetBatchJobRuntimeStateForTests,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  withTimeout,
  type BatchJobErrorCode,
  type BatchJobResponse,
  type BatchJobSnapshot,
  type BatchJobStorage,
  type PersistedBatchJob,
  type WalmartBatchJobDeps,
} from "../apps/extension/src/background/walmartBatchJob.js";
import type { BatchSearchTabResult } from "../apps/extension/src/background/walmartBatchSearch.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

describe("persistent Walmart batch job runner", () => {
  beforeEach(() => {
    resetBatchJobRuntimeStateForTests();
  });

  it("runs a 15 item batch in five persisted waves with incremental progress and one tool output", async () => {
    const harness = makeHarness(makeRequests(15));
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    expect(snapshot.completed).toBe(0);
    expect(snapshot.total).toBe(15);
    expect(snapshot.currentWave).toBeNull();
    expect(harness.stats.searches).toEqual([]);
    expect(harness.stats.cartReads).toBe(1);

    const completedByWave: number[] = [];
    for (let wave = 0; wave < 5; wave += 1) {
      harness.advance(1000);
      snapshot = await runWave(harness, snapshot);
      completedByWave.push(snapshot.completed);
      expect(snapshot.currentWave).toBe(wave + 1);
      expect(snapshot.elapsedMs).toBeGreaterThanOrEqual((wave + 1) * 1000);
    }

    const finalSnapshot = expectSnapshot(await getWalmartBatchJob(harness.deps));
    expect(completedByWave).toEqual([3, 6, 9, 12, 15]);
    expect(finalSnapshot.terminalOutput?.status).toBe("complete");
    expect(finalSnapshot.terminalOutput?.zeroWriteActions).toBe(true);
    expect(finalSnapshot.terminalOutput?.checkoutInvoked).toBe(false);
    expect(finalSnapshot.terminalOutput).toBeTruthy();
    expect(harness.stats.createdTabs).toHaveLength(3);
    expect(harness.stats.maxActiveSearches).toBeLessThanOrEqual(3);
    expect([...new Set(harness.stats.closedTabs)].sort()).toEqual(harness.stats.createdTabs.sort());
  });

  it("makes cancel authoritative while a wave is awaiting and prevents late overwrite", async () => {
    const deferredSearches: Array<Deferred<BatchSearchTabResult>> = [];
    const harness = makeHarness(makeRequests(3), {
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        const deferred = makeDeferred<BatchSearchTabResult>();
        deferredSearches.push(deferred);
        return deferred.promise;
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const runPromise = runNextWalmartBatchWave(harness.deps, identity(started));
    await waitUntil(() => deferredSearches.length === 3);
    const claimed = expectStored(harness.storage.peek());

    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(harness.deps, {
        jobId: claimed.jobId,
        batchId: claimed.batchId,
      }),
    );
    expect(canceled.status).toBe("canceled");
    expect(canceled.terminalOutput?.status).toBe("canceled");

    for (const [index, deferred] of deferredSearches.entries()) {
      deferred.resolve({
        status: "complete",
        candidates: [candidate(`late-${index}`, `late item ${index}`)],
        diagnosticCode: null,
      });
    }
    const lateRun = expectSnapshot(await runPromise);
    const finalStored = expectStored(harness.storage.peek());

    expect(lateRun.status).toBe("canceled");
    expect(finalStored.status).toBe("canceled");
    expect(finalStored.terminalOutput?.status).toBe("canceled");
    expect(finalStored.results.every((result) => result.status === "canceled")).toBe(true);
    expect([...new Set(harness.stats.closedTabs)].sort()).toEqual(harness.stats.createdTabs.sort());
  });

  it("keeps canceled as a monotonic terminal state", async () => {
    const harness = makeHarness(makeRequests(4));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(harness.deps, {
        jobId: started.jobId,
        batchId: started.batchId,
      }),
    );

    const afterRun = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(canceled)));
    expect(afterRun.status).toBe("canceled");
    expect(afterRun.terminalOutput?.status).toBe("canceled");
    expect(expectStored(harness.storage.peek()).status).toBe("canceled");
  });

  it("closes and poisons a request-timeout tab and never reuses it", async () => {
    const never = new Promise<BatchSearchTabResult>(() => undefined);
    const harness = makeHarness(makeRequests(2), {
      concurrency: 1,
      requestTimeoutMs: 5,
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        return request.requestId === "item-0"
          ? never
          : {
              status: "complete",
              candidates: [candidate("candidate-item-1", "item 1 product")],
              diagnosticCode: null,
            };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    snapshot = await runWave(harness, snapshot);
    const poisonedTab = harness.stats.createdTabs[0];
    expect(snapshot.poisonedWorkerTabCount).toBe(1);
    expect(harness.stats.closedTabs).toContain(poisonedTab);

    snapshot = await runWave(harness, snapshot);
    expect(harness.stats.createdTabs[1]).not.toBe(poisonedTab);
    expect(harness.stats.navigations.some((nav) => nav.tabId === poisonedTab && nav.url.includes("item%201"))).toBe(
      false,
    );
    expect(snapshot.terminalOutput?.status).toBe("partial");
  });

  it("preserves completed results before a wave timeout and discards late completions", async () => {
    const deferred = [makeDeferred<BatchSearchTabResult>(), makeDeferred<BatchSearchTabResult>()];
    const harness = makeHarness(makeRequests(3), {
      requestTimeoutMs: 1000,
      waveTimeoutMs: 10,
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        if (request.requestId === "item-0") {
          return {
            status: "complete",
            candidates: [candidate("candidate-item-0", "item 0 product")],
            diagnosticCode: null,
          };
        }
        return deferred[Number(request.requestId.slice(-1)) - 1]!.promise;
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const snapshot = await runWave(harness, started);

    expect(snapshot.terminalOutput?.status).toBe("partial");
    expect(snapshot.terminalOutput?.results[0]?.status).toBe("complete");
    expect(snapshot.terminalOutput?.results.slice(1).every((result) => result.diagnosticCode === "BATCH_WAVE_TIMEOUT")).toBe(
      true,
    );
    expect(harness.stats.closedTabs.sort()).toEqual(harness.stats.createdTabs.sort());

    deferred.forEach((entry, index) =>
      entry.resolve({
        status: "complete",
        candidates: [candidate(`late-${index}`, `late product ${index}`)],
        diagnosticCode: null,
      }),
    );
    await delay(0);
    expect(expectStored(harness.storage.peek()).terminalOutput?.completedCount).toBe(1);
  });

  it("allows only one simultaneous RUN_NEXT_WAVE caller to obtain the lease", async () => {
    const deferredSearches: Array<Deferred<BatchSearchTabResult>> = [];
    const harness = makeHarness(makeRequests(3), {
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        const deferred = makeDeferred<BatchSearchTabResult>();
        deferredSearches.push(deferred);
        return deferred.promise;
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const first = runNextWalmartBatchWave(harness.deps, identity(started));
    await waitUntil(() => deferredSearches.length === 3);
    const second = await runNextWalmartBatchWave(harness.deps, identity(started));

    expectError(second, "BATCH_WAVE_ALREADY_RUNNING");
    expect(harness.stats.searches).toEqual(["item-0", "item-1", "item-2"]);

    deferredSearches.forEach((deferred, index) =>
      deferred.resolve({
        status: "complete",
        candidates: [candidate(`candidate-item-${index}`, `item ${index} product`)],
        diagnosticCode: null,
      }),
    );
    const firstResult = expectSnapshot(await first);
    expect(firstResult.terminalOutput?.internalSearchCount).toBe(3);
  });

  it("rejects stale side panel mutations for the wrong job", async () => {
    const harness = makeHarness(makeRequests(4));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const wrong = { jobId: "old-job", batchId: "old-batch", expectedGeneration: started.generation };

    expectError(await runNextWalmartBatchWave(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expectError(await cancelWalmartBatchJob(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expectError(await markWalmartBatchJobOutputDelivered(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expectError(await clearWalmartBatchJob(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expect(expectStored(harness.storage.peek()).status).toBe("running");
  });

  it("does not let stale MARK_DELIVERED or CLEAR mutate a newer job", async () => {
    const harness = makeHarness(makeRequests(1));
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    snapshot = await runWave(harness, snapshot);
    const oldIdentity = { jobId: snapshot.jobId, batchId: snapshot.batchId };
    await markWalmartBatchJobOutputDelivered(harness.deps, oldIdentity);
    await clearWalmartBatchJob(harness.deps, oldIdentity);

    const newerToolCall = makeToolCall("newer", makeRequests(1));
    const newer = await startWalmartBatchJob(newerToolCall, "conversation-b", harness.deps);

    expectError(
      await markWalmartBatchJobOutputDelivered(harness.deps, oldIdentity),
      "BATCH_JOB_ID_MISMATCH",
    );
    expectError(await clearWalmartBatchJob(harness.deps, oldIdentity), "BATCH_JOB_ID_MISMATCH");
    expect(expectStored(harness.storage.peek()).jobId).toBe(newer.jobId);
  });

  it("repairs an abandoned service-worker wave lease exactly once", async () => {
    const harness = makeHarness(makeRequests(5));
    const snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    await runWave(harness, snapshot);
    const interrupted = expectStored(harness.storage.peek());
    const abandonedGeneration = interrupted.generation + 1;
    interrupted.generation = abandonedGeneration;
    interrupted.activeWaveLeaseId = "wave-abandoned";
    interrupted.activeWaveGeneration = abandonedGeneration;
    interrupted.activeWaveStartedAt = "2026-08-01T00:00:03.000Z";
    interrupted.activeRequests = [
      {
        requestId: "item-3",
        operationId: "op-abandoned",
        waveLeaseId: "wave-abandoned",
        generation: abandonedGeneration,
        tabId: 999,
        slot: 0,
        attempt: 0,
        startedAt: "2026-08-01T00:00:03.000Z",
      },
    ];
    interrupted.pendingRequestIds = ["item-4"];
    interrupted.workerTabIds = [999];
    harness.storage.replace(interrupted);
    resetBatchJobRuntimeStateForTests();

    const repaired = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(interrupted)));
    expect(repaired.diagnosticCode).toBe("BATCH_JOB_RESUMED_AFTER_INTERRUPTION");
    expect(repaired.pendingCount).toBe(2);
    expect(repaired.completed).toBe(3);
    expect(harness.stats.closedTabs).toContain(999);

    const completed = await runWave(harness, repaired);
    expect(completed.terminalOutput?.status).toBe("complete");
    expect(harness.stats.searches.filter((requestId) => requestId === "item-0")).toHaveLength(1);
    expect(harness.stats.searches.filter((requestId) => requestId === "item-3")).toHaveLength(1);
  });

  it("stops stale build resumes before running another wave", async () => {
    const harness = makeHarness(makeRequests(4), {
      buildIdentity: buildIdentity("oldbuild"),
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    const newBuildHarness = makeHarness(makeRequests(4), {
      storage: harness.storage,
      buildIdentity: buildIdentity("newbuild"),
    });
    const snapshot = expectSnapshot(await runNextWalmartBatchWave(newBuildHarness.deps, identity(started)));

    expect(snapshot.status).toBe("failed");
    expect(snapshot.diagnosticCode).toBe("BATCH_JOB_STALE_EXTENSION_BUILD");
    expect(snapshot.terminalOutput?.status).toBe("failed");
    expect(newBuildHarness.stats.searches).toEqual([]);
  });

  it("rejects stale generation claims when no wave is active", async () => {
    const harness = makeHarness(makeRequests(4));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    await runWave(harness, started);

    expectError(
      await runNextWalmartBatchWave(harness.deps, {
        jobId: started.jobId,
        batchId: started.batchId,
        expectedGeneration: started.generation,
      }),
      "BATCH_JOB_GENERATION_MISMATCH",
    );
  });

  it("returns one schema-valid canceled terminal model output with zero writes and checkout false", async () => {
    const harness = makeHarness(makeRequests(3));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(harness.deps, {
        jobId: started.jobId,
        batchId: started.batchId,
      }),
    );
    const output = BatchSearchWalmartProductsOutputSchema.parse(
      canceled.terminalOutput,
    ) as BatchSearchWalmartProductsOutput;

    expect(output.status).toBe("canceled");
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
    expect(output.results).toHaveLength(3);
  });

  it("uses typed timeouts for promises that would otherwise never settle", async () => {
    await expect(withTimeout(new Promise(() => undefined), 5, "BATCH_REQUEST_TIMEOUT")).rejects.toBeInstanceOf(
      BatchJobTimeoutError,
    );
  });
});

function identity(snapshot: BatchJobSnapshot | PersistedBatchJob) {
  return {
    jobId: snapshot.jobId,
    batchId: snapshot.batchId,
    expectedGeneration: snapshot.generation,
  };
}

async function runWave(
  harness: ReturnType<typeof makeHarness>,
  snapshot: BatchJobSnapshot,
): Promise<BatchJobSnapshot> {
  harness.advance(1000);
  return expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
}

function expectSnapshot(response: BatchJobResponse): BatchJobSnapshot {
  if (response.ok === false) {
    throw new Error(response.code);
  }
  if ("job" in response) {
    throw new Error("Expected a batch job snapshot.");
  }
  return response;
}

function expectError(response: BatchJobResponse | { ok: true }, code: BatchJobErrorCode): void {
  expect(response).toMatchObject({ ok: false, code });
}

function expectStored(job: PersistedBatchJob | null): PersistedBatchJob {
  if (!job) {
    throw new Error("Expected stored batch job.");
  }
  return job;
}

function makeHarness(
  requests: BatchSearchWalmartRequest[],
  options: {
    storage?: ReturnType<typeof makeStorage>;
    buildIdentity?: SmartCartBuildIdentity;
    concurrency?: number;
    requestTimeoutMs?: number;
    waveTimeoutMs?: number;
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
    concurrency: options.concurrency ?? 3,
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
    requestTimeoutMs: options.requestTimeoutMs ?? 100,
    waveTimeoutMs: options.waveTimeoutMs ?? 200,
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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }
    await delay(1);
  }
}

function clone<T>(value: T): T {
  return value === null ? value : JSON.parse(JSON.stringify(value));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
