import type { ApprovedCartPlanItem, CartExecutionItemResult } from "@smartcart/contracts";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { diagnosticSummary, firstText, isVisible } from "./walmartSelectors.js";
import { parsePrice, sanitizeText } from "./walmartText.js";
import { canonicalizeWalmartProductUrl, deriveWalmartItemId } from "./walmartUrls.js";
import { waitForStablePage } from "./walmartWaitForStablePage.js";

const writeLocks = new Set<string>();

interface ProductIdentity {
  itemId: string | null;
  canonicalProductUrl: string | null;
  title: string | null;
  sizeText: string | null;
  currentPrice: number | null;
  availability: string | null;
  inStock: boolean;
}

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 2)
  );
}

export function parseCurrentProductIdentity(): ProductIdentity {
  const pageTitle =
    firstText(document, ["[data-testid='product-title']", "h1"], 220) ||
    sanitizeText(document.title, 220);
  const bodyText = sanitizeText(document.body?.textContent ?? "", 3000);
  const canonicalProductUrl = canonicalizeWalmartProductUrl(window.location.href);
  const itemId = canonicalProductUrl ? deriveWalmartItemId(canonicalProductUrl) : null;
  const sizeText =
    firstText(
      document,
      [
        "[data-testid='product-size']",
        "[data-automation-id='product-size']",
        "[data-testid='variant-name']",
        ".product-size"
      ],
      80
    ) || null;
  const currentPrice =
    parsePrice(firstText(document, ["[data-testid='price-wrap']", "[itemprop='price']", ".price"], 120)) ??
    parsePrice(bodyText);
  const outOfStock = /out of stock|currently unavailable|not available/i.test(bodyText);
  const availability =
    firstText(
      document,
      [
        "[data-testid='fulfillment-badge']",
        "[data-automation-id='fulfillment-badge']",
        "[data-testid='availability']"
      ],
      120
    ) || (outOfStock ? "Out of stock" : null);
  return {
    itemId,
    canonicalProductUrl,
    title: pageTitle || null,
    sizeText,
    currentPrice,
    availability,
    inStock: !outOfStock
  };
}

function titleMatch(approvedTitle: string, observedTitle: string | null): boolean {
  if (!observedTitle) {
    return false;
  }
  const approvedTokens = titleTokens(approvedTitle);
  const pageTokens = titleTokens(observedTitle);
  const overlap = Array.from(approvedTokens).filter((token) => pageTokens.has(token));
  return approvedTokens.size > 0 && overlap.length / approvedTokens.size >= 0.45;
}

function compatibleSize(approvedSize: string | null | undefined, observedSize: string | null): boolean {
  if (!approvedSize || !observedSize) {
    return false;
  }
  return sanitizeText(approvedSize, 80).toLowerCase() === sanitizeText(observedSize, 80).toLowerCase();
}

function priceChangedTooMuch(approvedPrice: number | null, observedPrice: number | null): boolean {
  if (approvedPrice === null || observedPrice === null) {
    return false;
  }
  const delta = Math.abs(approvedPrice - observedPrice);
  const allowed = Math.max(0.5, approvedPrice * 0.1);
  return delta > allowed;
}

function identityMismatchReason(item: ApprovedCartPlanItem, observed: ProductIdentity): string | null {
  if (!observed.canonicalProductUrl) {
    return "The product page URL could not be confirmed as a Walmart product URL.";
  }
  const approvedUrl = item.canonicalProductUrl ?? item.productUrl;
  const approvedItemId = item.itemId ?? deriveWalmartItemId(approvedUrl);
  if (approvedItemId && observed.itemId) {
    return approvedItemId === observed.itemId
      ? null
      : `Item ID mismatch. Approved ${approvedItemId}, observed ${observed.itemId}.`;
  }
  if (approvedUrl !== observed.canonicalProductUrl) {
    return "Product URL mismatch and item ID was unavailable.";
  }
  if (!titleMatch(item.title, observed.title)) {
    return "Product title did not strongly match the approved item.";
  }
  if (!compatibleSize(item.sizeText, observed.sizeText)) {
    return "Product size was missing or did not match the approved item.";
  }
  return null;
}

function isExcludedContainer(element: Element): boolean {
  const excluded = element.closest(
    "[data-testid*='carousel' i], [data-testid*='recommend' i], [aria-label*='recommend' i], [aria-label*='sponsored' i], [data-testid*='sponsored' i]"
  );
  if (excluded) {
    return true;
  }
  const section = element.closest("section, aside, [role='region'], [data-testid]");
  const text = sanitizeText(section?.textContent ?? "", 300).toLowerCase();
  return /customers also|similar items|sponsored|related products|recommended|more to consider|search results/.test(
    text
  );
}

function findScopedMainAddButton(): HTMLButtonElement | null | "ambiguous" {
  const purchaseRoots = Array.from(
    document.querySelectorAll(
      "[data-smartcart-main-purchase], [data-testid*='purchase' i], [data-testid*='add-to-cart' i], [data-testid*='fulfillment' i]"
    )
  ).filter((root) => isVisible(root) && !isExcludedContainer(root));
  const roots = purchaseRoots.length > 0 ? purchaseRoots : [document.querySelector("main") ?? document.body];
  const buttons = roots.flatMap((root) =>
    Array.from(root.querySelectorAll("button"))
      .filter((button): button is HTMLButtonElement => button instanceof HTMLButtonElement)
      .filter((button) => {
        const label = sanitizeText(
          `${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""}`,
          120
        );
        return (
          isVisible(button) &&
          /^add\b|add to cart/i.test(label) &&
          !/checkout|buy now|subscribe|recommended/i.test(label) &&
          !isExcludedContainer(button)
        );
      })
  );
  const unique = Array.from(new Set(buttons));
  if (unique.length === 1) {
    return unique[0]!;
  }
  return unique.length > 1 ? "ambiguous" : null;
}

export async function addApprovedItem(
  item: ApprovedCartPlanItem,
  liveWritesEnabled: boolean
): Promise<CartExecutionItemResult> {
  await waitForStablePage();
  if (detectChallenge()) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "A Walmart verification challenge appeared. Complete it manually before retrying."
    };
  }
  const observed = parseCurrentProductIdentity();
  const mismatchReason = identityMismatchReason(item, observed);
  if (mismatchReason) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: `Product identity mismatch before Add. ${mismatchReason}`
    };
  }
  if (!observed.inStock) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: 0,
      status: "failed",
      message: "The approved product appears unavailable."
    };
  }
  if (priceChangedTooMuch(item.unitPrice, observed.currentPrice)) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "The current product price changed enough to require a new approval."
    };
  }
  const addButton = findScopedMainAddButton();
  if (addButton === "ambiguous") {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "More than one plausible main-product Add button was found; no click performed."
    };
  }
  if (!addButton) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: diagnosticSummary("add approved item", "visible Add button")
    };
  }
  if (!liveWritesEnabled) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: 0,
      status: "ready_to_add",
      message: "Ready to add; read-only verification mode is enabled, so no click was performed."
    };
  }
  if (writeLocks.has(item.candidateId)) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "Duplicate Add attempt blocked by SmartCart write lock."
    };
  }
  const observedImmediatelyBeforeClick = parseCurrentProductIdentity();
  const immediateMismatch = identityMismatchReason(item, observedImmediatelyBeforeClick);
  if (immediateMismatch) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: `Product identity changed before Add. ${immediateMismatch}`
    };
  }
  writeLocks.add(item.candidateId);
  addButton.click();
  await waitForStablePage(800, 7000);
  return {
    requestId: item.requestId,
    itemId: item.itemId,
    title: item.title,
    requestedQuantity: item.quantity,
    verifiedQuantity: null,
    status: "added",
    message: "Clicked the visible Add button for the approved item."
  };
}
