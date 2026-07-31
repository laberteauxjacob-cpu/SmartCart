import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";
import {
  makeContentMessageListener,
  registerSmartCartContentScript,
  type ChromeRuntimeLike,
  type ContentMessageListener,
  type SmartCartContentPingResponse
} from "../apps/extension/src/content/contentBootstrap.js";
import {
  CONTENT_SCRIPT_BUNDLE_FILE,
  ContentScriptConnectionError,
  ensureWalmartContentScript,
  invalidateWalmartContentReadiness,
  sendMessageWithWalmartContentScript,
  type BrowserTabLike,
  type ContentScriptPingResponse,
  type ScriptInjectionDetails,
  type WalmartContentScriptConnectionDeps
} from "../apps/extension/src/background/walmartContentScriptConnection.js";

const extensionBuild = buildIdentity("f5b21ae", "2026-07-31T18:27:51.130Z");

describe("Walmart content-script connection recovery", () => {
  it("uses an existing receiver ping without injection", async () => {
    const cache = new Map();
    const deps = makeConnectionDeps({
      pingResponses: [readyPing()]
    });

    const result = await ensureWalmartContentScript(
      101,
      { operation: "analyze_cart", readinessCache: cache },
      deps
    );

    expect(result.ping.documentId).toBe("cart-doc-1");
    expect(result.injectionAttempted).toBe(false);
    expect(deps.injections).toHaveLength(0);
    expect(cache.get(101)?.documentId).toBe("cart-doc-1");
    expect(result.diagnostics).toMatchObject({
      status: "ready",
      code: "CONTENT_SCRIPT_READY",
      validatedUrlPath: "/cart",
      pingReady: true,
      injectionAttempted: false
    });
  });

  it("injects the bundled main-frame content script once when the receiver is missing", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), readyPing()]
    });

    const result = await ensureWalmartContentScript(202, { operation: "analyze_cart" }, deps);

    expect(result.retryCount).toBe(1);
    expect(result.injectionAttempted).toBe(true);
    expect(deps.injections).toEqual([
      {
        target: { tabId: 202 },
        files: [CONTENT_SCRIPT_BUNDLE_FILE]
      }
    ]);
    expect("allFrames" in deps.injections[0]!.target).toBe(false);
  });

  it("continues Analyze Current Walmart Cart after safe recovery", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver(), readyPing()],
      messageResponse: {
        pageType: "cart",
        cart: { itemCount: 0, subtotal: null, challengeDetected: false },
        diagnostics: { zeroWriteActions: true, checkoutInvoked: false }
      }
    });

    const { response, ensureResult } = await sendMessageWithWalmartContentScript<{
      pageType: string;
      diagnostics: { zeroWriteActions: boolean; checkoutInvoked: boolean };
    }>(
      303,
      { type: "SMARTCART_ANALYZE_CART_PAGE" },
      { operation: "analyze_cart" },
      deps
    );

    expect(ensureResult.injectionAttempted).toBe(true);
    expect(response.pageType).toBe("cart");
    expect(response.diagnostics.zeroWriteActions).toBe(true);
    expect(response.diagnostics.checkoutInvoked).toBe(false);
  });

  it("returns a typed safe failure when injection does not create a receiver", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver()],
      failInjection: true
    });

    await expect(ensureWalmartContentScript(404, { operation: "analyze_cart" }, deps)).rejects.toMatchObject({
      code: "CONTENT_SCRIPT_BOOTSTRAP_FAILED",
      diagnostics: {
        status: "failed",
        injectionAttempted: true,
        injectionResult: "failed"
      }
    });
    expect(deps.injections).toHaveLength(1);
  });

  it("rejects content-script build mismatches without stacking another injection", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [readyPing({ buildIdentity: buildIdentity("old1234", extensionBuild.buildTime) })]
    });

    await expect(ensureWalmartContentScript(505, { operation: "status" }, deps)).rejects.toMatchObject({
      code: "CONTENT_SCRIPT_BUILD_MISMATCH",
      diagnostics: {
        status: "build_mismatch",
        injectionAttempted: false
      }
    });
    expect(deps.injections).toHaveLength(0);
  });

  it("rejects stale document replies", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [readyPing({ documentId: "old-doc" })]
    });

    await expect(
      ensureWalmartContentScript(606, { operation: "analyze_search", expectedDocumentId: "new-doc" }, deps)
    ).rejects.toMatchObject({
      code: "CONTENT_SCRIPT_STALE_DOCUMENT"
    });
  });

  it("invalidates cached readiness after navigation", () => {
    const cache = new Map([
      [
        707,
        {
          tabId: 707,
          documentId: "old-doc",
          currentUrl: "https://www.walmart.com/",
          pageType: "home" as const,
          contentBuildIdentity: extensionBuild,
          checkedAt: "2026-07-31T18:27:51.130Z"
        }
      ]
    ]);

    invalidateWalmartContentReadiness(cache, 707);

    expect(cache.has(707)).toBe(false);
  });

  it("never injects into non-Walmart, extension, chrome, checkout, or payment pages", async () => {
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
    }
  });

  it("supports both Walmart hostnames while canonicalizing diagnostics", async () => {
    const deps = makeConnectionDeps({
      tab: { id: 808, url: "https://walmart.com/cart?private=value" },
      pingResponses: [readyPing({ currentUrl: "https://walmart.com/cart" })]
    });

    const result = await ensureWalmartContentScript(808, { operation: "analyze_cart" }, deps);

    expect(result.diagnostics.validatedUrlPath).toBe("/cart");
    expect(JSON.stringify(result.diagnostics)).not.toContain("private=value");
  });

  it("blocks unsafe automatic recovery after a possible write", async () => {
    const deps = makeConnectionDeps({
      pingResponses: [noReceiver()]
    });

    await expect(
      ensureWalmartContentScript(909, { operation: "post_write_verification" }, deps)
    ).rejects.toMatchObject({
      code: "UNSAFE_RETRY_BLOCKED"
    });
    expect(deps.injections).toHaveLength(0);
  });

  it("keeps the manifest content script and fallback injection path aligned", () => {
    const manifest = JSON.parse(readFileSync(resolve("apps/extension/manifest.json"), "utf8")) as {
      permissions: string[];
      host_permissions: string[];
      content_scripts: Array<{ matches: string[]; js: string[] }>;
    };

    expect(manifest.permissions).toEqual(expect.arrayContaining(["tabs", "scripting"]));
    expect(manifest.host_permissions).toEqual(
      expect.arrayContaining([
        "https://www.walmart.com/*",
        "https://walmart.com/*",
        "http://localhost:4317/*",
        "http://127.0.0.1:4317/*"
      ])
    );
    expect(manifest.host_permissions.every((permission) => /walmart\.com|localhost|127\.0\.0\.1/.test(permission))).toBe(
      true
    );
    expect(manifest.content_scripts[0]?.matches).toEqual(
      expect.arrayContaining(["https://www.walmart.com/*", "https://walmart.com/*"])
    );
    expect(manifest.content_scripts[0]?.js).toEqual([CONTENT_SCRIPT_BUNDLE_FILE]);
    expect(existsSync(resolve("apps/extension/src/content/index.ts"))).toBe(true);
    expect(existsSync(resolve("apps/extension/dist/content/index.js"))).toBe(true);
  });
});

describe("content-script bootstrap listener", () => {
  afterEach(() => {
    delete (globalThis as { __SMARTCART_CONTENT_SCRIPT__?: unknown }).__SMARTCART_CONTENT_SCRIPT__;
  });

  it("registers the core listener before runtime initialization completes", async () => {
    const runtime = fakeRuntime();
    const chromeRuntime = fakeChromeRuntime();
    const state = registerSmartCartContentScript({
      buildIdentity: extensionBuild,
      chromeRuntime,
      randomId: () => "bootstrap-doc",
      locationHref: "https://www.walmart.com/cart",
      loadRuntime: () => new Promise((resolve) => setTimeout(() => resolve(runtime), 10))
    });

    expect(state.listenerRegistered).toBe(true);
    expect(chromeRuntime.listeners).toHaveLength(1);
    const ping = (await invokeListener(chromeRuntime.listeners[0]!, { type: "SMARTCART_PING" })) as SmartCartContentPingResponse;
    expect(ping.listenerRegistered).toBe(true);
    expect(ping.documentId).toBe("bootstrap-doc");
  });

  it("prevents duplicate listeners on duplicate injection", () => {
    const chromeRuntime = fakeChromeRuntime();
    const options = {
      buildIdentity: extensionBuild,
      chromeRuntime,
      randomId: () => "duplicate-doc",
      locationHref: "https://www.walmart.com/search?q=bread",
      loadRuntime: () => Promise.resolve(fakeRuntime())
    };

    registerSmartCartContentScript(options);
    registerSmartCartContentScript(options);

    expect(chromeRuntime.listeners).toHaveLength(1);
  });

  it("keeps ping available when runtime bootstrap fails", async () => {
    const chromeRuntime = fakeChromeRuntime();
    registerSmartCartContentScript({
      buildIdentity: extensionBuild,
      chromeRuntime,
      randomId: () => "failed-doc",
      locationHref: "https://www.walmart.com/",
      loadRuntime: () => Promise.reject(new Error("parser failed"))
    });

    await Promise.resolve();
    await Promise.resolve();
    const ping = (await invokeListener(chromeRuntime.listeners[0]!, { type: "SMARTCART_PING" })) as SmartCartContentPingResponse;

    expect(ping.ready).toBe(false);
    expect(ping.listenerRegistered).toBe(true);
    expect(ping.bootstrapStatus).toBe("failed");
    expect(ping.bootstrapErrorCode).toBe("CONTENT_SCRIPT_BOOTSTRAP_FAILED");
  });

  it("returns true from async message handlers and resolves typed responses", async () => {
    const state = {
      initialized: true,
      listenerRegistered: true,
      buildIdentity: extensionBuild,
      documentId: "runtime-doc",
      currentUrl: "https://www.walmart.com/cart",
      pageType: "cart" as const,
      bootstrapStatus: "ready" as const,
      bootstrapErrorCode: null,
      initializedAt: "2026-07-31T18:27:51.130Z",
      runtime: fakeRuntime({ handled: true }),
      runtimePromise: Promise.resolve(fakeRuntime({ handled: true })),
      listener: null
    };
    const listener = makeContentMessageListener(state);

    const response = await invokeListener(listener, { type: "SMARTCART_ANALYZE_CART_PAGE" });

    expect(response).toEqual({ handled: true, documentId: "runtime-doc" });
  });
});

function makeConnectionDeps(options: {
  tab?: BrowserTabLike;
  pingResponses: Array<ContentScriptPingResponse | Error>;
  messageResponse?: unknown;
  failInjection?: boolean;
}): WalmartContentScriptConnectionDeps & { injections: ScriptInjectionDetails[] } {
  const injections: ScriptInjectionDetails[] = [];
  const pingResponses = [...options.pingResponses];
  return {
    buildIdentity: extensionBuild,
    injections,
    getTab: async (tabId) => options.tab ?? { id: tabId, url: "https://www.walmart.com/cart", status: "complete" },
    sendMessage: async <TResponse>(_tabId: number, message: unknown) => {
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
      return (options.messageResponse ?? { ok: true }) as TResponse;
    },
    executeScript: async (details) => {
      injections.push(details);
      if (options.failInjection) {
        throw new Error("Cannot access contents of the page.");
      }
      return [];
    },
    delay: async () => undefined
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
    initialized: true,
    listenerRegistered: true,
    initializedAt: "2026-07-31T18:27:51.130Z",
    ...overrides
  };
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

function fakeChromeRuntime(): ChromeRuntimeLike & { listeners: ContentMessageListener[] } {
  const listeners: ContentMessageListener[] = [];
  return {
    listeners,
    onMessage: {
      addListener(listener) {
        listeners.push(listener);
      }
    }
  };
}

function fakeRuntime(response: unknown = { ok: true }) {
  return {
    startSmartCartContentRuntime: () => undefined,
    handleSmartCartContentMessage: async (_message: unknown, documentId: string) => ({
      ...(response as Record<string, unknown>),
      documentId
    }),
    getSmartCartPageType: () => "cart" as const
  };
}

function invokeListener(listener: ContentMessageListener, message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    const returned = listener(message, {}, resolve);
    expect(returned).toBe(true);
  });
}
