import type { ApprovedCartPlan, CartExecutionItemResult } from "@smartcart/contracts";
import { cartLineMatchesApprovedItem } from "@smartcart/retailer-core/walmart-cart-extraction";
import { getCurrentCartSnapshot } from "./walmartCartParser.js";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { waitForStablePage } from "./walmartWaitForStablePage.js";

export async function reconcileCartQuantities(
  plan: ApprovedCartPlan,
  expectedFinalQuantities: Record<string, number> = {}
): Promise<CartExecutionItemResult[]> {
  await waitForStablePage();
  if (detectChallenge()) {
    return plan.items.map((item) => ({
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: null,
      status: "failed",
      message: "A verification challenge appeared before cart quantities could be checked."
    }));
  }
  const snapshot = getCurrentCartSnapshot();
  return plan.items.map((item) => {
    const line = snapshot.items.find((cartItem) => cartLineMatchesApprovedItem(cartItem, item));
    const expectedQuantity = expectedFinalQuantities[item.requestId] ?? item.quantity;
    if (!line) {
      return {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity: 0,
        status: "failed" as const,
        message: "The approved item was not found in the cart snapshot."
      };
    }
    if (line.quantity === expectedQuantity) {
      return {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity: line.quantity,
        status: "added" as const,
        message: "Verified final cart quantity."
      };
    }
    return {
      requestId: item.requestId,
      itemId: item.itemId,
      title: item.title,
      requestedQuantity: item.quantity,
      verifiedQuantity: line.quantity,
      status: "failed" as const,
      message:
        "The item is present, but SmartCart could not safely verify or adjust the final quantity with visible cart controls."
    };
  });
}
