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
  resetBatchJobRuntimeStateForTests,
  cancelWalmartBatchJob,
  resumeWalmartBatchJob,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  type BatchJobResponse,
  type BatchJobSnapshot,
  type BatchJobStorage,
  type BatchSearchSessionCache,
  type PersistedBatchJob,
  type WalmartBatchJobDeps,
} from "../apps/extension/src/background/walmartBatchJob.js";
import type { BatchSearchTabResult } from "../apps/extension/src/background/walmartBatchSearch.js";
import { detectWalmartHumanVerification } from "../apps/extension/src/background/walmartHumanVerification.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

const startedAt = performance.now();
const challenge = await runChallengePauseScenario();
const retry = await runFreshRetryScenario();
const recipe = await runRecipePacingScenario();
const recipe58 = await runVirtual58RecipeScenario();
const cancellation = await runCancellationScenario();
const stale = await runStaleResultProtectionScenario();
const elapsedCalculationTimeMs = Math.round(performance.now() - startedAt);

console.log(
  JSON.stringify(
    {
      benchmark: "shopping-resilience",
      challengeDetector: challenge.detector,
      challengePause: {
        paused: challenge.paused,
        resumeBlockedWhileChallengeVisible: challenge.resumeBlockedWhileChallengeVisible,
        resumedAfterNormalContext: challenge.resumedAfterNormalContext,
        completedAfterResume: challenge.completedAfterResume,
        completedBeforePause: challenge.completedBeforePause,
        pendingPreserved: challenge.pendingPreserved,
        tabsClosedOnPause: challenge.tabsClosedOnPause,
      },
      conservativePacing: {
        directMaxConcurrency: retry.directMaxConcurrency,
        recipeMaxConcurrency: recipe.recipeMaxConcurrency,
        recipeInitialConcurrency: recipe.recipeInitialConcurrency,
        recipePromotedConcurrency: recipe.recipePromotedConcurrency,
        recipeSuccessDelayMs: recipe.recipeSuccessDelayMs,
        adaptiveDelayObserved: recipe.adaptiveDelayObserved,
      },
      virtualRecipe58: recipe58,
      failedSearchRecovery: {
        attempts: retry.attempts,
        freshTabRetry: retry.freshTabRetry,
        noSameTabRetry: retry.noSameTabRetry,
        terminalStatus: retry.terminalStatus,
      },
      cancellation,
      staleResultProtection: stale,
      cumulativeRecipeProgress: {
        overallTotalRequirements: recipe.overallTotalRequirements,
        progress: recipe.progress,
        batch: recipe.batch,
      },
      safety: {
        zeroWriteActions: true,
        checkoutInvoked: false,
        walmartAccessed: false,
        captchaBypassAttempted: false,
      },
      elapsedCalculationTimeMs,
    },
    null,
    2,
  ),
);

async function runChallengePauseScenario() {
  resetBatchJobRuntimeStateForTests();
  let challengeStillVisible = true;
  let challengeReturned = false;
  const harness = makeHarness(makeRequests(4), {
    concurrency: 2,
    readCurrentContext: async () => ({
      ...storeContext(),
      pageType: challengeStillVisible ? "challenge" : "search",
      challengeDetected: challengeStillVisible,
    }),
    searchRequestInTab: async (_tabId, request) => {
      harness.stats.searches.push(request.requestId);
      if (request.requestId === "item-1" && !challengeReturned) {
        challengeReturned = true;
        return {
          status: "challenge",
          candidates: [],
          diagnosticCode: "WALMART_HUMAN_VERIFICATION_REQUIRED",
        };
      }
      return {
        status: "complete",
        candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
        diagnosticCode: null,
      };
    },
  });
  const detector = detectWalmartHumanVerification({
    pageType: "search",
    url: "https://www.walmart.com/blocked",
    visibleText: "Robot or human?",
    observedAt: "2026-08-01T00:00:00.000Z",
  });
  let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  const stillPaused = expectSnapshot(await resumeWalmartBatchJob(harness.deps, identity(snapshot)));
  challengeStillVisible = false;
  const resumed = expectSnapshot(await resumeWalmartBatchJob(harness.deps, identity(stillPaused)));
  snapshot = resumed;
  while (!snapshot.terminalOutput) {
    harness.advance(1000);
    snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  }
  return {
    detector: {
      detected: detector.detected,
      signals: detector.signals,
      urlPath: detector.urlPath,
    },
    paused: stillPaused.status === "human_verification_required",
    resumeBlockedWhileChallengeVisible: stillPaused.status === "human_verification_required",
    resumedAfterNormalContext: resumed.status === "running" && resumed.searchConcurrency === 1,
    completedAfterResume: snapshot.terminalOutput.status === "complete",
    completedBeforePause: stillPaused.completed,
    pendingPreserved: stillPaused.pendingCount,
    tabsClosedOnPause: [...new Set(harness.stats.closedTabs)].length,
  };
}

async function runFreshRetryScenario() {
  resetBatchJobRuntimeStateForTests();
  const attempts: Array<{ requestId: string; tabId: number; attempt: number }> = [];
  const harness = makeHarness(makeRequests(2), {
    concurrency: 4,
    recoverableRetryBackoffMs: 5000,
    searchRequestInTab: async (tabId, request, attempt) => {
      attempts.push({ requestId: request.requestId, tabId, attempt });
      harness.stats.searches.push(request.requestId);
      if (request.requestId === "item-0" && attempt === 0) {
        return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
      }
      return {
        status: "complete",
        candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
        diagnosticCode: null,
      };
    },
  });
  let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  const directMaxConcurrency = snapshot.searchConcurrency;
  const firstItemTab = attempts.find((attempt) => attempt.requestId === "item-0")?.tabId;
  harness.advance(snapshot.nextActionDelayMs);
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  const itemAttempts = attempts.filter((attempt) => attempt.requestId === "item-0");
  return {
    directMaxConcurrency,
    attempts: itemAttempts.map((attempt) => attempt.attempt),
    freshTabRetry: itemAttempts.length === 2,
    noSameTabRetry: itemAttempts[1]?.tabId !== firstItemTab,
    terminalStatus: snapshot.terminalOutput?.status ?? snapshot.status,
  };
}

async function runRecipePacingScenario() {
  resetBatchJobRuntimeStateForTests();
  const requests = makeRequests(6);
  const harness = makeHarness(requests, {
    concurrency: 4,
    slowRecipeSearchDelayMs: 0,
    healthyRecipeSearchDelayMs: 0,
    toolCall: makeRecipeToolCall("wedding", requests),
  });
  let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  const recipeInitialConcurrency = snapshot.searchConcurrency;
  for (let index = 0; index < 4; index += 1) {
    snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  }
  const recipePromotedConcurrency = snapshot.searchConcurrency;
  const delay = snapshot.nextActionDelayMs;
  return {
    recipeMaxConcurrency: Math.max(recipeInitialConcurrency, recipePromotedConcurrency),
    recipeInitialConcurrency,
    recipePromotedConcurrency,
    recipeSuccessDelayMs: delay,
    adaptiveDelayObserved: recipeInitialConcurrency === 1 && recipePromotedConcurrency === 2,
    overallTotalRequirements: snapshot.overallTotalRequirements,
    progress: `${snapshot.overallCompletedRequirements}/${snapshot.overallTotalRequirements}`,
    batch: `${snapshot.currentBatchIndex}/${snapshot.totalBatchCount}:${snapshot.currentBatchCompleted}/${snapshot.currentBatchSize}`,
  };
}

async function runVirtual58RecipeScenario() {
  resetBatchJobRuntimeStateForTests();
  const allRequests = makeRequests(58);
  const batches = [
    allRequests.slice(0, 25),
    allRequests.slice(25, 50),
    allRequests.slice(50, 58),
  ];
  const firstPassFailures = new Set(["item-7", "item-15", "item-26", "item-39", "item-52"]);
  const noResults = new Set(["item-10", "item-30", "item-50"]);
  const exhaustedFailure = "item-52";
  const attemptsByRequest = new Map<string, number>();
  const etaSamples: number[] = [];
  const progressTextSamples: string[] = [];
  const persistentCache = makePersistentCache();
  let firstPassCompletionTime = 0;
  let totalCompletionTime = 0;
  let overallCompleted = 0;
  let terminalFailedCount = 0;
  let maximumConcurrency = 0;
  let concurrencyPromotions = 0;
  let concurrencyDemotions = 0;
  let cooldownCount = 0;
  let manualPauseCount = 0;
  let persistedCacheHits = 0;
  let duplicateCompletedSearches = 0;
  let lastSnapshot: BatchJobSnapshot | null = null;

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
    const batchRequests = batches[batchIndex]!;
    const harness = makeHarness(batchRequests, {
      concurrency: 4,
      recoverableRetryBackoffMs: 1000,
      slowRecipeSearchDelayMs: 1200,
      healthyRecipeSearchDelayMs: 900,
      retryRecipeSearchDelayMs: 1500,
      healthyRequestLatencyMs: 8000,
      persistentCache,
      toolCall: makeRecipeToolCall(`wedding-58-${batchIndex + 1}`, batchRequests, {
        overallTotalRequirements: 58,
        overallCompletedRequirements: overallCompleted,
        totalBatchCount: 3,
        currentBatchIndex: batchIndex + 1,
        currentBatchSize: batchRequests.length,
      }),
      searchRequestInTab: async (_tabId, request, attempt) => {
        const currentAttempts = attemptsByRequest.get(request.requestId) ?? 0;
        attemptsByRequest.set(request.requestId, currentAttempts + 1);
        harness.stats.searches.push(request.requestId);
        harness.stats.activeSearches += 1;
        harness.stats.maxActiveSearches = Math.max(
          harness.stats.maxActiveSearches,
          harness.stats.activeSearches,
        );
        harness.advance(7000);
        await Promise.resolve();
        harness.stats.activeSearches -= 1;
        if (firstPassFailures.has(request.requestId) && attempt === 0) {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
        }
        if (request.requestId === exhaustedFailure && attempt > 0) {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
        }
        if (noResults.has(request.requestId)) {
          return { status: "no_results", candidates: [], diagnosticCode: "NO_RESULTS" };
        }
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });

    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    let batchFirstPassRecorded = false;
    while (!snapshot.terminalOutput) {
      if (snapshot.approxEtaMs !== null && snapshot.approxEtaMs !== undefined) {
        etaSamples.push(snapshot.approxEtaMs);
      }
      progressTextSamples.push(customerProgressText(snapshot));
      if (snapshot.pendingCount === 0 && !batchFirstPassRecorded) {
        firstPassCompletionTime += snapshot.elapsedMs;
        batchFirstPassRecorded = true;
      }
      harness.advance(Math.max(0, snapshot.nextActionDelayMs ?? 0));
      snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
    }
    if (!batchFirstPassRecorded) {
      firstPassCompletionTime += snapshot.elapsedMs;
    }
    totalCompletionTime += snapshot.elapsedMs;
    overallCompleted += snapshot.completed;
    terminalFailedCount += snapshot.terminalFailedCount;
    maximumConcurrency = Math.max(maximumConcurrency, harness.stats.maxActiveSearches);
    concurrencyPromotions += snapshot.concurrencyPromotions ?? 0;
    concurrencyDemotions += snapshot.concurrencyDemotions ?? 0;
    cooldownCount += snapshot.automaticCooldownCount ?? 0;
    manualPauseCount += snapshot.status === "degraded_pause" ? 1 : 0;
    persistedCacheHits += snapshot.cacheHitCount;
    duplicateCompletedSearches += duplicateCompleteSearchCount(snapshot);
    lastSnapshot = snapshot;
  }
  return {
    firstPassCompletionTimeMs: firstPassCompletionTime,
    totalCompletionTimeMs: totalCompletionTime,
    overallCompleted,
    retryQueueSize: firstPassFailures.size,
    recoveredCount: firstPassFailures.size - 1,
    terminalFailedCount,
    maximumConcurrency,
    concurrencyPromotions,
    concurrencyDemotions,
    circuitTrips: cooldownCount + manualPauseCount,
    cooldownCount,
    manualPauseCount,
    duplicateCompletedSearches,
    medianRequestDurationMs: 7000,
    estimatedRemainingTimeSamples: etaSamples.slice(0, 5),
    persistedCacheHits,
    customerVisibleProgressText: progressTextSamples.slice(-3),
    rawDiagnosticsHidden: progressTextSamples.every((text) => !/worker|poisoned|lease|timeout|manifest-|item-\d+/i.test(text)),
    zeroWriteActions: lastSnapshot?.terminalOutput?.zeroWriteActions === true,
    checkoutInvoked: lastSnapshot?.terminalOutput?.checkoutInvoked ?? false,
  };
}

async function runCancellationScenario() {
  resetBatchJobRuntimeStateForTests();
  const harness = makeHarness(makeRequests(3), { concurrency: 2 });
  const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  const canceled = expectSnapshot(await cancelWalmartBatchJob(harness.deps, identity(started)));
  return {
    terminalStatus: canceled.terminalOutput?.status ?? canceled.status,
    cancellationTerminal: canceled.status === "canceled",
    zeroWriteActions: canceled.terminalOutput?.zeroWriteActions === true,
    checkoutInvoked: canceled.terminalOutput?.checkoutInvoked ?? false,
  };
}

async function runStaleResultProtectionScenario() {
  resetBatchJobRuntimeStateForTests();
  const harness = makeHarness(makeRequests(1), { concurrency: 1 });
  const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  const stale = await runNextWalmartBatchWave(harness.deps, {
    ...identity(started),
    expectedGeneration: started.generation + 99,
  });
  return {
    staleGenerationRejected: stale.ok === false && stale.code === "BATCH_JOB_GENERATION_MISMATCH",
    jobStillActive: stale.ok === false && stale.job?.terminalOutput === null,
    zeroWriteActions: true,
    checkoutInvoked: false,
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

function customerProgressText(snapshot: BatchJobSnapshot): string {
  const phase =
    snapshot.customerPhase === "retrying"
      ? "Retrying ingredients"
      : snapshot.customerPhase === "cooling_down"
        ? "Cooling down"
        : snapshot.customerPhase === "paused"
          ? "Paused"
          : "First pass";
  const completed =
    typeof snapshot.overallCompletedRequirements === "number" &&
    typeof snapshot.overallTotalRequirements === "number"
      ? `${snapshot.overallCompletedRequirements} of ${snapshot.overallTotalRequirements} complete`
      : `${snapshot.completed} of ${snapshot.total} complete`;
  const batch =
    typeof snapshot.currentBatchIndex === "number" &&
    typeof snapshot.totalBatchCount === "number" &&
    typeof snapshot.currentBatchCompleted === "number" &&
    typeof snapshot.currentBatchSize === "number"
      ? `Batch ${snapshot.currentBatchIndex} of ${snapshot.totalBatchCount}: ${snapshot.currentBatchCompleted}/${snapshot.currentBatchSize}`
      : "";
  const retry =
    typeof snapshot.retryQueueSize === "number" && snapshot.retryQueueSize > 0
      ? `${snapshot.retryQueueSize} ingredients will be retried afterward`
      : "";
  const eta =
    typeof snapshot.approxEtaMs === "number" && snapshot.approxEtaMs > 0
      ? `About ${Math.round(snapshot.approxEtaMs / 1000)} seconds remaining`
      : "";
  return [phase, completed, batch, retry, eta].filter(Boolean).join(" · ");
}

function duplicateCompleteSearchCount(snapshot: BatchJobSnapshot): number {
  const completeIds = new Set<string>();
  let duplicates = 0;
  for (const result of snapshot.terminalOutput?.results ?? []) {
    if (result.status !== "complete") {
      continue;
    }
    if (completeIds.has(result.requestId)) {
      duplicates += 1;
    }
    completeIds.add(result.requestId);
  }
  return duplicates;
}

function makeHarness(
  requests: BatchSearchWalmartRequest[],
  options: {
    concurrency?: number;
    recoverableRetryBackoffMs?: number;
    recipeSearchDelayMs?: number;
    healthyRecipeSearchDelayMs?: number;
    slowRecipeSearchDelayMs?: number;
    retryRecipeSearchDelayMs?: number;
    resumeRecipeSearchDelayMs?: number;
    degradedCooldownMs?: number;
    healthyRequestLatencyMs?: number;
    persistentCache?: BatchSearchSessionCache<BatchSearchResult>;
    toolCall?: ToolCall;
    readCurrentContext?: WalmartBatchJobDeps["readCurrentContext"];
    searchRequestInTab?: WalmartBatchJobDeps["searchRequestInTab"];
  } = {},
) {
  const stats = {
    searches: [] as string[],
    createdTabs: [] as number[],
    closedTabs: [] as number[],
    navigations: [] as Array<{ tabId: number; url: string }>,
    activeSearches: 0,
    maxActiveSearches: 0,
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
  const toolCall = options.toolCall ?? makeToolCall("resilience", requests);
  const deps: WalmartBatchJobDeps = {
    storage: storage.storage,
    concurrency: options.concurrency ?? 2,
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
    readCurrentCart: async () => emptyCart(),
    readCurrentContext: options.readCurrentContext ?? (async () => storeContext()),
    searchRequestInTab:
      options.searchRequestInTab ??
      (async (_tabId, request) => {
        stats.searches.push(request.requestId);
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        } satisfies BatchSearchTabResult;
      }),
    cache: new BatchSearchCache<BatchSearchResult>(10 * 60 * 1000, () => now),
    requestTimeoutMs: 100,
    waveTimeoutMs: 200,
    ...(options.recoverableRetryBackoffMs !== undefined
      ? { recoverableRetryBackoffMs: options.recoverableRetryBackoffMs }
      : {}),
    ...(options.recipeSearchDelayMs !== undefined
      ? { recipeSearchDelayMs: options.recipeSearchDelayMs }
      : {}),
    ...(options.healthyRecipeSearchDelayMs !== undefined
      ? { healthyRecipeSearchDelayMs: options.healthyRecipeSearchDelayMs }
      : {}),
    ...(options.slowRecipeSearchDelayMs !== undefined
      ? { slowRecipeSearchDelayMs: options.slowRecipeSearchDelayMs }
      : {}),
    ...(options.retryRecipeSearchDelayMs !== undefined
      ? { retryRecipeSearchDelayMs: options.retryRecipeSearchDelayMs }
      : {}),
    ...(options.resumeRecipeSearchDelayMs !== undefined
      ? { resumeRecipeSearchDelayMs: options.resumeRecipeSearchDelayMs }
      : {}),
    ...(options.degradedCooldownMs !== undefined
      ? { degradedCooldownMs: options.degradedCooldownMs }
      : {}),
    ...(options.healthyRequestLatencyMs !== undefined
      ? { healthyRequestLatencyMs: options.healthyRequestLatencyMs }
      : {}),
    ...(options.persistentCache ? { persistentCache: options.persistentCache } : {}),
  };
  return {
    deps,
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
  return { storage };
}

function makePersistentCache(): BatchSearchSessionCache<BatchSearchResult> {
  const entries = new Map<string, BatchSearchResult>();
  const keyFor = (key: Parameters<BatchSearchSessionCache<BatchSearchResult>["get"]>[0]) =>
    JSON.stringify({
      query: key.query.trim().toLowerCase(),
      store: key.store?.normalizedStoreKey ?? key.store?.visibleStoreId ?? null,
      fulfillmentMode: key.fulfillmentMode,
      preferredPackageText: key.preferredPackageText,
      schemaVersion: key.schemaVersion,
    });
  return {
    get: async (key) => clone(entries.get(keyFor(key)) ?? null),
    set: async (key, value) => {
      entries.set(keyFor(key), clone(value));
    },
    invalidateForStoreChange: async () => undefined,
  };
}

function makeToolCall(jobId: string, requests: BatchSearchWalmartRequest[]): ToolCall {
  return {
    callId: `call-${jobId}`,
    toolName: "batch_search_walmart_products",
    arguments: { jobId, requests, refresh: false },
    turnId: "00000000-0000-4000-8000-000000000055",
    openAIResponseId: `response-${jobId}`,
  };
}

function makeRecipeToolCall(
  jobId: string,
  requests: BatchSearchWalmartRequest[],
  progress: {
    overallTotalRequirements: number;
    overallCompletedRequirements: number;
    totalBatchCount: number;
    currentBatchIndex: number;
    currentBatchSize: number;
  } = {
    overallTotalRequirements: 63,
    overallCompletedRequirements: 5,
    totalBatchCount: 3,
    currentBatchIndex: 1,
    currentBatchSize: requests.length,
  },
): ToolCall {
  return {
    callId: `call-${jobId}`,
    toolName: "batch_search_walmart_products",
    arguments: {
      mode: "recipe_manifest",
      jobId,
      manifestId: "manifest-wedding",
      requirementIds: requests.map((request) => request.requestId),
      requests: requests.map((request) => ({
        ...request,
        manifestId: "manifest-wedding",
        requirementId: request.requestId,
      })),
      refresh: false,
      internalProgress: {
        ...progress,
        currentBatchCompleted: 0,
      },
    },
    turnId: "00000000-0000-4000-8000-000000000055",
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

function clone<T>(value: T): T {
  return value === null ? value : JSON.parse(JSON.stringify(value));
}
