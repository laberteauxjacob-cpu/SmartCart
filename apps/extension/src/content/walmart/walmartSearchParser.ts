import type { ProductCandidate } from "@smartcart/contracts";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { firstText, isVisible } from "./walmartSelectors.js";
import {
  nullableText,
  parsePrice,
  parseRating,
  parseReviewCount,
  sanitizeText,
  stableId
} from "./walmartText.js";
import { canonicalizeWalmartProductUrl, deriveWalmartItemId } from "./walmartUrls.js";

const CANDIDATE_MAP_KEY = "smartcart:candidateMap";

function candidateCards(): Element[] {
  const selectors = ["[data-smartcart-product]", "[data-testid='item-card']", ".product-card", "article"];
  const seen = new Set<Element>();
  const cards: Element[] = [];
  for (const selector of selectors) {
    for (const element of Array.from(document.querySelectorAll(selector))) {
      if (!seen.has(element) && isVisible(element)) {
        seen.add(element);
        cards.push(element);
      }
    }
  }
  return cards;
}

export function getVisibleProductCardCount(): number {
  return candidateCards().filter((card) => Boolean(coherentProductUrl(card))).length;
}

export function detectNoResultsState(): boolean {
  const text = sanitizeText(document.body?.textContent ?? "", 2500);
  return /no results|we couldn't find|try checking your spelling|0 results/i.test(text);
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

export function getVisibleProductCandidates(
  requestedItem: string,
  maximumResults = 8
): { requestedItem: string; candidates: ProductCandidate[]; challengeDetected: boolean; diagnostic?: string } {
  if (detectChallenge()) {
    return { requestedItem, candidates: [], challengeDetected: true };
  }
  const candidates: ProductCandidate[] = [];
  for (const card of candidateCards()) {
    const title =
      firstText(card, [
        "[data-automation-id='product-title']",
        "[data-testid='product-title']",
        "a[href*='/ip/'] span",
        "a[href*='/ip/']",
        "h2",
        "h3"
      ], 180) || nullableText(card.getAttribute("aria-label"), 180);
    const productUrl = coherentProductUrl(card);
    if (!title || !productUrl) {
      continue;
    }
    const allText = sanitizeText(card.textContent ?? "", 1000);
    const priceText =
      firstText(card, [
        "[data-automation-id='product-price']",
        "[data-testid='product-price']",
        "[itemprop='price']",
        ".price"
      ], 80) || allText;
    const ratingText =
      card.querySelector("[aria-label*='out of']")?.getAttribute("aria-label") ??
      firstText(card, ["[data-testid='reviews-and-ratings']", ".rating"], 100);
    const addButton = Array.from(card.querySelectorAll("button")).find((button) =>
      /add/i.test(sanitizeText(button.textContent ?? "", 60))
    );
    const outOfStock = /out of stock|not available|currently unavailable/i.test(allText);
    const itemId = deriveWalmartItemId(productUrl);
    const brand =
      (nullableText(card.getAttribute("data-brand"), 80) ?? firstText(card, [".brand"], 80)) ||
      null;
    const sizeText =
      (nullableText(card.getAttribute("data-size"), 80) ?? firstText(card, [".size"], 80)) ||
      null;
    candidates.push({
      candidateId: stableId(`${itemId ?? ""}:${productUrl}`),
      itemId,
      title,
      brand,
      sizeText,
      currentPrice: parsePrice(priceText),
      unitPriceText:
        firstText(card, ["[data-testid='unit-price']", "[data-automation-id='unit-price']", ".unit-price"], 80) ||
        null,
      rating: parseRating(ratingText),
      reviewCount: parseReviewCount(allText),
      sponsored: /sponsored/i.test(allText),
      inStock: !outOfStock,
      fulfillmentText:
        firstText(card, ["[data-testid='fulfillment-badge']", "[data-automation-id='fulfillment-badge']", ".fulfillment"], 120) ||
        null,
      productUrl,
      addButtonVisible: Boolean(addButton && isVisible(addButton) && !outOfStock)
    });
    if (candidates.length >= maximumResults) {
      break;
    }
  }
  sessionStorage.setItem(CANDIDATE_MAP_KEY, JSON.stringify(candidates));
  const diagnostic =
    candidates.length === 0
      ? `No visible product candidates found on ${window.location.pathname}.`
      : undefined;
  const output = { requestedItem, candidates, challengeDetected: false };
  return diagnostic ? { ...output, diagnostic } : output;
}
