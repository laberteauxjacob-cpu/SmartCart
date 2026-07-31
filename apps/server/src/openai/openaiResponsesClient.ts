import type {
  ChatRequest,
  ChatResponse,
  ModelCartProposal,
  SmartCartToolName,
  ToolCall
} from "@smartcart/contracts";
import {
  GetVisibleProductCandidatesOutputSchema,
  getToolInputSchema,
  getToolOutputSchema,
  ModelCartProposalSchema,
  ToolCallSchema
} from "@smartcart/contracts";
import OpenAI from "openai";
import { SMARTCART_SYSTEM_PROMPT } from "../agent/smartcartSystemPrompt.v1.js";
import type { ConversationSession } from "../sessions/conversationStore.js";
import { registerCandidate } from "../sessions/conversationStore.js";
import { smartCartToolDefinitions } from "./toolDefinitions.js";

export interface OpenAiResponsesConfig {
  apiKey: string;
  model: string;
}

export interface ResponsesStepResult {
  responseId: string | null;
  assistantText: string | null;
  toolCalls: ToolCall[];
  cartProposal: ModelCartProposal | null;
}

export class OpenAiResponsesClient {
  private readonly client: OpenAI;
  private readonly model: string;

  public constructor(config: OpenAiResponsesConfig) {
    this.client = new OpenAI({ apiKey: config.apiKey });
    this.model = config.model;
  }

  public async runStep(
    session: ConversationSession,
    request: ChatRequest
  ): Promise<ResponsesStepResult> {
    const input = this.buildInput(request, session);
    const response = await this.client.responses.create({
      model: this.model,
      instructions: SMARTCART_SYSTEM_PROMPT,
      previous_response_id: session.lastResponseId ?? undefined,
      tools: smartCartToolDefinitions as any,
      input
    } as any);

    return this.parseResponse(response);
  }

  private buildInput(request: ChatRequest, session: ConversationSession): any[] {
    const input: any[] = [];
    if (request.message?.trim()) {
      input.push({
        role: "user",
        content: [{ type: "input_text", text: request.message.trim() }]
      });
    }
    for (const output of request.toolOutputs) {
      const pending = session.pendingToolCalls.find((toolCall) => toolCall.id === output.id);
      if (!pending) {
        throw new Error(`Unexpected tool output ${output.id}.`);
      }
      if (pending.name !== output.name) {
        throw new Error(`Tool output ${output.id} has the wrong tool name.`);
      }
      const schema = getToolOutputSchema(output.name);
      const validated = schema.parse(output.output);
      if (output.name === "get_visible_product_candidates") {
        const candidatesOutput = GetVisibleProductCandidatesOutputSchema.parse(validated);
        const sourceQuery = String(pending.arguments.requestedItem ?? candidatesOutput.requestedItem);
        for (const candidate of candidatesOutput.candidates) {
          registerCandidate(session, candidate, sourceQuery);
        }
      }
      input.push({
        type: "function_call_output",
        call_id: output.id,
        output: JSON.stringify(validated)
      });
    }
    return input;
  }

  private parseResponse(response: any): ResponsesStepResult {
    const toolCalls: ToolCall[] = [];
    let cartProposal: ModelCartProposal | null = null;
    const outputItems = Array.isArray(response.output) ? response.output : [];

    for (const item of outputItems) {
      if (item?.type !== "function_call") {
        continue;
      }
      const toolName = item.name as SmartCartToolName;
      const rawArgs = typeof item.arguments === "string" ? JSON.parse(item.arguments) : item.arguments ?? {};
      const args = getToolInputSchema(toolName).parse(rawArgs);
      if (toolName === "present_cart_proposal") {
        cartProposal = ModelCartProposalSchema.parse(args);
        continue;
      }
      toolCalls.push(
        ToolCallSchema.parse({
          id: String(item.call_id ?? item.id),
          name: toolName,
          arguments: args as Record<string, unknown>
        })
      );
    }

    return {
      responseId: typeof response.id === "string" ? response.id : null,
      assistantText: extractAssistantText(response),
      toolCalls,
      cartProposal
    };
  }
}

function extractAssistantText(response: any): string | null {
  if (typeof response.output_text === "string" && response.output_text.trim()) {
    return response.output_text.trim();
  }
  const texts: string[] = [];
  const outputItems = Array.isArray(response.output) ? response.output : [];
  for (const item of outputItems) {
    if (item?.type !== "message" || !Array.isArray(item.content)) {
      continue;
    }
    for (const content of item.content) {
      if (typeof content?.text === "string") {
        texts.push(content.text);
      }
    }
  }
  const joined = texts.join("\n").trim();
  return joined || null;
}

export function makeErrorChatResponse(
  conversationId: string,
  message: string
): Pick<ChatResponse, "conversationId" | "assistantText" | "toolCalls" | "cartProposal" | "status" | "error"> {
  return {
    conversationId,
    assistantText: null,
    toolCalls: [],
    cartProposal: null,
    status: "error",
    error: message
  };
}
