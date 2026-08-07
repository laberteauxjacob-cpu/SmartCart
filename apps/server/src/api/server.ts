import cors from "@fastify/cors";
import {
  ChatRequestSchema,
  CartExecutionReportSchema,
  MealPlanApprovalRequestSchema,
  MealPlanCancelRequestSchema,
  MealPlanRegenerateRequestSchema,
  MealPlanSelectionUpdateRequestSchema,
  ProposalApprovalRequestSchema,
  SmartCartApiErrorEnvelopeSchema,
  type ApprovedCartPlan,
  ApprovedCartPlanSchema,
} from "@smartcart/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { SmartCartConfig } from "../config.js";
import { SmartCartAgent } from "../agent/smartCartAgent.js";
import { BACKEND_BUILD_IDENTITY } from "../buildIdentity.js";
import { SMARTCART_TOOL_SCHEMA_REVISION } from "../openai/toolDefinitions.js";
import { validateApprovedCartPlan } from "../security/approval.js";

const BuildIdentityRequestSchema = z
  .object({
    commit: z.string().min(1),
    buildTime: z.string().min(1),
    extensionVersion: z.string().min(1),
    buildMode: z.string().min(1),
  })
  .strict();

const SessionReportRequestSchema = z
  .object({
    conversationId: z.string().uuid().nullable().optional(),
    extensionBuildIdentity: BuildIdentityRequestSchema,
    batchJob: z.unknown().optional(),
    proposalStatus: z
      .enum(["complete", "complete_with_estimates", "incomplete_review_required", "blocked"])
      .nullable()
      .optional(),
    executionStatus: z
      .enum(["created", "assigned", "permission_requested", "running", "completed", "failed", "canceled"])
      .nullable()
      .optional(),
    zeroWriteActions: z.boolean().optional(),
    checkoutInvoked: z.boolean().optional(),
  })
  .strict();

const CatalogCartExecutionIngestRequestSchema = z
  .object({
    conversationId: z.string().uuid().nullable().optional(),
    approvedPlan: ApprovedCartPlanSchema,
    report: CartExecutionReportSchema,
  })
  .strict();

const ProposalDeliveryAckRequestSchema = z
  .object({
    conversationId: z.string().uuid(),
    manifestId: z.string().min(1).max(120),
    proposalHash: z.string().length(64),
  })
  .strict();

function apiErrorEnvelope(
  operation: string,
  code: string,
  userMessage: string,
  retryable: boolean,
) {
  return SmartCartApiErrorEnvelopeSchema.parse({
    ok: false,
    code,
    userMessage,
    retryable,
    operation,
  });
}

function safeMealPlanErrorMessage(operation: string): string {
  switch (operation) {
    case "meal_plan_approval":
      return "SmartCart could not approve that meal plan yet. Review the meal card and try again.";
    case "meal_plan_selection":
      return "SmartCart couldn't save that meal selection, so your previous meal plan was kept.";
    case "meal_plan_regeneration":
      return "Your current meal plan was kept. Choose another replacement or retry.";
    case "meal_plan_cancellation":
      return "SmartCart could not cancel the meal plan. Try again.";
    default:
      return "SmartCart could not complete that action. Try again.";
  }
}

function errorCodeForApi(error: unknown): string {
  if (error instanceof Error && /^[A-Z0-9_]{3,120}$/.test(error.message)) {
    return error.message;
  }
  return "SMARTCART_OPERATION_FAILED";
}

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
        mealPlanDraft: null,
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
      const approvedPlan = await agent.approveProposal(parsed.data.conversationId, parsed.data.proposal);
      return { approvedPlan };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Proposal is not approval eligible.";
      return reply.code(400).send({ error: message.slice(0, 240) });
    }
  });

  fastify.post("/api/meal-plans/approve", async (request, reply) => {
    const parsed = MealPlanApprovalRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_approval", "INVALID_REQUEST", safeMealPlanErrorMessage("meal_plan_approval"), false));
    }
    try {
      return await agent.approveMealPlan(parsed.data);
    } catch (error) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_approval", errorCodeForApi(error), safeMealPlanErrorMessage("meal_plan_approval"), true));
    }
  });

  fastify.post("/api/meal-plans/selections", async (request, reply) => {
    const parsed = MealPlanSelectionUpdateRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_selection", "INVALID_REQUEST", safeMealPlanErrorMessage("meal_plan_selection"), false));
    }
    try {
      return await agent.updateMealPlanSelections(parsed.data);
    } catch (error) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_selection", errorCodeForApi(error), safeMealPlanErrorMessage("meal_plan_selection"), true));
    }
  });

  fastify.post("/api/meal-plans/regenerate", async (request, reply) => {
    const parsed = MealPlanRegenerateRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_regeneration", "INVALID_REQUEST", safeMealPlanErrorMessage("meal_plan_regeneration"), false));
    }
    try {
      return await agent.regenerateMealPlan(parsed.data);
    } catch (error) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_regeneration", errorCodeForApi(error), safeMealPlanErrorMessage("meal_plan_regeneration"), true));
    }
  });

  fastify.post("/api/meal-plans/cancel", async (request, reply) => {
    const parsed = MealPlanCancelRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_cancellation", "INVALID_REQUEST", safeMealPlanErrorMessage("meal_plan_cancellation"), false));
    }
    try {
      return await agent.cancelMealPlan(parsed.data);
    } catch (error) {
      return reply
        .code(400)
        .send(apiErrorEnvelope("meal_plan_cancellation", errorCodeForApi(error), safeMealPlanErrorMessage("meal_plan_cancellation"), true));
    }
  });

  fastify.post("/api/proposals/delivery-ack", async (request, reply) => {
    const parsed = ProposalDeliveryAckRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    try {
      return agent.acknowledgeProposalDelivery(parsed.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Proposal delivery was not acknowledged.";
      return reply.code(400).send({ error: message.slice(0, 240) });
    }
  });

  fastify.post("/api/catalog/cart-execution-report", async (request, reply) => {
    const parsed = CatalogCartExecutionIngestRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    try {
      return agent.ingestCartExecutionReport({
        conversationId: parsed.data.conversationId ?? null,
        approvedPlan: parsed.data.approvedPlan,
        report: parsed.data.report,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Cart execution report was not accepted.";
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

  fastify.post("/api/session-report", async (request, reply) => {
    const parsed = SessionReportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    return agent.createSessionReport({
      conversationId: parsed.data.conversationId ?? null,
      extensionBuildIdentity: parsed.data.extensionBuildIdentity,
      backendBuildIdentity: BACKEND_BUILD_IDENTITY,
      batchJob: parsed.data.batchJob,
      proposalStatus: parsed.data.proposalStatus ?? null,
      executionStatus: parsed.data.executionStatus ?? null,
      zeroWriteActions: parsed.data.zeroWriteActions ?? true,
      checkoutInvoked: parsed.data.checkoutInvoked ?? false,
    });
  });

  fastify.post("/api/conversations", async () => ({ conversationId: agent.newConversation() }));

  fastify.delete("/api/conversations/:id", async (request) => {
    const params = request.params as { id: string };
    return { deleted: agent.deleteConversation(params.id) };
  });

  return fastify;
}
