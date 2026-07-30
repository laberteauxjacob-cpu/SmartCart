import { JSDOM } from "jsdom";
import { detectChallengeFromHtml } from "./walmartChallengeDetector.js";
import { nullableText, parsePrice, sanitizeText } from "./walmartText.js";

export interface ProductPageSummary {
  title: string | null;
  price: number | null;
  inStock: boolean;
  addButtonVisible: boolean;
  challengeDetected: boolean;
}

export function parseProductPageSummary(html: string): ProductPageSummary {
  const challengeDetected = detectChallengeFromHtml(html);
  if (challengeDetected) {
    return {
      title: null,
      price: null,
      inStock: false,
      addButtonVisible: false,
      challengeDetected: true
    };
  }
  const dom = new JSDOM(html);
  const document = dom.window.document;
  const bodyText = sanitizeText(document.body?.textContent ?? "", 2000);
  const title =
    nullableText(document.querySelector("[data-testid='product-title']")?.textContent, 180) ??
    nullableText(document.querySelector("h1")?.textContent, 180);
  const price =
    parsePrice(document.querySelector("[data-testid='price-wrap']")?.textContent) ??
    parsePrice(document.querySelector("[itemprop='price']")?.textContent) ??
    parsePrice(bodyText);
  const addButton = Array.from(document.querySelectorAll("button")).find((button) =>
    /add/i.test(sanitizeText(button.textContent ?? "", 60))
  );
  const outOfStock = /out of stock|currently unavailable|not available/i.test(bodyText);
  return {
    title,
    price,
    inStock: !outOfStock,
    addButtonVisible: Boolean(addButton && !outOfStock),
    challengeDetected: false
  };
}
