import "dotenv/config";
import { z } from "zod";

const DEFAULT_OPENAI_MODEL = "gpt-5.6-terra";
const LOCAL_DEV_APPROVAL_SECRET =
  "local-smartcart-development-only-change-before-sharing-or-production";

const EnvSchema = z.object({
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_MODEL: z.string().min(1).default(DEFAULT_OPENAI_MODEL),
  SMARTCART_SERVER_PORT: z.coerce.number().int().min(1024).max(65535).default(4317),
  SMARTCART_ALLOWED_ORIGIN: z.string().optional(),
  SMARTCART_APPROVAL_SECRET: z.string().min(32).optional(),
  NODE_ENV: z.string().optional()
});

export interface SmartCartConfig {
  openAiApiKey: string | null;
  openAiModel: string;
  port: number;
  allowedOrigin: string | null;
  approvalSecret: string;
  usingDevelopmentApprovalSecret: boolean;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): SmartCartConfig {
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
    usingDevelopmentApprovalSecret: !parsed.SMARTCART_APPROVAL_SECRET,
  };
}
