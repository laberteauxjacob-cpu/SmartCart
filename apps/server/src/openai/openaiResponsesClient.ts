import type {
  ChatResponse,
  ModelCartProposal,
  SmartCartErrorCode,
  SmartCartToolName,
  ToolCall
} from "@smartcart/contracts";
import {
  getToolInputSchema,
  ModelCartProposalSchema,
  ToolCallSchema
} from "@smartcart/contracts";
import OpenAI from "openai";
import { SMARTCART_SYSTEM_PROMPT } from "../agent/smartcartSystemPrompt.v1.js";
import { smartCartToolDefinitions } from "./toolDefinitions.js";

export interface OpenAiResponsesConfig {
  apiKey: string;
  model: string;
}

export interface ResponsesStepResult {
  responseId: string;
  outputItems: unknown[];
  assistantText: string | null;
  toolCalls: ToolCall[];
  cartProposal: ModelCartProposal | null;
}

export interface ValidatedToolOutputForOpenAI {
  callId: string;
  output: unknown;
}

export interface ResponsesCreateApi {
  create(request: Record<string, unknown>): Promise<unknown>;
}

export class OpenAiResponsesClient {
  private readonly responses: ResponsesCreateApi;
  private readonly model: string;

  public constructor(config: OpenAiResponsesConfig, responsesApi?: ResponsesCreateApi) {
    this.responses = responsesApi ?? (new OpenAI({ apiKey: config.apiKey }).responses as ResponsesCreateApi);
    this.model = config.model;
  }

  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null
  ): Promise<ResponsesStepResult> {
    const response = await this.createResponse(turnId, previousResponseId, [
      {
        role: "user",
        content: [{ type: "input_text", text: message }]
      }
    ]);
    return response;
  }

  public async runToolOutputs(
    turnId: string,
    previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[]
  ): Promise<ResponsesStepResult> {
    return this.createResponse(
      turnId,
      previousResponseId,
      outputs.map((output) => ({
        type: "function_call_output",
        call_id: output.callId,
        output: JSON.stringify(output.output)
      }))
    );
  }

  private async createResponse(
    turnId: string,
    previousResponseId: string | null,
    input: unknown[]
  ): Promise<ResponsesStepResult> {
    const response = await this.responses.create({
      model: this.model,
      instructions: SMARTCART_SYSTEM_PROMPT,
      previous_response_id: previousResponseId ?? undefined,
      tools: smartCartToolDefinitions as any,
      input
    } as any);

    return this.parseResponse(response, turnId);
  }

  private parseResponse(response: any, turnId: string): ResponsesStepResult {
    const toolCalls: ToolCall[] = [];
    let cartProposal: ModelCartProposal | null = null;
    const responseId = typeof response.id === "string" ? response.id : null;
    if (!responseId) {
      throw new Error("OpenAI response did not include a response id.");
    }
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
      if (typeof item.call_id !== "string" || !item.call_id) {
        throw new Error(`OpenAI function_call for ${toolName} did not include call_id.`);
      }
      toolCalls.push(
        ToolCallSchema.parse({
          callId: item.call_id,
          toolName,
          arguments: args as Record<string, unknown>,
          turnId,
          openAIResponseId: responseId
        })
      );
    }

    return {
      responseId,
      outputItems,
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
  message: string,
  code: SmartCartErrorCode,
  diagnostics?: Record<string, unknown>,
  turnId: string | null = null
): ChatResponse {
  return {
    conversationId,
    turnId,
    assistantText: null,
    toolCalls: [],
    cartProposal: null,
    status: "error",
    error: message,
    errorCode: code,
    diagnostics
  };
}
