import OpenAI from "openai";
import { loadConfig } from "../config.js";

const config = loadConfig();

if (!config.openAiApiKey) {
  console.error("OpenAI tool-loop smoke skipped: OPENAI_API_KEY is missing.");
  process.exit(2);
}

const client = new OpenAI({ apiKey: config.openAiApiKey });
const tools = [
  {
    type: "function",
    name: "get_test_value",
    description: "Return a harmless deterministic local smoke-test value.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        label: {
          type: "string",
          minLength: 1,
          maxLength: 40
        }
      },
      required: ["label"],
      additionalProperties: false
    }
  }
] as const;

try {
  const first = await client.responses.create({
    model: config.openAiModel,
    instructions:
      "Tool-loop smoke test only. Call get_test_value exactly once with label 'smartcart'. Do not mention Walmart.",
    input: "Call get_test_value now, then wait for the local tool output.",
    tools: tools as any,
    tool_choice: { type: "function", name: "get_test_value" }
  } as any);

  const firstOutput = Array.isArray(first.output) ? first.output : [];
  const functionCall = firstOutput.find(
    (item: any) => item?.type === "function_call" && item.name === "get_test_value"
  ) as any;

  if (!functionCall || typeof functionCall.call_id !== "string") {
    throw new Error("The model did not emit a get_test_value function_call with call_id.");
  }

  const args =
    typeof functionCall.arguments === "string"
      ? JSON.parse(functionCall.arguments)
      : functionCall.arguments ?? {};
  const localResult = {
    label: String(args.label ?? "smartcart"),
    value: "smartcart-tool-loop-ok"
  };

  const second = await client.responses.create({
    model: config.openAiModel,
    instructions:
      "Tool-loop smoke test only. Use the local tool output to reply with a short success message.",
    previous_response_id: first.id,
    input: [
      {
        type: "function_call_output",
        call_id: functionCall.call_id,
        output: JSON.stringify(localResult)
      }
    ],
    tools: tools as any,
    tool_choice: "none"
  } as any);

  const secondOutput = Array.isArray(second.output) ? second.output : [];
  const repeatedCall = secondOutput.find((item: any) => item?.type === "function_call");
  if (repeatedCall) {
    throw new Error("The model emitted another function_call after the local smoke output.");
  }
  if (typeof second.output_text !== "string" || !second.output_text.trim()) {
    throw new Error("The model did not produce a final assistant response.");
  }
  if (
    typeof (second as any).previous_response_id === "string" &&
    (second as any).previous_response_id !== first.id
  ) {
    throw new Error("The final response did not preserve the expected previous_response_id.");
  }

  const reasoningItemCount = firstOutput.filter((item: any) => item?.type === "reasoning").length;
  console.log(
    `OpenAI tool-loop smoke passed. call=${functionCall.call_id.slice(-8)} previous=${first.id.slice(
      -8
    )} reasoningItems=${reasoningItemCount}`
  );
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown OpenAI tool-loop smoke error.";
  console.error(`OpenAI tool-loop smoke failed: ${message}`);
  process.exit(1);
}
