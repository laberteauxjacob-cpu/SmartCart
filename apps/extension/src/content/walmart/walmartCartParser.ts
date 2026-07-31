import type { CartSnapshot } from "@smartcart/contracts";
import {
  extractWalmartCartSnapshot,
  type WalmartCartParserDiagnostics
} from "@smartcart/retailer-core/walmart-cart-extraction";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { detectPageType } from "./walmartPageDetector.js";
import { detectWalmartStoreContext } from "./walmartStoreContext.js";
import { normalizeWalmartUrl } from "./walmartUrls.js";

export interface CurrentCartPageAnalysis {
  pageType: string;
  currentUrlPath: string | null;
  documentNonce: string;
  cart: {
    itemCount: number;
    subtotal: number | null;
    challengeDetected: boolean;
  };
  diagnostics: WalmartCartParserDiagnostics & {
    selectedFulfillmentMode: string;
    selectedFulfillmentDetectionSource: string;
    selectedStoreText: string | null;
    selectedStoreDetectionSource: string;
    storeContextStatus: "confirmed" | "temporarily_unavailable";
    storeContextDiagnostic: string | null;
    zeroWriteActions: true;
    checkoutInvoked: false;
  };
}

export function getCurrentCartSnapshot(): CartSnapshot {
  if (detectChallenge()) {
    return { items: [], subtotal: null, itemCount: 0, challengeDetected: true };
  }
  return extractWalmartCartSnapshot(document, { pageUrl: window.location.href }).snapshot;
}

export function analyzeCurrentCartPage(documentNonce: string): CurrentCartPageAnalysis {
  const pageType = detectPageType();
  const extraction = detectChallenge()
    ? {
        snapshot: { items: [], subtotal: null, itemCount: 0, challengeDetected: true },
        diagnostics: extractWalmartCartSnapshot(document, { pageUrl: window.location.href }).diagnostics
      }
    : extractWalmartCartSnapshot(document, { pageUrl: window.location.href });
  const store = detectWalmartStoreContext(document, {
    documentNonce,
    observedAt: new Date().toISOString(),
    pageType
  });
  return {
    pageType,
    currentUrlPath: sanitizedCurrentPath(),
    documentNonce: documentNonce.slice(-8),
    cart: {
      itemCount: extraction.snapshot.itemCount,
      subtotal: extraction.snapshot.subtotal,
      challengeDetected: extraction.snapshot.challengeDetected
    },
    diagnostics: {
      ...extraction.diagnostics,
      selectedFulfillmentMode: store.fulfillmentMode,
      selectedFulfillmentDetectionSource: store.fulfillmentMode === "unknown" ? "none" : store.storeDetectionSource,
      selectedStoreText: store.selectedStoreText,
      selectedStoreDetectionSource: store.storeDetectionSource,
      storeContextStatus: store.selectedStoreConfirmed ? "confirmed" : "temporarily_unavailable",
      storeContextDiagnostic: store.diagnostic ?? null,
      zeroWriteActions: true,
      checkoutInvoked: false
    }
  };
}

function sanitizedCurrentPath(): string | null {
  const normalized = normalizeWalmartUrl(window.location.href);
  if (!normalized) {
    return null;
  }
  return new URL(normalized).pathname;
}
