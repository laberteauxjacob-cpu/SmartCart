import type { ChatResponse, ToolCall, ToolOutput } from "@smartcart/contracts";

export interface ChatStepRequest {
  conversationId?: string;
  message?: string;
  toolOutputs: ToolOutput[];
}

export interface ConversationPayload {
  message?: string;
  toolOutputs?: ToolOutput[];
}

export interface SmartCartConversationLoopOptions {
  initialConversationId: string | null;
  payload: ConversationPayload;
  postChat: (request: ChatStepRequest) => Promise<ChatResponse>;
  executeTool: (toolCall: ToolCall) => Promise<unknown>;
  onResponse: (response: ChatResponse) => Promise<void> | void;
  onAssistantText: (text: string) => void;
  onStatus: (text: string) => void;
  onProposalReady: (response: ChatResponse) => void;
  onError: (message: string) => void;
  maxSteps?: number;
}

export function toolProgressText(toolCall: ToolCall): string {
  if (toolCall.toolName === "search_walmart_products") {
    const query = String(toolCall.arguments.query ?? "products");
    return `Searching Walmart for ${query}...`;
  }
  if (toolCall.toolName === "get_visible_product_candidates") {
    const requestedItem = String(toolCall.arguments.requestedItem ?? "products");
    return `Comparing available ${requestedItem}...`;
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
    output
  };
}

export async function runSmartCartConversationLoop(
  options: SmartCartConversationLoopOptions
): Promise<void> {
  let activeConversationId = options.initialConversationId ?? undefined;
  let nextPayload: ConversationPayload = options.payload;
  const maxSteps = options.maxSteps ?? 24;

  for (let step = 0; step < maxSteps; step += 1) {
    const request: ChatStepRequest = {
      toolOutputs: nextPayload.toolOutputs ?? []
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
    if (response.status === "proposal_ready" && response.cartProposal) {
      options.onProposalReady(response);
      return;
    }
    if (response.status === "requires_tools") {
      const outputs: ToolOutput[] = [];
      for (const toolCall of response.toolCalls) {
        options.onStatus(toolProgressText(toolCall));
        outputs.push(makeToolOutput(toolCall, await options.executeTool(toolCall)));
      }
      nextPayload = { toolOutputs: outputs };
      continue;
    }
    return;
  }

  options.onError("SmartCart stopped after too many tool steps. Please try again.");
}
