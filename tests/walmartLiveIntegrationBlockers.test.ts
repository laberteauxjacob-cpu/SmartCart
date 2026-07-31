import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  contentReadyMatchesCurrentTab,
  isSearchRedirectedToHome,
  isUsableSearchLanding,
  makeSearchStatus,
  shouldReadVisibleProductCandidates,
  type ContentReadySnapshot,
  type WalmartSearchAttempt,
  type WalmartSearchLanding
} from "../apps/extension/src/background/walmartSearchState.js";
import {
  detectWalmartStoreContext,
  waitForWalmartStoreContext
} from "../apps/extension/src/content/walmart/walmartStoreContext.js";
import {
  detectWalmartPageType,
  parseVisibleProductCandidates
} from "../packages/retailer-core/src/index.js";
import {
  MockWalmartConnector,
  walmartBreadSearchResultsFixtureHtml,
  walmartGenericInStoreHomeFixtureHtml,
  walmartHydratingHomeShellFixtureHtml,
  walmartNoResultsFixtureHtml,
  walmartPickupHeaderFragmentHtml,
  walmartSelectedPickupHomeFixtureHtml
} from "../packages/test-fixtures/src/index.js";

const breadQuery = "Great Value white sandwich bread 20 oz";
const phoenixStore = "Phoenix N Metro Parkway W Supercenter";

describe("live Walmart integration blocker regressions", () => {
  it("confirms the visible Phoenix pickup header without requiring a search page", async () => {
    await withDom(walmartSelectedPickupHomeFixtureHtml, "https://www.walmart.com/", async () => {
      const context = detectWalmartStoreContext(document);

      expect(context.fulfillmentMode).toBe("pickup");
      expect(context.selectedStoreText).toBe(phoenixStore);
      expect(context.selectedStoreConfirmed).toBe(true);
      expect(context.storeDetectionSource).toBe("header-accessible-name");
    });
  });

  it("does not confirm a store from generic In-store text alone", async () => {
    await withDom(walmartGenericInStoreHomeFixtureHtml, "https://www.walmart.com/", async () => {
      const context = detectWalmartStoreContext(document);

      expect(context.fulfillmentMode).toBe("unknown");
      expect(context.selectedStoreText).toBeNull();
      expect(context.selectedStoreConfirmed).toBe(false);
    });
  });

  it("detects a selected pickup header that hydrates after the initial page shell", async () => {
    await withDom(walmartHydratingHomeShellFixtureHtml, "https://www.walmart.com/", async (dom) => {
      const contextPromise = waitForWalmartStoreContext(1000, 20);
      dom.window.setTimeout(() => {
        dom.window.document.querySelector("header")?.insertAdjacentHTML("afterbegin", walmartPickupHeaderFragmentHtml);
      }, 40);

      const context = await contextPromise;

      expect(context.selectedStoreConfirmed).toBe(true);
      expect(context.selectedStoreText).toBe(phoenixStore);
      expect(context.fulfillmentMode).toBe("pickup");
    });
  });

  it("classifies a valid bread results page and parses coherent bread cards", () => {
    expect(
      detectWalmartPageType("https://www.walmart.com/search?q=white%20sandwich%20bread", walmartBreadSearchResultsFixtureHtml)
    ).toBe("search");

    const candidates = parseVisibleProductCandidates(walmartBreadSearchResultsFixtureHtml, {
      requestedItem: breadQuery,
      maximumResults: 8,
      pageUrl: "https://www.walmart.com/search?q=white%20sandwich%20bread"
    });

    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.title).toBe("Great Value White Sandwich Bread, 20 oz");
  });

  it("requires a fresh content-script readiness handshake before search completion", () => {
    const notReadyLanding = searchLanding({
      contentScriptReady: false,
      pageType: "search",
      url: "https://www.walmart.com/search?q=Great%20Value%20white%20sandwich%20bread%2020%20oz",
      productCardCount: 2
    });

    expect(isUsableSearchLanding(notReadyLanding, breadQuery)).toBe(false);
  });

  it("ignores stale old-document responses after navigation", () => {
    const oldHomeReady: ContentReadySnapshot = {
      ready: true,
      documentNonce: "old-home-document",
      pageType: "home",
      currentUrl: "https://www.walmart.com/",
      challengeDetected: false,
      productCardCount: 0,
      noResultsVisible: false
    };

    expect(
      contentReadyMatchesCurrentTab(
        oldHomeReady,
        "https://www.walmart.com/search?q=Great%20Value%20white%20sandwich%20bread%2020%20oz",
        "https://www.walmart.com/",
        "old-home-document"
      )
    ).toBe(false);
    expect(
      contentReadyMatchesCurrentTab(
        oldHomeReady,
        "https://www.walmart.com/",
        "https://www.walmart.com/",
        "old-home-document"
      )
    ).toBe(false);
  });

  it("treats an explicit no-results page as a completed search landing", () => {
    expect(
      detectWalmartPageType("https://www.walmart.com/search?q=unlikely", walmartNoResultsFixtureHtml)
    ).toBe("search");
    expect(
      isUsableSearchLanding(
        searchLanding({
          url: "https://www.walmart.com/search?q=unlikely",
          noResultsVisible: true
        }),
        "unlikely"
      )
    ).toBe(true);
  });

  it("does not allow product candidate extraction on the Walmart homepage", () => {
    expect(shouldReadVisibleProductCandidates({ ready: true, pageType: "home" })).toBe(false);
    expect(shouldReadVisibleProductCandidates({ ready: true, pageType: "search" })).toBe(true);
  });

  it("returns SEARCH_REDIRECTED_TO_HOME without blaming a confirmed store", () => {
    const attempt = searchAttempt();
    const redirectedHome = searchLanding({
      pageType: "home",
      url: "https://www.walmart.com/",
      contentScriptReady: true,
      productCardCount: 0
    });
    expect(isSearchRedirectedToHome(redirectedHome)).toBe(true);

    const status = makeSearchStatus(
      attempt,
      redirectedHome,
      "direct-url-fallback",
      "SEARCH_REDIRECTED_TO_HOME"
    );

    expect(status.code).toBe("SEARCH_REDIRECTED_TO_HOME");
    expect(status.selectedStoreText).toBe(phoenixStore);
    expect(status.fulfillmentMode).toBe("pickup");
    expect(status.diagnostics?.finalErrorCode).toBe("SEARCH_REDIRECTED_TO_HOME");
  });

  it("keeps read-only search and candidate inspection from changing the mock cart", async () => {
    const connector = new MockWalmartConnector();
    const before = await connector.getCart();
    await connector.getContext();
    await connector.searchProducts(breadQuery);
    await connector.getCandidates({ requestedItem: breadQuery, maximumResults: 8 });
    const after = await connector.getCart();

    expect(before.items).toHaveLength(0);
    expect(after.items).toHaveLength(0);
    expect(connector.checkoutInvoked).toBe(false);
  });
});

async function withDom<T>(
  html: string,
  url: string,
  run: (dom: JSDOM) => Promise<T> | T
): Promise<T> {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  const previous = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    MutationObserver: (globalThis as any).MutationObserver,
    NodeFilter: (globalThis as any).NodeFilter
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).NodeFilter = dom.window.NodeFilter;
  try {
    return await run(dom);
  } finally {
    (globalThis as any).window = previous.window;
    (globalThis as any).document = previous.document;
    (globalThis as any).MutationObserver = previous.MutationObserver;
    (globalThis as any).NodeFilter = previous.NodeFilter;
    dom.window.close();
  }
}

function searchAttempt(): WalmartSearchAttempt {
  return {
    tabId: 123456789,
    navigationId: "search-nav-123456789",
    query: breadQuery,
    startingUrl: "https://www.walmart.com/",
    startingPageType: "home",
    context: {
      fulfillmentMode: "pickup",
      selectedStoreText: phoenixStore,
      storeDetectionSource: "header-accessible-name"
    }
  };
}

function searchLanding(overrides: Partial<WalmartSearchLanding>): WalmartSearchLanding {
  return {
    url: "https://www.walmart.com/search?q=Great%20Value%20white%20sandwich%20bread%2020%20oz",
    pageType: "search",
    contentScriptReady: true,
    challengeDetected: false,
    productCardCount: 2,
    noResultsVisible: false,
    ...overrides
  };
}
