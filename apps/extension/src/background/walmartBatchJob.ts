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

export const ACTIVE_BATCH_JOB_STORAGE_KEY = "smartcart.activeBatchJob.v1";

const JOB_SCHEMA_VERSION = 1;
const DEFAULT_SETUP_TIMEOUT_MS = 20000;
const DEFAULT_REQUEST_TIMEOUT_MS = 45000;
const DEFAULT_WAVE_TIMEOUT_MS = 75000;

export type BatchJobErrorCode =
  | "BATCH_JOB_ID_MISMATCH"
  | "BATCH_JOB_GENERATION_MISMATCH"
  | "BATCH_WAVE_ALREADY_RUNNING"
  | "BATCH_JOB_TERMINAL"
  | "BATCH_LATE_RESULT_DISCARDED"
  | "BATCH_WORKER_POISONED"
  | "BATCH_JOB_NOT_FOUND";

export type BatchJobStatus =
  | "running"
  | "canceling"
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
  setupTimeoutMs?: number;
  requestTimeoutMs?: number;
  waveTimeoutMs?: number;
}

export interface ActiveBatchRequest {
  requestId: string;
  operationId: string;
  waveLeaseId: string;
  generation: number;
  tabId: number;
  slot: number;
  attempt: number;
  startedAt: string;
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
  activeRequests: ActiveBatchRequest[];
  workerTabIds: number[];
  poisonedWorkerTabIds: number[];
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
  phase: "BATCH_SEARCHING" | "OPTIMIZING_CART" | "PARTIAL" | "FAILED" | "CANCELED";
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
  cancellationRequested: boolean;
  outputDelivered: boolean;
  diagnosticCode: string | null;
  buildIdentity: SmartCartBuildIdentity;
  toolCall: ToolCall;
  conversationId: string | null;
  terminalOutput: BatchSearchWalmartProductsOutput | null;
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
    if (existing && isActiveStatus(existing.status)) {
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

    const input = parseBatchSearchInput(toolCall.arguments);
    const startedAtMs = nowMs(deps);
    const startedAt = isoFromMs(startedAtMs);
    const batchId = makeBatchId(input.jobId, startedAtMs);
    const searchConcurrency = clampBatchSearchConcurrency(deps.concurrency);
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

      const cached = input.refresh
        ? null
        : (deps.cache?.get({
            query: effectiveRequest.query,
            store,
            fulfillmentMode,
            preferredPackageText: effectiveRequest.preferredPackageText,
            schemaVersion: deps.schemaVersion,
          }) ?? null);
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
      activeRequests: [],
      workerTabIds: [],
      poisonedWorkerTabIds: [],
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
  return getWalmartBatchJob(deps, identity);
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

  if (job.pendingRequestIds.length === 0) {
    const terminal = terminalizeJob(job, deps, statusFromResults(job.results, false), job.diagnosticCode);
    const tabsToClose = [...new Set(job.workerTabIds)];
    activeWaveLeaseKeys.delete(leaseKey(job));
    await deps.storage.set(terminal);
    return { response: toSnapshot(terminal, deps), tabsToClose };
  }

  reconstructCacheFromJob(job, deps);
  const waveRequestIds = job.pendingRequestIds.slice(0, job.searchConcurrency);
  const remainingPending = job.pendingRequestIds.slice(waveRequestIds.length);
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
      attempt: 0,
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

  let challengeDetected = false;
  const nextResults = new Map(authoritative.results.map((result) => [result.requestId, result]));
  const poisonedTabIds = new Set(authoritative.poisonedWorkerTabIds);
  const tabsToClose = new Set<number>();
  let additionalSearches = 0;
  let additionalRetries = 0;
  let diagnosticCode = authoritative.diagnosticCode;

  for (let index = 0; index < claim.activeRequests.length; index += 1) {
    const active = claim.activeRequests[index]!;
    const request = requestById(authoritative, active.requestId);
    const settled = settlement.settled[index] ?? null;
    const run = normalizeSettledRun(settled, request, active, settlement.waveTimedOut);
    additionalSearches += run.searchAttempts;
    additionalRetries += run.result.retryCount;
    diagnosticCode = run.result.diagnosticCode ?? diagnosticCode;
    if (run.poisonedTabId !== null) {
      poisonedTabIds.add(run.poisonedTabId);
      tabsToClose.add(run.poisonedTabId);
      diagnosticCode = "BATCH_WORKER_POISONED";
    }
    if (!runMatchesActiveRequest(run, active)) {
      diagnosticCode = "BATCH_LATE_RESULT_DISCARDED";
      continue;
    }
    nextResults.set(request.requestId, run.result);
    if (run.result.diagnosticCode === "WALMART_CHALLENGE_OR_LOGIN") {
      challengeDetected = true;
    }
    if (run.result.status === "complete" || run.result.status === "no_results") {
      deps.cache?.set(
        {
          query: request.query,
          store: authoritative.expectedStore,
          fulfillmentMode: authoritative.fulfillmentMode,
          preferredPackageText: request.preferredPackageText,
          schemaVersion: authoritative.batchSchemaVersion,
        },
        run.result,
      );
    }
  }

  const updatedAt = isoFromMs(nowMs(deps));
  let job: PersistedBatchJob = {
    ...authoritative,
    generation: authoritative.generation + 1,
    activeWaveLeaseId: null,
    activeWaveStartedAt: null,
    activeWaveGeneration: null,
    activeRequests: [],
    workerTabIds: authoritative.workerTabIds.filter((tabId) => !poisonedTabIds.has(tabId)),
    poisonedWorkerTabIds: [...poisonedTabIds],
    results: authoritative.input.requests
      .map((request) => nextResults.get(request.requestId))
      .filter((result): result is BatchSearchResult => Boolean(result)),
    internalSearchCount: authoritative.internalSearchCount + additionalSearches,
    retryCount: authoritative.retryCount + additionalRetries,
    candidateCount: countCandidates(Array.from(nextResults.values())),
    diagnosticCode,
    updatedAt,
    lastProgressAt: updatedAt,
  };

  activeWaveLeaseKeys.delete(leaseKey(authoritative));

  if (challengeDetected) {
    tabsToCloseForJob(job).forEach((tabId) => tabsToClose.add(tabId));
    job = {
      ...job,
      pendingRequestIds: [],
      results: appendMissingResults(job, "BATCH_STOPPED_FOR_CHALLENGE"),
    };
    job = terminalizeJob(job, deps, "challenge", "WALMART_CHALLENGE_OR_LOGIN");
  } else if (job.pendingRequestIds.length === 0) {
    tabsToCloseForJob(job).forEach((tabId) => tabsToClose.add(tabId));
    job = terminalizeJob(job, deps, statusFromResults(job.results, false), job.diagnosticCode);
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
  let searchAttempts = 0;
  let retryCount = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await withTimeout(
        deps.navigateSearchTab(activeRequest.tabId, deps.buildSearchUrl(request.query)),
        deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        "BATCH_NAVIGATION_TIMEOUT",
      );
      searchAttempts += 1;
      const search = await withTimeout(
        deps.searchRequestInTab(
          activeRequest.tabId,
          request,
          attempt,
          expectedContext,
          parentToolCall,
        ),
        deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        "BATCH_REQUEST_TIMEOUT",
      );
      if (search.status === "challenge") {
        return {
          request,
          result: makeFailedResult(request, "WALMART_CHALLENGE_OR_LOGIN", retryCount),
          searchAttempts,
          activeRequest,
          poisonedTabId: null,
        };
      }
      if (search.status === "complete") {
        return {
          request,
          result: makeCandidateResult(request, search.candidates, retryCount),
          searchAttempts,
          activeRequest,
          poisonedTabId: null,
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
          activeRequest,
          poisonedTabId: null,
        };
      }
      if (attempt === 0 && shouldRetrySearch(search.diagnosticCode)) {
        retryCount += 1;
        continue;
      }
      return {
        request,
        result: makeFailedResult(request, search.diagnosticCode ?? "BATCH_SEARCH_FAILED", retryCount),
        searchAttempts,
        activeRequest,
        poisonedTabId: null,
      };
    } catch (error) {
      if (error instanceof BatchJobTimeoutError) {
        return {
          request,
          result: makeFailedResult(request, error.code, retryCount),
          searchAttempts,
          activeRequest,
          poisonedTabId: activeRequest.tabId,
        };
      }
      if (attempt === 0) {
        retryCount += 1;
        continue;
      }
      const diagnostic =
        error instanceof BatchJobTimeoutError
          ? error.code
          : error instanceof Error
            ? error.message
            : "BATCH_SEARCH_FAILED";
      return {
        request,
        result: makeFailedResult(request, diagnostic, retryCount),
        searchAttempts,
        activeRequest,
        poisonedTabId: null,
      };
    }
  }
  return {
    request,
    result: makeFailedResult(request, "BATCH_SEARCH_FAILED", retryCount),
    searchAttempts,
    activeRequest,
    poisonedTabId: null,
  };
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
    result: makeFailedResult(request, diagnostic, 0),
    searchAttempts: 0,
    activeRequest,
    poisonedTabId: activeRequest.tabId,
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
  const activeIds = job.activeRequests.map((request) => request.requestId);
  const tabsToClose = [...new Set(job.workerTabIds)];
  return {
    tabsToClose,
    job: {
    ...job,
    generation: job.generation + 1,
    activeWaveLeaseId: null,
    activeWaveStartedAt: null,
    activeWaveGeneration: null,
    pendingRequestIds: [...activeIds, ...job.pendingRequestIds].filter(
      (requestId, index, all) => all.indexOf(requestId) === index,
    ),
    activeRequests: [],
    workerTabIds: [],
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
    activeWaveLeaseId: null,
    activeWaveStartedAt: null,
    activeWaveGeneration: null,
    activeRequests: [],
    workerTabIds: [],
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
  if (!isActiveStatus(job.status) || job.storageBuildKey === buildStorageKey(deps.buildIdentity)) {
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
    cancellationRequested: job.cancellationRequested,
    outputDelivered: job.outputDelivered,
    diagnosticCode: job.diagnosticCode,
    buildIdentity: job.buildIdentity,
    toolCall: job.toolCall,
    conversationId: job.conversationId,
    terminalOutput: job.terminalOutput,
  };
}

function phaseForStatus(status: BatchJobStatus): BatchJobSnapshot["phase"] {
  switch (status) {
    case "complete":
      return "OPTIMIZING_CART";
    case "partial":
      return "PARTIAL";
    case "canceled":
    case "canceling":
      return "CANCELED";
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
  return status === "running" || status === "canceling";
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
