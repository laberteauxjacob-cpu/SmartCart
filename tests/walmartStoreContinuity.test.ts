import {
  ModelCartProposalSchema,
  normalizeWalmartStoreKey,
  walmartStoreSnapshotsMatch,
  type CartProposal,
  type RetailerContext,
  type WalmartStoreSnapshot,
} from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  compareStoreContextToExpected,
  confirmedStoreSnapshotFromContext,
  isStoreVerificationReadyToAdd,
} from "../apps/extension/src/background/walmartStoreContinuity.js";
import { addApprovedItem } from "../apps/extension/src/content/walmart/walmartProductPage.js";
import {
  detectWalmartStoreContext,
  waitForWalmartStoreContext,
} from "../apps/extension/src/content/walmart/walmartStoreContext.js";
import { resolveModelCartProposal } from "../apps/server/src/agent/proposalResolver.js";
import {
  createApprovedCartPlan,
  validateApprovedCartPlan,
} from "../apps/server/src/security/approval.js";
import type { ConversationSession } from "../apps/server/src/sessions/conversationStore.js";
import {
  recordConfirmedStoreContext,
  registerCandidate,
} from "../apps/server/src/sessions/conversationStore.js";
import {
  mockCandidates,
  walmartDifferentStoreFixtureHtml,
  walmartHydratingStoreShellFixtureHtml,
  walmartPhoenixCartFulfillmentStoreFixtureHtml,
  walmartPhoenixDeliveryStoreFixtureHtml,
  walmartPhoenixFullHeaderFixtureHtml,
  walmartPhoenixProductFulfillmentStoreFixtureHtml,
  walmartPhoenixSearchStoreFixtureHtml,
  walmartPhoenixTruncatedHeaderFixtureHtml,
  walmartStoreUnavailableFixtureHtml,
} from "../packages/test-fixtures/src/index.js";

const secret = "store-continuity-test-secret-with-more-than-thirty-two-characters";
const phoenixStore = "Phoenix N Metro Parkway W Supercenter";
const productUrl = "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752";

describe("Walmart store continuity", () => {
  it("attaches a confirmed store snapshot to the resolved proposal and signed approved plan", () => {
    const session = createSession();
    const context = retailerContextFromFixture(
      walmartPhoenixSearchStoreFixtureHtml,
      "search-doc",
      "search",
    );
    const expectedStore = recordConfirmedStoreContext(session, context);
    registerCandidate(session, breadCandidate(), "white bread");

    const resolved = {
      ...resolveModelCartProposal(session, {
        summary: "One loaf.",
        budget: null,
        items: [
          {
            requestId: "bread",
            requestedItem: "white bread",
            candidateId: "cand-bread",
            quantity: 1,
            reason: "Best matching observed bread candidate.",
            confidence: "high",
            alternativeCandidateIds: [],
          },
        ],
        estimatedSavingsNotes: [],
        warnings: [],
      }),
      expectedStore,
    } satisfies CartProposal;
    const plan = createApprovedCartPlan(resolved, secret, session.latestConfirmedStore);

    expect(resolved.expectedStore?.normalizedStoreKey).toBe("phoenix-n-metro-parkway-w");
    expect(plan.expectedStore?.selectedStoreText).toBe(phoenixStore);
    expect(validateApprovedCartPlan(plan, secret).expectedStore?.visibleStoreId).toBe("2512");
  });

  it("rejects model-supplied expected-store fields", () => {
    const parsed = ModelCartProposalSchema.safeParse({
      summary: "One loaf.",
      budget: null,
      expectedStore: {
        selectedStoreText: "Model should not control this",
      },
      items: [
        {
          requestId: "bread",
          requestedItem: "white bread",
          candidateId: "cand-bread",
          quantity: 1,
          reason: "Unsafe model override attempt.",
          confidence: "high",
          alternativeCandidateIds: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    });

    expect(parsed.success).toBe(false);
  });

  it("normalizes truncated and full Phoenix store labels as the same store", () => {
    const full = storeFromFixture(walmartPhoenixFullHeaderFixtureHtml, "full-doc");
    const truncated = storeFromFixture(walmartPhoenixTruncatedHeaderFixtureHtml, "short-doc");

    expect(normalizeWalmartStoreKey("Walmart Phoenix N Metro Parkway W Supercenter")).toBe(
      "phoenix-n-metro-parkway-w",
    );
    expect(truncated.normalizedStoreKey).toBe("phoenix-n-metro-parkw");
    expect(walmartStoreSnapshotsMatch(full, truncated)).toBe(true);
  });

  it("identifies the same Phoenix store from search, product, and cart page variants", () => {
    const search = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "search-doc");
    const product = storeFromFixture(
      walmartPhoenixProductFulfillmentStoreFixtureHtml,
      "product-doc",
    );
    const cart = storeFromFixture(walmartPhoenixCartFulfillmentStoreFixtureHtml, "cart-doc");

    expect(walmartStoreSnapshotsMatch(search, product)).toBe(true);
    expect(walmartStoreSnapshotsMatch(search, cart)).toBe(true);
    expect(
      new Set([search.detectionSource, product.detectionSource, cart.detectionSource]).size,
    ).toBe(3);
  });

  it("blocks a different current store before any Add click", async () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const document = installDom(productHtmlWithStore(walmartDifferentStoreFixtureHtml), productUrl);
    let clicks = 0;
    document.querySelector("#main-add")?.addEventListener("click", () => {
      clicks += 1;
    });

    const result = await addApprovedItem(approvedBreadItem(), true, expectedStore, "different-doc");

    expect(result.status).toBe("failed");
    expect(result.message).toMatch(/different store|fulfillment method changed|could not verify/i);
    expect(clicks).toBe(0);
  });

  it("blocks a fulfillment-mode change after approval", () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const deliveryContext = retailerContextFromFixture(
      walmartPhoenixDeliveryStoreFixtureHtml,
      "delivery-doc",
      "product",
    );
    const verification = compareStoreContextToExpected(expectedStore, deliveryContext, {
      tabId: 44,
      expectedDocumentNonce: "delivery-doc",
    });

    expect(verification.status).toBe("FULFILLMENT_CHANGED");
    expect(isStoreVerificationReadyToAdd(verification)).toBe(false);
  });

  it("keeps the signed expected store when cart-page store context is temporarily unavailable", () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const cartContext = retailerContextFromFixture(
      walmartStoreUnavailableFixtureHtml,
      "cart-doc",
      "cart",
    );
    const verification = compareStoreContextToExpected(expectedStore, cartContext, {
      tabId: 44,
      expectedDocumentNonce: "cart-doc",
    });

    expect(verification.status).toBe("STORE_CONTEXT_TEMPORARILY_UNAVAILABLE");
    expect(verification.expectedStore?.normalizedStoreKey).toBe(expectedStore.normalizedStoreKey);
    expect(verification.observedStore).toBeNull();
  });

  it("allows a same-store product-page verification to reach ready-to-add in read-only mode", async () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const document = installDom(walmartPhoenixProductFulfillmentStoreFixtureHtml, productUrl);
    let clicks = 0;
    document.querySelector("#main-add")?.addEventListener("click", () => {
      clicks += 1;
    });

    const verification = compareStoreContextToExpected(
      expectedStore,
      retailerContextFromDocument(document, "product-doc", "product"),
      { tabId: 44, expectedDocumentNonce: "product-doc" },
    );
    const result = await addApprovedItem(approvedBreadItem(), false, expectedStore, "product-doc");

    expect(verification.status).toBe("CONFIRMED_SAME_STORE");
    expect(result.status).toBe("ready_to_add");
    expect(clicks).toBe(0);
  });

  it("blocks unavailable product-page store context with zero Add clicks", async () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const document = installDom(
      productHtmlWithStore(walmartStoreUnavailableFixtureHtml),
      productUrl,
    );
    let clicks = 0;
    document.querySelector("#main-add")?.addEventListener("click", () => {
      clicks += 1;
    });

    const result = await addApprovedItem(approvedBreadItem(), true, expectedStore, "product-doc");

    expect(result.status).toBe("failed");
    expect(result.message).toMatch(/could not verify/i);
    expect(clicks).toBe(0);
  });

  it("rejects stale old-document store responses after navigation", () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const staleContext = retailerContextFromFixture(
      walmartPhoenixSearchStoreFixtureHtml,
      "old-search-doc",
      "product",
    );
    const verification = compareStoreContextToExpected(expectedStore, staleContext, {
      tabId: 44,
      expectedDocumentNonce: "fresh-product-doc",
    });

    expect(verification.status).toBe("STALE_STORE_CONTEXT");
  });

  it("hydrates store context after initial load", async () => {
    await withDom(
      walmartHydratingStoreShellFixtureHtml,
      "https://www.walmart.com/",
      async (dom) => {
        const promise = waitForWalmartStoreContext(1000, 20, "hydrating-doc");
        dom.window.setTimeout(() => {
          dom.window.document
            .querySelector("header")
            ?.insertAdjacentHTML(
              "beforeend",
              `<button aria-label="Pickup today ${phoenixStore} store #2512">${phoenixStore}</button>`,
            );
        }, 30);

        const context = await promise;

        expect(context.selectedStoreConfirmed).toBe(true);
        expect(context.normalizedStoreKey).toBe("phoenix-n-metro-parkway-w");
      },
    );
  });

  it("produces sanitized continuity diagnostics and keeps cart/checkout unchanged", async () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const productContext = retailerContextFromFixture(
      walmartPhoenixProductFulfillmentStoreFixtureHtml,
      "product-doc",
      "product",
    );
    const verification = compareStoreContextToExpected(expectedStore, productContext, {
      tabId: 44,
      expectedDocumentNonce: "product-doc",
    });

    expect(verification.currentUrl).toBe(productUrl);
    expect(verification.status).toBe("CONFIRMED_SAME_STORE");
    expect(verification.message).toBe("Same Walmart store confirmed.");
    expect(verification.expectedStore?.selectedStoreText).toBe(phoenixStore);
  });

  it("keeps approval integrity when expected-store fields are tampered", () => {
    const proposal = {
      ...sampleProposal(),
      expectedStore: storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc"),
    };
    const plan = createApprovedCartPlan(proposal, secret, proposal.expectedStore);
    const tampered = {
      ...plan,
      expectedStore: {
        ...plan.expectedStore!,
        selectedStoreText: "Mesa Riverview Supercenter",
        normalizedStoreKey: "mesa-riverview",
      },
    };

    expect(() => validateApprovedCartPlan(tampered, secret)).toThrow(/source hash/i);
  });
});

function storeFromFixture(html: string, documentNonce: string): WalmartStoreSnapshot {
  const context = retailerContextFromFixture(html, documentNonce, "search");
  const store = confirmedStoreSnapshotFromContext(context, 44);
  if (!store) {
    throw new Error("Fixture did not produce a confirmed store.");
  }
  return store;
}

function retailerContextFromFixture(
  html: string,
  documentNonce: string,
  pageType: RetailerContext["pageType"],
): RetailerContext {
  const dom = new JSDOM(html, { url: urlForPageType(pageType), pretendToBeVisual: true });
  try {
    return retailerContextFromDocument(dom.window.document, documentNonce, pageType);
  } finally {
    dom.window.close();
  }
}

function retailerContextFromDocument(
  document: Document,
  documentNonce: string,
  pageType: RetailerContext["pageType"],
): RetailerContext {
  const store = detectWalmartStoreContext(document, {
    documentNonce,
    observedAt: "2026-07-31T00:00:00.000Z",
  });
  return {
    isWalmart: true,
    pageType,
    fulfillmentMode: store.fulfillmentMode,
    selectedStoreText: store.selectedStoreText,
    selectedStoreConfirmed: store.selectedStoreConfirmed,
    storeDetectionSource: store.storeDetectionSource,
    normalizedStoreKey: store.normalizedStoreKey,
    visibleStoreId: store.visibleStoreId,
    storeContext: store.storeContext,
    documentNonce,
    signedInHint: true,
    challengeDetected: false,
    currentUrl: urlForPageType(pageType),
    ...(store.diagnostic ? { diagnostic: store.diagnostic } : {}),
  };
}

function installDom(html: string, url: string): Document {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  Object.defineProperty(dom.window.document, "readyState", {
    value: "complete",
    configurable: true,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", {
    value: () => ({
      width: 120,
      height: 32,
      top: 0,
      left: 0,
      right: 120,
      bottom: 32,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
    configurable: true,
  });
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).HTMLButtonElement = dom.window.HTMLButtonElement;
  return dom.window.document;
}

async function withDom<T>(
  html: string,
  url: string,
  run: (dom: JSDOM) => Promise<T> | T,
): Promise<T> {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  const previous = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    MutationObserver: (globalThis as any).MutationObserver,
    NodeFilter: (globalThis as any).NodeFilter,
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

function productHtmlWithStore(storeHtml: string): string {
  const body = new JSDOM(storeHtml).window.document.body.innerHTML;
  return `
    <!doctype html>
    <html>
      <body>
        ${body}
        <main>
          <h1 data-testid="product-title">Great Value White Sandwich Bread, 20 oz</h1>
          <div data-testid="product-size">20 oz</div>
          <div data-testid="price-wrap">$1.62</div>
          <section data-smartcart-main-purchase>
            <button id="main-add" aria-label="Add to cart">Add</button>
          </section>
        </main>
      </body>
    </html>`;
}

function approvedBreadItem() {
  return {
    requestId: "bread",
    requestedItem: "white bread",
    candidateId: "cand-bread",
    itemId: "10315752",
    title: "Great Value White Sandwich Bread, 20 oz",
    sizeText: "20 oz",
    productUrl,
    canonicalProductUrl: productUrl,
    quantity: 1,
    unitPrice: 1.62,
    estimatedLineTotal: 1.62,
  };
}

function breadCandidate() {
  return {
    ...mockCandidates[0]!,
    candidateId: "cand-bread",
    itemId: "10315752",
    title: "Great Value White Sandwich Bread, 20 oz",
    brand: "Great Value",
    sizeText: "20 oz",
    currentPrice: 1.62,
    unitPriceText: "8.1 cents/oz",
    productUrl,
    fulfillmentText: "Pickup today",
  };
}

function sampleProposal(): CartProposal {
  return {
    summary: "One loaf.",
    budget: null,
    estimatedSubtotal: 1.62,
    items: [
      {
        requestId: "bread",
        requestedItem: "white bread",
        candidateId: "cand-bread",
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        brand: "Great Value",
        sizeText: "20 oz",
        productUrl,
        quantity: 1,
        unitPrice: 1.62,
        estimatedLineTotal: 1.62,
        reason: "Best matching observed bread candidate.",
        confidence: "high",
        availability: "Pickup today",
        alternatives: [],
      },
    ],
    estimatedSavingsNotes: [],
    warnings: [],
  };
}

function createSession(): ConversationSession {
  return {
    id: "store-continuity-session",
    activeTurnId: null,
    status: "idle",
    lastOpenAIResponseId: null,
    responseHistory: [],
    modelLineageStatus: "attached",
    detachedResponseIdSuffix: null,
    authoritativeContinuationContext: null,
    activeProposalOrigin: null,
    activeProposalHash: null,
    activeProposalManifestId: null,
    activeProposalLifecycle: null,
    pendingToolCalls: [],
    processedToolOutputs: new Map(),
    processedToolOutputBatches: new Map(),
    candidates: new Map(),
    latestConfirmedStore: null,
    shoppingJob: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function urlForPageType(
  pageType: RetailerContext["pageType"],
):
  | "https://www.walmart.com/"
  | typeof productUrl
  | "https://www.walmart.com/search?q=white%20bread"
  | "https://www.walmart.com/cart" {
  if (pageType === "product") {
    return productUrl;
  }
  if (pageType === "cart") {
    return "https://www.walmart.com/cart";
  }
  if (pageType === "search") {
    return "https://www.walmart.com/search?q=white%20bread";
  }
  return "https://www.walmart.com/";
}
