import type {
  RetailerContext,
  SearchStatus,
  WalmartPageType
} from "@smartcart/contracts";

export type WalmartSearchMethod = "visible-search-box" | "direct-url-fallback" | "none";

export interface ContentReadySnapshot {
  ready: boolean;
  documentNonce: string | null;
  pageType: WalmartPageType;
  currentUrl: string | null;
  challengeDetected: boolean;
  productCardCount: number;
  noResultsVisible: boolean;
}

export interface WalmartSearchAttempt {
  tabId: number;
  navigationId: string;
  query: string;
  startingUrl: string | null;
  startingPageType: WalmartPageType;
  context: Pick<
    RetailerContext,
    | "fulfillmentMode"
    | "selectedStoreText"
    | "storeDetectionSource"
    | "normalizedStoreKey"
    | "visibleStoreId"
    | "storeContext"
  >;
}

export interface WalmartSearchLanding {
  url: string | null;
  pageType: WalmartPageType;
  contentScriptReady: boolean;
  challengeDetected: boolean;
  productCardCount: number;
  noResultsVisible: boolean;
}

export function sanitizeSearchQuery(query: unknown): string {
  return String(query ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
}

export function makeNavigationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function suffixId(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return String(value).slice(-8);
}

export function normalizeWalmartUrlForDiagnostics(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const url = new URL(rawUrl);
    url.hash = "";
    if (url.protocol !== "https:" || (url.hostname !== "www.walmart.com" && url.hostname !== "walmart.com")) {
      return null;
    }
    url.hostname = "www.walmart.com";
    return url.toString();
  } catch {
    return null;
  }
}

export function buildWalmartSearchUrl(query: string): string {
  const url = new URL("https://www.walmart.com/search");
  url.searchParams.set("q", sanitizeSearchQuery(query));
  return url.toString();
}

export function inferWalmartPageTypeFromUrl(rawUrl: string | null | undefined): WalmartPageType {
  const normalized = normalizeWalmartUrlForDiagnostics(rawUrl);
  if (!normalized) {
    return "unknown";
  }
  const url = new URL(normalized);
  if (url.pathname.startsWith("/cart")) {
    return "cart";
  }
  if (url.pathname.includes("/search")) {
    return "search";
  }
  if (url.pathname.includes("/ip/")) {
    return "product";
  }
  if (url.pathname === "/") {
    return "home";
  }
  return "unknown";
}

export function isWalmartHomeUrl(rawUrl: string | null | undefined): boolean {
  return inferWalmartPageTypeFromUrl(rawUrl) === "home";
}

export function queryRepresentedInUrl(rawUrl: string | null | undefined, query: string): boolean {
  const normalized = normalizeWalmartUrlForDiagnostics(rawUrl);
  if (!normalized) {
    return false;
  }
  const url = new URL(normalized);
  const expected = normalizeQuery(query);
  const candidates = [
    url.searchParams.get("q"),
    url.searchParams.get("query"),
    url.pathname.includes("/search/") ? decodeURIComponent(url.pathname.split("/search/")[1] ?? "") : null
  ].filter((value): value is string => Boolean(value));
  if (candidates.length === 0) {
    return url.pathname.includes("/search");
  }
  return candidates.some((value) => normalizeQuery(value).includes(expected));
}

export function isUsableSearchLanding(landing: WalmartSearchLanding, query: string): boolean {
  if (!landing.contentScriptReady || landing.challengeDetected) {
    return false;
  }
  if (landing.pageType !== "search") {
    return false;
  }
  if (landing.url && !queryRepresentedInUrl(landing.url, query)) {
    return false;
  }
  return landing.productCardCount > 0 || landing.noResultsVisible || inferWalmartPageTypeFromUrl(landing.url) === "search";
}

export function isSearchRedirectedToHome(landing: WalmartSearchLanding): boolean {
  return landing.contentScriptReady && landing.pageType === "home" && isWalmartHomeUrl(landing.url);
}

export function contentReadyMatchesCurrentTab(
  ready: ContentReadySnapshot | null,
  tabUrl: string | null,
  startingUrl: string | null,
  startingDocumentNonce: string | null
): boolean {
  if (!ready?.ready) {
    return false;
  }
  const readyUrl = normalizeWalmartUrlForDiagnostics(ready.currentUrl);
  const normalizedTabUrl = normalizeWalmartUrlForDiagnostics(tabUrl);
  if (readyUrl && normalizedTabUrl && readyUrl !== normalizedTabUrl) {
    return false;
  }
  return (
    startingUrl === null ||
    normalizedTabUrl !== startingUrl ||
    ready.documentNonce !== startingDocumentNonce
  );
}

export function shouldReadVisibleProductCandidates(
  ready: Pick<ContentReadySnapshot, "ready" | "pageType"> | null
): boolean {
  return Boolean(ready?.ready && ready.pageType === "search");
}

export function makeSearchStatus(
  attempt: WalmartSearchAttempt,
  landing: WalmartSearchLanding,
  method: WalmartSearchMethod,
  code?: SearchStatus["code"],
  diagnostic?: string
): SearchStatus {
  const diagnostics = {
    tabIdSuffix: suffixId(attempt.tabId),
    navigationIdSuffix: suffixId(attempt.navigationId),
    startingPageType: attempt.startingPageType,
    startingUrl: attempt.startingUrl,
    fulfillmentMode: attempt.context.fulfillmentMode,
    selectedStoreText: attempt.context.selectedStoreText,
    storeDetectionSource: attempt.context.storeDetectionSource,
    normalizedStoreKey: attempt.context.normalizedStoreKey ?? null,
    visibleStoreId: attempt.context.visibleStoreId ?? null,
    storeContext: attempt.context.storeContext ?? null,
    requestedQuery: attempt.query,
    searchMethod: method,
    resultingPageType: landing.pageType,
    resultingUrl: landing.url,
    contentScriptReady: landing.contentScriptReady,
    productCardCount: landing.productCardCount,
    finalErrorCode: code ?? null
  };
  return {
    query: attempt.query,
    pageLoaded: landing.contentScriptReady && !code,
    challengeDetected: landing.challengeDetected,
    startingPageType: attempt.startingPageType,
    resultingPageType: landing.pageType,
    startingUrl: attempt.startingUrl,
    resultingUrl: landing.url,
    fulfillmentMode: attempt.context.fulfillmentMode,
    selectedStoreText: attempt.context.selectedStoreText,
    storeDetectionSource: attempt.context.storeDetectionSource,
    normalizedStoreKey: attempt.context.normalizedStoreKey ?? null,
    visibleStoreId: attempt.context.visibleStoreId ?? null,
    storeContext: attempt.context.storeContext ?? null,
    searchMethod: method,
    contentScriptReady: landing.contentScriptReady,
    productCardCount: landing.productCardCount,
    ...(code ? { code } : {}),
    ...(diagnostic ? { diagnostic } : {}),
    diagnostics
  };
}

function normalizeQuery(query: string): string {
  return query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
