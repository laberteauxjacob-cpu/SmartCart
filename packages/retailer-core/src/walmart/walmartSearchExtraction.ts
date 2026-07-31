import type { ProductCandidate } from "@smartcart/contracts";

export type SearchCandidateRejectionReason =
  | "no coherent card root"
  | "missing title"
  | "missing price"
  | "missing canonical URL"
  | "conflicting product identities"
  | "invalid product URL"
  | "invalid item identity"
  | "not visibly rendered"
  | "parser timeout";

export interface SearchCandidateDiagnosticSample {
  title: string | null;
  canonicalProductPath: string | null;
  itemId: string | null;
  parsedPrice: number | null;
  sponsored: boolean;
  rawIpLinkCount: number;
  uniqueCanonicalIdentitiesInRoot: number;
  cardRootDiscoveryStrategy: string;
  accepted: boolean;
  rejectionReason: SearchCandidateRejectionReason | null;
}

export interface WalmartSearchParserDiagnostics {
  ipLinksFound: number;
  uniqueCanonicalProductIdentities: number;
  possibleCardRoots: number;
  cardRootsWithTitles: number;
  cardRootsWithPlausiblePrices: number;
  acceptedCandidateCount: number;
  rejectedCandidateCount: number;
  currentLayoutHint: "desktop" | "narrow" | "unknown";
  finalParserStatus: "accepted_candidates" | "visible_results_unparsed" | "no_product_links" | "no_results" | "not_search_page";
  rejectionCounts: Record<SearchCandidateRejectionReason, number>;
  samples: SearchCandidateDiagnosticSample[];
}

export interface WalmartSearchExtractionResult {
  candidates: ProductCandidate[];
  diagnostics: WalmartSearchParserDiagnostics;
}

export interface WalmartSearchExtractionOptions {
  maximumResults?: number;
  pageUrl?: string;
  pageType?: "home" | "search" | "product" | "cart" | "login" | "challenge" | "unknown";
  noResultsVisible?: boolean;
}

interface ProductLinkInfo {
  element: HTMLAnchorElement;
  rawHref: string;
  canonicalUrl: string;
  itemId: string | null;
  identityKey: string;
  titleText: string;
}

interface CandidateDraft {
  identityKey: string;
  itemId: string;
  productUrl: string;
  links: ProductLinkInfo[];
}

const REJECTION_REASONS: SearchCandidateRejectionReason[] = [
  "no coherent card root",
  "missing title",
  "missing price",
  "missing canonical URL",
  "conflicting product identities",
  "invalid product URL",
  "invalid item identity",
  "not visibly rendered",
  "parser timeout"
];

const CARD_ROOT_SELECTOR = [
  "[data-smartcart-product]",
  "[data-testid='item-card']",
  "[data-testid*='item-card' i]",
  "[data-testid*='product' i]",
  "[data-automation-id*='product' i]",
  "article",
  "li",
  "[role='listitem']",
  "[role='group']",
  "section",
  "div"
].join(",");

const TITLE_SELECTORS = [
  "[data-automation-id='product-title']",
  "[data-testid='product-title']",
  "[data-testid*='product-title' i]",
  "[class*='product-title' i]",
  "h2",
  "h3"
];

const PRICE_SELECTORS = [
  "[data-automation-id='product-price']",
  "[data-testid='product-price']",
  "[data-testid*='price' i]",
  "[aria-label*='current price' i]",
  "[aria-label*='now' i]",
  "[itemprop='price']",
  "[class*='price' i]"
];

const UNIT_PRICE_SELECTORS = [
  "[data-testid='unit-price']",
  "[data-automation-id='unit-price']",
  "[class*='unit-price' i]",
  "[aria-label*='per ' i]"
];

const NOISE_LINE_PATTERN =
  /^(?:sponsored|add|add to cart|subscribe|save with|current price|now|pickup|delivery|shipping|out of stock|options|shop now)$/i;
const PRICE_CONTEXT_PATTERN = /\b(?:current price|now|price|was|list price)\b/i;
const UNIT_PRICE_PATTERN = /\b(?:\/|per|each|ea|oz|lb|count|ct|fl oz|unit|cents)\b/i;
const RATING_OR_REVIEW_PATTERN = /\b(?:stars?|ratings?|reviews?|out of 5)\b/i;
const FULFILLMENT_PATTERN = /\b(?:pickup|delivery|shipping|tomorrow|today|arrives|available)\b/i;

export function extractWalmartSearchCandidates(
  root: ParentNode,
  options: WalmartSearchExtractionOptions = {}
): WalmartSearchExtractionResult {
  const maximumResults = clampInteger(options.maximumResults ?? 8, 1, 12);
  const diagnostics = emptyDiagnostics(root, options);
  if (options.pageType && options.pageType !== "search") {
    diagnostics.finalParserStatus = "not_search_page";
    return { candidates: [], diagnostics };
  }
  if (options.noResultsVisible) {
    diagnostics.finalParserStatus = "no_results";
  }

  const links = collectProductLinks(root, options.pageUrl);
  diagnostics.ipLinksFound = links.length;
  const linksByIdentity = groupLinksByIdentity(links);
  diagnostics.uniqueCanonicalProductIdentities = linksByIdentity.size;
  if (links.length === 0 && diagnostics.finalParserStatus !== "no_results") {
    diagnostics.finalParserStatus = "no_product_links";
  }

  const acceptedCandidates: Array<{ candidate: ProductCandidate; rootOrder: number }> = [];

  for (const [identityKey, identityLinks] of linksByIdentity) {
    const draft = makeCandidateDraft(identityKey, identityLinks);
    const analysis = analyzeCandidateDraft(draft);
    diagnostics.rejectedCandidateCount += analysis.accepted ? 0 : 1;
    if (analysis.rejectionReason) {
      diagnostics.rejectionCounts[analysis.rejectionReason] += 1;
    }
    diagnostics.possibleCardRoots += analysis.possibleCardRootCount;
    diagnostics.cardRootsWithTitles += analysis.rootsWithTitleCount;
    diagnostics.cardRootsWithPlausiblePrices += analysis.rootsWithPriceCount;
    if (diagnostics.samples.length < 10) {
      diagnostics.samples.push(analysis.sample);
    }

    if (analysis.candidate) {
      acceptedCandidates.push({ candidate: analysis.candidate, rootOrder: analysis.rootOrder });
    }
  }

  const candidates: ProductCandidate[] = [];
  const seenCandidateIds = new Set<string>();
  for (const accepted of acceptedCandidates.sort((left, right) => left.rootOrder - right.rootOrder)) {
    if (seenCandidateIds.has(accepted.candidate.candidateId)) {
      continue;
    }
    candidates.push(accepted.candidate);
    seenCandidateIds.add(accepted.candidate.candidateId);
    if (candidates.length >= maximumResults) {
      break;
    }
  }

  diagnostics.acceptedCandidateCount = candidates.length;
  if (candidates.length > 0) {
    diagnostics.finalParserStatus = "accepted_candidates";
  } else if (links.length > 0 && diagnostics.finalParserStatus !== "no_results") {
    diagnostics.finalParserStatus = "visible_results_unparsed";
  }
  return { candidates, diagnostics };
}

export function countCoherentWalmartProductCards(root: ParentNode): number {
  return extractWalmartSearchCandidates(root, { maximumResults: 12 }).candidates.length;
}

function analyzeCandidateDraft(draft: CandidateDraft): {
  accepted: boolean;
  candidate: ProductCandidate | null;
  rejectionReason: SearchCandidateRejectionReason | null;
  possibleCardRootCount: number;
  rootsWithTitleCount: number;
  rootsWithPriceCount: number;
  sample: SearchCandidateDiagnosticSample;
  rootOrder: number;
} {
  const roots = candidateRootOptions(draft);
  let rootsWithTitleCount = 0;
  let rootsWithPriceCount = 0;
  let bestSample = makeSample(draft, null, "none", null, null, false, "no coherent card root");

  for (const root of roots) {
    const uniqueIdentities = uniqueIdentitiesInRoot(root);
    const strategy = rootDiscoveryStrategy(root);
    const productUrl = chooseCanonicalProductUrl(draft, root);
    const itemId = draft.itemId;
    const title = extractProductTitle(root, draft.links);
    const price = extractCurrentPrice(root);
    if (title) {
      rootsWithTitleCount += 1;
    }
    if (price !== null) {
      rootsWithPriceCount += 1;
    }
    bestSample = makeSample(draft, root, strategy, title, price, false, null);

    if (!isElementRendered(root)) {
      bestSample.rejectionReason = "not visibly rendered";
      continue;
    }
    if (rootHasConflictingDataItem(root, itemId) || uniqueIdentities.size > 1) {
      bestSample.rejectionReason = "conflicting product identities";
      continue;
    }
    if (!productUrl) {
      bestSample.rejectionReason = "missing canonical URL";
      continue;
    }
    if (!itemId) {
      bestSample.rejectionReason = "invalid item identity";
      continue;
    }
    if (!title) {
      bestSample.rejectionReason = "missing title";
      continue;
    }
    if (price === null) {
      bestSample.rejectionReason = "missing price";
      continue;
    }

    const allText = visibleText(root, 1200);
    const outOfStock = /out of stock|not available|currently unavailable/i.test(allText);
    const candidate: ProductCandidate = {
      candidateId: stableId(`${itemId}:${productUrl}`),
      itemId,
      title,
      brand: textOrNull(root.getAttribute("data-brand"), 80) ?? firstText(root, [".brand"], 80),
      sizeText: textOrNull(root.getAttribute("data-size"), 80) ?? firstText(root, [".size"], 80),
      currentPrice: price,
      unitPriceText: extractUnitPriceText(root),
      rating: parseRating(allText),
      reviewCount: parseReviewCount(allText),
      sponsored: /sponsored/i.test(allText),
      inStock: !outOfStock,
      fulfillmentText: extractFulfillmentText(root),
      productUrl,
      addButtonVisible: hasAddButton(root) && !outOfStock
    };
    return {
      accepted: true,
      candidate,
      rejectionReason: null,
      possibleCardRootCount: roots.length,
      rootsWithTitleCount,
      rootsWithPriceCount,
      rootOrder: documentOrder(root),
      sample: {
        ...makeSample(draft, root, strategy, title, price, true, null),
        sponsored: candidate.sponsored
      }
    };
  }

  return {
    accepted: false,
    candidate: null,
    rejectionReason: bestSample.rejectionReason ?? "no coherent card root",
    possibleCardRootCount: roots.length,
    rootsWithTitleCount,
    rootsWithPriceCount,
    rootOrder: Number.MAX_SAFE_INTEGER,
    sample: bestSample
  };
}

function collectProductLinks(root: ParentNode, pageUrl?: string): ProductLinkInfo[] {
  const links: ProductLinkInfo[] = [];
  for (const element of Array.from(root.querySelectorAll("a[href*='/ip/']"))) {
    if (element.tagName.toLowerCase() !== "a") {
      continue;
    }
    if (hasHiddenAncestor(element)) {
      continue;
    }
    const rawHref = element.getAttribute("href") ?? "";
    const canonicalUrl = canonicalizeWalmartProductUrl(rawHref, pageUrl);
    if (!canonicalUrl) {
      continue;
    }
    const itemId = deriveWalmartItemId(canonicalUrl);
    if (!itemId) {
      continue;
    }
    links.push({
      element: element as HTMLAnchorElement,
      rawHref,
      canonicalUrl,
      itemId,
      identityKey: itemId,
      titleText: cleanTitleText(accessibleText(element, 220))
    });
  }
  return links;
}

function groupLinksByIdentity(links: ProductLinkInfo[]): Map<string, ProductLinkInfo[]> {
  const grouped = new Map<string, ProductLinkInfo[]>();
  for (const link of links) {
    const current = grouped.get(link.identityKey) ?? [];
    current.push(link);
    grouped.set(link.identityKey, current);
  }
  return grouped;
}

function makeCandidateDraft(identityKey: string, links: ProductLinkInfo[]): CandidateDraft {
  const itemId = links.find((link) => link.itemId)?.itemId ?? "";
  const productUrl = [...new Set(links.map((link) => link.canonicalUrl))].sort()[0] ?? "";
  return { identityKey, itemId, productUrl, links };
}

function candidateRootOptions(draft: CandidateDraft): Element[] {
  const options: Element[] = [];
  const seen = new Set<Element>();
  for (const link of draft.links) {
    let current: Element | null = link.element;
    let depth = 0;
    while (current && depth < 10) {
      if (isLikelyCardRoot(current) && !seen.has(current)) {
        seen.add(current);
        options.push(current);
      }
      current = current.parentElement;
      depth += 1;
    }
  }
  return options.sort((left, right) => cardRootScore(right, draft) - cardRootScore(left, draft));
}

function cardRootScore(root: Element, draft: CandidateDraft): number {
  const identityCount = uniqueIdentitiesInRoot(root).size;
  const title = extractProductTitle(root, draft.links);
  const price = extractCurrentPrice(root);
  let score = 0;
  if (title) {
    score += 50;
  }
  if (price !== null) {
    score += 50;
  }
  if (identityCount === 1) {
    score += 80;
  } else if (identityCount > 1) {
    score -= 120;
  }
  if (rootHasConflictingDataItem(root, draft.itemId)) {
    score -= 100;
  }
  if (root.matches("[data-testid='item-card'], [data-testid*='item-card' i], article, li, [role='listitem']")) {
    score += 20;
  }
  score -= Math.min(visibleText(root, 4000).length / 200, 30);
  return score;
}

function isLikelyCardRoot(element: Element): boolean {
  if (element.matches(CARD_ROOT_SELECTOR)) {
    return true;
  }
  return false;
}

function uniqueIdentitiesInRoot(root: Element): Set<string> {
  const identities = new Set<string>();
  for (const link of Array.from(root.querySelectorAll("a[href*='/ip/']"))) {
    const canonical = canonicalizeWalmartProductUrl(link.getAttribute("href") ?? "");
    const itemId = canonical ? deriveWalmartItemId(canonical) : null;
    if (itemId) {
      identities.add(itemId);
    }
  }
  return identities;
}

function rootHasConflictingDataItem(root: Element, itemId: string): boolean {
  const dataItemId = textOrNull(root.getAttribute("data-item-id"), 80);
  return Boolean(dataItemId && itemId && dataItemId !== itemId);
}

function chooseCanonicalProductUrl(draft: CandidateDraft, root: Element): string | null {
  const rootUrls = Array.from(root.querySelectorAll("a[href*='/ip/']"))
    .map((link) => canonicalizeWalmartProductUrl(link.getAttribute("href") ?? ""))
    .filter((url): url is string => Boolean(url))
    .filter((url) => deriveWalmartItemId(url) === draft.itemId)
    .sort();
  return rootUrls[0] ?? draft.productUrl ?? null;
}

function extractProductTitle(root: Element, links: ProductLinkInfo[]): string | null {
  const linkedTitles = links
    .filter((link) => root.contains(link.element))
    .map((link) => link.titleText)
    .filter(plausibleTitle)
    .sort((left, right) => right.length - left.length);
  if (linkedTitles[0]) {
    return linkedTitles[0];
  }
  for (const selector of TITLE_SELECTORS) {
    const title = cleanTitleText(visibleText(root.querySelector(selector), 220));
    if (plausibleTitle(title)) {
      return title;
    }
  }
  const ariaTitle = cleanTitleText(accessibleText(root, 220));
  return plausibleTitle(ariaTitle) ? ariaTitle : null;
}

function extractCurrentPrice(root: Element): number | null {
  const candidates: Array<{ value: number; score: number }> = [];
  const elements = Array.from(root.querySelectorAll(PRICE_SELECTORS.join(",")));
  if (PRICE_CONTEXT_PATTERN.test(accessibleText(root, 500))) {
    elements.push(root);
  }
  for (const element of elements) {
    if (hasHiddenAncestor(element) || isUnitPriceElement(element)) {
      continue;
    }
    const label = sanitizeText(
      [element.getAttribute("aria-label"), element.getAttribute("title")].filter(Boolean).join(" "),
      220
    );
    const text = sanitizeText(`${label} ${spacedText(element, 180)}`, 260);
    if (RATING_OR_REVIEW_PATTERN.test(text) || FULFILLMENT_PATTERN.test(text)) {
      continue;
    }
    const parsed = parseCurrency(text);
    if (parsed === null) {
      continue;
    }
    const score = (PRICE_CONTEXT_PATTERN.test(text) ? 20 : 0) + (/\$/.test(text) ? 10 : 0);
    candidates.push({ value: parsed, score });
  }
  candidates.sort((left, right) => right.score - left.score);
  return candidates[0]?.value ?? null;
}

function parseCurrency(text: string): number | null {
  const normalized = sanitizeText(text.replace(/\u00a2/g, " cents "), 260);
  const direct = normalized.match(/\$\s*([0-9]{1,4}(?:,[0-9]{3})*)(?:\s*\.\s*|\s+)([0-9]{2})\b/);
  if (direct?.[1] && direct[2]) {
    return normalizeMoney(`${direct[1]}.${direct[2]}`);
  }
  const compact = normalized.match(/\$\s*([0-9]{1,4}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)\b/);
  if (compact?.[1]) {
    return normalizeMoney(compact[1]);
  }
  const accessible = normalized.match(/\b(?:current price|now|price)\s*\$?\s*([0-9]{1,4}(?:\.[0-9]{1,2})?)\b/i);
  if (accessible?.[1]) {
    return normalizeMoney(accessible[1]);
  }
  return null;
}

function normalizeMoney(value: string): number | null {
  const parsed = Number(value.replace(/,/g, ""));
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 5000) {
    return null;
  }
  return Math.round((parsed + Number.EPSILON) * 100) / 100;
}

function extractUnitPriceText(root: Element): string | null {
  for (const selector of UNIT_PRICE_SELECTORS) {
    const text = visibleText(root.querySelector(selector), 80);
    if (text && UNIT_PRICE_PATTERN.test(text)) {
      return text;
    }
  }
  const text = visibleText(root, 1000);
  const match = text.match(/\$?[0-9]+(?:\.[0-9]{1,2})?\s*(?:\/|per)\s*(?:oz|lb|each|ea|count|ct|fl oz)\b/i);
  return match?.[0] ? sanitizeText(match[0], 80) : null;
}

function extractFulfillmentText(root: Element): string | null {
  for (const selector of [
    "[data-testid='fulfillment-badge']",
    "[data-automation-id='fulfillment-badge']",
    "[class*='fulfillment' i]"
  ]) {
    const text = visibleText(root.querySelector(selector), 120);
    if (text) {
      return text;
    }
  }
  const text = visibleText(root, 1000);
  const match = text.match(/\b(?:pickup|delivery|shipping)\b[^.]{0,80}/i);
  return match?.[0] ? sanitizeText(match[0], 120) : null;
}

function hasAddButton(root: Element): boolean {
  return Array.from(root.querySelectorAll("button, [role='button']")).some((button) => {
    if (hasHiddenAncestor(button)) {
      return false;
    }
    return /\badd\b/i.test(accessibleText(button, 80));
  });
}

function makeSample(
  draft: CandidateDraft,
  root: Element | null,
  strategy: string,
  title: string | null,
  price: number | null,
  accepted: boolean,
  rejectionReason: SearchCandidateRejectionReason | null
): SearchCandidateDiagnosticSample {
  const rootIdentities = root ? uniqueIdentitiesInRoot(root) : new Set<string>();
  return {
    title: title ? sanitizeText(title, 80) : null,
    canonicalProductPath: draft.productUrl ? new URL(draft.productUrl).pathname : null,
    itemId: draft.itemId || null,
    parsedPrice: price,
    sponsored: Boolean(root && /sponsored/i.test(visibleText(root, 800))),
    rawIpLinkCount: root ? root.querySelectorAll("a[href*='/ip/']").length : draft.links.length,
    uniqueCanonicalIdentitiesInRoot: root ? rootIdentities.size : 0,
    cardRootDiscoveryStrategy: strategy,
    accepted,
    rejectionReason
  };
}

function rootDiscoveryStrategy(root: Element): string {
  const dataTestId = root.getAttribute("data-testid");
  if (dataTestId) {
    return `data-testid:${sanitizeText(dataTestId, 40)}`;
  }
  if (root.tagName.toLowerCase() === "article") {
    return "article-ancestor";
  }
  if (root.getAttribute("role")) {
    return `role:${sanitizeText(root.getAttribute("role") ?? "", 40)}`;
  }
  return `${root.tagName.toLowerCase()}-ancestor`;
}

function documentOrder(element: Element): number {
  let order = 0;
  let current: Element | null = element;
  while (current?.previousElementSibling) {
    current = current.previousElementSibling;
    order += 1 + current.querySelectorAll("*").length;
  }
  let parent = element.parentElement;
  while (parent) {
    let sibling = parent.previousElementSibling;
    while (sibling) {
      order += 1 + sibling.querySelectorAll("*").length;
      sibling = sibling.previousElementSibling;
    }
    parent = parent.parentElement;
  }
  return order;
}

function emptyDiagnostics(root: ParentNode, options: WalmartSearchExtractionOptions): WalmartSearchParserDiagnostics {
  return {
    ipLinksFound: 0,
    uniqueCanonicalProductIdentities: 0,
    possibleCardRoots: 0,
    cardRootsWithTitles: 0,
    cardRootsWithPlausiblePrices: 0,
    acceptedCandidateCount: 0,
    rejectedCandidateCount: 0,
    currentLayoutHint: layoutHint(root),
    finalParserStatus: options.noResultsVisible ? "no_results" : "no_product_links",
    rejectionCounts: Object.fromEntries(REJECTION_REASONS.map((reason) => [reason, 0])) as Record<
      SearchCandidateRejectionReason,
      number
    >,
    samples: []
  };
}

function layoutHint(root: ParentNode): "desktop" | "narrow" | "unknown" {
  const view =
    "nodeType" in root && root.nodeType === 9
      ? (root as Document).defaultView
      : root.ownerDocument?.defaultView;
  const width = view?.innerWidth ?? 0;
  if (!width) {
    return "unknown";
  }
  return width >= 900 ? "desktop" : "narrow";
}

function isElementRendered(element: Element): boolean {
  if (hasHiddenAncestor(element)) {
    return false;
  }
  return visibleText(element, 240).length > 0 || element.querySelector("img") !== null;
}

function hasHiddenAncestor(element: Element): boolean {
  let current: Element | null = element;
  while (current) {
    if (current.getAttribute("hidden") !== null || current.getAttribute("aria-hidden") === "true") {
      return true;
    }
    const style = current.getAttribute("style") ?? "";
    if (/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$)/i.test(style)) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function isUnitPriceElement(element: Element): boolean {
  const text = sanitizeText(
    `${element.getAttribute("data-testid") ?? ""} ${element.getAttribute("class") ?? ""} ${element.textContent ?? ""}`,
    220
  );
  return /unit-price|unit price/i.test(text) || (UNIT_PRICE_PATTERN.test(text) && !PRICE_CONTEXT_PATTERN.test(text));
}

function firstText(root: ParentNode, selectors: string[], maxLength: number): string | null {
  for (const selector of selectors) {
    const text = visibleText(root.querySelector(selector), maxLength);
    if (text) {
      return text;
    }
  }
  return null;
}

function visibleText(element: Element | null, maxLength: number): string {
  if (!element || hasHiddenAncestor(element)) {
    return "";
  }
  return sanitizeText(element.textContent ?? "", maxLength);
}

function spacedText(element: Element, maxLength: number): string {
  if (hasHiddenAncestor(element)) {
    return "";
  }
  const documentView = element.ownerDocument.defaultView;
  const textNodeFilter = documentView?.NodeFilter?.SHOW_TEXT ?? 4;
  const walker = element.ownerDocument.createTreeWalker(element, textNodeFilter);
  const parts: string[] = [];
  let node = walker.nextNode();
  while (node) {
    if (node.parentElement && !hasHiddenAncestor(node.parentElement)) {
      const text = sanitizeText(node.textContent ?? "", 40);
      if (text) {
        parts.push(text);
      }
    }
    node = walker.nextNode();
  }
  return sanitizeText(parts.join(" "), maxLength);
}

function accessibleText(element: Element, maxLength: number): string {
  const parts = [
    element.getAttribute("aria-label"),
    element.getAttribute("title"),
    element.textContent,
    ...Array.from(element.querySelectorAll("img")).map((image) => image.getAttribute("alt"))
  ];
  return sanitizeText(parts.filter(Boolean).join(" "), maxLength);
}

function cleanTitleText(value: string): string {
  const lines = sanitizeText(value, 260)
    .split(/(?:\s{2,}|(?=Sponsored\b)|(?=Add\b)|(?=Current price\b)|(?=Pickup\b)|(?=Delivery\b))/i)
    .map((line) => sanitizeText(line, 180))
    .filter((line) => line && !NOISE_LINE_PATTERN.test(line))
    .filter((line) => !PRICE_CONTEXT_PATTERN.test(line) || !/\$/.test(line))
    .filter((line) => !RATING_OR_REVIEW_PATTERN.test(line));
  return sanitizeText(lines.join(" "), 180);
}

function plausibleTitle(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }
  if (value.length < 6) {
    return false;
  }
  if (/^(?:sponsored|add|options|current price|shop now|product image)$/i.test(value)) {
    return false;
  }
  return /[A-Za-z]/.test(value);
}

function textOrNull(value: unknown, maxLength: number): string | null {
  const text = sanitizeText(value, maxLength);
  return text ? text : null;
}

function sanitizeText(value: unknown, maxLength = 180): string {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function parseRating(value: unknown): number | null {
  const text = sanitizeText(value, 200);
  const match = text.match(/([0-5](?:\.[0-9])?)\s*(?:out of|stars?|rating)/i);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 5 ? parsed : null;
}

function parseReviewCount(value: unknown): number | null {
  const text = sanitizeText(value, 300);
  const match = text.match(/([0-9]+(?:,[0-9]{3})*)\s*(?:reviews?|ratings?)/i);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number(match[1].replace(/,/g, ""));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function stableId(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `sc-${(hash >>> 0).toString(36)}`;
}

function normalizeWalmartUrl(rawUrl: string, base = "https://www.walmart.com"): string | null {
  try {
    const url = new URL(rawUrl, base);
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

function canonicalizeWalmartProductUrl(rawUrl: string, base = "https://www.walmart.com"): string | null {
  const normalized = normalizeWalmartUrl(rawUrl, base);
  if (!normalized) {
    return null;
  }
  const url = new URL(normalized);
  if (!url.pathname.includes("/ip/")) {
    return null;
  }
  url.search = "";
  url.hash = "";
  return url.toString();
}

function deriveWalmartItemId(productUrl: string): string | null {
  const normalized = canonicalizeWalmartProductUrl(productUrl);
  if (!normalized) {
    return null;
  }
  const pathId = new URL(normalized).pathname.match(/\/ip\/(?:[^/]+\/)?([0-9A-Za-z]+)/)?.[1];
  return pathId ? pathId.slice(0, 80) : null;
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(Math.max(Math.trunc(value), min), max);
}
