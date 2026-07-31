import type { RetailerContext, WalmartPageType } from "@smartcart/contracts";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { waitForWalmartStoreContext } from "./walmartStoreContext.js";
import { sanitizeText } from "./walmartText.js";
import { normalizeWalmartUrl } from "./walmartUrls.js";

export function detectPageType(): WalmartPageType {
  if (detectChallenge()) {
    return "challenge";
  }
  const text = sanitizeText(document.body?.textContent ?? "", 2500);
  const path = window.location.pathname;
  if (/sign in|log in|enter your email/i.test(text) || path.includes("/account/login")) {
    return "login";
  }
  if (path.startsWith("/cart")) {
    return "cart";
  }
  if (path.includes("/search")) {
    return "search";
  }
  if (path.includes("/ip/")) {
    return "product";
  }
  if (isWalmartHostname(window.location.hostname) && path === "/") {
    return "home";
  }
  return "unknown";
}

export async function getWalmartContext(documentNonce: string | null = null): Promise<RetailerContext> {
  const pageType = detectPageType();
  const storeContext = await waitForWalmartStoreContext(4500, 150, documentNonce, pageType);
  const text = sanitizeText(document.body?.textContent ?? "", 2500);
  return {
    isWalmart: isWalmartHostname(window.location.hostname),
    pageType,
    fulfillmentMode: storeContext.fulfillmentMode,
    selectedStoreText: storeContext.selectedStoreText,
    selectedStoreConfirmed: storeContext.selectedStoreConfirmed,
    storeDetectionSource: storeContext.storeDetectionSource,
    normalizedStoreKey: storeContext.normalizedStoreKey,
    visibleStoreId: storeContext.visibleStoreId,
    storeContext: storeContext.storeContext,
    documentNonce,
    signedInHint: !/sign in to your account|enter your email/i.test(text),
    challengeDetected: detectChallenge(),
    currentUrl: normalizeWalmartUrl(window.location.href),
    ...(storeContext.diagnostic ? { diagnostic: storeContext.diagnostic } : {})
  };
}

function isWalmartHostname(hostname: string): boolean {
  return hostname === "www.walmart.com" || hostname === "walmart.com";
}
