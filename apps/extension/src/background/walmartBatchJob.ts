import type {
  BatchSearchResult,
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  BatchSearchWalmartRequest,
  CartLine,
  CartSnapshot,
  ManifestCartCoverage,
  ProductCandidate,
  RetailerContext,
  ToolCall,
  WalmartStoreSnapshot,
} from "@smartcart/contracts";
import {
  BatchSearchCache,
  clampBatchSearchConcurrency,
  existingCartSatisfiesRequest,
  rankProductCandidatesForRequest,
} from "@smartcart/retailer-core/walmart-batch-shopping";
import type { SmartCartBuildIdentity } from "../buildIdentity.js";
import {
  makeFailedResult,
  parseBatchSearchInput,
  sanitizeDiagnosticCode,
  type BatchSearchTab,
  type BatchSearchTabResult,
} from "./walmartBatchSearch.js";
import {
  evaluateManifestCartCoverage,
  requestWithManifestCartCoverage,
} from "./manifestCartCoverage.js";
import {
  WALMART_HUMAN_VERIFICATION_DIAGNOSTIC,
  detectWalmartHumanVerification,
  type WalmartHumanVerificationDiagnostic,
} from "./walmartHumanVerification.js";

export const ACTIVE_BATCH_JOB_STORAGE_KEY = "smartcart.activeBatchJob.v1";

const JOB_SCHEMA_VERSION = 1;
const DEFAULT_SETUP_TIMEOUT_MS = 20000;
const DEFAULT_REQUEST_TIMEOUT_MS = 45000;
const DEFAULT_WAVE_TIMEOUT_MS = 75000;
const DEFAULT_HEALTHY_RECIPE_SEARCH_DELAY_MS = 900;
const DEFAULT_SLOW_RECIPE_SEARCH_DELAY_MS = 2250;
const DEFAULT_RETRY_RECIPE_SEARCH_DELAY_MS = 4500;
const DEFAULT_RESUME_RECIPE_SEARCH_DELAY_MS = 2500;
const DEFAULT_DEGRADED_COOLDOWN_MS = 45000;
const DEFAULT_HEALTHY_REQUEST_LATENCY_MS = 8000;
const DEFAULT_RECOVERABLE_RETRY_BACKOFF_MS = 5000;
const MAX_TOTAL_SEARCH_ATTEMPTS = 3;
const MAX_FRESH_TAB_RETRIES = 2;
const POISONED_TAB_CIRCUIT_THRESHOLD = 2;
const RECENT_ATTEMPT_OUTCOME_WINDOW_SIZE = 6;
const RECOVERABLE_FAILURE_WINDOW_SIZE = 12;
const RECOVERABLE_FAILURE_CIRCUIT_THRESHOLD = 4;
const WAVE_TIMEOUT_CIRCUIT_THRESHOLD = 2;
const HEALTHY_FIRST_PASS_PROMOTION_COUNT = 4;
const MAX_RECIPE_SEARCH_CONCURRENCY = 2;
const MIN_MANUAL_RESUME_ATTEMPTS_BEFORE_CIRCUIT = 3;
const ETA_SAMPLE_COUNT = 4;
const MAX_RECENT_SUCCESS_DURATIONS = 12;
const MAX_ATTEMPT_TIMING_RECORDS = 160;

export type BatchJobErrorCode =
  | "BATCH_JOB_ID_MISMATCH"
  | "BATCH_JOB_GENERATION_MISMATCH"
  | "BATCH_WAVE_ALREADY_RUNNING"
  | "BATCH_JOB_TERMINAL"
  | "BATCH_LATE_RESULT_DISCARDED"
  | "BATCH_WORKER_POISONED"
  | "BATCH_JOB_PAUSED"
  | "BATCH_JOB_NOT_FOUND";

export type BatchJobStatus =
  | "running"
  | "cooling_down"
  | "canceling"
  | "human_verification_required"
  | "degraded_pause"
  | "complete"
  | "partial"
  | "challenge"
  | "failed"
  | "canceled";

export interface BatchJobStorage {
  get: () => Promise<PersistedBatchJob | null>;
  set: (job: PersistedBatchJob) => Promise<void>;
  clear: () => Promise<void>;
}

export interface BatchSearchSessionCacheKey {
  query: string;
  store: WalmartStoreSnapshot | null;
  fulfillmentMode: RetailerContext["fulfillmentMode"] | "unknown";
  preferredPackageText: string;
  schemaVersion: string;
}

export interface BatchSearchSessionCache<T> {
  get: (key: BatchSearchSessionCacheKey) => Promise<T | null>;
  set: (key: BatchSearchSessionCacheKey, value: T) => Promise<void>;
  invalidateForStoreChange?: (store: WalmartStoreSnapshot | null) => Promise<void>;
}

export interface BatchJobIdentity {
  jobId?: string | null;
  batchId?: string | null;
  expectedGeneration?: number | null;
}

export interface BatchJobErrorResponse {
  ok: false;
  code: BatchJobErrorCode;
  message: string;
  job: BatchJobSnapshot | null;
}

export type BatchJobResponse = BatchJobSnapshot | BatchJobEmptySnapshot | BatchJobErrorResponse;

export interface WalmartBatchJobDeps {
  storage: BatchJobStorage;
  concurrency: number;
  schemaVersion: string;
  buildIdentity: SmartCartBuildIdentity;
  now?: () => number;
  buildSearchUrl: (query: string) => string;
  createSearchTab: (url: string) => Promise<BatchSearchTab>;
  navigateSearchTab: (tabId: number, url: string) => Promise<void>;
  closeTab: (tabId: number) => Promise<void>;
  searchRequestInTab: (
    tabId: number,
    request: BatchSearchWalmartRequest,
    attempt: number,
    expectedContext: RetailerContext | null,
    parentToolCall: ToolCall,
  ) => Promise<BatchSearchTabResult>;
  readCurrentCart: () => Promise<CartSnapshot>;
  readCurrentContext: () => Promise<RetailerContext | null>;
  cache?: BatchSearchCache<BatchSearchResult>;
  persistentCache?: BatchSearchSessionCache<BatchSearchResult>;
  setupTimeoutMs?: number;
  requestTimeoutMs?: number;
  waveTimeoutMs?: number;
  recipeSearchDelayMs?: number;
  healthyRecipeSearchDelayMs?: number;
  slowRecipeSearchDelayMs?: number;
  retryRecipeSearchDelayMs?: number;
  resumeRecipeSearchDelayMs?: number;
  degradedCooldownMs?: number;
  healthyRequestLatencyMs?: number;
  recoverableRetryBackoffMs?: number;
}

export type BatchSearchPass = "first_pass" | "retry_pass";

export type BatchAttemptOutcome =
  | "success"
  | "no_results"
  | "recoverable_failure"
  | "terminal_failure"
  | "challenge";

export interface BatchCircuitEpoch {
  circuitEpoch: number;
  epochStartedAt: string;
  recentAttemptOutcomes: BatchAttemptOutcome[];
  consecutiveRecoverableFailures: number;
  consecutiveTimeouts: number;
  recentPoisonedWorkerCount: number;
  successfulAttemptsSinceFailure: number;
  automaticCooldownCount: number;
  manualResumeCount: number;
  attemptsSinceEpochStart: number;
  consecutiveHealthyFirstPassSuccesses: number;
  recentSuccessfulDurationsMs: number[];
  cooldownUntil: string | null;
  concurrencyPromotions: number;
  concurrencyDemotions: number;
}

export interface BatchAttemptTiming {
  requestId: string;
  attempt: number;
  tabIdSuffix: string | null;
  searchPass: BatchSearchPass;
  startedAt: string;
  completedAt: string;
  navigationMs: number | null;
  candidateParsingMs: number | null;
  totalMs: number;
  diagnosticCode: string | null;
  outcome: BatchAttemptOutcome;
}

export interface ActiveBatchRequest {
  requestId: string;
  operationId: string;
  waveLeaseId: string;
  generation: number;
  tabId: number;
  slot: number;
  attempt: number;
  searchPass?: BatchSearchPass;
  startedAt: string;
}

export interface BatchRequestAttemptState {
  requestId: string;
  totalAttempts: number;
  freshTabRetries: number;
  lastDiagnosticCode: string | null;
  lastAttemptedAt: string | null;
  nextEligibleAt: string | null;
  lastTabIdSuffix: string | null;
  terminal: boolean;
}

export interface BatchJobProgressMetadata {
  overallTotalRequirements: number | null;
  overallCompletedRequirements: number | null;
  totalBatchCount: number | null;
  currentBatchIndex: number | null;
  currentBatchSize: number | null;
  currentBatchCompleted: number | null;
}

export interface PersistedBatchJob {
  schemaVersion: typeof JOB_SCHEMA_VERSION;
  storageBuildKey: string;
  buildIdentity: SmartCartBuildIdentity;
  batchSchemaVersion: string;
  conversationId: string | null;
  toolCall: ToolCall;
  input: BatchSearchWalmartProductsInput;
  jobId: string;
  batchId: string;
  status: BatchJobStatus;
  generation: number;
  activeWaveLeaseId: string | null;
  activeWaveStartedAt: string | null;
  activeWaveGeneration: number | null;
  startedAt: string;
  updatedAt: string;
  lastProgressAt: string;
  completedAt: string | null;
  searchConcurrency: number;
  currentWave: number;
  internalSearchCount: number;
  cacheHitCount: number;
  retryCount: number;
  candidateCount: number;
  existingCartItems: CartLine[];
  expectedContext: RetailerContext | null;
  expectedStore: WalmartStoreSnapshot | null;
  fulfillmentMode: RetailerContext["fulfillmentMode"] | "unknown";
  manifestCartCoverageByRequestId?: Record<string, ManifestCartCoverage>;
  results: BatchSearchResult[];
  pendingRequestIds: string[];
  retryRequestIds: string[];
  searchPass: BatchSearchPass;
  activeRequests: ActiveBatchRequest[];
  workerTabIds: number[];
  poisonedWorkerTabIds: number[];
  requestAttempts: Record<string, BatchRequestAttemptState>;
  attemptTimings: BatchAttemptTiming[];
  circuit: BatchCircuitEpoch;
  recoverableFailedRequestIds: string[];
  terminalFailedRequestIds: string[];
  challengedRequestIds: string[];
  recoverableFailureWindow: string[];
  waveTimeoutCount: number;
  consecutiveWaveTimeoutCount: number;
  pausedReason: "human_verification" | "degraded_recovery" | null;
  humanVerification: WalmartHumanVerificationDiagnostic | null;
  resumeCount: number;
  concurrencyMode: "direct" | "recipe_conservative" | "challenge_recovery" | "degraded_recovery";
  nextWaveEligibleAt: string | null;
  progress: BatchJobProgressMetadata;
  cancellationRequested: boolean;
  outputDelivered: boolean;
  terminalOutput: BatchSearchWalmartProductsOutput | null;
  diagnosticCode: string | null;
}

export interface BatchJobSnapshot {
  ok: true;
  jobId: string;
  batchId: string;
  status: BatchJobStatus;
  generation: number;
  activeWaveLeaseId: string | null;
  activeWaveGeneration: number | null;
  phase:
    | "BATCH_SEARCHING"
    | "COOLING_DOWN"
    | "HUMAN_VERIFICATION_REQUIRED"
    | "DEGRADED_PAUSE"
    | "OPTIMIZING_CART"
    | "PARTIAL"
    | "FAILED"
    | "CANCELED";
  completed: number;
  total: number;
  failed: number;
  currentWave: number | null;
  elapsedMs: number;
  startedAt: string;
  updatedAt: string;
  lastProgressAt: string;
  searchConcurrency: number;
  internalSearchCount: number;
  cacheHitCount: number;
  retryCount: number;
  candidateCount: number;
  activeRequestIds: string[];
  pendingCount: number;
  workerTabCount: number;
  poisonedWorkerTabCount: number;
  recoverableFailedCount: number;
  terminalFailedCount: number;
  challengedRequestCount: number;
  retryingCount: number;
  retryQueueSize?: number | undefined;
  recoveredRetryCount?: number | undefined;
  resumeCount: number;
  pausedReason: PersistedBatchJob["pausedReason"];
  nextActionDelayMs: number;
  concurrencyMode: PersistedBatchJob["concurrencyMode"];
  overallTotalRequirements: number | null;
  overallCompletedRequirements: number | null;
  totalBatchCount: number | null;
  currentBatchIndex: number | null;
  currentBatchSize: number | null;
  currentBatchCompleted: number | null;
  customerMessage: string | null;
  customerPhase?: "first_pass" | "retrying" | "cooling_down" | "paused" | "optimizing" | undefined;
  currentItemLabel?: string | null | undefined;
  remainingCount?: number | undefined;
  cooldownRemainingMs?: number | undefined;
  approxEtaMs?: number | null | undefined;
  searchPass?: BatchSearchPass | undefined;
  circuitEpoch?: number | undefined;
  automaticCooldownCount?: number | undefined;
  manualResumeCount?: number | undefined;
  concurrencyPromotions?: number | undefined;
  concurrencyDemotions?: number | undefined;
  humanVerification: WalmartHumanVerificationDiagnostic | null;
  cancellationRequested: boolean;
  outputDelivered: boolean;
  diagnosticCode: string | null;
  buildIdentity: SmartCartBuildIdentity;
  toolCall: ToolCall;
  conversationId: string | null;
  terminalOutput: BatchSearchWalmartProductsOutput | null;
  requestAttempts?: Record<string, BatchRequestAttemptState> | undefined;
  attemptTimings?: BatchAttemptTiming[] | undefined;
}

export interface BatchJobEmptySnapshot {
  ok: true;
  job: null;
}

interface SingleRequestRunResult {
  request: BatchSearchWalmartRequest;
  result: BatchSearchResult;
  searchAttempts: number;
  activeRequest: ActiveBatchRequest;
  poisonedTabId: number | null;
  timing: BatchAttemptTiming;
}

interface WaveSettlement {
  settled: Array<PromiseSettledResult<SingleRequestRunResult> | null>;
  waveTimedOut: boolean;
}

interface WaveClaim {
  job: PersistedBatchJob;
  activeRequests: ActiveBatchRequest[];
  waveLeaseId: string;
  generation: number;
}

const activeWaveLeaseKeys = new Set<string>();
let batchJobMutexTail: Promise<void> = Promise.resolve();

export class BatchJobTimeoutError extends Error {
  readonly code: string;

  constructor(code: string, timeoutMs: number) {
    super(`${code}:${timeoutMs}`);
    this.name = "BatchJobTimeoutError";
    this.code = code;
  }
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  code: string,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new BatchJobTimeoutError(code, timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

export function resetBatchJobRuntimeStateForTests(): void {
  activeWaveLeaseKeys.clear();
  batchJobMutexTail = Promise.resolve();
}

async function withBatchJobMutex<T>(run: () => Promise<T>): Promise<T> {
  const previous = batchJobMutexTail;
  let release!: () => void;
  batchJobMutexTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous.catch(() => undefined);
  try {
    return await run();
  } finally {
    release();
  }
}

function makeErrorResponse(
  code: BatchJobErrorCode,
  deps: WalmartBatchJobDeps,
  job: PersistedBatchJob | null,
): BatchJobErrorResponse {
  return {
    ok: false,
    code,
    message: code,
    job: job ? toSnapshot(job, deps) : null,
  };
}

export async function startWalmartBatchJob(
  toolCall: ToolCall,
  conversationId: string | null,
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot> {
  return withBatchJobMutex(async () => {
    const existing = await deps.storage.get();
    if (existing && (isActiveStatus(existing.status) || isPausedStatus(existing.status))) {
      const repaired = await failIfStaleBuild(existing, deps);
      if (
        repaired.status !== existing.status ||
        repaired.diagnosticCode !== existing.diagnosticCode
      ) {
        await deps.storage.set(repaired);
        return toSnapshot(repaired, deps);
      }
      if (
        existing.toolCall.callId === toolCall.callId ||
        existing.jobId === toolCall.arguments.jobId
      ) {
        return toSnapshot(existing, deps);
      }
      throw new Error("BATCH_JOB_ALREADY_RUNNING");
    }

    const internalProgress = parseInternalBatchProgress(toolCall.arguments);
    const input = parseBatchSearchInput(stripInternalBatchProgress(toolCall.arguments));
    const startedAtMs = nowMs(deps);
    const startedAt = isoFromMs(startedAtMs);
    const batchId = makeBatchId(input.jobId, startedAtMs);
    const searchConcurrency = initialSearchConcurrency(input, deps);
    const context = sanitizeRetailerContextForJob(
      await withTimeout(
        readContextOrNull(deps),
        deps.setupTimeoutMs ?? DEFAULT_SETUP_TIMEOUT_MS,
        "BATCH_CONTEXT_TIMEOUT",
      ),
    );
    const store = context?.storeContext ?? null;
    const fulfillmentMode = context?.fulfillmentMode ?? "unknown";
    deps.cache?.invalidateForStoreChange(store);
    await deps.persistentCache?.invalidateForStoreChange?.(store).catch(() => undefined);
    const cart = await withTimeout(
      deps.readCurrentCart(),
      deps.setupTimeoutMs ?? DEFAULT_SETUP_TIMEOUT_MS,
      "BATCH_CART_TIMEOUT",
    );
    const existingCartItems = sanitizeCartLines(cart.items);
    const results: BatchSearchResult[] = [];
    const pendingRequestIds: string[] = [];
    const effectiveRequests: BatchSearchWalmartRequest[] = [];
    const manifestCartCoverageByRequestId: Record<string, ManifestCartCoverage> = {};
    let cacheHitCount = 0;

    for (const request of input.requests) {
      const manifestCoverage =
        input.mode === "recipe_manifest" ? evaluateManifestCartCoverage(existingCartItems, request) : null;
      if (manifestCoverage?.status === "fully_covered") {
        manifestCartCoverageByRequestId[request.requestId] = manifestCoverage;
        results.push({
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
        effectiveRequests.push(request);
        continue;
      }
      if (!manifestCoverage) {
        const alreadySatisfiedBy = existingCartItems.find((line) =>
          existingCartSatisfiesRequest(line, {
            ingredient: request.ingredient ?? request.query,
            query: request.query,
          }),
        );
        if (alreadySatisfiedBy) {
          results.push({
            requestId: request.requestId,
            query: request.query,
            status: "already_satisfied",
            candidates: [],
            diagnosticCode: null,
            alreadySatisfiedBy,
            cacheHit: false,
            retryCount: 0,
          });
          effectiveRequests.push(request);
          continue;
        }
      }
      const effectiveRequest = requestWithManifestCartCoverage(request, manifestCoverage ?? null);
      if (manifestCoverage) {
        manifestCartCoverageByRequestId[request.requestId] = manifestCoverage;
      }
      effectiveRequests.push(effectiveRequest);

      const cacheKey = makeCacheKey(effectiveRequest, store, fulfillmentMode, deps.schemaVersion);
      let cached = input.refresh ? null : (deps.cache?.get(cacheKey) ?? null);
      if (!cached && !input.refresh && deps.persistentCache) {
        cached = await deps.persistentCache.get(cacheKey).catch(() => null);
      }
      if (cached) {
        results.push({
          ...cached,
          requestId: request.requestId,
          query: request.query,
          manifestCartCoverage: manifestCoverage ?? cached.manifestCartCoverage ?? null,
          cacheHit: true,
        });
        cacheHitCount += 1;
        continue;
      }

      pendingRequestIds.push(request.requestId);
    }
    const effectiveInput = { ...input, requests: effectiveRequests };

    let job: PersistedBatchJob = {
      schemaVersion: JOB_SCHEMA_VERSION,
      storageBuildKey: buildStorageKey(deps.buildIdentity),
      buildIdentity: sanitizeBuildIdentity(deps.buildIdentity),
      batchSchemaVersion: deps.schemaVersion,
      conversationId,
      toolCall,
      input: effectiveInput,
      jobId: input.jobId,
      batchId,
      status: "running",
      generation: 0,
      activeWaveLeaseId: null,
      activeWaveStartedAt: null,
      activeWaveGeneration: null,
      startedAt,
      updatedAt: startedAt,
      lastProgressAt: startedAt,
      completedAt: null,
      searchConcurrency,
      currentWave: 0,
      internalSearchCount: 0,
      cacheHitCount,
      retryCount: 0,
      candidateCount: countCandidates(results),
      existingCartItems,
      expectedContext: context,
      expectedStore: store,
      fulfillmentMode,
      manifestCartCoverageByRequestId,
      results,
      pendingRequestIds,
      retryRequestIds: [],
      searchPass: "first_pass",
      activeRequests: [],
      workerTabIds: [],
      poisonedWorkerTabIds: [],
      requestAttempts: makeInitialRequestAttempts(effectiveRequests),
      attemptTimings: [],
      circuit: makeInitialCircuit(startedAt),
      recoverableFailedRequestIds: [],
      terminalFailedRequestIds: [],
      challengedRequestIds: [],
      recoverableFailureWindow: [],
      waveTimeoutCount: 0,
      consecutiveWaveTimeoutCount: 0,
      pausedReason: null,
      humanVerification: null,
      resumeCount: 0,
      concurrencyMode: input.mode === "recipe_manifest" ? "recipe_conservative" : "direct",
      nextWaveEligibleAt: null,
      progress: makeInitialProgress(input, effectiveRequests, results, internalProgress),
      cancellationRequested: false,
      outputDelivered: false,
      terminalOutput: null,
      diagnosticCode: null,
    };

    if (pendingRequestIds.length === 0) {
      job = terminalizeJob(job, deps, "complete", null);
    }
    await deps.storage.set(job);
    return toSnapshot(job, deps);
  });
}

export async function getWalmartBatchJob(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity = {},
): Promise<BatchJobResponse> {
  const job = await deps.storage.get();
  if (!job) {
    return { ok: true, job: null };
  }
  const identityError = validateJobIdentity(job, identity, deps, {
    requireIdentity: false,
    validateGeneration: false,
  });
  if (identityError) {
    return identityError;
  }
  const repaired = await failIfStaleBuild(job, deps);
  if (repaired !== job) {
    await closeTabIds(tabsToCloseForJob(job), deps);
    await deps.storage.set(repaired);
  }
  return toSnapshot(repaired, deps);
}

export async function resumeWalmartBatchJob(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity = {},
): Promise<BatchJobResponse> {
  return withBatchJobMutex(async () => {
    const job = await deps.storage.get();
    if (!job) {
      return { ok: true, job: null };
    }
    const identityError = validateJobIdentity(job, identity, deps, {
      requireIdentity: false,
      validateGeneration: false,
    });
    if (identityError) {
      return identityError;
    }
    const staleChecked = await failIfStaleBuild(job, deps);
    if (staleChecked !== job) {
      await closeTabIds(tabsToCloseForJob(job), deps);
      await deps.storage.set(staleChecked);
      return toSnapshot(staleChecked, deps);
    }
    if (isTerminalStatus(job.status) || job.status === "running" || job.status === "canceling") {
      return toSnapshot(staleChecked, deps);
    }
    if (!isPausedStatus(staleChecked.status)) {
      return toSnapshot(staleChecked, deps);
    }

    const observedAt = isoFromMs(nowMs(deps));
    const context = sanitizeRetailerContextForJob(
      await withTimeout(
        readContextOrNull(deps),
        deps.setupTimeoutMs ?? DEFAULT_SETUP_TIMEOUT_MS,
        "BATCH_CONTEXT_TIMEOUT",
      ),
    );
    const verification = detectWalmartHumanVerification({
      challengeDetected: context?.challengeDetected ?? false,
      pageType: context?.pageType ?? null,
      url: context?.currentUrl ?? null,
      documentNonce: context?.documentNonce ?? null,
      observedAt,
    });
    if (staleChecked.status === "human_verification_required" && verification.detected) {
      const stillPaused: PersistedBatchJob = {
        ...staleChecked,
        humanVerification: verification,
        diagnosticCode: "WALMART_HUMAN_VERIFICATION_STILL_REQUIRED",
        updatedAt: observedAt,
      };
      await deps.storage.set(stillPaused);
      return toSnapshot(stillPaused, deps);
    }
    if (context && !context.isWalmart) {
      const stillPaused: PersistedBatchJob = {
        ...staleChecked,
        diagnosticCode: "BATCH_RESUME_REQUIRES_WALMART_TAB",
        updatedAt: observedAt,
      };
      await deps.storage.set(stillPaused);
      return toSnapshot(stillPaused, deps);
    }
    if (context && !resumeContextMatchesExpectedStore(staleChecked, context)) {
      const stillPaused: PersistedBatchJob = {
        ...staleChecked,
        diagnosticCode: "BATCH_RESUME_STORE_CONTEXT_MISMATCH",
        updatedAt: observedAt,
      };
      await deps.storage.set(stillPaused);
      return toSnapshot(stillPaused, deps);
    }

    const resumed: PersistedBatchJob = {
      ...staleChecked,
      status: "running",
      generation: staleChecked.generation + 1,
      activeWaveLeaseId: null,
      activeWaveStartedAt: null,
      activeWaveGeneration: null,
      activeRequests: [],
      workerTabIds: [],
      retryRequestIds: normalizedRetryRequestIds(staleChecked),
      searchPass: passForNextClaim(staleChecked),
      circuit: startNewCircuitEpoch(staleChecked, deps, "manual_resume"),
      pausedReason: null,
      humanVerification: null,
      resumeCount: staleChecked.resumeCount + 1,
      searchConcurrency: 1,
      concurrencyMode:
        staleChecked.status === "human_verification_required"
          ? "challenge_recovery"
          : "degraded_recovery",
      nextWaveEligibleAt: null,
      diagnosticCode:
        staleChecked.status === "human_verification_required"
          ? "BATCH_RESUMED_AFTER_HUMAN_VERIFICATION"
          : "BATCH_RESUMED_AFTER_DEGRADED_PAUSE",
      updatedAt: observedAt,
      lastProgressAt: observedAt,
    };
    await closeTabIds(tabsToCloseForJob(staleChecked), deps);
    await deps.storage.set(resumed);
    return toSnapshot(resumed, deps);
  });
}

export async function cancelWalmartBatchJob(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity,
): Promise<BatchJobResponse> {
  const claim = await withBatchJobMutex(async () => {
    const job = await deps.storage.get();
    if (!job) {
      return { response: makeErrorResponse("BATCH_JOB_NOT_FOUND", deps, null), tabsToClose: [] };
    }
    const identityError = validateJobIdentity(job, identity, deps, {
      requireIdentity: true,
      validateGeneration: false,
    });
    if (identityError) {
      return { response: identityError, tabsToClose: [] };
    }
    if (isTerminalStatus(job.status)) {
      return { response: toSnapshot(job, deps), tabsToClose: [] };
    }
    const tabsToClose = [...new Set(job.workerTabIds)];
    const canceled = terminalizeJob(
      {
        ...job,
        status: "canceling",
        cancellationRequested: true,
      },
      deps,
      "canceled",
      "BATCH_JOB_CANCELED",
    );
    await deps.storage.set(canceled);
    activeWaveLeaseKeys.delete(leaseKey(job));
    return { response: toSnapshot(canceled, deps), tabsToClose };
  });
  await closeTabIds(claim.tabsToClose, deps);
  return claim.response;
}

export async function clearWalmartBatchJob(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity,
): Promise<{ ok: true } | BatchJobErrorResponse> {
  return withBatchJobMutex(async () => {
    const job = await deps.storage.get();
    if (!job) {
      return { ok: true };
    }
    const identityError = validateJobIdentity(job, identity, deps, {
      requireIdentity: true,
      validateGeneration: false,
    });
    if (identityError) {
      return identityError;
    }
    if (!isTerminalStatus(job.status) || !job.outputDelivered) {
      return makeErrorResponse("BATCH_JOB_TERMINAL", deps, job);
    }
    await deps.storage.clear();
    return { ok: true };
  });
}

export async function markWalmartBatchJobOutputDelivered(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity,
): Promise<BatchJobResponse> {
  return withBatchJobMutex(async () => {
    const job = await deps.storage.get();
    if (!job) {
      return makeErrorResponse("BATCH_JOB_NOT_FOUND", deps, null);
    }
    const identityError = validateJobIdentity(job, identity, deps, {
      requireIdentity: true,
      validateGeneration: false,
    });
    if (identityError) {
      return identityError;
    }
    if (!isTerminalStatus(job.status)) {
      return makeErrorResponse("BATCH_JOB_TERMINAL", deps, job);
    }
    const updated = {
      ...job,
      generation: job.generation + 1,
      outputDelivered: true,
      updatedAt: isoFromMs(nowMs(deps)),
    };
    await deps.storage.set(updated);
    return toSnapshot(updated, deps);
  });
}

export async function runNextWalmartBatchWave(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity,
): Promise<BatchJobResponse> {
  const claimResult = await withBatchJobMutex(async () => claimNextWave(deps, identity));
  if ("response" in claimResult) {
    await closeTabIds(claimResult.tabsToClose, deps);
    return claimResult.response;
  }

  const waveRuns = claimResult.activeRequests.map((active) =>
    runSingleJobRequest(
      requestById(claimResult.job, active.requestId),
      active,
      deps,
      claimResult.job.expectedContext,
      claimResult.job.toolCall,
    ),
  );
  const settlement = await settleWaveWithTimeout(
    waveRuns,
    deps.waveTimeoutMs ?? DEFAULT_WAVE_TIMEOUT_MS,
  );

  const commitResult = await withBatchJobMutex(async () =>
    commitWaveSettlement(deps, claimResult, settlement),
  );
  await closeTabIds(commitResult.tabsToClose, deps);
  return commitResult.response;
}

async function claimNextWave(
  deps: WalmartBatchJobDeps,
  identity: BatchJobIdentity,
): Promise<WaveClaim | { response: BatchJobResponse; tabsToClose: number[] }> {
  const stored = await deps.storage.get();
  if (!stored) {
    return { response: makeErrorResponse("BATCH_JOB_NOT_FOUND", deps, null), tabsToClose: [] };
  }
  let job = stored;
  const identityError = validateJobIdentity(job, identity, deps, {
    requireIdentity: true,
    validateGeneration: false,
  });
  if (identityError) {
    return { response: identityError, tabsToClose: [] };
  }

  const staleChecked = await failIfStaleBuild(job, deps);
  if (staleChecked !== job) {
    const tabsToClose = [...new Set(job.workerTabIds)];
    activeWaveLeaseKeys.delete(leaseKey(job));
    await deps.storage.set(staleChecked);
    return { response: toSnapshot(staleChecked, deps), tabsToClose };
  }
  job = staleChecked;
  if (isTerminalStatus(job.status)) {
    return { response: toSnapshot(job, deps), tabsToClose: [] };
  }
  if (isPausedStatus(job.status)) {
    return { response: toSnapshot(job, deps), tabsToClose: [] };
  }
  if (job.status === "cooling_down") {
    const cooldownDelay = cooldownRemainingMs(job, deps);
    if (cooldownDelay > 0) {
      return { response: toSnapshot(job, deps), tabsToClose: [] };
    }
    job = {
      ...job,
      status: "running",
      circuit: startNewCircuitEpoch(job, deps, "automatic_cooldown"),
      searchConcurrency: 1,
      concurrencyMode: "degraded_recovery",
      nextWaveEligibleAt: isoFromMs(nowMs(deps) + slowRecipeSearchDelayMs(deps)),
      diagnosticCode: "BATCH_COOLDOWN_RESUMED",
      updatedAt: isoFromMs(nowMs(deps)),
    };
    await deps.storage.set(job);
  }
  if (job.cancellationRequested || job.status === "canceling") {
    const tabsToClose = [...new Set(job.workerTabIds)];
    const canceled = terminalizeJob(job, deps, "canceled", "BATCH_JOB_CANCELED");
    activeWaveLeaseKeys.delete(leaseKey(job));
    await deps.storage.set(canceled);
    return { response: toSnapshot(canceled, deps), tabsToClose };
  }

  if (job.activeWaveLeaseId || job.activeRequests.length > 0) {
    if (job.activeWaveLeaseId && activeWaveLeaseKeys.has(leaseKey(job))) {
      return {
        response: makeErrorResponse("BATCH_WAVE_ALREADY_RUNNING", deps, job),
        tabsToClose: [],
      };
    }
    const repair = repairInterruptedActiveRequests(job, deps);
    activeWaveLeaseKeys.delete(leaseKey(job));
    await deps.storage.set(repair.job);
    reconstructCacheFromJob(repair.job, deps);
    return { response: toSnapshot(repair.job, deps), tabsToClose: repair.tabsToClose };
  }

  const generationError = validateJobIdentity(job, identity, deps, {
    requireIdentity: true,
    validateGeneration: true,
  });
  if (generationError) {
    return { response: generationError, tabsToClose: [] };
  }

  job = normalizeQueuesForClaim(job);
  if (job.pendingRequestIds.length === 0 && normalizedRetryRequestIds(job).length === 0) {
    const terminal = terminalizeJob(job, deps, statusFromResults(job.results, false), job.diagnosticCode);
    const tabsToClose = [...new Set(job.workerTabIds)];
    activeWaveLeaseKeys.delete(leaseKey(job));
    await deps.storage.set(terminal);
    return { response: toSnapshot(terminal, deps), tabsToClose };
  }

  const nextActionDelayMs = nextActionDelayMsForJob(job, deps);
  if (nextActionDelayMs > 0) {
    const delayed = {
      ...job,
      diagnosticCode: retryingCount(job) > 0 ? "BATCH_RETRY_BACKOFF_PENDING" : job.diagnosticCode,
      updatedAt: isoFromMs(nowMs(deps)),
    };
    await deps.storage.set(delayed);
    return { response: toSnapshot(delayed, deps), tabsToClose: [] };
  }

  reconstructCacheFromJob(job, deps);
  const activeSearchPass = passForNextClaim(job);
  const eligiblePending = eligibleRequestIdsForPass(job, activeSearchPass, deps);
  const effectiveConcurrency = activeSearchPass === "retry_pass" ? 1 : job.searchConcurrency;
  const waveRequestIds = eligiblePending.slice(0, effectiveConcurrency);
  const waveIdSet = new Set(waveRequestIds);
  const remainingPending =
    activeSearchPass === "first_pass"
      ? job.pendingRequestIds.filter((requestId) => !waveIdSet.has(requestId))
      : job.pendingRequestIds;
  const remainingRetry =
    activeSearchPass === "retry_pass"
      ? normalizedRetryRequestIds(job).filter((requestId) => !waveIdSet.has(requestId))
      : normalizedRetryRequestIds(job);
  const currentWave = job.currentWave + 1;
  const waveLeaseId = makeOpaqueId("wave");
  const waveGeneration = job.generation + 1;
  const activeRequests: ActiveBatchRequest[] = [];
  const workerTabIds = [...job.workerTabIds];
  const waveStartedAt = isoFromMs(nowMs(deps));

  for (let index = 0; index < waveRequestIds.length; index += 1) {
    const request = requestById(job, waveRequestIds[index]!);
    const tab = await ensureWorkerTab(workerTabIds, index, request, deps);
    activeRequests.push({
      requestId: request.requestId,
      operationId: makeOpaqueId("op"),
      waveLeaseId,
      generation: waveGeneration,
      tabId: tab.id,
      slot: index,
      attempt: requestAttemptState(job, request.requestId).totalAttempts,
      searchPass: activeSearchPass,
      startedAt: waveStartedAt,
    });
  }

  const claimed: PersistedBatchJob = {
    ...job,
    status: "running",
    generation: waveGeneration,
    activeWaveLeaseId: waveLeaseId,
    activeWaveStartedAt: waveStartedAt,
    activeWaveGeneration: waveGeneration,
    currentWave,
    pendingRequestIds: remainingPending,
    retryRequestIds: remainingRetry,
    searchPass: activeSearchPass,
    activeRequests,
    workerTabIds,
    updatedAt: waveStartedAt,
  };
  await deps.storage.set(claimed);
  activeWaveLeaseKeys.add(leaseKey(claimed));
  return {
    job: claimed,
    activeRequests,
    waveLeaseId,
    generation: waveGeneration,
  };
}

async function commitWaveSettlement(
  deps: WalmartBatchJobDeps,
  claim: WaveClaim,
  settlement: WaveSettlement,
): Promise<{ response: BatchJobResponse; tabsToClose: number[] }> {
  const authoritative = await deps.storage.get();
  const claimedTabIds = claim.activeRequests.map((request) => request.tabId);
  if (!authoritative) {
    activeWaveLeaseKeys.delete(leaseKey(claim.job));
    return {
      response: makeErrorResponse("BATCH_JOB_NOT_FOUND", deps, null),
      tabsToClose: claimedTabIds,
    };
  }
  const validClaim = waveClaimStillOwnsJob(authoritative, claim);
  if (!validClaim) {
    activeWaveLeaseKeys.delete(leaseKey(claim.job));
    return {
      response: isTerminalStatus(authoritative.status)
        ? toSnapshot(authoritative, deps)
        : makeErrorResponse("BATCH_LATE_RESULT_DISCARDED", deps, authoritative),
      tabsToClose: claimedTabIds,
    };
  }

  const nextResults = new Map(authoritative.results.map((result) => [result.requestId, result]));
  const requestAttempts = normalizeRequestAttempts(authoritative);
  const poisonedTabIds = new Set(authoritative.poisonedWorkerTabIds);
  const tabsToClose = new Set<number>();
  const closedWorkerTabIds = new Set<number>();
  const retryRequestIds: string[] = [];
  const humanPausedFirstPassRequestIds: string[] = [];
  const humanPausedRetryRequestIds: string[] = [];
  const terminalFailedRequestIds = new Set(authoritative.terminalFailedRequestIds);
  const recoverableFailedRequestIds = new Set(authoritative.recoverableFailedRequestIds);
  const challengedRequestIds = new Set(authoritative.challengedRequestIds);
  let recoverableFailureWindow = [...authoritative.recoverableFailureWindow];
  let humanVerification: WalmartHumanVerificationDiagnostic | null = null;
  let successfulSearchInWave = false;
  let waveTimeoutFailure = settlement.waveTimedOut;
  let additionalSearches = 0;
  let additionalRetries = 0;
  let diagnosticCode = authoritative.diagnosticCode;
  const updatedAt = isoFromMs(nowMs(deps));
  const attemptOutcomes: BatchAttemptTiming[] = [];

  for (let index = 0; index < claim.activeRequests.length; index += 1) {
    const active = claim.activeRequests[index]!;
    const request = requestById(authoritative, active.requestId);
    const settled = settlement.settled[index] ?? null;
    const run = normalizeSettledRun(settled, request, active, settlement.waveTimedOut);
    additionalSearches += run.searchAttempts;
    diagnosticCode = run.result.diagnosticCode ?? diagnosticCode;
    if (run.poisonedTabId !== null) {
      poisonedTabIds.add(run.poisonedTabId);
      tabsToClose.add(run.poisonedTabId);
      closedWorkerTabIds.add(run.poisonedTabId);
      diagnosticCode = "BATCH_WORKER_POISONED";
    }
    if (!runMatchesActiveRequest(run, active)) {
      diagnosticCode = "BATCH_LATE_RESULT_DISCARDED";
      continue;
    }

    const attemptState = recordRequestAttempt(
      requestAttempts,
      active,
      run.result.diagnosticCode,
      updatedAt,
    );
    const result = withAttemptRetryCount(run.result, attemptState);
    const diagnostic = result.diagnosticCode;
    let outcome: BatchAttemptOutcome = "terminal_failure";

    if (isHumanVerificationDiagnostic(diagnostic)) {
      outcome = "challenge";
      humanVerification = detectWalmartHumanVerification({
        challengeDetected: true,
        pageType: "challenge",
        documentNonce: authoritative.expectedContext?.documentNonce ?? null,
        observedAt: updatedAt,
      });
      if ((active.searchPass ?? "first_pass") === "retry_pass") {
        humanPausedRetryRequestIds.push(request.requestId);
      } else {
        humanPausedFirstPassRequestIds.push(request.requestId);
      }
      challengedRequestIds.add(request.requestId);
      recoverableFailedRequestIds.delete(request.requestId);
      terminalFailedRequestIds.delete(request.requestId);
      nextResults.delete(request.requestId);
      diagnosticCode = WALMART_HUMAN_VERIFICATION_DIAGNOSTIC;
      attemptOutcomes.push({ ...run.timing, diagnosticCode: diagnostic, outcome });
      continue;
    }

    if (result.status === "failed" && isRecoverableSearchDiagnostic(diagnostic) && canRetryRequest(attemptState)) {
      outcome = "recoverable_failure";
      additionalRetries += 1;
      scheduleFreshRetry(attemptState, diagnostic, deps);
      retryRequestIds.push(request.requestId);
      recoverableFailedRequestIds.add(request.requestId);
      terminalFailedRequestIds.delete(request.requestId);
      nextResults.delete(request.requestId);
      tabsToClose.add(active.tabId);
      closedWorkerTabIds.add(active.tabId);
      recoverableFailureWindow = appendRecoverableFailure(
        recoverableFailureWindow,
        diagnostic ?? "BATCH_SEARCH_FAILED",
      );
      if (diagnostic === "BATCH_WAVE_TIMEOUT") {
        waveTimeoutFailure = true;
      }
      diagnosticCode = diagnostic ?? "BATCH_RECOVERABLE_SEARCH_FAILED";
      attemptOutcomes.push({ ...run.timing, diagnosticCode: diagnostic, outcome });
      continue;
    }

    if (result.status === "failed") {
      outcome = "terminal_failure";
      terminalFailedRequestIds.add(request.requestId);
      recoverableFailedRequestIds.delete(request.requestId);
    } else {
      outcome = result.status === "no_results" ? "no_results" : "success";
      terminalFailedRequestIds.delete(request.requestId);
      recoverableFailedRequestIds.delete(request.requestId);
      challengedRequestIds.delete(request.requestId);
    }
    nextResults.set(request.requestId, result);
    if (result.status === "complete" || result.status === "no_results") {
      successfulSearchInWave = true;
      const cacheKey = makeCacheKey(
        request,
        authoritative.expectedStore,
        authoritative.fulfillmentMode,
        authoritative.batchSchemaVersion,
      );
      deps.cache?.set(cacheKey, result);
      if (result.status === "complete") {
        await deps.persistentCache?.set(cacheKey, result).catch(() => undefined);
      }
    }
    attemptOutcomes.push({ ...run.timing, diagnosticCode: diagnostic, outcome });
  }

  const closedOrPoisonedTabs = new Set([...closedWorkerTabIds, ...poisonedTabIds]);
  const nextPendingRequestIds = uniqueRequestIds([
    ...humanPausedFirstPassRequestIds,
    ...authoritative.pendingRequestIds,
  ]);
  const nextRetryRequestIds = uniqueRequestIds([
    ...humanPausedRetryRequestIds,
    ...normalizedRetryRequestIds(authoritative),
    ...retryRequestIds,
  ]);
  const nextCircuit = updateCircuitAfterAttempts(authoritative, attemptOutcomes, deps);
  let job: PersistedBatchJob = {
    ...authoritative,
    generation: authoritative.generation + 1,
    activeWaveLeaseId: null,
    activeWaveStartedAt: null,
    activeWaveGeneration: null,
    activeRequests: [],
    workerTabIds: authoritative.workerTabIds.filter((tabId) => !closedOrPoisonedTabs.has(tabId)),
    poisonedWorkerTabIds: [...poisonedTabIds],
    requestAttempts,
    attemptTimings: appendAttemptTimings(authoritative, attemptOutcomes),
    circuit: nextCircuit,
    recoverableFailedRequestIds: [...recoverableFailedRequestIds],
    terminalFailedRequestIds: [...terminalFailedRequestIds],
    challengedRequestIds: [...challengedRequestIds],
    recoverableFailureWindow,
    waveTimeoutCount: authoritative.waveTimeoutCount + (waveTimeoutFailure ? 1 : 0),
    consecutiveWaveTimeoutCount: waveTimeoutFailure
      ? authoritative.consecutiveWaveTimeoutCount + 1
      : 0,
    results: authoritative.input.requests
      .map((request) => nextResults.get(request.requestId))
      .filter((result): result is BatchSearchResult => Boolean(result)),
    pendingRequestIds: nextPendingRequestIds,
    retryRequestIds: nextRetryRequestIds,
    searchPass: nextPendingRequestIds.length > 0 ? "first_pass" : "retry_pass",
    internalSearchCount: authoritative.internalSearchCount + additionalSearches,
    retryCount: authoritative.retryCount + additionalRetries,
    candidateCount: countCandidates(Array.from(nextResults.values())),
    diagnosticCode,
    updatedAt,
    lastProgressAt: updatedAt,
  };
  job = adaptRecipeConcurrency(job, attemptOutcomes, deps);
  activeWaveLeaseKeys.delete(leaseKey(authoritative));

  if (humanVerification) {
    tabsToCloseForJob(job).forEach((tabId) => tabsToClose.add(tabId));
    job = {
      ...job,
      status: "human_verification_required",
      activeWaveLeaseId: null,
      activeWaveStartedAt: null,
      activeWaveGeneration: null,
      activeRequests: [],
      workerTabIds: [],
      pausedReason: "human_verification",
      humanVerification,
      searchConcurrency: 1,
      concurrencyMode: "challenge_recovery",
      diagnosticCode: WALMART_HUMAN_VERIFICATION_DIAGNOSTIC,
      updatedAt,
    };
  } else {
    const degradedDecision = degradedCircuitDecision(job);
    if (degradedDecision !== "none") {
      tabsToCloseForJob(job).forEach((tabId) => tabsToClose.add(tabId));
      job =
        degradedDecision === "cooldown"
          ? enterTimedCooldown(job, deps, updatedAt)
          : {
              ...job,
              status: "degraded_pause",
              activeWaveLeaseId: null,
              activeWaveStartedAt: null,
              activeWaveGeneration: null,
              activeRequests: [],
              workerTabIds: [],
              pausedReason: "degraded_recovery",
              searchConcurrency: 1,
              concurrencyMode: "degraded_recovery",
              diagnosticCode: "BATCH_DEGRADED_RETRY_PAUSE",
              updatedAt,
            };
    } else if (job.pendingRequestIds.length === 0 && normalizedRetryRequestIds(job).length === 0) {
      tabsToCloseForJob(job).forEach((tabId) => tabsToClose.add(tabId));
      job = terminalizeJob(job, deps, statusFromResults(job.results, false), job.diagnosticCode);
    } else if (job.input.mode === "recipe_manifest" && successfulSearchInWave) {
      job = {
        ...job,
        nextWaveEligibleAt: isoFromMs(nowMs(deps) + recipePacingDelayMs(job, deps)),
      };
    }
  }

  await deps.storage.set(job);
  return { response: toSnapshot(job, deps), tabsToClose: [...tabsToClose] };
}

async function runSingleJobRequest(
  request: BatchSearchWalmartRequest,
  activeRequest: ActiveBatchRequest,
  deps: WalmartBatchJobDeps,
  expectedContext: RetailerContext | null,
  parentToolCall: ToolCall,
): Promise<SingleRequestRunResult> {
  const retryCount = activeRequest.attempt;
  const startedAtMs = nowMs(deps);
  const startedAt = isoFromMs(startedAtMs);
  let navigationMs: number | null = null;
  let candidateParsingMs: number | null = null;
  const makeTiming = (
    diagnosticCode: string | null,
    outcome: BatchAttemptOutcome,
  ): BatchAttemptTiming => {
    const completedAtMs = nowMs(deps);
    return {
      requestId: request.requestId,
      attempt: activeRequest.attempt,
      tabIdSuffix: String(activeRequest.tabId).slice(-6),
      searchPass: activeRequest.searchPass ?? "first_pass",
      startedAt,
      completedAt: isoFromMs(completedAtMs),
      navigationMs,
      candidateParsingMs,
      totalMs: Math.max(0, completedAtMs - startedAtMs),
      diagnosticCode,
      outcome,
    };
  };
  try {
    const navigationStartedAt = nowMs(deps);
    await withTimeout(
      deps.navigateSearchTab(activeRequest.tabId, deps.buildSearchUrl(request.query)),
      deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      "BATCH_NAVIGATION_TIMEOUT",
    );
    navigationMs = Math.max(0, nowMs(deps) - navigationStartedAt);
    const parsingStartedAt = nowMs(deps);
    const search = await withTimeout(
      deps.searchRequestInTab(
        activeRequest.tabId,
        request,
        activeRequest.attempt,
        expectedContext,
        parentToolCall,
      ),
      deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      "BATCH_REQUEST_TIMEOUT",
    );
    candidateParsingMs = Math.max(0, nowMs(deps) - parsingStartedAt);
    if (search.status === "challenge") {
      return {
        request,
        result: makeFailedResult(request, WALMART_HUMAN_VERIFICATION_DIAGNOSTIC, retryCount),
        searchAttempts: 1,
        activeRequest,
        poisonedTabId: null,
        timing: makeTiming(WALMART_HUMAN_VERIFICATION_DIAGNOSTIC, "challenge"),
      };
    }
    if (search.status === "complete") {
      return {
        request,
        result: makeCandidateResult(request, search.candidates, retryCount),
        searchAttempts: 1,
        activeRequest,
        poisonedTabId: null,
        timing: makeTiming(null, "success"),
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
        searchAttempts: 1,
        activeRequest,
        poisonedTabId: null,
        timing: makeTiming(search.diagnosticCode ?? "NO_RESULTS", "no_results"),
      };
    }
    const diagnostic = search.diagnosticCode ?? "BATCH_SEARCH_FAILED";
    return {
      request,
      result: makeFailedResult(request, diagnostic, retryCount),
      searchAttempts: 1,
      activeRequest,
      poisonedTabId: null,
      timing: makeTiming(diagnostic, "recoverable_failure"),
    };
  } catch (error) {
    const diagnostic =
      error instanceof BatchJobTimeoutError
        ? error.code
        : error instanceof Error
          ? error.message
          : "BATCH_SEARCH_FAILED";
    return {
      request,
      result: makeFailedResult(request, diagnostic, retryCount),
      searchAttempts: 0,
      activeRequest,
      poisonedTabId: error instanceof BatchJobTimeoutError ? activeRequest.tabId : null,
      timing: makeTiming(diagnostic, "recoverable_failure"),
    };
  }
}

async function settleWaveWithTimeout(
  runs: Array<Promise<SingleRequestRunResult>>,
  waveTimeoutMs: number,
): Promise<WaveSettlement> {
  const settled: Array<PromiseSettledResult<SingleRequestRunResult> | null> = runs.map(() => null);
  let remaining = runs.length;
  let resolved = false;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      if (resolved) {
        return;
      }
      resolved = true;
      resolve({ settled, waveTimedOut: true });
    }, waveTimeoutMs);

    runs.forEach((run, index) => {
      run
        .then((value) => {
          settled[index] = { status: "fulfilled", value };
        })
        .catch((reason: unknown) => {
          settled[index] = { status: "rejected", reason };
        })
        .finally(() => {
          remaining -= 1;
          if (!resolved && remaining === 0) {
            resolved = true;
            clearTimeout(timeout);
            resolve({ settled, waveTimedOut: false });
          }
        });
    });
  });
}

function normalizeSettledRun(
  settled: PromiseSettledResult<SingleRequestRunResult> | null,
  request: BatchSearchWalmartRequest,
  activeRequest: ActiveBatchRequest,
  waveTimedOut: boolean,
): SingleRequestRunResult {
  if (settled?.status === "fulfilled") {
    return settled.value;
  }
  const reason = settled?.status === "rejected" ? settled.reason : null;
  const diagnostic =
    reason instanceof BatchJobTimeoutError
      ? reason.code
      : waveTimedOut && !settled
        ? "BATCH_WAVE_TIMEOUT"
        : "BATCH_REQUEST_FAILED";
  return {
    request,
    result: makeFailedResult(request, diagnostic, activeRequest.attempt),
    searchAttempts: 0,
    activeRequest,
    poisonedTabId: activeRequest.tabId,
    timing: {
      requestId: request.requestId,
      attempt: activeRequest.attempt,
      tabIdSuffix: String(activeRequest.tabId).slice(-6),
      searchPass: activeRequest.searchPass ?? "first_pass",
      startedAt: activeRequest.startedAt,
      completedAt: isoFromMs(nowMs({})),
      navigationMs: null,
      candidateParsingMs: null,
      totalMs: 0,
      diagnosticCode: diagnostic,
      outcome: "recoverable_failure",
    },
  };
}

function runMatchesActiveRequest(
  run: SingleRequestRunResult,
  activeRequest: ActiveBatchRequest,
): boolean {
  return (
    run.activeRequest.operationId === activeRequest.operationId &&
    run.activeRequest.waveLeaseId === activeRequest.waveLeaseId &&
    run.activeRequest.generation === activeRequest.generation &&
    run.activeRequest.requestId === activeRequest.requestId &&
    run.activeRequest.tabId === activeRequest.tabId
  );
}

function waveClaimStillOwnsJob(job: PersistedBatchJob, claim: WaveClaim): boolean {
  return (
    job.jobId === claim.job.jobId &&
    job.batchId === claim.job.batchId &&
    job.toolCall.callId === claim.job.toolCall.callId &&
    job.status === "running" &&
    !job.cancellationRequested &&
    job.generation === claim.generation &&
    job.activeWaveLeaseId === claim.waveLeaseId &&
    job.activeWaveGeneration === claim.generation &&
    job.activeRequests.length === claim.activeRequests.length &&
    claim.activeRequests.every((active) =>
      job.activeRequests.some(
        (stored) =>
          stored.operationId === active.operationId &&
          stored.waveLeaseId === active.waveLeaseId &&
          stored.generation === active.generation &&
          stored.requestId === active.requestId &&
          stored.tabId === active.tabId,
      ),
    )
  );
}

async function ensureWorkerTab(
  workerTabIds: number[],
  slot: number,
  request: BatchSearchWalmartRequest,
  deps: WalmartBatchJobDeps,
): Promise<BatchSearchTab> {
  const existingTabId = workerTabIds[slot];
  if (typeof existingTabId === "number") {
    return { id: existingTabId };
  }
  const tab = await withTimeout(
    deps.createSearchTab(deps.buildSearchUrl(request.query)),
    deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    "BATCH_TAB_CREATE_TIMEOUT",
  );
  workerTabIds[slot] = tab.id;
  return tab;
}

function repairInterruptedActiveRequests(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
): { job: PersistedBatchJob; tabsToClose: number[] } {
  const activeFirstPassIds = job.activeRequests
    .filter((request) => request.searchPass !== "retry_pass")
    .map((request) => request.requestId);
  const activeRetryIds = job.activeRequests
    .filter((request) => request.searchPass === "retry_pass")
    .map((request) => request.requestId);
  const tabsToClose = [...new Set(job.workerTabIds)];
  return {
    tabsToClose,
    job: {
      ...job,
      generation: job.generation + 1,
      activeWaveLeaseId: null,
      activeWaveStartedAt: null,
      activeWaveGeneration: null,
      pendingRequestIds: uniqueRequestIds([...activeFirstPassIds, ...job.pendingRequestIds]),
      retryRequestIds: uniqueRequestIds([...activeRetryIds, ...normalizedRetryRequestIds(job)]),
      circuit: startNewCircuitEpoch(job, deps, "automatic_cooldown"),
      activeRequests: [],
      workerTabIds: [],
      searchConcurrency: Math.min(job.searchConcurrency, 1),
      concurrencyMode: "degraded_recovery",
      diagnosticCode: "BATCH_JOB_RESUMED_AFTER_INTERRUPTION",
      updatedAt: isoFromMs(nowMs(deps)),
    },
  };
}

function terminalizeJob(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
  status: BatchSearchWalmartProductsOutput["status"],
  diagnosticCode: string | null,
): PersistedBatchJob {
  const updatedAt = isoFromMs(nowMs(deps));
  const results =
    status === "canceled"
      ? appendMissingCanceledResults(job)
      : appendMissingResults(job, diagnosticCode ?? "BATCH_REQUEST_NOT_COMPLETED");
  const output = makeTerminalOutput(
    {
      ...job,
      status,
      results,
      pendingRequestIds: [],
      retryRequestIds: [],
      activeRequests: [],
      diagnosticCode: diagnosticCode ? sanitizeDiagnosticCode(diagnosticCode) : job.diagnosticCode,
      updatedAt,
      lastProgressAt: updatedAt,
      completedAt: updatedAt,
      candidateCount: countCandidates(results),
    },
    deps,
    status,
  );
  return {
    ...job,
    status,
    generation: job.generation + 1,
    results,
    pendingRequestIds: [],
    retryRequestIds: [],
    activeWaveLeaseId: null,
    activeWaveStartedAt: null,
    activeWaveGeneration: null,
    activeRequests: [],
    workerTabIds: [],
    pausedReason: null,
    humanVerification: null,
    nextWaveEligibleAt: null,
    cancellationRequested: status === "canceled" ? true : job.cancellationRequested,
    diagnosticCode: diagnosticCode ? sanitizeDiagnosticCode(diagnosticCode) : job.diagnosticCode,
    updatedAt,
    lastProgressAt: updatedAt,
    completedAt: updatedAt,
    candidateCount: output.candidateCount,
    terminalOutput: output,
  };
}

function makeTerminalOutput(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
  status: BatchSearchWalmartProductsOutput["status"],
): BatchSearchWalmartProductsOutput {
  const results = orderedResults(job);
  const completedCount = results.filter(isCompletedResult).length;
  const failedCount = results.length - completedCount;
  return {
    jobId: job.jobId,
    batchId: job.batchId,
    status,
    results,
    completedCount,
    failedCount,
    elapsedMs: elapsedMs(job, deps),
    internalSearchCount: job.internalSearchCount,
    searchConcurrency: job.searchConcurrency,
    candidateCount: countCandidates(results),
    cacheHitCount: job.cacheHitCount,
    retryCount: job.retryCount,
    storeKey: job.expectedStore?.normalizedStoreKey ?? null,
    fulfillmentMode: job.fulfillmentMode,
    extensionSchemaVersion: job.batchSchemaVersion,
    existingCartItems: job.existingCartItems,
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function orderedResults(job: PersistedBatchJob): BatchSearchResult[] {
  return job.input.requests.map(
    (request) => {
      const result =
        job.results.find((entry) => entry.requestId === request.requestId) ??
        makeFailedResult(request, "BATCH_REQUEST_NOT_COMPLETED", 0);
      const coverage =
        result.manifestCartCoverage ?? job.manifestCartCoverageByRequestId?.[request.requestId] ?? null;
      return coverage ? { ...result, manifestCartCoverage: coverage } : result;
    },
  );
}

function appendMissingResults(job: PersistedBatchJob, diagnosticCode: string): BatchSearchResult[] {
  const existing = new Map(job.results.map((result) => [result.requestId, result]));
  return job.input.requests.map(
    (request) => existing.get(request.requestId) ?? makeFailedResult(request, diagnosticCode, 0),
  );
}

function appendMissingCanceledResults(job: PersistedBatchJob): BatchSearchResult[] {
  const existing = new Map(job.results.map((result) => [result.requestId, result]));
  return job.input.requests.map(
    (request) =>
      existing.get(request.requestId) ?? {
        requestId: request.requestId,
        query: request.query,
        status: "canceled",
        candidates: [],
        diagnosticCode: "BATCH_JOB_CANCELED",
        cacheHit: false,
        retryCount: 0,
      },
  );
}

function statusFromResults(
  results: BatchSearchResult[],
  challengeDetected: boolean,
): BatchSearchWalmartProductsOutput["status"] {
  if (challengeDetected) {
    return "challenge";
  }
  const completedCount = results.filter(isCompletedResult).length;
  if (completedCount === results.length) {
    return "complete";
  }
  return completedCount > 0 ? "partial" : "failed";
}

function isCompletedResult(result: BatchSearchResult): boolean {
  return result.status === "complete" || result.status === "already_satisfied";
}

function makeCandidateResult(
  request: BatchSearchWalmartRequest,
  candidates: ProductCandidate[],
  retryCount: number,
): BatchSearchResult {
  const ranked = rankProductCandidatesForRequest({
    query: request.query,
    ingredient: request.ingredient ?? request.query,
    preferredPackageText: request.preferredPackageText,
    maximumCandidates: request.maximumCandidates,
    candidates,
  });
  return {
    requestId: request.requestId,
    query: request.query,
    status: ranked.length > 0 ? "complete" : "no_results",
    candidates: ranked,
    diagnosticCode: ranked.length > 0 ? null : "NO_RANKED_CANDIDATES",
    cacheHit: false,
    retryCount,
  };
}

function shouldRetrySearch(diagnosticCode: string | null): boolean {
  if (!diagnosticCode) {
    return true;
  }
  return /FAILED|REDIRECTED|NOT_READY|NAVIGATION|TIMEOUT/i.test(diagnosticCode);
}

function initialSearchConcurrency(
  input: BatchSearchWalmartProductsInput,
  deps: WalmartBatchJobDeps,
): number {
  const requested = clampBatchSearchConcurrency(deps.concurrency);
  return (input.mode ?? "direct") === "recipe_manifest" ? 1 : Math.min(requested, 2);
}

function stripInternalBatchProgress(argumentsRecord: Record<string, unknown>): Record<string, unknown> {
  const { internalProgress: _internalProgress, ...rest } = argumentsRecord;
  return rest;
}

function parseInternalBatchProgress(
  argumentsRecord: Record<string, unknown>,
): BatchJobProgressMetadata | null {
  const raw = argumentsRecord.internalProgress;
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;
  return {
    overallTotalRequirements: parseProgressInteger(record.overallTotalRequirements),
    overallCompletedRequirements: parseProgressInteger(record.overallCompletedRequirements),
    totalBatchCount: parseProgressInteger(record.totalBatchCount),
    currentBatchIndex: parseProgressInteger(record.currentBatchIndex),
    currentBatchSize: parseProgressInteger(record.currentBatchSize),
    currentBatchCompleted: parseProgressInteger(record.currentBatchCompleted),
  };
}

function parseProgressInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(0, Math.floor(value));
}

function makeInitialRequestAttempts(
  requests: BatchSearchWalmartRequest[],
): Record<string, BatchRequestAttemptState> {
  return Object.fromEntries(
    requests.map((request) => [
      request.requestId,
      {
        requestId: request.requestId,
        totalAttempts: 0,
        freshTabRetries: 0,
        lastDiagnosticCode: null,
        lastAttemptedAt: null,
        nextEligibleAt: null,
        lastTabIdSuffix: null,
        terminal: false,
      } satisfies BatchRequestAttemptState,
    ]),
  );
}

function makeInitialProgress(
  input: BatchSearchWalmartProductsInput,
  requests: BatchSearchWalmartRequest[],
  initialResults: BatchSearchResult[],
  internalProgress: BatchJobProgressMetadata | null,
): BatchJobProgressMetadata {
  const completed = initialResults.filter(isCompletedResult).length;
  if ((input.mode ?? "direct") !== "recipe_manifest") {
    return {
      overallTotalRequirements: null,
      overallCompletedRequirements: null,
      totalBatchCount: null,
      currentBatchIndex: null,
      currentBatchSize: null,
      currentBatchCompleted: completed,
    };
  }
  const currentBatchSize = internalProgress?.currentBatchSize ?? requests.length;
  return {
    overallTotalRequirements: internalProgress?.overallTotalRequirements ?? requests.length,
    overallCompletedRequirements: internalProgress?.overallCompletedRequirements ?? 0,
    totalBatchCount: internalProgress?.totalBatchCount ?? 1,
    currentBatchIndex: internalProgress?.currentBatchIndex ?? 1,
    currentBatchSize,
    currentBatchCompleted: completed,
  };
}

function deriveBatchProgress(job: PersistedBatchJob): BatchJobProgressMetadata {
  const currentBatchCompleted = job.results.filter(isCompletedResult).length;
  if ((job.input.mode ?? "direct") !== "recipe_manifest") {
    return {
      ...job.progress,
      currentBatchCompleted,
    };
  }
  const overallBase = job.progress.overallCompletedRequirements ?? 0;
  const overallTotal = job.progress.overallTotalRequirements ?? job.input.requests.length;
  return {
    overallTotalRequirements: overallTotal,
    overallCompletedRequirements: Math.min(overallTotal, overallBase + currentBatchCompleted),
    totalBatchCount: job.progress.totalBatchCount ?? 1,
    currentBatchIndex: job.progress.currentBatchIndex ?? 1,
    currentBatchSize: job.progress.currentBatchSize ?? job.input.requests.length,
    currentBatchCompleted,
  };
}

function normalizeRequestAttempts(
  job: PersistedBatchJob,
): Record<string, BatchRequestAttemptState> {
  const existing = (job as Partial<PersistedBatchJob>).requestAttempts ?? {};
  const next: Record<string, BatchRequestAttemptState> = {};
  for (const request of job.input.requests) {
    next[request.requestId] =
      existing[request.requestId] ?? makeInitialRequestAttempts([request])[request.requestId]!;
  }
  return next;
}

function requestAttemptState(
  job: PersistedBatchJob,
  requestId: string,
): BatchRequestAttemptState {
  return (
    (job as Partial<PersistedBatchJob>).requestAttempts?.[requestId] ??
    makeInitialRequestAttempts([{ ...requestById(job, requestId) }])[requestId]!
  );
}

function recordRequestAttempt(
  attempts: Record<string, BatchRequestAttemptState>,
  activeRequest: ActiveBatchRequest,
  diagnosticCode: string | null,
  attemptedAt: string,
): BatchRequestAttemptState {
  const existing =
    attempts[activeRequest.requestId] ??
    ({
      requestId: activeRequest.requestId,
      totalAttempts: 0,
      freshTabRetries: 0,
      lastDiagnosticCode: null,
      lastAttemptedAt: null,
      nextEligibleAt: null,
      lastTabIdSuffix: null,
      terminal: false,
    } satisfies BatchRequestAttemptState);
  const updated: BatchRequestAttemptState = {
    ...existing,
    totalAttempts: Math.max(existing.totalAttempts, activeRequest.attempt + 1),
    lastDiagnosticCode: diagnosticCode,
    lastAttemptedAt: attemptedAt,
    nextEligibleAt: null,
    lastTabIdSuffix: String(activeRequest.tabId).slice(-6),
  };
  attempts[activeRequest.requestId] = updated;
  return updated;
}

function withAttemptRetryCount(
  result: BatchSearchResult,
  attempt: BatchRequestAttemptState,
): BatchSearchResult {
  return {
    ...result,
    retryCount: Math.max(0, Math.min(MAX_TOTAL_SEARCH_ATTEMPTS - 1, attempt.totalAttempts - 1)),
  };
}

function canRetryRequest(attempt: BatchRequestAttemptState): boolean {
  return (
    attempt.totalAttempts < MAX_TOTAL_SEARCH_ATTEMPTS &&
    attempt.freshTabRetries < MAX_FRESH_TAB_RETRIES
  );
}

function scheduleFreshRetry(
  attempt: BatchRequestAttemptState,
  diagnosticCode: string | null,
  deps: WalmartBatchJobDeps,
): void {
  attempt.freshTabRetries += 1;
  attempt.lastDiagnosticCode = diagnosticCode;
  attempt.nextEligibleAt = isoFromMs(
    nowMs(deps) + (deps.recoverableRetryBackoffMs ?? DEFAULT_RECOVERABLE_RETRY_BACKOFF_MS),
  );
}

function isHumanVerificationDiagnostic(diagnosticCode: string | null): boolean {
  return (
    diagnosticCode === WALMART_HUMAN_VERIFICATION_DIAGNOSTIC ||
    diagnosticCode === "WALMART_CHALLENGE_OR_LOGIN"
  );
}

function isRecoverableSearchDiagnostic(diagnosticCode: string | null): boolean {
  return shouldRetrySearch(diagnosticCode) || diagnosticCode === "BATCH_REQUEST_FAILED";
}

function appendRecoverableFailure(history: string[], diagnosticCode: string): string[] {
  return [...history, diagnosticCode].slice(-RECOVERABLE_FAILURE_WINDOW_SIZE);
}

function makeInitialCircuit(startedAt: string): BatchCircuitEpoch {
  return {
    circuitEpoch: 1,
    epochStartedAt: startedAt,
    recentAttemptOutcomes: [],
    consecutiveRecoverableFailures: 0,
    consecutiveTimeouts: 0,
    recentPoisonedWorkerCount: 0,
    successfulAttemptsSinceFailure: 0,
    automaticCooldownCount: 0,
    manualResumeCount: 0,
    attemptsSinceEpochStart: 0,
    consecutiveHealthyFirstPassSuccesses: 0,
    recentSuccessfulDurationsMs: [],
    cooldownUntil: null,
    concurrencyPromotions: 0,
    concurrencyDemotions: 0,
  };
}

function normalizeCircuit(job: PersistedBatchJob, deps: WalmartBatchJobDeps): BatchCircuitEpoch {
  const existing = (job as Partial<PersistedBatchJob>).circuit;
  if (!existing) {
    return makeInitialCircuit(job.startedAt ?? isoFromMs(nowMs(deps)));
  }
  return {
    ...makeInitialCircuit(existing.epochStartedAt ?? job.startedAt),
    ...existing,
    recentAttemptOutcomes: [...(existing.recentAttemptOutcomes ?? [])].slice(
      -RECENT_ATTEMPT_OUTCOME_WINDOW_SIZE,
    ),
    recentSuccessfulDurationsMs: [...(existing.recentSuccessfulDurationsMs ?? [])].slice(
      -MAX_RECENT_SUCCESS_DURATIONS,
    ),
  };
}

function startNewCircuitEpoch(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
  reason: "manual_resume" | "automatic_cooldown",
): BatchCircuitEpoch {
  const previous = normalizeCircuit(job, deps);
  const startedAt = isoFromMs(nowMs(deps));
  return {
    ...makeInitialCircuit(startedAt),
    circuitEpoch: previous.circuitEpoch + 1,
    automaticCooldownCount: previous.automaticCooldownCount,
    manualResumeCount:
      previous.manualResumeCount + (reason === "manual_resume" ? 1 : 0),
    concurrencyPromotions: previous.concurrencyPromotions,
    concurrencyDemotions: previous.concurrencyDemotions,
  };
}

function updateCircuitAfterAttempts(
  job: PersistedBatchJob,
  attempts: BatchAttemptTiming[],
  deps: WalmartBatchJobDeps,
): BatchCircuitEpoch {
  let circuit = normalizeCircuit(job, deps);
  for (const attempt of attempts) {
    const timeout = isTimeoutDiagnostic(attempt.diagnosticCode);
    const healthy =
      (attempt.outcome === "success" || attempt.outcome === "no_results") && !timeout;
    const recoverable = attempt.outcome === "recoverable_failure";
    const poisoned = Boolean(attempt.tabIdSuffix) && recoverable && timeout;
    circuit = {
      ...circuit,
      recentAttemptOutcomes: [...circuit.recentAttemptOutcomes, attempt.outcome].slice(
        -RECENT_ATTEMPT_OUTCOME_WINDOW_SIZE,
      ),
      attemptsSinceEpochStart: circuit.attemptsSinceEpochStart + 1,
      consecutiveRecoverableFailures: recoverable
        ? circuit.consecutiveRecoverableFailures + 1
        : healthy
          ? 0
          : circuit.consecutiveRecoverableFailures,
      consecutiveTimeouts: timeout ? circuit.consecutiveTimeouts + 1 : healthy ? 0 : circuit.consecutiveTimeouts,
      recentPoisonedWorkerCount: poisoned
        ? circuit.recentPoisonedWorkerCount + 1
        : circuit.recentPoisonedWorkerCount,
      successfulAttemptsSinceFailure: healthy ? circuit.successfulAttemptsSinceFailure + 1 : 0,
      consecutiveHealthyFirstPassSuccesses:
        attempt.searchPass === "first_pass" && healthy && attempt.totalMs <= healthyLatencyMs(deps)
          ? circuit.consecutiveHealthyFirstPassSuccesses + 1
          : recoverable || attempt.outcome === "challenge"
            ? 0
            : circuit.consecutiveHealthyFirstPassSuccesses,
      recentSuccessfulDurationsMs: healthy
        ? [...circuit.recentSuccessfulDurationsMs, attempt.totalMs].slice(
            -MAX_RECENT_SUCCESS_DURATIONS,
          )
        : circuit.recentSuccessfulDurationsMs,
    };
  }
  return circuit;
}

function appendAttemptTimings(
  job: PersistedBatchJob,
  attempts: BatchAttemptTiming[],
): BatchAttemptTiming[] {
  const existing = (job as Partial<PersistedBatchJob>).attemptTimings ?? [];
  return [...existing, ...attempts].slice(-MAX_ATTEMPT_TIMING_RECORDS);
}

function adaptRecipeConcurrency(
  job: PersistedBatchJob,
  attempts: BatchAttemptTiming[],
  deps: WalmartBatchJobDeps,
): PersistedBatchJob {
  if ((job.input.mode ?? "direct") !== "recipe_manifest") {
    return job;
  }
  const hasFailure = attempts.some(
    (attempt) => attempt.outcome === "recoverable_failure" || attempt.outcome === "challenge",
  );
  const retryPass = job.searchPass === "retry_pass" || attempts.some((attempt) => attempt.searchPass === "retry_pass");
  let nextConcurrency = Math.max(1, Math.min(job.searchConcurrency, MAX_RECIPE_SEARCH_CONCURRENCY));
  let circuit = normalizeCircuit(job, deps);
  let concurrencyMode: PersistedBatchJob["concurrencyMode"] = job.concurrencyMode;

  if (hasFailure || retryPass || job.concurrencyMode === "degraded_recovery" || job.concurrencyMode === "challenge_recovery") {
    if (nextConcurrency > 1) {
      circuit = { ...circuit, concurrencyDemotions: circuit.concurrencyDemotions + 1 };
    }
    nextConcurrency = 1;
    concurrencyMode = retryPass ? "degraded_recovery" : job.concurrencyMode;
  } else if (
    job.searchPass === "first_pass" &&
    circuit.consecutiveHealthyFirstPassSuccesses >= HEALTHY_FIRST_PASS_PROMOTION_COUNT &&
    median(circuit.recentSuccessfulDurationsMs) <= healthyLatencyMs(deps)
  ) {
    if (nextConcurrency < MAX_RECIPE_SEARCH_CONCURRENCY) {
      circuit = { ...circuit, concurrencyPromotions: circuit.concurrencyPromotions + 1 };
    }
    nextConcurrency = MAX_RECIPE_SEARCH_CONCURRENCY;
    concurrencyMode = "recipe_conservative";
  }

  return {
    ...job,
    circuit,
    searchConcurrency: nextConcurrency,
    concurrencyMode,
  };
}

function degradedCircuitDecision(job: PersistedBatchJob): "none" | "cooldown" | "manual_pause" {
  if (job.pendingRequestIds.length === 0 && normalizedRetryRequestIds(job).length === 0) {
    return "none";
  }
  const circuit = job.circuit;
  if (
    circuit.manualResumeCount > 0 &&
    circuit.attemptsSinceEpochStart < MIN_MANUAL_RESUME_ATTEMPTS_BEFORE_CIRCUIT
  ) {
    return "none";
  }
  const recentRecoverableFailures = circuit.recentAttemptOutcomes.filter(
    (outcome) => outcome === "recoverable_failure",
  ).length;
  const tripped =
    recentRecoverableFailures >= RECOVERABLE_FAILURE_CIRCUIT_THRESHOLD ||
    circuit.consecutiveTimeouts >= WAVE_TIMEOUT_CIRCUIT_THRESHOLD ||
    circuit.recentPoisonedWorkerCount >= POISONED_TAB_CIRCUIT_THRESHOLD;
  if (!tripped) {
    return "none";
  }
  return circuit.automaticCooldownCount <= 0 ? "cooldown" : "manual_pause";
}

function enterTimedCooldown(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
  updatedAt: string,
): PersistedBatchJob {
  const circuit = normalizeCircuit(job, deps);
  return {
    ...job,
    status: "cooling_down",
    activeWaveLeaseId: null,
    activeWaveStartedAt: null,
    activeWaveGeneration: null,
    activeRequests: [],
    workerTabIds: [],
    pausedReason: null,
    searchConcurrency: 1,
    concurrencyMode: "degraded_recovery",
    nextWaveEligibleAt: null,
    circuit: {
      ...circuit,
      automaticCooldownCount: circuit.automaticCooldownCount + 1,
      cooldownUntil: isoFromMs(nowMs(deps) + (deps.degradedCooldownMs ?? DEFAULT_DEGRADED_COOLDOWN_MS)),
    },
    diagnosticCode: "BATCH_DEGRADED_COOLDOWN",
    updatedAt,
  };
}

function normalizeQueuesForClaim(job: PersistedBatchJob): PersistedBatchJob {
  const retryRequestIds = normalizedRetryRequestIds(job);
  const retryIdSet = new Set(retryRequestIds);
  const pendingRequestIds = job.pendingRequestIds.filter((requestId) => !retryIdSet.has(requestId));
  return {
    ...job,
    retryRequestIds,
    pendingRequestIds,
    searchPass: pendingRequestIds.length > 0 ? "first_pass" : "retry_pass",
    circuit: (job as Partial<PersistedBatchJob>).circuit ?? makeInitialCircuit(job.startedAt),
    attemptTimings: (job as Partial<PersistedBatchJob>).attemptTimings ?? [],
  };
}

function normalizedRetryRequestIds(job: PersistedBatchJob): string[] {
  return uniqueRequestIds((job as Partial<PersistedBatchJob>).retryRequestIds ?? []);
}

function passForNextClaim(job: PersistedBatchJob): BatchSearchPass {
  return job.pendingRequestIds.length > 0 ? "first_pass" : "retry_pass";
}

function eligibleRequestIdsForPass(
  job: PersistedBatchJob,
  searchPass: BatchSearchPass,
  deps: WalmartBatchJobDeps,
): string[] {
  const requestIds = searchPass === "first_pass" ? job.pendingRequestIds : normalizedRetryRequestIds(job);
  if (searchPass === "first_pass") {
    return requestIds;
  }
  const now = nowMs(deps);
  return requestIds.filter((requestId) => {
    const eligibleAt = Date.parse(requestAttemptState(job, requestId).nextEligibleAt ?? "");
    return !Number.isFinite(eligibleAt) || eligibleAt <= now;
  });
}

function makeCacheKey(
  request: BatchSearchWalmartRequest,
  store: WalmartStoreSnapshot | null,
  fulfillmentMode: RetailerContext["fulfillmentMode"] | "unknown",
  schemaVersion: string,
): BatchSearchSessionCacheKey {
  return {
    query: request.query,
    store,
    fulfillmentMode,
    preferredPackageText: request.preferredPackageText ?? "",
    schemaVersion,
  };
}

function isTimeoutDiagnostic(diagnosticCode: string | null): boolean {
  return Boolean(diagnosticCode && /TIMEOUT/i.test(diagnosticCode));
}

function healthyLatencyMs(deps: WalmartBatchJobDeps): number {
  return deps.healthyRequestLatencyMs ?? DEFAULT_HEALTHY_REQUEST_LATENCY_MS;
}

function slowRecipeSearchDelayMs(deps: WalmartBatchJobDeps): number {
  return deps.slowRecipeSearchDelayMs ?? deps.recipeSearchDelayMs ?? DEFAULT_SLOW_RECIPE_SEARCH_DELAY_MS;
}

function recipePacingDelayMs(job: PersistedBatchJob, deps: WalmartBatchJobDeps): number {
  if ((job.input.mode ?? "direct") !== "recipe_manifest") {
    return 0;
  }
  if (job.searchPass === "retry_pass" || normalizedRetryRequestIds(job).length > 0 && job.pendingRequestIds.length === 0) {
    return deps.retryRecipeSearchDelayMs ?? DEFAULT_RETRY_RECIPE_SEARCH_DELAY_MS;
  }
  const circuit = normalizeCircuit(job, deps);
  if (
    job.concurrencyMode === "degraded_recovery" &&
    circuit.attemptsSinceEpochStart <= 2
  ) {
    return deps.resumeRecipeSearchDelayMs ?? DEFAULT_RESUME_RECIPE_SEARCH_DELAY_MS;
  }
  if (job.searchConcurrency > 1 && circuit.consecutiveHealthyFirstPassSuccesses >= HEALTHY_FIRST_PASS_PROMOTION_COUNT) {
    return deps.healthyRecipeSearchDelayMs ?? DEFAULT_HEALTHY_RECIPE_SEARCH_DELAY_MS;
  }
  return slowRecipeSearchDelayMs(deps);
}

function cooldownRemainingMs(job: PersistedBatchJob, deps: WalmartBatchJobDeps): number {
  if (job.status !== "cooling_down") {
    return 0;
  }
  const cooldownUntil = Date.parse(job.circuit?.cooldownUntil ?? "");
  return Number.isFinite(cooldownUntil) ? Math.max(0, cooldownUntil - nowMs(deps)) : 0;
}

function approxEtaMs(job: PersistedBatchJob): number | null {
  const circuit = (job as Partial<PersistedBatchJob>).circuit;
  const samples = circuit?.recentSuccessfulDurationsMs ?? [];
  if (samples.length < ETA_SAMPLE_COUNT) {
    return null;
  }
  const remaining = job.pendingRequestIds.length + normalizedRetryRequestIds(job).length;
  if (remaining <= 0) {
    return null;
  }
  const medianMs = median(samples);
  const concurrency = Math.max(1, job.searchPass === "retry_pass" ? 1 : job.searchConcurrency);
  return Math.max(0, Math.ceil((remaining * medianMs) / concurrency));
}

function median(values: number[]): number {
  const finite = values.filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
  if (finite.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const middle = Math.floor(finite.length / 2);
  return finite.length % 2 === 0
    ? ((finite[middle - 1] ?? 0) + (finite[middle] ?? 0)) / 2
    : finite[middle] ?? 0;
}

function uniqueRequestIds(requestIds: string[]): string[] {
  return requestIds.filter((requestId, index, all) => all.indexOf(requestId) === index);
}

function nextActionDelayMsForJob(job: PersistedBatchJob, deps: WalmartBatchJobDeps): number {
  if (isTerminalStatus(job.status) || isPausedStatus(job.status)) {
    return 0;
  }
  if (job.status === "cooling_down") {
    return cooldownRemainingMs(job, deps);
  }
  const hasAnyQueued = job.pendingRequestIds.length > 0 || normalizedRetryRequestIds(job).length > 0;
  if (!hasAnyQueued) {
    return 0;
  }
  const now = nowMs(deps);
  const globalEligibleAt = Date.parse(job.nextWaveEligibleAt ?? "");
  const globalDelay = Number.isFinite(globalEligibleAt) ? Math.max(0, globalEligibleAt - now) : 0;
  const activeSearchPass = passForNextClaim(job);
  if (activeSearchPass === "first_pass") {
    return globalDelay;
  }
  const hasEligibleRetry = eligibleRequestIdsForPass(job, "retry_pass", deps).length > 0;
  if (hasEligibleRetry) {
    return globalDelay;
  }
  const nextRequestEligibleAt = job.pendingRequestIds
    .length > 0
    ? null
    : normalizedRetryRequestIds(job)
    .map((requestId) => Date.parse(requestAttemptState(job, requestId).nextEligibleAt ?? ""))
    .filter(Number.isFinite)
    .sort((left, right) => left - right)[0];
  const requestDelay =
    typeof nextRequestEligibleAt === "number" && Number.isFinite(nextRequestEligibleAt)
    ? Math.max(0, nextRequestEligibleAt - now)
    : 0;
  return Math.max(globalDelay, requestDelay);
}

function retryingCount(job: PersistedBatchJob): number {
  return normalizedRetryRequestIds(job).length;
}

function resumeContextMatchesExpectedStore(
  job: PersistedBatchJob,
  context: RetailerContext,
): boolean {
  if (!job.expectedStore) {
    return true;
  }
  const observed = context.storeContext;
  if (!observed) {
    return false;
  }
  if (job.expectedStore.normalizedStoreKey && observed.normalizedStoreKey) {
    return job.expectedStore.normalizedStoreKey === observed.normalizedStoreKey;
  }
  if (job.expectedStore.visibleStoreId && observed.visibleStoreId) {
    return job.expectedStore.visibleStoreId === observed.visibleStoreId;
  }
  return true;
}

function customerMessageForJob(job: PersistedBatchJob): string | null {
  if (job.status === "human_verification_required") {
    return "Walmart is asking for a quick human verification. Finish it in the Walmart tab, then use Resume after verification. No cart changes were made.";
  }
  if (job.status === "cooling_down") {
    return "Walmart pages are loading slowly. SmartCart saved your progress and will continue carefully soon.";
  }
  if (job.status === "degraded_pause") {
    return "Walmart is still having trouble loading repeated searches. Your completed ingredients are saved. Resume later or cancel. Nothing was changed.";
  }
  if (job.diagnosticCode === "BATCH_RETRY_BACKOFF_PENDING") {
    return "SmartCart is waiting a moment before retrying a few ingredients.";
  }
  return null;
}

function customerPhaseForJob(job: PersistedBatchJob): BatchJobSnapshot["customerPhase"] {
  if (job.status === "cooling_down") {
    return "cooling_down";
  }
  if (job.status === "human_verification_required" || job.status === "degraded_pause") {
    return "paused";
  }
  if (isTerminalStatus(job.status)) {
    return "optimizing";
  }
  return passForNextClaim(job) === "retry_pass" ? "retrying" : "first_pass";
}

function currentItemLabel(job: PersistedBatchJob): string | null {
  const activeRequest = job.activeRequests[0];
  const requestId =
    activeRequest?.requestId ??
    job.pendingRequestIds[0] ??
    normalizedRetryRequestIds(job)[0] ??
    null;
  if (!requestId) {
    return null;
  }
  try {
    const request = requestById(job, requestId);
    return request.ingredient || request.query || null;
  } catch {
    return null;
  }
}

function recoveredRetryCount(job: PersistedBatchJob): number {
  return job.results.filter((result) => {
    const attempt = requestAttemptState(job, result.requestId);
    return attempt.totalAttempts > 1 && isCompletedResult(result);
  }).length;
}

async function readContextOrNull(deps: WalmartBatchJobDeps): Promise<RetailerContext | null> {
  try {
    return await deps.readCurrentContext();
  } catch {
    return null;
  }
}

async function failIfStaleBuild(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
): Promise<PersistedBatchJob> {
  if (
    (!isActiveStatus(job.status) && !isPausedStatus(job.status)) ||
    job.storageBuildKey === buildStorageKey(deps.buildIdentity)
  ) {
    return job;
  }
  return terminalizeJob(job, deps, "failed", "BATCH_JOB_STALE_EXTENSION_BUILD");
}

async function closeTabIds(tabIds: number[], deps: WalmartBatchJobDeps): Promise<void> {
  const uniqueTabIds = [...new Set(tabIds)];
  await Promise.all(uniqueTabIds.map((tabId) => deps.closeTab(tabId).catch(() => undefined)));
}

function tabsToCloseForJob(job: PersistedBatchJob): number[] {
  return [...new Set([...job.workerTabIds, ...job.activeRequests.map((request) => request.tabId)])];
}

function validateJobIdentity(
  job: PersistedBatchJob,
  identity: BatchJobIdentity,
  deps: WalmartBatchJobDeps,
  options: { requireIdentity: boolean; validateGeneration: boolean },
): BatchJobErrorResponse | null {
  if (options.requireIdentity && (!identity.jobId || !identity.batchId)) {
    return makeErrorResponse("BATCH_JOB_NOT_FOUND", deps, job);
  }
  if (identity.jobId && identity.jobId !== job.jobId) {
    return makeErrorResponse("BATCH_JOB_ID_MISMATCH", deps, job);
  }
  if (identity.batchId && identity.batchId !== job.batchId) {
    return makeErrorResponse("BATCH_JOB_ID_MISMATCH", deps, job);
  }
  if (
    options.validateGeneration &&
    typeof identity.expectedGeneration === "number" &&
    identity.expectedGeneration !== job.generation
  ) {
    return makeErrorResponse("BATCH_JOB_GENERATION_MISMATCH", deps, job);
  }
  return null;
}

function reconstructCacheFromJob(job: PersistedBatchJob, deps: WalmartBatchJobDeps): void {
  if (!deps.cache) {
    return;
  }
  for (const request of job.input.requests) {
    const result = job.results.find((entry) => entry.requestId === request.requestId);
    if (!result || (result.status !== "complete" && result.status !== "no_results")) {
      continue;
    }
    deps.cache.set(
      {
        query: request.query,
        store: job.expectedStore,
        fulfillmentMode: job.fulfillmentMode,
        preferredPackageText: request.preferredPackageText,
        schemaVersion: job.batchSchemaVersion,
      },
      result,
    );
  }
}

function toSnapshot(job: PersistedBatchJob, deps: WalmartBatchJobDeps): BatchJobSnapshot {
  const ordered = orderedResults(job);
  const completed = ordered.filter(isCompletedResult).length;
  const failed = isTerminalStatus(job.status)
    ? ordered.length - completed
    : job.results.filter((result) => !isCompletedResult(result)).length;
  const progress = deriveBatchProgress(job);
  const retryQueueSize = retryingCount(job);
  const circuit = normalizeCircuit(job, deps);
  return {
    ok: true,
    jobId: job.jobId,
    batchId: job.batchId,
    status: job.status,
    generation: job.generation,
    activeWaveLeaseId: job.activeWaveLeaseId,
    activeWaveGeneration: job.activeWaveGeneration,
    phase: phaseForStatus(job.status),
    completed,
    total: job.input.requests.length,
    failed,
    currentWave: job.currentWave > 0 ? job.currentWave : null,
    elapsedMs: elapsedMs(job, deps),
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    lastProgressAt: job.lastProgressAt,
    searchConcurrency: job.searchConcurrency,
    internalSearchCount: job.internalSearchCount,
    cacheHitCount: job.cacheHitCount,
    retryCount: job.retryCount,
    candidateCount: countCandidates(ordered),
    activeRequestIds: job.activeRequests.map((request) => request.requestId),
    pendingCount: job.pendingRequestIds.length,
    workerTabCount: job.workerTabIds.length,
    poisonedWorkerTabCount: job.poisonedWorkerTabIds.length,
    recoverableFailedCount: job.recoverableFailedRequestIds.length,
    terminalFailedCount: job.terminalFailedRequestIds.length,
    challengedRequestCount: job.challengedRequestIds.length,
    retryingCount: retryQueueSize,
    retryQueueSize,
    recoveredRetryCount: recoveredRetryCount(job),
    resumeCount: job.resumeCount,
    pausedReason: job.pausedReason,
    nextActionDelayMs: nextActionDelayMsForJob(job, deps),
    concurrencyMode: job.concurrencyMode,
    overallTotalRequirements: progress.overallTotalRequirements,
    overallCompletedRequirements: progress.overallCompletedRequirements,
    totalBatchCount: progress.totalBatchCount,
    currentBatchIndex: progress.currentBatchIndex,
    currentBatchSize: progress.currentBatchSize,
    currentBatchCompleted: progress.currentBatchCompleted,
    customerMessage: customerMessageForJob(job),
    customerPhase: customerPhaseForJob(job),
    currentItemLabel: currentItemLabel(job),
    remainingCount: Math.max(0, job.pendingRequestIds.length + retryQueueSize),
    cooldownRemainingMs: cooldownRemainingMs(job, deps),
    approxEtaMs: approxEtaMs(job),
    searchPass: job.searchPass ?? passForNextClaim(job),
    circuitEpoch: circuit.circuitEpoch,
    automaticCooldownCount: circuit.automaticCooldownCount,
    manualResumeCount: circuit.manualResumeCount,
    concurrencyPromotions: circuit.concurrencyPromotions,
    concurrencyDemotions: circuit.concurrencyDemotions,
    humanVerification: job.humanVerification,
    cancellationRequested: job.cancellationRequested,
    outputDelivered: job.outputDelivered,
    diagnosticCode: job.diagnosticCode,
    buildIdentity: job.buildIdentity,
    toolCall: job.toolCall,
    conversationId: job.conversationId,
    terminalOutput: job.terminalOutput,
    requestAttempts: job.requestAttempts,
    attemptTimings: job.attemptTimings,
  };
}

function phaseForStatus(status: BatchJobStatus): BatchJobSnapshot["phase"] {
  switch (status) {
    case "cooling_down":
      return "COOLING_DOWN";
    case "complete":
      return "OPTIMIZING_CART";
    case "partial":
      return "PARTIAL";
    case "canceled":
    case "canceling":
      return "CANCELED";
    case "human_verification_required":
      return "HUMAN_VERIFICATION_REQUIRED";
    case "degraded_pause":
      return "DEGRADED_PAUSE";
    case "challenge":
    case "failed":
      return "FAILED";
    default:
      return "BATCH_SEARCHING";
  }
}

function requestById(job: PersistedBatchJob, requestId: string): BatchSearchWalmartRequest {
  const request = job.input.requests.find((entry) => entry.requestId === requestId);
  if (!request) {
    throw new Error(`Unknown batch request ${requestId}.`);
  }
  return request;
}

function isActiveStatus(status: BatchJobStatus): boolean {
  return status === "running" || status === "cooling_down" || status === "canceling";
}

function isPausedStatus(status: BatchJobStatus): boolean {
  return status === "human_verification_required" || status === "degraded_pause";
}

function isTerminalStatus(status: BatchJobStatus): boolean {
  return status === "complete" || status === "partial" || status === "challenge" || status === "failed" || status === "canceled";
}

function elapsedMs(job: PersistedBatchJob, deps: WalmartBatchJobDeps): number {
  return Math.max(0, Math.floor(nowMs(deps) - Date.parse(job.startedAt)));
}

function countCandidates(results: BatchSearchResult[]): number {
  return results.reduce((sum, result) => sum + result.candidates.length, 0);
}

function nowMs(deps: Pick<WalmartBatchJobDeps, "now">): number {
  return deps.now?.() ?? Date.now();
}

function isoFromMs(value: number): string {
  return new Date(value).toISOString();
}

function makeBatchId(jobId: string, startedAt: number): string {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `${jobId}-${Math.floor(startedAt).toString(36)}-${random}`.slice(0, 120);
}

function makeOpaqueId(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `${prefix}-${random}`.slice(0, 120);
}

function leaseKey(job: PersistedBatchJob): string {
  return `${job.jobId}:${job.batchId}:${job.activeWaveLeaseId ?? "none"}`;
}

function buildStorageKey(identity: SmartCartBuildIdentity): string {
  return [
    identity.extensionVersion,
    identity.commit,
    identity.buildTime,
    identity.buildMode,
  ].join(":");
}

function sanitizeBuildIdentity(identity: SmartCartBuildIdentity): SmartCartBuildIdentity {
  return {
    commit: sanitizeBuildField(identity.commit),
    buildTime: sanitizeBuildField(identity.buildTime),
    extensionVersion: sanitizeBuildField(identity.extensionVersion),
    buildMode: sanitizeBuildField(identity.buildMode),
  };
}

function sanitizeBuildField(value: unknown): string {
  if (typeof value !== "string") {
    return "unknown";
  }
  return value.replace(/[^A-Za-z0-9:_.+\-TZ]/g, "").slice(0, 80) || "unknown";
}

function sanitizeCartLines(items: CartLine[]): CartLine[] {
  return items.map((item) => ({
    itemId: item.itemId,
    title: item.title,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    productUrl: item.productUrl,
  }));
}

function sanitizeRetailerContextForJob(context: RetailerContext | null): RetailerContext | null {
  if (!context) {
    return null;
  }
  return {
    ...context,
    currentUrl: null,
    documentNonce: context.documentNonce ?? null,
    storeContext: context.storeContext ?? null,
  };
}
