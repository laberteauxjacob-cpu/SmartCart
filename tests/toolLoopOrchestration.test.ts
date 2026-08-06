import { randomUUID } from "node:crypto";
import type {
  ChatRequest,
  ChatResponse,
  ModelCartProposal,
  SmartCartToolName,
  ToolCall,
  ToolOutput,
} from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import type { SmartCartResponsesClient } from "../apps/server/src/agent/smartCartAgent.js";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import {
  OpenAiResponsesClient,
  type ResponsesStepResult,
} from "../apps/server/src/openai/openaiResponsesClient.js";
import { ConversationStore } from "../apps/server/src/sessions/conversationStore.js";
import {
  makeToolOutput,
  runSmartCartConversationLoop,
} from "../apps/extension/src/sidepanel/conversationLoop.js";
import { MockWalmartConnector, mockCandidates } from "../packages/test-fixtures/src/index.js";

const approvalSecret = "tool-loop-test-secret-with-more-than-thirty-two-characters";

const testConfig: SmartCartConfig = {
  openAiApiKey: "test-openai-key",
  openAiModel: "test-model",
  port: 4317,
  allowedOrigin: null,
  approvalSecret,
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: true,
};

interface FakeClientCall {
  kind: "user" | "tools";
  turnId: string;
  previousResponseId: string | null;
  message?: string;
  outputs?: Array<{ callId: string; output: unknown }>;
}

class FakeResponsesClient implements SmartCartResponsesClient {
  public readonly calls: FakeClientCall[] = [];

  public constructor(
    private readonly steps: Array<(call: FakeClientCall) => ResponsesStepResult>,
  ) {}

  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    return this.next({ kind: "user", turnId, previousResponseId, message });
  }

  public async runToolOutputs(
    turnId: string,
    previousResponseId: string,
    outputs: Array<{ callId: string; output: unknown }>,
  ): Promise<ResponsesStepResult> {
    return this.next({ kind: "tools", turnId, previousResponseId, outputs });
  }

  private next(call: FakeClientCall): ResponsesStepResult {
    this.calls.push(call);
    const step = this.steps.shift();
    if (!step) {
      throw new Error(`Unexpected fake OpenAI call ${call.kind}`);
    }
    return step(call);
  }
}

function makeAgent(
  fakeClient: FakeResponsesClient,
  store = new ConversationStore(),
): SmartCartAgent {
  return new SmartCartAgent(testConfig, {
    conversationStore: store,
    responsesClientFactory: () => fakeClient,
  });
}

function makeResult(
  turnId: string,
  responseId: string,
  toolCalls: Array<{
    callId: string;
    toolName: SmartCartToolName;
    arguments: Record<string, unknown>;
  }> = [],
  assistantText: string | null = null,
  cartProposal: ModelCartProposal | null = null,
  extraOutputItems: unknown[] = [],
): ResponsesStepResult {
  const functionItems = toolCalls.map((toolCall) => ({
    id: `fc_${toolCall.callId}`,
    type: "function_call",
    call_id: toolCall.callId,
    name: toolCall.toolName,
    arguments: JSON.stringify(toolCall.arguments),
    status: "completed",
  }));
  return {
    responseId,
    outputItems: [...extraOutputItems, ...functionItems],
    assistantText,
    cartProposal,
    toolCalls: toolCalls.map((toolCall) => ({
      ...toolCall,
      turnId,
      openAIResponseId: responseId,
    })),
  };
}

function validContextOutput(pageType: "home" | "search" = "home") {
  return {
    isWalmart: true,
    pageType,
    selectedStoreText: "Mesa Supercenter",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/",
  };
}

function outputFor(toolCall: ToolCall, output: unknown): ToolOutput {
  return makeToolOutput(toolCall, output);
}

async function startSingleToolTurn(callId = "call_context"): Promise<{
  agent: SmartCartAgent;
  fakeClient: FakeResponsesClient;
  store: ConversationStore;
  response: ChatResponse;
  toolCall: ToolCall;
}> {
  const store = new ConversationStore();
  const fakeClient = new FakeResponsesClient([
    (call) =>
      makeResult(
        call.turnId,
        "resp_tool_context",
        [{ callId, toolName: "get_walmart_context", arguments: {} }],
        null,
        null,
        [{ id: "rs_context", type: "reasoning", summary: [] }],
      ),
    (call) => makeResult(call.turnId, "resp_final_context", [], "Context received."),
  ]);
  const agent = makeAgent(fakeClient, store);
  const response = await agent.chat({ message: "check context", toolOutputs: [] });
  return { agent, fakeClient, store, response, toolCall: response.toolCalls[0]! };
}

describe("Responses API tool-loop orchestration", () => {
  it("runs a normal single tool-call round trip with the exact call_id and previous_response_id", async () => {
    const { agent, fakeClient, store, response, toolCall } = await startSingleToolTurn();

    expect(response.status).toBe("requires_tools");
    expect(toolCall.callId).toBe("call_context");
    expect(toolCall.openAIResponseId).toBe("resp_tool_context");

    const final = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [outputFor(toolCall, validContextOutput())],
    });

    expect(final.status).toBe("completed");
    expect(final.assistantText).toBe("Context received.");
    expect(fakeClient.calls[1]).toMatchObject({
      kind: "tools",
      previousResponseId: "resp_tool_context",
      outputs: [{ callId: "call_context" }],
    });

    const session = store.get(response.conversationId);
    expect(session?.responseHistory[0]?.output).toEqual([
      { id: "rs_context", type: "reasoning", summary: [] },
      {
        id: "fc_call_context",
        type: "function_call",
        call_id: "call_context",
        name: "get_walmart_context",
        arguments: "{}",
        status: "completed",
      },
    ]);
  });

  it("parses OpenAI function_call.call_id instead of the function-call item id and records complete output", async () => {
    const createRequests: Record<string, unknown>[] = [];
    const outputItems = [
      { id: "rs_1", type: "reasoning", summary: [] },
      {
        id: "fc_wrong_id",
        type: "function_call",
        call_id: "call_exact_id",
        name: "get_walmart_context",
        arguments: "{}",
        status: "completed",
      },
    ];
    const rawResponses = [
      { id: "resp_with_tool", output: outputItems, output_text: "" },
      {
        id: "resp_after_tool",
        output: [
          {
            id: "msg_done",
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "done" }],
          },
        ],
        output_text: "done",
      },
    ];
    const client = new OpenAiResponsesClient(
      { apiKey: "test", model: "test-model" },
      {
        async create(request) {
          createRequests.push(request);
          return rawResponses.shift();
        },
      },
    );

    const first = await client.runUserMessage(randomUUID(), "call the tool", null);
    expect(first.toolCalls[0]?.callId).toBe("call_exact_id");
    expect(first.outputItems).toEqual(outputItems);

    await client.runToolOutputs(randomUUID(), "resp_with_tool", [
      { callId: first.toolCalls[0]!.callId, output: validContextOutput() },
    ]);

    expect(createRequests[1]).toMatchObject({
      previous_response_id: "resp_with_tool",
      input: [
        {
          type: "function_call_output",
          call_id: "call_exact_id",
        },
      ],
    });
  });

  it("parses present_cart_proposal as a terminal proposal with unanswered lineage metadata", async () => {
    const proposal: ModelCartProposal = {
      summary: "One broccoli item for review.",
      budget: null,
      items: [
        {
          requestId: "broccoli",
          requestedItem: "frozen broccoli",
          candidateId: "cand-broccoli",
          quantity: 1,
          reason: "Selected from visible candidates.",
          confidence: "high",
          alternativeCandidateIds: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    };
    const client = new OpenAiResponsesClient(
      { apiKey: "test", model: "test-model" },
      {
        async create() {
          return {
            id: "resp_terminal_proposal",
            output: [
              {
                id: "fc_internal_item_id",
                type: "function_call",
                call_id: "call_present_cart_proposal",
                name: "present_cart_proposal",
                arguments: JSON.stringify(proposal),
                status: "completed",
              },
            ],
            output_text: "",
          };
        },
      },
    );

    const result = await client.runUserMessage(randomUUID(), "present the proposal", null);

    expect(result.toolCalls).toEqual([]);
    expect(result.cartProposal).toMatchObject({
      summary: "One broccoli item for review.",
      items: [expect.objectContaining({ candidateId: "cand-broccoli" })],
    });
    expect(result.terminalProposalCallId).toBe("call_present_cart_proposal");
    expect(result.terminalProposalResponseId).toBe("resp_terminal_proposal");
    expect(result.terminalProposalHasUnansweredFunctionCall).toBe(true);
  });

  it("detaches terminal proposal lineage before a follow-up edit", async () => {
    const store = new ConversationStore();
    const broccoliCandidate = mockCandidates.find((candidate) => candidate.candidateId === "cand-broccoli")!;
    const terminalProposal: ModelCartProposal = {
      summary: "One broccoli item for review.",
      budget: null,
      items: [
        {
          requestId: "broccoli",
          requestedItem: "frozen broccoli",
          candidateId: broccoliCandidate.candidateId,
          quantity: 1,
          reason: "Selected from visible candidates.",
          confidence: "high",
          alternativeCandidateIds: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    };
    const fakeClient = new FakeResponsesClient([
      (call) =>
        makeResult(call.turnId, "resp_candidates", [
          {
            callId: "call_candidates",
            toolName: "get_visible_product_candidates",
            arguments: { requestedItem: "frozen broccoli", maximumResults: 3 },
          },
        ]),
      () => ({
        responseId: "resp_terminal_proposal",
        outputItems: [
          {
            id: "fc_present_item",
            type: "function_call",
            call_id: "call_present_cart_proposal",
            name: "present_cart_proposal",
            arguments: JSON.stringify(terminalProposal),
            status: "completed",
          },
        ],
        assistantText: "Review the broccoli proposal.",
        toolCalls: [],
        cartProposal: terminalProposal,
        terminalProposalCallId: "call_present_cart_proposal",
        terminalProposalResponseId: "resp_terminal_proposal",
        terminalProposalHasUnansweredFunctionCall: true,
      }),
      (call) => makeResult(call.turnId, "resp_follow_up", [], "I could not safely replace it yet."),
    ]);
    const agent = makeAgent(fakeClient, store);

    const first = await agent.chat({ message: "Find one frozen broccoli item.", toolOutputs: [] });
    const proposalResponse = await agent.chat({
      conversationId: first.conversationId,
      toolOutputs: [
        outputFor(first.toolCalls[0]!, {
          requestedItem: "frozen broccoli",
          candidates: [broccoliCandidate],
          challengeDetected: false,
        }),
      ],
    });
    const proposalHash = String(proposalResponse.diagnostics?.proposalHash);
    const sessionAfterProposal = store.get(proposalResponse.conversationId)!;

    expect(proposalResponse.status).toBe("proposal_ready");
    expect(proposalResponse.toolCalls).toEqual([]);
    expect(proposalResponse.diagnostics).toMatchObject({
      activeProposalOrigin: "model_present_cart_proposal",
      terminalProposalLineageDetached: true,
    });
    expect(sessionAfterProposal.lastOpenAIResponseId).toBeNull();
    expect(sessionAfterProposal.modelLineageStatus).toBe("detached_after_terminal_proposal");
    expect(sessionAfterProposal.detachedResponseIdSuffix).toBe("proposal");
    expect(sessionAfterProposal.activeProposalHash).toBe(proposalHash);
    expect(sessionAfterProposal.activeProposalLifecycle).toBe("proposal_response_returned");

    const followUp = await agent.chat({
      conversationId: proposalResponse.conversationId,
      message: "Replace it with a smaller bag.",
      toolOutputs: [],
    });
    const followUpCall = fakeClient.calls.at(-1)!;
    const sessionAfterFollowUp = store.get(proposalResponse.conversationId)!;

    expect(followUp.status).toBe("completed");
    expect(followUpCall.kind).toBe("user");
    expect(followUpCall.previousResponseId).toBeNull();
    expect(followUpCall.message).toContain("SmartCart server-authoritative continuation context");
    expect(followUpCall.message).toContain("Replace it with a smaller bag.");
    expect(sessionAfterFollowUp.activeProposalHash).toBe(proposalHash);
    expect(sessionAfterFollowUp.activeProposalLifecycle).toBe("proposal_update_failed");
  });

  it("uses the replacement conversation ID returned by the server before submitting tool outputs", async () => {
    const staleConversationId = randomUUID();
    const replacementConversationId = randomUUID();
    const turnId = randomUUID();
    const requests: Array<{ conversationId?: string; toolOutputs: ToolOutput[] }> = [];
    const toolCall: ToolCall = {
      callId: "call_context",
      toolName: "get_walmart_context",
      arguments: {},
      turnId,
      openAIResponseId: "resp_tool",
    };

    await runSmartCartConversationLoop({
      initialConversationId: staleConversationId,
      payload: { message: "one loaf of bread" },
      postChat: async (request) => {
        requests.push(request);
        if (requests.length === 1) {
          return {
            conversationId: replacementConversationId,
            turnId,
            assistantText: null,
            toolCalls: [toolCall],
            cartProposal: null,
            approvedPlan: null,
            status: "requires_tools",
          };
        }
        return {
          conversationId: replacementConversationId,
          turnId,
          assistantText: "done",
          toolCalls: [],
          cartProposal: null,
          approvedPlan: null,
          status: "completed",
        };
      },
      executeTool: async () => validContextOutput(),
      onResponse: () => undefined,
      onAssistantText: () => undefined,
      onStatus: () => undefined,
      onProposalReady: () => undefined,
      onError: (message) => {
        throw new Error(message);
      },
    });

    expect(requests[0]?.conversationId).toBe(staleConversationId);
    expect(requests[1]?.conversationId).toBe(replacementConversationId);
    expect(requests[1]?.toolOutputs[0]).toMatchObject({
      callId: "call_context",
      toolName: "get_walmart_context",
      turnId,
      openAIResponseId: "resp_tool",
    });
  });

  it("replaces a stale stored conversation ID on the next user message after backend restart", async () => {
    const staleConversationId = randomUUID();
    const fakeClient = new FakeResponsesClient([
      (call) => makeResult(call.turnId, "resp_done", [], "New conversation started."),
    ]);
    const agent = makeAgent(fakeClient);

    const response = await agent.chat({
      conversationId: staleConversationId,
      message: "start over",
      toolOutputs: [],
    });

    expect(response.status).toBe("completed");
    expect(response.conversationId).not.toBe(staleConversationId);
    expect(fakeClient.calls).toHaveLength(1);
  });

  it("returns CONVERSATION_EXPIRED for stale tool outputs after backend restart without calling OpenAI", async () => {
    const fakeClient = new FakeResponsesClient([]);
    const agent = makeAgent(fakeClient);

    const response = await agent.chat({
      conversationId: randomUUID(),
      toolOutputs: [
        {
          callId: "call_old",
          toolName: "get_walmart_context",
          turnId: randomUUID(),
          openAIResponseId: "resp_old",
          output: validContextOutput(),
        },
      ],
    });

    expect(response.status).toBe("error");
    expect(response.errorCode).toBe("CONVERSATION_EXPIRED");
    expect(response.error).not.toContain("call_old");
    expect(fakeClient.calls).toHaveLength(0);
  });

  it("rejects an unknown call ID without contacting OpenAI and keeps pending calls intact", async () => {
    const { agent, fakeClient, store, response, toolCall } = await startSingleToolTurn();
    const invalidOutput = {
      ...outputFor(toolCall, validContextOutput()),
      callId: "call_unknown",
    };

    const rejected = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [invalidOutput],
    });

    expect(rejected.status).toBe("error");
    expect(rejected.errorCode).toBe("UNEXPECTED_TOOL_OUTPUT");
    expect(fakeClient.calls).toHaveLength(1);
    const session = store.get(response.conversationId);
    expect(session?.pendingToolCalls).toHaveLength(1);
    expect(session?.pendingToolCalls[0]?.status).toBe("pending");
  });

  it("rejects incomplete out-of-order output batches before contacting OpenAI", async () => {
    const fakeClient = new FakeResponsesClient([
      (call) =>
        makeResult(call.turnId, "resp_two_tools", [
          { callId: "call_context", toolName: "get_walmart_context", arguments: {} },
          { callId: "call_cart", toolName: "get_current_cart_snapshot", arguments: {} },
        ]),
      (call) => makeResult(call.turnId, "resp_never", [], "should not run"),
    ]);
    const agent = makeAgent(fakeClient);
    const response = await agent.chat({ message: "check two things", toolOutputs: [] });

    const rejected = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [
        outputFor(response.toolCalls[1]!, {
          items: [],
          subtotal: 0,
          itemCount: 0,
          challengeDetected: false,
        }),
      ],
    });

    expect(rejected.status).toBe("error");
    expect(rejected.errorCode).toBe("UNEXPECTED_TOOL_OUTPUT");
    expect(fakeClient.calls).toHaveLength(1);
  });

  it("returns the cached response for duplicate identical tool outputs", async () => {
    const { agent, fakeClient, response, toolCall } = await startSingleToolTurn();
    const output = outputFor(toolCall, validContextOutput());

    const first = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [output],
    });
    const duplicate = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [output],
    });

    expect(first.status).toBe("completed");
    expect(duplicate).toEqual(first);
    expect(fakeClient.calls).toHaveLength(2);
  });

  it("rejects duplicate conflicting tool outputs without a second OpenAI call", async () => {
    const { agent, fakeClient, response, toolCall } = await startSingleToolTurn();
    await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [outputFor(toolCall, validContextOutput("home"))],
    });

    const conflict = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [outputFor(toolCall, validContextOutput("search"))],
    });

    expect(conflict.status).toBe("error");
    expect(conflict.errorCode).toBe("TOOL_OUTPUT_CONFLICT");
    expect(fakeClient.calls).toHaveLength(2);
  });

  it("correlates multiple function calls from one response and forwards outputs in model order", async () => {
    const fakeClient = new FakeResponsesClient([
      (call) =>
        makeResult(call.turnId, "resp_two_tools", [
          { callId: "call_context", toolName: "get_walmart_context", arguments: {} },
          { callId: "call_cart", toolName: "get_current_cart_snapshot", arguments: {} },
        ]),
      (call) => makeResult(call.turnId, "resp_done", [], "both received"),
    ]);
    const agent = makeAgent(fakeClient);
    const response = await agent.chat({ message: "check two things", toolOutputs: [] });
    const [contextCall, cartCall] = response.toolCalls;

    const final = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [
        outputFor(cartCall!, {
          items: [],
          subtotal: 0,
          itemCount: 0,
          challengeDetected: false,
        }),
        outputFor(contextCall!, validContextOutput()),
      ],
    });

    expect(final.status).toBe("completed");
    expect(fakeClient.calls[1]).toMatchObject({
      previousResponseId: "resp_two_tools",
      outputs: [{ callId: "call_context" }, { callId: "call_cart" }],
    });
  });

  it("starts a new conversation with no pending state, response ID, candidate registry, or processed outputs", async () => {
    const { agent, store } = await startSingleToolTurn();

    const newConversationId = agent.newConversation();
    const session = store.get(newConversationId);

    expect(session?.lastOpenAIResponseId).toBeNull();
    expect(session?.pendingToolCalls).toEqual([]);
    expect(session?.candidates.size).toBe(0);
    expect(session?.processedToolOutputs.size).toBe(0);
    expect(session?.processedToolOutputBatches.size).toBe(0);
  });

  it("registers batch search candidates for one-pass proposal resolution", async () => {
    const breadCandidate = {
      ...mockCandidates[0]!,
      candidateId: "cand-batch-bread",
      itemId: "10315752",
      title: "Great Value White Sandwich Bread, 20 oz",
      brand: "Great Value",
      sizeText: "20 oz",
      currentPrice: 1.62,
      unitPriceText: "8.1 cents/oz",
      productUrl: "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752",
      localScore: 91,
      localScoreExplanation: "strong title and package match",
    };
    const store = new ConversationStore();
    const fakeClient = new FakeResponsesClient([
      (call) =>
        makeResult(call.turnId, "resp_batch", [
          {
            callId: "call_batch",
            toolName: "batch_search_walmart_products",
            arguments: {
              jobId: "weekly-batch",
              requests: [
                {
                  requestId: "bread",
                  query: "white sandwich bread",
                  ingredient: "white sandwich bread",
                  quantityNeededText: "1 loaf",
                  preferredPackageText: "20 oz loaf",
                  maximumCandidates: 3,
                  required: true,
                  mealUses: ["lunches"],
                },
              ],
              refresh: false,
            },
          },
        ]),
      (call) =>
        makeResult(call.turnId, "resp_batch_proposal", [], null, {
          summary: "Bread for review.",
          budget: null,
          items: [
            {
              requestId: "bread",
              requestedItem: "white sandwich bread",
              candidateId: "cand-batch-bread",
              quantity: 1,
              reason: "Selected from the batch candidate matrix.",
              confidence: "high",
              alternativeCandidateIds: [],
            },
          ],
          estimatedSavingsNotes: [],
          warnings: [],
        }),
    ]);
    const agent = makeAgent(fakeClient, store);
    const response = await agent.chat({ message: "Plan lunches for the week.", toolOutputs: [] });
    const batchCall = response.toolCalls[0]!;

    const final = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [
        outputFor(batchCall, {
          jobId: "weekly-batch",
          batchId: "batch-1",
          status: "complete",
          results: [
            {
              requestId: "bread",
              query: "white sandwich bread",
              status: "complete",
              candidates: [breadCandidate],
              diagnosticCode: null,
              cacheHit: false,
              retryCount: 0,
            },
          ],
          completedCount: 1,
          failedCount: 0,
          elapsedMs: 1200,
          internalSearchCount: 1,
          searchConcurrency: 3,
          candidateCount: 1,
          cacheHitCount: 0,
          retryCount: 0,
          existingCartItems: [],
          zeroWriteActions: true,
          checkoutInvoked: false,
        }),
      ],
    });

    expect(final.status).toBe("proposal_ready");
    expect(final.cartProposal?.items[0]).toMatchObject({
      candidateId: "cand-batch-bread",
      itemId: "10315752",
      title: "Great Value White Sandwich Bread, 20 oz",
      unitPrice: 1.62,
    });
    expect(store.get(response.conversationId)?.shoppingJob).toMatchObject({
      jobId: "weekly-batch",
      phase: "PROPOSAL_READY",
      completedCount: 1,
      failedCount: 0,
    });
  });

  it("runs the read-only Walmart proposal sequence through mocks without Add clicks or checkout", async () => {
    const breadCandidate = {
      ...mockCandidates[0]!,
      candidateId: "cand-bread",
      itemId: "1111",
      title: "Great Value White Sandwich Bread, 20 oz",
      brand: "Great Value",
      sizeText: "20 oz",
      currentPrice: 1.42,
      unitPriceText: "7.1 cents/oz",
      productUrl: "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/1111",
    };
    const connector = new MockWalmartConnector([breadCandidate]);
    let addButtonClicks = 0;
    let proposedCandidateId = breadCandidate.candidateId;
    const fakeClient = new FakeResponsesClient([
      (call) =>
        makeResult(call.turnId, "resp_context", [
          { callId: "call_context", toolName: "get_walmart_context", arguments: {} },
        ]),
      (call) =>
        makeResult(call.turnId, "resp_search", [
          {
            callId: "call_search",
            toolName: "search_walmart_products",
            arguments: { query: "one loaf sandwich bread" },
          },
        ]),
      (call) =>
        makeResult(call.turnId, "resp_candidates", [
          {
            callId: "call_candidates",
            toolName: "get_visible_product_candidates",
            arguments: { requestedItem: "sandwich bread", maximumResults: 3 },
          },
        ]),
      (call) =>
        makeResult(call.turnId, "resp_proposal", [], null, {
          summary: "One loaf of bread for review.",
          budget: null,
          items: [
            {
              requestId: "bread",
              requestedItem: "sandwich bread",
              candidateId: proposedCandidateId,
              quantity: 1,
              reason: "Selected from visible candidates for a read-only proposal.",
              confidence: "medium",
              alternativeCandidateIds: [],
            },
          ],
          estimatedSavingsNotes: [],
          warnings: [],
        }),
    ]);
    const agent = makeAgent(fakeClient);
    const seenStatuses: ChatResponse["status"][] = [];
    const seenResponses: ChatResponse[] = [];

    await runSmartCartConversationLoop({
      initialConversationId: null,
      payload: { message: "Verify one loaf of bread in read-only mode." },
      postChat: (request) => agent.chat(request as ChatRequest),
      executeTool: async (toolCall) => {
        switch (toolCall.toolName) {
          case "get_walmart_context":
            return connector.getContext();
          case "search_walmart_products":
            return connector.searchProducts(String(toolCall.arguments.query));
          case "get_visible_product_candidates": {
            const requestedItem = String(toolCall.arguments.requestedItem);
            const maximumResults = Number(toolCall.arguments.maximumResults);
            const candidates = await connector.getCandidates({ requestedItem, maximumResults });
            proposedCandidateId = candidates[0]?.candidateId ?? proposedCandidateId;
            return {
              requestedItem,
              candidates,
              challengeDetected: false,
            };
          }
          case "get_current_cart_snapshot":
            return connector.getCart();
          case "present_cart_proposal":
            addButtonClicks += 1;
            throw new Error("present_cart_proposal should not execute in the extension");
        }
      },
      onResponse: (response) => {
        seenResponses.push(response);
        seenStatuses.push(response.status);
      },
      onAssistantText: () => undefined,
      onStatus: () => undefined,
      onProposalReady: (response) => {
        seenResponses.push(response);
        seenStatuses.push(response.status);
      },
      onError: (message) => {
        throw new Error(`${message} ${JSON.stringify(seenResponses.at(-1)?.diagnostics ?? {})}`);
      },
    });

    expect(seenStatuses.at(-1)).toBe("proposal_ready");
    expect(addButtonClicks).toBe(0);
    expect(testConfig.liveWritesEnabled).toBe(false);
    expect(connector.checkoutInvoked).toBe(false);
    expect((await connector.getCart()).items).toHaveLength(0);
  });
});
