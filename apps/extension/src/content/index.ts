import type { ApprovedCartPlan, ToolCall } from "@smartcart/contracts";
import { analyzeCurrentCartPage, getCurrentCartSnapshot } from "./walmart/walmartCartParser.js";
import { reconcileCartQuantities } from "./walmart/walmartCartReconciler.js";
import { detectChallenge } from "./walmart/walmartChallengeDetector.js";
import { detectPageType, getWalmartContext } from "./walmart/walmartPageDetector.js";
import { addApprovedItem } from "./walmart/walmartProductPage.js";
import {
  analyzeCurrentSearchPage,
  detectNoResultsState,
  getVisibleProductCandidates,
  getVisibleProductCardCount
} from "./walmart/walmartSearchParser.js";
import { submitWalmartHeaderSearch } from "./walmart/walmartSearchSubmitter.js";
import { waitForStablePage } from "./walmart/walmartWaitForStablePage.js";
import { normalizeWalmartUrl } from "./walmart/walmartUrls.js";

const CONTENT_DOCUMENT_NONCE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

async function executeTool(toolCall: ToolCall): Promise<unknown> {
  await waitForStablePage();
  switch (toolCall.toolName) {
    case "get_walmart_context":
      return getWalmartContext(CONTENT_DOCUMENT_NONCE);
    case "get_visible_product_candidates":
      if (detectPageType() !== "search") {
        return {
          requestedItem: String(toolCall.arguments.requestedItem ?? ""),
          candidates: [],
          challengeDetected: false,
          diagnostic: `PRODUCT_CANDIDATES_SKIPPED_NON_SEARCH_PAGE:${detectPageType()}`
        };
      }
      return getVisibleProductCandidates(
        String(toolCall.arguments.requestedItem ?? ""),
        Number(toolCall.arguments.maximumResults ?? 8)
      );
    case "get_current_cart_snapshot":
      return getCurrentCartSnapshot();
    case "search_walmart_products":
      return {
        query: String(toolCall.arguments.query ?? ""),
        pageLoaded: true,
        challengeDetected: (await getWalmartContext(CONTENT_DOCUMENT_NONCE)).challengeDetected
      };
    case "present_cart_proposal":
      throw new Error("present_cart_proposal is handled by the SmartCart UI.");
  }
}

async function contentReadyStatus(): Promise<{
  ready: true;
  documentNonce: string;
  readyState: DocumentReadyState;
  pageType: string;
  currentUrl: string | null;
  challengeDetected: boolean;
  productCardCount: number;
  noResultsVisible: boolean;
}> {
  await waitForStablePage(350, 8000);
  return {
    ready: true,
    documentNonce: CONTENT_DOCUMENT_NONCE,
    readyState: document.readyState,
    pageType: detectPageType(),
    currentUrl: normalizeWalmartUrl(window.location.href),
    challengeDetected: detectChallenge(),
    productCardCount: getVisibleProductCardCount(),
    noResultsVisible: detectNoResultsState()
  };
}

void contentReadyStatus()
  .then((status) =>
    chrome.runtime.sendMessage({
      type: "SMARTCART_CONTENT_READY_EVENT",
      status
    })
  )
  .catch(() => undefined);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void (async () => {
    try {
      if (message?.type === "SMARTCART_CONTENT_READY") {
        sendResponse(await contentReadyStatus());
        return;
      }
      if (message?.type === "SMARTCART_SUBMIT_WALMART_SEARCH") {
        sendResponse(submitWalmartHeaderSearch(String(message.query ?? "").trim().slice(0, 120)));
        return;
      }
      if (message?.type === "SMARTCART_ANALYZE_SEARCH_PAGE") {
        sendResponse(
          analyzeCurrentSearchPage(
            CONTENT_DOCUMENT_NONCE,
            typeof message.navigationIdSuffix === "string" ? message.navigationIdSuffix : null
          )
        );
        return;
      }
      if (message?.type === "SMARTCART_ANALYZE_CART_PAGE") {
        sendResponse(analyzeCurrentCartPage(CONTENT_DOCUMENT_NONCE));
        return;
      }
      if (message?.type === "SMARTCART_TOOL") {
        sendResponse(await executeTool(message.toolCall as ToolCall));
        return;
      }
      if (message?.type === "SMARTCART_ADD_APPROVED_ITEM") {
        sendResponse(
          await addApprovedItem(
            message.item,
            Boolean(message.liveWritesEnabled),
            message.expectedStore ?? null,
            CONTENT_DOCUMENT_NONCE
          )
        );
        return;
      }
      if (message?.type === "SMARTCART_RECONCILE_CART") {
        sendResponse(
          await reconcileCartQuantities(
            message.approvedPlan as ApprovedCartPlan,
            isExpectedQuantityMap(message.expectedFinalQuantities) ? message.expectedFinalQuantities : {}
          )
        );
        return;
      }
      if (message?.type === "SMARTCART_CART_SNAPSHOT") {
        sendResponse(getCurrentCartSnapshot());
        return;
      }
      sendResponse({ error: "Unknown SmartCart content message." });
    } catch (error) {
      sendResponse({ error: error instanceof Error ? error.message : "Unknown content script error." });
    }
  })();
  return true;
});

function isExpectedQuantityMap(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== "object") {
    return false;
  }
  return Object.values(value).every(
    (quantity) => typeof quantity === "number" && Number.isInteger(quantity) && quantity >= 0 && quantity <= 99
  );
}
