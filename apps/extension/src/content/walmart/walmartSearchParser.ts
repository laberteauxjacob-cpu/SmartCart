import type { GetVisibleProductCandidatesOutput } from "@smartcart/contracts";
import {
  countCoherentWalmartProductCards,
  extractWalmartSearchCandidates,
  type WalmartSearchParserDiagnostics
} from "@smartcart/retailer-core/walmart-search-extraction";
import { detectChallenge } from "./walmartChallengeDetector.js";
import { detectPageType } from "./walmartPageDetector.js";
import { sanitizeText } from "./walmartText.js";
import { normalizeWalmartUrl } from "./walmartUrls.js";

const CANDIDATE_MAP_KEY = "smartcart:candidateMap";

export interface CurrentSearchPageAnalysis {
  pageType: string;
  currentUrl: string | null;
  documentNonce: string;
  navigationIdSuffix: string | null;
  diagnostics: WalmartSearchParserDiagnostics;
}

export function getVisibleProductCardCount(): number {
  return countCoherentWalmartProductCards(document);
}

export function detectNoResultsState(): boolean {
  const text = sanitizeText(document.body?.textContent ?? "", 2500);
  return /no results|we couldn't find|try checking your spelling|0 results/i.test(text);
}

export async function getVisibleProductCandidates(
  requestedItem: string,
  maximumResults = 8
): Promise<GetVisibleProductCandidatesOutput> {
  if (detectChallenge()) {
    return { requestedItem, candidates: [], challengeDetected: true };
  }
  const result = await waitForCandidateExtraction(maximumResults);
  window.sessionStorage.setItem(CANDIDATE_MAP_KEY, JSON.stringify(result.candidates));

  const output = {
    requestedItem,
    candidates: result.candidates,
    challengeDetected: false
  };
  if (result.candidates.length > 0) {
    return output;
  }
  const diagnostic =
    result.diagnostics.ipLinksFound > 0
      ? "Walmart loaded product results, but SmartCart couldn't read the current product-card layout. No cart changes were made."
      : `No coherent Walmart product candidates found on ${window.location.pathname}. No cart changes were made.`;
  return { ...output, diagnostic };
}

export function analyzeCurrentSearchPage(
  documentNonce: string,
  navigationIdSuffix: string | null
): CurrentSearchPageAnalysis {
  const result = extractWalmartSearchCandidates(document, {
    maximumResults: 12,
    pageUrl: window.location.href,
    pageType: detectPageType(),
    noResultsVisible: detectNoResultsState()
  });
  return {
    pageType: detectPageType(),
    currentUrl: normalizeWalmartUrl(window.location.href),
    documentNonce: documentNonce.slice(-8),
    navigationIdSuffix,
    diagnostics: result.diagnostics
  };
}

async function waitForCandidateExtraction(
  maximumResults: number,
  timeoutMs = 4500,
  pollMs = 180
): Promise<ReturnType<typeof extractWalmartSearchCandidates>> {
  const startedAt = Date.now();
  let latest = extract();
  if (latest.candidates.length > 0 || latest.diagnostics.finalParserStatus === "no_results") {
    return latest;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    let pollTimer = window.setTimeout(check, pollMs);
    const timeoutTimer = window.setTimeout(doneNow, timeoutMs);
    const observer = new MutationObserver(check);

    function doneNow() {
      if (done) {
        return;
      }
      done = true;
      window.clearTimeout(pollTimer);
      window.clearTimeout(timeoutTimer);
      observer.disconnect();
      resolve();
    }

    function check() {
      latest = extract();
      if (
        latest.candidates.length > 0 ||
        latest.diagnostics.finalParserStatus === "no_results" ||
        Date.now() - startedAt >= timeoutMs
      ) {
        doneNow();
        return;
      }
      window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(check, pollMs);
    }

    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  });

  return latest;

  function extract() {
    return extractWalmartSearchCandidates(document, {
      maximumResults,
      pageUrl: window.location.href,
      pageType: detectPageType(),
      noResultsVisible: detectNoResultsState()
    });
  }
}
