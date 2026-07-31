import type { WalmartPageType } from "@smartcart/contracts";
import type { SmartCartBuildIdentity } from "../buildIdentity.js";

export const CONTENT_BOOTSTRAP_FILE = "content/bootstrap.js";
export const CONTENT_RUNTIME_FILE = "content/runtime.js";
export const CONTENT_SCRIPT_BUNDLE_FILE = CONTENT_BOOTSTRAP_FILE;

export type ContentScriptErrorCode =
  | "NO_ACTIVE_TAB"
  | "TAB_URL_UNAVAILABLE"
  | "NON_WALMART_TAB"
  | "UNSAFE_WALMART_PATH"
  | "HOST_PERMISSION_MISSING"
  | "SCRIPTING_PERMISSION_MISSING"
  | "CONTENT_SCRIPT_MISSING"
  | "CONTENT_SCRIPT_READY"
  | "CONTENT_SCRIPT_BUILD_MISMATCH"
  | "CONTENT_SCRIPT_PERMISSION_DENIED"
  | "UNSAFE_RETRY_BLOCKED"
  | "PROBE_SUCCEEDED"
  | "PROBE_PERMISSION_DENIED"
  | "PROBE_UNSUPPORTED_URL"
  | "PROBE_EXECUTION_FAILED"
  | "BOOTSTRAP_INJECTION_FAILED"
  | "BOOTSTRAP_PING_FAILED"
  | "RUNTIME_INITIALIZATION_FAILED"
  | "STALE_DOCUMENT";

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

export type ConnectorStage =
  | "RESOLVE_TAB"
  | "CHECK_URL"
  | "CHECK_PERMISSIONS"
  | "PING_EXISTING_RECEIVER"
  | "RUN_MINIMAL_SCRIPTING_PROBE"
  | "INJECT_BOOTSTRAP"
  | "PING_BOOTSTRAP"
  | "INITIALIZE_RUNTIME"
  | "VERIFY_RUNTIME_READY"
  | "RUN_READ_ONLY_OPERATION";

export interface BrowserTabLike {
  id?: number | undefined;
  url?: string | undefined;
  pendingUrl?: string | undefined;
  status?: string | undefined;
}

export interface ScriptInjectionDetails {
  target: {
    tabId: number;
    frameIds?: number[];
  };
  files?: string[];
  func?: () => MinimalProbePayload;
}

export interface MessageOptionsLike {
  frameId?: number;
}

export interface PermissionRequestLike {
  permissions?: string[];
  origins?: string[];
}

export interface ManifestLike {
  permissions?: string[];
  host_permissions?: string[];
  content_scripts?: Array<{ matches?: string[]; js?: string[] }>;
}

export interface WalmartContentScriptConnectionDeps {
  buildIdentity: SmartCartBuildIdentity;
  getTab: (tabId: number) => Promise<BrowserTabLike>;
  sendMessage: <TResponse>(
    tabId: number,
    message: unknown,
    options?: MessageOptionsLike
  ) => Promise<TResponse>;
  executeScript: (details: ScriptInjectionDetails) => Promise<unknown>;
  getManifest?: () => ManifestLike;
  containsPermissions?: (permissions: PermissionRequestLike) => Promise<boolean>;
  delay?: (ms: number) => Promise<void>;
}

export interface MinimalProbePayload {
  origin: string;
  pathname: string;
  readyState: DocumentReadyState;
}

export interface PermissionPreflight {
  scriptingPermissionDeclared: boolean;
  wwwWalmartHostDeclared: boolean;
  bareWalmartHostDeclared: boolean;
  wwwWalmartHostCurrentlyGranted: boolean;
  bareWalmartHostCurrentlyGranted: boolean;
}

export interface ContentScriptPingResponse {
  type: "SMARTCART_PING_RESPONSE";
  ready: boolean;
  extensionCommit: string;
  extensionVersion: string;
  buildIdentity?: SmartCartBuildIdentity;
  bootstrapBuildIdentity?: SmartCartBuildIdentity | null;
  runtimeBuildIdentity?: SmartCartBuildIdentity | null;
  documentId: string;
  currentUrl: string | null;
  pageType: WalmartPageType;
  bootstrapStatus: string;
  bootstrapErrorCode: string | null;
  runtimeStatus?: string | null;
  runtimeErrorCode?: string | null;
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

export interface ConnectorStageRecord {
  stage: ConnectorStage;
  ok: boolean;
  code: ContentScriptErrorCode | null;
  message: string;
  elapsedMs: number;
}

export interface ConnectorDiagnostics {
  status: WalmartConnectorStatus;
  finalState: "CONNECTOR_READY" | "CONNECTOR_FAILED";
  code: ContentScriptErrorCode | null;
  failureCode: ContentScriptErrorCode | null;
  tabIdSuffix: string | null;
  documentIdSuffix: string | null;
  pageType: WalmartPageType | "unknown";
  validatedUrlPath: string | null;
  extensionBuild: SmartCartBuildIdentity;
  contentScriptBuild: SmartCartBuildIdentity | null;
  bootstrapBuild: SmartCartBuildIdentity | null;
  runtimeBuild: SmartCartBuildIdentity | null;
  permissionPreflight: PermissionPreflight | null;
  stateMachine: ConnectorStageRecord[];
  initialPingTarget: {
    tabIdSuffix: string | null;
    frameId: 0;
    cachedDocumentIdUsed: false;
  } | null;
  initialPingResult: "not_attempted" | "receiver_missing" | "bootstrap_ready" | "runtime_ready" | "failed";
  minimalProbeResult:
    | "not_attempted"
    | "PROBE_SUCCEEDED"
    | "PROBE_PERMISSION_DENIED"
    | "PROBE_UNSUPPORTED_URL"
    | "PROBE_EXECUTION_FAILED";
  minimalProbe: MinimalProbePayload | null;
  bootstrapFilePath: typeof CONTENT_BOOTSTRAP_FILE;
  runtimeFilePath: typeof CONTENT_RUNTIME_FILE;
  bootstrapInjectionResult: "not_attempted" | "succeeded" | "failed";
  postInjectionPingResult: "not_attempted" | "bootstrap_ready" | "runtime_ready" | "failed";
  runtimeInitializationResult: "not_attempted" | "succeeded" | "failed";
  runtimeReadyResult: "not_attempted" | "ready" | "failed";
  pingReady: boolean;
  pingBootstrapStatus: string | null;
  pingRuntimeStatus: string | null;
  pingResult:
    | "ready"
    | "missing"
    | "bootstrap_ready"
    | "runtime_ready"
    | "bootstrap_failed"
    | "runtime_failed"
    | "build_mismatch"
    | "stale_document"
    | "blocked";
  injectionAttempted: boolean;
  injectionResult: "not-needed" | "succeeded" | "failed" | "blocked";
  retryCount: number;
  sanitizedErrorMessage: string | null;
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

interface ConnectorRunContext {
  tabId: number;
  tabUrl: string | null;
  records: ConnectorStageRecord[];
  permissionPreflight: PermissionPreflight | null;
  initialPingTarget: ConnectorDiagnostics["initialPingTarget"];
  initialPingResult: ConnectorDiagnostics["initialPingResult"];
  minimalProbeResult: ConnectorDiagnostics["minimalProbeResult"];
  minimalProbe: MinimalProbePayload | null;
  bootstrapInjectionResult: ConnectorDiagnostics["bootstrapInjectionResult"];
  postInjectionPingResult: ConnectorDiagnostics["postInjectionPingResult"];
  runtimeInitializationResult: ConnectorDiagnostics["runtimeInitializationResult"];
  runtimeReadyResult: ConnectorDiagnostics["runtimeReadyResult"];
  lastPing: ContentScriptPingResponse | null;
  contentScriptBuild: SmartCartBuildIdentity | null;
  injectionAttempted: boolean;
  injectionResult: ConnectorDiagnostics["injectionResult"];
  retryCount: number;
  sanitizedErrorMessage: string | null;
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
  const context = makeRunContext(tabId);
  const recoveryAllowed =
    options.allowInjectionRecovery ?? operationAllowsInjectionRecovery(options.operation);

  const tabStartedAt = Date.now();
  let tab: BrowserTabLike;
  try {
    tab = await deps.getTab(tabId);
  } catch (error) {
    context.sanitizedErrorMessage = sanitizeChromeError(error);
    recordStage(context, "RESOLVE_TAB", false, "NO_ACTIVE_TAB", context.sanitizedErrorMessage, tabStartedAt);
    fail(context, "NO_ACTIVE_TAB", userMessageForConnectorCode("NO_ACTIVE_TAB"), deps);
  }
  if (!tab.id) {
    recordStage(context, "RESOLVE_TAB", false, "NO_ACTIVE_TAB", "No active tab was available.", tabStartedAt);
    fail(context, "NO_ACTIVE_TAB", userMessageForConnectorCode("NO_ACTIVE_TAB"), deps);
  }
  context.tabUrl = tab.url ?? tab.pendingUrl ?? null;
  recordStage(context, "RESOLVE_TAB", true, null, "Resolved active tab.", tabStartedAt);

  const urlStartedAt = Date.now();
  const tabValidation = validateWalmartContentUrl(context.tabUrl);
  if (!tabValidation.allowed) {
    recordStage(context, "CHECK_URL", false, tabValidation.code, userMessageForConnectorCode(tabValidation.code), urlStartedAt);
    fail(context, tabValidation.code, userMessageForConnectorCode(tabValidation.code), deps);
  }
  recordStage(context, "CHECK_URL", true, null, "Validated Walmart tab URL.", urlStartedAt);

  const permissionStartedAt = Date.now();
  const permissionPreflight = await checkRuntimePermissions(deps);
  context.permissionPreflight = permissionPreflight;
  if (!permissionPreflight.scriptingPermissionDeclared) {
    recordStage(
      context,
      "CHECK_PERMISSIONS",
      false,
      "SCRIPTING_PERMISSION_MISSING",
      userMessageForConnectorCode("SCRIPTING_PERMISSION_MISSING"),
      permissionStartedAt
    );
    fail(context, "SCRIPTING_PERMISSION_MISSING", userMessageForConnectorCode("SCRIPTING_PERMISSION_MISSING"), deps);
  }
  if (!permissionPreflight.wwwWalmartHostCurrentlyGranted || !permissionPreflight.bareWalmartHostCurrentlyGranted) {
    recordStage(
      context,
      "CHECK_PERMISSIONS",
      false,
      "HOST_PERMISSION_MISSING",
      userMessageForConnectorCode("HOST_PERMISSION_MISSING"),
      permissionStartedAt
    );
    fail(context, "HOST_PERMISSION_MISSING", userMessageForConnectorCode("HOST_PERMISSION_MISSING"), deps);
  }
  recordStage(context, "CHECK_PERMISSIONS", true, null, "Runtime permissions are available.", permissionStartedAt);

  const initialPingStartedAt = Date.now();
  context.initialPingTarget = {
    tabIdSuffix: suffixId(tabId),
    frameId: 0,
    cachedDocumentIdUsed: false
  };
  const initialPing = await pingWalmartContentScript(tabId, deps);
  if (initialPing.status === "ready") {
    context.lastPing = initialPing.ping;
    context.contentScriptBuild = contentBuildFromPing(initialPing.ping);
    validatePingForTab(context, initialPing.ping, options, deps);
    context.initialPingResult = initialPing.ping.ready ? "runtime_ready" : "bootstrap_ready";
    recordStage(
      context,
      "PING_EXISTING_RECEIVER",
      true,
      null,
      initialPing.ping.ready ? "Existing runtime receiver is ready." : "Existing bootstrap receiver is ready.",
      initialPingStartedAt
    );
    if (initialPing.ping.ready) {
      return makeReadyResult(context, initialPing.ping, options, deps);
    }
  } else {
    context.initialPingResult = initialPing.noReceiver ? "receiver_missing" : "failed";
    recordStage(
      context,
      "PING_EXISTING_RECEIVER",
      false,
      initialPing.noReceiver ? "CONTENT_SCRIPT_MISSING" : "BOOTSTRAP_PING_FAILED",
      initialPing.noReceiver ? "No existing content-script receiver." : "Existing receiver did not return a valid ping.",
      initialPingStartedAt
    );
    if (!initialPing.noReceiver) {
      fail(context, "BOOTSTRAP_PING_FAILED", userMessageForConnectorCode("BOOTSTRAP_PING_FAILED"), deps);
    }
  }

  if (!context.lastPing) {
    if (!recoveryAllowed) {
      context.injectionResult = "blocked";
      recordStage(
        context,
        "RUN_MINIMAL_SCRIPTING_PROBE",
        false,
        "UNSAFE_RETRY_BLOCKED",
        userMessageForConnectorCode("UNSAFE_RETRY_BLOCKED"),
        Date.now()
      );
      fail(context, "UNSAFE_RETRY_BLOCKED", userMessageForConnectorCode("UNSAFE_RETRY_BLOCKED"), deps);
    }

    const probeStartedAt = Date.now();
    try {
      const probe = await runMinimalScriptingProbe(tabId, deps);
      context.minimalProbe = probe;
      context.minimalProbeResult = "PROBE_SUCCEEDED";
      recordStage(context, "RUN_MINIMAL_SCRIPTING_PROBE", true, "PROBE_SUCCEEDED", "Minimal scripting probe succeeded.", probeStartedAt);
    } catch (error) {
      const code = probeErrorCode(error);
      context.minimalProbeResult = code;
      context.sanitizedErrorMessage = sanitizeChromeError(error);
      recordStage(context, "RUN_MINIMAL_SCRIPTING_PROBE", false, code, context.sanitizedErrorMessage, probeStartedAt);
      fail(context, code, userMessageForConnectorCode(code), deps);
    }

    const injectionStartedAt = Date.now();
    context.injectionAttempted = true;
    context.retryCount = 1;
    try {
      await deps.executeScript({
        target: { tabId, frameIds: [0] },
        files: [CONTENT_BOOTSTRAP_FILE]
      });
      context.bootstrapInjectionResult = "succeeded";
      context.injectionResult = "succeeded";
      recordStage(context, "INJECT_BOOTSTRAP", true, null, "Bootstrap file injection succeeded.", injectionStartedAt);
    } catch (error) {
      context.bootstrapInjectionResult = "failed";
      context.injectionResult = "failed";
      context.sanitizedErrorMessage = sanitizeChromeError(error);
      recordStage(context, "INJECT_BOOTSTRAP", false, "BOOTSTRAP_INJECTION_FAILED", context.sanitizedErrorMessage, injectionStartedAt);
      fail(context, "BOOTSTRAP_INJECTION_FAILED", userMessageForConnectorCode("BOOTSTRAP_INJECTION_FAILED"), deps);
    }

    const bootstrapPingStartedAt = Date.now();
    const bootstrapPing = await pingOnceAfterStage(tabId, deps, (ping) => ping.listenerRegistered);
    if (!bootstrapPing) {
      context.postInjectionPingResult = "failed";
      recordStage(
        context,
        "PING_BOOTSTRAP",
        false,
        "BOOTSTRAP_PING_FAILED",
        userMessageForConnectorCode("BOOTSTRAP_PING_FAILED"),
        bootstrapPingStartedAt
      );
      fail(context, "BOOTSTRAP_PING_FAILED", userMessageForConnectorCode("BOOTSTRAP_PING_FAILED"), deps);
    }
    context.lastPing = bootstrapPing;
    context.contentScriptBuild = contentBuildFromPing(bootstrapPing);
    validatePingForTab(context, bootstrapPing, options, deps);
    context.postInjectionPingResult = bootstrapPing.ready ? "runtime_ready" : "bootstrap_ready";
    recordStage(context, "PING_BOOTSTRAP", true, null, "Bootstrap ping succeeded.", bootstrapPingStartedAt);
    if (bootstrapPing.ready) {
      return makeReadyResult(context, bootstrapPing, options, deps);
    }
  }

  const runtimeStartedAt = Date.now();
  try {
    await deps.executeScript({
      target: { tabId, frameIds: [0] },
      files: [CONTENT_RUNTIME_FILE]
    });
    const initResponse = await deps.sendMessage<unknown>(
      tabId,
      { type: "SMARTCART_INITIALIZE_RUNTIME" },
      { frameId: 0 }
    );
    if (!isRuntimeInitializationResponse(initResponse)) {
      throw new Error("Runtime initialization did not return ready.");
    }
    context.runtimeInitializationResult = "succeeded";
    recordStage(context, "INITIALIZE_RUNTIME", true, null, "Runtime initialization succeeded.", runtimeStartedAt);
  } catch (error) {
    context.runtimeInitializationResult = "failed";
    context.sanitizedErrorMessage = sanitizeChromeError(error);
    recordStage(context, "INITIALIZE_RUNTIME", false, "RUNTIME_INITIALIZATION_FAILED", context.sanitizedErrorMessage, runtimeStartedAt);
    fail(context, "RUNTIME_INITIALIZATION_FAILED", userMessageForConnectorCode("RUNTIME_INITIALIZATION_FAILED"), deps);
  }

  const readyStartedAt = Date.now();
  const runtimeReadyPing = await pingOnceAfterStage(tabId, deps, (ping) => ping.ready);
  if (!runtimeReadyPing) {
    context.runtimeReadyResult = "failed";
    recordStage(
      context,
      "VERIFY_RUNTIME_READY",
      false,
      "RUNTIME_INITIALIZATION_FAILED",
      userMessageForConnectorCode("RUNTIME_INITIALIZATION_FAILED"),
      readyStartedAt
    );
    fail(context, "RUNTIME_INITIALIZATION_FAILED", userMessageForConnectorCode("RUNTIME_INITIALIZATION_FAILED"), deps);
  }
  context.lastPing = runtimeReadyPing;
  context.contentScriptBuild = contentBuildFromPing(runtimeReadyPing);
  validatePingForTab(context, runtimeReadyPing, options, deps);
  context.runtimeReadyResult = "ready";
  recordStage(context, "VERIFY_RUNTIME_READY", true, null, "Runtime ready ping succeeded.", readyStartedAt);

  return makeReadyResult(context, runtimeReadyPing, options, deps);
}

export async function sendMessageWithWalmartContentScript<TResponse>(
  tabId: number,
  message: unknown,
  options: EnsureWalmartContentScriptOptions,
  deps: WalmartContentScriptConnectionDeps
): Promise<{ response: TResponse; ensureResult: EnsureWalmartContentScriptResult }> {
  const ensureResult = await ensureWalmartContentScript(tabId, options, deps);
  const operationStartedAt = Date.now();
  let response: TResponse;
  try {
    response = await deps.sendMessage<TResponse>(tabId, message, { frameId: 0 });
  } catch (error) {
    const code = isNoReceiverError(error) ? "CONTENT_SCRIPT_MISSING" : "BOOTSTRAP_PING_FAILED";
    ensureResult.diagnostics.sanitizedErrorMessage = sanitizeChromeError(error);
    recordDiagnosticsStage(
      ensureResult.diagnostics,
      "RUN_READ_ONLY_OPERATION",
      false,
      code,
      ensureResult.diagnostics.sanitizedErrorMessage,
      operationStartedAt
    );
    throw makeConnectionError(code, userMessageForConnectorCode(code), ensureResult.diagnostics);
  }
  if (isErrorResponse(response)) {
    const code = typedContentErrorCode(response.code);
    recordDiagnosticsStage(
      ensureResult.diagnostics,
      "RUN_READ_ONLY_OPERATION",
      false,
      code,
      String(response.error),
      operationStartedAt
    );
    throw makeConnectionError(code, userMessageForConnectorCode(code), {
      ...ensureResult.diagnostics,
      code,
      failureCode: code,
      status: "failed",
      finalState: "CONNECTOR_FAILED",
      message: userMessageForConnectorCode(code)
    });
  }
  recordDiagnosticsStage(
    ensureResult.diagnostics,
    "RUN_READ_ONLY_OPERATION",
    true,
    null,
    "Read-only operation completed.",
    operationStartedAt
  );
  return { response, ensureResult };
}

export async function checkRuntimePermissions(
  deps: Pick<WalmartContentScriptConnectionDeps, "containsPermissions" | "getManifest">
): Promise<PermissionPreflight> {
  const manifest = deps.getManifest?.() ?? {};
  const permissions = manifest.permissions ?? [];
  const hostPermissions = manifest.host_permissions ?? [];
  const contentScriptMatches = manifest.content_scripts?.flatMap((script) => script.matches ?? []) ?? [];
  const contains = deps.containsPermissions ?? (async () => true);
  const wwwOrigin = "https://www.walmart.com/*";
  const bareOrigin = "https://walmart.com/*";
  return {
    scriptingPermissionDeclared: permissions.includes("scripting"),
    wwwWalmartHostDeclared: hostPermissions.includes(wwwOrigin) && contentScriptMatches.includes(wwwOrigin),
    bareWalmartHostDeclared: hostPermissions.includes(bareOrigin) && contentScriptMatches.includes(bareOrigin),
    wwwWalmartHostCurrentlyGranted: await contains({ origins: [wwwOrigin] }),
    bareWalmartHostCurrentlyGranted: await contains({ origins: [bareOrigin] })
  };
}

export function walmartConnectorScriptingProbe(): MinimalProbePayload {
  return {
    origin: location.origin,
    pathname: location.pathname,
    readyState: document.readyState
  };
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
    case "HOST_PERMISSION_MISSING":
      return "Chrome has not granted SmartCart access to Walmart. Open the extension details and allow walmart.com.";
    case "PROBE_PERMISSION_DENIED":
      return "Chrome blocked SmartCart from connecting to this Walmart tab.";
    case "BOOTSTRAP_INJECTION_FAILED":
      return "SmartCart's Walmart connector could not start on this page.";
    case "BOOTSTRAP_PING_FAILED":
      return "SmartCart started its connector, but the page did not respond.";
    case "RUNTIME_INITIALIZATION_FAILED":
      return "SmartCart connected to Walmart, but its page reader could not start.";
    case "STALE_DOCUMENT":
      return "Walmart changed pages during the operation. Try again after the page finishes loading.";
    case "NO_ACTIVE_TAB":
      return "Open the Walmart tab before using SmartCart. No cart changes were made.";
    case "TAB_URL_UNAVAILABLE":
      return "Chrome did not expose the current tab URL. No cart changes were made.";
    case "NON_WALMART_TAB":
      return "Open Walmart.com before using SmartCart. No cart changes were made.";
    case "UNSAFE_WALMART_PATH":
    case "CONTENT_SCRIPT_PERMISSION_DENIED":
      return "SmartCart cannot safely connect to this Walmart page. No cart changes were made.";
    case "CONTENT_SCRIPT_BUILD_MISMATCH":
      return "SmartCart build mismatch. Reload the extension and restart the backend.";
    case "UNSAFE_RETRY_BLOCKED":
      return "SmartCart could not safely recover the Walmart connector after a possible cart change. No further cart changes were made.";
    case "CONTENT_SCRIPT_READY":
      return "Walmart connector ready.";
    case "PROBE_UNSUPPORTED_URL":
    case "PROBE_EXECUTION_FAILED":
    case "SCRIPTING_PERMISSION_MISSING":
    case "CONTENT_SCRIPT_MISSING":
    case "PROBE_SUCCEEDED":
      return "SmartCart could not connect to this Walmart page. No cart changes were made.";
  }
}

function makeRunContext(tabId: number): ConnectorRunContext {
  return {
    tabId,
    tabUrl: null,
    records: [],
    permissionPreflight: null,
    initialPingTarget: null,
    initialPingResult: "not_attempted",
    minimalProbeResult: "not_attempted",
    minimalProbe: null,
    bootstrapInjectionResult: "not_attempted",
    postInjectionPingResult: "not_attempted",
    runtimeInitializationResult: "not_attempted",
    runtimeReadyResult: "not_attempted",
    lastPing: null,
    contentScriptBuild: null,
    injectionAttempted: false,
    injectionResult: "not-needed",
    retryCount: 0,
    sanitizedErrorMessage: null
  };
}

async function runMinimalScriptingProbe(
  tabId: number,
  deps: WalmartContentScriptConnectionDeps
): Promise<MinimalProbePayload> {
  const result = await deps.executeScript({
    target: { tabId, frameIds: [0] },
    func: walmartConnectorScriptingProbe
  });
  const probe = Array.isArray(result)
    ? (result[0] as { result?: unknown } | undefined)?.result
    : null;
  if (!isMinimalProbePayload(probe)) {
    throw new Error("Minimal probe did not return a valid result.");
  }
  return {
    origin: sanitizeProbeOrigin(probe.origin),
    pathname: sanitizeProbePathname(probe.pathname),
    readyState: probe.readyState
  };
}

async function pingWalmartContentScript(
  tabId: number,
  deps: WalmartContentScriptConnectionDeps
): Promise<
  | { status: "ready"; ping: ContentScriptPingResponse }
  | { status: "failed"; noReceiver: boolean }
> {
  try {
    const response = await deps.sendMessage<unknown>(tabId, { type: "SMARTCART_PING" }, { frameId: 0 });
    if (isContentScriptPingResponse(response)) {
      return { status: "ready", ping: response };
    }
    return { status: "failed", noReceiver: false };
  } catch (error) {
    return { status: "failed", noReceiver: isNoReceiverError(error) };
  }
}

async function pingOnceAfterStage(
  tabId: number,
  deps: WalmartContentScriptConnectionDeps,
  accept: (ping: ContentScriptPingResponse) => boolean
): Promise<ContentScriptPingResponse | null> {
  const wait = deps.delay ?? defaultDelay;
  await wait(75);
  const ping = await pingWalmartContentScript(tabId, deps);
  if (ping.status === "ready" && accept(ping.ping)) {
    return ping.ping;
  }
  if (ping.status === "ready" && (ping.ping.bootstrapStatus === "failed" || ping.ping.runtimeStatus === "failed")) {
    return ping.ping;
  }
  return null;
}

function makeReadyResult(
  context: ConnectorRunContext,
  ping: ContentScriptPingResponse,
  options: EnsureWalmartContentScriptOptions,
  deps: WalmartContentScriptConnectionDeps
): EnsureWalmartContentScriptResult {
  const normalizedTabUrl = normalizeWalmartUrlForConnector(context.tabUrl);
  const normalizedPingUrl = normalizeWalmartUrlForConnector(ping.currentUrl);
  const contentBuild = contentBuildFromPing(ping);
  options.readinessCache?.set(context.tabId, {
    tabId: context.tabId,
    documentId: ping.documentId,
    currentUrl: normalizedPingUrl ?? normalizedTabUrl,
    pageType: ping.pageType,
    contentBuildIdentity: contentBuild,
    checkedAt: (options.now?.() ?? new Date()).toISOString()
  });
  const diagnostics = makeDiagnostics(context, deps, "ready", "CONTENT_SCRIPT_READY", "Walmart connector ready.", ping);
  return {
    ready: true,
    ping,
    diagnostics,
    injectionAttempted: context.injectionAttempted,
    retryCount: context.retryCount
  };
}

function validatePingForTab(
  context: ConnectorRunContext,
  ping: ContentScriptPingResponse,
  options: EnsureWalmartContentScriptOptions,
  deps: WalmartContentScriptConnectionDeps
): void {
  const contentBuild = contentBuildFromPing(ping);
  context.contentScriptBuild = contentBuild;
  if (!contentBuildMatchesExtension(contentBuild, deps.buildIdentity)) {
    fail(context, "CONTENT_SCRIPT_BUILD_MISMATCH", userMessageForConnectorCode("CONTENT_SCRIPT_BUILD_MISMATCH"), deps, ping);
  }
  for (const contextBuild of [ping.bootstrapBuildIdentity, ping.runtimeBuildIdentity]) {
    if (contextBuild && !contentBuildMatchesExtension(contextBuild, deps.buildIdentity)) {
      fail(context, "CONTENT_SCRIPT_BUILD_MISMATCH", userMessageForConnectorCode("CONTENT_SCRIPT_BUILD_MISMATCH"), deps, ping);
    }
  }
  if (!ping.listenerRegistered || ping.bootstrapStatus === "failed") {
    fail(context, "BOOTSTRAP_PING_FAILED", userMessageForConnectorCode("BOOTSTRAP_PING_FAILED"), deps, ping);
  }
  if (ping.runtimeStatus === "failed") {
    fail(context, "RUNTIME_INITIALIZATION_FAILED", userMessageForConnectorCode("RUNTIME_INITIALIZATION_FAILED"), deps, ping);
  }
  if (options.expectedDocumentId && ping.documentId !== options.expectedDocumentId) {
    fail(context, "STALE_DOCUMENT", userMessageForConnectorCode("STALE_DOCUMENT"), deps, ping);
  }
  const normalizedTabUrl = normalizeWalmartUrlForConnector(context.tabUrl);
  const normalizedPingUrl = normalizeWalmartUrlForConnector(ping.currentUrl);
  if (normalizedTabUrl && normalizedPingUrl && new URL(normalizedTabUrl).pathname !== new URL(normalizedPingUrl).pathname) {
    fail(context, "STALE_DOCUMENT", userMessageForConnectorCode("STALE_DOCUMENT"), deps, ping);
  }
  if ((ping.pageType === "login" || ping.pageType === "challenge") && options.operation !== "status") {
    fail(context, "CONTENT_SCRIPT_PERMISSION_DENIED", userMessageForConnectorCode("CONTENT_SCRIPT_PERMISSION_DENIED"), deps, ping);
  }
}

function fail(
  context: ConnectorRunContext,
  code: ContentScriptErrorCode,
  message: string,
  deps: Pick<WalmartContentScriptConnectionDeps, "buildIdentity">,
  ping: ContentScriptPingResponse | null = context.lastPing
): never {
  throw makeConnectionError(code, message, makeDiagnostics(context, deps, statusForCode(code), code, message, ping));
}

function makeDiagnostics(
  context: ConnectorRunContext,
  deps: Pick<WalmartContentScriptConnectionDeps, "buildIdentity">,
  status: WalmartConnectorStatus,
  code: ContentScriptErrorCode | null,
  message: string,
  ping: ContentScriptPingResponse | null = context.lastPing
): ConnectorDiagnostics {
  return {
    status,
    finalState: status === "ready" ? "CONNECTOR_READY" : "CONNECTOR_FAILED",
    code,
    failureCode: status === "ready" ? null : code,
    tabIdSuffix: suffixId(context.tabId),
    documentIdSuffix: suffixId(ping?.documentId ?? context.lastPing?.documentId ?? null),
    pageType: ping?.pageType ?? context.lastPing?.pageType ?? "unknown",
    validatedUrlPath: sanitizeWalmartUrlPath(context.tabUrl),
    extensionBuild: sanitizeBuildIdentity(deps.buildIdentity),
    contentScriptBuild: context.contentScriptBuild ? sanitizeBuildIdentity(context.contentScriptBuild) : null,
    bootstrapBuild: ping?.bootstrapBuildIdentity ? sanitizeBuildIdentity(ping.bootstrapBuildIdentity) : null,
    runtimeBuild: ping?.runtimeBuildIdentity ? sanitizeBuildIdentity(ping.runtimeBuildIdentity) : null,
    permissionPreflight: context.permissionPreflight,
    stateMachine: [...context.records],
    initialPingTarget: context.initialPingTarget,
    initialPingResult: context.initialPingResult,
    minimalProbeResult: context.minimalProbeResult,
    minimalProbe: context.minimalProbe,
    bootstrapFilePath: CONTENT_BOOTSTRAP_FILE,
    runtimeFilePath: CONTENT_RUNTIME_FILE,
    bootstrapInjectionResult: context.bootstrapInjectionResult,
    postInjectionPingResult: context.postInjectionPingResult,
    runtimeInitializationResult: context.runtimeInitializationResult,
    runtimeReadyResult: context.runtimeReadyResult,
    pingReady: Boolean(ping?.ready ?? context.lastPing?.ready),
    pingBootstrapStatus: ping?.bootstrapStatus ?? context.lastPing?.bootstrapStatus ?? null,
    pingRuntimeStatus: ping?.runtimeStatus ?? context.lastPing?.runtimeStatus ?? null,
    pingResult: pingResultForDiagnostics(status, code, ping ?? context.lastPing),
    injectionAttempted: context.injectionAttempted,
    injectionResult: context.injectionResult,
    retryCount: context.retryCount,
    sanitizedErrorMessage: context.sanitizedErrorMessage,
    message
  };
}

function recordStage(
  context: ConnectorRunContext,
  stage: ConnectorStage,
  ok: boolean,
  code: ContentScriptErrorCode | null,
  message: string,
  startedAt: number
): void {
  context.records.push({
    stage,
    ok,
    code,
    message: sanitizeDiagnosticMessage(message),
    elapsedMs: Math.max(0, Date.now() - startedAt)
  });
}

function recordDiagnosticsStage(
  diagnostics: ConnectorDiagnostics,
  stage: ConnectorStage,
  ok: boolean,
  code: ContentScriptErrorCode | null,
  message: string,
  startedAt: number
): void {
  diagnostics.stateMachine.push({
    stage,
    ok,
    code,
    message: sanitizeDiagnosticMessage(message),
    elapsedMs: Math.max(0, Date.now() - startedAt)
  });
}

function validateWalmartContentUrl(
  rawUrl: string | null | undefined
): { allowed: true } | { allowed: false; code: "TAB_URL_UNAVAILABLE" | "NON_WALMART_TAB" | "UNSAFE_WALMART_PATH" } {
  if (!rawUrl) {
    return { allowed: false, code: "TAB_URL_UNAVAILABLE" };
  }
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || (url.hostname !== "www.walmart.com" && url.hostname !== "walmart.com")) {
      return { allowed: false, code: "NON_WALMART_TAB" };
    }
    if (isUnsafeCheckoutUrl(url)) {
      return { allowed: false, code: "UNSAFE_WALMART_PATH" };
    }
    return { allowed: true };
  } catch {
    return { allowed: false, code: "TAB_URL_UNAVAILABLE" };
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
    typeof response.bootstrapStatus === "string" &&
    typeof response.listenerRegistered === "boolean"
  );
}

function isRuntimeInitializationResponse(value: unknown): value is { ok: true; runtimeStatus: "ready" } {
  const response = value as { ok?: unknown; runtimeStatus?: unknown } | null;
  return Boolean(response && response.ok === true && response.runtimeStatus === "ready");
}

function isMinimalProbePayload(value: unknown): value is MinimalProbePayload {
  const probe = value as Partial<MinimalProbePayload> | null;
  return (
    Boolean(probe) &&
    typeof probe?.origin === "string" &&
    typeof probe.pathname === "string" &&
    (probe.readyState === "loading" || probe.readyState === "interactive" || probe.readyState === "complete")
  );
}

function probeErrorCode(error: unknown): Extract<
  ContentScriptErrorCode,
  "PROBE_PERMISSION_DENIED" | "PROBE_UNSUPPORTED_URL" | "PROBE_EXECUTION_FAILED"
> {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/cannot access|permission|not allowed|host permission|access to the page/i.test(message)) {
    return "PROBE_PERMISSION_DENIED";
  }
  if (/unsupported|chrome:\/\/|chrome-extension:\/\/|cannot be scripted/i.test(message)) {
    return "PROBE_UNSUPPORTED_URL";
  }
  return "PROBE_EXECUTION_FAILED";
}

function contentBuildFromPing(ping: ContentScriptPingResponse): SmartCartBuildIdentity {
  return ping.buildIdentity ?? {
    commit: ping.extensionCommit,
    buildTime: "unknown",
    extensionVersion: ping.extensionVersion,
    buildMode: "unknown"
  };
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

function statusForCode(code: ContentScriptErrorCode): WalmartConnectorStatus {
  if (code === "CONTENT_SCRIPT_BUILD_MISMATCH") {
    return "build_mismatch";
  }
  if (code === "CONTENT_SCRIPT_MISSING" || code === "HOST_PERMISSION_MISSING" || code === "NON_WALMART_TAB") {
    return "missing";
  }
  return "failed";
}

function pingResultForDiagnostics(
  status: WalmartConnectorStatus,
  code: ContentScriptErrorCode | null,
  ping: ContentScriptPingResponse | null
): ConnectorDiagnostics["pingResult"] {
  if (status === "ready") {
    return "ready";
  }
  if (code === "CONTENT_SCRIPT_BUILD_MISMATCH") {
    return "build_mismatch";
  }
  if (code === "STALE_DOCUMENT") {
    return "stale_document";
  }
  if (code === "HOST_PERMISSION_MISSING" || code === "UNSAFE_RETRY_BLOCKED" || code === "CONTENT_SCRIPT_PERMISSION_DENIED") {
    return "blocked";
  }
  if (code === "RUNTIME_INITIALIZATION_FAILED" || ping?.runtimeStatus === "failed") {
    return "runtime_failed";
  }
  if (code === "BOOTSTRAP_PING_FAILED" || code === "BOOTSTRAP_INJECTION_FAILED" || ping?.bootstrapStatus === "failed") {
    return "bootstrap_failed";
  }
  return "missing";
}

function typedContentErrorCode(value: unknown): ContentScriptErrorCode {
  if (value === "RUNTIME_INITIALIZATION_FAILED") {
    return "RUNTIME_INITIALIZATION_FAILED";
  }
  if (value === "CONTENT_SCRIPT_RUNTIME_ERROR") {
    return "RUNTIME_INITIALIZATION_FAILED";
  }
  if (value === "STALE_DOCUMENT") {
    return "STALE_DOCUMENT";
  }
  return "RUNTIME_INITIALIZATION_FAILED";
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

function sanitizeDiagnosticMessage(value: unknown): string {
  if (typeof value !== "string") {
    return "unknown";
  }
  return value.replace(/[\r\n\t]/g, " ").replace(/\s+/g, " ").slice(0, 240) || "unknown";
}

function sanitizeChromeError(error: unknown): string {
  return error instanceof Error ? sanitizeDiagnosticMessage(error.message) : sanitizeDiagnosticMessage(String(error ?? ""));
}

function sanitizeProbeOrigin(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "www.walmart.com" || url.hostname === "walmart.com")
      ? url.origin
      : "unknown";
  } catch {
    return "unknown";
  }
}

function sanitizeProbePathname(value: string): string {
  return value.startsWith("/") ? value.slice(0, 160) : "unknown";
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
