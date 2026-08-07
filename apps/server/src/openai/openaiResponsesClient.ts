import type {
  ChatResponse,
  ModelMealPlanDraft,
  ModelCartProposal,
  SmartCartErrorCode,
  SmartCartToolName,
  ToolCall
} from "@smartcart/contracts";
import {
  getToolInputSchema,
  ModelCartProposalSchema,
  SmartCartToolNameSchema,
  ToolCallSchema
} from "@smartcart/contracts";
import OpenAI from "openai";
import { ZodError, type ZodIssue } from "zod";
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
  mealPlanDraft?: ModelMealPlanDraft | null;
  cartProposal: ModelCartProposal | null;
  terminalMealPlanCallId?: string | null;
  terminalMealPlanResponseId?: string | null;
  terminalProposalCallId?: string | null;
  terminalProposalResponseId?: string | null;
  terminalProposalHasUnansweredFunctionCall?: boolean;
}

export interface ValidatedToolOutputForOpenAI {
  callId: string;
  output: unknown;
}

export interface OpenAiToolSelection {
  allowedToolNames?: readonly SmartCartToolName[];
}

export interface ModelToolArgumentValidationIssue {
  path: string;
  code: string;
  message: string;
}

export class ModelToolArgumentValidationError extends Error {
  public readonly stage = "MODEL_TOOL_ARGUMENT_VALIDATION";
  public readonly responseIdSuffix: string;

  public constructor(
    public readonly toolName: string,
    responseId: string,
    public readonly issues: ModelToolArgumentValidationIssue[],
  ) {
    super(
      `MODEL_TOOL_ARGUMENT_VALIDATION failed for ${toolName}: ${issues
        .map((issue) => `${issue.path || "<root>"}:${issue.code}`)
        .join(", ")
        .slice(0, 220)}`,
    );
    this.name = "ModelToolArgumentValidationError";
    this.responseIdSuffix = responseId.slice(-8);
  }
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
    previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    const response = await this.createResponse(turnId, previousResponseId, [
      {
        role: "user",
        content: [{ type: "input_text", text: message }]
      }
    ], toolSelection);
    return response;
  }

  public async runToolOutputs(
    turnId: string,
    previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    return this.createResponse(
      turnId,
      previousResponseId,
      outputs.map((output) => ({
        type: "function_call_output",
        call_id: output.callId,
        output: JSON.stringify(output.output)
      })),
      toolSelection,
    );
  }

  private async createResponse(
    turnId: string,
    previousResponseId: string | null,
    input: unknown[],
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    const response = await this.responses.create({
      model: this.model,
      instructions: SMARTCART_SYSTEM_PROMPT,
      previous_response_id: previousResponseId ?? undefined,
      tools: filterToolDefinitions(toolSelection.allowedToolNames) as any,
      input
    } as any);

    return this.parseResponse(response, turnId);
  }

  public parseResponse(response: any, turnId: string): ResponsesStepResult {
    const toolCalls: ToolCall[] = [];
    let mealPlanDraft: ModelMealPlanDraft | null = null;
    let cartProposal: ModelCartProposal | null = null;
    let terminalMealPlanCallId: string | null = null;
    let terminalProposalCallId: string | null = null;
    const responseId = typeof response.id === "string" ? response.id : null;
    if (!responseId) {
      throw new Error("OpenAI response did not include a response id.");
    }
    const outputItems = Array.isArray(response.output) ? response.output : [];

    for (const item of outputItems) {
      if (item?.type !== "function_call") {
        continue;
      }
      const parsedToolName = SmartCartToolNameSchema.safeParse(item.name);
      if (!parsedToolName.success) {
        throw new ModelToolArgumentValidationError("unknown", responseId, [
          {
            path: "name",
            code: "invalid_tool_name",
            message: "OpenAI function_call referenced an unknown SmartCart tool.",
          },
        ]);
      }
      const toolName = parsedToolName.data as SmartCartToolName;
      const rawArgs = parseToolArguments(item.arguments, toolName, responseId);
      let args: unknown;
      try {
        args = getToolInputSchema(toolName).parse(rawArgs);
      } catch (error) {
        if (error instanceof ZodError) {
          throw new ModelToolArgumentValidationError(
            toolName,
            responseId,
            sanitizeZodIssues(error.issues),
          );
        }
        throw error;
      }
      if (toolName === "present_cart_proposal") {
        if (typeof item.call_id !== "string" || !item.call_id) {
          throw new Error("OpenAI function_call for present_cart_proposal did not include call_id.");
        }
        cartProposal = ModelCartProposalSchema.parse(args);
        terminalProposalCallId = item.call_id;
        continue;
      }
      if (toolName === "present_meal_plan") {
        if (typeof item.call_id !== "string" || !item.call_id) {
          throw new Error("OpenAI function_call for present_meal_plan did not include call_id.");
        }
        mealPlanDraft = args as ModelMealPlanDraft;
        terminalMealPlanCallId = item.call_id;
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
      mealPlanDraft,
      cartProposal,
      terminalMealPlanCallId,
      terminalMealPlanResponseId: terminalMealPlanCallId ? responseId : null,
      terminalProposalCallId,
      terminalProposalResponseId: terminalProposalCallId ? responseId : null,
      terminalProposalHasUnansweredFunctionCall: terminalProposalCallId !== null
    };
  }
}

function filterToolDefinitions(allowedToolNames?: readonly SmartCartToolName[]) {
  if (!allowedToolNames) {
    return smartCartToolDefinitions;
  }
  const allowed = new Set<string>(allowedToolNames);
  return smartCartToolDefinitions.filter((definition) => allowed.has(definition.name));
}

function parseToolArguments(value: unknown, toolName: string, responseId: string): unknown {
  if (typeof value !== "string") {
    return value ?? {};
  }
  try {
    return JSON.parse(value);
  } catch {
    throw new ModelToolArgumentValidationError(toolName, responseId, [
      {
        path: "<arguments>",
        code: "invalid_json",
        message: "OpenAI function_call arguments were not valid JSON.",
      },
    ]);
  }
}

function sanitizeZodIssues(issues: ZodIssue[]): ModelToolArgumentValidationIssue[] {
  return issues.slice(0, 12).map((issue) => ({
    path: issue.path.map((part) => String(part)).join("."),
    code: issue.code,
    message: issue.message.slice(0, 180),
  }));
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
    mealPlanDraft: null,
    cartProposal: null,
    status: "error",
    error: message,
    errorCode: code,
    diagnostics
  };
}
