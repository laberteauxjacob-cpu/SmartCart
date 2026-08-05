import type { BatchSearchWalmartProductsOutput, ChatResponse, ToolCall, ToolOutput } from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import type { BatchJobSnapshot } from "../apps/extension/src/background/walmartBatchJob.js";
import {
  acknowledgeBatchDelivery,
  batchDeliveryFromSnapshot,
  clearDeliveredBatchJob,
  type BatchDeliveryContext,
  type BatchDeliveryMessageSender,
} from "../apps/extension/src/sidepanel/batchDelivery.js";
import {
  makeToolOutput,
  runSmartCartConversationLoop,
  type ChatStepRequest,
} from "../apps/extension/src/sidepanel/conversationLoop.js";

describe("side-panel batch delivery lifecycle", () => {
  it("submits one normal terminal batch output, then marks and clears the exact job", async () => {
    const toolCall = makeBatchToolCall("call-batch-normal");
    const output = makeBatchOutput("complete");
    const delivery = { jobId: "job-normal", batchId: "batch-normal" };
    const harness = makeDeliveryHarness(delivery);

    await runBatchDeliveryConversation({
      message: "Plan a weekly cart.",
      postChat: makeBatchToolPostChat(toolCall, output, harness.chatRequests),
      executeBatchTool: async () => ({ output, delivery }),
      sendDeliveryMessage: harness.sendMessage,
    });

    expect(harness.chatRequests).toHaveLength(2);
    expect(harness.chatRequests[1]?.toolOutputs).toEqual([makeToolOutput(toolCall, output)]);
    expect(harness.deliveryMessages).toEqual([
      {
        type: "SMARTCART_BATCH_JOB_MARK_DELIVERED",
        jobId: "job-normal",
        batchId: "batch-normal",
      },
      { type: "SMARTCART_BATCH_JOB_CLEAR", jobId: "job-normal", batchId: "batch-normal" },
    ]);
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
  });

  it("submits a resumed undelivered terminal output once, then marks and clears it", async () => {
    const toolCall = makeBatchToolCall("call-batch-resumed");
    const output = makeBatchOutput("complete");
    const delivery = { jobId: "job-resumed", batchId: "batch-resumed" };
    const harness = makeDeliveryHarness(delivery);

    await runBatchDeliveryConversation({
      toolOutputs: [makeToolOutput(toolCall, output)],
      batchDelivery: delivery,
      postChat: async (request) => {
        harness.chatRequests.push(request);
        return completedChatResponse(toolCall, "Accepted resumed output.");
      },
      sendDeliveryMessage: harness.sendMessage,
    });

    expect(harness.chatRequests).toHaveLength(1);
    expect(harness.chatRequests[0]?.toolOutputs).toEqual([makeToolOutput(toolCall, output)]);
    expect(harness.deliveryMessages.map((message) => message.type)).toEqual([
      "SMARTCART_BATCH_JOB_MARK_DELIVERED",
      "SMARTCART_BATCH_JOB_CLEAR",
    ]);
  });

  it("keeps explicit delivery identity even when old ref-style state is reset", async () => {
    const toolCall = makeBatchToolCall("call-batch-explicit");
    const output = makeBatchOutput("complete");
    const delivery = { jobId: "job-explicit", batchId: "batch-explicit" };
    const harness = makeDeliveryHarness(delivery);
    let fragileRef: BatchDeliveryContext | null = delivery;

    fragileRef = null;
    await runBatchDeliveryConversation({
      toolOutputs: [makeToolOutput(toolCall, output)],
      batchDelivery: delivery,
      postChat: async (request) => {
        harness.chatRequests.push(request);
        return completedChatResponse(toolCall, "Accepted explicit delivery.");
      },
      sendDeliveryMessage: harness.sendMessage,
    });

    expect(fragileRef).toBeNull();
    expect(harness.deliveryMessages).toHaveLength(2);
    expect(harness.deliveryMessages[0]).toMatchObject(delivery);
  });

  it("clears an already delivered terminal job on reopen without resubmitting output", async () => {
    const delivery = { jobId: "job-delivered", batchId: "batch-delivered" };
    const harness = makeDeliveryHarness(delivery);
    const snapshot = makeSnapshot(delivery, makeBatchOutput("complete"), true);

    await clearDeliveredBatchJob(harness.sendMessage, batchDeliveryFromSnapshot(snapshot));

    expect(harness.chatRequests).toEqual([]);
    expect(harness.deliveryMessages).toEqual([
      {
        type: "SMARTCART_BATCH_JOB_CLEAR",
        jobId: "job-delivered",
        batchId: "batch-delivered",
      },
    ]);
  });

  it("does not mark or clear when /api/chat rejects the terminal output", async () => {
    const toolCall = makeBatchToolCall("call-batch-fail-chat");
    const output = makeBatchOutput("complete");
    const delivery = { jobId: "job-chat-fails", batchId: "batch-chat-fails" };
    const harness = makeDeliveryHarness(delivery);

    await expect(
      runBatchDeliveryConversation({
        toolOutputs: [makeToolOutput(toolCall, output)],
        batchDelivery: delivery,
        postChat: async (request) => {
          harness.chatRequests.push(request);
          throw new Error("chat rejected");
        },
        sendDeliveryMessage: harness.sendMessage,
      }),
    ).rejects.toThrow("chat rejected");

    expect(harness.chatRequests).toHaveLength(1);
    expect(harness.deliveryMessages).toEqual([]);
  });

  it("keeps a job marked delivered when clear fails, then clears on reopen without resubmission", async () => {
    const toolCall = makeBatchToolCall("call-batch-clear-fails");
    const output = makeBatchOutput("complete");
    const delivery = { jobId: "job-clear-fails", batchId: "batch-clear-fails" };
    const harness = makeDeliveryHarness(delivery, { failFirstClear: true });

    await expect(
      runBatchDeliveryConversation({
        toolOutputs: [makeToolOutput(toolCall, output)],
        batchDelivery: delivery,
        postChat: async (request) => {
          harness.chatRequests.push(request);
          return completedChatResponse(toolCall, "Accepted before clear failed.");
        },
        sendDeliveryMessage: harness.sendMessage,
      }),
    ).rejects.toThrow("BATCH_JOB_TERMINAL");

    expect(harness.deliveryMessages.map((message) => message.type)).toEqual([
      "SMARTCART_BATCH_JOB_MARK_DELIVERED",
      "SMARTCART_BATCH_JOB_CLEAR",
    ]);

    await clearDeliveredBatchJob(harness.sendMessage, delivery);

    expect(harness.chatRequests).toHaveLength(1);
    expect(harness.deliveryMessages.map((message) => message.type)).toEqual([
      "SMARTCART_BATCH_JOB_MARK_DELIVERED",
      "SMARTCART_BATCH_JOB_CLEAR",
      "SMARTCART_BATCH_JOB_CLEAR",
    ]);
  });

  it("does not clear when marking a stale job identity fails", async () => {
    const staleDelivery = { jobId: "old-job", batchId: "old-batch" };
    const deliveryMessages: unknown[] = [];

    await expect(
      acknowledgeBatchDelivery(async (message) => {
        deliveryMessages.push(message);
        return {
          ok: false,
          code: "BATCH_JOB_ID_MISMATCH",
          message: "Wrong job.",
          job: makeSnapshot(
            { jobId: "new-job", batchId: "new-batch" },
            makeBatchOutput("complete"),
            false,
          ),
        };
      }, staleDelivery),
    ).rejects.toThrow("BATCH_JOB_ID_MISMATCH");

    expect(deliveryMessages).toEqual([
      { type: "SMARTCART_BATCH_JOB_MARK_DELIVERED", jobId: "old-job", batchId: "old-batch" },
    ]);
  });

  it("surfaces stale clear rejection for an already delivered old job", async () => {
    const staleDelivery = { jobId: "old-job", batchId: "old-batch" };

    await expect(
      clearDeliveredBatchJob(async () => ({
        ok: false,
        code: "BATCH_JOB_ID_MISMATCH",
        message: "Wrong job.",
        job: makeSnapshot(
          { jobId: "new-job", batchId: "new-batch" },
          makeBatchOutput("complete"),
          true,
        ),
      }), staleDelivery),
    ).rejects.toThrow("BATCH_JOB_ID_MISMATCH");
  });

  it.each(["canceled", "partial", "failed"] as const)(
    "acknowledges %s terminal output without changing read-only safety fields",
    async (status) => {
      const toolCall = makeBatchToolCall(`call-batch-${status}`);
      const output = makeBatchOutput(status);
      const delivery = { jobId: `job-${status}`, batchId: `batch-${status}` };
      const harness = makeDeliveryHarness(delivery);

      await runBatchDeliveryConversation({
        toolOutputs: [makeToolOutput(toolCall, output)],
        batchDelivery: delivery,
        postChat: async (request) => {
          harness.chatRequests.push(request);
          return completedChatResponse(toolCall, `Accepted ${status}.`);
        },
        sendDeliveryMessage: harness.sendMessage,
      });

      expect(harness.chatRequests[0]?.toolOutputs[0]?.output).toMatchObject({
        status,
        zeroWriteActions: true,
        checkoutInvoked: false,
      });
      expect(harness.deliveryMessages.map((message) => message.type)).toEqual([
        "SMARTCART_BATCH_JOB_MARK_DELIVERED",
        "SMARTCART_BATCH_JOB_CLEAR",
      ]);
    },
  );
});

async function runBatchDeliveryConversation(options: {
  message?: string;
  toolOutputs?: ToolOutput[];
  batchDelivery?: BatchDeliveryContext;
  postChat: (request: ChatStepRequest) => Promise<ChatResponse>;
  executeBatchTool?: () => Promise<{
    output: BatchSearchWalmartProductsOutput;
    delivery: BatchDeliveryContext;
  }>;
  sendDeliveryMessage: BatchDeliveryMessageSender;
}): Promise<void> {
  let delivery = options.batchDelivery ?? null;
  let loopError = false;

  await runSmartCartConversationLoop({
    initialConversationId: null,
    payload: {
      ...(options.message ? { message: options.message } : {}),
      ...(options.toolOutputs ? { toolOutputs: options.toolOutputs } : {}),
    },
    postChat: options.postChat,
    executeTool: async () => {
      throw new Error("Unexpected non-batch tool call.");
    },
    executeBatchTool: async () => {
      if (!options.executeBatchTool) {
        throw new Error("Unexpected batch tool call.");
      }
      const result = await options.executeBatchTool();
      delivery = result.delivery;
      return result.output;
    },
    onResponse: () => undefined,
    onAssistantText: () => undefined,
    onStatus: () => undefined,
    onProposalReady: () => undefined,
    onError: () => {
      loopError = true;
    },
  });

  if (!loopError && delivery) {
    await acknowledgeBatchDelivery(options.sendDeliveryMessage, delivery);
  }
}

function makeDeliveryHarness(
  delivery: BatchDeliveryContext,
  options: { failFirstClear?: boolean } = {},
) {
  const chatRequests: ChatStepRequest[] = [];
  const deliveryMessages: Array<{ type: string; jobId: string; batchId: string }> = [];
  let clearAttempts = 0;

  return {
    chatRequests,
    deliveryMessages,
    sendMessage: async (message: { type: string; jobId: string; batchId: string }) => {
      deliveryMessages.push(message);
      expect(message.jobId).toBe(delivery.jobId);
      expect(message.batchId).toBe(delivery.batchId);
      if (message.type === "SMARTCART_BATCH_JOB_MARK_DELIVERED") {
        return makeSnapshot(delivery, makeBatchOutput("complete"), true);
      }
      if (message.type === "SMARTCART_BATCH_JOB_CLEAR") {
        clearAttempts += 1;
        if (options.failFirstClear && clearAttempts === 1) {
          return {
            ok: false,
            code: "BATCH_JOB_TERMINAL",
            message: "Clear failed.",
            job: makeSnapshot(delivery, makeBatchOutput("complete"), true),
          };
        }
        return { ok: true };
      }
      throw new Error(`Unexpected delivery message ${message.type}`);
    },
  };
}

function makeBatchToolPostChat(
  toolCall: ToolCall,
  expectedOutput: BatchSearchWalmartProductsOutput,
  chatRequests: ChatStepRequest[],
): (request: ChatStepRequest) => Promise<ChatResponse> {
  return async (request) => {
    chatRequests.push(request);
    if (chatRequests.length === 1) {
      return {
        conversationId: "conversation-batch",
        turnId: toolCall.turnId,
        assistantText: null,
        toolCalls: [toolCall],
        cartProposal: null,
        approvedPlan: null,
        status: "requires_tools",
      };
    }
    expect(request.toolOutputs).toEqual([makeToolOutput(toolCall, expectedOutput)]);
    return completedChatResponse(toolCall, "Accepted normal output.");
  };
}

function completedChatResponse(toolCall: ToolCall, assistantText: string): ChatResponse {
  return {
    conversationId: "conversation-batch",
    turnId: toolCall.turnId,
    assistantText,
    toolCalls: [],
    cartProposal: null,
    approvedPlan: null,
    status: "completed",
  };
}

function makeBatchToolCall(callId: string): ToolCall {
  return {
    callId,
    toolName: "batch_search_walmart_products",
    turnId: "00000000-0000-4000-8000-000000000101",
    openAIResponseId: "resp-batch",
    arguments: {
      jobId: "weekly",
      requests: [
        {
          requestId: "bread",
          query: "white bread",
          ingredient: "white bread",
          quantityNeededText: "1 loaf",
          preferredPackageText: "20 oz",
          maximumCandidates: 3,
          required: true,
          mealUses: ["test"],
        },
      ],
      refresh: false,
    },
  };
}

function makeBatchOutput(
  status: "complete" | "canceled" | "partial" | "failed",
): BatchSearchWalmartProductsOutput {
  return {
    jobId: `output-${status}`,
    batchId: `batch-${status}`,
    status,
    results: [
      {
        requestId: "bread",
        query: "white bread",
        status: status === "complete" ? "complete" : "failed",
        candidates: [],
        diagnosticCode: status === "complete" ? null : "TEST_TERMINAL",
        cacheHit: false,
        retryCount: 0,
      },
    ],
    completedCount: status === "complete" ? 1 : 0,
    failedCount: status === "complete" ? 0 : 1,
    elapsedMs: 25,
    internalSearchCount: 1,
    searchConcurrency: 3,
    candidateCount: 0,
    cacheHitCount: 0,
    retryCount: 0,
    existingCartItems: [],
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function makeSnapshot(
  delivery: BatchDeliveryContext,
  terminalOutput: BatchSearchWalmartProductsOutput,
  outputDelivered: boolean,
): BatchJobSnapshot {
  return {
    ok: true,
    jobId: delivery.jobId,
    batchId: delivery.batchId,
    status: terminalOutput.status,
    generation: outputDelivered ? 2 : 1,
    activeWaveLeaseId: null,
    activeWaveGeneration: null,
    phase:
      terminalOutput.status === "complete"
        ? "OPTIMIZING_CART"
        : terminalOutput.status === "canceled"
          ? "CANCELED"
          : terminalOutput.status === "partial"
            ? "PARTIAL"
            : "FAILED",
    completed: terminalOutput.completedCount,
    total: terminalOutput.results.length,
    failed: terminalOutput.failedCount,
    currentWave: null,
    elapsedMs: terminalOutput.elapsedMs,
    startedAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    lastProgressAt: "2026-08-01T00:00:00.000Z",
    searchConcurrency: terminalOutput.searchConcurrency,
    internalSearchCount: terminalOutput.internalSearchCount,
    cacheHitCount: terminalOutput.cacheHitCount,
    retryCount: terminalOutput.retryCount,
    candidateCount: terminalOutput.candidateCount,
    activeRequestIds: [],
    pendingCount: 0,
    workerTabCount: 0,
    poisonedWorkerTabCount: 0,
    recoverableFailedCount: 0,
    terminalFailedCount: 0,
    challengedRequestCount: 0,
    retryingCount: 0,
    resumeCount: 0,
    pausedReason: null,
    nextActionDelayMs: 0,
    concurrencyMode: "direct",
    overallTotalRequirements: null,
    overallCompletedRequirements: null,
    totalBatchCount: null,
    currentBatchIndex: null,
    currentBatchSize: null,
    currentBatchCompleted: terminalOutput.completedCount,
    customerMessage: null,
    humanVerification: null,
    cancellationRequested: terminalOutput.status === "canceled",
    outputDelivered,
    diagnosticCode: null,
    buildIdentity: {
      commit: "test",
      buildTime: "2026-08-01T00:00:00.000Z",
      extensionVersion: "0.1.1",
      buildMode: "test",
    },
    toolCall: makeBatchToolCall("call-snapshot"),
    conversationId: "conversation-batch",
    terminalOutput,
  };
}
