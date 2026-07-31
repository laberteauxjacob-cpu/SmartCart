import type { CartSnapshot } from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { detectChallengeFromHtml } from "./walmartChallengeDetector.js";
import { extractWalmartCartSnapshot } from "./walmartCartExtraction.js";

export function parseCartSnapshot(html: string, pageUrl = "https://www.walmart.com/cart"): CartSnapshot {
  const challengeDetected = detectChallengeFromHtml(html);
  if (challengeDetected) {
    return { items: [], subtotal: null, itemCount: 0, challengeDetected: true };
  }

  const dom = new JSDOM(html, { url: pageUrl });
  return extractWalmartCartSnapshot(dom.window.document, { pageUrl }).snapshot;
}
