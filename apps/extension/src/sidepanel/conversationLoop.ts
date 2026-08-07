import type { ChatResponse, ShoppingJobPhase, ToolCall, ToolOutput } from "@smartcart/contracts";

export interface ChatStepRequest {
  conversationId?: string;
  message?: string;
  toolOutputs: ToolOutput[];
}

export interface ConversationPayload {
  message?: string;
  toolOutputs?: ToolOutput[];
}

export interface ShoppingProgressUpdate {
  phase: ShoppingJobPhase;
  completed: number;
  total: number;
  currentWave: number | null;
  elapsedMs: number;
  failed: number;
  startedAt?: string;
  updatedAt?: string;
  lastProgressAt?: string;
  stalled?: boolean;
  diagnosticCode?: string | null;
  recoverableFailedCount?: number;
  terminalFailedCount?: number;
  challengedRequestCount?: number;
  retryingCount?: number;
  retryQueueSize?: number | undefined;
  recoveredRetryCount?: number | undefined;
  pausedReason?: "human_verification" | "degraded_recovery" | null;
  nextActionDelayMs?: number;
  concurrencyMode?: "direct" | "recipe_conservative" | "challenge_recovery" | "degraded_recovery";
  overallTotalRequirements?: number | null;
  overallCompletedRequirements?: number | null;
  totalBatchCount?: number | null;
  currentBatchIndex?: number | null;
  currentBatchSize?: number | null;
  currentBatchCompleted?: number | null;
  customerMessage?: string | null;
  customerPhase?: "first_pass" | "retrying" | "cooling_down" | "paused" | "optimizing" | undefined;
  currentItemLabel?: string | null | undefined;
  remainingCount?: number | undefined;
  cooldownRemainingMs?: number | undefined;
  approxEtaMs?: number | null | undefined;
  searchPass?: "first_pass" | "retry_pass" | undefined;
}

export interface SmartCartConversationLoopOptions {
  initialConversationId: string | null;
  payload: ConversationPayload;
  postChat: (request: ChatStepRequest) => Promise<ChatResponse>;
  executeTool: (toolCall: ToolCall) => Promise<unknown>;
  executeBatchTool?: (
    toolCall: ToolCall,
    onProgress: (update: ShoppingProgressUpdate) => void,
    isCanceled: () => boolean,
  ) => Promise<unknown>;
  onResponse: (response: ChatResponse) => Promise<void> | void;
  onAssistantText: (text: string) => void;
  onStatus: (text: string) => void;
  onShoppingProgress?: (update: ShoppingProgressUpdate) => void;
  isCanceled?: () => boolean;
  onMealPlanReady?: (response: ChatResponse) => Promise<void> | void;
  onProposalReady: (response: ChatResponse) => Promise<void> | void;
  onError: (message: string) => void;
  maxSteps?: number;
}

export function toolProgressText(toolCall: ToolCall): string {
  if (toolCall.toolName === "search_walmart_products") {
    const query = String(toolCall.arguments.query ?? "products");
    return `Searching Walmart for ${query}...`;
  }
  if (toolCall.toolName === "calculate_recipe_manifest") {
    return "Calculating recipe quantities and consolidating ingredients...";
  }
  if (toolCall.toolName === "get_walmart_context") {
    return "Checking your Walmart store...";
  }
  if (toolCall.toolName === "revalidate_walmart_candidates") {
    const requests = Array.isArray(toolCall.arguments.requests)
      ? toolCall.arguments.requests
      : Array.isArray(toolCall.arguments.requirementIds)
        ? toolCall.arguments.requirementIds
        : [];
    const count = requests.length;
    return count > 0
      ? `Refreshing ${count} known Walmart products...`
      : "Refreshing known Walmart products...";
  }
  if (toolCall.toolName === "get_visible_product_candidates") {
    const requestedItem = String(toolCall.arguments.requestedItem ?? "products");
    return `Comparing available ${requestedItem}...`;
  }
  if (toolCall.toolName === "batch_search_walmart_products") {
    const requests = Array.isArray(toolCall.arguments.requests) ? toolCall.arguments.requests : [];
    return `Searching Walmart for ${requests.length || "the requested"} groceries in one batch...`;
  }
  if (toolCall.toolName === "get_current_cart_snapshot") {
    return "Checking the current Walmart cart...";
  }
  return "Checking the Walmart tab...";
}

export function makeToolOutput(toolCall: ToolCall, output: unknown): ToolOutput {
  return {
    callId: toolCall.callId,
    toolName: toolCall.toolName,
    turnId: toolCall.turnId,
    openAIResponseId: toolCall.openAIResponseId,
    output,
  };
}

export async function runSmartCartConversationLoop(
  options: SmartCartConversationLoopOptions,
): Promise<void> {
  let activeConversationId = options.initialConversationId ?? undefined;
  let nextPayload: ConversationPayload = options.payload;
  const maxSteps = options.maxSteps ?? 12;

  for (let step = 0; step < maxSteps; step += 1) {
    const request: ChatStepRequest = {
      toolOutputs: nextPayload.toolOutputs ?? [],
    };
    if (activeConversationId) {
      request.conversationId = activeConversationId;
    }
    if (nextPayload.message !== undefined) {
      request.message = nextPayload.message;
    }
    const response = await options.postChat(request);
    activeConversationId = response.conversationId;
    await options.onResponse(response);

    if (response.status === "error") {
      options.onError(response.error ?? "SmartCart hit an error.");
      return;
    }
    if (response.assistantText) {
      options.onAssistantText(response.assistantText);
    }
    if (response.status === "meal_plan_ready" && response.mealPlanDraft) {
      await options.onMealPlanReady?.(response);
      return;
    }
    if (response.status === "proposal_ready" && response.cartProposal) {
      await options.onProposalReady(response);
      return;
    }
    if (response.status === "requires_tools") {
      const outputs: ToolOutput[] = [];
      for (const toolCall of response.toolCalls) {
        if (options.isCanceled?.()) {
          options.onShoppingProgress?.({
            phase: "CANCELED",
            completed: 0,
            total: countBatchRequests(toolCall),
            currentWave: null,
            elapsedMs: 0,
            failed: 0,
          });
          options.onError(
            "SmartCart canceled the current shopping job. No cart changes were made.",
          );
          return;
        }
        options.onStatus(toolProgressText(toolCall));
        if (toolCall.toolName === "batch_search_walmart_products") {
          const total = countBatchRequests(toolCall);
          options.onShoppingProgress?.({
            phase: "BATCH_SEARCHING",
            completed: 0,
            total,
            currentWave: null,
            elapsedMs: 0,
            failed: 0,
            customerPhase: "first_pass",
          });
          const output = await (options.executeBatchTool
            ? options.executeBatchTool(
              toolCall,
              (update) => options.onShoppingProgress?.(update),
              () => options.isCanceled?.() === true,
            )
            : options.executeTool(toolCall)
          );
          options.onShoppingProgress?.(progressFromBatchOutput(output, total));
          outputs.push(makeToolOutput(toolCall, output));
        } else {
          outputs.push(makeToolOutput(toolCall, await options.executeTool(toolCall)));
        }
      }
      nextPayload = { toolOutputs: outputs };
      if (outputs.some((output) => output.toolName === "revalidate_walmart_candidates")) {
        options.onStatus("Preparing your cart proposal...");
      }
      continue;
    }
    return;
  }

  options.onError(
    "SmartCart paused while preparing your cart. Your meal plan and completed searches were saved. Continue the current cart or review the partial results. No cart changes were made.",
  );
}

function countBatchRequests(toolCall: ToolCall): number {
  if (toolCall.toolName !== "batch_search_walmart_products") {
    return 0;
  }
  if (Array.isArray(toolCall.arguments.requests) && toolCall.arguments.requests.length > 0) {
    return toolCall.arguments.requests.length;
  }
  return Array.isArray(toolCall.arguments.requirementIds) ? toolCall.arguments.requirementIds.length : 0;
}

function progressFromBatchOutput(output: unknown, fallbackTotal: number): ShoppingProgressUpdate {
  const value = output && typeof output === "object" ? (output as Record<string, unknown>) : {};
  const resultCount = Array.isArray(value.results) ? value.results.length : fallbackTotal;
  const total = Math.max(fallbackTotal, resultCount);
  const completed = typeof value.completedCount === "number" ? value.completedCount : 0;
  const failed =
    typeof value.failedCount === "number" ? value.failedCount : Math.max(0, total - completed);
  const status = typeof value.status === "string" ? value.status : "";
  return {
    phase:
      status === "complete"
        ? "OPTIMIZING_CART"
        : status === "partial"
          ? "PARTIAL"
          : status === "canceled"
            ? "CANCELED"
            : "FAILED",
    completed,
    total,
    currentWave: null,
    elapsedMs: typeof value.elapsedMs === "number" ? value.elapsedMs : 0,
    failed,
  };
}
