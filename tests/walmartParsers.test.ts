import { describe, expect, it } from "vitest";
import {
  detectChallengeFromHtml,
  detectWalmartPageType,
  isWalmartProductUrl,
  parseCartSnapshot,
  parsePrice,
  parseProductPageSummary,
  parseVisibleProductCandidates,
  validateWalmartUrl
} from "../packages/retailer-core/src/index.js";
import {
  walmartCartFixtureHtml,
  walmartChallengeFixtureHtml,
  walmartBreadChipsAdversarialFixtureHtml,
  walmartLoginFixtureHtml,
  walmartOutOfStockFixtureHtml,
  walmartPeanutButterAdversarialFixtureHtml,
  walmartProductPageFixtureHtml,
  walmartSearchFixtureHtml,
  walmartUnexpectedLayoutFixtureHtml
} from "../packages/test-fixtures/src/index.js";

describe("Walmart fixture parsers", () => {
  it("detects page types and verification challenges", () => {
    expect(
      detectWalmartPageType("https://www.walmart.com/search?q=beef", walmartSearchFixtureHtml)
    ).toBe("search");
    expect(detectWalmartPageType("https://www.walmart.com/account/login", walmartLoginFixtureHtml)).toBe(
      "login"
    );
    expect(detectWalmartPageType("https://www.walmart.com/blocked", walmartChallengeFixtureHtml)).toBe(
      "challenge"
    );
    expect(detectChallengeFromHtml(walmartChallengeFixtureHtml)).toBe(true);
  });

  it("extracts visible product candidates without raw HTML", () => {
    const candidates = parseVisibleProductCandidates(walmartSearchFixtureHtml, {
      requestedItem: "80/20 ground beef",
      maximumResults: 8,
      pageUrl: "https://www.walmart.com/search?q=ground%20beef"
    });

    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.title).toBe("Great Value 80/20 Ground Beef, 2 lb");
    expect(candidates[0]?.currentPrice).toBe(8.94);
    expect(candidates[0]?.unitPriceText).toBe("$4.47/lb");
    expect(candidates[0]?.sponsored).toBe(false);
    expect(candidates[1]?.sponsored).toBe(true);
    expect(JSON.stringify(candidates)).not.toContain("<article");
  });

  it("parses prices, product availability, and out-of-stock state", () => {
    expect(parsePrice("Subtotal $1,234.56")).toBe(1234.56);
    expect(parseProductPageSummary(walmartProductPageFixtureHtml)).toMatchObject({
      title: "Great Value 80/20 Ground Beef, 2 lb",
      price: 8.94,
      inStock: true,
      addButtonVisible: true
    });
    expect(parseProductPageSummary(walmartOutOfStockFixtureHtml)).toMatchObject({
      inStock: false,
      addButtonVisible: false
    });
  });

  it("parses cart lines and totals", () => {
    const cart = parseCartSnapshot(walmartCartFixtureHtml);
    expect(cart.itemCount).toBe(3);
    expect(cart.subtotal).toBe(14.5);
    expect(cart.items[0]).toMatchObject({
      itemId: "1001",
      quantity: 1,
      unitPrice: 8.94,
      lineTotal: 8.94
    });
  });

  it("rejects arbitrary URLs and empty unexpected layouts", () => {
    expect(validateWalmartUrl("javascript:alert(1)")).toBeNull();
    expect(validateWalmartUrl("https://example.com/ip/fake/1")).toBeNull();
    expect(isWalmartProductUrl("https://www.walmart.com/ip/Item/123")).toBe(true);
    expect(
      parseVisibleProductCandidates(walmartUnexpectedLayoutFixtureHtml, {
        requestedItem: "milk",
        maximumResults: 8
      })
    ).toEqual([]);
  });

  it("discards search cards whose visible product links disagree", () => {
    expect(
      parseVisibleProductCandidates(walmartBreadChipsAdversarialFixtureHtml, {
        requestedItem: "white sandwich bread",
        maximumResults: 8
      })
    ).toEqual([]);

    const peanutButterCandidates = parseVisibleProductCandidates(
      walmartPeanutButterAdversarialFixtureHtml,
      {
        requestedItem: "creamy peanut butter",
        maximumResults: 8
      }
    );

    expect(peanutButterCandidates.map((candidate) => candidate.itemId)).toEqual(["2222", "3333"]);
    expect(peanutButterCandidates[0]?.title).toBe("Great Value Creamy Peanut Butter, 18 oz");
    expect(peanutButterCandidates[0]?.productUrl).toBe(
      "https://www.walmart.com/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222"
    );
    expect(JSON.stringify(peanutButterCandidates)).not.toContain("Great Value Creamy Peanut Butter, 18 oz/3333");
  });

  it("keeps candidate IDs stable when Walmart reorders result cards", () => {
    const greatValueCard = `
      <article data-smartcart-product data-item-id="2222">
        <a href="/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222">
          <span data-automation-id="product-title">Great Value Creamy Peanut Butter, 18 oz</span>
        </a>
        <span data-automation-id="product-price">$1.94</span>
        <button>Add</button>
      </article>`;
    const justinsCard = `
      <article data-smartcart-product data-item-id="3333">
        <a href="/ip/Justins-Classic-Peanut-Butter-16-oz/3333">
          <span data-automation-id="product-title">Justin's Classic Peanut Butter, 16 oz</span>
        </a>
        <span data-automation-id="product-price">$6.98</span>
        <button>Add</button>
      </article>`;
    const wrap = (cards: string) => `<!doctype html><html><body><main>${cards}</main></body></html>`;
    const original = parseVisibleProductCandidates(wrap(`${greatValueCard}${justinsCard}`), {
      requestedItem: "creamy peanut butter",
      maximumResults: 8
    });
    const reordered = parseVisibleProductCandidates(wrap(`${justinsCard}${greatValueCard}`), {
      requestedItem: "creamy peanut butter",
      maximumResults: 8
    });
    const idsByItemId = new Map(original.map((candidate) => [candidate.itemId, candidate.candidateId]));

    for (const candidate of reordered) {
      expect(candidate.candidateId).toBe(idsByItemId.get(candidate.itemId));
    }
  });
});
