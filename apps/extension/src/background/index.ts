import type {
  ApprovedCartPlan,
  BatchSearchResult,
  BatchSearchWalmartRequest,
  CartExecutionItemResult,
  CartExecutionReport,
  CartSnapshot,
  GetVisibleProductCandidatesOutput,
  RevalidateWalmartCandidateResult,
  RevalidateWalmartCandidatesOutput,
  RetailerContext,
  StoreVerificationResult,
  SearchStatus,
  ToolCall,
} from "@smartcart/contracts";
import { BatchSearchCache } from "@smartcart/retailer-core/walmart-batch-shopping";
import {
  cartLineMatchesApprovedItem,
  cartQuantityForApprovedItem,
} from "@smartcart/retailer-core/walmart-cart-extraction";
import {
  cartVerificationSnapshotFromCart,
  shouldPreserveVerifiedAddResult,
  waitForApprovedCartDelta,
  waitForStableBaselineCart,
  waitForStableFinalCart,
  type CartVerificationCode,
  type CartVerificationDiagnostics,
  type CartVerificationSnapshot,
} from "./cartVerificationPolling.js";
import {
  compareStoreContextToExpected,
  confirmedStoreSnapshotFromContext,
  isStoreVerificationReadyToAdd,
  messageForStoreVerificationStatus,
  sanitizeStoreVerificationDiagnostics,
  type SanitizedStoreVerificationDiagnostics,
} from "./walmartStoreContinuity.js";
import {
  buildWalmartSearchUrl,
  contentReadyMatchesCurrentTab,
  inferWalmartPageTypeFromUrl,
  isSearchRedirectedToHome,
  isUsableSearchLanding,
  makeNavigationId,
  makeSearchStatus,
  normalizeWalmartUrlForDiagnostics,
  sanitizeSearchQuery,
  shouldReadVisibleProductCandidates,
  type ContentReadySnapshot,
  type WalmartSearchAttempt,
  type WalmartSearchLanding,
  type WalmartSearchMethod,
} from "./walmartSearchState.js";
import { EXTENSION_BUILD_IDENTITY } from "../buildIdentity.js";
import {
  ContentScriptConnectionError,
  ensureWalmartContentScript,
  invalidateWalmartContentReadiness,
  isAllowedWalmartUrl,
  isNoReceiverError,
  isWalmartHttpsUrl,
  sendMessageWithWalmartContentScript,
  userMessageForConnectorCode,
  type ConnectorDiagnostics,
  type ContentScriptReadiness,
  type WalmartContentScriptConnectionDeps,
  type WalmartContentScriptOperation,
} from "./walmartContentScriptConnection.js";
import {
  RevalidateWalmartCandidatesInputSchema,
  assertCurrentWriterEligiblePlan,
} from "@smartcart/contracts";
import { type BatchSearchTabResult } from "./walmartBatchSearch.js";
import {
  ACTIVE_BATCH_JOB_STORAGE_KEY,
  cancelWalmartBatchJob,
  clearWalmartBatchJob,
  getWalmartBatchJob,
  markWalmartBatchJobOutputDelivered,
  resumeWalmartBatchJob,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  type BatchSearchSessionCache,
  type BatchSearchSessionCacheKey,
  type BatchJobIdentity,
  type BatchJobStorage,
  type WalmartBatchJobDeps,
} from "./walmartBatchJob.js";
import {
  WALMART_HUMAN_VERIFICATION_DIAGNOSTIC,
  detectWalmartHumanVerification,
} from "./walmartHumanVerification.js";

const BACKGROUND_TURN_ID = "00000000-0000-4000-8000-000000000000";
const BACKGROUND_RESPONSE_ID = "background";
const GREAT_VALUE_BREAD_PRODUCT_URL =
  "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752";
declare const __SMARTCART_BATCH_SEARCH_CONCURRENCY__: number | undefined;

const contentReadinessByTab = new Map<number, ContentReadySnapshot>();
const contentScriptReadinessByTab = new Map<number, ContentScriptReadiness>();
const connectorDiagnosticsByTab = new Map<number, ConnectorDiagnostics>();
const lastSearchNavigationIdByTab = new Map<number, string>();
const batchSearchCache = new BatchSearchCache<BatchSearchResult>();
const SESSION_BATCH_SEARCH_CACHE_STORAGE_KEY = "smartcart.batchSearchResults.v1";
const SESSION_BATCH_SEARCH_CACHE_TTL_MS = 20 * 60 * 1000;
const batchJobStorage: BatchJobStorage = {
  get: async () => {
    const stored = await chrome.storage.session.get(ACTIVE_BATCH_JOB_STORAGE_KEY);
    return (stored[ACTIVE_BATCH_JOB_STORAGE_KEY] ?? null) as Awaited<
      ReturnType<BatchJobStorage["get"]>
    >;
  },
  set: async (job) => {
    await chrome.storage.session.set({ [ACTIVE_BATCH_JOB_STORAGE_KEY]: job });
  },
  clear: async () => {
    await chrome.storage.session.remove(ACTIVE_BATCH_JOB_STORAGE_KEY);
  },
};

interface PersistedBatchSearchCacheEntry {
  key: string;
  storeKey: string;
  schemaVersion: string;
  buildCompatibility: string;
  storedAt: number;
  value: BatchSearchResult;
}

const persistentBatchSearchCache: BatchSearchSessionCache<BatchSearchResult> = {
  get: async (key) => {
    const cacheKey = sessionBatchSearchCacheKey(key);
    const cache = await readSessionBatchSearchCache();
    const entry = cache[cacheKey] ?? null;
    if (!entry) {
      return null;
    }
    if (!sessionCacheEntryIsCurrent(entry, key)) {
      delete cache[cacheKey];
      await chrome.storage.session.set({ [SESSION_BATCH_SEARCH_CACHE_STORAGE_KEY]: cache });
      return null;
    }
    return entry.value;
  },
  set: async (key, value) => {
    if (value.status !== "complete") {
      return;
    }
    const cache = await readSessionBatchSearchCache();
    pruneSessionBatchSearchCache(cache);
    const cacheKey = sessionBatchSearchCacheKey(key);
    cache[cacheKey] = {
      key: cacheKey,
      storeKey: sessionStoreKey(key),
      schemaVersion: key.schemaVersion,
      buildCompatibility: sessionBuildCompatibility(),
      storedAt: Date.now(),
      value,
    };
    await chrome.storage.session.set({ [SESSION_BATCH_SEARCH_CACHE_STORAGE_KEY]: cache });
  },
  invalidateForStoreChange: async (store) => {
    const cache = await readSessionBatchSearchCache();
    const currentStoreKey = sessionStoreKey({ store });
    let changed = false;
    for (const [key, entry] of Object.entries(cache)) {
      if (entry.storeKey !== currentStoreKey || !sessionCacheEntryIsFresh(entry)) {
        delete cache[key];
        changed = true;
      }
    }
    if (changed) {
      await chrome.storage.session.set({ [SESSION_BATCH_SEARCH_CACHE_STORAGE_KEY]: cache });
    }
  },
};

async function readSessionBatchSearchCache(): Promise<
  Record<string, PersistedBatchSearchCacheEntry>
> {
  const stored = await chrome.storage.session.get(SESSION_BATCH_SEARCH_CACHE_STORAGE_KEY);
  const value = stored[SESSION_BATCH_SEARCH_CACHE_STORAGE_KEY];
  return value && typeof value === "object"
    ? ({ ...(value as Record<string, PersistedBatchSearchCacheEntry>) })
    : {};
}

function pruneSessionBatchSearchCache(cache: Record<string, PersistedBatchSearchCacheEntry>): void {
  for (const [key, entry] of Object.entries(cache)) {
    if (!sessionCacheEntryIsFresh(entry)) {
      delete cache[key];
    }
  }
}

function sessionCacheEntryIsCurrent(
  entry: PersistedBatchSearchCacheEntry,
  key: BatchSearchSessionCacheKey,
): boolean {
  return (
    sessionCacheEntryIsFresh(entry) &&
    entry.key === sessionBatchSearchCacheKey(key) &&
    entry.storeKey === sessionStoreKey(key) &&
    entry.schemaVersion === key.schemaVersion &&
    entry.buildCompatibility === sessionBuildCompatibility()
  );
}

function sessionCacheEntryIsFresh(entry: PersistedBatchSearchCacheEntry): boolean {
  return Date.now() - entry.storedAt <= SESSION_BATCH_SEARCH_CACHE_TTL_MS;
}

function sessionBatchSearchCacheKey(key: BatchSearchSessionCacheKey): string {
  return [
    normalizeSessionCachePart(key.query),
    sessionStoreKey(key),
    normalizeSessionCachePart(key.fulfillmentMode),
    normalizeSessionCachePart(key.preferredPackageText ?? ""),
    normalizeSessionCachePart(key.schemaVersion),
    sessionBuildCompatibility(),
  ].join("|");
}

function sessionStoreKey(key: Pick<BatchSearchSessionCacheKey, "store">): string {
  const store = key.store;
  return normalizeSessionCachePart(
    store?.normalizedStoreKey ?? store?.visibleStoreId ?? "unknown-store",
  );
}

function sessionBuildCompatibility(): string {
  return normalizeSessionCachePart(
    `${EXTENSION_BUILD_IDENTITY.extensionVersion}:${EXTENSION_BUILD_IDENTITY.commit}`,
  );
}

function normalizeSessionCachePart(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 160);
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" || changeInfo.url) {
    contentReadinessByTab.delete(tabId);
    invalidateWalmartContentReadiness(contentScriptReadinessByTab, tabId);
    connectorDiagnosticsByTab.delete(tabId);
  }
});

chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId === 0) {
    contentReadinessByTab.delete(details.tabId);
    invalidateWalmartContentReadiness(contentScriptReadinessByTab, details.tabId);
    connectorDiagnosticsByTab.delete(details.tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  contentReadinessByTab.delete(tabId);
  invalidateWalmartContentReadiness(contentScriptReadinessByTab, tabId);
  connectorDiagnosticsByTab.delete(tabId);
  lastSearchNavigationIdByTab.delete(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void (async () => {
    try {
      switch (message?.type) {
        case "SMARTCART_CONTENT_READY_EVENT":
          if (sender.tab?.id && isContentReadySnapshot(message.status)) {
            contentReadinessByTab.set(sender.tab.id, message.status);
          }
          sendResponse({ ok: true });
          return;
        case "SMARTCART_GET_WALMART_STATUS":
          sendResponse(await getWalmartStatus());
          return;
        case "SMARTCART_EXECUTE_TOOL":
          sendResponse(await executeToolCall(message.toolCall as ToolCall));
          return;
        case "SMARTCART_BATCH_JOB_START":
          sendResponse(
            await startWalmartBatchJob(
              message.toolCall as ToolCall,
              typeof message.conversationId === "string" ? message.conversationId : null,
              makeBatchJobDeps(),
            ),
          );
          return;
        case "SMARTCART_BATCH_JOB_GET":
          sendResponse(
            await getWalmartBatchJob(makeBatchJobDeps(), batchJobIdentityFromMessage(message)),
          );
          return;
        case "SMARTCART_BATCH_JOB_RUN_NEXT_WAVE":
          sendResponse(
            await runNextWalmartBatchWave(makeBatchJobDeps(), batchJobIdentityFromMessage(message)),
          );
          return;
        case "SMARTCART_BATCH_JOB_CANCEL":
          sendResponse(
            await cancelWalmartBatchJob(makeBatchJobDeps(), batchJobIdentityFromMessage(message)),
          );
          return;
        case "SMARTCART_BATCH_JOB_RESUME":
          sendResponse(
            await resumeWalmartBatchJob(makeBatchJobDeps(), batchJobIdentityFromMessage(message)),
          );
          return;
        case "SMARTCART_BATCH_JOB_MARK_DELIVERED":
          sendResponse(
            await markWalmartBatchJobOutputDelivered(
              makeBatchJobDeps(),
              batchJobIdentityFromMessage(message),
            ),
          );
          return;
        case "SMARTCART_BATCH_JOB_CLEAR":
          sendResponse(
            await clearWalmartBatchJob(makeBatchJobDeps(), batchJobIdentityFromMessage(message)),
          );
          return;
        case "SMARTCART_TEST_WALMART_SEARCH":
          sendResponse(await runWalmartSearchDiagnostic());
          return;
        case "SMARTCART_ANALYZE_WALMART_SEARCH_PAGE":
          sendResponse(await analyzeCurrentWalmartSearchPage());
          return;
        case "SMARTCART_ANALYZE_WALMART_CART":
          sendResponse(await analyzeCurrentWalmartCart());
          return;
        case "SMARTCART_TEST_CONNECTOR":
          sendResponse(await testWalmartConnector());
          return;
        case "SMARTCART_VERIFY_STORE_CONTINUITY":
          sendResponse(await verifyStoreContinuityPreflight());
          return;
        case "SMARTCART_COMMIT_PLAN":
          sendResponse(
            await commitApprovedPlan(
              message.approvedPlan as ApprovedCartPlan,
              String(message.serverUrl ?? "http://127.0.0.1:4317"),
            ),
          );
          return;
        case "SMARTCART_OPEN_CART":
          await openWalmartCart();
          sendResponse({ ok: true });
          return;
        default:
          sendResponse({ error: "Unknown SmartCart background message." });
      }
    } catch (error) {
      if (error instanceof ContentScriptConnectionError) {
        sendResponse({
          error: error.message,
          code: error.code,
          connectorDiagnostics: error.diagnostics,
        });
        return;
      }
      if (isNoReceiverError(error)) {
        sendResponse({
          error: userMessageForConnectorCode("CONTENT_SCRIPT_MISSING"),
          code: "CONTENT_SCRIPT_MISSING",
        });
        return;
      }
      sendResponse({ error: error instanceof Error ? error.message : "Unknown background error." });
    }
  })();
  return true;
});

async function getActiveWalmartTab(): Promise<chrome.tabs.Tab | null> {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active?.id && isAllowedWalmartUrl(active.url)) {
    return active;
  }
  return null;
}

async function ensureWalmartTab(): Promise<chrome.tabs.Tab> {
  const existing = await getActiveWalmartTab();
  if (existing?.id) {
    return existing;
  }
  return chrome.tabs.create({ url: "https://www.walmart.com/" });
}

async function waitForTabComplete(tabId: number, timeoutMs = 15000): Promise<void> {
  const current = await chrome.tabs.get(tabId);
  if (current.status === "complete") {
    await delay(700);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out waiting for Walmart page to load."));
    }, timeoutMs);

    function listener(updatedTabId: number, info: chrome.tabs.TabChangeInfo) {
      if (updatedTabId === tabId && info.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
  await delay(700);
}

async function navigateTab(tabId: number, url: string): Promise<void> {
  contentReadinessByTab.delete(tabId);
  invalidateWalmartContentReadiness(contentScriptReadinessByTab, tabId);
  connectorDiagnosticsByTab.delete(tabId);
  await chrome.tabs.update(tabId, { url, active: true });
  await waitForTabComplete(tabId);
}

async function sendToContent<TResponse>(
  tabId: number,
  message: unknown,
  operation: WalmartContentScriptOperation = inferContentScriptOperation(message),
  options: { allowInjectionRecovery?: boolean; expectedDocumentId?: string | null } = {},
): Promise<TResponse> {
  const { response, ensureResult } = await sendMessageWithWalmartContentScript<TResponse>(
    tabId,
    message,
    {
      operation,
      readinessCache: contentScriptReadinessByTab,
      ...options,
    },
    makeContentScriptConnectionDeps(),
  );
  connectorDiagnosticsByTab.set(tabId, ensureResult.diagnostics);
  return response;
}

async function trySendToContent<TResponse>(
  tabId: number,
  message: unknown,
  operation: WalmartContentScriptOperation = inferContentScriptOperation(message),
  options: { allowInjectionRecovery?: boolean; expectedDocumentId?: string | null } = {},
): Promise<TResponse | null> {
  try {
    return await sendToContent<TResponse>(tabId, message, operation, options);
  } catch (error) {
    recordConnectorError(tabId, error);
    return null;
  }
}

function isContentReadySnapshot(value: unknown): value is ContentReadySnapshot {
  const snapshot = value as Partial<ContentReadySnapshot> | null;
  return (
    Boolean(snapshot) &&
    snapshot?.ready === true &&
    typeof snapshot.documentNonce === "string" &&
    typeof snapshot.pageType === "string" &&
    typeof snapshot.productCardCount === "number" &&
    typeof snapshot.noResultsVisible === "boolean"
  );
}

function batchJobIdentityFromMessage(message: unknown): BatchJobIdentity {
  const record = message && typeof message === "object" ? (message as Record<string, unknown>) : {};
  return {
    jobId: typeof record.jobId === "string" ? record.jobId : null,
    batchId: typeof record.batchId === "string" ? record.batchId : null,
    expectedGeneration:
      typeof record.expectedGeneration === "number" ? record.expectedGeneration : null,
  };
}

function makeContentScriptConnectionDeps(): WalmartContentScriptConnectionDeps {
  return {
    buildIdentity: EXTENSION_BUILD_IDENTITY,
    getTab: (tabId: number) => chrome.tabs.get(tabId),
    sendMessage: async <TResponse>(
      tabId: number,
      message: unknown,
      options?: { frameId?: number },
    ) => {
      const response = options
        ? await chrome.tabs.sendMessage(tabId, message, options)
        : await chrome.tabs.sendMessage(tabId, message);
      return response as TResponse;
    },
    executeScript: (details) =>
      chrome.scripting.executeScript(
        details as Parameters<typeof chrome.scripting.executeScript>[0],
      ) as Promise<unknown>,
    getManifest: () => {
      const manifest = chrome.runtime.getManifest();
      return {
        permissions: (manifest.permissions ?? []).map(String),
        host_permissions: (manifest.host_permissions ?? []).map(String),
        content_scripts:
          manifest.content_scripts?.map((script) => ({
            matches: script.matches ?? [],
            js: script.js ?? [],
          })) ?? [],
      };
    },
    containsPermissions: (permissions) =>
      chrome.permissions.contains(permissions as chrome.permissions.Permissions),
    delay,
  };
}

function inferContentScriptOperation(message: unknown): WalmartContentScriptOperation {
  const type = message && typeof message === "object" ? (message as { type?: unknown }).type : null;
  if (type === "SMARTCART_CONTENT_READY") {
    return "status";
  }
  if (type === "SMARTCART_LIGHTWEIGHT_PAGE_STATUS") {
    return "status";
  }
  if (type === "SMARTCART_SUBMIT_WALMART_SEARCH") {
    return "search";
  }
  if (type === "SMARTCART_ANALYZE_SEARCH_PAGE") {
    return "analyze_search";
  }
  if (type === "SMARTCART_ANALYZE_CART_PAGE") {
    return "analyze_cart";
  }
  if (type === "SMARTCART_ADD_APPROVED_ITEM" || type === "SMARTCART_RECONCILE_CART") {
    return "commit_plan";
  }
  if (type === "SMARTCART_CART_SNAPSHOT") {
    return "analyze_cart";
  }
  return "execute_tool";
}

function recordConnectorError(tabId: number, error: unknown): void {
  if (error instanceof ContentScriptConnectionError) {
    connectorDiagnosticsByTab.set(tabId, error.diagnostics);
  }
}

function connectorStatusText(code: ContentScriptConnectionError["code"]): string {
  switch (code) {
    case "CONTENT_SCRIPT_BUILD_MISMATCH":
      return "Connector build mismatch";
    case "HOST_PERMISSION_MISSING":
      return "Walmart access not granted";
    case "PROBE_PERMISSION_DENIED":
      return "Chrome blocked connector";
    case "BOOTSTRAP_INJECTION_FAILED":
    case "BOOTSTRAP_PING_FAILED":
      return "Connector bootstrap failed";
    case "RUNTIME_INITIALIZATION_FAILED":
      return "Connector reader failed";
    case "NO_ACTIVE_TAB":
    case "TAB_URL_UNAVAILABLE":
    case "NON_WALMART_TAB":
      return "Open Walmart.com";
    case "CONTENT_SCRIPT_PERMISSION_DENIED":
      return "Unsupported Walmart page";
    case "STALE_DOCUMENT":
      return "Walmart page changed";
    default:
      return "Walmart connector unavailable";
  }
}

async function testWalmartConnector(): Promise<{
  ok: boolean;
  finalState: ConnectorDiagnostics["finalState"];
  code: ContentScriptConnectionError["code"] | null;
  error?: string;
  connectorDiagnostics: ConnectorDiagnostics | null;
  readOnly: true;
  zeroCartReads: true;
  zeroWriteActions: true;
  checkoutInvoked: false;
}> {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!active?.id) {
    return {
      ok: false,
      finalState: "CONNECTOR_FAILED",
      code: "NO_ACTIVE_TAB",
      error: userMessageForConnectorCode("NO_ACTIVE_TAB"),
      connectorDiagnostics: null,
      readOnly: true,
      zeroCartReads: true,
      zeroWriteActions: true,
      checkoutInvoked: false,
    };
  }

  try {
    const ensureResult = await ensureWalmartContentScript(
      active.id,
      {
        operation: "status",
        readinessCache: contentScriptReadinessByTab,
        allowInjectionRecovery: true,
      },
      makeContentScriptConnectionDeps(),
    );
    connectorDiagnosticsByTab.set(active.id, ensureResult.diagnostics);
    return {
      ok: true,
      finalState: ensureResult.diagnostics.finalState,
      code: null,
      connectorDiagnostics: ensureResult.diagnostics,
      readOnly: true,
      zeroCartReads: true,
      zeroWriteActions: true,
      checkoutInvoked: false,
    };
  } catch (error) {
    recordConnectorError(active.id, error);
    const connectorDiagnostics =
      error instanceof ContentScriptConnectionError
        ? error.diagnostics
        : (connectorDiagnosticsByTab.get(active.id) ?? null);
    return {
      ok: false,
      finalState: connectorDiagnostics?.finalState ?? "CONNECTOR_FAILED",
      code: error instanceof ContentScriptConnectionError ? error.code : null,
      error: error instanceof Error ? error.message : "Walmart connector test failed.",
      connectorDiagnostics,
      readOnly: true,
      zeroCartReads: true,
      zeroWriteActions: true,
      checkoutInvoked: false,
    };
  }
}

async function getContentReady(tabId: number): Promise<ContentReadySnapshot | null> {
  const response = await trySendToContent<ContentReadySnapshot>(
    tabId,
    {
      type: "SMARTCART_CONTENT_READY",
    },
    "status",
  );
  if (isContentReadySnapshot(response)) {
    contentReadinessByTab.set(tabId, response);
    return response;
  }
  return contentReadinessByTab.get(tabId) ?? null;
}

async function getLightweightContentStatus(tabId: number): Promise<ContentReadySnapshot | null> {
  const response = await trySendToContent<ContentReadySnapshot>(
    tabId,
    {
      type: "SMARTCART_LIGHTWEIGHT_PAGE_STATUS",
    },
    "status",
  );
  if (isContentReadySnapshot(response)) {
    contentReadinessByTab.set(tabId, response);
    return response;
  }
  return null;
}

async function waitForContentReady(
  tabId: number,
  timeoutMs = 12000,
  accept: (snapshot: ContentReadySnapshot) => boolean = () => true,
): Promise<ContentReadySnapshot | null> {
  const startedAt = Date.now();
  let latest: ContentReadySnapshot | null = null;
  while (Date.now() - startedAt < timeoutMs) {
    const snapshot = await getContentReady(tabId);
    if (snapshot) {
      latest = snapshot;
      if (accept(snapshot)) {
        return snapshot;
      }
    }
    await delay(250);
  }
  return latest;
}

async function getFreshWalmartContext(
  tabId: number,
  toolCall?: ToolCall,
): Promise<RetailerContext> {
  const context = await sendToContent<RetailerContext>(tabId, {
    type: "SMARTCART_TOOL",
    toolCall: {
      callId: toolCall ? `${toolCall.callId}:context` : "context",
      toolName: "get_walmart_context",
      arguments: {},
      turnId: toolCall?.turnId ?? BACKGROUND_TURN_ID,
      openAIResponseId: toolCall?.openAIResponseId ?? BACKGROUND_RESPONSE_ID,
    },
  });
  const storeContext = confirmedStoreSnapshotFromContext(context, tabId);
  return {
    ...context,
    ...(storeContext
      ? {
          fulfillmentMode: storeContext.fulfillmentMode,
          selectedStoreText: storeContext.selectedStoreText,
          selectedStoreConfirmed: true,
          storeDetectionSource: storeContext.detectionSource,
          normalizedStoreKey: storeContext.normalizedStoreKey,
          visibleStoreId: storeContext.visibleStoreId,
          storeContext,
        }
      : {}),
  };
}

async function getWalmartStatus(): Promise<{
  ok: boolean;
  text: string;
  pageType: string;
  fulfillmentMode: string;
  selectedStoreText: string | null;
  selectedStoreConfirmed: boolean;
  storeDetectionSource: string;
  normalizedStoreKey: string | null;
  visibleStoreId: string | null;
  connectorStatus: ConnectorDiagnostics["status"];
  connectorDiagnostics: ConnectorDiagnostics | null;
  diagnostic?: string;
}> {
  const tab = await getActiveWalmartTab();
  if (!tab?.id) {
    return {
      ok: false,
      text: "Open Walmart.com",
      pageType: "unknown",
      fulfillmentMode: "unknown",
      selectedStoreText: null,
      selectedStoreConfirmed: false,
      storeDetectionSource: "none",
      normalizedStoreKey: null,
      visibleStoreId: null,
      connectorStatus: "missing",
      connectorDiagnostics: null,
    };
  }
  try {
    const context = await getFreshWalmartContext(tab.id);
    const connectorDiagnostics = connectorDiagnosticsByTab.get(tab.id) ?? null;
    if (context.challengeDetected) {
      return {
        ok: false,
        text: "Walmart verification needed",
        pageType: context.pageType,
        fulfillmentMode: context.fulfillmentMode,
        selectedStoreText: null,
        selectedStoreConfirmed: false,
        storeDetectionSource: context.storeDetectionSource,
        normalizedStoreKey: context.normalizedStoreKey ?? null,
        visibleStoreId: context.visibleStoreId ?? null,
        connectorStatus: connectorDiagnostics?.status ?? "ready",
        connectorDiagnostics,
        ...(context.diagnostic ? { diagnostic: context.diagnostic } : {}),
      };
    }
    return {
      ok: context.isWalmart,
      text: context.isWalmart ? `Walmart ${context.pageType}` : "Open Walmart.com",
      pageType: context.pageType,
      fulfillmentMode: context.fulfillmentMode,
      selectedStoreText: context.selectedStoreText,
      selectedStoreConfirmed: context.selectedStoreConfirmed,
      storeDetectionSource: context.storeDetectionSource,
      normalizedStoreKey: context.normalizedStoreKey ?? null,
      visibleStoreId: context.visibleStoreId ?? null,
      connectorStatus: connectorDiagnostics?.status ?? "ready",
      connectorDiagnostics,
      ...(context.diagnostic ? { diagnostic: context.diagnostic } : {}),
    };
  } catch (error) {
    recordConnectorError(tab.id, error);
    const connectorDiagnostics = connectorDiagnosticsByTab.get(tab.id) ?? null;
    return {
      ok: false,
      text:
        error instanceof ContentScriptConnectionError
          ? connectorStatusText(error.code)
          : "Refresh Walmart tab",
      pageType: "unknown",
      fulfillmentMode: "unknown",
      selectedStoreText: null,
      selectedStoreConfirmed: false,
      storeDetectionSource: "none",
      normalizedStoreKey: null,
      visibleStoreId: null,
      connectorStatus: connectorDiagnostics?.status ?? "failed",
      connectorDiagnostics,
    };
  }
}

function makeBatchJobDeps(): WalmartBatchJobDeps {
  return {
    storage: batchJobStorage,
    concurrency: __SMARTCART_BATCH_SEARCH_CONCURRENCY__ ?? 3,
    schemaVersion: `${EXTENSION_BUILD_IDENTITY.extensionVersion}:${EXTENSION_BUILD_IDENTITY.commit}`,
    buildIdentity: EXTENSION_BUILD_IDENTITY,
    cache: batchSearchCache,
    persistentCache: persistentBatchSearchCache,
    buildSearchUrl: buildWalmartSearchUrl,
    createSearchTab: async (url) => {
      const created = await chrome.tabs.create({ url, active: false });
      if (!created.id) {
        throw new Error("SmartCart could not create a temporary Walmart search tab.");
      }
      return { id: created.id };
    },
    navigateSearchTab: async (tabId, url) => {
      contentReadinessByTab.delete(tabId);
      invalidateWalmartContentReadiness(contentScriptReadinessByTab, tabId);
      connectorDiagnosticsByTab.delete(tabId);
      await chrome.tabs.update(tabId, { url, active: false });
      await waitForTabComplete(tabId, 15000);
    },
    closeTab: async (tabId) => {
      await chrome.tabs.remove(tabId);
    },
    readCurrentContext: async () => {
      const tab = await ensureWalmartTab();
      if (!tab.id) {
        throw new Error("No usable Walmart tab is available.");
      }
      return getFreshWalmartContext(tab.id);
    },
    readCurrentCart: readCurrentCartSnapshotFromTemporaryTab,
    searchRequestInTab: (tabId, request, attempt, expectedContext, parentToolCall) =>
      executeBatchSearchRequestInTab(tabId, request, parentToolCall, expectedContext, attempt),
  };
}

async function executeToolCall(toolCall: ToolCall): Promise<unknown> {
  if (toolCall.toolName === "present_cart_proposal" || toolCall.toolName === "present_meal_plan") {
    throw new Error(`${toolCall.toolName} is handled by the SmartCart side panel.`);
  }
  if (toolCall.toolName === "batch_search_walmart_products") {
    throw new Error("batch_search_walmart_products must use the SmartCart batch job API.");
  }
  if (toolCall.toolName === "revalidate_walmart_candidates") {
    return executeWalmartCandidateRevalidation(toolCall);
  }
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  const tabId = tab.id;
  if (toolCall.toolName === "search_walmart_products") {
    return executeWalmartSearch(tabId, toolCall);
  }
  if (toolCall.toolName === "get_visible_product_candidates") {
    const ready = await waitForContentReady(tabId, 8000);
    const pageType =
      ready?.pageType ?? inferWalmartPageTypeFromUrl((await chrome.tabs.get(tabId)).url);
    if (!shouldReadVisibleProductCandidates(ready ? { ready: ready.ready, pageType } : null)) {
      return {
        requestedItem: String(toolCall.arguments.requestedItem ?? ""),
        candidates: [],
        challengeDetected: Boolean(ready?.challengeDetected),
        diagnostic: `PRODUCT_CANDIDATES_SKIPPED_NON_SEARCH_PAGE:${pageType}`,
      } satisfies GetVisibleProductCandidatesOutput;
    }
  }
  return sendToContent(tabId, { type: "SMARTCART_TOOL", toolCall });
}

async function executeWalmartSearch(tabId: number, toolCall: ToolCall): Promise<SearchStatus> {
  const query = sanitizeSearchQuery(toolCall.arguments.query);
  if (!query) {
    throw new Error("Walmart search query is required.");
  }

  const navigationId = makeNavigationId();
  lastSearchNavigationIdByTab.set(tabId, navigationId);
  const startingTab = await chrome.tabs.get(tabId);
  const startingReady = await waitForContentReady(tabId, 5000);
  const startingContext = await tryGetFreshWalmartContext(tabId, toolCall);
  const startingUrl = normalizeWalmartUrlForDiagnostics(
    startingTab.url ?? startingReady?.currentUrl ?? null,
  );
  const startingPageType =
    startingContext?.pageType ??
    startingReady?.pageType ??
    inferWalmartPageTypeFromUrl(startingUrl);
  const attempt: WalmartSearchAttempt = {
    tabId,
    navigationId,
    query,
    startingUrl,
    startingPageType,
    context: {
      fulfillmentMode: startingContext?.fulfillmentMode ?? "unknown",
      selectedStoreText: startingContext?.selectedStoreText ?? null,
      storeDetectionSource: startingContext?.storeDetectionSource ?? "none",
      normalizedStoreKey: startingContext?.normalizedStoreKey ?? null,
      visibleStoreId: startingContext?.visibleStoreId ?? null,
      storeContext: startingContext?.storeContext ?? null,
    },
  };

  let method: WalmartSearchMethod = "none";
  let landing: WalmartSearchLanding | null = null;

  if (startingPageType === "home") {
    const visibleSubmission = await trySendToContent<{ ok: boolean; diagnostic?: string }>(tabId, {
      type: "SMARTCART_SUBMIT_WALMART_SEARCH",
      query,
    });
    if (visibleSubmission?.ok) {
      method = "visible-search-box";
      landing = await waitForSearchLanding(tabId, {
        query,
        startingUrl,
        startingDocumentNonce: startingReady?.documentNonce ?? null,
        timeoutMs: 9000,
      });
      if (isUsableSearchLanding(landing, query)) {
        const status = makeSearchStatus(attempt, landing, method);
        logSearchStatus(status);
        return status;
      }
    }
  }

  method = "direct-url-fallback";
  contentReadinessByTab.delete(tabId);
  invalidateWalmartContentReadiness(contentScriptReadinessByTab, tabId);
  connectorDiagnosticsByTab.delete(tabId);
  await chrome.tabs.update(tabId, { url: buildWalmartSearchUrl(query), active: true });
  landing = await waitForSearchLanding(tabId, {
    query,
    startingUrl: null,
    startingDocumentNonce: null,
    timeoutMs: 14000,
  });

  const code = isUsableSearchLanding(landing, query)
    ? undefined
    : isSearchRedirectedToHome(landing)
      ? "SEARCH_REDIRECTED_TO_HOME"
      : landing.contentScriptReady
        ? "SEARCH_NAVIGATION_FAILED"
        : "SEARCH_NOT_READY";
  const diagnostic =
    code === "SEARCH_REDIRECTED_TO_HOME"
      ? "Walmart redirected the search attempt back to the home page."
      : code === "SEARCH_NOT_READY"
        ? "Walmart search navigation did not produce a fresh ready content document."
        : code
          ? "Walmart search navigation did not produce a usable results page."
          : undefined;
  const status = makeSearchStatus(attempt, landing, method, code, diagnostic);
  logSearchStatus(status);
  return status;
}

async function executeWalmartCandidateRevalidation(
  toolCall: ToolCall,
): Promise<RevalidateWalmartCandidatesOutput> {
  const input = RevalidateWalmartCandidatesInputSchema.parse(toolCall.arguments);
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  const tabId = tab.id;
  const results: RevalidateWalmartCandidateResult[] = [];
  let latestContext: RetailerContext | null = null;

  for (const request of input.requests) {
    await chrome.tabs.update(tabId, { url: request.candidate.productUrl });
    const ready = await waitForContentReady(tabId, 15000);
    const challenge = detectWalmartHumanVerification({
      challengeDetected: ready?.challengeDetected ?? false,
      pageType: ready?.pageType ?? null,
      url: ready?.currentUrl ?? request.candidate.productUrl,
      documentNonce: ready?.documentNonce ?? null,
    });
    if (challenge.detected) {
      results.push({
        requestId: request.requestId,
        manifestId: request.manifestId ?? input.manifestId ?? null,
        requirementId: request.requirementId ?? null,
        status: "challenge",
        candidate: null,
        identityVerified: false,
        packageVerified: false,
        priceObserved: false,
        availabilityObserved: false,
        storeVerificationStatus: null,
        observedStoreKey: latestContext?.storeContext?.normalizedStoreKey ?? null,
        observedFulfillmentMode: latestContext?.fulfillmentMode ?? "unknown",
        contextConfirmed: false,
        challengeDetected: true,
        diagnosticCode: WALMART_HUMAN_VERIFICATION_DIAGNOSTIC,
      });
      break;
    }
    latestContext = await tryGetFreshWalmartContext(tabId, toolCall);
    const result = await sendToContent<RevalidateWalmartCandidateResult>(tabId, {
      type: "SMARTCART_TOOL",
      toolCall: {
        ...toolCall,
        callId: `${toolCall.callId}:${request.requestId}`.slice(0, 120),
        arguments: {
          request: {
            ...request,
            manifestId: request.manifestId ?? input.manifestId ?? null,
          },
        },
      },
    });
    results.push(result);
    if (result.challengeDetected) {
      break;
    }
  }

  const anyChallenge = results.some((result) => result.status === "challenge");
  const allComplete =
    results.length === input.requests.length &&
    results.every(
      (result) =>
        result.status === "complete" ||
        result.status === "unavailable" ||
        result.status === "identity_verified_context_unconfirmed",
    );
  return {
    jobId: input.jobId,
    manifestId: input.manifestId ?? null,
    status: anyChallenge ? "challenge" : allComplete ? "complete" : "partial",
    results,
    storeKey: latestContext?.storeContext?.normalizedStoreKey ?? null,
    fulfillmentMode: latestContext?.fulfillmentMode ?? "unknown",
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

async function readCurrentCartSnapshotFromTemporaryTab(): Promise<CartSnapshot> {
  const tab = await chrome.tabs.create({ url: "https://www.walmart.com/cart", active: false });
  if (!tab.id) {
    throw new Error("SmartCart could not create a temporary Walmart cart tab.");
  }
  try {
    await waitForContentReady(
      tab.id,
      12000,
      (snapshot) => snapshot.pageType === "cart" || snapshot.challengeDetected,
    );
    return await sendToContent<CartSnapshot>(
      tab.id,
      {
        type: "SMARTCART_CART_SNAPSHOT",
      },
      "analyze_cart",
    );
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => undefined);
  }
}

interface WalmartCartVerificationAnalysis {
  cart?: {
    itemCount?: number;
    challengeDetected?: boolean;
  };
  diagnostics?: {
    acceptedCartItemCount?: number;
    actualCartItemRootCount?: number;
    itemIds?: Array<string | null>;
    parsedQuantities?: number[];
    samples?: Array<{
      itemId?: string | null;
      parsedQuantity?: number | null;
      quantityCandidate?: number | null;
    }>;
    summary?: {
      parsedItemCount?: number | null;
    };
  };
}

async function readCartVerificationSnapshotFromTab(
  tabId: number,
  operation: WalmartContentScriptOperation = "post_write_verification",
): Promise<CartVerificationSnapshot> {
  const cart = await sendToContent<CartSnapshot>(
    tabId,
    { type: "SMARTCART_CART_SNAPSHOT" },
    operation,
  );
  const analysis = await trySendToContent<WalmartCartVerificationAnalysis>(
    tabId,
    { type: "SMARTCART_ANALYZE_CART_PAGE" },
    "analyze_cart",
  );
  const diagnostics = analysis?.diagnostics;
  const itemIds = [
    ...(diagnostics?.itemIds ?? []),
    ...(diagnostics?.samples ?? []).map((sample) => sample.itemId ?? null),
  ];
  const parsedQuantities = [
    ...(diagnostics?.parsedQuantities ?? []),
    ...(diagnostics?.samples ?? [])
      .map((sample) => sample.parsedQuantity ?? sample.quantityCandidate ?? null)
      .filter((quantity): quantity is number => typeof quantity === "number"),
  ];

  return cartVerificationSnapshotFromCart(cart, {
    acceptedCartItemCount: diagnostics?.acceptedCartItemCount ?? cart.items.length,
    actualCartItemRootCount: diagnostics?.actualCartItemRootCount ?? cart.items.length,
    parsedSummaryItemCount:
      diagnostics?.summary?.parsedItemCount ?? analysis?.cart?.itemCount ?? cart.itemCount,
    itemIds,
    parsedQuantities,
    challengeDetected: analysis?.cart?.challengeDetected ?? cart.challengeDetected,
    diagnosticCode: cartVerificationDiagnosticCode(cart, analysis),
  });
}

function cartVerificationDiagnosticCode(
  cart: CartSnapshot,
  analysis: WalmartCartVerificationAnalysis | null,
): string | null {
  if (cart.challengeDetected || analysis?.cart?.challengeDetected) {
    return "CART_CHALLENGE";
  }
  if (!analysis) {
    return "CART_ANALYSIS_UNAVAILABLE";
  }
  const accepted = analysis.diagnostics?.acceptedCartItemCount ?? cart.items.length;
  const summaryCount =
    analysis.diagnostics?.summary?.parsedItemCount ?? analysis.cart?.itemCount ?? cart.itemCount;
  if (summaryCount > 0 && accepted === 0) {
    return "CART_PARSER_PENDING";
  }
  return null;
}

async function executeBatchSearchRequestInTab(
  tabId: number,
  request: BatchSearchWalmartRequest,
  parentToolCall: ToolCall,
  expectedContext: RetailerContext | null,
  attempt: number,
): Promise<BatchSearchTabResult> {
  const landing = await waitForSearchLanding(tabId, {
    query: request.query,
    startingUrl: null,
    startingDocumentNonce: null,
    timeoutMs: 14000,
  });
  const landingVerification = detectWalmartHumanVerification({
    challengeDetected: landing.challengeDetected,
    pageType: landing.pageType,
    url: landing.url,
  });
  if (landingVerification.detected) {
    return { status: "challenge", candidates: [], diagnosticCode: WALMART_HUMAN_VERIFICATION_DIAGNOSTIC };
  }
  if (!isUsableSearchLanding(landing, request.query)) {
    return {
      status: "failed",
      candidates: [],
      diagnosticCode: isSearchRedirectedToHome(landing)
        ? "SEARCH_REDIRECTED_TO_HOME"
        : landing.contentScriptReady
          ? "SEARCH_NAVIGATION_FAILED"
          : "SEARCH_NOT_READY",
    };
  }

  const observedContext = await tryGetFreshWalmartContext(tabId, parentToolCall);
  const contextVerification = detectWalmartHumanVerification({
    challengeDetected: observedContext?.challengeDetected ?? false,
    pageType: observedContext?.pageType ?? null,
    url: observedContext?.currentUrl ?? null,
    documentNonce: observedContext?.documentNonce ?? null,
  });
  if (contextVerification.detected) {
    return { status: "challenge", candidates: [], diagnosticCode: WALMART_HUMAN_VERIFICATION_DIAGNOSTIC };
  }
  if (expectedContext?.storeContext && observedContext) {
    const verification = compareStoreContextToExpected(
      expectedContext.storeContext,
      observedContext,
      {
        tabId,
        expectedDocumentNonce: null,
      },
    );
    if (storeVerificationShouldBlockBeforeProduct(verification)) {
      return {
        status: "failed",
        candidates: [],
        diagnosticCode: verification.status,
      };
    }
  }

  const ready = await waitForContentReady(tabId, 8000);
  if (ready?.challengeDetected) {
    return { status: "challenge", candidates: [], diagnosticCode: WALMART_HUMAN_VERIFICATION_DIAGNOSTIC };
  }
  const pageType =
    ready?.pageType ?? inferWalmartPageTypeFromUrl((await chrome.tabs.get(tabId)).url);
  if (!shouldReadVisibleProductCandidates(ready ? { ready: ready.ready, pageType } : null)) {
    return {
      status: "failed",
      candidates: [],
      diagnosticCode: `PRODUCT_CANDIDATES_SKIPPED_NON_SEARCH_PAGE:${pageType}`,
    };
  }

  const output = await sendToContent<GetVisibleProductCandidatesOutput>(tabId, {
    type: "SMARTCART_TOOL",
    toolCall: makeBatchCandidateToolCall(parentToolCall, request, attempt),
  });
  if (output.challengeDetected) {
    return { status: "challenge", candidates: [], diagnosticCode: WALMART_HUMAN_VERIFICATION_DIAGNOSTIC };
  }
  if (output.candidates.length === 0 && output.diagnostic) {
    return { status: "failed", candidates: [], diagnosticCode: output.diagnostic };
  }
  return {
    status: output.candidates.length > 0 ? "complete" : "no_results",
    candidates: output.candidates,
    diagnosticCode: output.candidates.length > 0 ? null : "NO_RESULTS",
  };
}

function makeBatchCandidateToolCall(
  parentToolCall: ToolCall,
  request: BatchSearchWalmartRequest,
  attempt: number,
): ToolCall {
  return {
    callId: `${parentToolCall.callId}:${request.requestId}:candidates:${attempt}`.slice(0, 120),
    toolName: "get_visible_product_candidates",
    arguments: {
      requestedItem: request.ingredient ?? request.query,
      maximumResults: Math.max(1, Math.min(12, request.maximumCandidates * 2)),
    },
    turnId: parentToolCall.turnId,
    openAIResponseId: parentToolCall.openAIResponseId,
  };
}

async function tryGetFreshWalmartContext(
  tabId: number,
  toolCall?: ToolCall,
): Promise<RetailerContext | null> {
  try {
    return await getFreshWalmartContext(tabId, toolCall);
  } catch (error) {
    recordConnectorError(tabId, error);
    return null;
  }
}

async function waitForSearchLanding(
  tabId: number,
  options: {
    query: string;
    startingUrl: string | null;
    startingDocumentNonce: string | null;
    timeoutMs: number;
  },
): Promise<WalmartSearchLanding> {
  const startedAt = Date.now();
  let latest: WalmartSearchLanding = {
    url: options.startingUrl,
    pageType: inferWalmartPageTypeFromUrl(options.startingUrl),
    contentScriptReady: false,
    challengeDetected: false,
    productCardCount: 0,
    noResultsVisible: false,
  };

  while (Date.now() - startedAt < options.timeoutMs) {
    const tab = await chrome.tabs.get(tabId);
    const tabUrl = normalizeWalmartUrlForDiagnostics(tab.url ?? null);
    const ready = (await getLightweightContentStatus(tabId)) ?? (await getContentReady(tabId));
    const contentScriptReady = contentReadyMatchesCurrentTab(
      ready,
      tabUrl,
      options.startingUrl,
      options.startingDocumentNonce,
    );
    latest = {
      url: tabUrl ?? normalizeWalmartUrlForDiagnostics(ready?.currentUrl ?? null),
      pageType: contentScriptReady ? ready!.pageType : inferWalmartPageTypeFromUrl(tabUrl),
      contentScriptReady,
      challengeDetected: Boolean(contentScriptReady && ready?.challengeDetected),
      productCardCount: contentScriptReady ? ready!.productCardCount : 0,
      noResultsVisible: Boolean(contentScriptReady && ready?.noResultsVisible),
    };

    if (isUsableSearchLanding(latest, options.query) || isSearchRedirectedToHome(latest)) {
      return latest;
    }
    await delay(250);
  }

  return latest;
}

function logSearchStatus(status: SearchStatus): void {
  console.info("SmartCart Walmart search diagnostics", status.diagnostics ?? {});
}

async function analyzeCurrentWalmartSearchPage(): Promise<unknown> {
  const tab = await getActiveWalmartTab();
  if (!tab?.id) {
    return { error: "Open Walmart.com before analyzing the search page." };
  }
  const ready = await waitForContentReady(tab.id, 3000);
  const navigationId = lastSearchNavigationIdByTab.get(tab.id) ?? null;
  return sendToContent(tab.id, {
    type: "SMARTCART_ANALYZE_SEARCH_PAGE",
    navigationIdSuffix: navigationId ? navigationId.slice(-8) : null,
    documentNonceSuffix: ready?.documentNonce ? ready.documentNonce.slice(-8) : null,
  });
}

async function analyzeCurrentWalmartCart(): Promise<unknown> {
  const tab = await getActiveWalmartTab();
  if (!tab?.id) {
    return { error: "Open Walmart.com before analyzing the cart." };
  }
  await navigateTab(tab.id, "https://www.walmart.com/cart");
  await waitForContentReady(tab.id, 8000, (snapshot) => snapshot.pageType === "cart");
  const recoveredBeforeAnalysis =
    connectorDiagnosticsByTab.get(tab.id)?.injectionAttempted === true;
  const response = await sendToContent<Record<string, unknown>>(
    tab.id,
    {
      type: "SMARTCART_ANALYZE_CART_PAGE",
    },
    "analyze_cart",
  );
  const connectorDiagnostics = connectorDiagnosticsByTab.get(tab.id) ?? null;
  return {
    ...response,
    connectorRestored: recoveredBeforeAnalysis || connectorDiagnostics?.injectionAttempted === true,
    connectorDiagnostics,
  };
}

async function runWalmartSearchDiagnostic(): Promise<{
  context: RetailerContext | null;
  search: SearchStatus;
  candidateCount: number;
  pageType: string;
  readOnly: true;
}> {
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  await waitForContentReady(tab.id, 8000);
  const context = await tryGetFreshWalmartContext(tab.id);
  const toolCall: ToolCall = {
    callId: "diagnostic-search",
    toolName: "search_walmart_products",
    arguments: { query: "Great Value white sandwich bread 20 oz" },
    turnId: BACKGROUND_TURN_ID,
    openAIResponseId: BACKGROUND_RESPONSE_ID,
  };
  const search = await executeWalmartSearch(tab.id, toolCall);
  let candidateCount = 0;
  if (!search.code && search.resultingPageType === "search") {
    const candidates = await sendToContent<GetVisibleProductCandidatesOutput>(tab.id, {
      type: "SMARTCART_TOOL",
      toolCall: {
        callId: "diagnostic-candidates",
        toolName: "get_visible_product_candidates",
        arguments: {
          requestedItem: "Great Value white sandwich bread 20 oz",
          maximumResults: 8,
        },
        turnId: BACKGROUND_TURN_ID,
        openAIResponseId: BACKGROUND_RESPONSE_ID,
      },
    });
    candidateCount = candidates.candidates.length;
  }
  return {
    context,
    search,
    candidateCount,
    pageType: search.resultingPageType ?? "unknown",
    readOnly: true,
  };
}

async function verifyStoreContinuityPreflight(): Promise<{
  ok: boolean;
  readOnly: true;
  zeroAddClicks: true;
  checkoutInvoked: false;
  expectedStore: SanitizedStoreVerificationDiagnostics["expectedStore"];
  startingPageResult: SanitizedStoreVerificationDiagnostics;
  cartPageResult: SanitizedStoreVerificationDiagnostics | null;
  productPageResult: SanitizedStoreVerificationDiagnostics | null;
  finalPreflightResult: string;
  productPath: string;
  generatedAt: string;
}> {
  const tab = await getActiveWalmartTab();
  if (!tab?.id) {
    throw new Error("Open Walmart.com before verifying store continuity.");
  }

  const startingReady = await waitForContentReady(tab.id, 8000);
  const startingContext = await getFreshWalmartContext(tab.id);
  const expectedStore = confirmedStoreSnapshotFromContext(startingContext, tab.id);
  const startingVerification = compareStoreContextToExpected(expectedStore, startingContext, {
    tabId: tab.id,
    expectedDocumentNonce: startingReady?.documentNonce ?? null,
  });

  if (!expectedStore || !isStoreVerificationReadyToAdd(startingVerification)) {
    const startingPageResult = sanitizeStoreVerificationDiagnostics(startingVerification);
    return {
      ok: false,
      readOnly: true,
      zeroAddClicks: true,
      checkoutInvoked: false,
      expectedStore: startingPageResult.expectedStore,
      startingPageResult,
      cartPageResult: null,
      productPageResult: null,
      finalPreflightResult: startingVerification.status,
      productPath: "/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752",
      generatedAt: new Date().toISOString(),
    };
  }

  await navigateTab(tab.id, "https://www.walmart.com/cart");
  const cartReady = await waitForContentReady(
    tab.id,
    8000,
    (snapshot) => snapshot.pageType === "cart",
  );
  const cartContext = await getFreshWalmartContext(tab.id);
  const cartVerification = compareStoreContextToExpected(expectedStore, cartContext, {
    tabId: tab.id,
    expectedDocumentNonce: cartReady?.documentNonce ?? null,
  });

  await navigateTab(tab.id, GREAT_VALUE_BREAD_PRODUCT_URL);
  const productReady = await waitForContentReady(
    tab.id,
    8000,
    (snapshot) => snapshot.pageType === "product",
  );
  const productContext = await getFreshWalmartContext(tab.id);
  const productVerification = compareStoreContextToExpected(expectedStore, productContext, {
    tabId: tab.id,
    expectedDocumentNonce: productReady?.documentNonce ?? null,
  });

  const hardCartBlocker = storeVerificationShouldBlockBeforeProduct(cartVerification);
  const productReadyForAdd = isStoreVerificationReadyToAdd(productVerification);
  const finalPreflightResult =
    !hardCartBlocker && productReadyForAdd
      ? cartVerification.status === "CONFIRMED_SAME_STORE"
        ? "READY_FOR_ONE_ITEM_TEST"
        : "READY_FOR_ONE_ITEM_TEST_WITH_CART_CONTEXT_NOTE"
      : hardCartBlocker
        ? cartVerification.status
        : productVerification.status;

  return {
    ok: finalPreflightResult.startsWith("READY_FOR_ONE_ITEM_TEST"),
    readOnly: true,
    zeroAddClicks: true,
    checkoutInvoked: false,
    expectedStore: sanitizeStoreVerificationDiagnostics(startingVerification).expectedStore,
    startingPageResult: sanitizeStoreVerificationDiagnostics(startingVerification),
    cartPageResult: sanitizeStoreVerificationDiagnostics(cartVerification),
    productPageResult: sanitizeStoreVerificationDiagnostics(productVerification),
    finalPreflightResult,
    productPath: "/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752",
    generatedAt: new Date().toISOString(),
  };
}

async function commitApprovedPlan(
  approvedPlan: ApprovedCartPlan,
  serverUrl: string,
): Promise<CartExecutionReport> {
  assertCurrentWriterEligiblePlan(approvedPlan);
  const validation = await validatePlanWithServer(approvedPlan, serverUrl);
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  const tabId = tab.id;

  const addResults: CartExecutionItemResult[] = [];
  const storeVerification: StoreVerificationResult[] = [];
  const expectedStore = approvedPlan.expectedStore ?? null;

  if (validation.liveWritesEnabled) {
    if (!expectedStore) {
      const context = await getFreshWalmartContext(tabId);
      const verification = compareStoreContextToExpected(null, context, { tabId });
      storeVerification.push(verification);
      return makeStoreBlockedReport(approvedPlan, null, verification, storeVerification);
    }
    if (expectedStore.tabId !== null && expectedStore.tabId !== tabId) {
      const context = await getFreshWalmartContext(tabId);
      const verification = {
        ...compareStoreContextToExpected(expectedStore, context, { tabId }),
        status: "STALE_STORE_CONTEXT" as const,
        message:
          "SmartCart's store confirmation belongs to a different Walmart tab. No cart changes were made.",
        diagnostic: "EXPECTED_STORE_TAB_MISMATCH",
      } satisfies StoreVerificationResult;
      storeVerification.push(verification);
      return makeStoreBlockedReport(approvedPlan, null, verification, storeVerification);
    }
  }

  await navigateTab(tabId, "https://www.walmart.com/cart");
  const cartReady = await waitForContentReady(
    tabId,
    8000,
    (snapshot) => snapshot.pageType === "cart",
  );
  let baselineCart = await sendToContent<CartSnapshot>(tabId, {
    type: "SMARTCART_CART_SNAPSHOT",
  });
  if (validation.liveWritesEnabled) {
    const stableBaseline = await waitForStableBaselineCart({
      readCartVerificationSnapshot: () => readCartVerificationSnapshotFromTab(tabId),
    });
    baselineCart = stableBaseline.snapshot.cart;
    if (stableBaseline.code !== "CART_VERIFICATION_CONFIRMED") {
      return makeCartVerificationBlockedReport(
        approvedPlan,
        baselineCart,
        stableBaseline.code,
        storeVerification,
      );
    }
  }
  if (expectedStore) {
    const cartContext = await getFreshWalmartContext(tabId);
    const cartVerification = compareStoreContextToExpected(expectedStore, cartContext, {
      tabId,
      expectedDocumentNonce: cartReady?.documentNonce ?? null,
    });
    storeVerification.push(cartVerification);
    if (
      validation.liveWritesEnabled &&
      storeVerificationShouldBlockBeforeProduct(cartVerification)
    ) {
      return makeStoreBlockedReport(
        approvedPlan,
        baselineCart,
        cartVerification,
        storeVerification,
      );
    }
  }
  let blocked = false;
  let previousCart = baselineCart;
  const expectedFinalQuantities: Record<string, number> = {};

  for (const [index, item] of approvedPlan.items.entries()) {
    if (!isApprovedWalmartProductUrl(item.productUrl)) {
      addResults.push({
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity: 0,
        status: "failed",
        message: "Rejected an approved item with an invalid Walmart product URL.",
      });
      continue;
    }
    await navigateTab(tabId, item.productUrl);
    const productReady = await waitForContentReady(
      tabId,
      8000,
      (snapshot) => snapshot.pageType === "product",
    );
    if (expectedStore) {
      const productContext = await getFreshWalmartContext(tabId);
      const productVerification = compareStoreContextToExpected(expectedStore, productContext, {
        tabId,
        expectedDocumentNonce: productReady?.documentNonce ?? null,
      });
      storeVerification.push(productVerification);
      if (validation.liveWritesEnabled && !isStoreVerificationReadyToAdd(productVerification)) {
        return makeStoreBlockedReport(
          approvedPlan,
          previousCart,
          productVerification,
          storeVerification,
        );
      }
    } else if (validation.liveWritesEnabled) {
      const productContext = await getFreshWalmartContext(tabId);
      const productVerification = compareStoreContextToExpected(null, productContext, {
        tabId,
      });
      storeVerification.push(productVerification);
      return makeStoreBlockedReport(
        approvedPlan,
        previousCart,
        productVerification,
        storeVerification,
      );
    }
    const result = await sendToContent<CartExecutionItemResult>(tabId, {
      type: "SMARTCART_ADD_APPROVED_ITEM",
      item,
      liveWritesEnabled: validation.liveWritesEnabled,
      expectedStore,
    });
    addResults.push(result);
    if (/verification challenge|captcha/i.test(result.message) || result.status === "failed") {
      blocked = true;
      break;
    }
    if (validation.liveWritesEnabled) {
      await navigateTab(tabId, "https://www.walmart.com/cart");
      const postCartReady = await waitForContentReady(
        tabId,
        8000,
        (snapshot) => snapshot.pageType === "cart",
      );
      if (expectedStore) {
        const postCartContext = await getFreshWalmartContext(tabId);
        storeVerification.push(
          compareStoreContextToExpected(expectedStore, postCartContext, {
            tabId,
            expectedDocumentNonce: postCartReady?.documentNonce ?? null,
          }),
        );
      }
      const postClickVerification = await waitForApprovedCartDelta({
        baselineCart: previousCart,
        approvedItem: item,
        expectedDelta: item.quantity,
        readCartVerificationSnapshot: () => readCartVerificationSnapshotFromTab(tabId),
      });
      const postClickCart = postClickVerification.snapshot.cart;
      if (postClickVerification.code === "CART_VERIFICATION_UNEXPECTED_ITEM") {
        addResults[addResults.length - 1] = {
          ...result,
          status: "failed",
          verifiedQuantity: 0,
          message: truncateMessage(
            `Unexpected cart item appeared after Add: ${
              postClickVerification.unexpectedLine?.title ?? "unknown item"
            }. ${cartVerificationDiagnosticText(postClickVerification.diagnostics)} SmartCart stopped.`,
          ),
        };
        previousCart = postClickCart;
        blocked = true;
        break;
      }
      if (postClickVerification.code === "CART_VERIFICATION_CHALLENGE") {
        addResults[addResults.length - 1] = {
          ...result,
          status: "failed",
          verifiedQuantity: null,
          message: truncateMessage(
            `A Walmart verification challenge appeared during post-Add verification. ${cartVerificationDiagnosticText(
              postClickVerification.diagnostics,
            )} SmartCart stopped.`,
          ),
        };
        previousCart = postClickCart;
        blocked = true;
        break;
      }
      if (postClickVerification.code === "CART_VERIFICATION_QUANTITY_EXCEEDED") {
        addResults[addResults.length - 1] = {
          ...result,
          status: "failed",
          verifiedQuantity: postClickVerification.verifiedQuantity,
          message: truncateMessage(
            `The approved item quantity exceeded the approved target after Add. ${cartVerificationDiagnosticText(
              postClickVerification.diagnostics,
            )} SmartCart stopped.`,
          ),
        };
        previousCart = postClickCart;
        blocked = true;
        break;
      }
      if (postClickVerification.code !== "CART_VERIFICATION_CONFIRMED") {
        addResults[addResults.length - 1] = {
          ...result,
          status: "failed",
          verifiedQuantity: postClickVerification.verifiedQuantity,
          message: truncateMessage(
            `The approved item was not verified at the expected quantity after Add. ${cartVerificationDiagnosticText(
              postClickVerification.diagnostics,
            )} SmartCart stopped.`,
          ),
        };
        previousCart = postClickCart;
        blocked = true;
        break;
      }
      addResults[addResults.length - 1] = {
        ...result,
        verifiedQuantity: postClickVerification.verifiedQuantity,
        status: "added",
        message: truncateMessage(
          `Verified cart delta after ${postClickVerification.diagnostics.attemptCount} checks; stable observations ${postClickVerification.diagnostics.stabilityCount}. No repeat Add click or checkout.`,
        ),
      };
      expectedFinalQuantities[item.requestId] = cartQuantityForApprovedItem(postClickCart, item);
      previousCart = postClickCart;
    }
    if (index < approvedPlan.items.length - 1) {
      await delay(900);
    }
  }

  if (!validation.liveWritesEnabled) {
    const verificationFailed = addResults.some((result) => result.status === "failed");
    return {
      planId: approvedPlan.planId,
      status: verificationFailed ? "failed" : "read_only",
      checkoutInvoked: false,
      results: addResults,
      finalCart: baselineCart,
      subtotalVerified: baselineCart.subtotal !== null,
      warnings: verificationFailed
        ? [
            "Read-only verification failed for at least one approved item. No Add buttons were clicked.",
          ]
        : ["Read-only verification mode is enabled. No Add buttons were clicked."],
      ...(storeVerification.length > 0 ? { storeVerification } : {}),
    };
  }

  await navigateTab(tabId, "https://www.walmart.com/cart");
  const finalCartReady = await waitForContentReady(
    tabId,
    8000,
    (snapshot) => snapshot.pageType === "cart",
  );
  if (expectedStore) {
    const finalCartContext = await getFreshWalmartContext(tabId);
    storeVerification.push(
      compareStoreContextToExpected(expectedStore, finalCartContext, {
        tabId,
        expectedDocumentNonce: finalCartReady?.documentNonce ?? null,
      }),
    );
  }
  const finalVerificationItems = approvedPlan.items.filter(
    (item) => expectedFinalQuantities[item.requestId] !== undefined,
  );
  const finalVerification = await waitForStableFinalCart({
    approvedItems: finalVerificationItems,
    expectedFinalQuantities,
    readCartVerificationSnapshot: () => readCartVerificationSnapshotFromTab(tabId),
  });
  const finalCart = finalVerification.snapshot.cart;
  const reconciled = reconcileCartResultsFromSnapshot(
    approvedPlan,
    finalCart,
    expectedFinalQuantities,
  );
  const mergedResults = mergeResults(addResults, reconciled, finalVerification.code);
  const allAdded = mergedResults.every((result) => result.status === "added");
  const anyAdded = mergedResults.some((result) => result.status === "added");
  const warnings = blocked ? [blockedWarningText(addResults)] : [];
  if (anyAdded && finalVerification.code !== "CART_VERIFICATION_CONFIRMED") {
    warnings.push(
      truncateMessage(
        `Final cart verification ended with ${finalVerification.code}; prior stable Add results were preserved unless a hard safety condition was observed.`,
      ),
    );
  }
  warnings.push(...cartStoreContextWarnings(storeVerification, anyAdded));

  return {
    planId: approvedPlan.planId,
    status: blocked ? "blocked" : allAdded ? "completed" : anyAdded ? "partial" : "failed",
    checkoutInvoked: false,
    results: mergedResults,
    finalCart,
    subtotalVerified: finalCart.subtotal !== null,
    warnings,
    ...(storeVerification.length > 0 ? { storeVerification } : {}),
  };
}

function storeVerificationShouldBlockBeforeProduct(result: StoreVerificationResult): boolean {
  return (
    result.status === "CONFIRMED_DIFFERENT_STORE" ||
    result.status === "FULFILLMENT_CHANGED" ||
    result.status === "STALE_STORE_CONTEXT"
  );
}

function makeStoreBlockedReport(
  approvedPlan: ApprovedCartPlan,
  finalCart: CartSnapshot | null,
  verification: StoreVerificationResult,
  storeVerification: StoreVerificationResult[],
): CartExecutionReport {
  return {
    planId: approvedPlan.planId,
    status: "blocked",
    checkoutInvoked: false,
    results: approvedPlan.items.map((item) => itemStoreFailureResult(item, verification)),
    finalCart,
    subtotalVerified: finalCart?.subtotal !== null && finalCart?.subtotal !== undefined,
    warnings: [storeWarningText(verification)],
    storeVerification,
  };
}

function makeCartVerificationBlockedReport(
  approvedPlan: ApprovedCartPlan,
  finalCart: CartSnapshot,
  code: CartVerificationCode,
  storeVerification: StoreVerificationResult[],
): CartExecutionReport {
  return {
    planId: approvedPlan.planId,
    status: "blocked",
    checkoutInvoked: false,
    results: approvedPlan.items.map((item) => ({
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: 0,
      status: "failed" as const,
      message: `Cart verification baseline was not stable (${code}). No cart changes were made.`,
    })),
    finalCart,
    subtotalVerified: finalCart.subtotal !== null,
    warnings: [`Cart verification baseline was not stable (${code}). No Add buttons were clicked.`],
    ...(storeVerification.length > 0 ? { storeVerification } : {}),
  };
}

function itemStoreFailureResult(
  item: ApprovedCartPlan["items"][number],
  verification: StoreVerificationResult,
): CartExecutionItemResult {
  return {
    requestId: item.requestId,
    itemId: item.itemId,
    title: item.title,
    requestedQuantity: item.quantity,
    verifiedQuantity: 0,
    status: "failed",
    message: storeUserMessage(verification),
  };
}

function storeUserMessage(result: StoreVerificationResult): string {
  if (result.status === "CONFIRMED_DIFFERENT_STORE") {
    return truncateMessage(
      `Walmart is now using a different store than the approved proposal. Expected: ${
        result.expectedStore?.selectedStoreText ?? "unknown"
      }. Observed: ${result.observedStore?.selectedStoreText ?? "unknown"}. No cart changes were made.`,
    );
  }
  return messageForStoreVerificationStatus(result.status);
}

function storeWarningText(result: StoreVerificationResult): string {
  return truncateMessage(
    `Store verification ${result.status}. Expected: ${
      result.expectedStore?.selectedStoreText ?? "unknown"
    }. Observed: ${result.observedStore?.selectedStoreText ?? "unavailable"}.`,
  );
}

function reconcileCartResultsFromSnapshot(
  approvedPlan: ApprovedCartPlan,
  finalCart: CartSnapshot,
  expectedFinalQuantities: Record<string, number>,
): CartExecutionItemResult[] {
  if (finalCart.challengeDetected) {
    return approvedPlan.items.map((item) => ({
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "A verification challenge appeared before cart quantities could be checked.",
    }));
  }
  return approvedPlan.items.map((item) => {
    const matchingLines = finalCart.items.filter((cartItem) =>
      cartLineMatchesApprovedItem(cartItem, item),
    );
    const verifiedQuantity = matchingLines.reduce((sum, line) => sum + line.quantity, 0);
    const expectedQuantity = expectedFinalQuantities[item.requestId] ?? item.quantity;
    if (verifiedQuantity === expectedQuantity) {
      return {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity,
        status: "added" as const,
        message: "Verified final cart quantity.",
      };
    }
    if (verifiedQuantity === 0) {
      return {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity,
        status: "failed" as const,
        message: "The approved item was not found in the cart snapshot.",
      };
    }
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity,
      status: "failed" as const,
      message:
        "The item is present, but SmartCart could not safely verify or adjust the final quantity with visible cart controls.",
    };
  });
}

function truncateMessage(value: string, maxLength = 240): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}...`;
}

function cartVerificationDiagnosticText(diagnostics: CartVerificationDiagnostics): string {
  return `Verification ${diagnostics.terminalVerificationCode}; attempts ${diagnostics.attemptCount}; best items ${diagnostics.bestObservedItemCount}; accepted lines ${diagnostics.bestAcceptedCartLineCount}; expected seen ${
    diagnostics.expectedIdentitySeen ? "yes" : "no"
  }; quantities ${diagnostics.observedQuantitySequence.join(",") || "none"}; no repeat Add click; checkout false.`;
}

function mergeResults(
  addResults: CartExecutionItemResult[],
  reconciled: CartExecutionItemResult[],
  finalVerificationCode: CartVerificationCode = "CART_VERIFICATION_CONFIRMED",
): CartExecutionItemResult[] {
  return addResults.map((result) => {
    const verified = reconciled.find((entry) => entry.requestId === result.requestId);
    if (!verified) {
      return result;
    }
    if (result.status === "failed") {
      return result;
    }
    if (shouldPreserveVerifiedAddResult(finalVerificationCode, result.status, verified.status)) {
      return {
        ...result,
        message: truncateMessage(
          `${result.message} Final reconciliation was inconclusive, so SmartCart preserved the prior stable Add verification.`,
        ),
      };
    }
    return verified;
  });
}

function cartStoreContextWarnings(
  storeVerification: StoreVerificationResult[],
  itemWriteVerified: boolean,
): string[] {
  if (!itemWriteVerified) {
    return [];
  }
  const productPageConfirmed = storeVerification.some(
    (verification) =>
      verification.pageType === "product" && verification.status === "CONFIRMED_SAME_STORE",
  );
  const cartPageUnavailable = storeVerification.some(
    (verification) =>
      verification.pageType === "cart" &&
      (verification.status === "STORE_CONTEXT_TEMPORARILY_UNAVAILABLE" ||
        verification.status === "STORE_CONTEXT_UNCONFIRMED"),
  );
  if (!productPageConfirmed || !cartPageUnavailable) {
    return [];
  }
  return [
    "Walmart's cart page did not expose a reliable store label, but the exact approved item was verified and the product page confirmed the selected pickup store before the add.",
  ];
}

function blockedWarningText(addResults: CartExecutionItemResult[]): string {
  const lastFailure = [...addResults].reverse().find((result) => result.status === "failed");
  if (/verification challenge|captcha/i.test(lastFailure?.message ?? "")) {
    return "Stopped because Walmart displayed a verification challenge.";
  }
  if (/unexpected cart item/i.test(lastFailure?.message ?? "")) {
    return "Stopped because an unexpected cart item appeared after Add.";
  }
  return "Stopped because post-write cart verification did not match the approved plan.";
}

async function validatePlanWithServer(
  plan: ApprovedCartPlan,
  serverUrl: string,
): Promise<{ liveWritesEnabled: boolean }> {
  const response = await fetch(`${serverUrl}/api/plans/validate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(plan),
  });
  if (!response.ok) {
    throw new Error("The approved cart plan failed server validation.");
  }
  const result = (await response.json()) as { valid?: boolean; liveWritesEnabled?: boolean };
  if (!result.valid) {
    throw new Error("The approved cart plan token is invalid.");
  }
  return { liveWritesEnabled: Boolean(result.liveWritesEnabled) };
}

function isApprovedWalmartProductUrl(productUrl: string): boolean {
  try {
    const url = new URL(productUrl);
    return isWalmartHttpsUrl(productUrl) && url.pathname.includes("/ip/");
  } catch {
    return false;
  }
}

async function openWalmartCart(): Promise<void> {
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  await navigateTab(tab.id, "https://www.walmart.com/cart");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
