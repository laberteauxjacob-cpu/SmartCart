import type { WalmartPageType } from "@smartcart/contracts";
import type { SmartCartBuildIdentity } from "../buildIdentity.js";

export type SmartCartContentBootstrapStatus = "listener-ready" | "runtime-loading" | "ready" | "failed";

export type SmartCartContentErrorCode =
  | "CONTENT_SCRIPT_BOOTSTRAP_FAILED"
  | "CONTENT_SCRIPT_RUNTIME_ERROR";

export interface SmartCartContentReadySnapshot {
  ready: true;
  documentNonce: string;
  readyState: DocumentReadyState;
  pageType: WalmartPageType;
  currentUrl: string | null;
  challengeDetected: boolean;
  productCardCount: number;
  noResultsVisible: boolean;
}

export interface SmartCartContentRuntime {
  startSmartCartContentRuntime: (documentId: string) => Promise<void> | void;
  handleSmartCartContentMessage: (message: unknown, documentId: string) => Promise<unknown>;
  getSmartCartContentReadyStatus?: (documentId: string) => Promise<SmartCartContentReadySnapshot>;
  getSmartCartPageType?: () => WalmartPageType;
}

export interface SmartCartContentPingResponse {
  type: "SMARTCART_PING_RESPONSE";
  ready: boolean;
  extensionCommit: string;
  extensionVersion: string;
  buildIdentity: SmartCartBuildIdentity;
  documentId: string;
  currentUrl: string | null;
  pageType: WalmartPageType;
  bootstrapStatus: SmartCartContentBootstrapStatus;
  bootstrapErrorCode: SmartCartContentErrorCode | null;
  initialized: boolean;
  listenerRegistered: boolean;
  initializedAt: string;
}

export interface SmartCartContentScriptState {
  initialized: boolean;
  listenerRegistered: boolean;
  buildIdentity: SmartCartBuildIdentity;
  documentId: string;
  currentUrl: string | null;
  pageType: WalmartPageType;
  bootstrapStatus: SmartCartContentBootstrapStatus;
  bootstrapErrorCode: SmartCartContentErrorCode | null;
  initializedAt: string;
  runtime: SmartCartContentRuntime | null;
  runtimePromise: Promise<SmartCartContentRuntime | null> | null;
  listener: ContentMessageListener | null;
}

export interface ChromeRuntimeLike {
  onMessage: {
    addListener: (listener: ContentMessageListener) => void;
  };
  sendMessage?: (message: unknown) => Promise<unknown> | void;
}

export type ContentMessageListener = (
  message: unknown,
  sender: unknown,
  sendResponse: (response?: unknown) => void
) => true;

export interface RegisterContentScriptOptions {
  buildIdentity: SmartCartBuildIdentity;
  chromeRuntime?: ChromeRuntimeLike | null;
  loadRuntime: () => Promise<SmartCartContentRuntime>;
  locationHref?: string | null;
  now?: () => Date;
  randomId?: () => string;
}

declare global {
  var __SMARTCART_CONTENT_SCRIPT__: SmartCartContentScriptState | undefined;
}

export function registerSmartCartContentScript(
  options: RegisterContentScriptOptions
): SmartCartContentScriptState {
  const state = getOrCreateContentScriptState(options);
  updateLocationFields(state, options.locationHref);
  const chromeRuntime = options.chromeRuntime ?? getGlobalChromeRuntime();

  if (chromeRuntime && !state.listenerRegistered) {
    state.listener = makeContentMessageListener(state);
    chromeRuntime.onMessage.addListener(state.listener);
    state.listenerRegistered = true;
    if (state.bootstrapStatus === "listener-ready") {
      state.bootstrapStatus = "runtime-loading";
    }
  }

  if (!state.runtimePromise) {
    state.bootstrapStatus = state.listenerRegistered ? "runtime-loading" : state.bootstrapStatus;
    state.runtimePromise = options
      .loadRuntime()
      .then(async (runtime) => {
        state.runtime = runtime;
        state.initialized = true;
        state.bootstrapStatus = "ready";
        state.bootstrapErrorCode = null;
        await runtime.startSmartCartContentRuntime(state.documentId);
        return runtime;
      })
      .catch(() => {
        state.runtime = null;
        state.initialized = false;
        state.bootstrapStatus = "failed";
        state.bootstrapErrorCode = "CONTENT_SCRIPT_BOOTSTRAP_FAILED";
        return null;
      });
  }

  return state;
}

export function makeContentMessageListener(
  state: SmartCartContentScriptState
): ContentMessageListener {
  return (message, _sender, sendResponse) => {
    void handleContentBootstrapMessage(state, message)
      .then((response) => sendResponse(response))
      .catch((error) =>
        sendResponse({
          error: "SmartCart content script failed to handle the page message.",
          code: "CONTENT_SCRIPT_RUNTIME_ERROR",
          diagnostic: sanitizeErrorMessage(error)
        })
      );
    return true;
  };
}

export async function handleContentBootstrapMessage(
  state: SmartCartContentScriptState,
  message: unknown
): Promise<unknown> {
  updateLocationFields(state);
  if (isSmartCartPingMessage(message)) {
    return makeSmartCartPingResponse(state);
  }

  const runtime = state.runtime ?? (await state.runtimePromise);
  if (!runtime || state.bootstrapStatus !== "ready") {
    return {
      error: "SmartCart content script did not finish bootstrapping. No cart changes were made.",
      code: "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
      bootstrapStatus: state.bootstrapStatus,
      bootstrapErrorCode: state.bootstrapErrorCode
    };
  }

  try {
    return await runtime.handleSmartCartContentMessage(message, state.documentId);
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Unknown content script error.",
      code: "CONTENT_SCRIPT_RUNTIME_ERROR"
    };
  }
}

export function makeSmartCartPingResponse(
  state: SmartCartContentScriptState
): SmartCartContentPingResponse {
  updateLocationFields(state);
  return {
    type: "SMARTCART_PING_RESPONSE",
    ready: state.listenerRegistered && state.initialized && state.bootstrapStatus === "ready",
    extensionCommit: sanitizeBuildField(state.buildIdentity.commit),
    extensionVersion: sanitizeBuildField(state.buildIdentity.extensionVersion),
    buildIdentity: {
      commit: sanitizeBuildField(state.buildIdentity.commit),
      buildTime: sanitizeBuildField(state.buildIdentity.buildTime),
      extensionVersion: sanitizeBuildField(state.buildIdentity.extensionVersion),
      buildMode: sanitizeBuildField(state.buildIdentity.buildMode)
    },
    documentId: state.documentId,
    currentUrl: state.currentUrl,
    pageType: state.runtime?.getSmartCartPageType?.() ?? state.pageType,
    bootstrapStatus: state.bootstrapStatus,
    bootstrapErrorCode: state.bootstrapErrorCode,
    initialized: state.initialized,
    listenerRegistered: state.listenerRegistered,
    initializedAt: state.initializedAt
  };
}

function getOrCreateContentScriptState(
  options: RegisterContentScriptOptions
): SmartCartContentScriptState {
  if (globalThis.__SMARTCART_CONTENT_SCRIPT__) {
    return globalThis.__SMARTCART_CONTENT_SCRIPT__;
  }
  const state: SmartCartContentScriptState = {
    initialized: false,
    listenerRegistered: false,
    buildIdentity: options.buildIdentity,
    documentId: options.randomId?.() ?? makeDocumentId(),
    currentUrl: sanitizeWalmartUrlForPing(options.locationHref ?? globalThis.location?.href ?? null),
    pageType: inferPageTypeFromUrl(options.locationHref ?? globalThis.location?.href ?? null),
    bootstrapStatus: "listener-ready",
    bootstrapErrorCode: null,
    initializedAt: (options.now?.() ?? new Date()).toISOString(),
    runtime: null,
    runtimePromise: null,
    listener: null
  };
  globalThis.__SMARTCART_CONTENT_SCRIPT__ = state;
  return state;
}

function isSmartCartPingMessage(message: unknown): boolean {
  return Boolean(message && typeof message === "object" && (message as { type?: unknown }).type === "SMARTCART_PING");
}

function getGlobalChromeRuntime(): ChromeRuntimeLike | null {
  return (globalThis as { chrome?: { runtime?: ChromeRuntimeLike } }).chrome?.runtime ?? null;
}

function updateLocationFields(state: SmartCartContentScriptState, locationHref?: string | null): void {
  const currentHref = locationHref ?? globalThis.location?.href ?? null;
  state.currentUrl = sanitizeWalmartUrlForPing(currentHref);
  state.pageType = inferPageTypeFromUrl(currentHref);
}

function sanitizeWalmartUrlForPing(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || !isWalmartHostname(url.hostname)) {
      return null;
    }
    url.hostname = "www.walmart.com";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function inferPageTypeFromUrl(rawUrl: string | null | undefined): WalmartPageType {
  if (!rawUrl) {
    return "unknown";
  }
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || !isWalmartHostname(url.hostname)) {
      return "unknown";
    }
    if (url.pathname.includes("/account/login")) {
      return "login";
    }
    if (url.pathname.startsWith("/cart")) {
      return "cart";
    }
    if (url.pathname.includes("/search")) {
      return "search";
    }
    if (url.pathname.includes("/ip/")) {
      return "product";
    }
    if (url.pathname === "/") {
      return "home";
    }
  } catch {
    return "unknown";
  }
  return "unknown";
}

function isWalmartHostname(hostname: string): boolean {
  return hostname === "www.walmart.com" || hostname === "walmart.com";
}

function makeDocumentId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function sanitizeBuildField(value: unknown): string {
  if (typeof value !== "string") {
    return "unknown";
  }
  return value.replace(/[^A-Za-z0-9:_.+\-TZ]/g, "").slice(0, 80) || "unknown";
}

function sanitizeErrorMessage(error: unknown): string {
  return error instanceof Error ? sanitizeBuildField(error.message) : "unknown";
}
