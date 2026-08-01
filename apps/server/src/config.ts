import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotEnv } from "dotenv";
import { z } from "zod";

const DEFAULT_OPENAI_MODEL = "gpt-5.6-terra";
const LOCAL_DEV_APPROVAL_SECRET =
  "local-smartcart-development-only-change-before-sharing-or-production";

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const rootEnvPath = resolve(repositoryRoot, ".env");

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const EnvSchema = z.object({
  OPENAI_API_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  OPENAI_MODEL: z.preprocess(blankToUndefined, z.string().min(1).default(DEFAULT_OPENAI_MODEL)),
  SMARTCART_SERVER_PORT: z.coerce.number().int().min(1024).max(65535).default(4317),
  SMARTCART_ALLOWED_ORIGIN: z.preprocess(blankToUndefined, z.string().optional()),
  SMARTCART_APPROVAL_SECRET: z.preprocess(blankToUndefined, z.string().min(32).optional()),
  SMARTCART_LIVE_WRITES_ENABLED: z.preprocess(
    blankToUndefined,
    z.enum(["true", "false"]).default("false"),
  ),
  SMARTCART_BATCH_SEARCH_CONCURRENCY: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(4).default(3),
  ),
  NODE_ENV: z.string().optional(),
});

export interface SmartCartConfig {
  openAiApiKey: string | null;
  openAiModel: string;
  port: number;
  allowedOrigin: string | null;
  approvalSecret: string;
  liveWritesEnabled: boolean;
  batchSearchConcurrency: number;
  usingDevelopmentApprovalSecret: boolean;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): SmartCartConfig {
  loadDotEnv({ path: rootEnvPath, override: false, quiet: true });
  const parsed = EnvSchema.parse(environment);
  const production = parsed.NODE_ENV === "production";
  if (production && !parsed.SMARTCART_APPROVAL_SECRET) {
    throw new Error("SMARTCART_APPROVAL_SECRET is required in production.");
  }

  const approvalSecret = parsed.SMARTCART_APPROVAL_SECRET ?? LOCAL_DEV_APPROVAL_SECRET;
  return {
    openAiApiKey: parsed.OPENAI_API_KEY ?? null,
    openAiModel: parsed.OPENAI_MODEL,
    port: parsed.SMARTCART_SERVER_PORT,
    allowedOrigin: parsed.SMARTCART_ALLOWED_ORIGIN ?? null,
    approvalSecret,
    liveWritesEnabled: parsed.SMARTCART_LIVE_WRITES_ENABLED === "true",
    batchSearchConcurrency: parsed.SMARTCART_BATCH_SEARCH_CONCURRENCY,
    usingDevelopmentApprovalSecret: !parsed.SMARTCART_APPROVAL_SECRET,
  };
}
