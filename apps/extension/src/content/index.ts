import type { ApprovedCartPlan, ToolCall } from "@smartcart/contracts";
import { getCurrentCartSnapshot } from "./walmart/walmartCartParser.js";
import { reconcileCartQuantities } from "./walmart/walmartCartReconciler.js";
import { getWalmartContext } from "./walmart/walmartPageDetector.js";
import { addApprovedItem } from "./walmart/walmartProductPage.js";
import { getVisibleProductCandidates } from "./walmart/walmartSearchParser.js";
import { waitForStablePage } from "./walmart/walmartWaitForStablePage.js";

async function executeTool(toolCall: ToolCall): Promise<unknown> {
  await waitForStablePage();
  switch (toolCall.toolName) {
    case "get_walmart_context":
      return getWalmartContext();
    case "get_visible_product_candidates":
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
        challengeDetected: getWalmartContext().challengeDetected
      };
    case "present_cart_proposal":
      throw new Error("present_cart_proposal is handled by the SmartCart UI.");
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void (async () => {
    try {
      if (message?.type === "SMARTCART_TOOL") {
        sendResponse(await executeTool(message.toolCall as ToolCall));
        return;
      }
      if (message?.type === "SMARTCART_ADD_APPROVED_ITEM") {
        sendResponse(await addApprovedItem(message.item, Boolean(message.liveWritesEnabled)));
        return;
      }
      if (message?.type === "SMARTCART_RECONCILE_CART") {
        sendResponse(await reconcileCartQuantities(message.approvedPlan as ApprovedCartPlan));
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
