import type { ApprovedCartPlanItem, CartLine, CartSnapshot } from "@smartcart/contracts";
import { nullableText, parsePrice, parseQuantity, roundMoney, sanitizeText } from "./walmartText.js";
import { canonicalizeWalmartProductUrl, deriveWalmartItemId } from "./walmartUrls.js";

export type CartItemRejectionReason =
  | "excluded recommendation"
  | "excluded promotion"
  | "excluded summary"
  | "missing product link"
  | "missing title"
  | "missing quantity"
  | "not cart item root"
  | "conflicting product identities";

export interface WalmartCartItemDiagnosticSample {
  itemId: string | null;
  canonicalProductPath: string | null;
  normalizedTitle: string | null;
  parsedPrice: number | null;
  parsedQuantity: number | null;
  accepted: boolean;
  rejectionReason: CartItemRejectionReason | null;
}

export interface WalmartCartParserDiagnostics {
  actualCartItemRootCount: number;
  acceptedCartItemCount: number;
  itemIds: Array<string | null>;
  canonicalProductUrlPaths: Array<string | null>;
  normalizedTitles: string[];
  parsedPrices: Array<number | null>;
  parsedQuantities: number[];
  recommendationCardCountExcluded: number;
  promotionalPanelsExcluded: number;
  rejectionReasons: Record<CartItemRejectionReason, number>;
  samples: WalmartCartItemDiagnosticSample[];
}

export interface WalmartCartExtractionResult {
  snapshot: CartSnapshot;
  diagnostics: WalmartCartParserDiagnostics;
}

export interface WalmartCartExtractionOptions {
  pageUrl?: string;
}

interface ProductLinkInfo {
  element: HTMLAnchorElement;
  canonicalUrl: string;
  itemId: string | null;
}

interface RootDiscovery {
  root: Element;
  link: ProductLinkInfo | null;
}

export type ApprovedCartIdentity = Pick<
  ApprovedCartPlanItem,
  "itemId" | "productUrl" | "canonicalProductUrl" | "title" | "sizeText" | "quantity"
>;

const REJECTION_REASONS: CartItemRejectionReason[] = [
  "excluded recommendation",
  "excluded promotion",
  "excluded summary",
  "missing product link",
  "missing title",
  "missing quantity",
  "not cart item root",
  "conflicting product identities"
];

const EXPLICIT_CART_LINE_SELECTOR = [
  "[data-smartcart-cart-line]",
  "[data-testid='cart-item']",
  "[data-testid*='cart-item' i]",
  "[data-automation-id*='cart-item' i]",
  "[data-testid*='line-item' i]",
  "[data-automation-id*='line-item' i]"
].join(",");

const TITLE_SELECTORS = [
  "[data-testid='cart-item-title']",
  "[data-testid*='cart-item-title' i]",
  "[data-automation-id*='cart-item-title' i]",
  "[data-testid*='product-title' i]",
  "[data-automation-id*='product-title' i]",
  "a[href*='/ip/']",
  "h2",
  "h3",
  ".title"
];

const PRICE_SELECTORS = [
  "[data-testid='line-price']",
  "[data-testid='item-price']",
  "[data-testid='cart-item-price']",
  "[data-testid*='line-price' i]",
  "[data-testid*='item-price' i]",
  "[data-testid*='product-price' i]",
  "[data-automation-id*='line-price' i]",
  "[data-automation-id*='item-price' i]",
  "[data-automation-id*='product-price' i]",
  "[aria-label*='price' i]",
  "[class*='price' i]"
];

const LINE_TOTAL_SELECTORS = [
  "[data-testid='line-total']",
  "[data-testid*='line-total' i]",
  "[data-automation-id*='line-total' i]"
];

const QUANTITY_SELECTORS = [
  "input[aria-label*='quantity' i]",
  "input[name*='quantity' i]",
  "select[aria-label*='quantity' i]",
  "select[name*='quantity' i]",
  "[aria-label*='quantity' i]",
  "[aria-valuenow]",
  "[data-testid*='quantity' i]",
  "[data-automation-id*='quantity' i]",
  "[class*='quantity' i]",
  "[aria-live]"
];
const QUANTITY_SELECTOR = QUANTITY_SELECTORS.join(",");

const SUMMARY_SELECTOR = [
  "[data-testid*='summary' i]",
  "[data-automation-id*='summary' i]",
  "[aria-label*='summary' i]",
  "[class*='summary' i]",
  "aside"
].join(",");

const PROMOTION_SELECTOR = [
  "[data-testid*='wplus' i]",
  "[data-testid*='plus' i]",
  "[data-testid*='promo' i]",
  "[data-testid*='member' i]",
  "[data-automation-id*='wplus' i]",
  "[data-automation-id*='promo' i]",
  "[data-automation-id*='member' i]",
  "[aria-label*='Walmart+' i]"
].join(",");

const RECOMMENDATION_SELECTOR = [
  "[data-testid*='recommend' i]",
  "[data-testid*='carousel' i]",
  "[data-testid*='usual' i]",
  "[data-automation-id*='recommend' i]",
  "[data-automation-id*='carousel' i]",
  "[aria-label*='recommend' i]",
  "[aria-label*='usual' i]"
].join(",");

const BADGE_PREFIX_PATTERN =
  /^(?:(?:\d+(?:\.\d+)?\s*[kmb]?\+?\s+bought\s+since\s+(?:yesterday|last\s+week|last\s+month))|best\s+seller|overall\s+pick|sponsored|ad|rollback|popular\s+pick|in\s+\d+\+\s+carts)\s*[-:|,]?\s*/i;
const PACKAGE_SIZE_PATTERN =
  /\b\d+(?:\.\d+)?\s*(?:fl\s*oz|fluid\s*ounces?|oz|ounces?|lb|lbs|pounds?|count|ct|pack|pk)\b/gi;
const PRICE_CONTEXT_EXCLUSION =
  /\b(?:subtotal|estimated\s+total|order\s+minimum|minimum|fee|fees|tax|taxes|savings|unit\s+price|per\s+|\/\s*(?:oz|lb|ct|count|each|ea)|cents?\s*\/|cents?\s+per)\b/i;
const CART_ACTION_PATTERN = /\b(?:remove|save\s+for\s+later|move\s+to\s+cart)\b/i;
const ADD_ONLY_PATTERN = /^\s*(?:add|add\s+to\s+cart|options)\s*$/i;
const RECOMMENDATION_TEXT_PATTERN = /\b(?:don't\s+forget\s+your\s+usuals|recommended|sponsored|customers\s+also|similar\s+items)\b/i;
const PROMOTION_TEXT_PATTERN = /\b(?:become\s+a\s+member|walmart\+|free\s+same-day|membership|member\s+prices?)\b/i;

export function extractWalmartCartSnapshot(
  root: ParentNode,
  options: WalmartCartExtractionOptions = {}
): WalmartCartExtractionResult {
  const diagnostics = emptyDiagnostics(root);
  const discoveries = discoverCartItemRoots(root, options, diagnostics);
  diagnostics.actualCartItemRootCount = discoveries.length;

  const items: CartLine[] = [];
  const seenIdentities = new Set<string>();

  for (const discovery of discoveries) {
    const analysis = analyzeCartItemRoot(discovery, options);
    if (diagnostics.samples.length < 12) {
      diagnostics.samples.push(analysis.sample);
    }
    if (analysis.rejectionReason) {
      diagnostics.rejectionReasons[analysis.rejectionReason] += 1;
      continue;
    }
    if (!analysis.item) {
      continue;
    }
    const identity = cartLineIdentityKey(analysis.item);
    if (seenIdentities.has(identity)) {
      continue;
    }
    seenIdentities.add(identity);
    items.push(analysis.item);
  }

  diagnostics.acceptedCartItemCount = items.length;
  diagnostics.itemIds = items.map((item) => item.itemId);
  diagnostics.canonicalProductUrlPaths = items.map((item) => productPath(item.productUrl));
  diagnostics.normalizedTitles = items.map((item) => normalizeCartProductTitle(item.title));
  diagnostics.parsedPrices = items.map((item) => item.unitPrice);
  diagnostics.parsedQuantities = items.map((item) => item.quantity);

  const subtotal = parseSubtotal(root);
  const declaredCount = parseDeclaredItemCount(root);
  return {
    snapshot: {
      items,
      subtotal,
      itemCount: declaredCount ?? items.reduce((sum, item) => sum + item.quantity, 0),
      challengeDetected: false
    },
    diagnostics
  };
}

export function normalizeCartProductTitle(value: string): string {
  let normalized = sanitizeText(value.replace(/\u00a0/g, " "), 180);
  for (let index = 0; index < 5; index += 1) {
    const next = normalized.replace(BADGE_PREFIX_PATTERN, "").trim();
    if (next === normalized) {
      break;
    }
    normalized = next;
  }
  return normalized
    .replace(/\b(?:remove|save\s+for\s+later|quantity|qty|current\s+price|now)\b.*$/i, "")
    .replace(/\s+[-:|,]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export function cartLineMatchesApprovedItem(
  line: Pick<CartLine, "itemId" | "productUrl" | "title">,
  approvedItem: ApprovedCartIdentity
): boolean {
  if (approvedItem.itemId && line.itemId === approvedItem.itemId) {
    return true;
  }

  const approvedUrls = new Set(
    [approvedItem.productUrl, approvedItem.canonicalProductUrl]
      .map((value) => (value ? canonicalizeWalmartProductUrl(value) : null))
      .filter((value): value is string => Boolean(value))
  );
  const lineUrl = line.productUrl ? canonicalizeWalmartProductUrl(line.productUrl) : null;
  if (lineUrl && approvedUrls.has(lineUrl)) {
    return true;
  }

  return strongNormalizedTitleMatch(line.title, approvedItem.title, approvedItem.sizeText ?? null);
}

export function cartQuantityForApprovedItem(
  snapshot: Pick<CartSnapshot, "items">,
  approvedItem: ApprovedCartIdentity
): number {
  return snapshot.items
    .filter((line) => cartLineMatchesApprovedItem(line, approvedItem))
    .reduce((sum, line) => sum + line.quantity, 0);
}

export function cartQuantityDeltaForApprovedItem(
  before: Pick<CartSnapshot, "items">,
  after: Pick<CartSnapshot, "items">,
  approvedItem: ApprovedCartIdentity
): number {
  return cartQuantityForApprovedItem(after, approvedItem) - cartQuantityForApprovedItem(before, approvedItem);
}

export function unexpectedNewCartLines(
  before: Pick<CartSnapshot, "items">,
  after: Pick<CartSnapshot, "items">,
  approvedItem: ApprovedCartIdentity
): CartLine[] {
  const beforeQuantities = new Map<string, number>();
  for (const line of before.items) {
    const key = cartLineIdentityKey(line);
    beforeQuantities.set(key, (beforeQuantities.get(key) ?? 0) + line.quantity);
  }

  return after.items.filter((line) => {
    if (cartLineMatchesApprovedItem(line, approvedItem)) {
      return false;
    }
    const key = cartLineIdentityKey(line);
    const previousQuantity = beforeQuantities.get(key) ?? 0;
    return line.quantity > previousQuantity;
  });
}

function discoverCartItemRoots(
  root: ParentNode,
  options: WalmartCartExtractionOptions,
  diagnostics: WalmartCartParserDiagnostics
): RootDiscovery[] {
  const discoveries: RootDiscovery[] = [];
  const seen = new Set<Element>();

  for (const explicitRoot of Array.from(root.querySelectorAll(EXPLICIT_CART_LINE_SELECTOR))) {
    const excludedReason = exclusionReason(explicitRoot);
    if (excludedReason) {
      diagnostics.rejectionReasons[excludedReason] += 1;
      incrementExclusion(diagnostics, excludedReason);
      continue;
    }
    if (!seen.has(explicitRoot)) {
      seen.add(explicitRoot);
      discoveries.push({ root: explicitRoot, link: firstProductLink(explicitRoot, options.pageUrl) });
    }
  }

  for (const link of collectProductLinks(root, options.pageUrl)) {
    const excludedAncestor = exclusionReason(link.element);
    if (excludedAncestor) {
      diagnostics.rejectionReasons[excludedAncestor] += 1;
      incrementExclusion(diagnostics, excludedAncestor);
      continue;
    }
    const itemRoot = findSmallestCartItemRoot(link.element);
    if (!itemRoot) {
      diagnostics.rejectionReasons["not cart item root"] += 1;
      if (diagnostics.samples.length < 12) {
        diagnostics.samples.push({
          itemId: link.itemId,
          canonicalProductPath: productPath(link.canonicalUrl),
          normalizedTitle: normalizeCartProductTitle(text(link.element, 180)),
          parsedPrice: null,
          parsedQuantity: null,
          accepted: false,
          rejectionReason: "not cart item root"
        });
      }
      continue;
    }
    if (!seen.has(itemRoot)) {
      seen.add(itemRoot);
      discoveries.push({ root: itemRoot, link });
    }
  }

  return discoveries;
}

function analyzeCartItemRoot(
  discovery: RootDiscovery,
  options: WalmartCartExtractionOptions
): {
  item: CartLine | null;
  rejectionReason: CartItemRejectionReason | null;
  sample: WalmartCartItemDiagnosticSample;
} {
  const root = discovery.root;
  const excludedReason = exclusionReason(root);
  if (excludedReason) {
    return rejectedSample(discovery, excludedReason);
  }

  const link = discovery.link ?? firstProductLink(root, options.pageUrl);
  const explicitItemId = nullableText(root.getAttribute("data-item-id"), 80);
  const productUrl = link?.canonicalUrl ?? null;
  const itemId = link?.itemId ?? explicitItemId;
  const productLinks = collectProductLinks(root, options.pageUrl);
  const uniqueIdentities = new Set(
    productLinks
      .map((productLink) => productLink.itemId ?? productLink.canonicalUrl)
      .filter((value): value is string => Boolean(value))
  );

  if (!productUrl && !itemId) {
    return rejectedSample(discovery, "missing product link");
  }
  if (uniqueIdentities.size > 1) {
    return rejectedSample(discovery, "conflicting product identities", link);
  }

  const rawTitle =
    firstText(root, TITLE_SELECTORS, 220) ||
    text(link?.element ?? null, 220) ||
    nullableText(root.getAttribute("data-title"), 220) ||
    "";
  const title = normalizeCartProductTitle(rawTitle);
  if (!title) {
    return rejectedSample(discovery, "missing title", link);
  }

  const quantity = extractCartQuantity(root);
  if (quantity === null) {
    return rejectedSample(discovery, "missing quantity", link, title);
  }

  const unitPrice = extractCartItemPrice(root);
  const lineTotal =
    parsePrice(root.getAttribute("data-line-total")) ??
    firstPrice(root, LINE_TOTAL_SELECTORS) ??
    (unitPrice === null ? null : roundMoney(unitPrice * quantity));
  const item: CartLine = {
    itemId,
    title,
    quantity,
    unitPrice,
    lineTotal,
    productUrl
  };

  return {
    item,
    rejectionReason: null,
    sample: {
      itemId,
      canonicalProductPath: productPath(productUrl),
      normalizedTitle: title,
      parsedPrice: unitPrice,
      parsedQuantity: quantity,
      accepted: true,
      rejectionReason: null
    }
  };
}

function rejectedSample(
  discovery: RootDiscovery,
  reason: CartItemRejectionReason,
  link = discovery.link,
  normalizedTitle: string | null = null
): {
  item: null;
  rejectionReason: CartItemRejectionReason;
  sample: WalmartCartItemDiagnosticSample;
} {
  return {
    item: null,
    rejectionReason: reason,
    sample: {
      itemId: link?.itemId ?? nullableText(discovery.root.getAttribute("data-item-id"), 80),
      canonicalProductPath: productPath(link?.canonicalUrl ?? null),
      normalizedTitle:
        normalizedTitle ??
        (normalizeCartProductTitle(
          firstText(discovery.root, TITLE_SELECTORS, 220) ||
            nullableText(discovery.root.getAttribute("data-title"), 220) ||
            ""
        ) ||
          null),
      parsedPrice: extractCartItemPrice(discovery.root),
      parsedQuantity: extractCartQuantity(discovery.root),
      accepted: false,
      rejectionReason: reason
    }
  };
}

function findSmallestCartItemRoot(link: HTMLAnchorElement): Element | null {
  let current: Element | null = link;
  let fallback: Element | null = null;
  for (let depth = 0; current && depth < 9; depth += 1) {
    if (isDocumentBoundary(current)) {
      break;
    }
    if (exclusionReason(current)) {
      return null;
    }
    if (current.matches(EXPLICIT_CART_LINE_SELECTOR)) {
      return current;
    }
    if (containsCartItemSignals(current)) {
      fallback = current;
      if (containsCartAction(current) || containsQuantityControl(current)) {
        return current;
      }
    }
    current = current.parentElement;
  }
  return fallback;
}

function containsCartItemSignals(root: Element): boolean {
  if (ADD_ONLY_PATTERN.test(text(root, 80))) {
    return false;
  }
  const hasProductLink = Boolean(firstProductLink(root));
  const hasQuantity = containsQuantityControl(root) || root.hasAttribute("data-quantity");
  const hasPrice = extractCartItemPrice(root) !== null;
  const hasCartAction = containsCartAction(root);
  return hasProductLink && hasPrice && (hasQuantity || hasCartAction);
}

function containsCartAction(root: Element): boolean {
  for (const control of Array.from(root.querySelectorAll("button, a, [role='button']"))) {
    const label = accessibleText(control, 120);
    if (CART_ACTION_PATTERN.test(label)) {
      return true;
    }
  }
  return false;
}

function containsQuantityControl(root: Element): boolean {
  return Array.from(root.querySelectorAll(QUANTITY_SELECTOR)).some((element) => parseQuantityFromControl(element) !== null);
}

function extractCartQuantity(root: Element): number | null {
  const explicit = parseQuantity(root.getAttribute("data-quantity"));
  if (explicit !== null) {
    return explicit;
  }
  for (const element of Array.from(root.querySelectorAll(QUANTITY_SELECTOR))) {
    const quantity = parseQuantityFromControl(element);
    if (quantity !== null) {
      return quantity;
    }
  }
  return null;
}

function parseQuantityFromControl(element: Element): number | null {
  const tagName = element.tagName.toLowerCase();
  const value =
    tagName === "input" || tagName === "select"
      ? (element as HTMLInputElement | HTMLSelectElement).value
      : null;
  const candidates = [
    value,
    element.getAttribute("aria-valuenow"),
    element.getAttribute("aria-label"),
    element.getAttribute("title"),
    element.getAttribute("value"),
    text(element, 80)
  ];
  for (const candidate of candidates) {
    const sanitized = sanitizeText(candidate ?? "", 80);
    if (!sanitized || /increase|decrease|remove|save/i.test(sanitized)) {
      continue;
    }
    const explicit = sanitized.match(/\b(?:qty|quantity|current\s+quantity)\D*([0-9]{1,2})\b/i);
    const standalone = sanitized.match(/^([0-9]{1,2})$/);
    const parsed = explicit?.[1] ?? standalone?.[1];
    if (parsed) {
      const quantity = Number(parsed);
      if (Number.isInteger(quantity) && quantity >= 0 && quantity <= 99) {
        return quantity;
      }
    }
  }
  return null;
}

function extractCartItemPrice(root: Element): number | null {
  const explicit = parsePrice(root.getAttribute("data-unit-price"));
  if (explicit !== null) {
    return explicit;
  }
  return firstPrice(root, PRICE_SELECTORS);
}

function firstPrice(root: Element | ParentNode, selectors: string[]): number | null {
  for (const selector of selectors) {
    for (const element of Array.from(root.querySelectorAll(selector))) {
      const label = accessibleText(element, 120);
      if (PRICE_CONTEXT_EXCLUSION.test(label)) {
        continue;
      }
      const parsed = parsePrice(label);
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  return null;
}

function parseSubtotal(root: ParentNode): number | null {
  for (const selector of [
    "[data-testid='cart-subtotal']",
    "[data-smartcart-subtotal]",
    "[data-testid*='subtotal' i]",
    "[data-automation-id*='subtotal' i]",
    ".subtotal"
  ]) {
    const parsed = parsePrice(root.querySelector(selector)?.textContent);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
}

function parseDeclaredItemCount(root: ParentNode): number | null {
  for (const selector of [
    "[data-testid='cart-item-count']",
    "[data-smartcart-item-count]",
    "[data-testid*='item-count' i]"
  ]) {
    const parsed = parseQuantity(root.querySelector(selector)?.textContent);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
}

function collectProductLinks(root: ParentNode, pageUrl = "https://www.walmart.com/cart"): ProductLinkInfo[] {
  const links: ProductLinkInfo[] = [];
  for (const anchor of Array.from(root.querySelectorAll("a[href*='/ip/']"))) {
    const rawHref = anchor.getAttribute("href");
    if (!rawHref) {
      continue;
    }
    const canonicalUrl = canonicalizeWalmartProductUrl(rawHref, pageUrl);
    if (!canonicalUrl) {
      continue;
    }
    links.push({
      element: anchor as HTMLAnchorElement,
      canonicalUrl,
      itemId: deriveWalmartItemId(canonicalUrl)
    });
  }
  return links;
}

function firstProductLink(root: ParentNode, pageUrl = "https://www.walmart.com/cart"): ProductLinkInfo | null {
  return collectProductLinks(root, pageUrl)[0] ?? null;
}

function exclusionReason(element: Element): CartItemRejectionReason | null {
  if (hasExcludedAncestor(element, isSummaryElement)) {
    return "excluded summary";
  }
  if (hasExcludedAncestor(element, isRecommendationElement)) {
    return "excluded recommendation";
  }
  if (hasExcludedAncestor(element, isPromotionalElement)) {
    return "excluded promotion";
  }
  return null;
}

function hasExcludedAncestor(element: Element, predicate: (element: Element) => boolean): boolean {
  let current: Element | null = element;
  for (let depth = 0; current && depth < 7; depth += 1) {
    if (isDocumentBoundary(current)) {
      return false;
    }
    if (predicate(current)) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function isRecommendationElement(element: Element): boolean {
  return element.matches(RECOMMENDATION_SELECTOR) || RECOMMENDATION_TEXT_PATTERN.test(ownAccessibleText(element, 180));
}

function isPromotionalElement(element: Element): boolean {
  return element.matches(PROMOTION_SELECTOR) || PROMOTION_TEXT_PATTERN.test(ownAccessibleText(element, 220));
}

function isSummaryElement(element: Element): boolean {
  return element.matches(SUMMARY_SELECTOR) && !element.matches(EXPLICIT_CART_LINE_SELECTOR);
}

function isDocumentBoundary(element: Element): boolean {
  return ["body", "html", "main"].includes(element.tagName.toLowerCase());
}

function incrementExclusion(diagnostics: WalmartCartParserDiagnostics, reason: CartItemRejectionReason): void {
  if (reason === "excluded recommendation") {
    diagnostics.recommendationCardCountExcluded += 1;
  }
  if (reason === "excluded promotion") {
    diagnostics.promotionalPanelsExcluded += 1;
  }
}

function firstText(root: Element, selectors: string[], maxLength: number): string {
  for (const selector of selectors) {
    const value = text(root.querySelector(selector), maxLength);
    if (value) {
      return value;
    }
  }
  return "";
}

function text(element: Element | null, maxLength = 180): string {
  return sanitizeText(element?.textContent ?? "", maxLength);
}

function accessibleText(element: Element, maxLength = 180): string {
  return sanitizeText(
    [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("data-testid"),
      element.getAttribute("data-automation-id"),
      element.textContent
    ]
      .filter(Boolean)
      .join(" "),
    maxLength
  );
}

function ownAccessibleText(element: Element, maxLength = 180): string {
  return sanitizeText(
    [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("data-testid"),
      element.getAttribute("data-automation-id"),
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent ?? "")
        .join(" ")
    ]
      .filter(Boolean)
      .join(" "),
    maxLength
  );
}

function productPath(productUrl: string | null | undefined): string | null {
  if (!productUrl) {
    return null;
  }
  try {
    return new URL(productUrl).pathname;
  } catch {
    return null;
  }
}

function cartLineIdentityKey(line: Pick<CartLine, "itemId" | "productUrl" | "title">): string {
  if (line.itemId) {
    return `item:${line.itemId}`;
  }
  const canonical = line.productUrl ? canonicalizeWalmartProductUrl(line.productUrl) : null;
  if (canonical) {
    return `url:${canonical}`;
  }
  return `title:${normalizeForTitleComparison(line.title)}`;
}

function strongNormalizedTitleMatch(
  lineTitle: string,
  approvedTitle: string,
  approvedSize: string | null
): boolean {
  const line = normalizeForTitleComparison(lineTitle);
  const approved = normalizeForTitleComparison(approvedTitle);
  if (!line || !approved) {
    return false;
  }
  if (!compatiblePackageSize(lineTitle, approvedTitle, approvedSize)) {
    return false;
  }
  if (line === approved || line.includes(approved) || approved.includes(line)) {
    return true;
  }

  const lineTokens = importantTitleTokens(line);
  const approvedTokens = importantTitleTokens(approved);
  if (approvedTokens.length < 4) {
    return false;
  }
  const overlap = approvedTokens.filter((token) => lineTokens.includes(token)).length;
  return overlap >= Math.max(4, Math.ceil(approvedTokens.length * 0.8));
}

function compatiblePackageSize(lineTitle: string, approvedTitle: string, approvedSize: string | null): boolean {
  const approvedSizes = new Set([
    ...extractPackageSizes(approvedTitle),
    ...extractPackageSizes(approvedSize ?? "")
  ]);
  if (approvedSizes.size === 0) {
    return true;
  }
  const lineSizes = new Set(extractPackageSizes(lineTitle));
  if (lineSizes.size === 0) {
    return false;
  }
  for (const size of approvedSizes) {
    if (lineSizes.has(size)) {
      return true;
    }
  }
  return false;
}

function extractPackageSizes(value: string): string[] {
  return Array.from(normalizeCartProductTitle(value).toLowerCase().matchAll(PACKAGE_SIZE_PATTERN)).map((match) =>
    sanitizeText(match[0].replace(/\s+/g, " "), 40)
  );
}

function normalizeForTitleComparison(value: string): string {
  return normalizeCartProductTitle(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/gi, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function importantTitleTokens(value: string): string[] {
  return value
    .split(/\s+/)
    .filter((token) => token.length > 1 && !["the", "and", "with", "for"].includes(token));
}

function emptyDiagnostics(root: ParentNode): WalmartCartParserDiagnostics {
  return {
    actualCartItemRootCount: 0,
    acceptedCartItemCount: 0,
    itemIds: [],
    canonicalProductUrlPaths: [],
    normalizedTitles: [],
    parsedPrices: [],
    parsedQuantities: [],
    recommendationCardCountExcluded: countExcludedPanels(root, isRecommendationElement),
    promotionalPanelsExcluded: countExcludedPanels(root, isPromotionalElement),
    rejectionReasons: Object.fromEntries(REJECTION_REASONS.map((reason) => [reason, 0])) as Record<
      CartItemRejectionReason,
      number
    >,
    samples: []
  };
}

function countExcludedPanels(root: ParentNode, predicate: (element: Element) => boolean): number {
  const seen = new Set<Element>();
  for (const element of Array.from(root.querySelectorAll("section, aside, article, div"))) {
    if (isDocumentBoundary(element) || seen.has(element) || !predicate(element)) {
      continue;
    }
    seen.add(element);
  }
  return seen.size;
}
