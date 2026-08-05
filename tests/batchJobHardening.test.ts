import type {
  BatchSearchResult,
  BatchSearchWalmartProductsOutput,
  BatchSearchWalmartRequest,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  ToolCall,
} from "@smartcart/contracts";
import { BatchSearchWalmartProductsOutputSchema } from "@smartcart/contracts";
import { BatchSearchCache } from "@smartcart/retailer-core/walmart-batch-shopping";
import { beforeEach, describe, expect, it } from "vitest";
import { detectWalmartHumanVerification } from "../apps/extension/src/background/walmartHumanVerification.js";
import {
  BatchJobTimeoutError,
  cancelWalmartBatchJob,
  clearWalmartBatchJob,
  getWalmartBatchJob,
  markWalmartBatchJobOutputDelivered,
  resumeWalmartBatchJob,
  resetBatchJobRuntimeStateForTests,
  runNextWalmartBatchWave,
  startWalmartBatchJob,
  withTimeout,
  type BatchJobErrorCode,
  type BatchJobResponse,
  type BatchJobSnapshot,
  type BatchJobStorage,
  type BatchSearchSessionCache,
  type PersistedBatchJob,
  type WalmartBatchJobDeps,
} from "../apps/extension/src/background/walmartBatchJob.js";
import type { BatchSearchTabResult } from "../apps/extension/src/background/walmartBatchSearch.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

describe("persistent Walmart batch job runner", () => {
  beforeEach(() => {
    resetBatchJobRuntimeStateForTests();
  });

  it("runs a 15 item direct batch with capped concurrency, incremental progress, and one tool output", async () => {
    const harness = makeHarness(makeRequests(15));
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    expect(snapshot.completed).toBe(0);
    expect(snapshot.total).toBe(15);
    expect(snapshot.currentWave).toBeNull();
    expect(harness.stats.searches).toEqual([]);
    expect(harness.stats.cartReads).toBe(1);

    const completedByWave: number[] = [];
    for (let wave = 0; wave < 8; wave += 1) {
      harness.advance(1000);
      snapshot = await runWave(harness, snapshot);
      completedByWave.push(snapshot.completed);
      expect(snapshot.currentWave).toBe(wave + 1);
      expect(snapshot.elapsedMs).toBeGreaterThanOrEqual((wave + 1) * 1000);
    }

    const finalSnapshot = expectSnapshot(await getWalmartBatchJob(harness.deps));
    expect(completedByWave).toEqual([2, 4, 6, 8, 10, 12, 14, 15]);
    expect(finalSnapshot.terminalOutput?.status).toBe("complete");
    expect(finalSnapshot.terminalOutput?.zeroWriteActions).toBe(true);
    expect(finalSnapshot.terminalOutput?.checkoutInvoked).toBe(false);
    expect(finalSnapshot.terminalOutput).toBeTruthy();
    expect(harness.stats.createdTabs).toHaveLength(2);
    expect(harness.stats.maxActiveSearches).toBeLessThanOrEqual(2);
    expect([...new Set(harness.stats.closedTabs)].sort()).toEqual(harness.stats.createdTabs.sort());
  });

  it("freezes elapsed time for terminal batch jobs while running jobs keep advancing", async () => {
    const harness = makeHarness(makeRequests(1));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    harness.advance(1500);
    const running = expectSnapshot(await getWalmartBatchJob(harness.deps));
    expect(running.elapsedMs).toBe(1500);

    const completed = await runWave(harness, started);
    const completedElapsed = completed.elapsedMs;
    harness.advance(60_000);
    expect(expectSnapshot(await getWalmartBatchJob(harness.deps)).elapsedMs).toBe(completedElapsed);

    const partialJob = {
      ...expectStored(harness.storage.peek()),
      status: "partial" as const,
      terminalOutput: {
        ...completed.terminalOutput!,
        status: "partial" as const,
        elapsedMs: 2500,
      },
    };
    harness.storage.replace(partialJob);
    harness.advance(60_000);
    expect(expectSnapshot(await getWalmartBatchJob(harness.deps)).elapsedMs).toBe(2500);

    const cancelHarness = makeHarness(makeRequests(2));
    const cancelStarted = await startWalmartBatchJob(
      cancelHarness.toolCall,
      "conversation-cancel",
      cancelHarness.deps,
    );
    cancelHarness.advance(1234);
    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(cancelHarness.deps, identity(cancelStarted)),
    );
    cancelHarness.advance(60_000);
    expect(expectSnapshot(await getWalmartBatchJob(cancelHarness.deps)).elapsedMs).toBe(
      canceled.elapsedMs,
    );
  });

  it("makes cancel authoritative while a wave is awaiting and prevents late overwrite", async () => {
    const deferredSearches: Array<Deferred<BatchSearchTabResult>> = [];
    const harness = makeHarness(makeRequests(3), {
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        const deferred = makeDeferred<BatchSearchTabResult>();
        deferredSearches.push(deferred);
        return deferred.promise;
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const runPromise = runNextWalmartBatchWave(harness.deps, identity(started));
    await waitUntil(() => deferredSearches.length === 2);
    const claimed = expectStored(harness.storage.peek());

    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(harness.deps, {
        jobId: claimed.jobId,
        batchId: claimed.batchId,
      }),
    );
    expect(canceled.status).toBe("canceled");
    expect(canceled.terminalOutput?.status).toBe("canceled");

    for (const [index, deferred] of deferredSearches.entries()) {
      deferred.resolve({
        status: "complete",
        candidates: [candidate(`late-${index}`, `late item ${index}`)],
        diagnosticCode: null,
      });
    }
    const lateRun = expectSnapshot(await runPromise);
    const finalStored = expectStored(harness.storage.peek());

    expect(lateRun.status).toBe("canceled");
    expect(finalStored.status).toBe("canceled");
    expect(finalStored.terminalOutput?.status).toBe("canceled");
    expect(finalStored.results.every((result) => result.status === "canceled")).toBe(true);
    expect([...new Set(harness.stats.closedTabs)].sort()).toEqual(harness.stats.createdTabs.sort());
  });

  it("keeps canceled as a monotonic terminal state", async () => {
    const harness = makeHarness(makeRequests(4));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(harness.deps, {
        jobId: started.jobId,
        batchId: started.batchId,
      }),
    );

    const afterRun = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(canceled)));
    expect(afterRun.status).toBe("canceled");
    expect(afterRun.terminalOutput?.status).toBe("canceled");
    expect(expectStored(harness.storage.peek()).status).toBe("canceled");
  });

  it("closes timed-out tabs, defers retry, and cools down only after current instability", async () => {
    const never = new Promise<BatchSearchTabResult>(() => undefined);
    const harness = makeHarness(makeRequests(2), {
      concurrency: 1,
      requestTimeoutMs: 5,
      recoverableRetryBackoffMs: 0,
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        return request.requestId === "item-0"
          ? never
          : {
              status: "complete",
              candidates: [candidate("candidate-item-1", "item 1 product")],
              diagnosticCode: null,
            };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    snapshot = await runWave(harness, snapshot);
    const poisonedTab = harness.stats.createdTabs[0];
    expect(snapshot.poisonedWorkerTabCount).toBe(1);
    expect(harness.stats.closedTabs).toContain(poisonedTab);
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.retryQueueSize).toBe(1);
    expect(snapshot.terminalOutput).toBeNull();

    snapshot = await runWave(harness, snapshot);
    expect(harness.stats.createdTabs[1]).not.toBe(poisonedTab);
    expect(harness.stats.navigations.some((nav) => nav.tabId === poisonedTab && nav.url.includes("item%201"))).toBe(
      false,
    );
    expect(snapshot.status).toBe("running");
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.retryQueueSize).toBe(1);

    snapshot = await runWave(harness, snapshot);
    expect(snapshot.status).toBe("cooling_down");
    expect(snapshot.phase).toBe("COOLING_DOWN");
    expect(snapshot.terminalOutput).toBeNull();
  });

  it("preserves completed results before a wave timeout and requeues unfinished requests", async () => {
    const deferred = [makeDeferred<BatchSearchTabResult>(), makeDeferred<BatchSearchTabResult>()];
    const harness = makeHarness(makeRequests(3), {
      requestTimeoutMs: 1000,
      waveTimeoutMs: 10,
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        if (request.requestId === "item-0") {
          return {
            status: "complete",
            candidates: [candidate("candidate-item-0", "item 0 product")],
            diagnosticCode: null,
          };
        }
        return deferred[Number(request.requestId.slice(-1)) - 1]!.promise;
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const snapshot = await runWave(harness, started);

    expect(snapshot.terminalOutput).toBeNull();
    expect(snapshot.completed).toBe(1);
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.retryQueueSize).toBe(1);
    expect(harness.stats.closedTabs).toEqual([harness.stats.createdTabs[1]]);

    deferred.forEach((entry, index) =>
      entry.resolve({
        status: "complete",
        candidates: [candidate(`late-${index}`, `late product ${index}`)],
        diagnosticCode: null,
      }),
    );
    await delay(0);
    expect(expectStored(harness.storage.peek()).terminalOutput).toBeNull();
    expect(expectStored(harness.storage.peek()).results).toHaveLength(1);
  });

  it("allows only one simultaneous RUN_NEXT_WAVE caller to obtain the lease", async () => {
    const deferredSearches: Array<Deferred<BatchSearchTabResult>> = [];
    const harness = makeHarness(makeRequests(3), {
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        const deferred = makeDeferred<BatchSearchTabResult>();
        deferredSearches.push(deferred);
        return deferred.promise;
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const first = runNextWalmartBatchWave(harness.deps, identity(started));
    await waitUntil(() => deferredSearches.length === 2);
    const second = await runNextWalmartBatchWave(harness.deps, identity(started));

    expectError(second, "BATCH_WAVE_ALREADY_RUNNING");
    expect(harness.stats.searches).toEqual(["item-0", "item-1"]);

    deferredSearches.forEach((deferred, index) =>
      deferred.resolve({
        status: "complete",
        candidates: [candidate(`candidate-item-${index}`, `item ${index} product`)],
        diagnosticCode: null,
      }),
    );
    const firstResult = expectSnapshot(await first);
    expect(firstResult.terminalOutput).toBeNull();
    expect(firstResult.completed).toBe(2);
  });

  it("rejects stale side panel mutations for the wrong job", async () => {
    const harness = makeHarness(makeRequests(4));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const wrong = { jobId: "old-job", batchId: "old-batch", expectedGeneration: started.generation };

    expectError(await runNextWalmartBatchWave(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expectError(await cancelWalmartBatchJob(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expectError(await markWalmartBatchJobOutputDelivered(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expectError(await clearWalmartBatchJob(harness.deps, wrong), "BATCH_JOB_ID_MISMATCH");
    expect(expectStored(harness.storage.peek()).status).toBe("running");
  });

  it("does not let stale MARK_DELIVERED or CLEAR mutate a newer job", async () => {
    const harness = makeHarness(makeRequests(1));
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    snapshot = await runWave(harness, snapshot);
    const oldIdentity = { jobId: snapshot.jobId, batchId: snapshot.batchId };
    await markWalmartBatchJobOutputDelivered(harness.deps, oldIdentity);
    await clearWalmartBatchJob(harness.deps, oldIdentity);

    const newerToolCall = makeToolCall("newer", makeRequests(1));
    const newer = await startWalmartBatchJob(newerToolCall, "conversation-b", harness.deps);

    expectError(
      await markWalmartBatchJobOutputDelivered(harness.deps, oldIdentity),
      "BATCH_JOB_ID_MISMATCH",
    );
    expectError(await clearWalmartBatchJob(harness.deps, oldIdentity), "BATCH_JOB_ID_MISMATCH");
    expect(expectStored(harness.storage.peek()).jobId).toBe(newer.jobId);
  });

  it("repairs an abandoned service-worker wave lease exactly once", async () => {
    const harness = makeHarness(makeRequests(5));
    const snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    await runWave(harness, snapshot);
    const interrupted = expectStored(harness.storage.peek());
    const abandonedGeneration = interrupted.generation + 1;
    interrupted.generation = abandonedGeneration;
    interrupted.activeWaveLeaseId = "wave-abandoned";
    interrupted.activeWaveGeneration = abandonedGeneration;
    interrupted.activeWaveStartedAt = "2026-08-01T00:00:03.000Z";
    interrupted.activeRequests = [
      {
        requestId: "item-3",
        operationId: "op-abandoned",
        waveLeaseId: "wave-abandoned",
        generation: abandonedGeneration,
        tabId: 999,
        slot: 0,
        attempt: 0,
        startedAt: "2026-08-01T00:00:03.000Z",
      },
    ];
    interrupted.pendingRequestIds = ["item-4"];
    interrupted.workerTabIds = [999];
    harness.storage.replace(interrupted);
    resetBatchJobRuntimeStateForTests();

    const repaired = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(interrupted)));
    expect(repaired.diagnosticCode).toBe("BATCH_JOB_RESUMED_AFTER_INTERRUPTION");
    expect(repaired.pendingCount).toBe(2);
    expect(repaired.completed).toBe(2);
    expect(harness.stats.closedTabs).toContain(999);

    const afterRepairWave = await runWave(harness, repaired);
    expect(afterRepairWave.terminalOutput).toBeNull();
    const completed = await runWave(harness, afterRepairWave);
    expect(completed.terminalOutput?.status).toBe("complete");
    expect(harness.stats.searches.filter((requestId) => requestId === "item-0")).toHaveLength(1);
    expect(harness.stats.searches.filter((requestId) => requestId === "item-3")).toHaveLength(1);
  });

  it("stops stale build resumes before running another wave", async () => {
    const harness = makeHarness(makeRequests(4), {
      buildIdentity: buildIdentity("oldbuild"),
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);

    const newBuildHarness = makeHarness(makeRequests(4), {
      storage: harness.storage,
      buildIdentity: buildIdentity("newbuild"),
    });
    const snapshot = expectSnapshot(await runNextWalmartBatchWave(newBuildHarness.deps, identity(started)));

    expect(snapshot.status).toBe("failed");
    expect(snapshot.diagnosticCode).toBe("BATCH_JOB_STALE_EXTENSION_BUILD");
    expect(snapshot.terminalOutput?.status).toBe("failed");
    expect(newBuildHarness.stats.searches).toEqual([]);
  });

  it("rejects stale generation claims when no wave is active", async () => {
    const harness = makeHarness(makeRequests(4));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    await runWave(harness, started);

    expectError(
      await runNextWalmartBatchWave(harness.deps, {
        jobId: started.jobId,
        batchId: started.batchId,
        expectedGeneration: started.generation,
      }),
      "BATCH_JOB_GENERATION_MISMATCH",
    );
  });

  it("returns one schema-valid canceled terminal model output with zero writes and checkout false", async () => {
    const harness = makeHarness(makeRequests(3));
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const canceled = expectSnapshot(
      await cancelWalmartBatchJob(harness.deps, {
        jobId: started.jobId,
        batchId: started.batchId,
      }),
    );
    const output = BatchSearchWalmartProductsOutputSchema.parse(
      canceled.terminalOutput,
    ) as BatchSearchWalmartProductsOutput;

    expect(output.status).toBe("canceled");
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
    expect(output.results).toHaveLength(3);
  });

  it("uses typed timeouts for promises that would otherwise never settle", async () => {
    await expect(withTimeout(new Promise(() => undefined), 5, "BATCH_REQUEST_TIMEOUT")).rejects.toBeInstanceOf(
      BatchJobTimeoutError,
    );
  });

  it("detects Walmart human verification from challenge signals without exposing page text", () => {
    const diagnostic = detectWalmartHumanVerification({
      pageType: "search",
      url: "https://www.walmart.com/blocked?x=private",
      visibleText: "Robot or human? Press and hold to continue.",
      documentNonce: "doc-private",
      observedAt: "2026-08-01T00:00:00.000Z",
    });

    expect(diagnostic.detected).toBe(true);
    expect(diagnostic.signals).toEqual(["url_challenge", "visible_text"]);
    expect(diagnostic.urlPath).toBe("/blocked");
    expect(JSON.stringify(diagnostic)).not.toContain("Press and hold");
  });

  it("pauses on human verification, preserves completed and pending work, and resumes only after a normal Walmart context", async () => {
    let challengeStillVisible = true;
    let challengeReturned = false;
    const harness = makeHarness(makeRequests(4), {
      concurrency: 2,
      readCurrentContext: async () => ({
        ...storeContext(),
        pageType: challengeStillVisible ? "challenge" : "search",
        challengeDetected: challengeStillVisible,
      }),
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        if (request.requestId === "item-1" && !challengeReturned) {
          challengeReturned = true;
          return {
            status: "challenge",
            candidates: [],
            diagnosticCode: "WALMART_HUMAN_VERIFICATION_REQUIRED",
          };
        }
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const paused = await runWave(harness, started);

    expect(paused.status).toBe("human_verification_required");
    expect(paused.phase).toBe("HUMAN_VERIFICATION_REQUIRED");
    expect(paused.terminalOutput).toBeNull();
    expect(paused.completed).toBe(1);
    expect(paused.pendingCount).toBe(3);
    expect(paused.customerMessage).toContain("human verification");
    expect([...new Set(harness.stats.closedTabs)].sort()).toEqual(harness.stats.createdTabs.sort());

    const stillPaused = expectSnapshot(await resumeWalmartBatchJob(harness.deps, identity(paused)));
    expect(stillPaused.status).toBe("human_verification_required");
    expect(harness.stats.searches).toEqual(["item-0", "item-1"]);

    challengeStillVisible = false;
    const resumed = expectSnapshot(await resumeWalmartBatchJob(harness.deps, identity(stillPaused)));
    expect(resumed.status).toBe("running");
    expect(resumed.searchConcurrency).toBe(1);
    expect(resumed.concurrencyMode).toBe("challenge_recovery");

    let snapshot = await runWave(harness, resumed);
    snapshot = await runWave(harness, snapshot);
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.terminalOutput?.status).toBe("complete");
    expect(harness.stats.searches).toEqual(["item-0", "item-1", "item-1", "item-2", "item-3"]);
  });

  it("retries recoverable failed searches in fresh tabs after backoff and never retries in the same tab", async () => {
    const attempts: Array<{ requestId: string; tabId: number; attempt: number }> = [];
    const harness = makeHarness(makeRequests(2), {
      concurrency: 2,
      recoverableRetryBackoffMs: 5000,
      searchRequestInTab: async (tabId, request, attempt) => {
        attempts.push({ requestId: request.requestId, tabId, attempt });
        harness.stats.searches.push(request.requestId);
        if (request.requestId === "item-0" && attempt === 0) {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
        }
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    snapshot = await runWave(harness, snapshot);

    expect(snapshot.completed).toBe(1);
    expect(snapshot.retryingCount).toBe(1);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.retryQueueSize).toBe(1);
    expect(snapshot.nextActionDelayMs).toBe(5000);
    const firstTab = attempts.find((attempt) => attempt.requestId === "item-0")?.tabId;

    harness.advance(4999);
    const waiting = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
    expect(waiting.pendingCount).toBe(0);
    expect(waiting.retryQueueSize).toBe(1);
    expect(waiting.nextActionDelayMs).toBe(1);
    expect(attempts.filter((attempt) => attempt.requestId === "item-0")).toHaveLength(1);

    harness.advance(1);
    snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(waiting)));
    expect(snapshot.terminalOutput?.status).toBe("complete");
    const itemAttempts = attempts.filter((attempt) => attempt.requestId === "item-0");
    expect(itemAttempts.map((attempt) => attempt.attempt)).toEqual([0, 1]);
    expect(itemAttempts[1]?.tabId).not.toBe(firstTab);
  });

  it("caps recoverable retry budgets and terminalizes only after the allowed fresh-tab attempts", async () => {
    const attempts: Array<{ tabId: number; attempt: number }> = [];
    const harness = makeHarness(makeRequests(1), {
      concurrency: 1,
      recoverableRetryBackoffMs: 0,
      searchRequestInTab: async (tabId, request, attempt) => {
        attempts.push({ tabId, attempt });
        harness.stats.searches.push(request.requestId);
        return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    snapshot = await runWave(harness, snapshot);
    snapshot = await runWave(harness, snapshot);
    snapshot = await runWave(harness, snapshot);

    expect(snapshot.terminalOutput?.status).toBe("failed");
    expect(snapshot.terminalOutput?.retryCount).toBe(2);
    expect(snapshot.terminalFailedCount).toBe(1);
    expect(attempts.map((attempt) => attempt.attempt)).toEqual([0, 1, 2]);
    expect(new Set(attempts.map((attempt) => attempt.tabId)).size).toBe(3);
  });

  it("runs recipe-manifest batches one request at a time with cumulative progress and a 2.5 second success gate", async () => {
    const harness = makeHarness(makeRequests(3), {
      concurrency: 4,
      recipeSearchDelayMs: 2500,
      toolCall: makeRecipeToolCall("wedding", makeRequests(3)),
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    expect(snapshot.searchConcurrency).toBe(1);
    expect(snapshot.concurrencyMode).toBe("recipe_conservative");
    expect(snapshot.overallTotalRequirements).toBe(63);
    expect(snapshot.overallCompletedRequirements).toBe(5);
    expect(snapshot.totalBatchCount).toBe(3);
    expect(snapshot.currentBatchIndex).toBe(1);

    snapshot = await runWave(harness, snapshot);
    expect(snapshot.completed).toBe(1);
    expect(snapshot.currentBatchCompleted).toBe(1);
    expect(snapshot.overallCompletedRequirements).toBe(6);
    expect(snapshot.nextActionDelayMs).toBe(2500);

    const waiting = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
    expect(waiting.completed).toBe(1);
    expect(waiting.nextActionDelayMs).toBe(2500);
    expect(harness.stats.searches).toEqual(["item-0"]);

    harness.advance(2500);
    snapshot = expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(waiting)));
    expect(snapshot.completed).toBe(2);
    expect(snapshot.overallCompletedRequirements).toBe(7);
    expect(harness.stats.maxActiveSearches).toBeLessThanOrEqual(1);
  });

  it("starts recipe search conservatively, promotes after four healthy first-pass searches, and never exceeds two", async () => {
    const requests = makeRequests(7);
    const harness = makeHarness(requests, {
      concurrency: 4,
      slowRecipeSearchDelayMs: 0,
      healthyRecipeSearchDelayMs: 0,
      toolCall: makeRecipeToolCall("wedding", requests),
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        harness.stats.activeSearches += 1;
        harness.stats.maxActiveSearches = Math.max(
          harness.stats.maxActiveSearches,
          harness.stats.activeSearches,
        );
        await delay(1);
        harness.stats.activeSearches -= 1;
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    expect(snapshot.searchConcurrency).toBe(1);
    expect(snapshot.customerPhase).toBe("first_pass");

    for (let index = 0; index < 4; index += 1) {
      snapshot = await runWave(harness, snapshot);
    }
    expect(snapshot.searchConcurrency).toBe(2);
    expect(snapshot.concurrencyPromotions).toBe(1);

    snapshot = await runWave(harness, snapshot);
    expect(harness.stats.maxActiveSearches).toBe(2);
    expect(snapshot.searchConcurrency).toBeLessThanOrEqual(2);
  });

  it("drops recipe concurrency to one after a timeout and keeps retry pass at one", async () => {
    const requests = makeRequests(7);
    const harness = makeHarness(requests, {
      concurrency: 4,
      recoverableRetryBackoffMs: 0,
      slowRecipeSearchDelayMs: 0,
      healthyRecipeSearchDelayMs: 0,
      retryRecipeSearchDelayMs: 0,
      toolCall: makeRecipeToolCall("wedding-timeout", requests),
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        if (request.requestId === "item-4") {
          return { status: "failed", candidates: [], diagnosticCode: "BATCH_REQUEST_TIMEOUT" };
        }
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    for (let index = 0; index < 4; index += 1) {
      snapshot = await runWave(harness, snapshot);
    }
    expect(snapshot.searchConcurrency).toBe(2);

    snapshot = await runWave(harness, snapshot);
    expect(snapshot.searchConcurrency).toBe(1);
    expect(snapshot.concurrencyDemotions).toBe(1);
    expect(snapshot.retryQueueSize).toBe(1);

    while (snapshot.pendingCount > 0) {
      snapshot = await runWave(harness, snapshot);
      if (snapshot.pendingCount > 0) {
        expect(snapshot.searchPass).toBe("first_pass");
      }
    }
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.searchPass).toBe("retry_pass");
    expect(snapshot.searchConcurrency).toBe(1);
  });

  it("defers first-pass failures into the retry queue and continues later requirements first", async () => {
    const attempts: string[] = [];
    const harness = makeHarness(makeRequests(4), {
      concurrency: 1,
      recoverableRetryBackoffMs: 0,
      searchRequestInTab: async (_tabId, request, attempt) => {
        attempts.push(`${request.requestId}:${attempt}`);
        harness.stats.searches.push(request.requestId);
        if (request.requestId === "item-0" && attempt === 0) {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
        }
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.pendingCount).toBe(3);
    expect(snapshot.retryQueueSize).toBe(1);

    snapshot = await runWave(harness, snapshot);
    expect(attempts).toEqual(["item-0:0", "item-1:0"]);

    snapshot = await runWave(harness, snapshot);
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.retryQueueSize).toBe(1);

    snapshot = await runWave(harness, snapshot);
    expect(snapshot.terminalOutput?.status).toBe("complete");
    expect(attempts).toEqual(["item-0:0", "item-1:0", "item-2:0", "item-3:0", "item-0:1"]);
  });

  it("uses rolling health with successes so sparse failures do not trip the breaker", async () => {
    const failing = new Set(["item-0", "item-4", "item-8"]);
    const harness = makeHarness(makeRequests(10), {
      concurrency: 1,
      recoverableRetryBackoffMs: 0,
      searchRequestInTab: async (_tabId, request, attempt) => {
        harness.stats.searches.push(request.requestId);
        if (attempt === 0 && failing.has(request.requestId)) {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NOT_READY" };
        }
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    for (let index = 0; index < 10; index += 1) {
      snapshot = await runWave(harness, snapshot);
      expect(snapshot.status).not.toBe("degraded_pause");
      expect(snapshot.status).not.toBe("cooling_down");
    }
    expect(snapshot.retryQueueSize).toBe(3);
  });

  it("enters timed cooldown on a current burst, then requires manual pause on a second burst", async () => {
    const harness = makeHarness(makeRequests(8), {
      concurrency: 1,
      recoverableRetryBackoffMs: 0,
      degradedCooldownMs: 10,
      slowRecipeSearchDelayMs: 0,
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        return request.requestId.startsWith("item-")
          ? { status: "failed", candidates: [], diagnosticCode: "BATCH_REQUEST_TIMEOUT" }
          : {
              status: "complete",
              candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
              diagnosticCode: null,
            };
      },
    });
    let snapshot = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    snapshot = await runWave(harness, snapshot);
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.status).toBe("cooling_down");
    expect(snapshot.customerPhase).toBe("cooling_down");
    expect(snapshot.cooldownRemainingMs).toBeGreaterThan(0);

    harness.advance(10);
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.status).toBe("running");
    expect(snapshot.searchConcurrency).toBe(1);

    snapshot = await runWave(harness, snapshot);
    snapshot = await runWave(harness, snapshot);
    expect(snapshot.status).toBe("degraded_pause");
    expect(snapshot.customerMessage).not.toMatch(/wave|worker|poisoned|lease|timeout/i);
  });

  it("manual degraded resume resets active health while preserving progress and retry budgets", async () => {
    const harness = makeHarness(makeRequests(3), {
      concurrency: 1,
      searchRequestInTab: async (_tabId, request) => {
        harness.stats.searches.push(request.requestId);
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });
    const started = await startWalmartBatchJob(harness.toolCall, "conversation-a", harness.deps);
    const stored = expectStored(harness.storage.peek());
    harness.storage.replace({
      ...stored,
      status: "degraded_pause",
      pendingRequestIds: ["item-0", "item-1", "item-2"],
      retryRequestIds: ["item-2"],
      pausedReason: "degraded_recovery",
      poisonedWorkerTabIds: [101, 102],
      circuit: {
        circuitEpoch: 3,
        epochStartedAt: stored.startedAt,
        recentAttemptOutcomes: ["recoverable_failure", "recoverable_failure"],
        consecutiveRecoverableFailures: 2,
        consecutiveTimeouts: 2,
        recentPoisonedWorkerCount: 2,
        successfulAttemptsSinceFailure: 0,
        automaticCooldownCount: 1,
        manualResumeCount: 0,
        attemptsSinceEpochStart: 2,
        consecutiveHealthyFirstPassSuccesses: 0,
        recentSuccessfulDurationsMs: [],
        cooldownUntil: null,
        concurrencyPromotions: 0,
        concurrencyDemotions: 0,
      },
    });

    const resumed = expectSnapshot(await resumeWalmartBatchJob(harness.deps, identity(started)));
    expect(resumed.status).toBe("running");
    expect(resumed.circuitEpoch).toBe(4);
    expect(resumed.manualResumeCount).toBe(1);
    expect(resumed.retryQueueSize).toBe(1);
    expect(resumed.poisonedWorkerTabCount).toBe(2);

    const afterSuccess = await runWave(harness, resumed);
    expect(afterSuccess.status).toBe("running");
    expect(afterSuccess.completed).toBe(1);
    expect(afterSuccess.retryQueueSize).toBe(1);
  });

  it("uses session cache across a simulated service-worker restart without searching twice", async () => {
    const persistentCache = makePersistentCache();
    const requests = makeRequests(1);
    const firstHarness = makeHarness(requests, {
      persistentCache,
    });
    let snapshot = await startWalmartBatchJob(firstHarness.toolCall, "conversation-a", firstHarness.deps);
    snapshot = await runWave(firstHarness, snapshot);
    expect(snapshot.terminalOutput?.status).toBe("complete");
    expect(firstHarness.stats.searches).toEqual(["item-0"]);

    resetBatchJobRuntimeStateForTests();
    const secondHarness = makeHarness(requests, {
      persistentCache,
    });
    const cached = await startWalmartBatchJob(secondHarness.toolCall, "conversation-b", secondHarness.deps);
    expect(cached.terminalOutput?.status).toBe("complete");
    expect(cached.cacheHitCount).toBe(1);
    expect(secondHarness.stats.searches).toEqual([]);
  });
});

function identity(snapshot: BatchJobSnapshot | PersistedBatchJob) {
  return {
    jobId: snapshot.jobId,
    batchId: snapshot.batchId,
    expectedGeneration: snapshot.generation,
  };
}

async function runWave(
  harness: ReturnType<typeof makeHarness>,
  snapshot: BatchJobSnapshot,
): Promise<BatchJobSnapshot> {
  harness.advance(1000);
  return expectSnapshot(await runNextWalmartBatchWave(harness.deps, identity(snapshot)));
}

function expectSnapshot(response: BatchJobResponse): BatchJobSnapshot {
  if (response.ok === false) {
    throw new Error(response.code);
  }
  if ("job" in response) {
    throw new Error("Expected a batch job snapshot.");
  }
  return response;
}

function expectError(response: BatchJobResponse | { ok: true }, code: BatchJobErrorCode): void {
  expect(response).toMatchObject({ ok: false, code });
}

function expectStored(job: PersistedBatchJob | null): PersistedBatchJob {
  if (!job) {
    throw new Error("Expected stored batch job.");
  }
  return job;
}

function makeHarness(
  requests: BatchSearchWalmartRequest[],
  options: {
    storage?: ReturnType<typeof makeStorage>;
    buildIdentity?: SmartCartBuildIdentity;
    concurrency?: number;
    requestTimeoutMs?: number;
    waveTimeoutMs?: number;
    recoverableRetryBackoffMs?: number;
    recipeSearchDelayMs?: number;
    healthyRecipeSearchDelayMs?: number;
    slowRecipeSearchDelayMs?: number;
    retryRecipeSearchDelayMs?: number;
    resumeRecipeSearchDelayMs?: number;
    degradedCooldownMs?: number;
    healthyRequestLatencyMs?: number;
    persistentCache?: BatchSearchSessionCache<BatchSearchResult>;
    toolCall?: ToolCall;
    readCurrentContext?: WalmartBatchJobDeps["readCurrentContext"];
    searchRequestInTab?: WalmartBatchJobDeps["searchRequestInTab"];
  } = {},
) {
  const stats = {
    createdTabs: [] as number[],
    closedTabs: [] as number[],
    navigations: [] as Array<{ tabId: number; url: string }>,
    searches: [] as string[],
    activeSearches: 0,
    maxActiveSearches: 0,
    cartReads: 0,
    nextTabId: 100,
  };
  let now = Date.parse("2026-08-01T00:00:00.000Z");
  const storage = options.storage ?? makeStorage();
  const build = options.buildIdentity ?? buildIdentity("builda");
  const toolCall = options.toolCall ?? makeToolCall("weekly", requests);
  const deps: WalmartBatchJobDeps = {
    storage: storage.storage,
    concurrency: options.concurrency ?? 3,
    schemaVersion: `${build.extensionVersion}:${build.commit}`,
    buildIdentity: build,
    now: () => now,
    buildSearchUrl: (query) => `https://www.walmart.com/search?q=${encodeURIComponent(query)}`,
    createSearchTab: async () => {
      const id = stats.nextTabId;
      stats.nextTabId += 1;
      stats.createdTabs.push(id);
      return { id };
    },
    navigateSearchTab: async (tabId, url) => {
      stats.navigations.push({ tabId, url });
    },
    closeTab: async (tabId) => {
      stats.closedTabs.push(tabId);
    },
    readCurrentCart: async () => {
      stats.cartReads += 1;
      return emptyCart();
    },
    readCurrentContext: options.readCurrentContext ?? (async () => storeContext()),
    searchRequestInTab:
      options.searchRequestInTab ??
      (async (_tabId, request) => {
        stats.searches.push(request.requestId);
        stats.activeSearches += 1;
        stats.maxActiveSearches = Math.max(stats.maxActiveSearches, stats.activeSearches);
        stats.activeSearches -= 1;
        return {
          status: "complete",
          candidates: [candidate(`candidate-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        } satisfies BatchSearchTabResult;
      }),
    cache: new BatchSearchCache<BatchSearchResult>(10 * 60 * 1000, () => now),
    requestTimeoutMs: options.requestTimeoutMs ?? 100,
    waveTimeoutMs: options.waveTimeoutMs ?? 200,
    ...(options.recoverableRetryBackoffMs !== undefined
      ? { recoverableRetryBackoffMs: options.recoverableRetryBackoffMs }
      : {}),
    ...(options.recipeSearchDelayMs !== undefined
      ? { recipeSearchDelayMs: options.recipeSearchDelayMs }
      : {}),
    ...(options.healthyRecipeSearchDelayMs !== undefined
      ? { healthyRecipeSearchDelayMs: options.healthyRecipeSearchDelayMs }
      : {}),
    ...(options.slowRecipeSearchDelayMs !== undefined
      ? { slowRecipeSearchDelayMs: options.slowRecipeSearchDelayMs }
      : {}),
    ...(options.retryRecipeSearchDelayMs !== undefined
      ? { retryRecipeSearchDelayMs: options.retryRecipeSearchDelayMs }
      : {}),
    ...(options.resumeRecipeSearchDelayMs !== undefined
      ? { resumeRecipeSearchDelayMs: options.resumeRecipeSearchDelayMs }
      : {}),
    ...(options.degradedCooldownMs !== undefined
      ? { degradedCooldownMs: options.degradedCooldownMs }
      : {}),
    ...(options.healthyRequestLatencyMs !== undefined
      ? { healthyRequestLatencyMs: options.healthyRequestLatencyMs }
      : {}),
    ...(options.persistentCache ? { persistentCache: options.persistentCache } : {}),
  };
  return {
    deps,
    storage,
    stats,
    toolCall,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function makeStorage() {
  let stored: PersistedBatchJob | null = null;
  const storage: BatchJobStorage = {
    get: async () => clone(stored),
    set: async (job) => {
      stored = clone(job);
    },
    clear: async () => {
      stored = null;
    },
  };
  return {
    storage,
    peek: () => clone(stored),
    replace: (job: PersistedBatchJob | null) => {
      stored = clone(job);
    },
  };
}

function makePersistentCache(): BatchSearchSessionCache<BatchSearchResult> {
  const entries = new Map<string, BatchSearchResult>();
  const keyFor = (key: Parameters<BatchSearchSessionCache<BatchSearchResult>["get"]>[0]) =>
    JSON.stringify({
      query: key.query.trim().toLowerCase(),
      store: key.store?.normalizedStoreKey ?? key.store?.visibleStoreId ?? null,
      fulfillmentMode: key.fulfillmentMode,
      preferredPackageText: key.preferredPackageText,
      schemaVersion: key.schemaVersion,
    });
  return {
    get: async (key) => clone(entries.get(keyFor(key)) ?? null),
    set: async (key, value) => {
      entries.set(keyFor(key), clone(value));
    },
    invalidateForStoreChange: async () => undefined,
  };
}

function makeToolCall(jobId: string, requests: BatchSearchWalmartRequest[]): ToolCall {
  return {
    callId: `call-${jobId}`,
    toolName: "batch_search_walmart_products",
    arguments: { jobId, requests, refresh: false },
    turnId: "00000000-0000-4000-8000-000000000099",
    openAIResponseId: `response-${jobId}`,
  };
}

function makeRecipeToolCall(jobId: string, requests: BatchSearchWalmartRequest[]): ToolCall {
  return {
    callId: `call-${jobId}`,
    toolName: "batch_search_walmart_products",
    arguments: {
      mode: "recipe_manifest",
      jobId,
      manifestId: "manifest-wedding",
      requirementIds: requests.map((request) => request.requestId),
      requests: requests.map((request) => ({
        ...request,
        manifestId: "manifest-wedding",
        requirementId: request.requestId,
      })),
      refresh: false,
      internalProgress: {
        overallTotalRequirements: 63,
        overallCompletedRequirements: 5,
        totalBatchCount: 3,
        currentBatchIndex: 1,
        currentBatchSize: requests.length,
        currentBatchCompleted: 0,
      },
    },
    turnId: "00000000-0000-4000-8000-000000000099",
    openAIResponseId: `response-${jobId}`,
  };
}

function makeRequests(count: number): BatchSearchWalmartRequest[] {
  return Array.from({ length: count }, (_entry, index) => ({
    requestId: `item-${index}`,
    query: `item ${index}`,
    ingredient: `item ${index}`,
    quantityNeededText: "1 package",
    preferredPackageText: "standard package",
    maximumCandidates: 3,
    required: true,
    mealUses: ["weekly plan"],
  }));
}

function candidate(candidateId: string, title: string): ProductCandidate {
  return {
    candidateId,
    itemId: candidateId.replace(/[^0-9]/g, "") || "1000",
    title,
    brand: "Great Value",
    sizeText: "12 oz",
    currentPrice: 2.5,
    unitPriceText: "$0.20/oz",
    rating: 4.5,
    reviewCount: 100,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup",
    productUrl: "https://www.walmart.com/ip/test-product/1000",
    addButtonVisible: true,
  };
}

function emptyCart(): CartSnapshot {
  return {
    items: [],
    subtotal: 0,
    itemCount: 0,
    challengeDetected: false,
  };
}

function storeContext(): RetailerContext {
  return {
    isWalmart: true,
    pageType: "search",
    fulfillmentMode: "pickup",
    selectedStoreText: "Mesa Supercenter",
    selectedStoreConfirmed: true,
    storeDetectionSource: "header",
    normalizedStoreKey: "mesa",
    visibleStoreId: "1234",
    storeContext: {
      fulfillmentMode: "pickup",
      selectedStoreText: "Mesa Supercenter",
      normalizedStoreKey: "mesa",
      visibleStoreId: "1234",
      selectedStoreConfirmed: true,
      detectionSource: "header",
      tabId: null,
      documentNonce: "doc-a",
      observedAt: "2026-08-01T00:00:00.000Z",
    },
    documentNonce: "doc-a",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/search?q=item",
  };
}

function buildIdentity(commit: string): SmartCartBuildIdentity {
  return {
    commit,
    buildTime: "2026-08-01T00:00:00.000Z",
    extensionVersion: "0.1.1",
    buildMode: "production",
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }
    await delay(1);
  }
}

function clone<T>(value: T): T {
  return value === null ? value : JSON.parse(JSON.stringify(value));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
