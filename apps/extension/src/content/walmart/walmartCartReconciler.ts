import type { ApprovedCartPlan, CartExecutionItemResult } from "@smartcart/contracts";
import { getCurrentCartSnapshot } from "./walmartCartParser.js";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { waitForStablePage } from "./walmartWaitForStablePage.js";

export async function reconcileCartQuantities(plan: ApprovedCartPlan): Promise<CartExecutionItemResult[]> {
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
    const line = snapshot.items.find(
      (cartItem) =>
        (item.itemId && cartItem.itemId === item.itemId) ||
        cartItem.productUrl === item.productUrl ||
        cartItem.title.toLowerCase().includes(item.title.toLowerCase().slice(0, 24))
    );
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
    if (line.quantity === item.quantity) {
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
