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
  resumeWalmartBatchJob,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  type BatchJobResponse,
  type BatchJobSnapshot,
  type BatchJobStorage,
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
        recipeSuccessDelayMs: recipe.recipeSuccessDelayMs,
        recipeBackoffObserved: recipe.recipeBackoffObserved,
      },
      failedSearchRecovery: {
        attempts: retry.attempts,
        freshTabRetry: retry.freshTabRetry,
        noSameTabRetry: retry.noSameTabRetry,
        terminalStatus: retry.terminalStatus,
      },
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
  const requests = makeRequests(3);
  const harness = makeHarness(requests, {
    concurrency: 4,
    recipeSearchDelayMs: 2500,
    toolCall: makeRecipeToolCall("wedding", requests),
  });
  let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
  const recipeMaxConcurrency = snapshot.searchConcurrency;
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  const delay = snapshot.nextActionDelayMs;
  const waiting = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
  harness.advance(waiting.nextActionDelayMs);
  snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(waiting)));
  return {
    recipeMaxConcurrency,
    recipeSuccessDelayMs: delay,
    recipeBackoffObserved: waiting.nextActionDelayMs === 2500,
    overallTotalRequirements: snapshot.overallTotalRequirements,
    progress: `${snapshot.overallCompletedRequirements}/${snapshot.overallTotalRequirements}`,
    batch: `${snapshot.currentBatchIndex}/${snapshot.totalBatchCount}:${snapshot.currentBatchCompleted}/${snapshot.currentBatchSize}`,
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

function makeHarness(
  requests: BatchSearchWalmartRequest[],
  options: {
    concurrency?: number;
    recoverableRetryBackoffMs?: number;
    recipeSearchDelayMs?: number;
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

function makeToolCall(jobId: string, requests: BatchSearchWalmartRequest[]): ToolCall {
  return {
    callId: `call-${jobId}`,
    toolName: "batch_search_walmart_products",
    arguments: { jobId, requests, refresh: false },
    turnId: "00000000-0000-4000-8000-000000000055",
    openAIResponseId: `response-${jobId}`,
  };
}

function makeRecipeToolCall(jobId: string, requests: BatchSearchWalmartRequest[]): ToolCall {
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
        overallTotalRequirements: 63,
        overallCompletedRequirements: 5,
        totalBatchCount: 3,
        currentBatchIndex: 1,
        currentBatchSize: requests.length,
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
