import type { WalmartPageType } from "@smartcart/contracts";
import type { SmartCartBuildIdentity } from "../buildIdentity.js";

export const CONTENT_SCRIPT_BUNDLE_FILE = "content/index.js";

export type ContentScriptErrorCode =
  | "CONTENT_SCRIPT_MISSING"
  | "CONTENT_SCRIPT_INJECTING"
  | "CONTENT_SCRIPT_READY"
  | "CONTENT_SCRIPT_BUILD_MISMATCH"
  | "CONTENT_SCRIPT_BOOTSTRAP_FAILED"
  | "CONTENT_SCRIPT_STALE_DOCUMENT"
  | "CONTENT_SCRIPT_PERMISSION_DENIED"
  | "NON_WALMART_TAB"
  | "UNSAFE_RETRY_BLOCKED";

export type WalmartConnectorStatus =
  | "ready"
  | "missing"
  | "recovering"
  | "build_mismatch"
  | "failed";

export type WalmartContentScriptOperation =
  | "status"
  | "execute_tool"
  | "search"
  | "analyze_search"
  | "analyze_cart"
  | "store_continuity"
  | "commit_plan"
  | "post_write_verification"
  | "open_cart";

export interface BrowserTabLike {
  id?: number | undefined;
  url?: string | undefined;
  pendingUrl?: string | undefined;
  status?: string | undefined;
}

export interface ScriptInjectionDetails {
  target: {
    tabId: number;
  };
  files: string[];
}

export interface WalmartContentScriptConnectionDeps {
  buildIdentity: SmartCartBuildIdentity;
  getTab: (tabId: number) => Promise<BrowserTabLike>;
  sendMessage: <TResponse>(tabId: number, message: unknown) => Promise<TResponse>;
  executeScript: (details: ScriptInjectionDetails) => Promise<unknown>;
  delay?: (ms: number) => Promise<void>;
}

export interface ContentScriptPingResponse {
  type: "SMARTCART_PING_RESPONSE";
  ready: boolean;
  extensionCommit: string;
  extensionVersion: string;
  buildIdentity?: SmartCartBuildIdentity;
  documentId: string;
  currentUrl: string | null;
  pageType: WalmartPageType;
  bootstrapStatus: string;
  bootstrapErrorCode: string | null;
  initialized: boolean;
  listenerRegistered: boolean;
  initializedAt: string;
}

export interface ContentScriptReadiness {
  tabId: number;
  documentId: string;
  currentUrl: string | null;
  pageType: WalmartPageType;
  contentBuildIdentity: SmartCartBuildIdentity | null;
  checkedAt: string;
}

export interface ConnectorDiagnostics {
  status: WalmartConnectorStatus;
  code: ContentScriptErrorCode | null;
  tabIdSuffix: string | null;
  documentIdSuffix: string | null;
  pageType: WalmartPageType | "unknown";
  validatedUrlPath: string | null;
  extensionBuild: SmartCartBuildIdentity;
  contentScriptBuild: SmartCartBuildIdentity | null;
  pingReady: boolean;
  pingBootstrapStatus: string | null;
  pingResult:
    | "ready"
    | "missing"
    | "injecting"
    | "injected"
    | "bootstrap_failed"
    | "build_mismatch"
    | "stale_document"
    | "blocked";
  injectionAttempted: boolean;
  injectionResult: "not-needed" | "succeeded" | "failed" | "blocked";
  retryCount: number;
  message: string;
}

export interface EnsureWalmartContentScriptOptions {
  operation: WalmartContentScriptOperation;
  allowInjectionRecovery?: boolean;
  expectedDocumentId?: string | null;
  readinessCache?: Map<number, ContentScriptReadiness>;
  now?: () => Date;
}

export interface EnsureWalmartContentScriptResult {
  ready: true;
  ping: ContentScriptPingResponse;
  diagnostics: ConnectorDiagnostics;
  injectionAttempted: boolean;
  retryCount: number;
}

export class ContentScriptConnectionError extends Error {
  readonly code: ContentScriptErrorCode;
  readonly diagnostics: ConnectorDiagnostics;

  constructor(code: ContentScriptErrorCode, message: string, diagnostics: ConnectorDiagnostics) {
    super(message);
    this.name = "ContentScriptConnectionError";
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

export async function ensureWalmartContentScript(
  tabId: number,
  options: EnsureWalmartContentScriptOptions,
  deps: WalmartContentScriptConnectionDeps
): Promise<EnsureWalmartContentScriptResult> {
  const tab = await deps.getTab(tabId);
  const tabUrl = tab.url ?? tab.pendingUrl ?? null;
  const tabValidation = validateWalmartContentUrl(tabUrl);
  if (!tabValidation.allowed) {
    throw makeConnectionError(
      tabValidation.code,
      userMessageForConnectorCode(tabValidation.code),
      makeDiagnostics({
        status: tabValidation.code === "NON_WALMART_TAB" ? "missing" : "failed",
        code: tabValidation.code,
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        pingResult: "blocked",
        injectionResult: "blocked",
        message: userMessageForConnectorCode(tabValidation.code)
      })
    );
  }

  const recoveryAllowed =
    options.allowInjectionRecovery ?? operationAllowsInjectionRecovery(options.operation);
  let injectionAttempted = false;
  let injectionResult: ConnectorDiagnostics["injectionResult"] = "not-needed";
  let retryCount = 0;

  const firstPing = await pingWalmartContentScript(tabId, deps);
  if (firstPing.status === "ready") {
    const readyPing = firstPing.ping.ready ? firstPing.ping : await waitForReadyPing(tabId, deps);
    return validateReadyPing(tabId, tabUrl, readyPing ?? firstPing.ping, options, deps, {
      injectionAttempted,
      injectionResult,
      retryCount
    });
  }

  if (firstPing.status === "failed" && !firstPing.noReceiver) {
    throw makeConnectionError(
      "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
      userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        pingResult: "bootstrap_failed",
        injectionResult,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED")
      })
    );
  }

  if (!recoveryAllowed) {
    throw makeConnectionError(
      "UNSAFE_RETRY_BLOCKED",
      userMessageForConnectorCode("UNSAFE_RETRY_BLOCKED"),
      makeDiagnostics({
        status: "failed",
        code: "UNSAFE_RETRY_BLOCKED",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        pingResult: "missing",
        injectionResult: "blocked",
        message: userMessageForConnectorCode("UNSAFE_RETRY_BLOCKED")
      })
    );
  }

  injectionAttempted = true;
  retryCount = 1;
  try {
    await deps.executeScript({
      target: { tabId },
      files: [CONTENT_SCRIPT_BUNDLE_FILE]
    });
    injectionResult = "succeeded";
  } catch {
    injectionResult = "failed";
    throw makeConnectionError(
      "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
      userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        pingResult: "bootstrap_failed",
        injectionAttempted,
        injectionResult,
        retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED")
      })
    );
  }

  const recoveredPing = await waitForReadyPing(tabId, deps);
  if (!recoveredPing) {
    throw makeConnectionError(
      "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
      userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        pingResult: "bootstrap_failed",
        injectionAttempted,
        injectionResult,
        retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED")
      })
    );
  }

  return validateReadyPing(tabId, tabUrl, recoveredPing, options, deps, {
    injectionAttempted,
    injectionResult,
    retryCount
  });
}

export async function sendMessageWithWalmartContentScript<TResponse>(
  tabId: number,
  message: unknown,
  options: EnsureWalmartContentScriptOptions,
  deps: WalmartContentScriptConnectionDeps
): Promise<{ response: TResponse; ensureResult: EnsureWalmartContentScriptResult }> {
  const ensureResult = await ensureWalmartContentScript(tabId, options, deps);
  let response: TResponse;
  try {
    response = await deps.sendMessage<TResponse>(tabId, message);
  } catch (error) {
    if (isNoReceiverError(error)) {
      throw makeConnectionError(
        "CONTENT_SCRIPT_MISSING",
        userMessageForConnectorCode("CONTENT_SCRIPT_MISSING"),
        {
          ...ensureResult.diagnostics,
          status: "missing",
          code: "CONTENT_SCRIPT_MISSING",
          pingResult: "missing",
          message: userMessageForConnectorCode("CONTENT_SCRIPT_MISSING")
        }
      );
    }
    throw error;
  }
  if (isErrorResponse(response)) {
    throw makeConnectionError(
      typedContentErrorCode(response.code),
      String(response.error),
      {
        ...ensureResult.diagnostics,
        code: typedContentErrorCode(response.code),
        status: "failed",
        message: String(response.error)
      }
    );
  }
  return { response, ensureResult };
}

export function isAllowedWalmartUrl(rawUrl: string | null | undefined): boolean {
  return validateWalmartContentUrl(rawUrl).allowed;
}

export function isWalmartHttpsUrl(rawUrl: string | null | undefined): boolean {
  try {
    const url = new URL(String(rawUrl ?? ""));
    return url.protocol === "https:" && (url.hostname === "www.walmart.com" || url.hostname === "walmart.com");
  } catch {
    return false;
  }
}

export function sanitizeWalmartUrlPath(rawUrl: string | null | undefined): string | null {
  try {
    const url = new URL(String(rawUrl ?? ""));
    if (url.protocol !== "https:" || !isWalmartHttpsUrl(url.toString())) {
      return null;
    }
    return url.pathname || "/";
  } catch {
    return null;
  }
}

export function normalizeWalmartUrlForConnector(rawUrl: string | null | undefined): string | null {
  try {
    const url = new URL(String(rawUrl ?? ""));
    if (url.protocol !== "https:" || !isWalmartHttpsUrl(url.toString())) {
      return null;
    }
    url.hostname = "www.walmart.com";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function isNoReceiverError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /receiving end does not exist|could not establish connection|message port closed/i.test(message);
}

export function operationAllowsInjectionRecovery(operation: WalmartContentScriptOperation): boolean {
  return operation !== "post_write_verification";
}

export function invalidateWalmartContentReadiness(
  readinessCache: Map<number, ContentScriptReadiness>,
  tabId: number
): void {
  readinessCache.delete(tabId);
}

export function userMessageForConnectorCode(code: ContentScriptErrorCode): string {
  switch (code) {
    case "NON_WALMART_TAB":
      return "Open Walmart.com before using SmartCart. No cart changes were made.";
    case "CONTENT_SCRIPT_BUILD_MISMATCH":
      return "SmartCart build mismatch. Reload the extension and restart the backend.";
    case "CONTENT_SCRIPT_PERMISSION_DENIED":
      return "SmartCart cannot safely connect to this Walmart page. No cart changes were made.";
    case "CONTENT_SCRIPT_STALE_DOCUMENT":
      return "Walmart changed pages while SmartCart was reading it. Refresh Walmart and try again. No cart changes were made.";
    case "UNSAFE_RETRY_BLOCKED":
      return "SmartCart could not safely recover the Walmart connector after a possible cart change. No further cart changes were made.";
    case "CONTENT_SCRIPT_INJECTING":
      return "Walmart connector restored. Analyzing the current cart...";
    case "CONTENT_SCRIPT_READY":
      return "Walmart connector ready.";
    case "CONTENT_SCRIPT_MISSING":
    case "CONTENT_SCRIPT_BOOTSTRAP_FAILED":
      return "SmartCart could not connect to this Walmart page. No cart changes were made.";
  }
}

function validateReadyPing(
  tabId: number,
  tabUrl: string | null,
  ping: ContentScriptPingResponse,
  options: EnsureWalmartContentScriptOptions,
  deps: WalmartContentScriptConnectionDeps,
  recovery: {
    injectionAttempted: boolean;
    injectionResult: ConnectorDiagnostics["injectionResult"];
    retryCount: number;
  }
): EnsureWalmartContentScriptResult {
  const contentBuild = ping.buildIdentity ?? {
    commit: ping.extensionCommit,
    buildTime: "unknown",
    extensionVersion: ping.extensionVersion,
    buildMode: "unknown"
  };
  const normalizedTabUrl = normalizeWalmartUrlForConnector(tabUrl);
  const normalizedPingUrl = normalizeWalmartUrlForConnector(ping.currentUrl);

  if (!ping.ready) {
    throw makeConnectionError(
      "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
      userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        contentScriptBuild: contentBuild,
        ping,
        pingResult: "bootstrap_failed",
        injectionAttempted: recovery.injectionAttempted,
        injectionResult: recovery.injectionResult,
        retryCount: recovery.retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_BOOTSTRAP_FAILED")
      })
    );
  }

  if (!contentBuildMatchesExtension(contentBuild, deps.buildIdentity)) {
    throw makeConnectionError(
      "CONTENT_SCRIPT_BUILD_MISMATCH",
      userMessageForConnectorCode("CONTENT_SCRIPT_BUILD_MISMATCH"),
      makeDiagnostics({
        status: "build_mismatch",
        code: "CONTENT_SCRIPT_BUILD_MISMATCH",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        contentScriptBuild: contentBuild,
        ping,
        pingResult: "build_mismatch",
        injectionAttempted: recovery.injectionAttempted,
        injectionResult: recovery.injectionResult,
        retryCount: recovery.retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_BUILD_MISMATCH")
      })
    );
  }

  if (options.expectedDocumentId && ping.documentId !== options.expectedDocumentId) {
    throw makeConnectionError(
      "CONTENT_SCRIPT_STALE_DOCUMENT",
      userMessageForConnectorCode("CONTENT_SCRIPT_STALE_DOCUMENT"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_STALE_DOCUMENT",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        contentScriptBuild: contentBuild,
        ping,
        pingResult: "stale_document",
        injectionAttempted: recovery.injectionAttempted,
        injectionResult: recovery.injectionResult,
        retryCount: recovery.retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_STALE_DOCUMENT")
      })
    );
  }

  if (normalizedTabUrl && normalizedPingUrl && new URL(normalizedTabUrl).pathname !== new URL(normalizedPingUrl).pathname) {
    throw makeConnectionError(
      "CONTENT_SCRIPT_STALE_DOCUMENT",
      userMessageForConnectorCode("CONTENT_SCRIPT_STALE_DOCUMENT"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_STALE_DOCUMENT",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        contentScriptBuild: contentBuild,
        ping,
        pingResult: "stale_document",
        injectionAttempted: recovery.injectionAttempted,
        injectionResult: recovery.injectionResult,
        retryCount: recovery.retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_STALE_DOCUMENT")
      })
    );
  }

  if ((ping.pageType === "login" || ping.pageType === "challenge") && options.operation !== "status") {
    throw makeConnectionError(
      "CONTENT_SCRIPT_PERMISSION_DENIED",
      userMessageForConnectorCode("CONTENT_SCRIPT_PERMISSION_DENIED"),
      makeDiagnostics({
        status: "failed",
        code: "CONTENT_SCRIPT_PERMISSION_DENIED",
        tabId,
        tabUrl,
        extensionBuild: deps.buildIdentity,
        contentScriptBuild: contentBuild,
        ping,
        pingResult: "blocked",
        injectionAttempted: recovery.injectionAttempted,
        injectionResult: recovery.injectionResult,
        retryCount: recovery.retryCount,
        message: userMessageForConnectorCode("CONTENT_SCRIPT_PERMISSION_DENIED")
      })
    );
  }

  const diagnostics = makeDiagnostics({
    status: "ready",
    code: "CONTENT_SCRIPT_READY",
    tabId,
    tabUrl,
    extensionBuild: deps.buildIdentity,
    contentScriptBuild: contentBuild,
    ping,
    pingResult: recovery.injectionAttempted ? "injected" : "ready",
    injectionAttempted: recovery.injectionAttempted,
    injectionResult: recovery.injectionResult,
    retryCount: recovery.retryCount,
    message: recovery.injectionAttempted
      ? "Walmart connector restored."
      : userMessageForConnectorCode("CONTENT_SCRIPT_READY")
  });

  options.readinessCache?.set(tabId, {
    tabId,
    documentId: ping.documentId,
    currentUrl: normalizedPingUrl ?? normalizedTabUrl,
    pageType: ping.pageType,
    contentBuildIdentity: contentBuild,
    checkedAt: (options.now?.() ?? new Date()).toISOString()
  });

  return {
    ready: true,
    ping,
    diagnostics,
    injectionAttempted: recovery.injectionAttempted,
    retryCount: recovery.retryCount
  };
}

async function waitForReadyPing(
  tabId: number,
  deps: WalmartContentScriptConnectionDeps
): Promise<ContentScriptPingResponse | null> {
  const wait = deps.delay ?? defaultDelay;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await wait(150);
    const ping = await pingWalmartContentScript(tabId, deps);
    if (ping.status === "ready" && ping.ping.ready) {
      return ping.ping;
    }
    if (ping.status === "ready" && ping.ping.bootstrapStatus === "failed") {
      return ping.ping;
    }
  }
  return null;
}

async function pingWalmartContentScript(
  tabId: number,
  deps: WalmartContentScriptConnectionDeps
): Promise<
  | { status: "ready"; ping: ContentScriptPingResponse }
  | { status: "failed"; noReceiver: boolean }
> {
  try {
    const response = await deps.sendMessage<unknown>(tabId, { type: "SMARTCART_PING" });
    if (isContentScriptPingResponse(response)) {
      return { status: "ready", ping: response };
    }
    return { status: "failed", noReceiver: false };
  } catch (error) {
    return { status: "failed", noReceiver: isNoReceiverError(error) };
  }
}

function isContentScriptPingResponse(value: unknown): value is ContentScriptPingResponse {
  const response = value as Partial<ContentScriptPingResponse> | null;
  return (
    Boolean(response) &&
    response?.type === "SMARTCART_PING_RESPONSE" &&
    typeof response.ready === "boolean" &&
    typeof response.documentId === "string" &&
    typeof response.extensionCommit === "string" &&
    typeof response.extensionVersion === "string" &&
    typeof response.pageType === "string" &&
    typeof response.bootstrapStatus === "string"
  );
}

function validateWalmartContentUrl(
  rawUrl: string | null | undefined
): { allowed: true } | { allowed: false; code: "NON_WALMART_TAB" | "CONTENT_SCRIPT_PERMISSION_DENIED" } {
  try {
    const url = new URL(String(rawUrl ?? ""));
    if (url.protocol !== "https:" || (url.hostname !== "www.walmart.com" && url.hostname !== "walmart.com")) {
      return { allowed: false, code: "NON_WALMART_TAB" };
    }
    if (isUnsafeCheckoutUrl(url)) {
      return { allowed: false, code: "CONTENT_SCRIPT_PERMISSION_DENIED" };
    }
    return { allowed: true };
  } catch {
    return { allowed: false, code: "NON_WALMART_TAB" };
  }
}

function isUnsafeCheckoutUrl(url: URL): boolean {
  const path = url.pathname.toLowerCase();
  return (
    path.startsWith("/checkout") ||
    path.includes("/checkout/") ||
    path.startsWith("/payment") ||
    path.includes("/payment/")
  );
}

function contentBuildMatchesExtension(
  contentBuild: SmartCartBuildIdentity,
  extensionBuild: SmartCartBuildIdentity
): boolean {
  if (extensionBuild.commit !== "unknown" && contentBuild.commit !== extensionBuild.commit) {
    return false;
  }
  if (extensionBuild.buildTime !== "unknown" && contentBuild.buildTime !== extensionBuild.buildTime) {
    return false;
  }
  if (
    extensionBuild.extensionVersion !== "unknown" &&
    contentBuild.extensionVersion !== extensionBuild.extensionVersion
  ) {
    return false;
  }
  return true;
}

function makeDiagnostics(options: {
  status: WalmartConnectorStatus;
  code: ContentScriptErrorCode | null;
  tabId: number;
  tabUrl: string | null;
  extensionBuild: SmartCartBuildIdentity;
  contentScriptBuild?: SmartCartBuildIdentity | null;
  ping?: ContentScriptPingResponse;
  pingResult: ConnectorDiagnostics["pingResult"];
  injectionAttempted?: boolean;
  injectionResult?: ConnectorDiagnostics["injectionResult"];
  retryCount?: number;
  message: string;
}): ConnectorDiagnostics {
  return {
    status: options.status,
    code: options.code,
    tabIdSuffix: suffixId(options.tabId),
    documentIdSuffix: suffixId(options.ping?.documentId ?? null),
    pageType: options.ping?.pageType ?? "unknown",
    validatedUrlPath: sanitizeWalmartUrlPath(options.tabUrl),
    extensionBuild: sanitizeBuildIdentity(options.extensionBuild),
    contentScriptBuild: options.contentScriptBuild ? sanitizeBuildIdentity(options.contentScriptBuild) : null,
    pingReady: Boolean(options.ping?.ready),
    pingBootstrapStatus: options.ping?.bootstrapStatus ?? null,
    pingResult: options.pingResult,
    injectionAttempted: Boolean(options.injectionAttempted),
    injectionResult: options.injectionResult ?? "not-needed",
    retryCount: options.retryCount ?? 0,
    message: options.message
  };
}

function typedContentErrorCode(value: unknown): ContentScriptErrorCode {
  if (
    value === "CONTENT_SCRIPT_BOOTSTRAP_FAILED" ||
    value === "CONTENT_SCRIPT_RUNTIME_ERROR"
  ) {
    return "CONTENT_SCRIPT_BOOTSTRAP_FAILED";
  }
  return "CONTENT_SCRIPT_BOOTSTRAP_FAILED";
}

function isErrorResponse(value: unknown): value is { error: unknown; code?: unknown } {
  return Boolean(value && typeof value === "object" && "error" in value);
}

function makeConnectionError(
  code: ContentScriptErrorCode,
  message: string,
  diagnostics: ConnectorDiagnostics
): ContentScriptConnectionError {
  return new ContentScriptConnectionError(code, message, diagnostics);
}

function sanitizeBuildIdentity(identity: SmartCartBuildIdentity): SmartCartBuildIdentity {
  return {
    commit: sanitizeBuildField(identity.commit),
    buildTime: sanitizeBuildField(identity.buildTime),
    extensionVersion: sanitizeBuildField(identity.extensionVersion),
    buildMode: sanitizeBuildField(identity.buildMode)
  };
}

function sanitizeBuildField(value: unknown): string {
  if (typeof value !== "string") {
    return "unknown";
  }
  return value.replace(/[^A-Za-z0-9:_.+\-TZ]/g, "").slice(0, 80) || "unknown";
}

function suffixId(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return String(value).slice(-8);
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
