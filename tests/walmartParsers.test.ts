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
  walmartLoginFixtureHtml,
  walmartOutOfStockFixtureHtml,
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
});
