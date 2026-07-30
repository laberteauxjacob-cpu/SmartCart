import type { RetailerContext, WalmartPageType } from "@smartcart/contracts";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { firstText } from "./walmartSelectors.js";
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

export function getWalmartContext(): RetailerContext {
  const selectedStoreText =
    firstText(document, [
      "[data-automation-id='store-button']",
      "[data-testid='store-selector']",
      "button[aria-label*='store' i]",
      "button[aria-label*='pickup' i]"
    ], 120) || null;
  const text = sanitizeText(document.body?.textContent ?? "", 2500);
  return {
    isWalmart: window.location.hostname === "www.walmart.com",
    pageType: detectPageType(),
    selectedStoreText,
    signedInHint: !/sign in to your account|enter your email/i.test(text),
    challengeDetected: detectChallenge(),
    currentUrl: normalizeWalmartUrl(window.location.href)
  };
}
