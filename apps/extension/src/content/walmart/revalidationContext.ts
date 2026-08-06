import type { RevalidateWalmartCandidateResult } from "@smartcart/contracts";

export function storeVerificationStatusForRevalidation(input: {
  expectedStoreKey: string | null;
  expectedFulfillmentMode: string | null;
  observedStoreKey: string | null;
  observedFulfillmentMode: string;
  selectedStoreConfirmed: boolean;
}): RevalidateWalmartCandidateResult["storeVerificationStatus"] {
  if (!input.expectedStoreKey) {
    return "STORE_NOT_SELECTED";
  }
  if (!input.observedStoreKey || !input.selectedStoreConfirmed) {
    return "STORE_CONTEXT_UNCONFIRMED";
  }
  if (input.observedStoreKey !== input.expectedStoreKey) {
    return "CONFIRMED_DIFFERENT_STORE";
  }
  if (!input.expectedFulfillmentMode || input.observedFulfillmentMode === "unknown") {
    return "STORE_CONTEXT_UNCONFIRMED";
  }
  if (input.observedFulfillmentMode !== input.expectedFulfillmentMode) {
    return "FULFILLMENT_CHANGED";
  }
  return "CONFIRMED_SAME_STORE";
}
