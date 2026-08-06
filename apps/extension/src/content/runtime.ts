import type {
  ApprovedCartPlan,
  ApprovedCartPlanItem,
  ToolCall,
  WalmartStoreSnapshot,
  RevalidateWalmartCandidateResult,
} from "@smartcart/contracts";
import { analyzeCurrentCartPage, getCurrentCartSnapshot } from "./walmart/walmartCartParser.js";
import { reconcileCartQuantities } from "./walmart/walmartCartReconciler.js";
import { detectChallenge } from "./walmart/walmartChallengeDetector.js";
import { detectPageType, getWalmartContext } from "./walmart/walmartPageDetector.js";
import { addApprovedItem, parseCurrentProductIdentity } from "./walmart/walmartProductPage.js";
import {
  analyzeCurrentSearchPage,
  detectNoResultsState,
  getVisibleProductCandidates,
  getVisibleProductCardCount,
} from "./walmart/walmartSearchParser.js";
import { submitWalmartHeaderSearch } from "./walmart/walmartSearchSubmitter.js";
import { waitForStablePage } from "./walmart/walmartWaitForStablePage.js";
import { normalizeWalmartUrl } from "./walmart/walmartUrls.js";

async function executeTool(toolCall: ToolCall, documentId: string): Promise<unknown> {
  await waitForStablePage();
  switch (toolCall.toolName) {
    case "get_walmart_context":
      return getWalmartContext(documentId);
    case "get_visible_product_candidates":
      if (detectPageType() !== "search") {
        return {
          requestedItem: String(toolCall.arguments.requestedItem ?? ""),
          candidates: [],
          challengeDetected: false,
          diagnostic: `PRODUCT_CANDIDATES_SKIPPED_NON_SEARCH_PAGE:${detectPageType()}`,
        };
      }
      return getVisibleProductCandidates(
        String(toolCall.arguments.requestedItem ?? ""),
        Number(toolCall.arguments.maximumResults ?? 8),
      );
    case "get_current_cart_snapshot":
      return getCurrentCartSnapshot();
    case "revalidate_walmart_candidates":
      return revalidateCurrentProductPage(toolCall, documentId);
    case "search_walmart_products":
      return {
        query: String(toolCall.arguments.query ?? ""),
        pageLoaded: true,
        challengeDetected: (await getWalmartContext(documentId)).challengeDetected,
      };
    case "batch_search_walmart_products":
      throw new Error(
        "batch_search_walmart_products is handled by the SmartCart background worker.",
      );
    case "present_cart_proposal":
      throw new Error("present_cart_proposal is handled by the SmartCart UI.");
  }
}

async function revalidateCurrentProductPage(
  toolCall: ToolCall,
  documentId: string,
): Promise<RevalidateWalmartCandidateResult> {
  const request = (toolCall.arguments.request ?? {}) as Record<string, unknown>;
  const candidate = (request.candidate ?? {}) as Record<string, unknown>;
  const observed = parseCurrentProductIdentity();
  const context = await getWalmartContext(documentId);
  const expectedStoreKey =
    typeof request.expectedStoreKey === "string" ? request.expectedStoreKey : null;
  const expectedFulfillmentMode =
    request.expectedFulfillmentMode === "pickup" ||
    request.expectedFulfillmentMode === "delivery" ||
    request.expectedFulfillmentMode === "shipping" ||
    request.expectedFulfillmentMode === "in-store"
      ? request.expectedFulfillmentMode
      : null;
  const observedStoreKey =
    context.storeContext?.normalizedStoreKey ?? context.normalizedStoreKey ?? null;
  const observedFulfillmentMode = context.storeContext?.fulfillmentMode ?? context.fulfillmentMode;
  const storeVerificationStatus = storeVerificationStatusForRevalidation({
    expectedStoreKey,
    expectedFulfillmentMode,
    observedStoreKey,
    observedFulfillmentMode,
    selectedStoreConfirmed: context.storeContext?.selectedStoreConfirmed ?? context.selectedStoreConfirmed,
  });
  const contextConfirmed = storeVerificationStatus === "CONFIRMED_SAME_STORE";
  const expectedItemId = typeof candidate.itemId === "string" ? candidate.itemId : null;
  const observedItemId = observed.itemId;
  const challengeDetected = context.challengeDetected || detectChallenge();
  const itemMatches = Boolean(
    expectedItemId && observedItemId && expectedItemId === observedItemId,
  );
  const requestId = typeof request.requestId === "string" ? request.requestId : "revalidate";
  const manifestId = typeof request.manifestId === "string" ? request.manifestId : null;
  const requirementId =
    typeof request.requirementId === "string" ? request.requirementId : null;
  if (challengeDetected) {
    return {
      requestId,
      manifestId,
      requirementId,
      status: "challenge",
      candidate: null,
      identityVerified: false,
      packageVerified: false,
      priceObserved: false,
      availabilityObserved: false,
      storeVerificationStatus,
      observedStoreKey,
      observedFulfillmentMode,
      contextConfirmed: false,
      challengeDetected: true,
      diagnosticCode: "WALMART_HUMAN_VERIFICATION",
    };
  }
  if (!itemMatches || !observed.canonicalProductUrl) {
    return {
      requestId,
      manifestId,
      requirementId,
      status: "failed",
      candidate: null,
      identityVerified: false,
      packageVerified: false,
      priceObserved: false,
      availabilityObserved: false,
      storeVerificationStatus,
      observedStoreKey,
      observedFulfillmentMode,
      contextConfirmed,
      challengeDetected: false,
      diagnosticCode: "TARGETED_REVALIDATION_IDENTITY_MISMATCH",
    };
  }
  const packageVerified = Boolean(observed.sizeText ?? candidate.sizeText);
  const priceObserved = observed.currentPrice !== null;
  const availabilityObserved = typeof observed.inStock === "boolean";
  const proposalReady = contextConfirmed && packageVerified && priceObserved && availabilityObserved;
  const status =
    proposalReady && observed.inStock
      ? "complete"
      : proposalReady && !observed.inStock
        ? "unavailable"
        : "identity_verified_context_unconfirmed";
  return {
    requestId,
    manifestId,
    requirementId,
    status,
    candidate: {
      candidateId:
        typeof candidate.candidateId === "string" ? candidate.candidateId : requestId,
      itemId: observed.itemId,
      title: observed.title ?? String(candidate.title ?? "Walmart product"),
      brand: typeof candidate.brand === "string" ? candidate.brand : null,
      sizeText: observed.sizeText ?? (typeof candidate.sizeText === "string" ? candidate.sizeText : null),
      currentPrice: observed.currentPrice,
      unitPriceText: null,
      rating: null,
      reviewCount: null,
      sponsored: false,
      inStock: observed.inStock,
      fulfillmentText: observed.availability,
      productUrl: observed.canonicalProductUrl,
      addButtonVisible: false,
    },
    identityVerified: true,
    packageVerified,
    priceObserved,
    availabilityObserved,
    storeVerificationStatus,
    observedStoreKey,
    observedFulfillmentMode,
    contextConfirmed,
    challengeDetected: false,
    diagnosticCode: proposalReady ? null : "TARGETED_REVALIDATION_CONTEXT_UNCONFIRMED",
  };
}

function storeVerificationStatusForRevalidation(input: {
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
  if (
    input.expectedFulfillmentMode &&
    input.observedFulfillmentMode !== "unknown" &&
    input.observedFulfillmentMode !== input.expectedFulfillmentMode
  ) {
    return "FULFILLMENT_CHANGED";
  }
  return "CONFIRMED_SAME_STORE";
}

export async function getSmartCartContentReadyStatus(documentId: string): Promise<{
  ready: true;
  documentNonce: string;
  readyState: DocumentReadyState;
  pageType: ReturnType<typeof detectPageType>;
  currentUrl: string | null;
  challengeDetected: boolean;
  productCardCount: number;
  noResultsVisible: boolean;
}> {
  await waitForStablePage(350, 8000);
  return {
    ready: true,
    documentNonce: documentId,
    readyState: document.readyState,
    pageType: detectPageType(),
    currentUrl: normalizeWalmartUrl(window.location.href),
    challengeDetected: detectChallenge(),
    productCardCount: getVisibleProductCardCount(),
    noResultsVisible: detectNoResultsState(),
  };
}

export function getSmartCartLightweightPageStatus(documentId: string): {
  ready: true;
  documentNonce: string;
  readyState: DocumentReadyState;
  pageType: ReturnType<typeof detectPageType>;
  currentUrl: string | null;
  challengeDetected: boolean;
  productCardCount: number;
  noResultsVisible: boolean;
} {
  return {
    ready: true,
    documentNonce: documentId,
    readyState: document.readyState,
    pageType: detectPageType(),
    currentUrl: normalizeWalmartUrl(window.location.href),
    challengeDetected: detectChallenge(),
    productCardCount: getVisibleProductCardCount(),
    noResultsVisible: detectNoResultsState(),
  };
}

export function getSmartCartPageType(): ReturnType<typeof detectPageType> {
  return detectPageType();
}

export function startSmartCartContentRuntime(documentId: string): void {
  void getSmartCartContentReadyStatus(documentId)
    .then((status) =>
      chrome.runtime.sendMessage({
        type: "SMARTCART_CONTENT_READY_EVENT",
        status,
      }),
    )
    .catch(() => undefined);
}

export async function handleSmartCartContentMessage(
  message: unknown,
  documentId: string,
): Promise<unknown> {
  const typedMessage = message as {
    type?: string;
    query?: unknown;
    navigationIdSuffix?: unknown;
    toolCall?: unknown;
    item?: unknown;
    liveWritesEnabled?: unknown;
    expectedStore?: unknown;
    expectedFinalQuantities?: unknown;
    approvedPlan?: unknown;
  };

  if (typedMessage.type === "SMARTCART_CONTENT_READY") {
    return getSmartCartContentReadyStatus(documentId);
  }
  if (typedMessage.type === "SMARTCART_LIGHTWEIGHT_PAGE_STATUS") {
    return getSmartCartLightweightPageStatus(documentId);
  }
  if (typedMessage.type === "SMARTCART_SUBMIT_WALMART_SEARCH") {
    return submitWalmartHeaderSearch(
      String(typedMessage.query ?? "")
        .trim()
        .slice(0, 120),
    );
  }
  if (typedMessage.type === "SMARTCART_ANALYZE_SEARCH_PAGE") {
    return analyzeCurrentSearchPage(
      documentId,
      typeof typedMessage.navigationIdSuffix === "string" ? typedMessage.navigationIdSuffix : null,
    );
  }
  if (typedMessage.type === "SMARTCART_ANALYZE_CART_PAGE") {
    return analyzeCurrentCartPage(documentId);
  }
  if (typedMessage.type === "SMARTCART_TOOL") {
    return executeTool(typedMessage.toolCall as ToolCall, documentId);
  }
  if (typedMessage.type === "SMARTCART_ADD_APPROVED_ITEM") {
    return addApprovedItem(
      typedMessage.item as ApprovedCartPlanItem,
      Boolean(typedMessage.liveWritesEnabled),
      (typedMessage.expectedStore as WalmartStoreSnapshot | null | undefined) ?? null,
      documentId,
    );
  }
  if (typedMessage.type === "SMARTCART_RECONCILE_CART") {
    return reconcileCartQuantities(
      typedMessage.approvedPlan as ApprovedCartPlan,
      isExpectedQuantityMap(typedMessage.expectedFinalQuantities)
        ? typedMessage.expectedFinalQuantities
        : {},
    );
  }
  if (typedMessage.type === "SMARTCART_CART_SNAPSHOT") {
    return getCurrentCartSnapshot();
  }
  return { error: "Unknown SmartCart content message." };
}

function isExpectedQuantityMap(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== "object") {
    return false;
  }
  return Object.values(value).every(
    (quantity) =>
      typeof quantity === "number" && Number.isInteger(quantity) && quantity >= 0 && quantity <= 99,
  );
}
