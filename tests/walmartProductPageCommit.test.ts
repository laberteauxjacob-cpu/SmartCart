import type { ApprovedCartPlanItem } from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { addApprovedItem } from "../apps/extension/src/content/walmart/walmartProductPage.js";

function approvedPeanutButter(candidateId: string): ApprovedCartPlanItem {
  return {
    requestId: "creamy-peanut-butter",
    requestedItem: "creamy peanut butter",
    candidateId,
    itemId: "2222",
    title: "Great Value Creamy Peanut Butter, 18 oz",
    sizeText: "18 oz",
    productUrl: "https://www.walmart.com/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222",
    canonicalProductUrl: "https://www.walmart.com/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222",
    quantity: 1,
    unitPrice: 1.94,
    estimatedLineTotal: 1.94
  };
}

function installDom(html: string, url: string): Document {
  const dom = new JSDOM(html, { url });
  Object.defineProperty(dom.window.document, "readyState", {
    value: "complete",
    configurable: true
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
      toJSON: () => ({})
    }),
    configurable: true
  });
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).HTMLButtonElement = dom.window.HTMLButtonElement;
  return dom.window.document;
}

function productPageHtml(): string {
  return `
    <!doctype html>
    <html>
      <body>
        <header role="banner">
          <button aria-label="Pickup today Phoenix N Metro Parkway W Supercenter store #2512">
            Phoenix N Metro Parkway W Supercenter
          </button>
        </header>
        <main>
          <h1 data-testid="product-title">Great Value Creamy Peanut Butter, 18 oz</h1>
          <div data-testid="product-size">18 oz</div>
          <div data-testid="price-wrap">$1.94</div>
          <section data-testid="recommendations">
            <button id="recommendation-add">Add</button>
          </section>
          <section data-smartcart-main-purchase>
            <button id="main-add" aria-label="Add to cart">Add</button>
          </section>
        </main>
  </body>
</html>`;
}

function expectedPhoenixStore() {
  return {
    fulfillmentMode: "pickup" as const,
    selectedStoreText: "Phoenix N Metro Parkway W Supercenter",
    normalizedStoreKey: "phoenix-n-metro-parkway-w",
    visibleStoreId: "2512",
    selectedStoreConfirmed: true as const,
    detectionSource: "header-accessible-name",
    tabId: 44,
    documentNonce: "product-doc",
    observedAt: "2026-07-31T00:00:00.000Z"
  };
}

describe("Walmart product page add gate", () => {
  it("performs product identity checks but zero clicks in read-only mode", async () => {
    const document = installDom(
      productPageHtml(),
      "https://www.walmart.com/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222"
    );
    let mainClicks = 0;
    let recommendationClicks = 0;
    document.querySelector("#main-add")?.addEventListener("click", () => {
      mainClicks += 1;
    });
    document.querySelector("#recommendation-add")?.addEventListener("click", () => {
      recommendationClicks += 1;
    });

    const result = await addApprovedItem(approvedPeanutButter("cand-pb-readonly"), false);

    expect(result.status).toBe("ready_to_add");
    expect(result.verifiedQuantity).toBe(0);
    expect(result.message).toMatch(/read-only/i);
    expect(mainClicks).toBe(0);
    expect(recommendationClicks).toBe(0);
  });

  it("clicks only the scoped main-product Add button when live writes are enabled", async () => {
    const document = installDom(
      productPageHtml(),
      "https://www.walmart.com/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222"
    );
    let mainClicks = 0;
    let recommendationClicks = 0;
    document.querySelector("#main-add")?.addEventListener("click", () => {
      mainClicks += 1;
    });
    document.querySelector("#recommendation-add")?.addEventListener("click", () => {
      recommendationClicks += 1;
    });

    const result = await addApprovedItem(
      approvedPeanutButter("cand-pb-live"),
      true,
      expectedPhoenixStore(),
      "product-doc"
    );

    expect(result.status).toBe("added");
    expect(mainClicks).toBe(1);
    expect(recommendationClicks).toBe(0);
  });

  it("blocks Add when the current product page identity differs from the approved item", async () => {
    const document = installDom(
      productPageHtml(),
      "https://www.walmart.com/ip/Justins-Classic-Peanut-Butter-16-oz/3333"
    );
    let mainClicks = 0;
    document.querySelector("#main-add")?.addEventListener("click", () => {
      mainClicks += 1;
    });

    const result = await addApprovedItem(approvedPeanutButter("cand-pb-mismatch"), true);

    expect(result.status).toBe("failed");
    expect(result.message).toMatch(/identity mismatch/i);
    expect(mainClicks).toBe(0);
  });
});
