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
  if (window.location.hostname === "www.walmart.com" && path === "/") {
    return "home";
  }
  return "unknown";
}

export async function getWalmartContext(): Promise<RetailerContext> {
  const storeContext = await waitForWalmartStoreContext();
  const text = sanitizeText(document.body?.textContent ?? "", 2500);
  return {
    isWalmart: window.location.hostname === "www.walmart.com",
    pageType: detectPageType(),
    fulfillmentMode: storeContext.fulfillmentMode,
    selectedStoreText: storeContext.selectedStoreText,
    selectedStoreConfirmed: storeContext.selectedStoreConfirmed,
    storeDetectionSource: storeContext.storeDetectionSource,
    signedInHint: !/sign in to your account|enter your email/i.test(text),
    challengeDetected: detectChallenge(),
    currentUrl: normalizeWalmartUrl(window.location.href),
    ...(storeContext.diagnostic ? { diagnostic: storeContext.diagnostic } : {})
  };
}
