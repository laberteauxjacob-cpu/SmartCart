import type {
  CartLine,
  ProductCandidate,
  WalmartFulfillmentMode,
  WalmartStoreSnapshot,
} from "@smartcart/contracts";

export const DEFAULT_BATCH_SEARCH_CONCURRENCY = 3;
export const MIN_BATCH_SEARCH_CONCURRENCY = 1;
export const MAX_BATCH_SEARCH_CONCURRENCY = 4;
export const MAX_BATCH_SEARCH_REQUESTS = 25;
export const DEFAULT_BATCH_SEARCH_CACHE_TTL_MS = 12 * 60 * 1000;

export interface ShoppingManifestRequest {
  requestId: string;
  ingredient: string;
  searchQuery: string;
  quantityNeededText: string;
  preferredPackageText: string;
  maximumPackages: number;
  required: boolean;
  mealUses: string[];
  constraints: string[];
  notes: string;
}

export interface BatchSearchCacheKey {
  query: string;
  store: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null;
  fulfillmentMode: WalmartFulfillmentMode;
  preferredPackageText: string;
  schemaVersion: string;
}

export interface SearchCacheEntry<T> {
  key: string;
  value: T;
  storeKey: string;
  fulfillmentMode: WalmartFulfillmentMode;
  expiresAt: number;
}

export interface BatchRankedProductCandidate extends ProductCandidate {
  localScore: number;
  localScoreExplanation: string;
}

export interface CandidateMatrixEntry {
  requestId: string;
  required: boolean;
  candidates: BatchRankedProductCandidate[];
}

export interface BudgetSelection {
  selectedCandidateIds: Record<string, string>;
  estimatedSubtotal: number;
  overBudget: boolean;
  warnings: string[];
}

export function clampBatchSearchConcurrency(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : DEFAULT_BATCH_SEARCH_CONCURRENCY;
  if (!Number.isFinite(parsed)) {
    return DEFAULT_BATCH_SEARCH_CONCURRENCY;
  }
  return Math.min(
    MAX_BATCH_SEARCH_CONCURRENCY,
    Math.max(MIN_BATCH_SEARCH_CONCURRENCY, Math.floor(parsed)),
  );
}

export function consolidateShoppingManifest(
  requests: ShoppingManifestRequest[],
  maxRequests = MAX_BATCH_SEARCH_REQUESTS,
): ShoppingManifestRequest[] {
  const byIngredient = new Map<string, ShoppingManifestRequest>();
  for (const request of requests) {
    const key = normalizeShoppingText(request.ingredient || request.searchQuery);
    if (!key) {
      continue;
    }
    const existing = byIngredient.get(key);
    if (!existing) {
      byIngredient.set(key, normalizeShoppingRequest(request));
      continue;
    }
    byIngredient.set(key, mergeShoppingRequests(existing, request));
  }
  return Array.from(byIngredient.values())
    .slice(0, maxRequests)
    .map((request) => ({
      ...request,
      mealUses: uniqueStrings(request.mealUses).slice(0, 12),
      constraints: uniqueStrings(request.constraints).slice(0, 12),
    }));
}

export function buildBatchSearchCacheKey(key: BatchSearchCacheKey): string {
  return [
    normalizeShoppingText(key.query),
    normalizeStoreIdentity(key.store),
    key.fulfillmentMode,
    normalizeShoppingText(key.preferredPackageText),
    key.schemaVersion,
  ].join("|");
}

export class BatchSearchCache<T> {
  private readonly entries = new Map<string, SearchCacheEntry<T>>();

  public constructor(
    private readonly ttlMs = DEFAULT_BATCH_SEARCH_CACHE_TTL_MS,
    private readonly now = () => Date.now(),
  ) {}

  public get(key: BatchSearchCacheKey): T | null {
    const cacheKey = buildBatchSearchCacheKey(key);
    const entry = this.entries.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(cacheKey);
      return null;
    }
    return entry.value;
  }

  public set(key: BatchSearchCacheKey, value: T): void {
    const cacheKey = buildBatchSearchCacheKey(key);
    this.entries.set(cacheKey, {
      key: cacheKey,
      value,
      storeKey: normalizeStoreIdentity(key.store),
      fulfillmentMode: key.fulfillmentMode,
      expiresAt: this.now() + this.ttlMs,
    });
  }

  public invalidateForStoreChange(
    store: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null,
  ): void {
    const nextStoreKey = normalizeStoreIdentity(store);
    for (const [key, entry] of this.entries) {
      if (entry.storeKey !== nextStoreKey) {
        this.entries.delete(key);
      }
    }
  }

  public clear(): void {
    this.entries.clear();
  }
}

export function rankProductCandidatesForRequest(options: {
  query: string;
  ingredient: string;
  preferredPackageText: string;
  maximumCandidates: number;
  candidates: ProductCandidate[];
}): BatchRankedProductCandidate[] {
  return options.candidates
    .map((candidate) => scoreCandidate(candidate, options))
    .sort((left, right) => {
      if (right.localScore !== left.localScore) {
        return right.localScore - left.localScore;
      }
      return (
        (left.currentPrice ?? Number.MAX_SAFE_INTEGER) -
        (right.currentPrice ?? Number.MAX_SAFE_INTEGER)
      );
    })
    .slice(0, Math.max(1, Math.min(5, options.maximumCandidates)));
}

export function selectBudgetAwareCandidates(
  matrix: CandidateMatrixEntry[],
  budget: number | null,
): BudgetSelection {
  const selected = new Map<string, BatchRankedProductCandidate>();
  const warnings: string[] = [];
  for (const entry of matrix) {
    const firstInStock = entry.candidates.find(
      (candidate) => candidate.inStock && candidate.currentPrice !== null,
    );
    const fallback = entry.candidates[0] ?? null;
    if (!firstInStock && entry.required) {
      warnings.push(`No priced candidate was available for ${entry.requestId}.`);
    }
    if (firstInStock ?? fallback) {
      selected.set(entry.requestId, (firstInStock ?? fallback)!);
    }
  }

  if (budget !== null) {
    let improved = true;
    while (estimatedSubtotal(selected) > budget && improved) {
      improved = false;
      for (const entry of matrix) {
        const current = selected.get(entry.requestId);
        if (!current) {
          continue;
        }
        const cheaper = entry.candidates
          .filter((candidate) => candidate.inStock && candidate.currentPrice !== null)
          .filter(
            (candidate) =>
              (candidate.currentPrice ?? 0) < (current.currentPrice ?? Number.MAX_SAFE_INTEGER),
          )
          .sort((left, right) => {
            const priceDelta = (left.currentPrice ?? 0) - (right.currentPrice ?? 0);
            return priceDelta !== 0 ? priceDelta : right.localScore - left.localScore;
          })[0];
        if (cheaper && current.localScore - cheaper.localScore <= 25) {
          selected.set(entry.requestId, cheaper);
          improved = true;
        }
      }
    }
  }

  const subtotal = roundMoney(estimatedSubtotal(selected));
  return {
    selectedCandidateIds: Object.fromEntries(
      Array.from(selected.entries()).map(([requestId, candidate]) => [
        requestId,
        candidate.candidateId,
      ]),
    ),
    estimatedSubtotal: subtotal,
    overBudget: budget !== null && subtotal > budget,
    warnings,
  };
}

export function existingCartSatisfiesRequest(
  line: CartLine,
  request: { ingredient: string; query: string },
): boolean {
  const title = normalizeShoppingText(line.title);
  const ingredient = normalizeShoppingText(request.ingredient);
  const query = normalizeShoppingText(request.query);
  return Boolean(
    title &&
    ((ingredient.length >= 4 && title.includes(ingredient)) ||
      query
        .split(" ")
        .filter((term) => term.length > 3)
        .some((term) => title.includes(term))),
  );
}

function normalizeShoppingRequest(request: ShoppingManifestRequest): ShoppingManifestRequest {
  return {
    requestId: stableRequestId(request.requestId || request.ingredient || request.searchQuery),
    ingredient: request.ingredient.trim(),
    searchQuery: request.searchQuery.trim(),
    quantityNeededText: request.quantityNeededText.trim(),
    preferredPackageText: request.preferredPackageText.trim(),
    maximumPackages: Math.max(1, Math.min(4, Math.floor(request.maximumPackages || 1))),
    required: request.required,
    mealUses: uniqueStrings(request.mealUses),
    constraints: uniqueStrings(request.constraints),
    notes: request.notes.trim(),
  };
}

function mergeShoppingRequests(
  left: ShoppingManifestRequest,
  right: ShoppingManifestRequest,
): ShoppingManifestRequest {
  return {
    ...left,
    requestId: stableRequestId(left.requestId),
    quantityNeededText: combineText(left.quantityNeededText, right.quantityNeededText),
    preferredPackageText: combineText(left.preferredPackageText, right.preferredPackageText),
    maximumPackages: Math.max(left.maximumPackages, right.maximumPackages),
    required: left.required || right.required,
    mealUses: uniqueStrings([...left.mealUses, ...right.mealUses]),
    constraints: uniqueStrings([...left.constraints, ...right.constraints]),
    notes: combineText(left.notes, right.notes),
  };
}

function scoreCandidate(
  candidate: ProductCandidate,
  request: {
    query: string;
    ingredient: string;
    preferredPackageText: string;
  },
): BatchRankedProductCandidate {
  const title = normalizeShoppingText(candidate.title);
  const queryTerms = importantTerms(`${request.query} ${request.ingredient}`);
  const matchedTerms = queryTerms.filter((term) => title.includes(term));
  const relevance = queryTerms.length === 0 ? 0 : (matchedTerms.length / queryTerms.length) * 35;
  const packageScore = practicalPackageScore(candidate.sizeText, request.preferredPackageText);
  const availabilityScore =
    candidate.inStock && candidate.addButtonVisible ? 22 : candidate.inStock ? 12 : -35;
  const priceScore = practicalPriceScore(candidate.currentPrice);
  const unitPriceScore = candidate.unitPriceText ? 3 : 0;
  const sponsoredPenalty = candidate.sponsored ? -8 : 0;
  const reviewScore = Math.min(5, Math.log10((candidate.reviewCount ?? 0) + 1) * 2);
  const ratingScore = candidate.rating === null ? 0 : Math.max(0, candidate.rating - 3.5) * 2;
  const localScore = roundMoney(
    relevance +
      packageScore +
      availabilityScore +
      priceScore +
      unitPriceScore +
      sponsoredPenalty +
      reviewScore +
      ratingScore,
  );
  const explanation = [
    `${Math.round(relevance)} relevance`,
    `${Math.round(packageScore)} package`,
    candidate.inStock ? "in stock" : "not in stock",
    candidate.sponsored ? "sponsored penalty" : "organic",
    candidate.currentPrice === null ? "price unavailable" : `$${candidate.currentPrice.toFixed(2)}`,
  ].join("; ");
  return {
    ...candidate,
    localScore,
    localScoreExplanation: explanation,
  };
}

function practicalPackageScore(sizeText: string | null, preferredPackageText: string): number {
  const size = parsePrimaryPackageSize(sizeText);
  const preferred = parsePreferredRange(preferredPackageText);
  if (!size || !preferred || size.unit !== preferred.unit) {
    return 8;
  }
  if (size.amount >= preferred.min && size.amount <= preferred.max) {
    return 20;
  }
  if (size.amount > preferred.max * 2) {
    return -18;
  }
  if (size.amount > preferred.max) {
    return 4;
  }
  return 6;
}

function practicalPriceScore(price: number | null): number {
  if (price === null) {
    return 0;
  }
  if (price <= 3) {
    return 12;
  }
  if (price <= 8) {
    return 10;
  }
  if (price <= 15) {
    return 6;
  }
  if (price <= 25) {
    return 1;
  }
  return -8;
}

function parsePrimaryPackageSize(sizeText: string | null): { amount: number; unit: string } | null {
  const match = String(sizeText ?? "").match(
    /(\d+(?:\.\d+)?)\s*(lb|lbs|pound|pounds|oz|ounce|ounces|ct|count|pack)/i,
  );
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return { amount: Number(match[1]), unit: normalizeUnit(match[2]) };
}

function parsePreferredRange(value: string): { min: number; max: number; unit: string } | null {
  const text = value.toLowerCase();
  const range = text.match(
    /(\d+(?:\.\d+)?)\s*(?:to|-)\s*(\d+(?:\.\d+)?)\s*(lb|lbs|pounds?|oz|ounces?|ct|count|pack)/i,
  );
  if (range?.[1] && range[2] && range[3]) {
    return { min: Number(range[1]), max: Number(range[2]), unit: normalizeUnit(range[3]) };
  }
  const single = text.match(/(\d+(?:\.\d+)?)\s*(lb|lbs|pounds?|oz|ounces?|ct|count|pack)/i);
  if (single?.[1] && single[2]) {
    const amount = Number(single[1]);
    return { min: amount * 0.75, max: amount * 1.35, unit: normalizeUnit(single[2]) };
  }
  return null;
}

function normalizeUnit(value: string): string {
  const normalized = value.toLowerCase();
  if (/^lb|pound/.test(normalized)) {
    return "lb";
  }
  if (/^oz|ounce/.test(normalized)) {
    return "oz";
  }
  if (/^ct|count/.test(normalized)) {
    return "ct";
  }
  return "pack";
}

function importantTerms(value: string): string[] {
  return uniqueStrings(
    normalizeShoppingText(value)
      .split(" ")
      .filter(
        (term) =>
          term.length > 2 && !["and", "the", "for", "with", "family", "pack"].includes(term),
      ),
  );
}

function combineText(left: string, right: string): string {
  const values = uniqueStrings([left, right].filter(Boolean));
  return values.join("; ").slice(0, 240);
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function normalizeShoppingText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeStoreIdentity(
  store: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null,
): string {
  if (!store) {
    return "unknown-store";
  }
  return `${store.visibleStoreId ?? "no-id"}:${store.normalizedStoreKey}`;
}

function stableRequestId(value: string): string {
  const normalized = normalizeShoppingText(value).replace(/\s+/g, "-").slice(0, 64);
  return normalized || "shopping-request";
}

function estimatedSubtotal(selected: Map<string, BatchRankedProductCandidate>): number {
  return Array.from(selected.values()).reduce(
    (sum, candidate) => sum + (candidate.currentPrice ?? 0),
    0,
  );
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
