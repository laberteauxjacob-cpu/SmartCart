import type { ChatRequest, ChatResponse } from "@smartcart/contracts";
import { CartProposalSchema } from "@smartcart/contracts";
import type { SmartCartConfig } from "../config.js";
import { createApprovedCartPlan } from "../security/approval.js";
import { ConversationStore } from "../sessions/conversationStore.js";
import { makeErrorChatResponse, OpenAiResponsesClient } from "../openai/openaiResponsesClient.js";
import { resolveEditableCartProposal, resolveModelCartProposal } from "./proposalResolver.js";

export class SmartCartAgent {
  private readonly conversations = new ConversationStore();

  public constructor(private readonly config: SmartCartConfig) {}

  public async chat(request: ChatRequest): Promise<ChatResponse> {
    const session = this.conversations.getOrCreate(request.conversationId);
    if (!this.config.openAiApiKey) {
      return makeErrorChatResponse(
        session.id,
        "OPENAI_API_KEY is not configured. Add it to .env, restart the local server, and try again."
      );
    }

    try {
      const client = new OpenAiResponsesClient({
        apiKey: this.config.openAiApiKey,
        model: this.config.openAiModel
      });
      const result = await client.runStep(session, request);
      session.lastResponseId = result.responseId;
      session.pendingToolCalls = result.toolCalls;
      this.conversations.update(session);

      if (result.cartProposal) {
        const cartProposal = CartProposalSchema.parse(
          resolveModelCartProposal(session, result.cartProposal)
        );
        return {
          conversationId: session.id,
          assistantText:
            result.assistantText ??
            "I found a Walmart cart for review. Please check the items before approving.",
          toolCalls: [],
          cartProposal,
          approvedPlan: createApprovedCartPlan(cartProposal, this.config.approvalSecret),
          status: "proposal_ready"
        };
      }

      return {
        conversationId: session.id,
        assistantText: result.assistantText,
        toolCalls: result.toolCalls,
        cartProposal: null,
        approvedPlan: null,
        status: result.toolCalls.length > 0 ? "requires_tools" : "completed"
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown SmartCart agent error.";
      return makeErrorChatResponse(session.id, message);
    }
  }

  public newConversation(): string {
    return this.conversations.getOrCreate().id;
  }

  public deleteConversation(id: string): boolean {
    return this.conversations.delete(id);
  }

  public approveProposal(conversationId: string | undefined, proposal: unknown) {
    const session = this.conversations.getOrCreate(conversationId);
    const resolved = resolveEditableCartProposal(session, CartProposalSchema.parse(proposal));
    return createApprovedCartPlan(resolved, this.config.approvalSecret);
  }
}
