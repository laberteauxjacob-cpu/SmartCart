import cors from "@fastify/cors";
import {
  ChatRequestSchema,
  ProposalApprovalRequestSchema,
  type ApprovedCartPlan,
  ApprovedCartPlanSchema,
} from "@smartcart/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import type { SmartCartConfig } from "../config.js";
import { SmartCartAgent } from "../agent/smartCartAgent.js";
import { BACKEND_BUILD_IDENTITY } from "../buildIdentity.js";
import { SMARTCART_TOOL_SCHEMA_REVISION } from "../openai/toolDefinitions.js";
import { validateApprovedCartPlan } from "../security/approval.js";

export async function buildServer(config: SmartCartConfig): Promise<FastifyInstance> {
  const fastify = Fastify({
    logger: {
      level: "info",
      redact: ["OPENAI_API_KEY", "SMARTCART_APPROVAL_SECRET", "approvalSecret", "openAiApiKey"],
    },
  });
  const agent = new SmartCartAgent(config);

  await fastify.register(cors, {
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (config.allowedOrigin && origin !== config.allowedOrigin) {
        callback(new Error("Origin is not allowed."), false);
        return;
      }
      const allowed =
        origin.startsWith("chrome-extension://") ||
        origin.startsWith("http://localhost:") ||
        origin.startsWith("http://127.0.0.1:");
      callback(null, allowed);
    },
  });

  fastify.get("/health", async () => ({
    ok: true,
    model: config.openAiModel,
    openAiConfigured: Boolean(config.openAiApiKey),
    allowedOriginConfigured: Boolean(config.allowedOrigin),
    liveWritesEnabled: config.liveWritesEnabled,
    approvalSecretConfigured: !config.usingDevelopmentApprovalSecret,
    batchSearchConcurrency: config.batchSearchConcurrency,
    toolSchemaRevision: SMARTCART_TOOL_SCHEMA_REVISION,
    buildIdentity: BACKEND_BUILD_IDENTITY,
    usingDevelopmentApprovalSecret: config.usingDevelopmentApprovalSecret,
  }));

  fastify.post("/api/chat", async (request, reply) => {
    const parsed = ChatRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        conversationId: agent.newConversation(),
        turnId: null,
        assistantText: null,
        toolCalls: [],
        cartProposal: null,
        status: "error",
        error: parsed.error.message,
        errorCode: "INVALID_REQUEST",
      });
    }
    return agent.chat(parsed.data);
  });

  fastify.post("/api/proposals/approve", async (request, reply) => {
    const parsed = ProposalApprovalRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    try {
      const approvedPlan = agent.approveProposal(parsed.data.conversationId, parsed.data.proposal);
      return { approvedPlan };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Proposal is not approval eligible.";
      return reply.code(400).send({ error: message.slice(0, 240) });
    }
  });

  fastify.post("/api/plans/validate", async (request, reply) => {
    const parsed = ApprovedCartPlanSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ valid: false, error: parsed.error.message });
    }
    try {
      const plan: ApprovedCartPlan = validateApprovedCartPlan(parsed.data, config.approvalSecret);
      return { valid: true, planId: plan.planId, liveWritesEnabled: config.liveWritesEnabled };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid approval token.";
      return reply.code(400).send({ valid: false, error: message });
    }
  });

  fastify.post("/api/conversations", async () => ({ conversationId: agent.newConversation() }));

  fastify.delete("/api/conversations/:id", async (request) => {
    const params = request.params as { id: string };
    return { deleted: agent.deleteConversation(params.id) };
  });

  return fastify;
}
