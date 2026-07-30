import OpenAI from "openai";
import { loadConfig } from "../config.js";
import { smartCartToolDefinitions } from "./toolDefinitions.js";

const config = loadConfig();

if (!config.openAiApiKey) {
  console.error("OpenAI schema smoke skipped: OPENAI_API_KEY is missing.");
  process.exit(2);
}

const client = new OpenAI({ apiKey: config.openAiApiKey });

try {
  const response = await client.responses.create({
    model: config.openAiModel,
    instructions:
      "Schema smoke test only. Reply with OK. Do not call tools or mention Walmart.",
    input: "Reply with OK if this request is accepted.",
    tools: smartCartToolDefinitions as any,
    tool_choice: "none"
  } as any);

  if (typeof response.id !== "string") {
    throw new Error("OpenAI response did not include an id.");
  }
  console.log("OpenAI schema smoke accepted SmartCart tool schemas.");
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown OpenAI schema smoke error.";
  console.error(`OpenAI schema smoke failed: ${message}`);
  process.exit(1);
}
