import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";
import {
  CONTENT_BOOTSTRAP_FILE,
  CONTENT_RUNTIME_FILE,
  CONTENT_SCRIPT_BUNDLE_FILE,
  ContentScriptConnectionError,
  checkRuntimePermissions,
  ensureWalmartContentScript,
  invalidateWalmartContentReadiness,
  sendMessageWithWalmartContentScript,
  type BrowserTabLike,
  type ContentScriptPingResponse,
  type PermissionRequestLike,
  type ScriptInjectionDetails,
  type WalmartContentScriptConnectionDeps
} from "../apps/extension/src/background/walmartContentScriptConnection.js";
import { loadConfig } from "../apps/server/src/config.js";

const extensionBuild = buildIdentity("f5b21ae", "2026-07-31T18:27:51.130Z");
const bootstrapSourcePath = resolve("apps/extension/src/content/bootstrapClassic.js");

describe("Walmart connector runtime permission preflight", () => {
  it("reports Walmart host permission currently granted", async () => {
    const preflight = await checkRuntimePermissions({
      getManifest: () => defaultManifest(),
      containsPermissions: async () => true
    });

    expect(preflight).toEqual({
      scriptingPermissionDeclared: true,
      wwwWalmartHostDeclared: true,
      bareWalmartHostDeclared: true,
      wwwWalmartHostCurrentlyGranted: true,
      bareWalmartHostCurrentlyGranted: true
    });
  });

  it("stops recovery when Walmart host permission is denied", async () => {
    const deps = makeConnectionDeps({
      containsPermissions: async () => false,
      pingResponses: [noReceiver()]
    });

    await expect(ensureWalmartContentScript(101, { operation: "analyze_cart" }, deps)).rejects.toMatchObject({
      code: "HOST_PERMISSION_MISSING",
      diagnostics: {
        failureCode: "HOST_PERMISSION_MISSING",
        bootstrapInjectionResult: "not_attempted",
        minimalProbeResult: "not_attempted"
      }
    });
    expect(deps.injections).toHaveLength(0);
  });
});

describe("Walmart content-script connection state machine", () => {
  it("uses an initial main-frame ping without injection when the runtime is ready", async () => {
    const cache = new Map();
    const deps = makeConnectionDeps({
      pingResponses: [readyPing()]
    });

    const result = await ensureWalmartContentScript(
      202,
      { operation: "analyze_cart", readinessCache: cache },
      deps
    );

    expect(result.injectionAttempted).toBe(false);
    expect(deps.injections).toHaveLength(0);
    expect(deps.sentMessages[0]).toMatchObject({
      message: { type: "SMARTCART_PING" },
      options: { frameId: 0 }
    });
    expect(JSON.stringify(deps.sentMessages[0]?.message)).not.toContain("documentId");
    expect(cache.get(202)?.documentId).toBe("cart-doc-1");
    expect(result.diagnostics).toMatchObject({
      status: "ready",
      finalState: "CONNECTOR_READY",
      code: "CONTENT_SCRIPT_READY",
      validatedUrlPath: "/cart",
      initialPingTarget: {
        tabIdSuffix: "202",
        frameId: 0,
        cachedDocumentIdUsed: false
      },
      initialPingResult: "runtime_ready",
      pingReady: true,
      injectionAttempted: false
    });
  });

  it("does not use a stale cached documentId for the discovery ping", async () => {
    const cache = new Map([
      [
        303,
        {
          tabId: 303,
          documentId: "old-doc",
          currentUrl: "https://www.walmart.com/cart",
          pageType: "cart" as const,
          contentBuildIdentity: extensionBuild,
          checkedAt: "2026-07-31T18:00:00.000Z"
        }
      ]
    ]);
    const deps = makeConnectionDeps({
      pingResponses: [readyPing({ documentId: "fresh-doc" })]
    });

    const result = await ensureWalmartContentScript(
      303,
      { operation: "analyze_cart", readinessCache: cache },
      deps
    );

    expect(result.diagnostics.initialPingTarget?.cachedDocumentIdUsed).toBe(false);
    expect(JSON.stringify(deps.sentMessages[0]?.message)).not.toContain("old-doc");
    expect(cache.get(303)?.documentId).toBe("fresh-doc");
  });

  it("clears stale document readiness after navigation", () => {
    const cache = new Map([
      [
        404,
        {
          tabId: 404,
          documentId: "old-doc",
          currentUrl: "https://www.walmart.com/",
          pageType: "home" as const,
          contentBuildIdentity: extensionBuild,
          checkedAt: "2026-07-31T18:00:00.000Z"
        }
      ]
    ]);

    invalidateWalmartContentReadiness(cache, 404);

    expect(cache.has(404)).toBe(false);
  });

  it("runs a harmless minimal function probe before file injection", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), bootstrapPing(), readyPing()]
    });

    const result = await ensureWalmartContentScript(505, { operation: "analyze_cart" }, deps);

    expect(result.diagnostics.minimalProbeResult).toBe("PROBE_SUCCEEDED");
    expect(result.diagnostics.minimalProbe).toEqual({
      origin: "https://www.walmart.com",
      pathname: "/cart",
      readyState: "complete"
    });
    expect(deps.injections[0]).toMatchObject({
      target: { tabId: 505, frameIds: [0] }
    });
    expect(typeof deps.injections[0]?.func).toBe("function");
  });

  it("stops recovery when the minimal function probe is permission denied", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver()],
      failProbe: new Error("Cannot access contents of the page. Extension manifest must request permission.")
    });

    await expect(ensureWalmartContentScript(606, { operation: "analyze_cart" }, deps)).rejects.toMatchObject({
      code: "PROBE_PERMISSION_DENIED",
      diagnostics: {
        minimalProbeResult: "PROBE_PERMISSION_DENIED",
        bootstrapInjectionResult: "not_attempted"
      }
    });
    expect(deps.injections.filter((details) => details.files?.length)).toHaveLength(0);
  });

  it("injects fixed bootstrap and runtime files into the main frame only", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), bootstrapPing(), readyPing()]
    });

    const result = await ensureWalmartContentScript(707, { operation: "analyze_cart" }, deps);

    expect(result.diagnostics.bootstrapInjectionResult).toBe("succeeded");
    expect(result.diagnostics.runtimeInitializationResult).toBe("succeeded");
    expect(result.diagnostics.runtimeReadyResult).toBe("ready");
    expect(deps.injections.map((details) => details.files).filter(Boolean)).toEqual([
      [CONTENT_BOOTSTRAP_FILE],
      [CONTENT_RUNTIME_FILE]
    ]);
    for (const details of deps.injections) {
      expect(details.target).toMatchObject({ tabId: 707, frameIds: [0] });
      expect("allFrames" in details.target).toBe(false);
    }
  });

  it("surfaces bootstrap ping success after bootstrap injection", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), bootstrapPing(), readyPing()]
    });

    const result = await ensureWalmartContentScript(808, { operation: "status" }, deps);

    expect(result.diagnostics.postInjectionPingResult).toBe("bootstrap_ready");
    expect(result.diagnostics.pingBootstrapStatus).toBe("ready");
    expect(result.diagnostics.stateMachine.map((stage) => stage.stage)).toContain("PING_BOOTSTRAP");
  });

  it("keeps bootstrap pingable when runtime initialization fails", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), bootstrapPing()],
      failRuntimeInitialization: new Error("runtime crashed before ready")
    });

    await expect(ensureWalmartContentScript(909, { operation: "status" }, deps)).rejects.toMatchObject({
      code: "RUNTIME_INITIALIZATION_FAILED",
      diagnostics: {
        postInjectionPingResult: "bootstrap_ready",
        runtimeInitializationResult: "failed",
        pingBootstrapStatus: "ready",
        pingRuntimeStatus: "not_loaded"
      }
    });
  });

  it("never injects into non-Walmart or unsafe Walmart pages", async () => {
    const blockedTabs: BrowserTabLike[] = [
      { id: 1, url: "https://example.com/cart" },
      { id: 2, url: "chrome://extensions" },
      { id: 3, url: "chrome-extension://abc/sidepanel/index.html" },
      { id: 4, url: "https://www.walmart.com/checkout" },
      { id: 5, url: "https://walmart.com/payment" }
    ];

    for (const tab of blockedTabs) {
      const deps = makeConnectionDeps({
        tab,
        pingResponses: [noReceiver()]
      });
      await expect(ensureWalmartContentScript(tab.id!, { operation: "analyze_cart" }, deps)).rejects.toBeInstanceOf(
        ContentScriptConnectionError
      );
      expect(deps.injections).toHaveLength(0);
      expect(deps.sentMessages).toHaveLength(0);
    }
  });

  it("surfaces the exact failing stage in diagnostics", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver()],
      failBootstrapInjection: new Error("Could not load file: content/bootstrap.js")
    });

    let error: unknown;
    try {
      await ensureWalmartContentScript(1001, { operation: "analyze_cart" }, deps);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({
      code: "BOOTSTRAP_INJECTION_FAILED",
      diagnostics: {
        failureCode: "BOOTSTRAP_INJECTION_FAILED",
        bootstrapInjectionResult: "failed"
      }
    });
    const failure = error instanceof ContentScriptConnectionError ? error.diagnostics.stateMachine.at(-1) : null;
    expect(failure).toMatchObject({
      stage: "INJECT_BOOTSTRAP",
      ok: false,
      code: "BOOTSTRAP_INJECTION_FAILED"
    });
  });

  it("rejects content-script build mismatches without stacking another injection", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [readyPing({ buildIdentity: buildIdentity("old1234", extensionBuild.buildTime) })]
    });

    await expect(ensureWalmartContentScript(1102, { operation: "status" }, deps)).rejects.toMatchObject({
      code: "CONTENT_SCRIPT_BUILD_MISMATCH",
      diagnostics: {
        status: "build_mismatch",
        injectionAttempted: false
      }
    });
    expect(deps.injections).toHaveLength(0);
  });

  it("rejects runtime build mismatches before reporting connector ready", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [
        readyPing({
          runtimeBuildIdentity: buildIdentity("old9999", extensionBuild.buildTime)
        })
      ]
    });

    await expect(ensureWalmartContentScript(1103, { operation: "analyze_cart" }, deps)).rejects.toMatchObject({
      code: "CONTENT_SCRIPT_BUILD_MISMATCH",
      diagnostics: {
        status: "build_mismatch",
        finalState: "CONNECTOR_FAILED"
      }
    });
    expect(deps.sentMessages.map((entry) => (entry.message as { type?: string }).type)).toEqual([
      "SMARTCART_PING"
    ]);
  });

  it("rejects stale document replies after runtime readiness", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [readyPing({ documentId: "old-doc" })]
    });

    await expect(
      ensureWalmartContentScript(1203, { operation: "analyze_search", expectedDocumentId: "new-doc" }, deps)
    ).rejects.toMatchObject({
      code: "STALE_DOCUMENT"
    });
  });

  it("blocks unsafe automatic recovery after a possible write", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver()]
    });

    await expect(
      ensureWalmartContentScript(1304, { operation: "post_write_verification" }, deps)
    ).rejects.toMatchObject({
      code: "UNSAFE_RETRY_BLOCKED"
    });
    expect(deps.injections).toHaveLength(0);
  });

  it("connector self-test handshake sends no cart read or write messages", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), bootstrapPing(), readyPing()]
    });

    const result = await ensureWalmartContentScript(1405, { operation: "status" }, deps);

    expect(result.diagnostics.finalState).toBe("CONNECTOR_READY");
    expect(deps.sentMessages.map((entry) => (entry.message as { type?: string }).type)).toEqual([
      "SMARTCART_PING",
      "SMARTCART_PING",
      "SMARTCART_INITIALIZE_RUNTIME",
      "SMARTCART_PING"
    ]);
    expect(JSON.stringify(deps.sentMessages)).not.toMatch(
      /SMARTCART_ANALYZE_CART_PAGE|SMARTCART_CART_SNAPSHOT|SMARTCART_ADD_APPROVED_ITEM|SMARTCART_RECONCILE_CART|checkout/i
    );
  });

  it("continues Analyze Current Walmart Cart once runtime is ready, with zero writes", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [readyPing()],
      messageResponse: {
        pageType: "cart",
        cart: { itemCount: 1, subtotal: 2.12, challengeDetected: false },
        diagnostics: { zeroWriteActions: true, checkoutInvoked: false }
      }
    });

    const { response, ensureResult } = await sendMessageWithWalmartContentScript<{
      pageType: string;
      diagnostics: { zeroWriteActions: boolean; checkoutInvoked: boolean };
    }>(
      1506,
      { type: "SMARTCART_ANALYZE_CART_PAGE" },
      { operation: "analyze_cart" },
      deps
    );

    expect(ensureResult.diagnostics.finalState).toBe("CONNECTOR_READY");
    expect(response.pageType).toBe("cart");
    expect(response.diagnostics.zeroWriteActions).toBe(true);
    expect(response.diagnostics.checkoutInvoked).toBe(false);
    expect(JSON.stringify(deps.sentMessages)).not.toMatch(/SMARTCART_ADD_APPROVED_ITEM|SMARTCART_RECONCILE_CART|checkout/i);
  });
});

describe("classic content-script bootstrap source and build output", () => {
  it("registers the bootstrap listener synchronously before runtime initialization", async () => {
    const harness = runBootstrapHarness();

    expect(harness.listeners).toHaveLength(1);
    const ping = (await invokeBootstrapListener(harness.listeners[0]!, {
      type: "SMARTCART_PING"
    })) as ContentScriptPingResponse;

    expect(ping.listenerRegistered).toBe(true);
    expect(ping.ready).toBe(false);
    expect(ping.bootstrapStatus).toBe("ready");
    expect(ping.runtimeStatus).toBe("not_loaded");
    expect(ping.documentId).toBe("bootstrap-doc");
  });

  it("prevents duplicate listener registration on duplicate bootstrap injection", () => {
    const harness = runBootstrapHarness();

    harness.runAgain();

    expect(harness.listeners).toHaveLength(1);
  });

  it("refreshes stale bootstrap state with the current generated identity on duplicate injection", async () => {
    const harness = runBootstrapHarness();
    const currentBuild = buildIdentity("new4567", "2026-07-31T19:00:00.000Z");

    harness.runAgain(currentBuild);
    const ping = (await invokeBootstrapListener(harness.listeners[0]!, {
      type: "SMARTCART_PING"
    })) as ContentScriptPingResponse;

    expect(harness.listeners).toHaveLength(1);
    expect(ping.buildIdentity).toEqual(currentBuild);
    expect(ping.extensionCommit).toBe("new4567");
  });

  it("keeps ping available after a runtime initialization failure", async () => {
    const harness = runBootstrapHarness();

    const init = await invokeBootstrapListener(harness.listeners[0]!, {
      type: "SMARTCART_INITIALIZE_RUNTIME"
    });
    const ping = (await invokeBootstrapListener(harness.listeners[0]!, {
      type: "SMARTCART_PING"
    })) as ContentScriptPingResponse;

    expect(init).toMatchObject({
      code: "RUNTIME_INITIALIZATION_FAILED",
      runtimeStatus: "failed"
    });
    expect(ping.listenerRegistered).toBe(true);
    expect(ping.bootstrapStatus).toBe("ready");
    expect(ping.runtimeStatus).toBe("failed");
  });

  it("keeps the manifest, recovery path, and bootstrap output aligned", () => {
    const manifest = JSON.parse(readFileSync(resolve("apps/extension/manifest.json"), "utf8")) as {
      permissions: string[];
      host_permissions: string[];
      content_scripts: Array<{ matches: string[]; js: string[] }>;
    };

    expect(manifest.permissions).toEqual(expect.arrayContaining(["tabs", "scripting", "webNavigation"]));
    expect(manifest.host_permissions).toEqual(
      expect.arrayContaining([
        "https://www.walmart.com/*",
        "https://walmart.com/*",
        "http://localhost:4317/*",
        "http://127.0.0.1:4317/*"
      ])
    );
    expect(manifest.content_scripts[0]?.matches).toEqual(
      expect.arrayContaining(["https://www.walmart.com/*", "https://walmart.com/*"])
    );
    expect(manifest.content_scripts[0]?.js).toEqual([CONTENT_BOOTSTRAP_FILE]);
    expect(CONTENT_SCRIPT_BUNDLE_FILE).toBe(CONTENT_BOOTSTRAP_FILE);
    expect(existsSync(bootstrapSourcePath)).toBe(true);
    expect(existsSync(resolve("apps/extension/src/content/runtimeClassic.ts"))).toBe(true);
  });

  it("keeps the bootstrap source free of imports, exports, and dynamic import", () => {
    assertClassicScript(readFileSync(bootstrapSourcePath, "utf8"));
  });

  it("audits built fixed content-script files when dist is present", () => {
    const distManifestPath = resolve("apps/extension/dist/manifest.json");
    if (!existsSync(distManifestPath)) {
      expect(existsSync(bootstrapSourcePath)).toBe(true);
      return;
    }
    const distManifest = JSON.parse(readFileSync(distManifestPath, "utf8")) as {
      content_scripts: Array<{ js: string[] }>;
    };
    const distBootstrapPath = resolve("apps/extension/dist", CONTENT_BOOTSTRAP_FILE);
    const distRuntimePath = resolve("apps/extension/dist", CONTENT_RUNTIME_FILE);

    expect(distManifest.content_scripts[0]?.js).toEqual([CONTENT_BOOTSTRAP_FILE]);
    expect(existsSync(distBootstrapPath)).toBe(true);
    expect(existsSync(distRuntimePath)).toBe(true);
    for (const filePath of distManifest.content_scripts.flatMap((script) => script.js)) {
      expect(existsSync(resolve("apps/extension/dist", filePath))).toBe(true);
    }
    const builtBootstrap = readFileSync(distBootstrapPath, "utf8");
    assertClassicScript(builtBootstrap);
    expect(builtBootstrap).not.toContain("assets/");
  });

  it("audits production dist build identity across background, bootstrap, runtime, and side panel chunks", () => {
    const metadataPath = resolve(".smartcart-build-metadata.json");
    const distManifestPath = resolve("apps/extension/dist/manifest.json");
    if (!existsSync(metadataPath) || !existsSync(distManifestPath)) {
      expect(existsSync(bootstrapSourcePath)).toBe(true);
      return;
    }
    const metadata = JSON.parse(readFileSync(metadataPath, "utf8")) as SmartCartBuildIdentity;
    const requiredFiles = [
      resolve("apps/extension/dist/content/bootstrap.js"),
      resolve("apps/extension/dist/content/runtime.js")
    ];
    const allDistJs = listDistJavaScriptFiles(resolve("apps/extension/dist"));
    const allSource = allDistJs.map((filePath) => readFileSync(filePath, "utf8")).join("\n");

    for (const filePath of requiredFiles) {
      const source = readFileSync(filePath, "utf8");
      expect(source).toContain(metadata.commit);
      expect(source).toContain(metadata.buildTime);
      expect(source).toContain(metadata.extensionVersion);
      expect(source).toContain(metadata.buildMode);
    }
    expect(allSource).toContain(metadata.commit);
    const commitValues = new Set(
      Array.from(allSource.matchAll(/commit["']?\s*:\s*["']([0-9a-f]{7,40})["']/gi)).map((match) => match[1])
    );
    expect(commitValues).toEqual(new Set([metadata.commit]));
  });
});

describe("live-write safety configuration", () => {
  it("keeps SMARTCART_LIVE_WRITES_ENABLED=false disabled in config parsing", () => {
    const config = loadConfig({
      SMARTCART_SERVER_PORT: "4317",
      SMARTCART_ALLOWED_ORIGIN: "chrome-extension://local-smartcart",
      SMARTCART_APPROVAL_SECRET: "local-smartcart-approval-secret-for-tests",
      SMARTCART_LIVE_WRITES_ENABLED: "false"
    } as NodeJS.ProcessEnv);

    expect(config.liveWritesEnabled).toBe(false);
  });
});

interface FakeConnectionDeps extends WalmartContentScriptConnectionDeps {
  injections: ScriptInjectionDetails[];
  sentMessages: Array<{ tabId: number; message: unknown; options: unknown }>;
  permissionRequests: PermissionRequestLike[];
  lastDiagnostics: ContentScriptConnectionError["diagnostics"] | null;
}

function makeConnectionDeps(options: {
  tab?: BrowserTabLike;
  pingResponses?: Array<ContentScriptPingResponse | Error>;
  messageResponse?: unknown;
  initResponse?: unknown;
  failProbe?: Error;
  failBootstrapInjection?: Error;
  failRuntimeInjection?: Error;
  failRuntimeInitialization?: Error;
  containsPermissions?: (permissions: PermissionRequestLike) => Promise<boolean>;
  probeResult?: unknown;
} = {}): FakeConnectionDeps {
  const injections: ScriptInjectionDetails[] = [];
  const sentMessages: Array<{ tabId: number; message: unknown; options: unknown }> = [];
  const permissionRequests: PermissionRequestLike[] = [];
  const pingResponses = [...(options.pingResponses ?? [])];
  const deps: FakeConnectionDeps = {
    buildIdentity: extensionBuild,
    injections,
    sentMessages,
    permissionRequests,
    lastDiagnostics: null,
    getTab: async (tabId) => options.tab ?? { id: tabId, url: "https://www.walmart.com/cart", status: "complete" },
    sendMessage: async <TResponse>(tabId: number, message: unknown, messageOptions?: unknown) => {
      sentMessages.push({ tabId, message, options: messageOptions });
      if (message && typeof message === "object" && (message as { type?: unknown }).type === "SMARTCART_PING") {
        const response = pingResponses.shift();
        if (response instanceof Error) {
          throw response;
        }
        if (!response) {
          throw noReceiver();
        }
        return response as TResponse;
      }
      if (
        message &&
        typeof message === "object" &&
        (message as { type?: unknown }).type === "SMARTCART_INITIALIZE_RUNTIME"
      ) {
        if (options.failRuntimeInitialization) {
          throw options.failRuntimeInitialization;
        }
        return (options.initResponse ?? { ok: true, runtimeStatus: "ready" }) as TResponse;
      }
      return (options.messageResponse ?? { ok: true }) as TResponse;
    },
    executeScript: async (details) => {
      injections.push(details);
      if (details.func) {
        if (options.failProbe) {
          throw options.failProbe;
        }
        return [
          {
            frameId: 0,
            result:
              options.probeResult ?? {
                origin: "https://www.walmart.com",
                pathname: "/cart",
                readyState: "complete"
              }
          }
        ];
      }
      if (details.files?.includes(CONTENT_BOOTSTRAP_FILE) && options.failBootstrapInjection) {
        throw options.failBootstrapInjection;
      }
      if (details.files?.includes(CONTENT_RUNTIME_FILE) && options.failRuntimeInjection) {
        throw options.failRuntimeInjection;
      }
      return [];
    },
    getManifest: () => defaultManifest(),
    containsPermissions: async (permissions) => {
      permissionRequests.push(permissions);
      return options.containsPermissions ? options.containsPermissions(permissions) : true;
    },
    delay: async () => undefined
  };
  return new Proxy(deps, {
    get(target, property, receiver) {
      return Reflect.get(target, property, receiver);
    }
  });
}

function defaultManifest() {
  return {
    permissions: ["sidePanel", "storage", "tabs", "scripting", "webNavigation"],
    host_permissions: [
      "https://www.walmart.com/*",
      "https://walmart.com/*",
      "http://localhost:4317/*",
      "http://127.0.0.1:4317/*"
    ],
    content_scripts: [
      {
        matches: ["https://www.walmart.com/*", "https://walmart.com/*"],
        js: [CONTENT_BOOTSTRAP_FILE]
      }
    ]
  };
}

function readyPing(overrides: Partial<ContentScriptPingResponse> = {}): ContentScriptPingResponse {
  const identity = overrides.buildIdentity ?? extensionBuild;
  return {
    type: "SMARTCART_PING_RESPONSE",
    ready: true,
    extensionCommit: identity.commit,
    extensionVersion: identity.extensionVersion,
    buildIdentity: identity,
    documentId: "cart-doc-1",
    currentUrl: "https://www.walmart.com/cart",
    pageType: "cart",
    bootstrapStatus: "ready",
    bootstrapErrorCode: null,
    runtimeStatus: "ready",
    runtimeErrorCode: null,
    initialized: true,
    listenerRegistered: true,
    initializedAt: "2026-07-31T18:27:51.130Z",
    ...overrides
  };
}

function bootstrapPing(overrides: Partial<ContentScriptPingResponse> = {}): ContentScriptPingResponse {
  return readyPing({
    ready: false,
    runtimeStatus: "not_loaded",
    runtimeErrorCode: null,
    ...overrides
  });
}

function noReceiver(): Error {
  return new Error("Could not establish connection. Receiving end does not exist.");
}

function buildIdentity(commit: string, buildTime: string): SmartCartBuildIdentity {
  return {
    commit,
    buildTime,
    extensionVersion: "0.1.1",
    buildMode: "production"
  };
}

type BootstrapListener = (
  message: unknown,
  sender: unknown,
  sendResponse: (response?: unknown) => void
) => true;

function runBootstrapHarness() {
  const listeners: BootstrapListener[] = [];
  const source = readFileSync(bootstrapSourcePath, "utf8");
  const sandbox: Record<string, unknown> = {
    chrome: {
      runtime: {
        onMessage: {
          addListener(listener: BootstrapListener) {
            listeners.push(listener);
          }
        }
      }
    },
    location: { href: "https://www.walmart.com/cart?private=value#account" },
    URL,
    Promise,
    Date,
    Math,
    crypto: { randomUUID: () => "bootstrap-doc" },
    __SMARTCART_EXTENSION_BUILD_IDENTITY__: extensionBuild
  };
  sandbox.globalThis = sandbox;
  const context = createContext(sandbox);
  const runAgain = (identity: SmartCartBuildIdentity = extensionBuild) => {
    sandbox.__SMARTCART_EXTENSION_BUILD_IDENTITY__ = identity;
    return runInContext(source, context);
  };
  runAgain();
  return { listeners, runAgain };
}

function invokeBootstrapListener(listener: BootstrapListener, message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    const returned = listener(message, {}, resolve);
    expect(returned).toBe(true);
  });
}

function assertClassicScript(source: string): void {
  expect(source).not.toMatch(/(^|[;{}\s])import\s*(?:[({]|["'\w*{])/m);
  expect(source).not.toMatch(/(^|[;{}\s])export\s/m);
  expect(source).not.toMatch(/\bimport\s*\(/m);
}

function listDistJavaScriptFiles(rootDir: string): string[] {
  return readdirSync(rootDir).flatMap((entry) => {
    const absolute = resolve(rootDir, entry);
    const stats = statSync(absolute);
    if (stats.isDirectory()) {
      return listDistJavaScriptFiles(absolute);
    }
    return absolute.endsWith(".js") ? [absolute] : [];
  });
}
