import type {
  BatchSearchResult,
  BatchSearchWalmartRequest,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  ToolCall,
} from "@smartcart/contracts";
import { BatchSearchCache } from "@smartcart/retailer-core/walmart-batch-shopping";
import {
  cancelWalmartBatchJob,
  resetBatchJobRuntimeStateForTests,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  type BatchJobResponse,
  type BatchJobSnapshot,
  type BatchJobStorage,
  type PersistedBatchJob,
  type WalmartBatchJobDeps,
} from "../apps/extension/src/background/walmartBatchJob.js";
import type { BatchSearchTabResult } from "../apps/extension/src/background/walmartBatchSearch.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

const benchmarkStartedAt = performance.now();
const ordinary = await runOrdinaryBenchmark();
const cancelLate = await runCancelLateCompletionBenchmark();
const duplicateWave = await runDuplicateWaveBenchmark();
const timeoutPoison = await runTimeoutPoisonBenchmark();
const elapsedMs = Math.round(performance.now() - benchmarkStartedAt);

console.log(
  JSON.stringify(
    {
      benchmark: "batch-cart",
      status: ordinary.status,
      requestCount: ordinary.requestCount,
      waves: ordinary.waves,
      progress: ordinary.progress,
      maxActiveSearches: ordinary.maxActiveSearches,
      workerTabsCreated: ordinary.workerTabsCreated,
      workerTabsClosed: ordinary.workerTabsClosed,
      internalSearchCount: ordinary.internalSearchCount,
      cartReads: ordinary.cartReads,
      logicalModelToolOutputs: ordinary.logicalModelToolOutputs,
      zeroWriteActions: ordinary.zeroWriteActions,
      checkoutInvoked: ordinary.checkoutInvoked,
      raceChecks: {
        cancelDuringInFlightWave: cancelLate.canceledPersisted,
        lateCompletionAfterCancellationDiscarded: cancelLate.lateCompletionDiscarded,
        duplicateRunNextWaveRejected: duplicateWave.duplicateRejected,
        duplicateRunDidNotDuplicateRequests: duplicateWave.noRequestDuplicated,
        requestTimeoutPoisonedWorker: timeoutPoison.poisonedWorkerClosed,
        lateCompletionAfterTimeoutDiscarded: timeoutPoison.lateCompletionDiscarded,
        poisonedTabNotReused: timeoutPoison.poisonedTabNotReused,
      },
      elapsedMs,
    },
    null,
    2,
  ),
);

async function runOrdinaryBenchmark() {
  resetBatchJobRuntimeStateForTests();
  const harness = makeHarness(makeRequests(15), {
    searchRequestInTab: async (_tabId, request) => {
      harness.stats.searches.push(request.requestId);
      harness.stats.activeSearches += 1;
      harness.stats.maxActiveSearches = Math.max(
        harness.stats.maxActiveSearches,
        harness.stats.activeSearches,
      );
      await delay(5);
      harness.stats.activeSearches -= 1;
      return {
        status: "complete",
        candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
        diagnosticCode: null,
      };
    },
  });
  let snapshot = await startWalmartBatchJob(
    harness.toolCall,
    "00000000-0000-4000-8000-000000000056",
    harness.deps,
  );
  const progress: number[] = [];
  let logicalModelToolOutputs = 0;
  while (!snapshot.terminalOutput) {
    harness.advance(1000);
    snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
    progress.push(snapshot.completed);
  }
  logicalModelToolOutputs += 1;
  const output = snapshot.terminalOutput;
  if (
    output.status !== "complete" ||
    output.zeroWriteActions !== true ||
    output.checkoutInvoked !== false
  ) {
    throw new Error("Ordinary benchmark failed safety assertions.");
  }
  if (snapshot.currentWave !== 5) {
    throw new Error(`Expected 5 waves; observed ${snapshot.currentWave}.`);
  }
  if (harness.stats.maxActiveSearches > 3) {
    throw new Error(`Expected max concurrency <= 3; observed ${harness.stats.maxActiveSearches}.`);
  }
  if (harness.stats.cartReads !== 1) {
    throw new Error(`Expected exactly one cart read; observed ${harness.stats.cartReads}.`);
  }
  return {
    status: output.status,
    requestCount: output.results.length,
    waves: snapshot.currentWave,
    progress,
    maxActiveSearches: harness.stats.maxActiveSearches,
    workerTabsCreated: harness.stats.createdTabs.length,
    workerTabsClosed: harness.stats.closedTabs.length,
    internalSearchCount: output.internalSearchCount,
    cartReads: harness.stats.cartReads,
    logicalModelToolOutputs,
    zeroWriteActions: output.zeroWriteActions,
    checkoutInvoked: output.checkoutInvoked,
  };
}

async function runCancelLateCompletionBenchmark() {
  resetBatchJobRuntimeStateForTests();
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
  const running = runNextWalmartBatchWave(harness.deps, identity(started));
  await waitUntil(() => deferredSearches.length === 3);
  const claimed = expectStored(harness.storage.peek());
  const canceled = expectSnapshot(
    await cancelWalmartBatchJob(harness.deps, {
      jobId: claimed.jobId,
      batchId: claimed.batchId,
    }),
  );
  deferredSearches.forEach((deferred, index) =>
    deferred.resolve({
      status: "complete",
      candidates: [candidate(`late-${index}`, `late item ${index}`)],
      diagnosticCode: null,
    }),
  );
  const late = expectSnapshot(await running);
  const stored = expectStored(harness.storage.peek());
  return {
    canceledPersisted: canceled.status === "canceled" && stored.status === "canceled",
    lateCompletionDiscarded:
      late.status === "canceled" &&
      stored.results.every((result) => result.status === "canceled"),
  };
}

async function runDuplicateWaveBenchmark() {
  resetBatchJobRuntimeStateForTests();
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
  const duplicate = await runNextWalmartBatchWave(harness.deps, identity(started));
  deferredSearches.forEach((deferred, index) =>
    deferred.resolve({
      status: "complete",
      candidates: [candidate(`candidate-${index}`, `item ${index}`)],
      diagnosticCode: null,
    }),
  );
  await first;
  const counts = countBy(harness.stats.searches);
  return {
    duplicateRejected: duplicate.ok === false && duplicate.code === "BATCH_WAVE_ALREADY_RUNNING",
    noRequestDuplicated: [...counts.values()].every((count) => count === 1),
  };
}

async function runTimeoutPoisonBenchmark() {
  resetBatchJobRuntimeStateForTests();
  const timedOut = makeDeferred<BatchSearchTabResult>();
  const harness = makeHarness(makeRequests(2), {
    concurrency: 1,
    requestTimeoutMs: 5,
    searchRequestInTab: async (_tabId, request) => {
      harness.stats.searches.push(request.requestId);
      return request.requestId === "item-0"
        ? timedOut.promise
        : {
            status: "complete",
            candidates: [candidate("candidate-item-1", "item 1 product")],
            diagnosticCode: null,
          };
    },
  });
  let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  const poisonedTab = harness.stats.createdTabs[0]!;
  const stateAfterTimeout = JSON.stringify(expectStored(harness.storage.peek()).results);
  timedOut.resolve({
    status: "complete",
    candidates: [candidate("late-timeout", "late timeout")],
    diagnosticCode: null,
  });
  await delay(0);
  const lateCompletionDiscarded =
    JSON.stringify(expectStored(harness.storage.peek()).results) === stateAfterTimeout;
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  const counts = countBy(harness.stats.searches);
  return {
    poisonedWorkerClosed: harness.stats.closedTabs.includes(poisonedTab),
    lateCompletionDiscarded,
    poisonedTabNotReused: !harness.stats.navigations.some(
      (navigation) => navigation.tabId === poisonedTab && navigation.url.includes("item%201"),
    ),
    noRequestDuplicated: [...counts.values()].every((count) => count === 1),
    finalStatus: snapshot.terminalOutput?.status,
  };
}

function identity(snapshot: BatchJobSnapshot | PersistedBatchJob) {
  return {
    jobId: snapshot.jobId,
    batchId: snapshot.batchId,
    expectedGeneration: snapshot.generation,
  };
}

function expectSnapshot(response: BatchJobResponse): BatchJobSnapshot {
  if (response.ok === false) {
    throw new Error(response.code);
  }
  if ("job" in response) {
    throw new Error("Expected batch snapshot.");
  }
  return response;
}

function expectStored(job: PersistedBatchJob | null): PersistedBatchJob {
  if (!job) {
    throw new Error("Expected stored job.");
  }
  return job;
}

function makeHarness(
  requests: BatchSearchWalmartRequest[],
  options: {
    concurrency?: number;
    requestTimeoutMs?: number;
    waveTimeoutMs?: number;
    searchRequestInTab?: WalmartBatchJobDeps["searchRequestInTab"];
  } = {},
) {
  const stats = {
    activeSearches: 0,
    maxActiveSearches: 0,
    createdTabs: [] as number[],
    closedTabs: [] as number[],
    navigations: [] as Array<{ tabId: number; url: string }>,
    searches: [] as string[],
    cartReads: 0,
    nextTabId: 100,
  };
  let now = Date.parse("2026-08-01T00:00:00.000Z");
  const storage = makeStorage();
  const buildIdentity: SmartCartBuildIdentity = {
    commit: "benchmark",
    buildTime: "2026-08-01T00:00:00.000Z",
    extensionVersion: "0.1.1",
    buildMode: "benchmark",
  };
  const toolCall: ToolCall = {
    callId: "benchmark-batch",
    toolName: "batch_search_walmart_products",
    arguments: { jobId: "benchmark-weekly", requests, refresh: false },
    turnId: "00000000-0000-4000-8000-000000000055",
    openAIResponseId: "benchmark-response",
  };
  const deps: WalmartBatchJobDeps = {
    storage: storage.storage,
    concurrency: options.concurrency ?? 3,
    schemaVersion: "0.1.1:benchmark",
    buildIdentity,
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
      (async (_tabId, request) => ({
        status: "complete",
        candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
        diagnosticCode: null,
      })),
    cache: new BatchSearchCache<BatchSearchResult>(10 * 60 * 1000, () => now),
    requestTimeoutMs: options.requestTimeoutMs ?? 1000,
    waveTimeoutMs: options.waveTimeoutMs ?? 2000,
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
    mealUses: ["benchmark"],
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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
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

function countBy(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function clone<T>(value: T): T {
  return value === null ? value : JSON.parse(JSON.stringify(value));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
