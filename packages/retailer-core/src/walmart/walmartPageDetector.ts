import type { WalmartPageType } from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { detectChallengeFromHtml } from "./walmartChallengeDetector.js";
import { sanitizeText } from "./walmartText.js";

export function detectWalmartPageType(url: string, html: string): WalmartPageType {
  if (detectChallengeFromHtml(html)) {
    return "challenge";
  }
  let parsedUrl: URL | null = null;
  try {
    parsedUrl = new URL(url);
  } catch {
    parsedUrl = null;
  }
  const dom = new JSDOM(html);
  const text = sanitizeText(dom.window.document.body?.textContent ?? "", 2000);
  if (/sign in|log in|enter your email/i.test(text) || parsedUrl?.pathname.includes("/account/login")) {
    return "login";
  }
  if (parsedUrl?.pathname.startsWith("/cart")) {
    return "cart";
  }
  if (parsedUrl?.pathname.includes("/search")) {
    return "search";
  }
  if (parsedUrl?.pathname.includes("/ip/")) {
    return "product";
  }
  if (
    (parsedUrl?.hostname === "www.walmart.com" || parsedUrl?.hostname === "walmart.com") &&
    parsedUrl.pathname === "/"
  ) {
    return "home";
  }
  return "unknown";
}
