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
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  type BatchJobStorage,
  type PersistedBatchJob,
  type WalmartBatchJobDeps,
} from "../apps/extension/src/background/walmartBatchJob.js";
import type { BatchSearchTabResult } from "../apps/extension/src/background/walmartBatchSearch.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

const startedAt = performance.now();
const requests = makeRequests(15);
const stats = {
  activeSearches: 0,
  maxActiveSearches: 0,
  createdTabs: 0,
  closedTabs: 0,
  searches: 0,
  cartReads: 0,
  nextTabId: 100,
};
let now = Date.parse("2026-08-01T00:00:00.000Z");
let stored: PersistedBatchJob | null = null;
const buildIdentity: SmartCartBuildIdentity = {
  commit: "benchmark",
  buildTime: "2026-08-01T00:00:00.000Z",
  extensionVersion: "0.1.1",
  buildMode: "benchmark",
};
const storage: BatchJobStorage = {
  get: async () => clone(stored),
  set: async (job) => {
    stored = clone(job);
  },
  clear: async () => {
    stored = null;
  },
};
const deps: WalmartBatchJobDeps = {
  storage,
  concurrency: 3,
  schemaVersion: "0.1.1:benchmark",
  buildIdentity,
  now: () => now,
  buildSearchUrl: (query) => `https://www.walmart.com/search?q=${encodeURIComponent(query)}`,
  createSearchTab: async () => {
    stats.createdTabs += 1;
    const id = stats.nextTabId;
    stats.nextTabId += 1;
    return { id };
  },
  navigateSearchTab: async () => undefined,
  closeTab: async () => {
    stats.closedTabs += 1;
  },
  readCurrentCart: async () => {
    stats.cartReads += 1;
    return emptyCart();
  },
  readCurrentContext: async () => storeContext(),
  searchRequestInTab: async (_tabId, request) => {
    stats.searches += 1;
    stats.activeSearches += 1;
    stats.maxActiveSearches = Math.max(stats.maxActiveSearches, stats.activeSearches);
    await delay(5);
    stats.activeSearches -= 1;
    return {
      status: "complete",
      candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
      diagnosticCode: null,
    } satisfies BatchSearchTabResult;
  },
  cache: new BatchSearchCache<BatchSearchResult>(10 * 60 * 1000, () => now),
  requestTimeoutMs: 1000,
  waveTimeoutMs: 2000,
};

const toolCall: ToolCall = {
  callId: "benchmark-batch",
  toolName: "batch_search_walmart_products",
  arguments: { jobId: "benchmark-weekly", requests, refresh: false },
  turnId: "00000000-0000-4000-8000-000000000055",
  openAIResponseId: "benchmark-response",
};

await startWalmartBatchJob(toolCall, "00000000-0000-4000-8000-000000000056", deps);
let waves = 0;
let terminalStatus = "unknown";
while (waves < 10) {
  now += 1000;
  const snapshot = await runNextWalmartBatchWave(deps);
  if ("job" in snapshot) {
    throw new Error("Benchmark batch job disappeared.");
  }
  waves = snapshot.currentWave ?? waves;
  if (snapshot.terminalOutput) {
    terminalStatus = snapshot.terminalOutput.status;
    if (
      snapshot.terminalOutput.status !== "complete" ||
      snapshot.terminalOutput.zeroWriteActions !== true ||
      snapshot.terminalOutput.checkoutInvoked !== false
    ) {
      throw new Error("Benchmark terminal output failed safety assertions.");
    }
    break;
  }
}

if (terminalStatus !== "complete") {
  throw new Error("Benchmark did not complete.");
}
if (waves !== 5) {
  throw new Error(`Expected 5 waves for 15 items at concurrency 3; observed ${waves}.`);
}
if (stats.maxActiveSearches > 3) {
  throw new Error(`Expected max concurrency <= 3; observed ${stats.maxActiveSearches}.`);
}
if (stats.cartReads !== 1) {
  throw new Error(`Expected exactly one baseline cart read; observed ${stats.cartReads}.`);
}

const elapsedMs = Math.round(performance.now() - startedAt);
console.log(
  JSON.stringify(
    {
      benchmark: "batch-cart",
      status: terminalStatus,
      requestCount: requests.length,
      waves,
      maxActiveSearches: stats.maxActiveSearches,
      workerTabsCreated: stats.createdTabs,
      workerTabsClosed: stats.closedTabs,
      internalSearchCount: stats.searches,
      cartReads: stats.cartReads,
      elapsedMs,
      zeroWriteActions: true,
      checkoutInvoked: false,
    },
    null,
    2,
  ),
);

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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
