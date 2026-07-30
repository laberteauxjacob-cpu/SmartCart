import type { ApprovedCartPlanItem, CartExecutionItemResult } from "@smartcart/contracts";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { diagnosticSummary, firstText, visibleButtonsByText } from "./walmartSelectors.js";
import { sanitizeText } from "./walmartText.js";
import { deriveWalmartItemId } from "./walmartUrls.js";
import { waitForStablePage } from "./walmartWaitForStablePage.js";

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 2)
  );
}

function appearsToMatchApprovedItem(item: ApprovedCartPlanItem): boolean {
  const pageTitle =
    firstText(document, ["[data-testid='product-title']", "h1"], 220) ||
    sanitizeText(document.title, 220);
  const pageItemId = deriveWalmartItemId(window.location.href);
  if (item.itemId && pageItemId && item.itemId === pageItemId) {
    return true;
  }
  const approvedTokens = titleTokens(item.title);
  const pageTokens = titleTokens(pageTitle);
  const overlap = Array.from(approvedTokens).filter((token) => pageTokens.has(token));
  return approvedTokens.size > 0 && overlap.length / approvedTokens.size >= 0.45;
}

export async function addApprovedItem(item: ApprovedCartPlanItem): Promise<CartExecutionItemResult> {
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
  const pageText = sanitizeText(document.body?.textContent ?? "", 2000);
  if (/out of stock|currently unavailable|not available/i.test(pageText)) {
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
  if (!appearsToMatchApprovedItem(item)) {
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "The product page did not appear to match the approved item."
    };
  }
  const addButton = visibleButtonsByText(/^\s*add\b|add to cart/i).find(
    (button) => !/checkout|buy now|subscribe/i.test(sanitizeText(button.textContent ?? "", 80))
  );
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
