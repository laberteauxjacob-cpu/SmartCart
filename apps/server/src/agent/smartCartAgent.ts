import type {
  ChatRequest,
  ChatResponse,
  SmartCartErrorCode,
  ToolCall,
  ToolOutput,
} from "@smartcart/contracts";
import {
  BatchSearchWalmartProductsInputSchema,
  BatchSearchWalmartProductsOutputSchema,
  CartProposalSchema,
  assertCurrentWriterEligibleProposal,
  evaluateCurrentWriterEligibility,
  GetVisibleProductCandidatesOutputSchema,
  RecipeManifestInputSchema,
  RecipeManifestOutputSchema,
  RetailerContextSchema,
  SearchStatusSchema,
  getToolOutputSchema,
} from "@smartcart/contracts";
import { calculateRecipeManifest } from "@smartcart/recipe-core";
import type { SmartCartConfig } from "../config.js";
import { createApprovedCartPlan } from "../security/approval.js";
import {
  cloneChatResponse,
  ConversationStore,
  expandRecipeManifestBatchSearchInput,
  hashStructuredValue,
  makeToolOutputBatchKey,
  recordBatchSearchJobOutput,
  recordRecipeManifestBatchSearch,
  recordRecipeManifestOutput,
  recordResponseHistory,
  recordShoppingJobPhase,
  registerCandidate,
  recordConfirmedStoreContext,
  recordConfirmedStoreSnapshot,
  stableStringify,
  startConversationTurn,
  toPendingToolCall,
  toToolCall,
  type ConversationSession,
  type PendingToolCall,
} from "../sessions/conversationStore.js";
import {
  makeErrorChatResponse,
  OpenAiResponsesClient,
  type ResponsesStepResult,
  type ValidatedToolOutputForOpenAI,
} from "../openai/openaiResponsesClient.js";
import { resolveEditableCartProposal, resolveModelCartProposal } from "./proposalResolver.js";

const LOST_TOOL_STATE_MESSAGE =
  "SmartCart lost track of the current verification step. No cart changes were made. Start a new conversation and try again.";

const CONVERSATION_EXPIRED_MESSAGE =
  "SmartCart was restarted. Start a new conversation and try again.";

const OPENAI_REQUEST_FAILED_MESSAGE =
  "SmartCart could not complete the model request. No cart changes were made. Try again.";

export interface SmartCartResponsesClient {
  runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
  ): Promise<ResponsesStepResult>;
  runToolOutputs(
    turnId: string,
    previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult>;
}

export interface SmartCartAgentDependencies {
  conversationStore?: ConversationStore;
  responsesClientFactory?: () => SmartCartResponsesClient;
}

interface AcceptedToolOutput {
  pending: PendingToolCall;
  request: ToolOutput;
  validatedOutput: unknown;
  normalizedOutput: string;
  outputHash: string;
}

interface ToolOutputValidation {
  previousResponseId: string;
  acceptedOutputs: AcceptedToolOutput[];
  openAiOutputs: ValidatedToolOutputForOpenAI[];
}

export class SmartCartAgent {
  private readonly conversations: ConversationStore;
  private readonly responsesClientFactory: () => SmartCartResponsesClient;

  public constructor(
    private readonly config: SmartCartConfig,
    dependencies: SmartCartAgentDependencies = {},
  ) {
    this.conversations = dependencies.conversationStore ?? new ConversationStore();
    this.responsesClientFactory =
      dependencies.responsesClientFactory ??
      (() => {
        if (!this.config.openAiApiKey) {
          throw new Error("OPENAI_API_KEY is not configured.");
        }
        return new OpenAiResponsesClient({
          apiKey: this.config.openAiApiKey,
          model: this.config.openAiModel,
        });
      });
  }

  public async chat(request: ChatRequest): Promise<ChatResponse> {
    if (request.message?.trim() && request.toolOutputs.length > 0) {
      const session = this.conversations.get(request.conversationId) ?? this.conversations.create();
      return makeErrorChatResponse(
        session.id,
        "Send either a user message or tool outputs, not both.",
        "INVALID_REQUEST",
        this.makeDiagnostics(session, "INVALID_REQUEST"),
      );
    }

    if (request.toolOutputs.length > 0) {
      return this.chatWithToolOutputs(request);
    }

    return this.chatWithUserMessage(request);
  }

  private async chatWithUserMessage(request: ChatRequest): Promise<ChatResponse> {
    const lockId = request.conversationId ?? "new-conversation";
    return this.conversations.withConversationLock(lockId, async () => {
      const session = this.conversations.get(request.conversationId) ?? this.conversations.create();
      const message = request.message?.trim() ?? "";

      if (!message) {
        return makeErrorChatResponse(
          session.id,
          "A message is required.",
          "INVALID_REQUEST",
          this.makeDiagnostics(session, "INVALID_REQUEST"),
        );
      }

      if (session.status === "running" || session.status === "waiting_for_tools") {
        return makeErrorChatResponse(
          session.id,
          "SmartCart is still waiting for the current verification step to finish.",
          "TURN_IN_PROGRESS",
          this.makeDiagnostics(session, "TURN_IN_PROGRESS"),
          session.activeTurnId,
        );
      }

      if (!this.config.openAiApiKey) {
        return this.missingApiKeyResponse(session);
      }

      const turnId = startConversationTurn(session);
      this.conversations.update(session);

      try {
        const result = await this.responsesClientFactory().runUserMessage(
          turnId,
          message,
          session.lastOpenAIResponseId,
        );
        return await this.applyOpenAiResult(session, turnId, result);
      } catch (error) {
        return this.openAiFailureResponse(session, error, turnId);
      }
    });
  }

  private async chatWithToolOutputs(request: ChatRequest): Promise<ChatResponse> {
    if (!request.conversationId) {
      return this.expiredConversationResponse(
        request.conversationId,
        request.toolOutputs[0] ?? null,
      );
    }

    const existing = this.conversations.get(request.conversationId);
    if (!existing) {
      return this.expiredConversationResponse(
        request.conversationId,
        request.toolOutputs[0] ?? null,
      );
    }

    return this.conversations.withConversationLock(existing.id, async () => {
      const session = this.conversations.get(existing.id);
      if (!session) {
        return this.expiredConversationResponse(
          request.conversationId,
          request.toolOutputs[0] ?? null,
        );
      }

      if (!this.config.openAiApiKey) {
        return this.missingApiKeyResponse(session);
      }

      const batchKey = makeToolOutputBatchKey(request.toolOutputs);
      const cachedResponse = session.processedToolOutputBatches.get(batchKey);
      if (cachedResponse) {
        return cloneChatResponse(cachedResponse);
      }

      const conflict = this.findProcessedOutputConflict(session, request.toolOutputs);
      if (conflict) {
        return makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "TOOL_OUTPUT_CONFLICT",
          this.makeDiagnostics(session, "TOOL_OUTPUT_CONFLICT", conflict),
          session.activeTurnId,
        );
      }

      const validation = this.validateToolOutputs(session, request.toolOutputs);
      if ("response" in validation) {
        return validation.response;
      }

      this.recordAcceptedToolOutputs(session, validation.acceptedOutputs);
      session.status = "running";
      this.conversations.update(session);

      try {
        const result = await this.responsesClientFactory().runToolOutputs(
          session.activeTurnId!,
          validation.previousResponseId,
          validation.openAiOutputs,
        );
        const response = await this.applyOpenAiResult(session, session.activeTurnId!, result);
        session.processedToolOutputBatches.set(batchKey, cloneChatResponse(response));
        this.conversations.update(session);
        return response;
      } catch (error) {
        const response = this.openAiFailureResponse(session, error, session.activeTurnId);
        session.processedToolOutputBatches.set(batchKey, cloneChatResponse(response));
        this.conversations.update(session);
        return response;
      }
    });
  }

  private missingApiKeyResponse(session: ConversationSession): ChatResponse {
    return makeErrorChatResponse(
      session.id,
      "OPENAI_API_KEY is not configured. Add it to .env, restart the local server, and try again.",
      "OPENAI_API_KEY_MISSING",
      this.makeDiagnostics(session, "OPENAI_API_KEY_MISSING"),
      session.activeTurnId,
    );
  }

  private expiredConversationResponse(
    staleConversationId: string | undefined,
    output: ToolOutput | null,
  ): ChatResponse {
    const replacement = this.conversations.create();
    return makeErrorChatResponse(
      replacement.id,
      CONVERSATION_EXPIRED_MESSAGE,
      "CONVERSATION_EXPIRED",
      {
        code: "CONVERSATION_EXPIRED",
        conversationIdSuffix: idSuffix(staleConversationId),
        turnIdSuffix: idSuffix(output?.turnId),
        callIdSuffix: idSuffix(output?.callId),
        toolName: output?.toolName ?? null,
        currentState: "expired",
        expectedPendingCallCount: 0,
      },
    );
  }

  private openAiFailureResponse(
    session: ConversationSession,
    error: unknown,
    turnId: string | null,
  ): ChatResponse {
    session.status = "error";
    this.conversations.update(session);
    const technicalMessage =
      error instanceof Error ? sanitizeDiagnosticMessage(error.message) : "Unknown error";
    return makeErrorChatResponse(
      session.id,
      OPENAI_REQUEST_FAILED_MESSAGE,
      "OPENAI_REQUEST_FAILED",
      {
        ...this.makeDiagnostics(session, "OPENAI_REQUEST_FAILED"),
        technicalMessage,
      },
      turnId,
    );
  }

  private validateToolOutputs(
    session: ConversationSession,
    outputs: ToolOutput[],
  ): ToolOutputValidation | { response: ChatResponse } {
    const firstOutput = outputs[0] ?? null;
    if (session.status !== "waiting_for_tools" || !session.activeTurnId) {
      return {
        response: makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "UNEXPECTED_TOOL_OUTPUT",
          this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", firstOutput),
          session.activeTurnId,
        ),
      };
    }

    const pendingCalls = session.pendingToolCalls.filter(
      (toolCall) => toolCall.status === "pending",
    );
    if (outputs.length !== pendingCalls.length) {
      return {
        response: makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "UNEXPECTED_TOOL_OUTPUT",
          this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", firstOutput),
          session.activeTurnId,
        ),
      };
    }

    const pendingByCallId = new Map(pendingCalls.map((toolCall) => [toolCall.callId, toolCall]));
    const seenCallIds = new Set<string>();
    const acceptedByCallId = new Map<string, AcceptedToolOutput>();

    for (const output of outputs) {
      if (seenCallIds.has(output.callId)) {
        return {
          response: makeErrorChatResponse(
            session.id,
            LOST_TOOL_STATE_MESSAGE,
            "UNEXPECTED_TOOL_OUTPUT",
            this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", output),
            session.activeTurnId,
          ),
        };
      }
      seenCallIds.add(output.callId);

      const pending = pendingByCallId.get(output.callId);
      if (!pending) {
        return {
          response: makeErrorChatResponse(
            session.id,
            LOST_TOOL_STATE_MESSAGE,
            "UNEXPECTED_TOOL_OUTPUT",
            this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", output),
            session.activeTurnId,
          ),
        };
      }
      if (
        pending.toolName !== output.toolName ||
        pending.turnId !== output.turnId ||
        pending.openAIResponseId !== output.openAIResponseId ||
        output.turnId !== session.activeTurnId
      ) {
        return {
          response: makeErrorChatResponse(
            session.id,
            LOST_TOOL_STATE_MESSAGE,
            "UNEXPECTED_TOOL_OUTPUT",
            this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", output),
            session.activeTurnId,
          ),
        };
      }

      const schema = getToolOutputSchema(output.toolName);
      const validatedOutput = schema.parse(output.output);
      const normalizedOutput = stableStringify(validatedOutput);
      acceptedByCallId.set(output.callId, {
        pending,
        request: output,
        validatedOutput,
        normalizedOutput,
        outputHash: hashStructuredValue(validatedOutput),
      });
    }

    const responseIds = new Set(pendingCalls.map((toolCall) => toolCall.openAIResponseId));
    if (responseIds.size !== 1) {
      return {
        response: makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "UNEXPECTED_TOOL_OUTPUT",
          this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", firstOutput),
          session.activeTurnId,
        ),
      };
    }

    const acceptedOutputs = pendingCalls.map((pending) => acceptedByCallId.get(pending.callId)!);
    return {
      previousResponseId: pendingCalls[0]!.openAIResponseId,
      acceptedOutputs,
      openAiOutputs: acceptedOutputs.map((accepted) => ({
        callId: accepted.pending.callId,
        output: accepted.validatedOutput,
      })),
    };
  }

  private recordAcceptedToolOutputs(
    session: ConversationSession,
    acceptedOutputs: AcceptedToolOutput[],
  ): void {
    const now = new Date().toISOString();
    for (const accepted of acceptedOutputs) {
      if (accepted.pending.toolName === "get_visible_product_candidates") {
        const candidatesOutput = GetVisibleProductCandidatesOutputSchema.parse(
          accepted.validatedOutput,
        );
        const sourceQuery = String(
          accepted.pending.arguments.requestedItem ?? candidatesOutput.requestedItem,
        );
        for (const candidate of candidatesOutput.candidates) {
          registerCandidate(session, candidate, sourceQuery);
        }
      }
      if (accepted.pending.toolName === "batch_search_walmart_products") {
        const batchOutput = BatchSearchWalmartProductsOutputSchema.parse(accepted.validatedOutput);
        const batchInput = BatchSearchWalmartProductsInputSchema.parse(accepted.pending.arguments);
        recordBatchSearchJobOutput(session, batchOutput);
        recordRecipeManifestBatchSearch(
          session,
          batchInput,
          batchOutput,
        );
        for (const result of batchOutput.results) {
          for (const candidate of result.candidates) {
            registerCandidate(session, candidate, result.query, new Date());
          }
        }
      }
      if (accepted.pending.toolName === "get_walmart_context") {
        recordConfirmedStoreContext(session, RetailerContextSchema.parse(accepted.validatedOutput));
      }
      if (accepted.pending.toolName === "search_walmart_products") {
        recordConfirmedStoreSnapshot(
          session,
          SearchStatusSchema.parse(accepted.validatedOutput).storeContext,
        );
      }
      session.processedToolOutputs.set(accepted.pending.callId, {
        callId: accepted.pending.callId,
        toolName: accepted.pending.toolName,
        turnId: accepted.pending.turnId,
        openAIResponseId: accepted.pending.openAIResponseId,
        normalizedOutput: accepted.normalizedOutput,
        outputHash: accepted.outputHash,
        receivedAt: now,
      });
      accepted.pending.status = "completed";
    }
  }

  private async applyOpenAiResult(
    session: ConversationSession,
    turnId: string,
    result: ResponsesStepResult,
  ): Promise<ChatResponse> {
    session.lastOpenAIResponseId = result.responseId;
    recordResponseHistory(session, turnId, result.responseId, result.outputItems);

    const internalToolCalls = result.toolCalls.filter(
      (toolCall) => toolCall.toolName === "calculate_recipe_manifest",
    );
    if (internalToolCalls.length > 0) {
      if (internalToolCalls.length !== result.toolCalls.length) {
        session.status = "error";
        this.conversations.update(session);
        return makeErrorChatResponse(
          session.id,
          "SmartCart received an invalid mixed internal/tool step. No cart changes were made.",
          "INVALID_REQUEST",
          this.makeDiagnostics(session, "INVALID_REQUEST"),
          turnId,
        );
      }
      if (session.manifestRevisionState?.turnId !== turnId) {
        session.manifestRevisionState = {
          turnId,
          count: 0,
          inputHashes: [],
          outputHashes: [],
          blockedOutputHashes: [],
        };
      }
      const outputs: ValidatedToolOutputForOpenAI[] = [];
      for (const toolCall of internalToolCalls) {
        if ((session.manifestRevisionState?.count ?? 0) >= 4) {
          session.status = "error";
          this.conversations.update(session);
          return makeErrorChatResponse(
            session.id,
            "SmartCart reached the recipe-manifest revision limit. No Walmart actions were made.",
            "RECIPE_MANIFEST_REVISION_LIMIT",
            this.makeDiagnostics(session, "RECIPE_MANIFEST_REVISION_LIMIT"),
            turnId,
          );
        }
        const manifestInput = RecipeManifestInputSchema.parse(
          normalizeModelRecipeManifestArguments(toolCall.arguments),
        );
        const inputHash = hashStructuredValue(manifestInput);
        const output = RecipeManifestOutputSchema.parse(calculateRecipeManifest(manifestInput));
        const outputHash = hashStructuredValue(output);
        session.manifestRevisionState!.count += 1;
        session.manifestRevisionState!.inputHashes.push(inputHash);
        session.manifestRevisionState!.outputHashes.push(outputHash);
        if (
          output.auditStatus === "blocked" &&
          session.manifestRevisionState!.blockedOutputHashes.includes(outputHash)
        ) {
          session.status = "error";
          this.conversations.update(session);
          return makeErrorChatResponse(
            session.id,
            "SmartCart repeated the same blocked recipe manifest. No Walmart actions were made.",
            "RECIPE_MANIFEST_REPEATED_BLOCKED_OUTPUT",
            this.makeDiagnostics(session, "RECIPE_MANIFEST_REPEATED_BLOCKED_OUTPUT"),
            turnId,
          );
        }
        if (output.auditStatus === "blocked") {
          session.manifestRevisionState!.blockedOutputHashes.push(outputHash);
        }
        recordRecipeManifestOutput(session, output, turnId);
        outputs.push({
          callId: toolCall.callId,
          output,
        });
      }
      this.conversations.update(session);
      const next = await this.responsesClientFactory().runToolOutputs(
        turnId,
        result.responseId,
        outputs,
      );
      return this.applyOpenAiResult(session, turnId, next);
    }

    session.pendingToolCalls = result.toolCalls.map((toolCall) =>
      toPendingToolCall(this.prepareExternalToolCall(session, toolCall)),
    );

    if (result.cartProposal) {
      session.pendingToolCalls = [];
      session.status = "completed";
      recordShoppingJobPhase(session, "PROPOSAL_READY");
      this.conversations.update(session);
      const cartProposal = CartProposalSchema.parse({
        ...resolveModelCartProposal(session, result.cartProposal),
        expectedStore: session.latestConfirmedStore,
      });
      const writerEligibility = evaluateCurrentWriterEligibility(cartProposal);
      return {
        conversationId: session.id,
        turnId,
        assistantText:
          result.assistantText ??
          "I found a Walmart cart for review. Please check the items before approving.",
        toolCalls: [],
        cartProposal,
        approvedPlan: writerEligibility.eligible
          ? createApprovedCartPlan(
              cartProposal,
              this.config.approvalSecret,
              session.latestConfirmedStore,
            )
          : null,
        status: "proposal_ready",
      };
    }

    session.status = result.toolCalls.length > 0 ? "waiting_for_tools" : "completed";
    this.conversations.update(session);
    return {
      conversationId: session.id,
      turnId,
      assistantText: result.assistantText,
      toolCalls: session.pendingToolCalls.map((toolCall) => toToolCall(toolCall)),
      cartProposal: null,
      approvedPlan: null,
      status: result.toolCalls.length > 0 ? "requires_tools" : "completed",
    };
  }

  private findProcessedOutputConflict(
    session: ConversationSession,
    outputs: ToolOutput[],
  ): ToolOutput | null {
    for (const output of outputs) {
      const processed = session.processedToolOutputs.get(output.callId);
      if (!processed) {
        continue;
      }
      const outputHash = hashStructuredValue(output.output);
      if (
        processed.outputHash !== outputHash ||
        processed.toolName !== output.toolName ||
        processed.turnId !== output.turnId ||
        processed.openAIResponseId !== output.openAIResponseId
      ) {
        return output;
      }
    }
    return null;
  }

  private makeDiagnostics(
    session: ConversationSession,
    code: SmartCartErrorCode,
    output?: ToolOutput | null,
  ): Record<string, unknown> {
    return {
      code,
      conversationIdSuffix: idSuffix(session.id),
      turnIdSuffix: idSuffix(output?.turnId ?? session.activeTurnId),
      callIdSuffix: idSuffix(output?.callId),
      toolName: output?.toolName ?? null,
      currentState: session.status,
      shoppingJob: session.shoppingJob,
      expectedPendingCallCount: session.pendingToolCalls.filter(
        (toolCall) => toolCall.status === "pending",
      ).length,
    };
  }

  public newConversation(): string {
    return this.conversations.create().id;
  }

  public deleteConversation(id: string): boolean {
    return this.conversations.delete(id);
  }

  public approveProposal(conversationId: string | undefined, proposal: unknown) {
    const session = this.conversations.getOrCreate(conversationId);
    const parsed = CartProposalSchema.parse(proposal);
    assertCurrentWriterEligibleProposal(parsed);
    const resolved = CartProposalSchema.parse({
      ...resolveEditableCartProposal(session, parsed),
      expectedStore: session.latestConfirmedStore,
    });
    return createApprovedCartPlan(
      resolved,
      this.config.approvalSecret,
      session.latestConfirmedStore,
    );
  }

  private prepareExternalToolCall(session: ConversationSession, toolCall: ToolCall): ToolCall {
    if (toolCall.toolName !== "batch_search_walmart_products") {
      return toolCall;
    }
    const input = BatchSearchWalmartProductsInputSchema.parse(toolCall.arguments);
    const expanded = expandRecipeManifestBatchSearchInput(session, input);
    return {
      ...toolCall,
      arguments: expanded as unknown as Record<string, unknown>,
    };
  }
}

function idSuffix(value: string | null | undefined): string | null {
  return value ? value.slice(-8) : null;
}

function sanitizeDiagnosticMessage(message: string): string {
  return message.replace(/sk-[A-Za-z0-9_-]+/g, "sk-redacted").slice(0, 300);
}

function normalizeModelRecipeManifestArguments(argumentsValue: Record<string, unknown>): Record<string, unknown> {
  const input = JSON.parse(JSON.stringify(argumentsValue)) as Record<string, unknown>;
  const recipes = Array.isArray(input.recipes) ? input.recipes : [];
  input.densityRegistry = [];
  input.recipes = recipes.map((entry) => {
    const recipe = entry && typeof entry === "object" ? { ...(entry as Record<string, unknown>) } : {};
    const mode = typeof recipe.mode === "string" ? recipe.mode : null;
    const recipeId = typeof recipe.recipeId === "string" && recipe.recipeId.trim()
      ? recipe.recipeId
      : typeof recipe.templateId === "string" && recipe.templateId.trim()
        ? recipe.templateId
        : "generated-recipe";
    const name = typeof recipe.name === "string" && recipe.name.trim() ? recipe.name : recipeId;
    if (mode === "template" || (typeof recipe.templateId === "string" && recipe.templateId.trim())) {
      return {
        recipeId,
        name,
        templateId: recipe.templateId,
        category: "custom",
        provenance: { type: "generated", label: "SmartCart model template reference" },
        confidence: "medium",
        baseYield: { value: 1, unit: "serving" },
        ingredients: [],
        components: [],
        notes: "Template reference resolved server-side.",
      };
    }
    delete recipe.mode;
    return {
      ...recipe,
      templateId: null,
      provenance: { type: "generated", label: "SmartCart generated recipe input" },
      confidence: recipe.confidence === "low" ? "low" : "medium",
    };
  });
  return input;
}
