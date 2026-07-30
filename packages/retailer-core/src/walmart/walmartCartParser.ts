import type { CartLine, CartSnapshot } from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { detectChallengeFromHtml } from "./walmartChallengeDetector.js";
import { nullableText, parsePrice, parseQuantity, sanitizeText } from "./walmartText.js";
import { deriveWalmartItemId, normalizeWalmartUrl } from "./walmartUrls.js";

function text(element: Element | null, maxLength = 180): string {
  return sanitizeText(element?.textContent ?? "", maxLength);
}

function firstText(root: Element, selectors: string[], maxLength = 180): string {
  for (const selector of selectors) {
    const value = text(root.querySelector(selector), maxLength);
    if (value) {
      return value;
    }
  }
  return "";
}

export function parseCartSnapshot(html: string, pageUrl = "https://www.walmart.com/cart"): CartSnapshot {
  const challengeDetected = detectChallengeFromHtml(html);
  if (challengeDetected) {
    return { items: [], subtotal: null, itemCount: 0, challengeDetected: true };
  }

  const dom = new JSDOM(html, { url: pageUrl });
  const document = dom.window.document;
  const lineElements = Array.from(
    document.querySelectorAll("[data-smartcart-cart-line], [data-testid='cart-item'], .cart-item")
  );
  const items: CartLine[] = [];

  for (const line of lineElements) {
    const title =
      firstText(line, ["[data-testid='cart-item-title']", "a[href*='/ip/']", ".title"], 180) ||
      nullableText(line.getAttribute("data-title"), 180);
    if (!title) {
      continue;
    }
    const link = line.querySelector("a[href*='/ip/']")?.getAttribute("href");
    const productUrl = link ? normalizeWalmartUrl(link) : null;
    const quantity =
      parseQuantity(line.getAttribute("data-quantity")) ??
      parseQuantity(line.querySelector("input[aria-label*='quantity' i]")?.getAttribute("value")) ??
      parseQuantity(firstText(line, [".quantity", "[data-testid='quantity']"], 60)) ??
      1;
    const unitPrice =
      parsePrice(line.getAttribute("data-unit-price")) ??
      parsePrice(firstText(line, ["[data-testid='unit-price']", ".unit-price"], 80));
    const lineTotal =
      parsePrice(line.getAttribute("data-line-total")) ??
      parsePrice(firstText(line, ["[data-testid='line-total']", ".line-total"], 80)) ??
      (unitPrice === null ? null : Math.round(unitPrice * quantity * 100) / 100);
    items.push({
      itemId: productUrl ? deriveWalmartItemId(productUrl) : nullableText(line.getAttribute("data-item-id"), 80),
      title,
      quantity,
      unitPrice,
      lineTotal,
      productUrl
    });
  }

  const subtotal =
    parsePrice(document.querySelector("[data-testid='cart-subtotal']")?.textContent) ??
    parsePrice(document.querySelector("[data-smartcart-subtotal]")?.textContent) ??
    parsePrice(document.querySelector(".subtotal")?.textContent);
  const declaredCount =
    parseQuantity(document.querySelector("[data-testid='cart-item-count']")?.textContent) ??
    parseQuantity(document.querySelector("[data-smartcart-item-count]")?.textContent);

  return {
    items,
    subtotal,
    itemCount: declaredCount ?? items.reduce((sum, item) => sum + item.quantity, 0),
    challengeDetected: false
  };
}
