import type {
  BatchSearchResult,
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  BatchSearchWalmartRequest,
  CartLine,
  CartSnapshot,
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

export const ACTIVE_BATCH_JOB_STORAGE_KEY = "smartcart.activeBatchJob.v1";

const JOB_SCHEMA_VERSION = 1;
const DEFAULT_SETUP_TIMEOUT_MS = 20000;
const DEFAULT_REQUEST_TIMEOUT_MS = 45000;
const DEFAULT_WAVE_TIMEOUT_MS = 75000;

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
  results: BatchSearchResult[];
  pendingRequestIds: string[];
  activeRequests: ActiveBatchRequest[];
  workerTabIds: number[];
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
}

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

export async function startWalmartBatchJob(
  toolCall: ToolCall,
  conversationId: string | null,
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot> {
  const existing = await deps.storage.get();
  if (existing && isActiveStatus(existing.status)) {
    const repaired = await failIfStaleBuild(existing, deps);
    if (repaired.status !== existing.status || repaired.diagnosticCode !== existing.diagnosticCode) {
      await deps.storage.set(repaired);
      return toSnapshot(repaired, deps);
    }
    if (existing.toolCall.callId === toolCall.callId || existing.jobId === toolCall.arguments.jobId) {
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
  let cacheHitCount = 0;

  for (const request of input.requests) {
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
      continue;
    }

    const cached = input.refresh
      ? null
      : (deps.cache?.get({
          query: request.query,
          store,
          fulfillmentMode,
          preferredPackageText: request.preferredPackageText,
          schemaVersion: deps.schemaVersion,
        }) ?? null);
    if (cached) {
      results.push({
        ...cached,
        requestId: request.requestId,
        query: request.query,
        cacheHit: true,
      });
      cacheHitCount += 1;
      continue;
    }

    pendingRequestIds.push(request.requestId);
  }

  let job: PersistedBatchJob = {
    schemaVersion: JOB_SCHEMA_VERSION,
    storageBuildKey: buildStorageKey(deps.buildIdentity),
    buildIdentity: sanitizeBuildIdentity(deps.buildIdentity),
    batchSchemaVersion: deps.schemaVersion,
    conversationId,
    toolCall,
    input,
    jobId: input.jobId,
    batchId,
    status: "running",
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
    results,
    pendingRequestIds,
    activeRequests: [],
    workerTabIds: [],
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
}

export async function getWalmartBatchJob(
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot | BatchJobEmptySnapshot> {
  const job = await deps.storage.get();
  if (!job) {
    return { ok: true, job: null };
  }
  const repaired = await failIfStaleBuild(job, deps);
  if (repaired !== job) {
    await closeWorkerTabs(repaired, deps);
    await deps.storage.set(repaired);
  }
  return toSnapshot(repaired, deps);
}

export async function resumeWalmartBatchJob(
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot | BatchJobEmptySnapshot> {
  return getWalmartBatchJob(deps);
}

export async function cancelWalmartBatchJob(
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot | BatchJobEmptySnapshot> {
  const job = await deps.storage.get();
  if (!job) {
    return { ok: true, job: null };
  }
  if (!isTerminalStatus(job.status)) {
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
    await closeWorkerTabs(canceled, deps);
    await deps.storage.set(canceled);
    return toSnapshot(canceled, deps);
  }
  return toSnapshot(job, deps);
}

export async function clearWalmartBatchJob(deps: WalmartBatchJobDeps): Promise<{ ok: true }> {
  const job = await deps.storage.get();
  if (!job || isTerminalStatus(job.status)) {
    await deps.storage.clear();
  }
  return { ok: true };
}

export async function markWalmartBatchJobOutputDelivered(
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot | BatchJobEmptySnapshot> {
  const job = await deps.storage.get();
  if (!job) {
    return { ok: true, job: null };
  }
  const updated = {
    ...job,
    outputDelivered: true,
    updatedAt: isoFromMs(nowMs(deps)),
  };
  await deps.storage.set(updated);
  return toSnapshot(updated, deps);
}

export async function runNextWalmartBatchWave(
  deps: WalmartBatchJobDeps,
): Promise<BatchJobSnapshot | BatchJobEmptySnapshot> {
  const stored = await deps.storage.get();
  if (!stored) {
    return { ok: true, job: null };
  }
  let job = await failIfStaleBuild(stored, deps);
  if (isTerminalStatus(job.status)) {
    await deps.storage.set(job);
    return toSnapshot(job, deps);
  }
  if (job.cancellationRequested || job.status === "canceling") {
    job = terminalizeJob(job, deps, "canceled", "BATCH_JOB_CANCELED");
    await closeWorkerTabs(job, deps);
    await deps.storage.set(job);
    return toSnapshot(job, deps);
  }

  if (job.activeRequests.length > 0) {
    job = await repairInterruptedActiveRequests(job, deps);
  }

  if (job.pendingRequestIds.length === 0) {
    job = terminalizeJob(job, deps, statusFromResults(job.results, false), job.diagnosticCode);
    await closeWorkerTabs(job, deps);
    await deps.storage.set(job);
    return toSnapshot(job, deps);
  }

  const waveRequestIds = job.pendingRequestIds.slice(0, job.searchConcurrency);
  const remainingPending = job.pendingRequestIds.slice(waveRequestIds.length);
  const currentWave = job.currentWave + 1;
  const activeRequests: ActiveBatchRequest[] = [];
  const workerTabIds = [...job.workerTabIds];
  const waveStartedAt = isoFromMs(nowMs(deps));

  for (let index = 0; index < waveRequestIds.length; index += 1) {
    const request = requestById(job, waveRequestIds[index]!);
    const tab = await ensureWorkerTab(workerTabIds, index, request, deps);
    activeRequests.push({
      requestId: request.requestId,
      tabId: tab.id,
      slot: index,
      attempt: 0,
      startedAt: waveStartedAt,
    });
  }

  job = {
    ...job,
    status: "running",
    currentWave,
    pendingRequestIds: remainingPending,
    activeRequests,
    workerTabIds,
    updatedAt: waveStartedAt,
  };
  await deps.storage.set(job);

  const waveRuns = activeRequests.map((active) =>
    runSingleJobRequest(
      requestById(job, active.requestId),
      active.tabId,
      deps,
      job.expectedContext,
      job.toolCall,
    ),
  );
  const settled = await settleWaveWithTimeout(
    waveRuns,
    deps.waveTimeoutMs ?? DEFAULT_WAVE_TIMEOUT_MS,
  );

  let challengeDetected = false;
  const nextResults = new Map(job.results.map((result) => [result.requestId, result]));
  let additionalSearches = 0;
  let additionalRetries = 0;
  let diagnosticCode = job.diagnosticCode;

  for (let index = 0; index < activeRequests.length; index += 1) {
    const active = activeRequests[index]!;
    const request = requestById(job, active.requestId);
    const result = settled[index];
    const run =
      result?.status === "fulfilled"
        ? result.value
        : {
            request,
            result: makeFailedResult(
              request,
              result?.reason instanceof BatchJobTimeoutError
                ? result.reason.code
                : "BATCH_REQUEST_FAILED",
              0,
            ),
            searchAttempts: 0,
          };
    additionalSearches += run.searchAttempts;
    additionalRetries += run.result.retryCount;
    diagnosticCode = run.result.diagnosticCode ?? diagnosticCode;
    nextResults.set(request.requestId, run.result);
    if (run.result.diagnosticCode === "WALMART_CHALLENGE_OR_LOGIN") {
      challengeDetected = true;
    }
    if (run.result.status === "complete" || run.result.status === "no_results") {
      deps.cache?.set(
        {
          query: request.query,
          store: job.expectedStore,
          fulfillmentMode: job.fulfillmentMode,
          preferredPackageText: request.preferredPackageText,
          schemaVersion: job.batchSchemaVersion,
        },
        run.result,
      );
    }
  }

  const updatedAt = isoFromMs(nowMs(deps));
  job = {
    ...job,
    activeRequests: [],
    results: job.input.requests
      .map((request) => nextResults.get(request.requestId))
      .filter((result): result is BatchSearchResult => Boolean(result)),
    internalSearchCount: job.internalSearchCount + additionalSearches,
    retryCount: job.retryCount + additionalRetries,
    candidateCount: countCandidates(Array.from(nextResults.values())),
    diagnosticCode,
    updatedAt,
    lastProgressAt: updatedAt,
  };

  if (challengeDetected) {
    job = {
      ...job,
      pendingRequestIds: [],
      results: appendMissingResults(job, "BATCH_STOPPED_FOR_CHALLENGE"),
    };
    job = terminalizeJob(job, deps, "challenge", "WALMART_CHALLENGE_OR_LOGIN");
    await closeWorkerTabs(job, deps);
  } else if (job.cancellationRequested) {
    job = terminalizeJob(job, deps, "canceled", "BATCH_JOB_CANCELED");
    await closeWorkerTabs(job, deps);
  } else if (job.pendingRequestIds.length === 0) {
    job = terminalizeJob(job, deps, statusFromResults(job.results, false), job.diagnosticCode);
    await closeWorkerTabs(job, deps);
  }

  await deps.storage.set(job);
  return toSnapshot(job, deps);
}

async function runSingleJobRequest(
  request: BatchSearchWalmartRequest,
  tabId: number,
  deps: WalmartBatchJobDeps,
  expectedContext: RetailerContext | null,
  parentToolCall: ToolCall,
): Promise<SingleRequestRunResult> {
  let searchAttempts = 0;
  let retryCount = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await withTimeout(
        deps.navigateSearchTab(tabId, deps.buildSearchUrl(request.query)),
        deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        "BATCH_NAVIGATION_TIMEOUT",
      );
      searchAttempts += 1;
      const search = await withTimeout(
        deps.searchRequestInTab(tabId, request, attempt, expectedContext, parentToolCall),
        deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        "BATCH_REQUEST_TIMEOUT",
      );
      if (search.status === "challenge") {
        return {
          request,
          result: makeFailedResult(request, "WALMART_CHALLENGE_OR_LOGIN", retryCount),
          searchAttempts,
        };
      }
      if (search.status === "complete") {
        return {
          request,
          result: makeCandidateResult(request, search.candidates, retryCount),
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
        result: makeFailedResult(request, search.diagnosticCode ?? "BATCH_SEARCH_FAILED", retryCount),
        searchAttempts,
      };
    } catch (error) {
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
      };
    }
  }
  return {
    request,
    result: makeFailedResult(request, "BATCH_SEARCH_FAILED", retryCount),
    searchAttempts,
  };
}

async function settleWaveWithTimeout(
  runs: Array<Promise<SingleRequestRunResult>>,
  waveTimeoutMs: number,
): Promise<Array<PromiseSettledResult<SingleRequestRunResult>>> {
  try {
    return await withTimeout(Promise.allSettled(runs), waveTimeoutMs, "BATCH_WAVE_TIMEOUT");
  } catch (error) {
    return runs.map(() => ({
      status: "rejected",
      reason: error,
    }));
  }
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

async function repairInterruptedActiveRequests(
  job: PersistedBatchJob,
  deps: WalmartBatchJobDeps,
): Promise<PersistedBatchJob> {
  const activeIds = job.activeRequests.map((request) => request.requestId);
  for (const tabId of job.workerTabIds) {
    await deps.closeTab(tabId).catch(() => undefined);
  }
  return {
    ...job,
    pendingRequestIds: [...activeIds, ...job.pendingRequestIds].filter(
      (requestId, index, all) => all.indexOf(requestId) === index,
    ),
    activeRequests: [],
    workerTabIds: [],
    diagnosticCode: "BATCH_JOB_RESUMED_AFTER_INTERRUPTION",
    updatedAt: isoFromMs(nowMs(deps)),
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
    results,
    pendingRequestIds: [],
    activeRequests: [],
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
    existingCartItems: job.existingCartItems,
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function orderedResults(job: PersistedBatchJob): BatchSearchResult[] {
  return job.input.requests.map(
    (request) =>
      job.results.find((result) => result.requestId === request.requestId) ??
      makeFailedResult(request, "BATCH_REQUEST_NOT_COMPLETED", 0),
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

async function closeWorkerTabs(job: PersistedBatchJob, deps: WalmartBatchJobDeps): Promise<void> {
  const uniqueTabIds = [...new Set(job.workerTabIds)];
  await Promise.all(uniqueTabIds.map((tabId) => deps.closeTab(tabId).catch(() => undefined)));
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
