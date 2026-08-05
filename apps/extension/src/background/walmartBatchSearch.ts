import type {
  BatchSearchResult,
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  BatchSearchWalmartRequest,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
} from "@smartcart/contracts";
import { BatchSearchWalmartRequestSchema } from "@smartcart/contracts";
import {
  BatchSearchCache,
  clampBatchSearchConcurrency,
  existingCartSatisfiesRequest,
  rankProductCandidatesForRequest,
} from "@smartcart/retailer-core/walmart-batch-shopping";
import {
  evaluateManifestCartCoverage,
  requestWithManifestCartCoverage,
} from "./manifestCartCoverage.js";
import { WALMART_HUMAN_VERIFICATION_DIAGNOSTIC } from "./walmartHumanVerification.js";

export type BatchSearchTabResultStatus = "complete" | "no_results" | "failed" | "challenge";

export interface BatchSearchTabResult {
  status: BatchSearchTabResultStatus;
  candidates: ProductCandidate[];
  diagnosticCode: string | null;
}

export interface BatchSearchTab {
  id: number;
}

export interface WalmartBatchSearchDeps {
  concurrency: number;
  schemaVersion: string;
  now?: () => number;
  createSearchTab: (url: string) => Promise<BatchSearchTab>;
  closeTab: (tabId: number) => Promise<void>;
  buildSearchUrl: (query: string) => string;
  searchRequestInTab: (
    tabId: number,
    request: BatchSearchWalmartRequest,
    attempt: number,
  ) => Promise<BatchSearchTabResult>;
  readCurrentCart: () => Promise<CartSnapshot>;
  readCurrentContext: () => Promise<RetailerContext | null>;
  cache?: BatchSearchCache<BatchSearchResult>;
}

export async function executeWalmartBatchSearch(
  input: BatchSearchWalmartProductsInput | unknown,
  deps: WalmartBatchSearchDeps,
): Promise<BatchSearchWalmartProductsOutput> {
  const parsed = parseBatchSearchInput(input);
  const startedAt = (deps.now ?? Date.now)();
  const batchId = makeBatchId(parsed.jobId, startedAt);
  const concurrency = clampBatchSearchConcurrency(deps.concurrency);
  const context = await readContextOrNull(deps);
  const store = context?.storeContext ?? null;
  const fulfillmentMode = context?.fulfillmentMode ?? "unknown";
  deps.cache?.invalidateForStoreChange(store);
  const cart = await deps.readCurrentCart();
  const resultsByRequestId = new Map<string, BatchSearchResult>();
  const pendingRequests: BatchSearchWalmartRequest[] = [];
  const coverageByRequestId = new Map<string, NonNullable<BatchSearchResult["manifestCartCoverage"]>>();
  let internalSearchCount = 0;
  let cacheHitCount = 0;
  let retryCount = 0;
  let challengeDetected = false;

  for (const request of parsed.requests) {
    const manifestCoverage =
      parsed.mode === "recipe_manifest" ? evaluateManifestCartCoverage(cart.items, request) : null;
    if (manifestCoverage) {
      coverageByRequestId.set(request.requestId, manifestCoverage);
      if (manifestCoverage.status === "fully_covered") {
        resultsByRequestId.set(request.requestId, {
          requestId: request.requestId,
          query: request.query,
          status: "already_satisfied",
          candidates: [],
          diagnosticCode: "RECIPE_REQUIREMENT_ALREADY_FULLY_COVERED",
          alreadySatisfiedBy: manifestCoverage.matchedCartLines[0] ?? null,
          manifestCartCoverage: manifestCoverage,
          cacheHit: false,
          retryCount: 0,
        });
        continue;
      }
    } else {
      const alreadySatisfiedBy = cart.items.find((line) =>
        existingCartSatisfiesRequest(line, {
          ingredient: request.ingredient ?? request.query,
          query: request.query,
        }),
      );
      if (alreadySatisfiedBy) {
        resultsByRequestId.set(request.requestId, {
          requestId: request.requestId,
          query: request.query,
          status: "already_satisfied",
          candidates: [],
          diagnosticCode: null,
          alreadySatisfiedBy,
          cacheHit: false,
          retryCount: 0,
        });
        continue;
      }
    }
    const effectiveRequest = requestWithManifestCartCoverage(request, manifestCoverage);

    const cacheKey = {
      query: effectiveRequest.query,
      store,
      fulfillmentMode,
      preferredPackageText: effectiveRequest.preferredPackageText,
      schemaVersion: deps.schemaVersion,
    };
    const cached = parsed.refresh ? null : (deps.cache?.get(cacheKey) ?? null);
    if (cached) {
      resultsByRequestId.set(request.requestId, {
        ...cached,
        requestId: request.requestId,
        query: request.query,
        manifestCartCoverage: manifestCoverage ?? cached.manifestCartCoverage ?? null,
        cacheHit: true,
      });
      cacheHitCount += 1;
      continue;
    }

    pendingRequests.push(effectiveRequest);
  }

  let nextIndex = 0;
  while (nextIndex < pendingRequests.length && !challengeDetected) {
    const wave = pendingRequests.slice(nextIndex, nextIndex + concurrency);
    nextIndex += wave.length;
    const waveResults = await Promise.all(
      wave.map(async (request) => {
        const result = await runSingleBatchRequest(request, deps);
        internalSearchCount += result.searchAttempts;
        retryCount += result.result.retryCount;
        return result;
      }),
    );
    for (const { request, result } of waveResults) {
      resultsByRequestId.set(request.requestId, result);
      if (
        result.diagnosticCode === WALMART_HUMAN_VERIFICATION_DIAGNOSTIC ||
        result.diagnosticCode === "WALMART_CHALLENGE_OR_LOGIN"
      ) {
        challengeDetected = true;
      }
      if (result.status === "complete" || result.status === "no_results") {
        deps.cache?.set(
          {
            query: request.query,
            store,
            fulfillmentMode,
            preferredPackageText: request.preferredPackageText,
            schemaVersion: deps.schemaVersion,
          },
          result,
        );
      }
    }
  }

  if (challengeDetected) {
    for (const request of pendingRequests.slice(nextIndex)) {
      if (!resultsByRequestId.has(request.requestId)) {
        resultsByRequestId.set(
          request.requestId,
          makeFailedResult(request, "BATCH_STOPPED_FOR_CHALLENGE", 0),
        );
      }
    }
  }

  const results = parsed.requests.map(
    (request) => {
      const result =
        resultsByRequestId.get(request.requestId) ??
        makeFailedResult(request, "BATCH_REQUEST_NOT_COMPLETED", 0);
      const coverage = coverageByRequestId.get(request.requestId) ?? result.manifestCartCoverage ?? null;
      return coverage ? { ...result, manifestCartCoverage: coverage } : result;
    },
  );
  const completedCount = results.filter(
    (result) => result.status === "complete" || result.status === "already_satisfied",
  ).length;
  const failedCount = results.length - completedCount;
  const candidateCount = results.reduce((sum, result) => sum + result.candidates.length, 0);
  const status = challengeDetected
    ? "challenge"
    : completedCount === results.length
      ? "complete"
      : completedCount > 0
        ? "partial"
        : "failed";

  return {
    jobId: parsed.jobId,
    batchId,
    status,
    results,
    completedCount,
    failedCount,
    elapsedMs: Math.max(0, Math.floor((deps.now ?? Date.now)() - startedAt)),
    internalSearchCount,
    searchConcurrency: concurrency,
    candidateCount,
    cacheHitCount,
    retryCount,
    storeKey: store?.normalizedStoreKey ?? null,
    fulfillmentMode,
    extensionSchemaVersion: deps.schemaVersion,
    existingCartItems: cart.items,
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

export function parseBatchSearchInput(input: unknown): BatchSearchWalmartProductsInput {
  const value = asRecord(input, "Batch search input must be an object.");
  const mode = value.mode === "recipe_manifest" ? "recipe_manifest" : "direct";
  const manifestId =
    typeof value.manifestId === "string" && value.manifestId.trim()
      ? boundedString(value.manifestId, "manifestId", 1, 120)
      : null;
  const requirementIds = Array.isArray(value.requirementIds)
    ? value.requirementIds.map((entry) => boundedString(entry, "requirementIds", 1, 120)).slice(0, 25)
    : [];
  const requests = value.requests;
  if (!Array.isArray(requests) || requests.length < 1 || requests.length > 25) {
    throw new Error("Batch search requires 1 to 25 shopping requests.");
  }
  return {
    mode,
    jobId: boundedString(value.jobId, "jobId", 1, 80),
    manifestId,
    requirementIds,
    requests: requests.map(parseBatchSearchRequest),
    refresh: value.refresh === true,
  };
}

function parseBatchSearchRequest(input: unknown): BatchSearchWalmartRequest {
  const value = asRecord(input, "Batch search request must be an object.");
  const mealUses = Array.isArray(value.mealUses)
    ? value.mealUses.map((entry) => boundedString(entry, "mealUses", 0, 120)).slice(0, 12)
    : [];
  return BatchSearchWalmartRequestSchema.parse({
    requestId: boundedString(value.requestId, "requestId", 1, 80),
    query: boundedString(value.query, "query", 1, 120),
    ingredient:
      typeof value.ingredient === "string" && value.ingredient.trim()
        ? boundedString(value.ingredient, "ingredient", 1, 120)
        : boundedString(value.query, "query", 1, 120),
    quantityNeededText: boundedString(value.quantityNeededText ?? "", "quantityNeededText", 0, 160),
    preferredPackageText: boundedString(
      value.preferredPackageText ?? "",
      "preferredPackageText",
      0,
      160,
    ),
    maximumCandidates: Math.max(
      1,
      Math.min(5, Math.floor(Number(value.maximumCandidates ?? 5) || 5)),
    ),
    required: value.required !== false,
    mealUses,
    manifestId:
      typeof value.manifestId === "string" && value.manifestId.trim()
        ? boundedString(value.manifestId, "manifestId", 1, 120)
        : null,
    requirementId:
      typeof value.requirementId === "string" && value.requirementId.trim()
        ? boundedString(value.requirementId, "requirementId", 1, 120)
        : null,
    recipeRequirement: value.recipeRequirement ?? null,
  });
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(message);
  }
  return value as Record<string, unknown>;
}

function boundedString(
  value: unknown,
  field: string,
  minLength: number,
  maxLength: number,
): string {
  const text = String(value ?? "")
    .trim()
    .slice(0, maxLength);
  if (text.length < minLength) {
    throw new Error(`Batch search ${field} is required.`);
  }
  return text;
}

export async function runSingleBatchRequest(
  request: BatchSearchWalmartRequest,
  deps: WalmartBatchSearchDeps,
): Promise<{
  request: BatchSearchWalmartRequest;
  result: BatchSearchResult;
  searchAttempts: number;
}> {
  let searchAttempts = 0;
  let retryCount = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let tab: BatchSearchTab | null = null;
    try {
      tab = await deps.createSearchTab(deps.buildSearchUrl(request.query));
      searchAttempts += 1;
      const search = await deps.searchRequestInTab(tab.id, request, attempt);
      if (search.status === "challenge") {
        return {
          request,
          result: makeFailedResult(request, WALMART_HUMAN_VERIFICATION_DIAGNOSTIC, retryCount),
          searchAttempts,
        };
      }
      if (search.status === "complete") {
        const candidates = rankProductCandidatesForRequest({
          query: request.query,
          ingredient: request.ingredient ?? request.query,
          preferredPackageText: request.preferredPackageText,
          maximumCandidates: request.maximumCandidates,
          candidates: search.candidates,
        });
        return {
          request,
          result: {
            requestId: request.requestId,
            query: request.query,
            status: candidates.length > 0 ? "complete" : "no_results",
            candidates,
            diagnosticCode: candidates.length > 0 ? null : "NO_RANKED_CANDIDATES",
            cacheHit: false,
            retryCount,
          },
          searchAttempts,
        };
      }
      if (search.status === "no_results") {
        return {
          request,
          result: {
            requestId: request.requestId,
            query: request.query,
            status: "no_results",
            candidates: [],
            diagnosticCode: search.diagnosticCode ?? "NO_RESULTS",
            cacheHit: false,
            retryCount,
          },
          searchAttempts,
        };
      }
      if (attempt === 0 && shouldRetrySearch(search.diagnosticCode)) {
        retryCount += 1;
        continue;
      }
      return {
        request,
        result: makeFailedResult(
          request,
          search.diagnosticCode ?? "BATCH_SEARCH_FAILED",
          retryCount,
        ),
        searchAttempts,
      };
    } catch (error) {
      if (attempt === 0) {
        retryCount += 1;
        continue;
      }
      return {
        request,
        result: makeFailedResult(
          request,
          error instanceof Error ? error.message : "BATCH_SEARCH_FAILED",
          retryCount,
        ),
        searchAttempts,
      };
    } finally {
      if (tab?.id !== undefined) {
        await deps.closeTab(tab.id).catch(() => undefined);
      }
    }
  }
  return {
    request,
    result: makeFailedResult(request, "BATCH_SEARCH_FAILED", retryCount),
    searchAttempts,
  };
}

export function makeFailedResult(
  request: BatchSearchWalmartRequest,
  diagnosticCode: string,
  retryCount: number,
): BatchSearchResult {
  return {
    requestId: request.requestId,
    query: request.query,
    status: "failed",
    candidates: [],
    diagnosticCode: sanitizeDiagnosticCode(diagnosticCode),
    cacheHit: false,
    retryCount,
  };
}

function shouldRetrySearch(diagnosticCode: string | null): boolean {
  if (!diagnosticCode) {
    return true;
  }
  return /FAILED|REDIRECTED|NOT_READY|NAVIGATION/i.test(diagnosticCode);
}

async function readContextOrNull(deps: WalmartBatchSearchDeps): Promise<RetailerContext | null> {
  try {
    return await deps.readCurrentContext();
  } catch {
    return null;
  }
}

function makeBatchId(jobId: string, startedAt: number): string {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `${jobId}-${Math.floor(startedAt).toString(36)}-${random}`.slice(0, 120);
}

export function sanitizeDiagnosticCode(value: string): string {
  return value.replace(/[^A-Z0-9_:-]+/gi, "_").slice(0, 120);
}
