import type { ProductCandidate } from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { detectChallengeFromHtml } from "./walmartChallengeDetector.js";
import {
  nullableText,
  parsePrice,
  parseRating,
  parseReviewCount,
  sanitizeText,
  stableId
} from "./walmartText.js";
import { canonicalizeWalmartProductUrl, deriveWalmartItemId } from "./walmartUrls.js";

function elementText(element: Element | null, maxLength = 180): string {
  return sanitizeText(element?.textContent ?? "", maxLength);
}

function firstText(root: Element, selectors: string[], maxLength = 180): string {
  for (const selector of selectors) {
    const text = elementText(root.querySelector(selector), maxLength);
    if (text) {
      return text;
    }
  }
  return "";
}

function visible(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  const hidden = element.getAttribute("hidden") !== null || element.getAttribute("aria-hidden") === "true";
  const style = element.getAttribute("style") ?? "";
  return !hidden && !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}

function candidateCards(document: Document): Element[] {
  const selectors = ["[data-smartcart-product]", "[data-testid='item-card']", ".product-card", "article"];
  const seen = new Set<Element>();
  const cards: Element[] = [];
  for (const selector of selectors) {
    for (const element of Array.from(document.querySelectorAll(selector))) {
      if (!seen.has(element) && visible(element)) {
        seen.add(element);
        cards.push(element);
      }
    }
  }
  return cards;
}

function coherentProductUrl(root: Element): string | null {
  const urls = Array.from(root.querySelectorAll("a[href*='/ip/']"))
    .map((link) => link.getAttribute("href"))
    .filter((href): href is string => Boolean(href))
    .map((href) => canonicalizeWalmartProductUrl(href))
    .filter((href): href is string => Boolean(href));
  const itemIds = new Set(urls.map((url) => deriveWalmartItemId(url)).filter(Boolean));
  if (urls.length === 0 || itemIds.size > 1) {
    return null;
  }
  const dataItemId = nullableText(root.getAttribute("data-item-id"), 80);
  const derivedItemId = deriveWalmartItemId(urls[0]!);
  if (dataItemId && derivedItemId && dataItemId !== derivedItemId) {
    return null;
  }
  return urls[0]!;
}

export interface ParseProductCandidatesOptions {
  requestedItem: string;
  maximumResults?: number;
  pageUrl?: string;
}

export function parseVisibleProductCandidates(
  html: string,
  options: ParseProductCandidatesOptions
): ProductCandidate[] {
  if (detectChallengeFromHtml(html)) {
    return [];
  }
  const dom = new JSDOM(html, { url: options.pageUrl ?? "https://www.walmart.com/search" });
  const document = dom.window.document;
  const candidates: ProductCandidate[] = [];
  const maximumResults = Math.min(Math.max(options.maximumResults ?? 8, 1), 12);

  for (const card of candidateCards(document)) {
    const title =
      firstText(
        card,
        [
          "[data-automation-id='product-title']",
          "[data-testid='product-title']",
          "a[href*='/ip/'] span",
          "a[href*='/ip/']",
          "h2",
          "h3"
        ],
        180
      ) || nullableText(card.getAttribute("aria-label"), 180);
    const productUrl = coherentProductUrl(card);
    if (!title || !productUrl) {
      continue;
    }
    const allText = elementText(card, 1000);
    const priceText =
      firstText(
        card,
        [
          "[data-automation-id='product-price']",
          "[data-testid='product-price']",
          "[itemprop='price']",
          ".price"
        ],
        80
      ) || allText;
    const ratingText =
      card.querySelector("[aria-label*='out of']")?.getAttribute("aria-label") ??
      firstText(card, ["[data-testid='reviews-and-ratings']", ".rating"], 100);
    const addButton = Array.from(card.querySelectorAll("button")).find((button) =>
      /add/i.test(elementText(button, 60))
    );
    const outOfStock = /out of stock|not available|currently unavailable/i.test(allText);
    const itemId = deriveWalmartItemId(productUrl);
    const candidate: ProductCandidate = {
      candidateId: stableId(`${itemId ?? ""}:${productUrl}`),
      itemId,
      title,
      brand:
        (nullableText(card.getAttribute("data-brand"), 80) ?? firstText(card, [".brand"], 80)) ||
        null,
      sizeText:
        (nullableText(card.getAttribute("data-size"), 80) ?? firstText(card, [".size"], 80)) ||
        null,
      currentPrice: parsePrice(priceText),
      unitPriceText: firstText(
        card,
        ["[data-testid='unit-price']", "[data-automation-id='unit-price']", ".unit-price"],
        80
      ) || null,
      rating: parseRating(ratingText),
      reviewCount: parseReviewCount(allText),
      sponsored: /sponsored/i.test(allText),
      inStock: !outOfStock,
      fulfillmentText:
        firstText(
          card,
          [
            "[data-testid='fulfillment-badge']",
            "[data-automation-id='fulfillment-badge']",
            ".fulfillment"
          ],
          120
        ) || null,
      productUrl,
      addButtonVisible: Boolean(addButton && visible(addButton) && !outOfStock)
    };
    candidates.push(candidate);
    if (candidates.length >= maximumResults) {
      break;
    }
  }

  return candidates;
}
