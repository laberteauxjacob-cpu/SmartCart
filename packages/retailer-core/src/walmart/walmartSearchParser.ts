import type { ProductCandidate } from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { detectChallengeFromHtml } from "./walmartChallengeDetector.js";
import { extractWalmartSearchCandidates, type WalmartSearchParserDiagnostics } from "./walmartSearchExtraction.js";

export interface ParseProductCandidatesOptions {
  requestedItem: string;
  maximumResults?: number;
  pageUrl?: string;
}

export function parseVisibleProductCandidates(
  html: string,
  options: ParseProductCandidatesOptions
): ProductCandidate[] {
  return parseVisibleProductCandidatesWithDiagnostics(html, options).candidates;
}

export function parseVisibleProductCandidatesWithDiagnostics(
  html: string,
  options: ParseProductCandidatesOptions
): { candidates: ProductCandidate[]; diagnostics: WalmartSearchParserDiagnostics } {
  if (detectChallengeFromHtml(html)) {
    const dom = new JSDOM("<!doctype html><html><body></body></html>");
    return extractWalmartSearchCandidates(dom.window.document, searchExtractionOptions(options, "challenge"));
  }
  const dom = new JSDOM(html, {
    url: options.pageUrl ?? "https://www.walmart.com/search",
    pretendToBeVisual: true
  });
  return extractWalmartSearchCandidates(dom.window.document, searchExtractionOptions(options, "search"));
}

function searchExtractionOptions(
  options: ParseProductCandidatesOptions,
  pageType: "search" | "challenge"
) {
  return {
    ...(options.maximumResults !== undefined ? { maximumResults: options.maximumResults } : {}),
    ...(options.pageUrl !== undefined ? { pageUrl: options.pageUrl } : {}),
    pageType
  };
}
