import type { ApprovedCartPlanItem, CartLine, CartSnapshot } from "@smartcart/contracts";
import {
  nullableText,
  parsePrice,
  parseQuantity,
  roundMoney,
  sanitizeText,
} from "./walmartText.js";
import { canonicalizeWalmartProductUrl, deriveWalmartItemId } from "./walmartUrls.js";

export type CartItemRejectionReason =
  | "excluded recommendation"
  | "excluded promotion"
  | "excluded saved for later"
  | "excluded summary"
  | "hidden or inactive"
  | "missing product link"
  | "missing title"
  | "missing quantity"
  | "not cart item root"
  | "conflicting product identities";

export interface WalmartCartAncestorDiagnostic {
  level: number;
  tagName: string;
  role: string | null;
  safeAttributes: Record<string, string>;
  visible: boolean;
  boundingBox: {
    width: number;
    height: number;
  };
  itemIds: Array<string | null>;
  hasTitle: boolean;
  hasPriceLikeContent: boolean;
  currencyCandidates: number[];
  hasRemoveControl: boolean;
  hasSaveForLaterControl: boolean;
  hasDecrementControl: boolean;
  hasIncrementControl: boolean;
  quantityCandidates: number[];
  sectionHeading: string | null;
  insideAuthoritativeActiveCartContainer: boolean;
  parserScore: number;
  selected: boolean;
  reason: string | null;
}

export type WalmartCartItemPriceStatus = "resolved" | "unavailable";

export interface WalmartSafeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WalmartElementSummary {
  tagName: string;
  safeAttributes: Record<string, string>;
}

export interface WalmartCartPriceAssociationDiagnostic {
  cartRootBoundingBox: WalmartSafeRect;
  tagName: string;
  safeAttributes: Record<string, string>;
  accessibleLabel: string | null;
  parsedCurrencyCandidates: number[];
  boundingBox: WalmartSafeRect;
  nearestCommonAncestor: WalmartElementSummary | null;
  insideActiveCart: boolean;
  insideSummary: boolean;
  insideRecommendation: boolean;
  insideSavedForLater: boolean;
  insidePromotion: boolean;
  selected: boolean;
  reason: string;
}

export interface WalmartCartItemDiagnosticSample {
  itemId: string | null;
  canonicalProductPath: string | null;
  normalizedTitle: string | null;
  identitySource: string | null;
  titleSource: string | null;
  noCrossProductAssociation: boolean;
  parsedPrice: number | null;
  parsedQuantity: number | null;
  accepted: boolean;
  rejectionReason: CartItemRejectionReason | null;
  chosenRootStrategy: string | null;
  uniqueProductIdentitiesInRoot: number;
  hasRemoveControl: boolean;
  hasSaveForLaterControl: boolean;
  hasDecrementControl: boolean;
  hasIncrementControl: boolean;
  quantityCandidate: number | null;
  quantityDetectionSource: string | null;
  priceCandidates: number[];
  selectedItemPrice: number | null;
  priceDetectionSource: string | null;
  priceStatus: WalmartCartItemPriceStatus;
  priceAssociationDiagnostics: WalmartCartPriceAssociationDiagnostic[];
  cartRootBoundingBox: WalmartSafeRect;
  visible: boolean;
  insideAuthoritativeActiveCartContainer: boolean;
  sectionAncestry: string[];
  ancestorLadder: WalmartCartAncestorDiagnostic[];
  parserScore: number;
  selectedRootReason: string | null;
}

export interface WalmartExcludedProductDiagnostic {
  itemId: string | null;
  canonicalProductPath: string | null;
  normalizedTitle: string | null;
  rejectionReason: CartItemRejectionReason;
  visible: boolean;
  sectionAncestry: string[];
  hasRemoveControl: boolean;
  hasSaveForLaterControl: boolean;
  hasDecrementControl: boolean;
  hasIncrementControl: boolean;
  quantityCandidates: number[];
  priceCandidates: number[];
  ancestorLadder: WalmartCartAncestorDiagnostic[];
}

export interface WalmartCartSummaryDiagnostics {
  parsedItemCount: number | null;
  parsedSubtotal: number | null;
  subtotalSource: string | null;
  subtotalRowLabel: string | null;
  subtotalCurrencyCandidates: number[];
  itemCountSource: string | null;
  estimatedTotal: number | null;
  estimatedTotalSource: string | null;
  estimatedTotalCurrencyCandidates: number[];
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
  excludedProductSamples: WalmartExcludedProductDiagnostic[];
  summary: WalmartCartSummaryDiagnostics;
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

export interface ProductIdentityEvidence {
  itemId: string | null;
  canonicalProductUrl: string | null;
  normalizedTitle: string | null;
  representativeLink: HTMLAnchorElement | null;
  titleSource: string | null;
}

interface RootDiscovery {
  root: Element;
  link: ProductLinkInfo | null;
  identityEvidence: ProductIdentityEvidence | null;
  strategy: string;
  score: number;
}

interface CartRootSignals {
  chosenRootStrategy: string;
  uniqueProductIdentitiesInRoot: number;
  visible: boolean;
  insideAuthoritativeActiveCartContainer: boolean;
  hasRemoveControl: boolean;
  hasSaveForLaterControl: boolean;
  hasDecrementControl: boolean;
  hasIncrementControl: boolean;
  quantity: QuantityExtraction;
  price: PriceExtraction;
  parserScore: number;
  selectedRootReason: string | null;
}

interface QuantityExtraction {
  value: number | null;
  source: string | null;
  candidates: number[];
}

interface PriceExtraction {
  value: number | null;
  source: string | null;
  candidates: number[];
}

interface ResolvedCartItemPrice {
  price: PriceExtraction;
  status: WalmartCartItemPriceStatus;
  diagnostics: WalmartCartPriceAssociationDiagnostic[];
}

interface SummaryExtraction {
  subtotal: number | null;
  itemCount: number | null;
  estimatedTotal: number | null;
  diagnostics: WalmartCartSummaryDiagnostics;
}

export type ApprovedCartIdentity = Pick<
  ApprovedCartPlanItem,
  "itemId" | "productUrl" | "canonicalProductUrl" | "title" | "sizeText" | "quantity"
>;

const REJECTION_REASONS: CartItemRejectionReason[] = [
  "excluded recommendation",
  "excluded promotion",
  "excluded saved for later",
  "excluded summary",
  "hidden or inactive",
  "missing product link",
  "missing title",
  "missing quantity",
  "not cart item root",
  "conflicting product identities",
];

const EXPLICIT_CART_LINE_SELECTOR = [
  "[data-smartcart-cart-line]",
  "[data-testid='cart-item']",
  "[data-testid*='cart-item' i]",
  "[data-automation-id*='cart-item' i]",
  "[data-testid*='line-item' i]",
  "[data-automation-id*='line-item' i]",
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
  ".title",
];

const PRICE_SELECTORS = [
  "meta[itemprop='price']",
  "[itemprop='price']",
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
  "[class*='price' i]",
];
const PRICE_ASSOCIATION_SELECTOR = [
  "[data-unit-price]",
  ...PRICE_SELECTORS,
  "[aria-label*='$']",
  "[aria-label*='current price' i]",
  "[data-testid*='current-price' i]",
  "[data-automation-id*='current-price' i]",
  "[class*='characteristic' i]",
  "[class*='mantissa' i]",
  "span",
  "div",
].join(",");

const LINE_TOTAL_SELECTORS = [
  "[data-testid='line-total']",
  "[data-testid*='line-total' i]",
  "[data-automation-id*='line-total' i]",
];

const QUANTITY_SELECTORS = [
  "input[aria-label*='quantity' i]",
  "input[name*='quantity' i]",
  "input[type='number']",
  "select[aria-label*='quantity' i]",
  "select[name*='quantity' i]",
  "[role='spinbutton']",
  "[aria-label*='quantity' i]",
  "[aria-valuenow]",
  "[data-testid*='quantity' i]",
  "[data-automation-id*='quantity' i]",
  "[class*='quantity' i]",
  "[aria-live]",
];
const QUANTITY_SELECTOR = QUANTITY_SELECTORS.join(",");

const SUMMARY_SELECTOR = [
  "[data-testid*='summary' i]",
  "[data-automation-id*='summary' i]",
  "[aria-label*='summary' i]",
  "[class*='summary' i]",
  "aside",
].join(",");

const PROMOTION_SELECTOR = [
  "[data-testid*='wplus' i]",
  "[data-testid*='plus' i]",
  "[data-testid*='promo' i]",
  "[data-testid*='member' i]",
  "[data-automation-id*='wplus' i]",
  "[data-automation-id*='promo' i]",
  "[data-automation-id*='member' i]",
  "[aria-label*='Walmart+' i]",
].join(",");

const RECOMMENDATION_SELECTOR = [
  "[data-testid*='recommend' i]",
  "[data-testid*='carousel' i]",
  "[data-testid*='usual' i]",
  "[data-testid*='recently' i]",
  "[data-testid*='consider' i]",
  "[data-automation-id*='recommend' i]",
  "[data-automation-id*='carousel' i]",
  "[data-automation-id*='recently' i]",
  "[data-automation-id*='consider' i]",
  "[aria-label*='recommend' i]",
  "[aria-label*='usual' i]",
].join(",");

const SAVED_FOR_LATER_SELECTOR = [
  "[data-testid='sfl-grid']",
  "[data-testid='sfl-line-items']",
  "[data-automation-id='sfl-grid']",
  "[data-automation-id='sfl-line-items']",
  "[data-testid*='saved' i]",
  "[data-testid*='save-for-later' i]",
  "[data-automation-id*='saved' i]",
  "[data-automation-id*='save-for-later' i]",
  "[aria-label*='saved for later' i]",
].join(",");

const BADGE_PREFIX_PATTERN =
  /^(?:(?:\d+(?:\.\d+)?\s*[kmb]?\+?\s+bought\s+since\s+(?:yesterday|last\s+week|last\s+month))|best\s+seller|overall\s+pick|sponsored|ad|rollback|popular\s+pick|in\s+\d+\+\s+carts)\s*[-:|,]?\s*/i;
const PACKAGE_SIZE_PATTERN =
  /\b\d+(?:\.\d+)?\s*(?:fl\s*oz|fluid\s*ounces?|oz|ounces?|lb|lbs|pounds?|count|ct|pack|pk)\b/gi;
const PRICE_CONTEXT_EXCLUSION =
  /\b(?:subtotal|estimated\s+total|order\s+minimum|minimum|fee|fees|tax|taxes|savings|unit\s+price|per\s+|\/\s*(?:oz|lb|ct|count|each|ea)|cents?\s*\/|cents?\s+per)\b/i;
const CART_REMOVE_PATTERN = /\b(?:remove(?!\s+one)|delete)\b/i;
const CART_SAVE_FOR_LATER_PATTERN = /\b(?:save\s+for\s+later|move\s+to\s+cart)\b/i;
const CART_ACTION_PATTERN = /\b(?:remove(?!\s+one)|delete|save\s+for\s+later|move\s+to\s+cart)\b/i;
const DECREMENT_PATTERN =
  /(?:\b(?:decrease|decrement|remove\s+one|minus|less|lower)\b|^\s*[-\u2212]\s*$)/i;
const INCREMENT_PATTERN = /(?:\b(?:increase|increment|add\s+one|plus|more)\b|^\s*\+\s*$)/i;
const ADD_ONLY_PATTERN = /^\s*(?:add|add\s+to\s+cart|options)\s*$/i;
const RECOMMENDATION_TEXT_PATTERN =
  /\b(?:don't\s+forget\s+your\s+usuals|recommended|recommendations?|sponsored|customers\s+also|you\s+may\s+also\s+like|frequently\s+bought|inspired\s+by\s+your\s+cart|recently\s+viewed|similar\s+items|more\s+to\s+consider)\b/i;
const PROMOTION_TEXT_PATTERN =
  /\b(?:become\s+a\s+member|walmart\+|free\s+same-day|membership|member\s+prices?)\b/i;
const SAVED_FOR_LATER_TEXT_PATTERN =
  /\b(?:saved\s+for\s+later|previously\s+purchased|buy\s+again|your\s+items|history)\b/i;
const CURRENCY_PATTERN = /\$\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)/g;
const INTERACTIVE_SELECTOR = [
  "button",
  "a",
  "input",
  "select",
  "[role='button']",
  "[role='spinbutton']",
  "[tabindex]",
  "[aria-label]",
  "[title]",
  "[data-testid]",
  "[data-automation-id]",
].join(",");

export function extractWalmartCartSnapshot(
  root: ParentNode,
  options: WalmartCartExtractionOptions = {},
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

  const summary = extractCartSummary(root);
  diagnostics.summary = summary.diagnostics;
  return {
    snapshot: {
      items,
      subtotal: summary.subtotal,
      itemCount: summary.itemCount ?? items.reduce((sum, item) => sum + item.quantity, 0),
      challengeDetected: false,
    },
    diagnostics,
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
    .replace(
      /\b(?:cart[-_\s]*item[-_\s]*title|product[-_\s]*title|image[-_\s]*link|title[-_\s]*link)\b/gi,
      " ",
    )
    .replace(/\$\s*[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?/g, " ")
    .replace(/\b[0-9]+(?:\.[0-9]+)?\s*(?:¢|cents?)\s*\/\s*(?:oz|lb|ct|count|each|ea)\b/gi, " ")
    .replace(/\b[0-9]{1,2}\s+in\s+cart\b/gi, " ")
    .replace(/\b(?:remove|save\s+for\s+later|quantity|qty|current\s+price|now)\b.*$/i, "")
    .replace(/\s+[-:|,]\s*$/g, "")
    .replace(/\s*[,|]\s*(?=[,|]|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export function cartLineMatchesApprovedItem(
  line: Pick<CartLine, "itemId" | "productUrl" | "title">,
  approvedItem: ApprovedCartIdentity,
): boolean {
  if (approvedItem.itemId && line.itemId === approvedItem.itemId) {
    return true;
  }

  const approvedUrls = new Set(
    [approvedItem.productUrl, approvedItem.canonicalProductUrl]
      .map((value) => (value ? canonicalizeWalmartProductUrl(value) : null))
      .filter((value): value is string => Boolean(value)),
  );
  const lineUrl = line.productUrl ? canonicalizeWalmartProductUrl(line.productUrl) : null;
  if (lineUrl && approvedUrls.has(lineUrl)) {
    return true;
  }

  return strongNormalizedTitleMatch(line.title, approvedItem.title, approvedItem.sizeText ?? null);
}

export function cartQuantityForApprovedItem(
  snapshot: Pick<CartSnapshot, "items">,
  approvedItem: ApprovedCartIdentity,
): number {
  return snapshot.items
    .filter((line) => cartLineMatchesApprovedItem(line, approvedItem))
    .reduce((sum, line) => sum + line.quantity, 0);
}

export function cartQuantityDeltaForApprovedItem(
  before: Pick<CartSnapshot, "items">,
  after: Pick<CartSnapshot, "items">,
  approvedItem: ApprovedCartIdentity,
): number {
  return (
    cartQuantityForApprovedItem(after, approvedItem) -
    cartQuantityForApprovedItem(before, approvedItem)
  );
}

export function unexpectedNewCartLines(
  before: Pick<CartSnapshot, "items">,
  after: Pick<CartSnapshot, "items">,
  approvedItem: ApprovedCartIdentity,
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
  diagnostics: WalmartCartParserDiagnostics,
): RootDiscovery[] {
  const discoveries: RootDiscovery[] = [];
  const seen = new Set<Element>();

  for (const candidate of findProductIdentityRootDiscoveries(root, options, diagnostics)) {
    addDiscovery(discoveries, seen, candidate);
  }

  for (const control of findCartActionControls(root)) {
    const excludedReason = exclusionReason(control);
    if (excludedReason) {
      diagnostics.rejectionReasons[excludedReason] += 1;
      incrementExclusion(diagnostics, excludedReason);
      recordExcludedProductDiagnostics(diagnostics, control, options.pageUrl, excludedReason);
      continue;
    }
    const candidate = findBestCartItemRoot(control, options.pageUrl, "cart-action-ancestor");
    addDiscovery(discoveries, seen, candidate);
  }

  for (const explicitRoot of Array.from(root.querySelectorAll(EXPLICIT_CART_LINE_SELECTOR))) {
    const excludedReason = exclusionReason(explicitRoot);
    if (excludedReason) {
      diagnostics.rejectionReasons[excludedReason] += 1;
      incrementExclusion(diagnostics, excludedReason);
      recordExcludedProductDiagnostics(diagnostics, explicitRoot, options.pageUrl, excludedReason);
      continue;
    }
    addDiscovery(
      discoveries,
      seen,
      makeRootDiscovery(explicitRoot, options.pageUrl, "explicit-cart-line"),
    );
  }

  const discoveredIdentityKeys = new Set(
    discoveries
      .map((discovery) => rootDiscoveryIdentityKey(discovery, options.pageUrl))
      .filter((value): value is string => Boolean(value)),
  );

  for (const link of collectProductLinks(root, options.pageUrl)) {
    const linkIdentity = productLinkIdentityKey(link);
    if (linkIdentity && discoveredIdentityKeys.has(linkIdentity)) {
      continue;
    }
    const excludedAncestor = exclusionReason(link.element);
    if (excludedAncestor) {
      diagnostics.rejectionReasons[excludedAncestor] += 1;
      incrementExclusion(diagnostics, excludedAncestor);
      recordExcludedProductDiagnostics(
        diagnostics,
        link.element,
        options.pageUrl,
        excludedAncestor,
      );
      continue;
    }
    const itemRoot = findBestCartItemRoot(link.element, options.pageUrl, "product-link-ancestor");
    if (!itemRoot) {
      diagnostics.rejectionReasons["not cart item root"] += 1;
      if (diagnostics.samples.length < 12) {
        const titleEvidence = titleEvidenceFromProductLink(link);
        diagnostics.samples.push({
          itemId: link.itemId,
          canonicalProductPath: productPath(link.canonicalUrl),
          normalizedTitle: titleEvidence.normalizedTitle,
          identitySource: identitySourceForLink(link),
          titleSource: titleEvidence.titleSource,
          noCrossProductAssociation: true,
          parsedPrice: null,
          parsedQuantity: null,
          accepted: false,
          rejectionReason: "not cart item root",
          chosenRootStrategy: "product-link-ancestor",
          uniqueProductIdentitiesInRoot: 1,
          hasRemoveControl: false,
          hasSaveForLaterControl: false,
          hasDecrementControl: false,
          hasIncrementControl: false,
          quantityCandidate: null,
          quantityDetectionSource: null,
          priceCandidates: [],
          selectedItemPrice: null,
          priceDetectionSource: null,
          priceStatus: "unavailable",
          priceAssociationDiagnostics: [],
          cartRootBoundingBox: safeRect(link.element),
          visible: isElementVisible(link.element),
          insideAuthoritativeActiveCartContainer: false,
          sectionAncestry: sectionAncestry(link.element),
          ancestorLadder: ancestorLadderForElement(
            link.element,
            options.pageUrl,
            null,
            "not cart item root",
          ),
          parserScore: 0,
          selectedRootReason:
            "product link ancestor did not contain exact active-cart identity, controls, and quantity",
        });
      }
      continue;
    }
    addDiscovery(discoveries, seen, itemRoot);
  }

  return dedupeDiscoveriesByIdentity(discoveries, options.pageUrl);
}

function findProductIdentityRootDiscoveries(
  root: ParentNode,
  options: WalmartCartExtractionOptions,
  diagnostics: WalmartCartParserDiagnostics,
): RootDiscovery[] {
  const grouped = new Map<string, ProductLinkInfo[]>();
  for (const link of collectProductLinks(root, options.pageUrl)) {
    const identity = link.itemId ?? link.canonicalUrl;
    if (!identity) {
      continue;
    }
    const excluded = exclusionReason(link.element);
    if (excluded) {
      diagnostics.rejectionReasons[excluded] += 1;
      incrementExclusion(diagnostics, excluded);
      recordExcludedProductDiagnostics(diagnostics, link.element, options.pageUrl, excluded);
      continue;
    }
    if (!isElementVisible(link.element)) {
      diagnostics.rejectionReasons["hidden or inactive"] += 1;
      recordExcludedProductDiagnostics(
        diagnostics,
        link.element,
        options.pageUrl,
        "hidden or inactive",
      );
      continue;
    }
    const existing = grouped.get(identity) ?? [];
    existing.push(link);
    grouped.set(identity, existing);
  }

  return Array.from(grouped.values())
    .map((links) => {
      const identityEvidence = resolveProductIdentityEvidence(links, options.pageUrl);
      return findBestCartItemRootForProductIdentity(links, options.pageUrl, identityEvidence);
    })
    .filter((discovery): discovery is RootDiscovery => Boolean(discovery));
}

function analyzeCartItemRoot(
  discovery: RootDiscovery,
  options: WalmartCartExtractionOptions,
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

  const evidence = discovery.identityEvidence;
  const evidenceLink = productLinkFromIdentityEvidence(evidence, options.pageUrl);
  const link = evidenceLink ?? discovery.link ?? firstProductLink(root, options.pageUrl);
  const signals = cartRootSignals(root, options.pageUrl, discovery.strategy);
  const explicitItemId = nullableText(root.getAttribute("data-item-id"), 80);
  const productUrl = evidence?.canonicalProductUrl ?? link?.canonicalUrl ?? null;
  const itemId = evidence?.itemId ?? link?.itemId ?? explicitItemId;
  const productLinks = collectProductLinks(root, options.pageUrl);
  const uniqueIdentities = new Set(
    productLinks
      .map((productLink) => productLink.itemId ?? productLink.canonicalUrl)
      .filter((value): value is string => Boolean(value)),
  );

  if (!itemId) {
    return rejectedSample(discovery, "missing product link", link, null, signals);
  }
  if (uniqueIdentities.size > 1) {
    return rejectedSample(discovery, "conflicting product identities", link, null, signals);
  }

  const titleEvidence = titleEvidenceForDiscovery(root, link, evidence);
  const title = titleEvidence.normalizedTitle ?? "";
  if (!title) {
    return rejectedSample(discovery, "missing title", link, null, signals);
  }

  const quantity = signals.quantity.value;
  if (quantity === null) {
    return rejectedSample(discovery, "missing quantity", link, title, signals);
  }

  const priceResolution = resolveAssociatedCartItemPrice(root, signals, options.pageUrl);
  const unitPrice = priceResolution.price.value;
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
    productUrl,
  };

  return {
    item,
    rejectionReason: null,
    sample: {
      itemId,
      canonicalProductPath: productPath(productUrl),
      normalizedTitle: title,
      identitySource: evidence?.itemId ? "identity-evidence:item-id" : identitySourceForLink(link),
      titleSource: titleEvidence.titleSource,
      noCrossProductAssociation: uniqueIdentities.size === 1 && Boolean(itemId),
      parsedPrice: unitPrice,
      parsedQuantity: quantity,
      accepted: true,
      rejectionReason: null,
      ...sampleSignals(signals),
      priceCandidates: priceResolution.price.candidates,
      selectedItemPrice: unitPrice,
      priceDetectionSource: priceResolution.price.source,
      priceStatus: priceResolution.status,
      priceAssociationDiagnostics: priceResolution.diagnostics,
      cartRootBoundingBox: safeRect(root),
      sectionAncestry: sectionAncestry(root),
      ancestorLadder: ancestorLadderForElement(
        evidence?.representativeLink ?? link?.element ?? root,
        options.pageUrl,
        root,
        "selected active cart root",
      ),
      selectedRootReason: "selected active cart root",
    },
  };
}

function rejectedSample(
  discovery: RootDiscovery,
  reason: CartItemRejectionReason,
  link = discovery.link,
  normalizedTitle: string | null = null,
  signals = cartRootSignals(discovery.root, undefined, discovery.strategy),
): {
  item: null;
  rejectionReason: CartItemRejectionReason;
  sample: WalmartCartItemDiagnosticSample;
} {
  return {
    item: null,
    rejectionReason: reason,
    sample: {
      itemId:
        discovery.identityEvidence?.itemId ??
        link?.itemId ??
        nullableText(discovery.root.getAttribute("data-item-id"), 80),
      canonicalProductPath: productPath(
        discovery.identityEvidence?.canonicalProductUrl ?? link?.canonicalUrl ?? null,
      ),
      normalizedTitle:
        normalizedTitle ??
        titleEvidenceForDiscovery(discovery.root, link, discovery.identityEvidence).normalizedTitle,
      identitySource: discovery.identityEvidence?.itemId
        ? "identity-evidence:item-id"
        : identitySourceForLink(link),
      titleSource: titleEvidenceForDiscovery(discovery.root, link, discovery.identityEvidence)
        .titleSource,
      noCrossProductAssociation:
        uniqueProductIdentityCount(collectProductLinks(discovery.root)) <= 1,
      parsedPrice: signals.price.value,
      parsedQuantity: signals.quantity.value,
      accepted: false,
      rejectionReason: reason,
      ...sampleSignals(signals),
      priceStatus: signals.price.value === null ? "unavailable" : "resolved",
      priceAssociationDiagnostics: [],
      cartRootBoundingBox: safeRect(discovery.root),
      sectionAncestry: sectionAncestry(discovery.root),
      ancestorLadder: ancestorLadderForElement(
        link?.element ?? discovery.root,
        undefined,
        discovery.root,
        reason,
      ),
    },
  };
}

function findCartActionControls(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(INTERACTIVE_SELECTOR)).filter(
    (control) =>
      isElementVisible(control) && CART_ACTION_PATTERN.test(accessibleText(control, 140)),
  );
}

function addDiscovery(
  discoveries: RootDiscovery[],
  seen: Set<Element>,
  discovery: RootDiscovery | null,
): void {
  if (!discovery || seen.has(discovery.root)) {
    return;
  }
  seen.add(discovery.root);
  discoveries.push(discovery);
}

function makeRootDiscovery(
  root: Element,
  pageUrl: string | undefined,
  strategy: string,
  identityEvidence: ProductIdentityEvidence | null = null,
): RootDiscovery | null {
  const signals = cartRootSignals(root, pageUrl, strategy);
  if (!isCartSemanticRoot(root, pageUrl, signals, identityEvidence)) {
    return null;
  }
  return {
    root,
    link:
      productLinkFromIdentityEvidence(identityEvidence, pageUrl) ?? firstProductLink(root, pageUrl),
    identityEvidence,
    strategy,
    score: signals.parserScore,
  };
}

function findBestCartItemRootForProductIdentity(
  links: ProductLinkInfo[],
  pageUrl: string | undefined,
  identityEvidence: ProductIdentityEvidence | null,
): RootDiscovery | null {
  let best: RootDiscovery | null = null;
  const visited = new Set<Element>();
  for (const link of links) {
    let current: Element | null = link.element;
    for (let depth = 0; current && depth < 20; depth += 1) {
      if (isDocumentBoundary(current) || visited.has(current)) {
        break;
      }
      visited.add(current);
      const excluded = exclusionReason(current);
      if (excluded || !isElementVisible(current)) {
        break;
      }
      const signals = cartRootSignals(current, pageUrl, "product-identity-lca");
      if (signals.uniqueProductIdentitiesInRoot > 1) {
        break;
      }
      const candidate = makeRootDiscovery(
        current,
        pageUrl,
        "product-identity-lca",
        identityEvidence,
      );
      if (
        candidate &&
        (!best ||
          candidate.score > best.score ||
          (candidate.score === best.score &&
            rootElementSize(candidate.root) < rootElementSize(best.root)))
      ) {
        best = candidate;
      }
      current = current.parentElement;
    }
  }
  return best;
}

function findBestCartItemRoot(
  seed: Element,
  pageUrl: string | undefined,
  strategy: string,
): RootDiscovery | null {
  let current: Element | null = seed;
  let best: RootDiscovery | null = null;
  for (let depth = 0; current && depth < 20; depth += 1) {
    if (isDocumentBoundary(current)) {
      break;
    }
    if (exclusionReason(current) || !isElementVisible(current)) {
      return null;
    }
    const candidate = makeRootDiscovery(current, pageUrl, strategy);
    if (
      candidate &&
      (!best ||
        candidate.score > best.score ||
        rootElementSize(candidate.root) < rootElementSize(best.root))
    ) {
      best = candidate;
    }
    current = current.parentElement;
  }
  return best;
}

function dedupeDiscoveriesByIdentity(
  discoveries: RootDiscovery[],
  pageUrl: string | undefined,
): RootDiscovery[] {
  const byIdentity = new Map<string, RootDiscovery>();
  for (const discovery of discoveries) {
    const identity = rootDiscoveryIdentityKey(discovery, pageUrl);
    if (!identity) {
      continue;
    }
    const existing = byIdentity.get(identity);
    if (
      !existing ||
      discovery.score > existing.score ||
      (discovery.score === existing.score &&
        rootElementSize(discovery.root) < rootElementSize(existing.root))
    ) {
      byIdentity.set(identity, discovery);
    }
  }
  return Array.from(byIdentity.values());
}

function rootDiscoveryIdentityKey(
  discovery: RootDiscovery,
  pageUrl: string | undefined,
): string | null {
  const evidenceIdentity = productIdentityEvidenceKey(discovery.identityEvidence);
  if (evidenceIdentity) {
    return evidenceIdentity;
  }
  const explicitItemId = nullableText(discovery.root.getAttribute("data-item-id"), 80);
  if (explicitItemId) {
    return `item:${explicitItemId}`;
  }
  const links = collectProductLinks(discovery.root, pageUrl);
  const firstItemId = links.map((link) => link.itemId).find(Boolean);
  if (firstItemId) {
    return `item:${firstItemId}`;
  }
  const firstCanonicalUrl = links.map((link) => link.canonicalUrl).find(Boolean);
  return firstCanonicalUrl ? `product:${firstCanonicalUrl}` : null;
}

function isCartSemanticRoot(
  root: Element,
  pageUrl: string | undefined,
  signals: CartRootSignals = cartRootSignals(root, pageUrl, "unknown"),
  identityEvidence: ProductIdentityEvidence | null = null,
): boolean {
  if (ADD_ONLY_PATTERN.test(text(root, 80))) {
    return false;
  }
  if (!signals.visible || !signals.insideAuthoritativeActiveCartContainer) {
    return false;
  }
  const productLinks = collectProductLinks(root, pageUrl);
  const uniqueProductIdentities = uniqueProductIdentityCount(productLinks);
  if (uniqueProductIdentities !== 1) {
    return false;
  }
  const hasExactItemId =
    productLinks.some((link) => Boolean(link.itemId)) ||
    Boolean(nullableText(root.getAttribute("data-item-id"), 80));
  if (!hasExactItemId) {
    return false;
  }
  const hasProductTitle =
    Boolean(firstText(root, TITLE_SELECTORS, 220)) ||
    Boolean(nullableText(root.getAttribute("data-title"), 220)) ||
    identityEvidenceBelongsToRoot(root, pageUrl, identityEvidence);
  const hasCartAction = signals.hasRemoveControl || signals.hasSaveForLaterControl;
  const hasStepper = signals.hasDecrementControl && signals.hasIncrementControl;
  const hasQuantity = signals.quantity.value !== null;
  if (root.matches("[data-smartcart-cart-line]")) {
    return hasProductTitle && hasQuantity;
  }
  return hasProductTitle && hasCartAction && (hasStepper || hasQuantity);
}

function cartRootSignals(
  root: Element,
  pageUrl: string | undefined,
  strategy: string,
): CartRootSignals {
  const controls = Array.from(root.querySelectorAll(INTERACTIVE_SELECTOR)).filter((control) =>
    isElementVisible(control),
  );
  const labels = controls.map((control) => accessibleText(control, 140));
  const quantity = extractCartQuantity(root);
  const price = extractCartItemPrice(root);
  const partialSignals = {
    chosenRootStrategy: strategy,
    uniqueProductIdentitiesInRoot: uniqueProductIdentityCount(collectProductLinks(root, pageUrl)),
    visible: isElementVisible(root),
    insideAuthoritativeActiveCartContainer: isInsideAuthoritativeActiveCartContainer(root),
    hasRemoveControl: labels.some((label) => CART_REMOVE_PATTERN.test(label)),
    hasSaveForLaterControl: labels.some((label) => CART_SAVE_FOR_LATER_PATTERN.test(label)),
    hasDecrementControl: labels.some((label) => DECREMENT_PATTERN.test(label)),
    hasIncrementControl: labels.some((label) => INCREMENT_PATTERN.test(label)),
    quantity,
    price,
    parserScore: 0,
    selectedRootReason: null,
  };
  const parserScore = cartRootScore(partialSignals);
  return {
    ...partialSignals,
    parserScore,
    selectedRootReason: rootSelectionReason(partialSignals, parserScore),
  };
}

function cartRootScore(signals: CartRootSignals): number {
  return (
    (signals.insideAuthoritativeActiveCartContainer ? 12 : -20) +
    (signals.visible ? 4 : -20) +
    (signals.uniqueProductIdentitiesInRoot === 1 ? 10 : -10) +
    (signals.hasRemoveControl ? 6 : 0) +
    (signals.hasSaveForLaterControl ? 4 : 0) +
    (signals.hasDecrementControl ? 3 : 0) +
    (signals.hasIncrementControl ? 3 : 0) +
    (signals.quantity.value !== null ? 5 : 0)
  );
}

function sampleSignals(
  signals: CartRootSignals,
): Omit<
  WalmartCartItemDiagnosticSample,
  | "itemId"
  | "canonicalProductPath"
  | "normalizedTitle"
  | "identitySource"
  | "titleSource"
  | "noCrossProductAssociation"
  | "parsedPrice"
  | "parsedQuantity"
  | "accepted"
  | "rejectionReason"
  | "priceStatus"
  | "priceAssociationDiagnostics"
  | "cartRootBoundingBox"
> {
  return {
    chosenRootStrategy: signals.chosenRootStrategy,
    uniqueProductIdentitiesInRoot: signals.uniqueProductIdentitiesInRoot,
    hasRemoveControl: signals.hasRemoveControl,
    hasSaveForLaterControl: signals.hasSaveForLaterControl,
    hasDecrementControl: signals.hasDecrementControl,
    hasIncrementControl: signals.hasIncrementControl,
    quantityCandidate: signals.quantity.value,
    quantityDetectionSource: signals.quantity.source,
    priceCandidates: signals.price.candidates,
    selectedItemPrice: signals.price.value,
    priceDetectionSource: signals.price.source,
    visible: signals.visible,
    insideAuthoritativeActiveCartContainer: signals.insideAuthoritativeActiveCartContainer,
    sectionAncestry: [],
    ancestorLadder: [],
    parserScore: signals.parserScore,
    selectedRootReason: signals.selectedRootReason,
  };
}

function uniqueProductIdentityCount(links: ProductLinkInfo[]): number {
  return new Set(links.map((link) => link.itemId ?? link.canonicalUrl).filter(Boolean)).size;
}

function productLinkIdentityKey(link: ProductLinkInfo): string | null {
  if (link.itemId) {
    return `item:${link.itemId}`;
  }
  return link.canonicalUrl ? `product:${link.canonicalUrl}` : null;
}

function productIdentityEvidenceKey(
  evidence: ProductIdentityEvidence | null | undefined,
): string | null {
  if (!evidence) {
    return null;
  }
  if (evidence.itemId) {
    return `item:${evidence.itemId}`;
  }
  return evidence.canonicalProductUrl ? `product:${evidence.canonicalProductUrl}` : null;
}

function identitySourceForLink(link: ProductLinkInfo | null): string | null {
  if (!link) {
    return null;
  }
  return link.itemId ? "product-link:item-id" : "product-link:canonical-url";
}

function productLinkFromIdentityEvidence(
  evidence: ProductIdentityEvidence | null,
  pageUrl: string | undefined,
): ProductLinkInfo | null {
  if (!evidence?.representativeLink) {
    return null;
  }
  const rawHref = evidence.representativeLink.getAttribute("href");
  const canonicalUrl =
    evidence.canonicalProductUrl ??
    (rawHref ? canonicalizeWalmartProductUrl(rawHref, pageUrl) : null);
  if (!canonicalUrl) {
    return null;
  }
  return {
    element: evidence.representativeLink,
    canonicalUrl,
    itemId: evidence.itemId ?? deriveWalmartItemId(canonicalUrl),
  };
}

function resolveProductIdentityEvidence(
  links: ProductLinkInfo[],
  pageUrl: string | undefined,
): ProductIdentityEvidence | null {
  const candidates = links.map((link) => {
    const titleEvidence = titleEvidenceFromProductLink(link);
    return {
      link,
      normalizedTitle: titleEvidence.normalizedTitle,
      titleSource: titleEvidence.titleSource,
      score: productIdentityEvidenceScore(link, titleEvidence.normalizedTitle, pageUrl),
    };
  });
  candidates.sort((left, right) => right.score - left.score);
  const best = candidates[0];
  if (!best) {
    return null;
  }
  const bestIdentityLink = links.find((link) => link.itemId === best.link.itemId) ?? best.link;
  return {
    itemId: best.link.itemId ?? bestIdentityLink.itemId,
    canonicalProductUrl: best.link.canonicalUrl ?? bestIdentityLink.canonicalUrl,
    normalizedTitle: best.normalizedTitle,
    representativeLink: best.link.element,
    titleSource: best.titleSource,
  };
}

function productIdentityEvidenceScore(
  link: ProductLinkInfo,
  normalizedTitle: string | null,
  pageUrl: string | undefined,
): number {
  const rawHref = link.element.getAttribute("href") ?? "";
  const canonical = canonicalizeWalmartProductUrl(rawHref, pageUrl);
  return (
    (link.itemId ? 50 : 0) +
    (isElementVisible(link.element) ? 30 : 0) +
    (normalizedTitle ? 25 : 0) +
    (canonical ? 10 : 0) +
    (exclusionReason(link.element) ? -100 : 0) +
    (isLikelyImageOnlyProductLink(link.element) ? -15 : 0)
  );
}

function titleEvidenceFromProductLink(link: ProductLinkInfo): {
  normalizedTitle: string | null;
  titleSource: string | null;
} {
  const candidates = [
    { value: text(link.element, 220), source: "visible product-link text" },
    {
      value: nullableText(link.element.getAttribute("aria-label"), 220),
      source: "product-link aria-label",
    },
    {
      value: nullableText(link.element.getAttribute("title"), 220),
      source: "product-link title attribute",
    },
    {
      value: text(
        link.element.querySelector(
          "[data-testid*='title' i], [data-automation-id*='title' i], h2, h3",
        ),
        220,
      ),
      source: "identity-branch title element",
    },
    {
      value: nullableText(link.element.querySelector("img[alt]")?.getAttribute("alt") ?? null, 220),
      source: "product-link image alt",
    },
    { value: accessibleText(link.element, 220), source: "product-link accessible text" },
  ];

  for (const candidate of candidates) {
    const normalizedTitle = normalizeCartProductTitle(candidate.value ?? "");
    if (normalizedTitle) {
      return { normalizedTitle, titleSource: candidate.source };
    }
  }
  return { normalizedTitle: null, titleSource: null };
}

function titleEvidenceForDiscovery(
  root: Element,
  link: ProductLinkInfo | null,
  evidence: ProductIdentityEvidence | null,
): { normalizedTitle: string | null; titleSource: string | null } {
  if (evidence?.normalizedTitle) {
    return {
      normalizedTitle: evidence.normalizedTitle,
      titleSource: evidence.titleSource
        ? `identity evidence:${evidence.titleSource}`
        : "identity evidence",
    };
  }
  if (evidence?.representativeLink) {
    const normalizedTitle = normalizeCartProductTitle(
      accessibleText(evidence.representativeLink, 220),
    );
    if (normalizedTitle) {
      return { normalizedTitle, titleSource: "representative-link accessible text" };
    }
  }
  if (link) {
    const linkTitle = titleEvidenceFromProductLink(link);
    if (linkTitle.normalizedTitle) {
      return linkTitle;
    }
  }
  const rootTitle = normalizeCartProductTitle(firstText(root, TITLE_SELECTORS, 220));
  if (rootTitle) {
    return { normalizedTitle: rootTitle, titleSource: "root title selector" };
  }
  const dataTitle = normalizeCartProductTitle(
    nullableText(root.getAttribute("data-title"), 220) ?? "",
  );
  if (dataTitle) {
    return { normalizedTitle: dataTitle, titleSource: "root data-title" };
  }
  return { normalizedTitle: null, titleSource: null };
}

function isLikelyImageOnlyProductLink(link: Element): boolean {
  return !text(link, 80) && Boolean(link.querySelector("img"));
}

function identityEvidenceBelongsToRoot(
  root: Element,
  pageUrl: string | undefined,
  evidence: ProductIdentityEvidence | null | undefined,
): boolean {
  if (!evidence?.normalizedTitle) {
    return false;
  }
  if (
    evidence.representativeLink &&
    !root.contains(evidence.representativeLink) &&
    root !== evidence.representativeLink
  ) {
    return false;
  }
  const evidenceKey = productIdentityEvidenceKey(evidence);
  if (!evidenceKey) {
    return false;
  }
  return collectProductLinks(root, pageUrl).some(
    (link) => productLinkIdentityKey(link) === evidenceKey,
  );
}

function rootElementSize(root: Element): number {
  return root.querySelectorAll("*").length;
}

function extractCartQuantity(root: Element): QuantityExtraction {
  const explicit = parseQuantity(root.getAttribute("data-quantity"));
  if (explicit !== null) {
    return { value: explicit, source: "data-quantity", candidates: [explicit] };
  }
  for (const element of Array.from(root.querySelectorAll(QUANTITY_SELECTOR))) {
    const quantity = parseQuantityFromControl(element);
    if (quantity.value !== null) {
      return quantity;
    }
  }
  const stepper = parseQuantityFromStepper(root);
  if (stepper.value !== null) {
    return stepper;
  }
  return { value: null, source: null, candidates: [] };
}

function parseQuantityFromControl(element: Element): QuantityExtraction {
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
    text(element, 80),
  ];
  for (const candidate of candidates) {
    const sanitized = sanitizeText(candidate ?? "", 80);
    if (!sanitized || /increase|decrease|remove|save|add\s+one/i.test(sanitized)) {
      continue;
    }
    const explicit = sanitized.match(
      /\b(?:qty|quantity|current\s+quantity|in\s+cart)\D*([0-9]{1,2})\b/i,
    );
    const standalone = sanitized.match(/^([0-9]{1,2})$/);
    const parsed = explicit?.[1] ?? standalone?.[1];
    if (parsed) {
      const quantity = Number(parsed);
      if (Number.isInteger(quantity) && quantity >= 0 && quantity <= 99) {
        return {
          value: quantity,
          source: quantitySourceForElement(element),
          candidates: [quantity],
        };
      }
    }
  }
  return { value: null, source: null, candidates: [] };
}

function parseQuantityFromStepper(root: Element): QuantityExtraction {
  const controls = Array.from(root.querySelectorAll(INTERACTIVE_SELECTOR)).filter((control) =>
    isElementVisible(control),
  );
  const decrement = controls.find((control) =>
    DECREMENT_PATTERN.test(accessibleText(control, 140)),
  );
  const increment = controls.find((control) =>
    INCREMENT_PATTERN.test(accessibleText(control, 140)),
  );
  if (!decrement || !increment) {
    return { value: null, source: null, candidates: [] };
  }
  const scope = smallestCommonAncestor(decrement, increment, root);
  const values = Array.from(
    scope.querySelectorAll("input, select, [aria-valuenow], [aria-label], span, div"),
  )
    .filter((element) => element !== decrement && element !== increment)
    .map((element) => parseQuantityFromControl(element))
    .find((quantity) => quantity.value !== null);
  return values?.value !== null && values?.value !== undefined
    ? { ...values, source: `stepper:${values.source}` }
    : { value: null, source: null, candidates: [] };
}

function quantitySourceForElement(element: Element): string {
  if (element.getAttribute("aria-valuenow")) {
    return "aria-valuenow";
  }
  if (element.getAttribute("aria-label")) {
    return "aria-label quantity";
  }
  if (element.matches("input")) {
    return "input value";
  }
  if (element.matches("select")) {
    return "selected quantity";
  }
  return "stepper visible value";
}

function extractCartItemPrice(root: Element): PriceExtraction {
  const explicit = parsePrice(root.getAttribute("data-unit-price"));
  if (explicit !== null) {
    return { value: explicit, source: "data-unit-price", candidates: [explicit] };
  }
  return firstPriceExtraction(root, PRICE_SELECTORS);
}

function resolveAssociatedCartItemPrice(
  root: Element,
  signals: CartRootSignals,
  pageUrl: string | undefined,
): ResolvedCartItemPrice {
  const diagnostics = cartItemPriceAssociationDiagnostics(root, pageUrl);
  const selected = diagnostics.find((candidate) => candidate.selected);
  if (selected?.parsedCurrencyCandidates[0] !== undefined) {
    const value = selected.parsedCurrencyCandidates[0];
    return {
      price: {
        value,
        source: `associated item price:${priceSourceFromDiagnostic(selected)}`,
        candidates: uniqueMoney([
          value,
          ...signals.price.candidates,
          ...diagnostics.flatMap((candidate) => candidate.parsedCurrencyCandidates),
        ]),
      },
      status: "resolved",
      diagnostics,
    };
  }
  return {
    price: {
      value: null,
      source: null,
      candidates: uniqueMoney([
        ...signals.price.candidates,
        ...diagnostics.flatMap((candidate) => candidate.parsedCurrencyCandidates),
      ]),
    },
    status: "unavailable",
    diagnostics,
  };
}

function cartItemPriceAssociationDiagnostics(
  root: Element,
  pageUrl: string | undefined,
): WalmartCartPriceAssociationDiagnostic[] {
  const diagnostics: WalmartCartPriceAssociationDiagnostic[] = [];
  const seen = new Set<Element>();
  let selected = false;
  for (const searchRoot of associatedPriceSearchRoots(root, pageUrl)) {
    for (const element of priceAssociationElements(searchRoot)) {
      if (seen.has(element) || diagnostics.length >= 24) {
        continue;
      }
      seen.add(element);
      const parsedCurrencyCandidates = priceCandidatesFromElement(element);
      if (!hasPriceAssociationSignal(element, parsedCurrencyCandidates)) {
        continue;
      }
      const reason = priceAssociationRejectionReason(element, parsedCurrencyCandidates);
      const shouldSelect = !selected && reason === null;
      if (shouldSelect) {
        selected = true;
      }
      diagnostics.push({
        cartRootBoundingBox: safeRect(root),
        tagName: element.tagName.toLowerCase(),
        safeAttributes: safeAttributeSnapshot(element),
        accessibleLabel: nullableText(accessibleText(element, 160), 160),
        parsedCurrencyCandidates,
        boundingBox: safeRect(element),
        nearestCommonAncestor: elementSummary(nearestCommonAncestor(root, element)),
        insideActiveCart: isInsideAuthoritativeActiveCartContainer(element),
        insideSummary: hasExcludedAncestor(element, isSummaryElement),
        insideRecommendation: hasExcludedAncestor(element, isRecommendationElement),
        insideSavedForLater: hasExcludedAncestor(element, isSavedForLaterElement),
        insidePromotion: hasExcludedAncestor(element, isPromotionalElement),
        selected: shouldSelect,
        reason: shouldSelect
          ? "selected item-local price"
          : (reason ?? "alternate item-local price candidate"),
      });
    }
  }
  return diagnostics;
}

function associatedPriceSearchRoots(root: Element, pageUrl: string | undefined): Element[] {
  const roots: Element[] = [];
  let current: Element | null = root;
  for (let depth = 0; current && depth < 8; depth += 1) {
    if (isDocumentBoundary(current)) {
      break;
    }
    if (!isElementVisible(current) || exclusionReason(current)) {
      break;
    }
    if (uniqueProductIdentityCount(collectProductLinks(current, pageUrl)) > 1) {
      break;
    }
    roots.push(current);
    if (rootElementSize(current) > 450) {
      break;
    }
    current = current.parentElement;
  }
  return roots;
}

function priceAssociationElements(root: Element): Element[] {
  const elements = [
    ...(hasPriceAssociationSignal(root, priceCandidatesFromElement(root)) ? [root] : []),
    ...Array.from(root.querySelectorAll(PRICE_ASSOCIATION_SELECTOR)),
  ];
  return elements.filter((element) => isElementVisible(element));
}

function hasPriceAssociationSignal(element: Element, parsedCurrencyCandidates: number[]): boolean {
  if (parsedCurrencyCandidates.length > 0) {
    return true;
  }
  return /\$|current\s+price|price|characteristic|mantissa/i.test(accessibleText(element, 160));
}

function priceAssociationRejectionReason(
  element: Element,
  parsedCurrencyCandidates: number[],
): string | null {
  if (!isElementVisible(element)) {
    return "hidden or inactive";
  }
  if (hasExcludedAncestor(element, isSummaryElement)) {
    return "excluded summary";
  }
  if (hasExcludedAncestor(element, isRecommendationElement)) {
    return "excluded recommendation";
  }
  if (hasExcludedAncestor(element, isSavedForLaterElement)) {
    return "excluded saved for later";
  }
  if (hasExcludedAncestor(element, isPromotionalElement)) {
    return "excluded promotion";
  }
  if (!isInsideAuthoritativeActiveCartContainer(element)) {
    return "outside authoritative active cart container";
  }
  const label = accessibleText(element, 180);
  if (isItemPriceContextExcluded(element, label)) {
    return "not item-local current price";
  }
  if (parsedCurrencyCandidates.length === 0) {
    return "no currency candidate";
  }
  return null;
}

function priceSourceFromDiagnostic(diagnostic: WalmartCartPriceAssociationDiagnostic): string {
  return sanitizeText(
    [
      diagnostic.safeAttributes["data-testid"],
      diagnostic.safeAttributes["data-automation-id"],
      diagnostic.safeAttributes["aria-label"],
      diagnostic.tagName,
    ]
      .filter(Boolean)
      .join(":"),
    140,
  );
}

function elementSummary(element: Element | null): WalmartElementSummary | null {
  if (!element) {
    return null;
  }
  return {
    tagName: element.tagName.toLowerCase(),
    safeAttributes: safeAttributeSnapshot(element),
  };
}

function firstPrice(root: Element | ParentNode, selectors: string[]): number | null {
  return firstPriceExtraction(root, selectors).value;
}

function firstPriceExtraction(root: Element | ParentNode, selectors: string[]): PriceExtraction {
  const allCandidates: number[] = [];
  for (const selector of selectors) {
    for (const element of Array.from(root.querySelectorAll(selector))) {
      const label = accessibleText(element, 120);
      if (isItemPriceContextExcluded(element, label)) {
        continue;
      }
      const prices = priceCandidatesFromElement(element);
      allCandidates.push(...prices);
      const parsed = prices[0] ?? null;
      if (parsed !== null && parsed !== undefined) {
        return {
          value: parsed,
          source: priceSourceForElement(element, selector),
          candidates: uniqueMoney([parsed, ...allCandidates]),
        };
      }
    }
  }
  return { value: null, source: null, candidates: uniqueMoney(allCandidates) };
}

function priceCandidatesFromElement(element: Element): number[] {
  const content = element.getAttribute("content");
  const contentPrice = parsePrice(content);
  if (contentPrice !== null && !PRICE_CONTEXT_EXCLUSION.test(accessibleText(element, 120))) {
    return [contentPrice];
  }
  const label = accessibleText(element, 180);
  const fullCurrencyPrices = parseCurrencyPrices(label);
  const decimalCurrencyPrices = fullCurrencyPrices.filter((price) =>
    new RegExp(`\\$\\s*${escapeMoneyForPattern(price)}`).test(label.replace(/,/g, "")),
  );
  if (decimalCurrencyPrices.length > 0) {
    return uniqueMoney([
      ...decimalCurrencyPrices,
      ...fullCurrencyPrices.filter((price) => !Number.isInteger(price)),
    ]);
  }
  const split = parseSplitPrice(element);
  if (split !== null) {
    return uniqueMoney([split, ...fullCurrencyPrices.filter((price) => !Number.isInteger(price))]);
  }
  const descendantSplit = firstDescendantSplitPrice(element);
  if (descendantSplit !== null) {
    return uniqueMoney([
      descendantSplit,
      ...fullCurrencyPrices.filter((price) => !Number.isInteger(price)),
    ]);
  }
  if (isPartialDollarFragment(element, label)) {
    return [];
  }
  if (fullCurrencyPrices.length > 0) {
    return fullCurrencyPrices;
  }
  return [];
}

function parseCurrencyPrices(value: string): number[] {
  const prices: number[] = [];
  for (const match of value.matchAll(CURRENCY_PATTERN)) {
    if (match[1]) {
      const parsed = Number(match[1].replace(/,/g, ""));
      if (Number.isFinite(parsed) && parsed >= 0) {
        prices.push(roundMoney(parsed));
      }
    }
  }
  return uniqueMoney(prices);
}

function parseSplitPrice(element: Element): number | null {
  const fragments = directSplitPriceFragments(element);
  for (let index = 0; index < fragments.length - 1; index += 1) {
    const dollarFragment = fragments[index];
    const centsFragment = fragments[index + 1];
    if (!dollarFragment || !centsFragment) {
      continue;
    }
    if (!/^\$\s*\d{1,4}$/.test(dollarFragment.text) || !/^\d{2}$/.test(centsFragment.text)) {
      continue;
    }
    const dollars = Number(dollarFragment.text.replace(/[^0-9]/g, ""));
    const cents = Number(centsFragment.text);
    if (Number.isFinite(dollars) && Number.isInteger(cents) && cents >= 0 && cents <= 99) {
      return roundMoney(dollars + cents / 100);
    }
  }
  return null;
}

function isPartialDollarFragment(element: Element, label: string): boolean {
  if (!/^\$\s*\d{1,4}$/.test(label)) {
    return false;
  }
  return Boolean(element.parentElement && parseSplitPrice(element.parentElement) !== null);
}

function firstDescendantSplitPrice(element: Element): number | null {
  for (const child of Array.from(element.querySelectorAll("*"))) {
    const split = parseSplitPrice(child);
    if (split !== null) {
      return split;
    }
  }
  return null;
}

function directSplitPriceFragments(element: Element): Array<{ element: Element; text: string }> {
  return Array.from(element.children)
    .map((child) => ({
      element: child,
      text: sanitizeText(child.textContent ?? "", 20),
    }))
    .filter((fragment) => {
      if (!fragment.text) {
        return false;
      }
      if (fragment.element.children.length === 0) {
        return true;
      }
      return isExplicitSplitPriceFragment(fragment.element);
    });
}

function isExplicitSplitPriceFragment(element: Element): boolean {
  return /(?:price[-_\s])?(?:characteristic|mantissa|fraction|cents?)/i.test(
    [
      element.getAttribute("class"),
      element.getAttribute("data-testid"),
      element.getAttribute("data-automation-id"),
      element.getAttribute("aria-label"),
    ]
      .filter(Boolean)
      .join(" "),
  );
}

function escapeMoneyForPattern(value: number): string {
  return value.toFixed(2).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isItemPriceContextExcluded(element: Element, label: string): boolean {
  const markerText = [
    element.getAttribute("data-testid"),
    element.getAttribute("data-automation-id"),
    element.getAttribute("class"),
    element.getAttribute("aria-label"),
    label,
  ]
    .filter(Boolean)
    .join(" ");
  if (
    /\b(?:subtotal|estimated\s+total|order\s+minimum|minimum|fee|fees|tax|taxes|savings)\b/i.test(
      markerText,
    )
  ) {
    return true;
  }
  if (
    /\b(?:unit[-_\s]?price|per\s+|\/\s*(?:oz|lb|ct|count|each|ea)|cents?\s*\/|cents?\s+per)\b/i.test(
      markerText,
    )
  ) {
    return !/\bcurrent\s+price\b/i.test(markerText);
  }
  return false;
}

function priceSourceForElement(element: Element, selector: string): string {
  const label = [
    element.getAttribute("data-testid"),
    element.getAttribute("data-automation-id"),
    element.getAttribute("itemprop"),
    selector,
  ]
    .filter(Boolean)
    .join(":");
  return sanitizeText(label || "cart item price", 120);
}

function uniqueMoney(values: number[]): number[] {
  return Array.from(new Set(values.map((value) => roundMoney(value))));
}

function smallestCommonAncestor(left: Element, right: Element, fallback: Element): Element {
  let current: Element | null = left;
  while (current && current !== fallback.parentElement) {
    if (current.contains(right)) {
      return current;
    }
    current = current.parentElement;
  }
  return fallback;
}

function nearestCommonAncestor(left: Element, right: Element): Element | null {
  let current: Element | null = left;
  while (current) {
    if (current.contains(right)) {
      return current;
    }
    current = current.parentElement;
  }
  current = right;
  while (current) {
    if (current.contains(left)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function extractCartSummary(root: ParentNode): SummaryExtraction {
  const subtotal = findSummaryCurrency(
    root,
    [
      "[data-testid='cart-subtotal']",
      "[data-smartcart-subtotal]",
      "[data-testid*='subtotal' i]",
      "[data-automation-id*='subtotal' i]",
      ".subtotal",
    ],
    "subtotal",
  );
  const itemCount = findSummaryItemCount(root);
  const estimatedTotal = findSummaryCurrency(
    root,
    [
      "[data-testid*='estimated-total' i]",
      "[data-automation-id*='estimated-total' i]",
      "[aria-label*='estimated total' i]",
      "[class*='estimated-total' i]",
    ],
    "estimated total",
  );
  return {
    subtotal: subtotal.value,
    itemCount,
    estimatedTotal: estimatedTotal.value,
    diagnostics: {
      parsedItemCount: itemCount,
      parsedSubtotal: subtotal.value,
      subtotalSource: subtotal.source,
      subtotalRowLabel: subtotal.rowLabel,
      subtotalCurrencyCandidates: subtotal.candidates,
      itemCountSource: itemCount === null ? null : "subtotal parenthetical item count",
      estimatedTotal: estimatedTotal.value,
      estimatedTotalSource: estimatedTotal.source,
      estimatedTotalCurrencyCandidates: estimatedTotal.candidates,
    },
  };
}

function findSummaryCurrency(
  root: ParentNode,
  selectors: string[],
  labelPattern: "subtotal" | "estimated total",
): { value: number | null; source: string | null; rowLabel: string | null; candidates: number[] } {
  for (const selector of selectors) {
    for (const element of Array.from(root.querySelectorAll(selector))) {
      const label = accessibleText(element, 200);
      if (!new RegExp(labelPattern.replace(" ", "\\s+"), "i").test(label)) {
        continue;
      }
      const prices = summaryCurrencyCandidates(element);
      if (prices.length > 0) {
        return {
          value: prices[prices.length - 1] ?? null,
          source: `${labelPattern}:${selector}`,
          rowLabel: summaryRowLabel(element),
          candidates: prices,
        };
      }
    }
  }
  const candidates = Array.from(root.querySelectorAll("aside, section, div, li")).filter(
    (element) =>
      new RegExp(labelPattern.replace(" ", "\\s+"), "i").test(ownAccessibleText(element, 200)),
  );
  for (const element of candidates) {
    const rowLabel = summaryRowLabel(element);
    if (
      labelPattern === "subtotal" &&
      /\b(?:estimated\s+total|fee|tax|savings)\b/i.test(rowLabel)
    ) {
      continue;
    }
    const prices = summaryCurrencyCandidates(element);
    if (prices.length > 0) {
      return {
        value: prices[prices.length - 1] ?? null,
        source: `${labelPattern}:visible-row`,
        rowLabel,
        candidates: prices,
      };
    }
  }
  return { value: null, source: null, rowLabel: null, candidates: [] };
}

function summaryCurrencyCandidates(element: Element): number[] {
  const direct = priceCandidatesFromElement(element);
  if (direct.length > 0) {
    return direct;
  }
  return uniqueMoney([
    ...parseCurrencyPrices(accessibleText(element, 240)),
    ...Array.from(element.querySelectorAll("*")).flatMap((child) =>
      priceCandidatesFromElement(child),
    ),
  ]);
}

function summaryRowLabel(element: Element): string {
  return sanitizeText(
    ownAccessibleText(element, 120)
      .replace(CURRENCY_PATTERN, " ")
      .replace(/\(\d{1,3}\s+items?\)/gi, " "),
    120,
  );
}

function findSummaryItemCount(root: ParentNode): number | null {
  for (const selector of [
    "[data-testid='cart-item-count']",
    "[data-smartcart-item-count]",
    "[data-testid*='item-count' i]",
  ]) {
    const parsed = parseQuantity(root.querySelector(selector)?.textContent);
    if (parsed !== null) {
      return parsed;
    }
  }
  for (const element of Array.from(
    root.querySelectorAll(
      "[data-testid*='subtotal' i], [data-automation-id*='subtotal' i], .subtotal",
    ),
  )) {
    const match = accessibleText(element, 160).match(/\((\d{1,3})\s+items?\)/i);
    if (match?.[1]) {
      return Number(match[1]);
    }
  }
  return null;
}

function collectProductLinks(
  root: ParentNode,
  pageUrl = "https://www.walmart.com/cart",
): ProductLinkInfo[] {
  const links: ProductLinkInfo[] = [];
  const anchors = [
    ...(isElementNode(root) && root.matches("a[href*='/ip/']") ? [root] : []),
    ...Array.from(root.querySelectorAll("a[href*='/ip/']")),
  ];
  for (const anchor of anchors) {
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
      itemId: deriveWalmartItemId(canonicalUrl),
    });
  }
  return links;
}

function isElementNode(node: ParentNode): node is Element {
  return typeof (node as Element).matches === "function";
}

function firstProductLink(
  root: ParentNode,
  pageUrl = "https://www.walmart.com/cart",
): ProductLinkInfo | null {
  return collectProductLinks(root, pageUrl)[0] ?? null;
}

function exclusionReason(element: Element): CartItemRejectionReason | null {
  if (!isElementVisible(element)) {
    return "hidden or inactive";
  }
  if (hasExcludedAncestor(element, isSummaryElement)) {
    return "excluded summary";
  }
  if (hasExcludedAncestor(element, isRecommendationElement)) {
    return "excluded recommendation";
  }
  if (hasExcludedAncestor(element, isPromotionalElement)) {
    return "excluded promotion";
  }
  if (hasExcludedAncestor(element, isSavedForLaterElement)) {
    return "excluded saved for later";
  }
  return null;
}

function hasExcludedAncestor(element: Element, predicate: (element: Element) => boolean): boolean {
  let current: Element | null = element;
  for (let depth = 0; current && depth < 20; depth += 1) {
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
  return (
    element.matches(RECOMMENDATION_SELECTOR) ||
    RECOMMENDATION_TEXT_PATTERN.test(ownAccessibleText(element, 180))
  );
}

function isPromotionalElement(element: Element): boolean {
  return (
    element.matches(PROMOTION_SELECTOR) ||
    PROMOTION_TEXT_PATTERN.test(ownAccessibleText(element, 220))
  );
}

function isSavedForLaterElement(element: Element): boolean {
  return (
    element.matches(SAVED_FOR_LATER_SELECTOR) ||
    SAVED_FOR_LATER_TEXT_PATTERN.test(ownAccessibleText(element, 220))
  );
}

function isSummaryElement(element: Element): boolean {
  return element.matches(SUMMARY_SELECTOR) && !element.matches(EXPLICIT_CART_LINE_SELECTOR);
}

function isDocumentBoundary(element: Element): boolean {
  return ["body", "html", "main"].includes(element.tagName.toLowerCase());
}

function incrementExclusion(
  diagnostics: WalmartCartParserDiagnostics,
  reason: CartItemRejectionReason,
): void {
  if (reason === "excluded recommendation") {
    diagnostics.recommendationCardCountExcluded += 1;
  }
  if (reason === "excluded promotion") {
    diagnostics.promotionalPanelsExcluded += 1;
  }
}

function isInsideAuthoritativeActiveCartContainer(element: Element): boolean {
  return (
    isElementVisible(element) &&
    uniqueProductIdentityCount(collectProductLinks(element)) <= 1 &&
    !hasExcludedAncestor(element, isRecommendationElement) &&
    !hasExcludedAncestor(element, isPromotionalElement) &&
    !hasExcludedAncestor(element, isSavedForLaterElement) &&
    !hasExcludedAncestor(element, isSummaryElement)
  );
}

function isElementVisible(element: Element): boolean {
  let current: Element | null = element;
  for (let depth = 0; current && depth < 12; depth += 1) {
    const hiddenAttribute = current.getAttribute("hidden");
    const ariaHidden = current.getAttribute("aria-hidden");
    const style = current.getAttribute("style") ?? "";
    const type = current.getAttribute("type");
    if (
      hiddenAttribute !== null ||
      ariaHidden === "true" ||
      /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0/i.test(style) ||
      (current.tagName.toLowerCase() === "input" && type === "hidden")
    ) {
      return false;
    }
    if (isDocumentBoundary(current)) {
      break;
    }
    current = current.parentElement;
  }
  return true;
}

function rootSelectionReason(signals: CartRootSignals, score: number): string {
  if (!signals.visible) {
    return "hidden or inactive";
  }
  if (!signals.insideAuthoritativeActiveCartContainer) {
    return "outside authoritative active cart container";
  }
  if (signals.uniqueProductIdentitiesInRoot !== 1) {
    return "root does not contain exactly one active-cart product identity";
  }
  if (!signals.hasRemoveControl && !signals.hasSaveForLaterControl) {
    return "missing active-cart action control";
  }
  if (
    signals.quantity.value === null &&
    !(signals.hasDecrementControl && signals.hasIncrementControl)
  ) {
    return "missing quantity stepper";
  }
  return `active cart root score ${score}`;
}

function recordExcludedProductDiagnostics(
  diagnostics: WalmartCartParserDiagnostics,
  element: Element,
  pageUrl: string | undefined,
  reason: CartItemRejectionReason,
): void {
  if (diagnostics.excludedProductSamples.length >= 12) {
    return;
  }
  const link = firstProductLink(element, pageUrl);
  if (!link) {
    return;
  }
  const signals = cartRootSignals(element, pageUrl, "excluded-product");
  diagnostics.excludedProductSamples.push({
    itemId: link.itemId,
    canonicalProductPath: productPath(link.canonicalUrl),
    normalizedTitle:
      normalizeCartProductTitle(
        firstText(element, TITLE_SELECTORS, 220) || text(link.element, 220) || text(element, 220),
      ) || null,
    rejectionReason: reason,
    visible: isElementVisible(element),
    sectionAncestry: sectionAncestry(element),
    hasRemoveControl: signals.hasRemoveControl,
    hasSaveForLaterControl: signals.hasSaveForLaterControl,
    hasDecrementControl: signals.hasDecrementControl,
    hasIncrementControl: signals.hasIncrementControl,
    quantityCandidates: signals.quantity.candidates,
    priceCandidates: signals.price.candidates,
    ancestorLadder: ancestorLadderForElement(link.element, pageUrl, null, reason),
  });
}

function ancestorLadderForElement(
  element: Element,
  pageUrl: string | undefined,
  selectedRoot: Element | null,
  reason: string | null,
): WalmartCartAncestorDiagnostic[] {
  const ladder: WalmartCartAncestorDiagnostic[] = [];
  let current: Element | null = element;
  for (let level = 0; current && level < 10; level += 1) {
    const signals = cartRootSignals(current, pageUrl, `ancestor-level-${level}`);
    const ids = collectProductLinks(current, pageUrl).map((link) => link.itemId);
    ladder.push({
      level,
      tagName: current.tagName.toLowerCase(),
      role: nullableText(current.getAttribute("role"), 40),
      safeAttributes: safeAttributeSnapshot(current),
      visible: isElementVisible(current),
      boundingBox: safeBoundingBox(current),
      itemIds: Array.from(new Set(ids)),
      hasTitle:
        Boolean(firstText(current, TITLE_SELECTORS, 220)) ||
        Boolean(nullableText(current.getAttribute("data-title"), 220)),
      hasPriceLikeContent: signals.price.candidates.length > 0,
      currencyCandidates: signals.price.candidates,
      hasRemoveControl: signals.hasRemoveControl,
      hasSaveForLaterControl: signals.hasSaveForLaterControl,
      hasDecrementControl: signals.hasDecrementControl,
      hasIncrementControl: signals.hasIncrementControl,
      quantityCandidates: signals.quantity.candidates,
      sectionHeading: nearestSectionHeading(current),
      insideAuthoritativeActiveCartContainer: signals.insideAuthoritativeActiveCartContainer,
      parserScore: signals.parserScore,
      selected: current === selectedRoot,
      reason: current === selectedRoot ? reason : signals.selectedRootReason,
    });
    if (isDocumentBoundary(current)) {
      break;
    }
    current = current.parentElement;
  }
  return ladder;
}

function safeAttributeSnapshot(element: Element): Record<string, string> {
  const allowed = ["data-testid", "data-automation-id", "data-item-id", "aria-label"];
  const snapshot: Record<string, string> = {};
  for (const name of allowed) {
    const value = nullableText(element.getAttribute(name), 80);
    if (value) {
      snapshot[name] = value;
    }
  }
  return snapshot;
}

function safeBoundingBox(element: Element): { width: number; height: number } {
  const rect = safeRect(element);
  return {
    width: rect.width,
    height: rect.height,
  };
}

function safeRect(element: Element): WalmartSafeRect {
  if (typeof element.getBoundingClientRect !== "function") {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const box = element.getBoundingClientRect();
  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.max(0, Math.round(box.width)),
    height: Math.max(0, Math.round(box.height)),
  };
}

function sectionAncestry(element: Element): string[] {
  const ancestry: string[] = [];
  let current: Element | null = element;
  for (let depth = 0; current && depth < 8; depth += 1) {
    const heading = nearestSectionHeading(current);
    if (heading && !ancestry.includes(heading)) {
      ancestry.push(heading);
    }
    if (isDocumentBoundary(current)) {
      break;
    }
    current = current.parentElement;
  }
  return ancestry.slice(0, 6);
}

function nearestSectionHeading(element: Element): string | null {
  const labeled = nullableText(element.getAttribute("aria-label"), 80);
  if (labeled) {
    return labeled;
  }
  const heading = element.querySelector("h1,h2,h3,[role='heading']");
  return nullableText(heading?.textContent ?? null, 80);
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
      element.textContent,
    ]
      .filter(Boolean)
      .join(" "),
    maxLength,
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
        .join(" "),
    ]
      .filter(Boolean)
      .join(" "),
    maxLength,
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
  approvedSize: string | null,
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

function compatiblePackageSize(
  lineTitle: string,
  approvedTitle: string,
  approvedSize: string | null,
): boolean {
  const approvedSizes = new Set([
    ...extractPackageSizes(approvedTitle),
    ...extractPackageSizes(approvedSize ?? ""),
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
  return Array.from(
    normalizeCartProductTitle(value).toLowerCase().matchAll(PACKAGE_SIZE_PATTERN),
  ).map((match) => sanitizeText(match[0].replace(/\s+/g, " "), 40));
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
    samples: [],
    excludedProductSamples: [],
    summary: {
      parsedItemCount: null,
      parsedSubtotal: null,
      subtotalSource: null,
      subtotalRowLabel: null,
      subtotalCurrencyCandidates: [],
      itemCountSource: null,
      estimatedTotal: null,
      estimatedTotalSource: null,
      estimatedTotalCurrencyCandidates: [],
    },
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
