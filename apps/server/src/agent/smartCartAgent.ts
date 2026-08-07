import type {
  ChatRequest,
  ChatResponse,
  BatchSearchWalmartProductsOutput,
  MealPlanDraft,
  MealPlanItem,
  ModelMealPlanDraft,
  SmartCartErrorCode,
  SmartCartToolName,
  ToolCall,
  ToolOutput,
  WalmartStoreSnapshot,
} from "@smartcart/contracts";
import {
  BatchSearchWalmartProductsInputSchema,
  BatchSearchWalmartProductsOutputSchema,
  ApprovedCartPlanSchema,
  CartExecutionReportSchema,
  CartProposalSchema,
  canonicalMealPlanContent,
  MealPlanApprovalRequestSchema,
  MealPlanApprovalResponseSchema,
  MealPlanCancelRequestSchema,
  MealPlanCancelResponseSchema,
  MealPlanDraftSchema,
  MealPlanItemSchema,
  MealPlanRegenerateRequestSchema,
  MealPlanRegenerateResponseSchema,
  MealPlanSelectionUpdateRequestSchema,
  MealPlanSelectionUpdateResponseSchema,
  assertCurrentWriterEligibleProposal,
  evaluateCurrentWriterEligibility,
  GetVisibleProductCandidatesOutputSchema,
  ModelRevalidateWalmartCandidatesInputSchema,
  ModelRecipeManifestInputSchema,
  RecipeManifestOutputSchema,
  RetailerContextSchema,
  RevalidateWalmartCandidatesInputSchema,
  RevalidateWalmartCandidatesOutputSchema,
  SearchStatusSchema,
  getToolOutputSchema,
  parseBatchSearchExecutionInput,
  toCanonicalBatchSearchInput,
} from "@smartcart/contracts";
import { ZodError } from "zod";
import {
  RecipeCatalogResolutionSummarySchema,
  calculateRecipeManifest,
  canonicalIngredientId,
  type RecipeAuditIssue,
  type RecipeManifestInput,
  type RecipeManifestOutput,
} from "@smartcart/recipe-core";
import {
  createSanitizedSessionReport,
  type SanitizedSessionReport,
  type SessionReportInput,
} from "@smartcart/platform-core";
import type { SmartCartConfig } from "../config.js";
import {
  catalogCandidateToProductCandidate,
  createCatalogResolutionService,
  type CatalogResolutionService,
  type RecipeCatalogResolutionResult,
} from "../catalog/catalogResolutionService.js";
import { createApprovedCartPlan, validateApprovedCartPlan } from "../security/approval.js";
import {
  cloneChatResponse,
  ConversationStore,
  expandRecipeManifestBatchSearchInput,
  expandRecipeManifestRevalidationInput,
  hashStructuredValue,
  makeToolOutputBatchKey,
  recordBatchSearchJobOutput,
  recordCatalogCandidateCoverage,
  recordCatalogResolutionState,
  recordRecipeManifestRevalidation,
  recordRecipeManifestBatchSearch,
  recordRecipeManifestOutput,
  recordResponseHistory,
  recordShoppingJobPhase,
  registerCandidate,
  recordConfirmedStoreContext,
  recordConfirmedStoreSnapshot,
  stableStringify,
  startConversationTurn,
  toPendingToolCall,
  toToolCall,
  type AuthoritativeContinuationContext,
  type ConversationSession,
  type MealPlanRevisionTransactionState,
  type PendingToolCall,
  type ProposalOrigin,
  type ProposalRevisionTransactionState,
  type WorkflowOrchestrationDiagnostics,
} from "../sessions/conversationStore.js";
import {
  makeErrorChatResponse,
  ModelToolArgumentValidationError,
  OpenAiResponsesClient,
  type OpenAiToolSelection,
  type ResponsesStepResult,
  type ValidatedToolOutputForOpenAI,
} from "../openai/openaiResponsesClient.js";
import {
  buildCatalogBackedRecipeProposal,
  resolveEditableCartProposal,
  resolveModelCartProposal,
} from "./proposalResolver.js";
import { normalizeModelRecipeManifestInput } from "./recipeManifestNormalizer.js";

const LOST_TOOL_STATE_MESSAGE =
  "SmartCart lost track of the current verification step. No cart changes were made. Start a new conversation and try again.";

const CONVERSATION_EXPIRED_MESSAGE =
  "SmartCart was restarted. Start a new conversation and try again.";

const OPENAI_REQUEST_FAILED_MESSAGE =
  "SmartCart could not complete the model request. No cart changes were made. Try again.";

const PROPOSAL_UPDATE_FAILED_MESSAGE =
  "SmartCart couldn't update the proposal, so your previous proposal was kept. Try the change again.";

const TOOL_OUTPUT_ACCEPTANCE_FAILED_MESSAGE =
  "SmartCart could not accept the completed Walmart search output. The saved batch result is still available to retry. No cart changes were made.";

const MEAL_PLAN_APPROVAL_REQUIRED_MESSAGE =
  "SmartCart needs your meal-plan approval before calculating quantities or starting Walmart product discovery. No Walmart actions were made.";

const MEAL_PLAN_REGENERATION_KEPT_MESSAGE =
  "Your current meal plan was kept. Choose another replacement or retry.";

const SHOPPING_TOOL_NAMES_REQUIRING_MEAL_APPROVAL = new Set<string>([
  "calculate_recipe_manifest",
  "get_walmart_context",
  "revalidate_walmart_candidates",
  "batch_search_walmart_products",
  "search_walmart_products",
  "get_visible_product_candidates",
  "get_current_cart_snapshot",
  "present_cart_proposal",
]);

const ALL_MODEL_TOOL_NAMES = [
  "get_walmart_context",
  "present_meal_plan",
  "calculate_recipe_manifest",
  "search_walmart_products",
  "get_visible_product_candidates",
  "batch_search_walmart_products",
  "revalidate_walmart_candidates",
  "get_current_cart_snapshot",
  "present_cart_proposal",
] as const satisfies readonly SmartCartToolName[];

const MEAL_PLAN_DRAFT_TOOL_NAMES = ["present_meal_plan"] as const satisfies readonly SmartCartToolName[];
const MANIFEST_ONLY_TOOL_NAMES = ["calculate_recipe_manifest"] as const satisfies readonly SmartCartToolName[];
const RECIPE_SHOPPING_TOOL_NAMES = [
  "get_walmart_context",
  "search_walmart_products",
  "get_visible_product_candidates",
  "batch_search_walmart_products",
  "revalidate_walmart_candidates",
  "get_current_cart_snapshot",
  "present_cart_proposal",
] as const satisfies readonly SmartCartToolName[];

const MANIFEST_REPAIR_ATTEMPT_LIMIT = 2;
const BROAD_SEARCH_TRANCHE_SIZE = 10;
const APPROVED_PLAN_BROAD_SEARCH_MAX = 25;

export type SmartCartWorkflowPhase =
  | "meal_plan_drafting"
  | "approved_manifest_required"
  | "manifest_shopping_resolution"
  | "direct_or_general";

export type SmartCartToolOperationContext =
  | "user_message"
  | "tool_outputs"
  | "meal_plan_regeneration";

type ManifestLifecycleStatus = WorkflowOrchestrationDiagnostics["manifestLifecycleStatus"];

interface ApprovedPantryState {
  labels: string[];
  pantryItems: RecipeManifestInput["pantryInventory"];
  customIngredients: RecipeManifestInput["customIngredients"];
  canonicalMappings: string[];
  excludedRequirementLabels: string[];
  unmatchedLabels: string[];
  conflicts: string[];
}

interface ApprovedMealSemanticCheck {
  idMatch: boolean;
  semanticMatch: boolean;
  missingApprovedIngredientLabels: string[];
  transformedApprovedIngredientMappings: string[];
  unexpectedManifestIngredientLabels: string[];
  manifestMealIds: string[];
}

interface PantryReconciliationCheck {
  passed: boolean;
  excludedRequirementLabels: string[];
  conflicts: string[];
}

interface ManifestReadinessEvaluation {
  lifecycleStatus: ManifestLifecycleStatus;
  shoppingReady: boolean;
  objectCreated: boolean;
  schemaValid: boolean;
  auditPassed: boolean;
  approvedPlanSemanticsPassed: boolean;
  pantryReconciliationPassed: boolean;
  blockingAuditIssues: RecipeAuditIssue[];
  semantic: ApprovedMealSemanticCheck;
  pantry: PantryReconciliationCheck;
  pantryState: ApprovedPantryState;
  repairable: boolean;
}

export interface SmartCartResponsesClient {
  runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
    toolSelection?: OpenAiToolSelection,
  ): Promise<ResponsesStepResult>;
  runToolOutputs(
    turnId: string,
    previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
    toolSelection?: OpenAiToolSelection,
  ): Promise<ResponsesStepResult>;
}

export interface SmartCartAgentDependencies {
  conversationStore?: ConversationStore;
  responsesClientFactory?: () => SmartCartResponsesClient;
  catalogResolutionService?: CatalogResolutionService;
}

export function getWorkflowPhaseForSession(session: ConversationSession): SmartCartWorkflowPhase {
  if (session.mealPlanApprovalRequired && session.mealPlan?.status !== "approved") {
    return "meal_plan_drafting";
  }
  if (session.mealPlan?.status === "approved" && !session.recipeManifest) {
    return "approved_manifest_required";
  }
  if (session.mealPlan?.status === "approved" && session.recipeManifest) {
    return "manifest_shopping_resolution";
  }
  return "direct_or_general";
}

export function getAllowedToolsForSession(
  session: ConversationSession,
  operationContext: SmartCartToolOperationContext = "user_message",
): SmartCartToolName[] {
  if (operationContext === "meal_plan_regeneration") {
    return [...MEAL_PLAN_DRAFT_TOOL_NAMES];
  }
  const phase = getWorkflowPhaseForSession(session);
  if (phase === "meal_plan_drafting") {
    return [...MEAL_PLAN_DRAFT_TOOL_NAMES];
  }
  if (phase === "approved_manifest_required") {
    return [...MANIFEST_ONLY_TOOL_NAMES];
  }
  if (phase === "manifest_shopping_resolution") {
    return [...RECIPE_SHOPPING_TOOL_NAMES];
  }
  return [...ALL_MODEL_TOOL_NAMES];
}

interface AcceptedToolOutput {
  pending: PendingToolCall;
  request: ToolOutput;
  validatedOutput: unknown;
  normalizedOutput: string;
  outputHash: string;
}

interface ToolOutputValidation {
  previousResponseId: string;
  acceptedOutputs: AcceptedToolOutput[];
  openAiOutputs: ValidatedToolOutputForOpenAI[];
}

class ToolOutputAcceptanceError extends Error {
  constructor(
    message: string,
    readonly diagnostics: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ToolOutputAcceptanceError";
  }
}

export class SmartCartAgent {
  private readonly conversations: ConversationStore;
  private readonly responsesClientFactory: () => SmartCartResponsesClient;
  private readonly catalogResolutionService: CatalogResolutionService;

  public constructor(
    private readonly config: SmartCartConfig,
    dependencies: SmartCartAgentDependencies = {},
  ) {
    this.conversations = dependencies.conversationStore ?? new ConversationStore();
    this.catalogResolutionService =
      dependencies.catalogResolutionService ?? createCatalogResolutionService();
    this.responsesClientFactory =
      dependencies.responsesClientFactory ??
      (() => {
        if (!this.config.openAiApiKey) {
          throw new Error("OPENAI_API_KEY is not configured.");
        }
        return new OpenAiResponsesClient({
          apiKey: this.config.openAiApiKey,
          model: this.config.openAiModel,
        });
      });
  }

  private toolSelectionFor(
    session: ConversationSession,
    operationContext: SmartCartToolOperationContext = "user_message",
  ): OpenAiToolSelection {
    return { allowedToolNames: getAllowedToolsForSession(session, operationContext) };
  }

  private updateWorkflowDiagnostics(
    session: ConversationSession,
    patch: Partial<WorkflowOrchestrationDiagnostics>,
  ): WorkflowOrchestrationDiagnostics {
    const timestamp = new Date().toISOString();
    const existing = session.workflowDiagnostics;
    const state: WorkflowOrchestrationDiagnostics = {
      workflowPhase: getWorkflowPhaseForSession(session),
      mixedPhaseStepDetected: false,
      mixedPhaseRecoveryAttempts: 0,
      mixedPhaseRecoverySucceeded: false,
      deferredToolNames: [],
      manifestBuildAttempts: 0,
      manifestRepairAttempts: 0,
      manifestBuildSucceeded: false,
      manifestLifecycleStatus: "not_started",
      manifestObjectCreated: false,
      manifestSchemaValid: false,
      manifestAuditPassed: false,
      approvedPlanSemanticsPassed: false,
      pantryReconciliationPassed: false,
      manifestShoppingReady: false,
      blockingAuditIssueCodes: [],
      blockingAuditIssuePaths: [],
      blockingRecipeIds: [],
      blockingIngredientIds: [],
      approvedMealIdMatch: null,
      approvedMealSemanticMatch: null,
      missingApprovedIngredientLabels: [],
      transformedApprovedIngredientMappings: [],
      unexpectedManifestIngredientLabels: [],
      pantryInputLabels: [],
      pantryCanonicalMappings: [],
      pantryExcludedRequirementLabels: [],
      pantryUnmatchedLabels: [],
      pantryConflicts: [],
      broadSearchRequiredCount: 0,
      broadSearchTrancheSizes: [],
      broadSearchRemainingCount: 0,
      shoppingPhaseRecoveryAttempts: 0,
      shoppingPhaseRecoverySucceeded: false,
      manifestRepairSucceeded: false,
      lastRecoverableCode: null,
      selectionSyncSource: null,
      updatedAt: timestamp,
    };
    session.workflowDiagnostics = {
      ...state,
      ...existing,
      ...patch,
      workflowPhase: patch.workflowPhase ?? getWorkflowPhaseForSession(session),
      deferredToolNames: patch.deferredToolNames
        ? uniqueSorted(patch.deferredToolNames)
        : existing?.deferredToolNames ?? state.deferredToolNames,
      blockingAuditIssueCodes: patch.blockingAuditIssueCodes
        ? uniqueSorted(patch.blockingAuditIssueCodes)
        : existing?.blockingAuditIssueCodes ?? state.blockingAuditIssueCodes,
      blockingAuditIssuePaths: patch.blockingAuditIssuePaths
        ? uniqueSorted(patch.blockingAuditIssuePaths)
        : existing?.blockingAuditIssuePaths ?? state.blockingAuditIssuePaths,
      blockingRecipeIds: patch.blockingRecipeIds
        ? uniqueSorted(patch.blockingRecipeIds)
        : existing?.blockingRecipeIds ?? state.blockingRecipeIds,
      blockingIngredientIds: patch.blockingIngredientIds
        ? uniqueSorted(patch.blockingIngredientIds)
        : existing?.blockingIngredientIds ?? state.blockingIngredientIds,
      missingApprovedIngredientLabels: patch.missingApprovedIngredientLabels
        ? uniqueSorted(patch.missingApprovedIngredientLabels)
        : existing?.missingApprovedIngredientLabels ?? state.missingApprovedIngredientLabels,
      transformedApprovedIngredientMappings: patch.transformedApprovedIngredientMappings
        ? uniqueSorted(patch.transformedApprovedIngredientMappings)
        : existing?.transformedApprovedIngredientMappings ?? state.transformedApprovedIngredientMappings,
      unexpectedManifestIngredientLabels: patch.unexpectedManifestIngredientLabels
        ? uniqueSorted(patch.unexpectedManifestIngredientLabels)
        : existing?.unexpectedManifestIngredientLabels ?? state.unexpectedManifestIngredientLabels,
      pantryInputLabels: patch.pantryInputLabels
        ? uniqueSorted(patch.pantryInputLabels)
        : existing?.pantryInputLabels ?? state.pantryInputLabels,
      pantryCanonicalMappings: patch.pantryCanonicalMappings
        ? uniqueSorted(patch.pantryCanonicalMappings)
        : existing?.pantryCanonicalMappings ?? state.pantryCanonicalMappings,
      pantryExcludedRequirementLabels: patch.pantryExcludedRequirementLabels
        ? uniqueSorted(patch.pantryExcludedRequirementLabels)
        : existing?.pantryExcludedRequirementLabels ?? state.pantryExcludedRequirementLabels,
      pantryUnmatchedLabels: patch.pantryUnmatchedLabels
        ? uniqueSorted(patch.pantryUnmatchedLabels)
        : existing?.pantryUnmatchedLabels ?? state.pantryUnmatchedLabels,
      pantryConflicts: patch.pantryConflicts
        ? uniqueSorted(patch.pantryConflicts)
        : existing?.pantryConflicts ?? state.pantryConflicts,
      broadSearchTrancheSizes: patch.broadSearchTrancheSizes
        ? [...patch.broadSearchTrancheSizes]
        : existing?.broadSearchTrancheSizes ?? state.broadSearchTrancheSizes,
      updatedAt: timestamp,
    };
    return session.workflowDiagnostics;
  }

  public async chat(request: ChatRequest): Promise<ChatResponse> {
    if (request.message?.trim() && request.toolOutputs.length > 0) {
      const session = this.conversations.get(request.conversationId) ?? this.conversations.create();
      return makeErrorChatResponse(
        session.id,
        "Send either a user message or tool outputs, not both.",
        "INVALID_REQUEST",
        this.makeDiagnostics(session, "INVALID_REQUEST"),
      );
    }

    if (request.toolOutputs.length > 0) {
      return this.chatWithToolOutputs(request);
    }

    return this.chatWithUserMessage(request);
  }

  private async chatWithUserMessage(request: ChatRequest): Promise<ChatResponse> {
    const lockId = request.conversationId ?? "new-conversation";
    return this.conversations.withConversationLock(lockId, async () => {
      const session = this.conversations.get(request.conversationId) ?? this.conversations.create();
      const message = request.message?.trim() ?? "";

      if (!message) {
        return makeErrorChatResponse(
          session.id,
          "A message is required.",
          "INVALID_REQUEST",
          this.makeDiagnostics(session, "INVALID_REQUEST"),
        );
      }

      if (session.status === "running" || session.status === "waiting_for_tools") {
        return makeErrorChatResponse(
          session.id,
          "SmartCart is still waiting for the current verification step to finish.",
          "TURN_IN_PROGRESS",
          this.makeDiagnostics(session, "TURN_IN_PROGRESS"),
          session.activeTurnId,
        );
      }

      if (!this.config.openAiApiKey) {
        return this.missingApiKeyResponse(session);
      }

      const mealPlanIntent = classifyMealPlanIntent(message);
      if (mealPlanIntent.requiresApproval) {
        if (mealPlanIntent.explicitSkip) {
          this.recordImplicitApprovedMealPlan(session, message);
          session.mealPlanApprovalRequired = false;
        } else if (session.mealPlan?.status !== "approved") {
          session.mealPlanApprovalRequired = true;
          session.mealPlan = session.mealPlan
            ? { ...session.mealPlan, status: "revising", updatedAt: new Date().toISOString() }
            : null;
        }
      }

      const turnId = startConversationTurn(session);
      const detachedLineage = isDetachedModelLineage(session.modelLineageStatus);
      const messageForModel = messageWithSessionAuthority(
        message,
        detachedLineage,
        session,
      );
      const previousResponseId = detachedLineage ? null : session.lastOpenAIResponseId;
      if (session.activeProposalHash || session.recipeProposalFinalization?.proposalCreated) {
        if (session.activeProposalHash) {
          session.activeProposalLifecycle = "finalizing";
        }
        this.updateProposalRevisionTransaction(session, {
          status: "started",
          priorProposalHash: session.activeProposalHash,
          manifestRevisionAttempted: true,
          errorStage: null,
          errorCode: null,
        });
        this.updateRecipeFinalizationState(session, {
          proposalRevisionStatus: "updating",
          priorProposalPreserved: true,
          manifestRevisionAttempted: true,
          followUpPreviousResponseIdUsed: previousResponseId !== null,
          followUpErrorStage: null,
          followUpErrorCode: null,
          lastStage: "PROPOSAL_REVISION_STARTED",
        });
      } else if (
        session.mealPlan &&
        session.mealPlan.status !== "approved" &&
        session.mealPlan.status !== "superseded" &&
        session.mealPlan.draft.meals.some((meal) => meal.selectionStatus === "replace")
      ) {
        this.updateMealPlanRevisionTransaction(session, {
          status: "regenerating",
          planId: session.mealPlan.planId,
          priorPlanHash: session.mealPlan.planHash,
          currentPlanHash: session.mealPlan.planHash,
          priorPlanVersion: session.mealPlan.version,
          currentPlanVersion: session.mealPlan.version,
          selectedKeepMealIds: session.mealPlan.draft.meals
            .filter((meal) => meal.selectionStatus === "keep")
            .map((meal) => meal.mealId),
          selectedReplaceMealIds: session.mealPlan.draft.meals
            .filter((meal) => meal.selectionStatus === "replace")
            .map((meal) => meal.mealId),
          selectedRemoveMealIds: session.mealPlan.draft.meals
            .filter((meal) => meal.selectionStatus === "remove")
            .map((meal) => meal.mealId),
          mealPlanRevisionAttempted: true,
          mealPlanRevisionSucceeded: false,
          approvalBlockedReason: null,
        });
      }
      this.conversations.update(session);

      try {
        const result = await this.responsesClientFactory().runUserMessage(
          turnId,
          messageForModel,
          previousResponseId,
          this.toolSelectionFor(session, "user_message"),
        );
        return await this.applyOpenAiResult(session, turnId, result);
      } catch (error) {
        return this.openAiFailureResponse(session, error, turnId);
      }
    });
  }

  private async chatWithToolOutputs(request: ChatRequest): Promise<ChatResponse> {
    if (!request.conversationId) {
      return this.expiredConversationResponse(
        request.conversationId,
        request.toolOutputs[0] ?? null,
      );
    }

    const existing = this.conversations.get(request.conversationId);
    if (!existing) {
      return this.expiredConversationResponse(
        request.conversationId,
        request.toolOutputs[0] ?? null,
      );
    }

    return this.conversations.withConversationLock(existing.id, async () => {
      const session = this.conversations.get(existing.id);
      if (!session) {
        return this.expiredConversationResponse(
          request.conversationId,
          request.toolOutputs[0] ?? null,
        );
      }

      if (!this.config.openAiApiKey) {
        return this.missingApiKeyResponse(session);
      }

      const batchKey = makeToolOutputBatchKey(request.toolOutputs);
      const cachedResponse = session.processedToolOutputBatches.get(batchKey);
      if (cachedResponse) {
        return cloneChatResponse(cachedResponse);
      }

      const conflict = this.findProcessedOutputConflict(session, request.toolOutputs);
      if (conflict) {
        return makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "TOOL_OUTPUT_CONFLICT",
          this.makeDiagnostics(session, "TOOL_OUTPUT_CONFLICT", conflict),
          session.activeTurnId,
        );
      }

      const validation = this.validateToolOutputs(session, request.toolOutputs);
      if ("response" in validation) {
        return validation.response;
      }

      let toolOutputsRecorded = false;
      const hasTargetedRevalidationOutput = validation.acceptedOutputs.some(
        (accepted) => accepted.pending.toolName === "revalidate_walmart_candidates",
      );
      try {
        await this.recordAcceptedToolOutputs(session, validation.acceptedOutputs);
        toolOutputsRecorded = true;
        if (session.mealPlan?.approvalMode === "meal_plan_card") {
          const scheduledResponse = await this.tryScheduleRecipeShoppingStep(
            session,
            session.activeTurnId,
            "TOOL_OUTPUT_ACCEPTED",
          );
          if (scheduledResponse) {
            session.processedToolOutputBatches.set(batchKey, cloneChatResponse(scheduledResponse));
            this.conversations.update(session);
            return scheduledResponse;
          }
        }
        if (hasTargetedRevalidationOutput) {
          const deterministicResponse = this.tryCreateDeterministicRecipeProposalResponse(session);
          if (deterministicResponse) {
            session.processedToolOutputBatches.set(batchKey, cloneChatResponse(deterministicResponse));
            this.conversations.update(session);
            return deterministicResponse;
          }
        }
        session.status = "running";
        this.updateRecipeFinalizationState(session, {
          modelContinuationAttempted: true,
          openAiRequestAttempted: true,
          lastStage: "MODEL_CONTINUATION",
        });
        this.conversations.update(session);
        const result = await this.responsesClientFactory().runToolOutputs(
          session.activeTurnId!,
          validation.previousResponseId,
          validation.openAiOutputs,
          this.toolSelectionFor(session, "tool_outputs"),
        );
        this.updateRecipeFinalizationState(session, {
          modelContinuationSucceeded: true,
          openAiRequestSucceeded: true,
          openAiResponseParsed: true,
          responseIdSuffix: idSuffix(result.responseId),
          lastStage: "MODEL_CONTINUATION_COMPLETE",
        });
        const response = await this.applyOpenAiResult(session, session.activeTurnId!, result);
        session.processedToolOutputBatches.set(batchKey, cloneChatResponse(response));
        this.conversations.update(session);
        return response;
      } catch (error) {
        if (!toolOutputsRecorded) {
          const response = this.toolOutputAcceptanceFailureResponse(
            session,
            error,
            request.toolOutputs[0] ?? null,
          );
          this.conversations.update(session);
          return response;
        }
        if (hasTargetedRevalidationOutput) {
          const deterministicResponse = this.tryCreateDeterministicRecipeProposalResponse(session, error);
          if (deterministicResponse) {
            session.processedToolOutputBatches.set(batchKey, cloneChatResponse(deterministicResponse));
            this.conversations.update(session);
            return deterministicResponse;
          }
        }
        const response = this.openAiFailureResponse(session, error, session.activeTurnId);
        session.processedToolOutputBatches.set(batchKey, cloneChatResponse(response));
        this.conversations.update(session);
        return response;
      }
    });
  }

  private missingApiKeyResponse(session: ConversationSession): ChatResponse {
    return makeErrorChatResponse(
      session.id,
      "OPENAI_API_KEY is not configured. Add it to .env, restart the local server, and try again.",
      "OPENAI_API_KEY_MISSING",
      this.makeDiagnostics(session, "OPENAI_API_KEY_MISSING"),
      session.activeTurnId,
    );
  }

  private expiredConversationResponse(
    staleConversationId: string | undefined,
    output: ToolOutput | null,
  ): ChatResponse {
    const replacement = this.conversations.create();
    return makeErrorChatResponse(
      replacement.id,
      CONVERSATION_EXPIRED_MESSAGE,
      "CONVERSATION_EXPIRED",
      {
        code: "CONVERSATION_EXPIRED",
        conversationIdSuffix: idSuffix(staleConversationId),
        turnIdSuffix: idSuffix(output?.turnId),
        callIdSuffix: idSuffix(output?.callId),
        toolName: output?.toolName ?? null,
        currentState: "expired",
        expectedPendingCallCount: 0,
      },
    );
  }

  private openAiFailureResponse(
    session: ConversationSession,
    error: unknown,
    turnId: string | null,
  ): ChatResponse {
    session.status = "error";
    this.conversations.update(session);
    const technicalMessage =
      error instanceof Error ? sanitizeDiagnosticMessage(error.message) : "Unknown error";
    const proposalRevisionStatus =
      session.recipeProposalFinalization?.proposalRevisionStatus === "updating"
        ? "update_failed"
        : (session.recipeProposalFinalization?.proposalRevisionStatus ?? "idle");
    if (session.activeProposalHash) {
      session.activeProposalLifecycle = "proposal_update_failed";
      this.updateProposalRevisionTransaction(session, {
        status: "failed",
        completedAt: new Date().toISOString(),
        errorStage: "MODEL_CONTINUATION_FAILED",
        errorCode: "OPENAI_REQUEST_FAILED",
      });
    }
    if (session.mealPlanRevisionTransaction?.status === "regenerating") {
      this.updateMealPlanRevisionTransaction(session, {
        status: "update_failed",
        mealPlanRevisionAttempted: true,
        mealPlanRevisionSucceeded: false,
        completedAt: new Date().toISOString(),
        approvalBlockedReason: "MEAL_PLAN_REGENERATION_FAILED",
      });
    }
    this.updateRecipeFinalizationState(session, {
      lastStage: "MODEL_CONTINUATION_FAILED",
      lastErrorCode: "OPENAI_REQUEST_FAILED",
      sanitizedTechnicalMessage: technicalMessage,
      proposalRevisionStatus,
      priorProposalPreserved: Boolean(session.activeProposalHash),
      followUpErrorStage: "MODEL_CONTINUATION_FAILED",
      followUpErrorCode: "OPENAI_REQUEST_FAILED",
    });
    const modelToolDiagnostics =
      error instanceof ModelToolArgumentValidationError
        ? {
            stage: error.stage,
            toolName: error.toolName,
            responseIdSuffix: error.responseIdSuffix,
            issueCodes: error.issues.map((issue) => issue.code),
            issuePaths: error.issues.map((issue) => issue.path),
          }
        : {};
    return makeErrorChatResponse(
      session.id,
      session.activeProposalHash ? PROPOSAL_UPDATE_FAILED_MESSAGE : OPENAI_REQUEST_FAILED_MESSAGE,
      "OPENAI_REQUEST_FAILED",
      {
        ...this.makeDiagnostics(session, "OPENAI_REQUEST_FAILED"),
        ...modelToolDiagnostics,
        technicalMessage,
      },
      turnId,
    );
  }

  private toolOutputAcceptanceFailureResponse(
    session: ConversationSession,
    error: unknown,
    output: ToolOutput | null,
  ): ChatResponse {
    const technicalMessage =
      error instanceof Error ? sanitizeDiagnosticMessage(error.message) : "Unknown error";
    const diagnostics =
      error instanceof ToolOutputAcceptanceError
        ? error.diagnostics
        : {
            ...this.makeDiagnostics(session, "INVALID_TOOL_OUTPUT", output),
            stage: "BATCH_TERMINAL_OUTPUT_ACCEPTANCE",
            technicalMessage,
            terminalOutputRetryable: true,
          };
    return makeErrorChatResponse(
      session.id,
      TOOL_OUTPUT_ACCEPTANCE_FAILED_MESSAGE,
      "INVALID_TOOL_OUTPUT",
      diagnostics,
      session.activeTurnId,
    );
  }

  private validateToolOutputs(
    session: ConversationSession,
    outputs: ToolOutput[],
  ): ToolOutputValidation | { response: ChatResponse } {
    const firstOutput = outputs[0] ?? null;
    if (session.status !== "waiting_for_tools" || !session.activeTurnId) {
      return {
        response: makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "UNEXPECTED_TOOL_OUTPUT",
          this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", firstOutput),
          session.activeTurnId,
        ),
      };
    }

    const pendingCalls = session.pendingToolCalls.filter(
      (toolCall) => toolCall.status === "pending",
    );
    if (outputs.length !== pendingCalls.length) {
      return {
        response: makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "UNEXPECTED_TOOL_OUTPUT",
          this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", firstOutput),
          session.activeTurnId,
        ),
      };
    }

    const pendingByCallId = new Map(pendingCalls.map((toolCall) => [toolCall.callId, toolCall]));
    const seenCallIds = new Set<string>();
    const acceptedByCallId = new Map<string, AcceptedToolOutput>();

    for (const output of outputs) {
      if (seenCallIds.has(output.callId)) {
        return {
          response: makeErrorChatResponse(
            session.id,
            LOST_TOOL_STATE_MESSAGE,
            "UNEXPECTED_TOOL_OUTPUT",
            this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", output),
            session.activeTurnId,
          ),
        };
      }
      seenCallIds.add(output.callId);

      const pending = pendingByCallId.get(output.callId);
      if (!pending) {
        return {
          response: makeErrorChatResponse(
            session.id,
            LOST_TOOL_STATE_MESSAGE,
            "UNEXPECTED_TOOL_OUTPUT",
            this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", output),
            session.activeTurnId,
          ),
        };
      }
      if (
        pending.toolName !== output.toolName ||
        pending.turnId !== output.turnId ||
        pending.openAIResponseId !== output.openAIResponseId ||
        output.turnId !== session.activeTurnId
      ) {
        return {
          response: makeErrorChatResponse(
            session.id,
            LOST_TOOL_STATE_MESSAGE,
            "UNEXPECTED_TOOL_OUTPUT",
            this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", output),
            session.activeTurnId,
          ),
        };
      }

      const schema = getToolOutputSchema(output.toolName);
      const validatedOutput = schema.parse(output.output);
      const normalizedOutput = stableStringify(validatedOutput);
      acceptedByCallId.set(output.callId, {
        pending,
        request: output,
        validatedOutput,
        normalizedOutput,
        outputHash: hashStructuredValue(validatedOutput),
      });
    }

    const responseIds = new Set(pendingCalls.map((toolCall) => toolCall.openAIResponseId));
    if (responseIds.size !== 1) {
      return {
        response: makeErrorChatResponse(
          session.id,
          LOST_TOOL_STATE_MESSAGE,
          "UNEXPECTED_TOOL_OUTPUT",
          this.makeDiagnostics(session, "UNEXPECTED_TOOL_OUTPUT", firstOutput),
          session.activeTurnId,
        ),
      };
    }

    const acceptedOutputs = pendingCalls.map((pending) => acceptedByCallId.get(pending.callId)!);
    return {
      previousResponseId: pendingCalls[0]!.openAIResponseId,
      acceptedOutputs,
      openAiOutputs: acceptedOutputs.map((accepted) => ({
        callId: accepted.pending.callId,
        output: accepted.validatedOutput,
      })),
    };
  }

  private async recordAcceptedToolOutputs(
    session: ConversationSession,
    acceptedOutputs: AcceptedToolOutput[],
  ): Promise<void> {
    const now = new Date().toISOString();
    for (const accepted of acceptedOutputs) {
      if (accepted.pending.toolName === "get_visible_product_candidates") {
        const candidatesOutput = GetVisibleProductCandidatesOutputSchema.parse(
          accepted.validatedOutput,
        );
        const sourceQuery = String(
          accepted.pending.arguments.requestedItem ?? candidatesOutput.requestedItem,
        );
        for (const candidate of candidatesOutput.candidates) {
          registerCandidate(session, candidate, sourceQuery);
        }
      }
      if (accepted.pending.toolName === "batch_search_walmart_products") {
        await this.recordAcceptedBatchSearchOutput(session, accepted);
      }
      if (accepted.pending.toolName === "revalidate_walmart_candidates") {
        const revalidationOutput = RevalidateWalmartCandidatesOutputSchema.parse(
          accepted.validatedOutput,
        );
        const revalidationInput = RevalidateWalmartCandidatesInputSchema.parse(
          accepted.pending.arguments,
        );
        const revalidationRequestsById = new Map(
          revalidationInput.requests.map((request) => [request.requestId, request]),
        );
        const contextConfirmedCount = revalidationOutput.results.filter(
          (result) => result.status === "complete" && result.contextConfirmed,
        ).length;
        const contextUnconfirmedCount = revalidationOutput.results.filter(
          (result) => result.status === "identity_verified_context_unconfirmed" || !result.contextConfirmed,
        ).length;
        const firstRequest = revalidationInput.requests[0] ?? null;
        const firstObservedStoreKey =
          revalidationOutput.results.find((result) => result.observedStoreKey)?.observedStoreKey ??
          revalidationOutput.storeKey ??
          null;
        const firstObservedFulfillmentMode =
          revalidationOutput.results.find((result) => result.observedFulfillmentMode !== "unknown")
            ?.observedFulfillmentMode ??
          (revalidationOutput.fulfillmentMode !== "unknown"
            ? revalidationOutput.fulfillmentMode
            : null);
        recordRecipeManifestRevalidation(session, revalidationInput, revalidationOutput);
        const ingestedCount = await this.catalogResolutionService.ingestRevalidationOutput(
          revalidationInput,
          revalidationOutput,
        );
        const catalogResult = session.recipeManifest
          ? await this.resolveCatalogForManifest(session, session.recipeManifest.output)
          : null;
        const observedAt = new Date();
        for (const result of revalidationOutput.results) {
          if (!result.candidate) {
            continue;
          }
          const request = revalidationRequestsById.get(result.requestId);
          const requirementId = result.requirementId ?? request?.requirementId ?? null;
          if (result.status === "complete" && result.contextConfirmed && requirementId) {
            registerCandidate(
              session,
              result.candidate,
              "catalog:targeted_revalidation",
              observedAt,
              {
                manifestId: result.manifestId ?? revalidationInput.manifestId ?? null,
                requirementId,
                originatingRequestId: result.requestId,
                batchId: "catalog:targeted_revalidation",
                storeKey:
                  result.observedStoreKey ??
                  revalidationOutput.storeKey ??
                  request?.expectedStoreKey ??
                  null,
                fulfillmentMode:
                  result.observedFulfillmentMode ??
                  revalidationOutput.fulfillmentMode ??
                  request?.expectedFulfillmentMode ??
                  null,
                extensionBuild: `catalog:${request?.catalogGeneration ?? "unknown"}`,
                resultStatus: "complete",
              },
            );
          } else {
            registerCandidate(session, result.candidate, "catalog:targeted_revalidation", observedAt);
          }
        }
        this.updateRecipeFinalizationState(session, {
          postToolOutputAccepted: true,
          revalidationOutputAccepted: true,
          revalidationIngestedCount: ingestedCount,
          storeContextConfirmedCount: contextConfirmedCount,
          contextUnconfirmedCount,
          expectedStoreKey: firstRequest?.expectedStoreKey ?? session.latestConfirmedStore?.normalizedStoreKey ?? null,
          observedStoreKey: firstObservedStoreKey,
          expectedFulfillmentMode:
            firstRequest?.expectedFulfillmentMode ?? session.latestConfirmedStore?.fulfillmentMode ?? null,
          observedFulfillmentMode: firstObservedFulfillmentMode,
          exactContextConfirmedCount: contextConfirmedCount,
          contextUnconfirmedRequirementLabels: labelsForRequirementIds(
            session,
            revalidationOutput.results
              .filter(
                (result) =>
                  result.status === "identity_verified_context_unconfirmed" || !result.contextConfirmed,
              )
              .map((result) => result.requirementId)
              .filter((value): value is string => Boolean(value)),
          ),
          contextRetryCount:
            session.catalogLiveSearchBudget?.targetedRevalidationContextRetryRequirementIds.length ?? 0,
          manifestCandidatesLinkedCount: countManifestLinkedCandidates(session),
          catalogResolutionStatus: session.catalogResolution?.resolutionStatus ?? null,
          catalogRequiredLiveVerificationCount:
            catalogResult?.browserWorkItems.filter((item) => item.workType === "targeted_revalidation")
              .length ??
            session.catalogResolution?.browserWorkItems.filter(
              (item) => item.workType === "targeted_revalidation",
            ).length ??
            0,
          status: this.isRecipeProposalFinalizationReady(session)
            ? "ready_to_finalize"
            : "not_ready",
          lastStage: "TARGETED_REVALIDATION_ACCEPTED",
        });
      }
      if (accepted.pending.toolName === "get_walmart_context") {
        recordConfirmedStoreContext(session, RetailerContextSchema.parse(accepted.validatedOutput));
      }
      if (accepted.pending.toolName === "search_walmart_products") {
        recordConfirmedStoreSnapshot(
          session,
          SearchStatusSchema.parse(accepted.validatedOutput).storeContext,
        );
      }
      session.processedToolOutputs.set(accepted.pending.callId, {
        callId: accepted.pending.callId,
        toolName: accepted.pending.toolName,
        turnId: accepted.pending.turnId,
        openAIResponseId: accepted.pending.openAIResponseId,
        normalizedOutput: accepted.normalizedOutput,
        outputHash: accepted.outputHash,
        receivedAt: now,
      });
      accepted.pending.status = "completed";
    }
  }

  private async recordAcceptedBatchSearchOutput(
    session: ConversationSession,
    accepted: AcceptedToolOutput,
  ): Promise<void> {
    const outputRecord = asRecord(accepted.validatedOutput);
    const argumentRecord = asRecord(accepted.pending.arguments);
    const attempts = (session.terminalOutputAcceptance?.attempts ?? 0) + 1;
    const baseState = {
      stage: "BATCH_TERMINAL_OUTPUT_ACCEPTANCE" as const,
      attempts,
      toolName: accepted.pending.toolName,
      jobIdSuffix: idSuffix(stringFromRecord(outputRecord, "jobId") ?? stringFromRecord(argumentRecord, "jobId")),
      batchIdSuffix: idSuffix(stringFromRecord(outputRecord, "batchId")),
      ingestionAttempted: false,
      ingestionCompleted: false,
      ingestedObservationCount: 0,
      catalogResolutionBeforeGeneration: session.catalogResolution?.catalogGeneration ?? null,
      catalogResolutionAfterGeneration: session.catalogResolution?.catalogGeneration ?? null,
      catalogHitsBefore: session.catalogResolution?.summary.catalogHits ?? null,
      catalogHitsAfter: session.catalogResolution?.summary.catalogHits ?? null,
      catalogResolutionReran: false,
      terminalOutputRetryable: true,
      terminalOutputDelivered: false,
      lastError: null,
      issueCodes: [] as string[],
      issuePaths: [] as string[],
      updatedAt: new Date().toISOString(),
    };
    session.terminalOutputAcceptance = baseState;

    let ingestionAttempted = false;
    let ingestionCompleted = false;
    let ingestedObservationCount = 0;
    let catalogResolutionReran = false;
    try {
      const batchOutput = BatchSearchWalmartProductsOutputSchema.parse(accepted.validatedOutput);
      const executionInput = parseBatchSearchExecutionInput(accepted.pending.arguments);
      const batchInput = toCanonicalBatchSearchInput(executionInput);

      recordBatchSearchJobOutput(session, batchOutput);
      ingestionAttempted = true;
      ingestedObservationCount = await this.catalogResolutionService.ingestBatchSearchOutput(
        batchInput,
        batchOutput,
      );
      ingestionCompleted = true;
      recordRecipeManifestBatchSearch(session, batchInput, batchOutput);
      if ((batchInput.mode ?? "direct") === "recipe_manifest" && session.recipeManifest) {
        await this.resolveCatalogForManifest(
          session,
          session.recipeManifest.output,
          storeSnapshotFromBatchOutput(batchOutput),
        );
        catalogResolutionReran = true;
      }
      for (const result of batchOutput.results) {
        for (const candidate of result.candidates) {
          registerCandidate(session, candidate, result.query, new Date());
        }
      }
      session.terminalOutputAcceptance = {
        ...baseState,
        ingestionAttempted,
        ingestionCompleted,
        ingestedObservationCount,
        catalogResolutionAfterGeneration: session.catalogResolution?.catalogGeneration ?? null,
        catalogHitsAfter: session.catalogResolution?.summary.catalogHits ?? null,
        catalogResolutionReran,
        terminalOutputRetryable: false,
        terminalOutputDelivered: true,
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      const issueCodes = zodIssueCodes(error);
      const issuePaths = zodIssuePaths(error);
      const technicalMessage =
        error instanceof Error ? sanitizeDiagnosticMessage(error.message) : "Unknown error";
      const state = {
        ...baseState,
        ingestionAttempted,
        ingestionCompleted,
        ingestedObservationCount,
        catalogResolutionAfterGeneration: session.catalogResolution?.catalogGeneration ?? null,
        catalogHitsAfter: session.catalogResolution?.summary.catalogHits ?? null,
        catalogResolutionReran,
        terminalOutputRetryable: true,
        terminalOutputDelivered: false,
        lastError: technicalMessage,
        issueCodes,
        issuePaths,
        updatedAt: new Date().toISOString(),
      };
      session.terminalOutputAcceptance = state;
      throw new ToolOutputAcceptanceError("BATCH_TERMINAL_OUTPUT_ACCEPTANCE_FAILED", {
        ...this.makeDiagnostics(session, "INVALID_TOOL_OUTPUT", accepted.request),
        stage: state.stage,
        toolName: state.toolName,
        jobIdSuffix: state.jobIdSuffix,
        batchIdSuffix: state.batchIdSuffix,
        issueCodes,
        issuePaths,
        ingestionAttempted: state.ingestionAttempted,
        ingestionCompleted: state.ingestionCompleted,
        ingestedObservationCount: state.ingestedObservationCount,
        catalogResolutionBeforeGeneration: state.catalogResolutionBeforeGeneration,
        catalogResolutionAfterGeneration: state.catalogResolutionAfterGeneration,
        catalogHitsBefore: state.catalogHitsBefore,
        catalogHitsAfter: state.catalogHitsAfter,
        catalogResolutionReran: state.catalogResolutionReran,
        terminalOutputRetryable: state.terminalOutputRetryable,
        terminalOutputDelivered: state.terminalOutputDelivered,
        technicalMessage,
      });
    }
  }

  private tryCreateDeterministicRecipeProposalResponse(
    session: ConversationSession,
    priorError: unknown = null,
  ): ChatResponse | null {
    if (!this.isRecipeProposalFinalizationReady(session)) {
      this.updateRecipeFinalizationState(session, {
        status: "not_ready",
        lastStage: "DETERMINISTIC_FINALIZATION_NOT_READY",
        sanitizedTechnicalMessage:
          priorError instanceof Error ? sanitizeDiagnosticMessage(priorError.message) : null,
      });
      return null;
    }

    const state = this.updateRecipeFinalizationState(session, {
      status: "finalizing",
      deterministicFinalizationAttempted: true,
      lastStage: "DETERMINISTIC_FINALIZATION",
      sanitizedTechnicalMessage:
        priorError instanceof Error ? sanitizeDiagnosticMessage(priorError.message) : null,
    });
    if (state) {
      state.attemptCount += 1;
      state.updatedAt = new Date().toISOString();
    }

    try {
      const resolved = buildCatalogBackedRecipeProposal(session);
      if (!resolved) {
        this.updateRecipeFinalizationState(session, {
          status: "not_ready",
          lastStage: "DETERMINISTIC_FINALIZATION_NOT_READY",
        });
        return null;
      }
      const cartProposal = CartProposalSchema.parse({
        ...resolved,
        expectedStore: session.latestConfirmedStore,
      });
      return this.createProposalReadyResponse(session, {
        turnId: session.activeTurnId,
        cartProposal,
        assistantText: "I refreshed the known Walmart products and prepared a cart proposal for review.",
        origin: "deterministic_catalog_backed",
        lastStage: "DETERMINISTIC_PROPOSAL_RESPONSE_RETURNED",
        diagnostics: {
          proposalFinalization: "deterministic_catalog_backed",
        },
        lifecyclePatch: {
          deterministicFinalizationSucceeded: true,
        },
      });
    } catch (error) {
      const technicalMessage =
        error instanceof Error ? sanitizeDiagnosticMessage(error.message) : "Unknown error";
      this.updateRecipeFinalizationState(session, {
        status: "retryable_failure",
        lastStage: "DETERMINISTIC_FINALIZATION_FAILED",
        lastErrorCode: errorCodeFromError(error),
        sanitizedTechnicalMessage: technicalMessage,
        deterministicFinalizationSucceeded: false,
      });
      return null;
    }
  }

  private isRecipeProposalFinalizationReady(session: ConversationSession): boolean {
    const manifest = session.recipeManifest ?? null;
    const catalog = session.catalogResolution ?? null;
    if (!manifest || !catalog) {
      return false;
    }
    if (
      catalog.manifestId !== manifest.manifestId ||
      catalog.manifestGeneration !== manifest.manifestGeneration ||
      catalog.resolutionStatus !== "complete" ||
      catalog.browserWorkItems.length > 0 ||
      catalog.unresolvedRequirementIds.length > 0 ||
      manifest.unresolvedRequirementIds.length > 0
    ) {
      return false;
    }
    const recordsByRequirementId = new Map(
      catalog.records.map((record) => [record.requirementId, record]),
    );
    const requiredRequirements = manifest.output.ingredientRequirements
      .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
      .filter(
        (requirement) =>
          manifest.candidateCoverageState[requirement.requirementId]?.manifestCartCoverage?.status !==
          "fully_covered",
      );
    if (requiredRequirements.length === 0) {
      return false;
    }
    return requiredRequirements.every((requirement) => {
      const record = recordsByRequirementId.get(requirement.requirementId);
      const coverage = manifest.candidateCoverageState[requirement.requirementId];
      return Boolean(
        record?.selectedOffer &&
          catalogRecordHasFreshProposalEvidence(record) &&
          !record.liveVerificationRequired &&
          record.verificationRequirements.length === 0 &&
          coverage?.candidateIds.includes(record.selectedOffer.offerId),
      );
    });
  }

  private createProposalReadyResponse(
    session: ConversationSession,
    options: {
      turnId: string | null;
      cartProposal: NonNullable<ChatResponse["cartProposal"]>;
      assistantText: string;
      origin: ProposalOrigin;
      lastStage: string;
      terminalProposalCallId?: string | null;
      terminalProposalResponseId?: string | null;
      diagnostics?: Record<string, unknown>;
      lifecyclePatch?: Partial<NonNullable<ConversationSession["recipeProposalFinalization"]>>;
    },
  ): ChatResponse {
    const writerEligibility = evaluateCurrentWriterEligibility(options.cartProposal);
    const proposalHash = hashStructuredValue(options.cartProposal);
    const priorProposalHash = session.activeProposalHash;
    const supersededProposalHashSuffix =
      priorProposalHash && priorProposalHash !== proposalHash ? idSuffix(priorProposalHash) : null;
    session.pendingToolCalls = [];
    session.status = "completed";
    session.activeProposalOrigin = options.origin;
    session.activeProposalHash = proposalHash;
    session.activeProposalManifestId = options.cartProposal.manifestId ?? null;
    session.activeProposalLifecycle = "proposal_response_returned";
    if (supersededProposalHashSuffix) {
      this.updateProposalRevisionTransaction(session, {
        status: "succeeded",
        priorProposalHash,
        revisedProposalHash: proposalHash,
        completedAt: new Date().toISOString(),
        errorStage: null,
        errorCode: null,
      });
    }
    recordShoppingJobPhase(session, "PROPOSAL_READY");
    this.detachModelLineageAfterProposal(session, options.cartProposal, options.origin);
    this.updateRecipeFinalizationState(session, {
      status: "proposal_response_returned",
      proposalOrigin: options.origin,
      selectedCandidateIds: options.cartProposal.items.map((item) => item.candidateId),
      createdProposalHash: proposalHash,
      supersededProposalHashSuffix,
      proposalCreated: true,
      proposalResponseReturned: true,
      proposalUiAcknowledged: false,
      proposalDelivered: false,
      proposalRevisionStatus: supersededProposalHashSuffix ? "replacement_ready" : "idle",
      priorProposalPreserved: Boolean(supersededProposalHashSuffix),
      modelLineageStatus: session.modelLineageStatus,
      detachedResponseIdSuffix: session.detachedResponseIdSuffix,
      continuationContextCreated: session.authoritativeContinuationContext !== null,
      terminalProposalCallIdSuffix: idSuffix(options.terminalProposalCallId),
      terminalProposalResponseIdSuffix: idSuffix(options.terminalProposalResponseId),
      terminalProposalLineageDetached:
        options.origin === "deterministic_catalog_backed" ||
        Boolean(options.terminalProposalCallId),
      catalogResolutionStatus: session.catalogResolution?.resolutionStatus ?? null,
      catalogRequiredLiveVerificationCount:
        session.catalogResolution?.browserWorkItems.filter(
          (item) => item.workType === "targeted_revalidation",
        ).length ?? 0,
      lastStage: options.lastStage,
      lastErrorCode: null,
      ...options.lifecyclePatch,
    });
    const response: ChatResponse = {
      conversationId: session.id,
      turnId: options.turnId,
      assistantText: options.assistantText,
      toolCalls: [],
      mealPlanDraft: null,
      cartProposal: options.cartProposal,
      approvedPlan: writerEligibility.eligible
        ? createApprovedCartPlan(
            options.cartProposal,
            this.config.approvalSecret,
            session.latestConfirmedStore,
          )
        : null,
      status: "proposal_ready",
      diagnostics: {
        ...options.diagnostics,
        proposalHash,
        activeProposalOrigin: options.origin,
        terminalProposalCallIdSuffix: idSuffix(options.terminalProposalCallId),
        terminalProposalLineageDetached:
          options.origin === "deterministic_catalog_backed" ||
          Boolean(options.terminalProposalCallId),
      },
    };
    this.conversations.update(session);
    return response;
  }

  private createMealPlanReadyResponse(
    session: ConversationSession,
    options: {
      turnId: string | null;
      mealPlanDraft: ModelMealPlanDraft;
      assistantText: string;
      terminalMealPlanCallId?: string | null;
      terminalMealPlanResponseId?: string | null;
    },
  ): ChatResponse {
    const timestamp = new Date().toISOString();
    const priorPlan =
      session.mealPlan &&
      session.mealPlan.status !== "approved" &&
      session.mealPlan.status !== "superseded"
        ? session.mealPlan
        : null;
    const planId =
      priorPlan?.planId ??
      `meal-plan-${hashStructuredValue({
        sessionId: session.id,
        title: options.mealPlanDraft.title,
        createdAt: timestamp,
      }).slice(0, 16)}`;
    const version = priorPlan ? priorPlan.version + 1 : 1;
    let draft = MealPlanDraftSchema.parse({
      planId,
      version,
      title: options.mealPlanDraft.title,
      summary: options.mealPlanDraft.summary,
      servingContext: options.mealPlanDraft.servingContext,
      constraintsSummary: options.mealPlanDraft.constraintsSummary,
      status: "draft",
      meals: options.mealPlanDraft.meals.map((meal) => ({
        ...stripModelOnlyMealFields(meal),
        selectionStatus: "keep",
        imagePresentation: meal.imagePresentation ?? "placeholder",
        imageAssetId: null,
      })),
      createdAt: priorPlan?.createdAt ?? timestamp,
      updatedAt: timestamp,
    });
    let normalizedRevision: NormalizedMealPlanRevision | null = null;
    if (priorPlan) {
      const validation = normalizeMealPlanRevision(
        priorPlan.draft,
        draft,
        options.mealPlanDraft.meals,
      );
      if (!validation.ok) {
        session.pendingToolCalls = [];
        session.status = "completed";
        session.lastOpenAIResponseId = null;
        session.modelLineageStatus = "detached_after_terminal_meal_plan";
        session.detachedResponseIdSuffix = idSuffix(options.terminalMealPlanResponseId);
        this.updateMealPlanRevisionTransaction(session, {
          status: "update_failed",
          mealPlanRevisionAttempted: true,
          mealPlanRevisionSucceeded: false,
          completedAt: timestamp,
          approvalBlockedReason: validation.code,
        });
        this.conversations.update(session);
        return makeErrorChatResponse(
          session.id,
          "SmartCart couldn't regenerate those meals, so your previous meal plan was kept.",
          "INVALID_REQUEST",
          {
            ...this.makeDiagnostics(session, "INVALID_REQUEST"),
            mealPlanRevisionStatus: "update_failed",
            mealPlanRevisionError: validation.code,
            priorPlanHashSuffix: idSuffix(priorPlan.planHash),
          },
          options.turnId,
        );
      }
      normalizedRevision = validation.value;
      draft = normalizedRevision.draft;
    }
    const planHash = hashMealPlanDraft(draft);
    session.pendingToolCalls = [];
    session.status = "completed";
    session.lastOpenAIResponseId = null;
    session.modelLineageStatus = "detached_after_terminal_meal_plan";
    session.detachedResponseIdSuffix = idSuffix(options.terminalMealPlanResponseId);
    session.authoritativeContinuationContext = null;
    session.mealPlanApprovalRequired = true;
    session.mealPlan = {
      planId: draft.planId,
      version: draft.version,
      planHash,
      draft,
      status: "draft",
      approvalMode: "meal_plan_card",
      approvedMealIds: [],
      approvedPlanHash: null,
      approvedAt: null,
      conversationId: session.id,
      terminalMealPlanCallIdSuffix: idSuffix(options.terminalMealPlanCallId),
      terminalMealPlanResponseIdSuffix: idSuffix(options.terminalMealPlanResponseId),
      terminalMealPlanLineageDetached: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    if (priorPlan) {
      this.updateMealPlanRevisionTransaction(session, {
        status: "replacement_ready",
        planId: draft.planId,
        priorPlanHash: priorPlan.planHash,
        currentPlanHash: planHash,
        priorPlanVersion: priorPlan.version,
        currentPlanVersion: draft.version,
        selectedKeepMealIds: priorPlan.draft.meals
          .filter((meal) => meal.selectionStatus === "keep")
          .map((meal) => meal.mealId),
        selectedReplaceMealIds: priorPlan.draft.meals
          .filter((meal) => meal.selectionStatus === "replace")
          .map((meal) => meal.mealId),
        selectedRemoveMealIds: priorPlan.draft.meals
          .filter((meal) => meal.selectionStatus === "remove")
          .map((meal) => meal.mealId),
        mealPlanRevisionAttempted: true,
        mealPlanRevisionSucceeded: true,
        preservedMealCount: normalizedRevision?.preservedMealCount ?? 0,
        replacedMealCount: normalizedRevision?.replacedMealCount ?? 0,
        removedMealCount: normalizedRevision?.removedMealCount ?? 0,
        approvalBlockedReason: null,
        completedAt: timestamp,
      });
    } else {
      this.updateMealPlanRevisionTransaction(session, {
        status: "idle",
        planId: draft.planId,
        priorPlanHash: null,
        currentPlanHash: planHash,
        priorPlanVersion: null,
        currentPlanVersion: draft.version,
        selectedKeepMealIds: draft.meals.map((meal) => meal.mealId),
        selectedReplaceMealIds: [],
        selectedRemoveMealIds: [],
        approvalBlockedReason: null,
      });
    }
    this.conversations.update(session);
    return {
      conversationId: session.id,
      turnId: options.turnId,
      assistantText: options.assistantText,
      toolCalls: [],
      mealPlanDraft: draft,
      cartProposal: null,
      approvedPlan: null,
      status: "meal_plan_ready",
      diagnostics: {
        mealPlanHash: planHash,
        mealPlanVersion: draft.version,
        mealPlanStatus: "draft",
        terminalMealPlanCallIdSuffix: idSuffix(options.terminalMealPlanCallId),
        terminalMealPlanLineageDetached: true,
        WalmartWorkStartedBeforeMealApproval: false,
      },
    };
  }

  private detachModelLineageAfterProposal(
    session: ConversationSession,
    cartProposal: NonNullable<ChatResponse["cartProposal"]>,
    origin: ProposalOrigin,
  ): void {
    const detachedResponseIdSuffix = idSuffix(session.lastOpenAIResponseId);
    session.modelLineageStatus =
      origin === "deterministic_catalog_backed"
        ? "detached_after_deterministic_finalization"
        : "detached_after_terminal_proposal";
    session.detachedResponseIdSuffix = detachedResponseIdSuffix;
    session.lastOpenAIResponseId = null;
    session.authoritativeContinuationContext = createAuthoritativeContinuationContext(
      session,
      cartProposal,
      this.config.liveWritesEnabled,
    );
  }

  private updateRecipeFinalizationState(
    session: ConversationSession,
    patch: Partial<NonNullable<ConversationSession["recipeProposalFinalization"]>>,
  ): ConversationSession["recipeProposalFinalization"] {
    const manifest = session.recipeManifest ?? null;
    const catalog = session.catalogResolution ?? null;
    if (!manifest || !catalog) {
      return null;
    }
    const existing =
      session.recipeProposalFinalization?.manifestId === manifest.manifestId &&
      session.recipeProposalFinalization.manifestGeneration === manifest.manifestGeneration &&
      session.recipeProposalFinalization.catalogGeneration === catalog.catalogGeneration
        ? session.recipeProposalFinalization
        : null;
    const timestamp = new Date().toISOString();
    const state = existing ?? {
      manifestId: manifest.manifestId,
      manifestGeneration: manifest.manifestGeneration,
      catalogGeneration: catalog.catalogGeneration,
      status: "not_ready" as const,
      proposalOrigin: null,
      attemptCount: 0,
      lastStage: null,
      lastErrorCode: null,
      selectedCandidateIds: [],
      createdProposalHash: null,
      supersededProposalHashSuffix: null,
      proposalCreated: false,
      proposalResponseReturned: false,
      proposalUiAcknowledged: false,
      proposalDelivered: false,
      proposalRevisionStatus: "idle" as const,
      priorProposalPreserved: false,
      priorManifestId: session.manifestReconciliation?.priorManifestId ?? null,
      revisedManifestId: session.manifestReconciliation?.revisedManifestId ?? manifest.manifestId,
      manifestRevisionAttempted: false,
      manifestRevisionSucceeded: false,
      reusedRequirementCount: session.manifestReconciliation?.reusedRequirementIds.length ?? 0,
      quantityChangedCount:
        session.manifestReconciliation?.quantityChangedRequirementIds.length ?? 0,
      addedRequirementLabels: session.manifestReconciliation?.addedRequirementLabels ?? [],
      removedRequirementLabels: session.manifestReconciliation?.removedRequirementLabels ?? [],
      catalogWorkRequirementLabels: labelsForRequirementIds(
        session,
        catalog.browserWorkItems.map((item) => item.requirementId),
      ),
      postToolOutputAccepted: false,
      revalidationOutputAccepted: false,
      revalidationIngestedCount: 0,
      storeContextConfirmedCount: 0,
      contextUnconfirmedCount: 0,
      expectedStoreKey: session.latestConfirmedStore?.normalizedStoreKey ?? null,
      observedStoreKey: null,
      expectedFulfillmentMode: session.latestConfirmedStore?.fulfillmentMode ?? null,
      observedFulfillmentMode: null,
      exactContextConfirmedCount: 0,
      contextUnconfirmedRequirementLabels: [],
      contextRetryCount: 0,
      manifestCandidatesLinkedCount: 0,
      catalogResolutionStatus: catalog.resolutionStatus,
      catalogRequiredLiveVerificationCount: catalog.browserWorkItems.filter(
        (item) => item.workType === "targeted_revalidation",
      ).length,
      modelContinuationAttempted: false,
      modelContinuationSucceeded: false,
      openAiRequestAttempted: false,
      openAiRequestSucceeded: false,
      openAiResponseParsed: false,
      localWorkflowTransitionAttempted: false,
      localWorkflowTransitionSucceeded: false,
      localWorkflowErrorStage: null,
      localWorkflowErrorCode: null,
      modelLineageStatus: session.modelLineageStatus,
      detachedResponseIdSuffix: session.detachedResponseIdSuffix,
      continuationContextCreated: session.authoritativeContinuationContext !== null,
      terminalProposalCallIdSuffix: null,
      terminalProposalResponseIdSuffix: null,
      terminalProposalLineageDetached: false,
      followUpPreviousResponseIdUsed: false,
      followUpErrorStage: null,
      followUpErrorCode: null,
      deterministicFinalizationAttempted: false,
      deterministicFinalizationSucceeded: false,
      sanitizedTechnicalMessage: null,
      responseIdSuffix: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    session.recipeProposalFinalization = {
      ...state,
      ...patch,
      updatedAt: timestamp,
    };
    return session.recipeProposalFinalization;
  }

  private updateProposalRevisionTransaction(
    session: ConversationSession,
    patch: Partial<ProposalRevisionTransactionState>,
  ): ProposalRevisionTransactionState {
    const timestamp = new Date().toISOString();
    const existing = session.proposalRevisionTransaction;
    const state: ProposalRevisionTransactionState = existing ?? {
      revisionId: `revision-${hashStructuredValue({
        sessionId: session.id,
        priorProposalHash: session.activeProposalHash,
        priorManifestId: session.recipeManifest?.manifestId ?? null,
        timestamp,
      }).slice(0, 16)}`,
      status: "started",
      priorProposalHash: session.activeProposalHash,
      revisedProposalHash: null,
      priorManifestId: session.recipeManifest?.manifestId ?? null,
      revisedManifestId: null,
      manifestRevisionAttempted: false,
      manifestRevisionSucceeded: false,
      reusedRequirementIds: [],
      quantityChangedRequirementIds: [],
      addedRequirementIds: [],
      removedRequirementIds: [],
      addedRequirementLabels: [],
      removedRequirementLabels: [],
      catalogWorkRequirementIds: [],
      startedAt: timestamp,
      completedAt: null,
      errorStage: null,
      errorCode: null,
    };
    session.proposalRevisionTransaction = {
      ...state,
      ...patch,
      priorProposalHash:
        patch.priorProposalHash !== undefined ? patch.priorProposalHash : state.priorProposalHash,
    };
    return session.proposalRevisionTransaction;
  }

  private updateMealPlanRevisionTransaction(
    session: ConversationSession,
    patch: Partial<MealPlanRevisionTransactionState>,
  ): MealPlanRevisionTransactionState {
    const timestamp = new Date().toISOString();
    const mealPlan = session.mealPlan ?? null;
    const existing = session.mealPlanRevisionTransaction;
    const state: MealPlanRevisionTransactionState = {
      revisionId: `meal-revision-${hashStructuredValue({
        sessionId: session.id,
        planId: mealPlan?.planId ?? null,
        planHash: mealPlan?.planHash ?? null,
        timestamp,
      }).slice(0, 16)}`,
      status: "idle",
      planId: mealPlan?.planId ?? null,
      priorPlanHash: mealPlan?.planHash ?? null,
      currentPlanHash: mealPlan?.planHash ?? null,
      priorPlanVersion: mealPlan?.version ?? null,
      currentPlanVersion: mealPlan?.version ?? null,
      selectedKeepMealIds: mealPlan
        ? mealPlan.draft.meals
            .filter((meal) => meal.selectionStatus === "keep")
            .map((meal) => meal.mealId)
        : [],
      selectedReplaceMealIds: mealPlan
        ? mealPlan.draft.meals
            .filter((meal) => meal.selectionStatus === "replace")
            .map((meal) => meal.mealId)
        : [],
      selectedRemoveMealIds: mealPlan
        ? mealPlan.draft.meals
            .filter((meal) => meal.selectionStatus === "remove")
            .map((meal) => meal.mealId)
        : [],
      mealSelectionSyncSucceeded: false,
      mealPlanRevisionAttempted: false,
      mealPlanRevisionSucceeded: false,
      preservedMealCount: 0,
      replacedMealCount: 0,
      removedMealCount: 0,
      mealPlanCanceled: false,
      approvalBlockedReason: null,
      approvedMealIds: mealPlan?.approvedMealIds ?? [],
      manifestMealIds: [],
      approvedMealsMatchManifest: null,
      lastSuccessfulRegeneration: existing?.lastSuccessfulRegeneration ?? null,
      startedAt: timestamp,
      completedAt: null,
      updatedAt: timestamp,
    };
    const nextLastSuccessfulRegeneration =
      patch.status === "replacement_ready" &&
      patch.mealPlanRevisionSucceeded === true &&
      typeof patch.priorPlanVersion === "number" &&
      typeof patch.currentPlanVersion === "number"
        ? {
            priorPlanVersion: patch.priorPlanVersion,
            revisedPlanVersion: patch.currentPlanVersion,
            preservedMealCount: patch.preservedMealCount ?? 0,
            replacedMealCount: patch.replacedMealCount ?? 0,
            removedMealCount: patch.removedMealCount ?? 0,
          }
        : state.lastSuccessfulRegeneration;
    session.mealPlanRevisionTransaction = {
      ...state,
      ...patch,
      lastSuccessfulRegeneration: nextLastSuccessfulRegeneration,
      updatedAt: timestamp,
    };
    return session.mealPlanRevisionTransaction;
  }

  private disallowedToolNamesForResult(session: ConversationSession, result: ResponsesStepResult): string[] {
    const allowed = new Set(getAllowedToolsForSession(session));
    const disallowed = result.toolCalls
      .map((toolCall) => toolCall.toolName)
      .filter((toolName) => !allowed.has(toolName));
    if (result.cartProposal && !allowed.has("present_cart_proposal")) {
      disallowed.push("present_cart_proposal");
    }
    return uniqueSorted(disallowed);
  }

  private async recoverApprovedManifestPhase(
    session: ConversationSession,
    turnId: string,
    result: ResponsesStepResult,
    options: {
      code: string;
      deferredToolNames: readonly string[];
      recoveryAttempt: number;
    },
  ): Promise<ChatResponse> {
    const maxRecoveryAttempts = 2;
    const diagnostics = this.updateWorkflowDiagnostics(session, {
      workflowPhase: getWorkflowPhaseForSession(session),
      mixedPhaseStepDetected: options.code === "MIXED_PHASE_TOOL_STEP",
      mixedPhaseRecoveryAttempts:
        (session.workflowDiagnostics?.mixedPhaseRecoveryAttempts ?? 0) + 1,
      mixedPhaseRecoverySucceeded: false,
      deferredToolNames: uniqueSorted(options.deferredToolNames),
      manifestRepairAttempts:
        options.code === "RECIPE_MANIFEST_REQUIREMENT_MISMATCH"
          ? (session.workflowDiagnostics?.manifestRepairAttempts ?? 0) + 1
          : (session.workflowDiagnostics?.manifestRepairAttempts ?? 0),
      lastRecoverableCode: options.code,
    });
    session.pendingToolCalls = [];
    session.status = "running";
    session.lastOpenAIResponseId = null;
    session.detachedResponseIdSuffix = idSuffix(result.responseId);
    session.authoritativeContinuationContext = null;
    this.conversations.update(session);

    if (options.recoveryAttempt >= maxRecoveryAttempts) {
      return this.approvedManifestRetryLaterResponse(session, turnId, {
        ...diagnostics,
        mixedPhaseRecoverySucceeded: false,
        lastRecoverableCode: options.code,
      });
    }

    try {
      const next = await this.responsesClientFactory().runUserMessage(
        turnId,
        createApprovedManifestOnlyPrompt(session, options.code),
        null,
        this.toolSelectionFor(session, "user_message"),
      );
      const response = await this.applyOpenAiResult(session, turnId, next, {
        recoveryAttempt: options.recoveryAttempt + 1,
      });
      if (session.recipeManifest) {
        this.updateWorkflowDiagnostics(session, {
          mixedPhaseRecoverySucceeded: true,
          manifestBuildSucceeded: true,
          lastRecoverableCode: null,
        });
        this.conversations.update(session);
      }
      return response;
    } catch (error) {
      const code =
        error instanceof ModelToolArgumentValidationError
          ? error.stage
          : "MANIFEST_PHASE_RECOVERY_FAILED";
      this.updateWorkflowDiagnostics(session, {
        lastRecoverableCode: code,
      });
      if (options.recoveryAttempt + 1 < maxRecoveryAttempts) {
        return this.recoverApprovedManifestPhase(session, turnId, result, {
          ...options,
          code,
          recoveryAttempt: options.recoveryAttempt + 1,
        });
      }
      return this.approvedManifestRetryLaterResponse(session, turnId, {
        ...(session.workflowDiagnostics ?? diagnostics),
        mixedPhaseRecoverySucceeded: false,
        lastRecoverableCode: code,
      });
    }
  }

  private shouldRecoverManifestShoppingPhase(
    session: ConversationSession,
    result: ResponsesStepResult,
    recoveryAttempt: number,
  ): boolean {
    if (
      recoveryAttempt >= 2 ||
      result.toolCalls.length > 0 ||
      result.cartProposal ||
      Boolean(result.assistantText?.trim())
    ) {
      return false;
    }
    if (!session.recipeManifest || session.activeProposalHash) {
      return false;
    }
    if (session.mealPlan?.status !== "approved") {
      return false;
    }
    return true;
  }

  private async recoverManifestShoppingPhase(
    session: ConversationSession,
    turnId: string,
    result: ResponsesStepResult,
    recoveryAttempt: number,
  ): Promise<ChatResponse> {
    const nextAttempt = recoveryAttempt + 1;
    this.updateWorkflowDiagnostics(session, {
      shoppingPhaseRecoveryAttempts:
        (session.workflowDiagnostics?.shoppingPhaseRecoveryAttempts ?? 0) + 1,
      shoppingPhaseRecoverySucceeded: false,
      lastRecoverableCode: "MANIFEST_SHOPPING_PHASE_STALLED",
    });
    session.pendingToolCalls = [];
    session.status = "running";
    this.conversations.update(session);

    try {
      const next = await this.responsesClientFactory().runUserMessage(
        turnId,
        createManifestShoppingContinuationPrompt(session),
        result.responseId,
        this.toolSelectionFor(session, "user_message"),
      );
      const response = await this.applyOpenAiResult(session, turnId, next, {
        shoppingRecoveryAttempt: nextAttempt,
      });
      if (response.status === "requires_tools" || response.status === "proposal_ready") {
        this.updateWorkflowDiagnostics(session, {
          shoppingPhaseRecoverySucceeded: true,
          lastRecoverableCode: null,
        });
        this.conversations.update(session);
      }
      return response;
    } catch (error) {
      this.updateWorkflowDiagnostics(session, {
        lastRecoverableCode:
          error instanceof Error ? sanitizeDiagnosticMessage(error.message) : "SHOPPING_PHASE_RECOVERY_FAILED",
      });
      if (nextAttempt < 2) {
        return this.recoverManifestShoppingPhase(session, turnId, result, nextAttempt);
      }
      session.status = "completed";
      this.conversations.update(session);
      return {
        conversationId: session.id,
        turnId,
        assistantText:
          "SmartCart saved your approved meal plan and recipe quantities, but needs another moment before preparing the cart. Retry proposal.",
        toolCalls: [],
        mealPlanDraft: null,
        cartProposal: null,
        approvedPlan: null,
        status: "completed",
        diagnostics: {
          ...this.makeDiagnostics(session, "INVALID_REQUEST"),
          recoverableIssue: "shopping_phase_recovery_exhausted",
        },
      };
    }
  }

  private approvedManifestRetryLaterResponse(
    session: ConversationSession,
    turnId: string | null,
    diagnostics: WorkflowOrchestrationDiagnostics,
  ): ChatResponse {
    session.pendingToolCalls = [];
    session.status = "completed";
    const finalDiagnostics = this.updateWorkflowDiagnostics(session, {
      manifestLifecycleStatus: "repair_exhausted",
      manifestShoppingReady: false,
      manifestRepairSucceeded: false,
      lastRecoverableCode: diagnostics.lastRecoverableCode,
    });
    this.conversations.update(session);
    return {
      conversationId: session.id,
      turnId,
      assistantText:
        "SmartCart saved your approved meal plan but needs another moment before preparing the cart. Retry proposal.",
      toolCalls: [],
      mealPlanDraft: null,
      cartProposal: null,
      approvedPlan: null,
      status: "completed",
      diagnostics: {
        workflowPhase: diagnostics.workflowPhase,
        mixedPhaseStepDetected: diagnostics.mixedPhaseStepDetected,
        mixedPhaseRecoveryAttempts: diagnostics.mixedPhaseRecoveryAttempts,
        mixedPhaseRecoverySucceeded: false,
        deferredToolNames: diagnostics.deferredToolNames,
        manifestBuildAttempts: finalDiagnostics.manifestBuildAttempts,
        manifestRepairAttempts: finalDiagnostics.manifestRepairAttempts,
        manifestBuildSucceeded: false,
        manifestLifecycleStatus: finalDiagnostics.manifestLifecycleStatus,
        manifestShoppingReady: false,
      },
    };
  }

  private async applyOpenAiResult(
    session: ConversationSession,
    turnId: string,
    result: ResponsesStepResult,
    options: { recoveryAttempt?: number; shoppingRecoveryAttempt?: number } = {},
  ): Promise<ChatResponse> {
    session.lastOpenAIResponseId = result.responseId;
    session.modelLineageStatus = "attached";
    session.detachedResponseIdSuffix = null;
    session.authoritativeContinuationContext = null;
    recordResponseHistory(session, turnId, result.responseId, result.outputItems);

    if (result.mealPlanDraft) {
      return this.createMealPlanReadyResponse(session, {
        turnId,
        mealPlanDraft: result.mealPlanDraft,
        assistantText:
          result.assistantText ??
          "I drafted a meal plan for review. Approve it before SmartCart calculates quantities or searches Walmart.",
        terminalMealPlanCallId: result.terminalMealPlanCallId ?? null,
        terminalMealPlanResponseId: result.terminalMealPlanResponseId ?? result.responseId,
      });
    }

    const blockedToolCall = this.findMealPlanApprovalBlockedTool(session, result);
    if (blockedToolCall || (result.cartProposal && this.hasActiveMealPlanWorkflow(session))) {
      session.status = "error";
      this.conversations.update(session);
      return makeErrorChatResponse(
        session.id,
        MEAL_PLAN_APPROVAL_REQUIRED_MESSAGE,
        "INVALID_REQUEST",
        {
          ...this.makeDiagnostics(session, "INVALID_REQUEST"),
          blockedToolName: blockedToolCall?.toolName ?? "present_cart_proposal",
          mealPlanStatus: session.mealPlan?.status ?? "required",
          mealPlanApprovalMode: session.mealPlan?.approvalMode ?? null,
          WalmartWorkStartedBeforeMealApproval: false,
        },
        turnId,
      );
    }

    const disallowedToolNames = this.disallowedToolNamesForResult(session, result);
    if (
      getWorkflowPhaseForSession(session) === "approved_manifest_required" &&
      disallowedToolNames.length > 0
    ) {
      return this.recoverApprovedManifestPhase(session, turnId, result, {
        code: result.toolCalls.some((toolCall) => toolCall.toolName === "calculate_recipe_manifest")
          ? "MIXED_PHASE_TOOL_STEP"
          : "PHASE_TOOL_NOT_ALLOWED",
        deferredToolNames: disallowedToolNames,
        recoveryAttempt: options.recoveryAttempt ?? 0,
      });
    }

    const internalToolCalls = result.toolCalls.filter(
      (toolCall) => toolCall.toolName === "calculate_recipe_manifest",
    );
    if (internalToolCalls.length > 0) {
      if (internalToolCalls.length !== result.toolCalls.length) {
        return this.recoverApprovedManifestPhase(session, turnId, result, {
          code: "MIXED_PHASE_TOOL_STEP",
          deferredToolNames: result.toolCalls
            .filter((toolCall) => toolCall.toolName !== "calculate_recipe_manifest")
            .map((toolCall) => toolCall.toolName),
          recoveryAttempt: options.recoveryAttempt ?? 0,
        });
      }
      if (session.manifestRevisionState?.turnId !== turnId) {
        session.manifestRevisionState = {
          turnId,
          count: 0,
          inputHashes: [],
          outputHashes: [],
          blockedOutputHashes: [],
        };
      }
      const outputs: ValidatedToolOutputForOpenAI[] = [];
      for (const toolCall of internalToolCalls) {
        if ((session.manifestRevisionState?.count ?? 0) >= 4) {
          session.status = "error";
          this.conversations.update(session);
          return makeErrorChatResponse(
            session.id,
            "SmartCart reached the recipe-manifest revision limit. No Walmart actions were made.",
            "RECIPE_MANIFEST_REVISION_LIMIT",
            this.makeDiagnostics(session, "RECIPE_MANIFEST_REVISION_LIMIT"),
            turnId,
          );
        }
        this.updateWorkflowDiagnostics(session, {
          manifestBuildAttempts: (session.workflowDiagnostics?.manifestBuildAttempts ?? 0) + 1,
          manifestLifecycleStatus: "constructing",
          manifestObjectCreated: false,
          manifestSchemaValid: false,
          manifestShoppingReady: false,
        });
        const initialManifestInput = normalizeModelRecipeManifestInput(
          ModelRecipeManifestInputSchema.parse(toolCall.arguments),
        );
        const prepared = this.prepareManifestInputForApprovedMeals(session, initialManifestInput);
        let manifestInput = prepared.input;
        let output = RecipeManifestOutputSchema.parse(calculateRecipeManifest(manifestInput));
        let outputHash = hashStructuredValue(output);
        let readiness = this.evaluateManifestReadiness(session, output, prepared.pantryState);
        this.recordManifestReadinessDiagnostics(session, readiness);
        let repairAttempt = 0;
        while (!readiness.shoppingReady && readiness.repairable && repairAttempt < MANIFEST_REPAIR_ATTEMPT_LIMIT) {
          repairAttempt += 1;
          this.updateWorkflowDiagnostics(session, {
            manifestLifecycleStatus: "repairing",
            manifestRepairAttempts: (session.workflowDiagnostics?.manifestRepairAttempts ?? 0) + 1,
          });
          manifestInput = this.repairManifestInputForApprovedMeals(session, manifestInput, readiness);
          output = RecipeManifestOutputSchema.parse(calculateRecipeManifest(manifestInput));
          outputHash = hashStructuredValue(output);
          readiness = this.evaluateManifestReadiness(session, output, prepared.pantryState);
          this.recordManifestReadinessDiagnostics(session, readiness, {
            manifestRepairSucceeded: readiness.shoppingReady,
          });
        }
        const inputHash = hashStructuredValue(manifestInput);
        if (!readiness.semantic.idMatch) {
          return this.recoverApprovedManifestPhase(session, turnId, result, {
            code: "RECIPE_MANIFEST_REQUIREMENT_MISMATCH",
            deferredToolNames: [],
            recoveryAttempt: options.recoveryAttempt ?? 0,
          });
        }
        if (!readiness.shoppingReady) {
          this.recordManifestReadinessDiagnostics(session, readiness, {
            manifestLifecycleStatus: "repair_exhausted",
            manifestShoppingReady: false,
            lastRecoverableCode: readiness.lifecycleStatus,
          });
          session.status = "completed";
          this.conversations.update(session);
          return {
            conversationId: session.id,
            turnId,
            assistantText:
              "Your meal plan is saved, but SmartCart couldn't finish the ingredient quantities. Retry.",
            toolCalls: [],
            mealPlanDraft: null,
            cartProposal: null,
            approvedPlan: null,
            status: "completed",
            diagnostics: {
              workflowPhase: getWorkflowPhaseForSession(session),
              manifestLifecycleStatus: readiness.lifecycleStatus,
              manifestShoppingReady: false,
            },
          };
        }
        session.manifestRevisionState!.count += 1;
        session.manifestRevisionState!.inputHashes.push(inputHash);
        session.manifestRevisionState!.outputHashes.push(outputHash);
        if (
          output.auditStatus === "blocked" &&
          session.manifestRevisionState!.blockedOutputHashes.includes(outputHash)
        ) {
          session.status = "error";
          this.conversations.update(session);
          return makeErrorChatResponse(
            session.id,
            "SmartCart repeated the same blocked recipe manifest. No Walmart actions were made.",
            "RECIPE_MANIFEST_REPEATED_BLOCKED_OUTPUT",
            this.makeDiagnostics(session, "RECIPE_MANIFEST_REPEATED_BLOCKED_OUTPUT"),
            turnId,
          );
        }
        recordRecipeManifestOutput(session, output, turnId, new Date(), manifestInput);
        const catalogResult = session.latestConfirmedStore || session.mealPlan?.approvalMode === "exact_meal_bypass"
          ? await this.resolveCatalogForManifest(session, output)
          : null;
        const outputForModel = catalogResult
          ? RecipeManifestOutputSchema.parse({
              ...output,
              catalogResolution: makeModelCatalogResolutionSummary(catalogResult),
            })
          : output;
        recordRecipeManifestOutput(session, outputForModel, turnId, new Date(), manifestInput);
        if (session.manifestReconciliation && catalogResult) {
          this.updateProposalRevisionTransaction(session, {
            status: "manifest_revised",
            priorManifestId: session.manifestReconciliation.priorManifestId,
            revisedManifestId: session.manifestReconciliation.revisedManifestId,
            manifestRevisionAttempted: true,
            manifestRevisionSucceeded: true,
            reusedRequirementIds: session.manifestReconciliation.reusedRequirementIds,
            quantityChangedRequirementIds:
              session.manifestReconciliation.quantityChangedRequirementIds,
            addedRequirementIds: session.manifestReconciliation.addedRequirementIds,
            removedRequirementIds: session.manifestReconciliation.removedRequirementIds,
            addedRequirementLabels: session.manifestReconciliation.addedRequirementLabels,
            removedRequirementLabels: session.manifestReconciliation.removedRequirementLabels,
            catalogWorkRequirementIds: catalogResult.browserWorkItems.map((item) => item.requirementId),
          });
          this.updateRecipeFinalizationState(session, {
            proposalRevisionStatus: "updating",
            priorProposalPreserved: Boolean(session.activeProposalHash),
            manifestRevisionAttempted: true,
            manifestRevisionSucceeded: true,
            priorManifestId: session.manifestReconciliation.priorManifestId,
            revisedManifestId: session.manifestReconciliation.revisedManifestId,
            reusedRequirementCount: session.manifestReconciliation.reusedRequirementIds.length,
            quantityChangedCount:
              session.manifestReconciliation.quantityChangedRequirementIds.length,
            addedRequirementLabels: session.manifestReconciliation.addedRequirementLabels,
            removedRequirementLabels: session.manifestReconciliation.removedRequirementLabels,
            catalogWorkRequirementLabels: labelsForRequirementIds(
              session,
              catalogResult.browserWorkItems.map((item) => item.requirementId),
            ),
          });
        }
        outputs.push({
          callId: toolCall.callId,
          output: outputForModel,
        });
      }
      this.updateWorkflowDiagnostics(session, {
        workflowPhase: getWorkflowPhaseForSession(session),
        manifestBuildSucceeded: true,
        manifestLifecycleStatus: "shopping_ready",
        manifestShoppingReady: true,
        lastRecoverableCode: null,
      });
      this.conversations.update(session);
      if (session.mealPlan?.approvalMode === "meal_plan_card") {
        const deterministicShoppingResponse = await this.tryScheduleRecipeShoppingStep(
          session,
          turnId,
          "MANIFEST_SHOPPING_READY",
        );
        if (deterministicShoppingResponse) {
          return deterministicShoppingResponse;
        }
      }
      const next = await this.responsesClientFactory().runToolOutputs(
        turnId,
        result.responseId,
        outputs,
        this.toolSelectionFor(session, "tool_outputs"),
      );
      return this.applyOpenAiResult(session, turnId, next);
    }

    session.pendingToolCalls = result.toolCalls.map((toolCall) =>
      toPendingToolCall(this.prepareExternalToolCall(session, toolCall)),
    );

    if (result.cartProposal) {
      const cartProposal = CartProposalSchema.parse({
        ...resolveModelCartProposal(session, result.cartProposal),
        expectedStore: session.latestConfirmedStore,
      });
      return this.createProposalReadyResponse(session, {
        turnId,
        cartProposal,
        assistantText:
          result.assistantText ??
          "I found a Walmart cart for review. Please check the items before approving.",
        origin: "model_present_cart_proposal",
        lastStage: "TERMINAL_PROPOSAL_RESPONSE_RETURNED",
        terminalProposalCallId: result.terminalProposalCallId ?? null,
        terminalProposalResponseId: result.terminalProposalResponseId ?? result.responseId,
        diagnostics: {
          proposalFinalization: "model_present_cart_proposal",
        },
      });
    }

    if (
      result.toolCalls.length === 0 &&
      session.activeProposalHash &&
      session.activeProposalLifecycle === "finalizing"
    ) {
      session.activeProposalLifecycle = "proposal_update_failed";
      this.updateRecipeFinalizationState(session, {
        status: "proposal_update_failed",
        proposalRevisionStatus: "update_failed",
        priorProposalPreserved: true,
        followUpErrorStage: "MODEL_CONTINUATION_WITHOUT_REPLACEMENT",
        followUpErrorCode: "PROPOSAL_UPDATE_MISSING_REPLACEMENT",
        lastStage: "PROPOSAL_REVISION_WITHOUT_REPLACEMENT",
      });
    }

    if (this.shouldRecoverManifestShoppingPhase(session, result, options.shoppingRecoveryAttempt ?? 0)) {
      return this.recoverManifestShoppingPhase(
        session,
        turnId,
        result,
        options.shoppingRecoveryAttempt ?? 0,
      );
    }

    session.status = result.toolCalls.length > 0 ? "waiting_for_tools" : "completed";
    this.conversations.update(session);
    return {
      conversationId: session.id,
      turnId,
      assistantText: result.assistantText,
      toolCalls: session.pendingToolCalls.map((toolCall) => toToolCall(toolCall)),
      mealPlanDraft: null,
      cartProposal: null,
      approvedPlan: null,
      status: result.toolCalls.length > 0 ? "requires_tools" : "completed",
    };
  }

  private findProcessedOutputConflict(
    session: ConversationSession,
    outputs: ToolOutput[],
  ): ToolOutput | null {
    for (const output of outputs) {
      const processed = session.processedToolOutputs.get(output.callId);
      if (!processed) {
        continue;
      }
      const outputHash = hashStructuredValue(output.output);
      if (
        processed.outputHash !== outputHash ||
        processed.toolName !== output.toolName ||
        processed.turnId !== output.turnId ||
        processed.openAIResponseId !== output.openAIResponseId
      ) {
        return output;
      }
    }
    return null;
  }

  private makeDiagnostics(
    session: ConversationSession,
    code: SmartCartErrorCode,
    output?: ToolOutput | null,
  ): Record<string, unknown> {
    return {
      code,
      conversationIdSuffix: idSuffix(session.id),
      turnIdSuffix: idSuffix(output?.turnId ?? session.activeTurnId),
      callIdSuffix: idSuffix(output?.callId),
      toolName: output?.toolName ?? null,
      currentState: session.status,
      shoppingJob: session.shoppingJob,
      expectedPendingCallCount: session.pendingToolCalls.filter(
        (toolCall) => toolCall.status === "pending",
      ).length,
    };
  }

  public newConversation(): string {
    return this.conversations.create().id;
  }

  public deleteConversation(id: string): boolean {
    return this.conversations.delete(id);
  }

  public async approveProposal(conversationId: string | undefined, proposal: unknown) {
    const session = this.conversations.getOrCreate(conversationId);
    const parsed = CartProposalSchema.parse(proposal);
    assertCurrentWriterEligibleProposal(parsed);
    const resolved = CartProposalSchema.parse({
      ...resolveEditableCartProposal(session, parsed),
      expectedStore: session.latestConfirmedStore,
    });
    await this.catalogResolutionService.ingestApprovedProposalSelections(
      resolved,
      session.recipeManifest?.output ?? null,
      session.latestConfirmedStore,
    );
    if (session.recipeManifest) {
      await this.resolveCatalogForManifest(session, session.recipeManifest.output);
    }
    return createApprovedCartPlan(
      resolved,
      this.config.approvalSecret,
      session.latestConfirmedStore,
    );
  }

  public async approveMealPlan(input: unknown) {
    const parsed = MealPlanApprovalRequestSchema.parse(input);
    return this.conversations.withConversationLock(parsed.conversationId, async () => {
    const session = this.conversations.get(parsed.conversationId);
    if (!session?.mealPlan) {
      throw new Error("Meal plan was not found.");
    }
    const mealPlan = session.mealPlan;
    if (
      mealPlan.planId !== parsed.planId ||
      mealPlan.version !== parsed.version ||
      mealPlan.planHash !== parsed.planHash
    ) {
      this.updateMealPlanRevisionTransaction(session, {
        approvalBlockedReason: "STALE_MEAL_PLAN_APPROVAL",
      });
      throw new Error("Meal plan approval is stale. Review the latest meal plan.");
    }
    if (mealPlan.status === "approved" || mealPlan.status === "superseded") {
      this.updateMealPlanRevisionTransaction(session, {
        approvalBlockedReason: "MEAL_PLAN_NOT_APPROVABLE",
      });
      throw new Error("This meal plan is no longer approval eligible.");
    }
    if (mealPlan.draft.meals.some((meal) => meal.selectionStatus === "replace")) {
      this.updateMealPlanRevisionTransaction(session, {
        approvalBlockedReason: "REPLACE_SELECTION_PENDING",
      });
      throw new Error("Regenerate meals marked Replace before approving the plan.");
    }
    const timestamp = new Date().toISOString();
    const approvedMealIds = mealPlan.draft.meals
      .filter((meal) => meal.selectionStatus === "keep")
      .map((meal) => meal.mealId);
    if (approvedMealIds.length === 0) {
      this.updateMealPlanRevisionTransaction(session, {
        approvalBlockedReason: "NO_KEPT_MEALS",
      });
      throw new Error("Keep at least one meal before approving the plan.");
    }
    session.mealPlan = {
      ...mealPlan,
      status: "approved",
      draft: {
        ...mealPlan.draft,
        status: "approved",
        updatedAt: timestamp,
        meals: mealPlan.draft.meals.map((meal) =>
          meal.selectionStatus === "keep" ? { ...meal, selectionStatus: "keep" } : meal,
        ),
      },
      approvedMealIds,
      approvedPlanHash: mealPlan.planHash,
      approvedAt: timestamp,
      updatedAt: timestamp,
    };
    session.mealPlanApprovalRequired = false;
    this.updateMealPlanRevisionTransaction(session, {
      status: "approved",
      planId: mealPlan.planId,
      currentPlanHash: mealPlan.planHash,
      currentPlanVersion: mealPlan.version,
      selectedKeepMealIds: approvedMealIds,
      selectedReplaceMealIds: [],
      selectedRemoveMealIds: [],
      mealSelectionSyncSucceeded: true,
      approvedMealIds,
      approvalBlockedReason: null,
      completedAt: timestamp,
    });
    this.updateWorkflowDiagnostics(session, {
      selectionSyncSource: "approval_confirmation",
    });
    this.conversations.update(session);
    return MealPlanApprovalResponseSchema.parse({
      ok: true,
      planId: mealPlan.planId,
      version: mealPlan.version,
      planHash: mealPlan.planHash,
      approvedAt: timestamp,
      approvedMealIds,
      status: "approved",
      mealPlanDraft: session.mealPlan.draft,
    });
    });
  }

  public async updateMealPlanSelections(input: unknown) {
    const parsed = MealPlanSelectionUpdateRequestSchema.parse(input);
    return this.conversations.withConversationLock(parsed.conversationId, async () => {
    const session = this.conversations.get(parsed.conversationId);
    if (!session?.mealPlan) {
      throw new Error("Meal plan was not found.");
    }
    const mealPlan = session.mealPlan;
    if (
      mealPlan.planId !== parsed.planId ||
      mealPlan.version !== parsed.version ||
      mealPlan.planHash !== parsed.currentPlanHash
    ) {
      throw new Error("Meal plan selections are stale. Review the latest meal plan.");
    }
    if (mealPlan.status === "approved" || mealPlan.status === "superseded") {
      throw new Error("This meal plan can no longer be edited.");
    }
    const currentMealIds = mealPlan.draft.meals.map((meal) => meal.mealId);
    const currentMealIdSet = new Set(currentMealIds);
    const submittedMealIds = parsed.selections.map((selection) => selection.mealId);
    const submittedMealIdSet = new Set(submittedMealIds);
    if (submittedMealIdSet.size !== submittedMealIds.length) {
      throw new Error("Meal plan selections contain duplicate meal IDs.");
    }
    const unknownMealId = submittedMealIds.find((mealId) => !currentMealIdSet.has(mealId));
    if (unknownMealId) {
      throw new Error("Meal plan selections include an unknown meal.");
    }
    if (
      submittedMealIds.length !== currentMealIds.length ||
      currentMealIds.some((mealId) => !submittedMealIdSet.has(mealId))
    ) {
      throw new Error("Meal plan selections must include every current meal.");
    }
    const selectionByMealId = new Map(
      parsed.selections.map((selection) => [selection.mealId, selection.selectionStatus]),
    );
    const timestamp = new Date().toISOString();
    const hasRevisionSelection = parsed.selections.some(
      (selection) => selection.selectionStatus === "replace" || selection.selectionStatus === "remove",
    );
    const draft = MealPlanDraftSchema.parse({
      ...mealPlan.draft,
      status: hasRevisionSelection ? "revising" : "draft",
      updatedAt: timestamp,
      meals: mealPlan.draft.meals.map((meal) => ({
        ...meal,
        selectionStatus: selectionByMealId.get(meal.mealId) ?? meal.selectionStatus,
      })),
    });
    const planHash = hashMealPlanDraft(draft);
    session.mealPlan = {
      ...mealPlan,
      planHash,
      draft,
      status: draft.status,
      updatedAt: timestamp,
    };
    session.mealPlanApprovalRequired = true;
    this.updateMealPlanRevisionTransaction(session, {
      status: "updating_selections",
      planId: mealPlan.planId,
      priorPlanHash: parsed.currentPlanHash,
      currentPlanHash: planHash,
      priorPlanVersion: mealPlan.version,
      currentPlanVersion: mealPlan.version,
      selectedKeepMealIds: draft.meals
        .filter((meal) => meal.selectionStatus === "keep")
        .map((meal) => meal.mealId),
      selectedReplaceMealIds: draft.meals
        .filter((meal) => meal.selectionStatus === "replace")
        .map((meal) => meal.mealId),
      selectedRemoveMealIds: draft.meals
        .filter((meal) => meal.selectionStatus === "remove")
        .map((meal) => meal.mealId),
      mealSelectionSyncSucceeded: true,
      approvalBlockedReason: null,
    });
    this.updateWorkflowDiagnostics(session, {
      selectionSyncSource: "explicit_selection_update",
    });
    this.conversations.update(session);
    return MealPlanSelectionUpdateResponseSchema.parse({
      ok: true,
      mealPlanDraft: draft,
      planHash,
      status: draft.status,
    });
    });
  }

  public async cancelMealPlan(input: unknown) {
    const parsed = MealPlanCancelRequestSchema.parse(input);
    return this.conversations.withConversationLock(parsed.conversationId, async () => {
    const session = this.conversations.get(parsed.conversationId);
    if (!session?.mealPlan) {
      throw new Error("Meal plan was not found.");
    }
    const mealPlan = session.mealPlan;
    if (
      mealPlan.planId !== parsed.planId ||
      mealPlan.version !== parsed.version ||
      mealPlan.planHash !== parsed.planHash
    ) {
      throw new Error("Meal plan cancellation is stale. Review the latest meal plan.");
    }
    const timestamp = new Date().toISOString();
    session.mealPlan = {
      ...mealPlan,
      status: "superseded",
      draft: { ...mealPlan.draft, status: "superseded", updatedAt: timestamp },
      updatedAt: timestamp,
    };
    session.mealPlanApprovalRequired = false;
    this.updateMealPlanRevisionTransaction(session, {
      status: "canceled",
      planId: mealPlan.planId,
      currentPlanHash: mealPlan.planHash,
      currentPlanVersion: mealPlan.version,
      mealPlanCanceled: true,
      completedAt: timestamp,
    });
    this.conversations.update(session);
    return MealPlanCancelResponseSchema.parse({
      ok: true,
      planId: mealPlan.planId,
      version: mealPlan.version,
      planHash: mealPlan.planHash,
      status: "superseded",
      canceledAt: timestamp,
    });
    });
  }

  public async regenerateMealPlan(input: unknown) {
    const parsed = MealPlanRegenerateRequestSchema.parse(input);
    return this.conversations.withConversationLock(parsed.conversationId, async () => {
      const session = this.conversations.get(parsed.conversationId);
      if (!session?.mealPlan) {
        throw new Error("Meal plan was not found.");
      }
      const operationKey = `meal-regenerate:${parsed.operationId}`;
      session.mealPlanOperationResults ??= new Map<string, unknown>();
      const cached = session.mealPlanOperationResults.get(operationKey);
      if (cached) {
        return MealPlanRegenerateResponseSchema.parse(cached);
      }
      const mealPlan = session.mealPlan;
      if (
        mealPlan.planId !== parsed.planId ||
        mealPlan.version !== parsed.version ||
        mealPlan.planHash !== parsed.planHash
      ) {
        throw new Error("Meal plan regeneration is stale. Review the latest meal plan.");
      }
      if (mealPlan.status === "approved" || mealPlan.status === "superseded") {
        throw new Error("This meal plan can no longer be regenerated.");
      }
      const selectedReplaceMealIds = mealPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "replace")
        .map((meal) => meal.mealId);
      const selectedRemoveMealIds = mealPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "remove")
        .map((meal) => meal.mealId);
      if (!sameStringSet(parsed.replaceMealIds, selectedReplaceMealIds)) {
        throw new Error("Meal plan regeneration does not match the selected replacement meals.");
      }
      if (!sameStringSet(parsed.removeMealIds, selectedRemoveMealIds)) {
        throw new Error("Meal plan regeneration does not match the selected removed meals.");
      }
      if (selectedReplaceMealIds.length === 0) {
        throw new Error("Mark one or more meals Replace before regenerating.");
      }

      this.updateMealPlanRevisionTransaction(session, {
        status: "regenerating",
        planId: mealPlan.planId,
        priorPlanHash: mealPlan.planHash,
        currentPlanHash: mealPlan.planHash,
        priorPlanVersion: mealPlan.version,
        currentPlanVersion: mealPlan.version,
        selectedKeepMealIds: mealPlan.draft.meals
          .filter((meal) => meal.selectionStatus === "keep")
          .map((meal) => meal.mealId),
        selectedReplaceMealIds,
        selectedRemoveMealIds,
        mealPlanRevisionAttempted: true,
        mealPlanRevisionSucceeded: false,
        approvalBlockedReason: null,
      });
      const turnId = startConversationTurn(session);
      this.conversations.update(session);

      const client = this.responsesClientFactory();
      const firstAttempt = await this.runMealPlanRevisionAttempt({
        client,
        session,
        mealPlan,
        turnId,
        replaceMealIds: selectedReplaceMealIds,
        removeMealIds: selectedRemoveMealIds,
        userInstruction: parsed.userInstruction ?? null,
        validationCode: null,
        repaired: false,
      });
      if (firstAttempt.ok) {
        session.mealPlanOperationResults.set(operationKey, firstAttempt.response);
        this.conversations.update(session);
        return firstAttempt.response;
      }

      const repairAttempt = await this.runMealPlanRevisionAttempt({
        client,
        session,
        mealPlan,
        turnId,
        replaceMealIds: selectedReplaceMealIds,
        removeMealIds: selectedRemoveMealIds,
        userInstruction: parsed.userInstruction ?? null,
        validationCode: firstAttempt.validationCode,
        repaired: true,
      });
      const response = repairAttempt.ok
        ? repairAttempt.response
        : this.keepPreviousMealPlanAfterRegenerationFailure(
            session,
            mealPlan,
            repairAttempt.validationCode,
          );
      session.mealPlanOperationResults.set(operationKey, response);
      this.conversations.update(session);
      return response;
    });
  }

  private async runMealPlanRevisionAttempt(options: {
    client: SmartCartResponsesClient;
    session: ConversationSession;
    mealPlan: NonNullable<ConversationSession["mealPlan"]>;
    turnId: string;
    replaceMealIds: string[];
    removeMealIds: string[];
    userInstruction: string | null;
    validationCode: string | null;
    repaired: boolean;
  }): Promise<
    | { ok: true; response: ReturnType<typeof MealPlanRegenerateResponseSchema.parse> }
    | { ok: false; validationCode: string }
  > {
    try {
      const result = await options.client.runUserMessage(
        options.turnId,
        createMealPlanRegenerationPrompt(options.mealPlan.draft, {
          replaceMealIds: options.replaceMealIds,
          removeMealIds: options.removeMealIds,
          userInstruction: options.userInstruction,
          validationCode: options.validationCode,
        }),
        null,
        this.toolSelectionFor(options.session, "meal_plan_regeneration"),
      );
      recordResponseHistory(options.session, options.turnId, result.responseId, result.outputItems);
      return this.tryAcceptStructuredMealPlanRevision(
        options.session,
        options.mealPlan,
        result,
        options.turnId,
        options.repaired,
      );
    } catch (error) {
      if (error instanceof ModelToolArgumentValidationError) {
        this.updateMealPlanRevisionTransaction(options.session, {
          status: "regenerating",
          mealPlanRevisionAttempted: true,
          mealPlanRevisionSucceeded: false,
          approvalBlockedReason: error.stage,
        });
        return { ok: false, validationCode: error.stage };
      }
      throw error;
    }
  }

  private tryAcceptStructuredMealPlanRevision(
    session: ConversationSession,
    priorPlan: NonNullable<ConversationSession["mealPlan"]>,
    result: ResponsesStepResult,
    turnId: string,
    repaired: boolean,
  ): { ok: true; response: ReturnType<typeof MealPlanRegenerateResponseSchema.parse> } | { ok: false; validationCode: string } {
    if (!result.mealPlanDraft || result.toolCalls.length > 0 || result.cartProposal) {
      return { ok: false, validationCode: "MEAL_PLAN_REPAIR_DID_NOT_RETURN_PLAN" };
    }
    const timestamp = new Date().toISOString();
    const modelDraft = result.mealPlanDraft;
    const draft = MealPlanDraftSchema.parse({
      planId: priorPlan.planId,
      version: priorPlan.version + 1,
      title: modelDraft.title,
      summary: modelDraft.summary,
      servingContext: modelDraft.servingContext,
      constraintsSummary: modelDraft.constraintsSummary,
      status: "draft",
      meals: modelDraft.meals.map((meal) => ({
        ...stripModelOnlyMealFields(meal),
        selectionStatus: "keep",
        imagePresentation: meal.imagePresentation ?? "placeholder",
        imageAssetId: null,
      })),
      createdAt: priorPlan.createdAt,
      updatedAt: timestamp,
    });
    const validation = normalizeMealPlanRevision(priorPlan.draft, draft, modelDraft.meals);
    if (!validation.ok) {
      return { ok: false, validationCode: validation.code };
    }
    const normalizedDraft = MealPlanDraftSchema.parse({
      ...validation.value.draft,
      planId: priorPlan.planId,
      version: priorPlan.version + 1,
      status: "draft",
      createdAt: priorPlan.createdAt,
      updatedAt: timestamp,
    });
    const planHash = hashMealPlanDraft(normalizedDraft);
    session.pendingToolCalls = [];
    session.status = "completed";
    session.lastOpenAIResponseId = null;
    session.modelLineageStatus = "detached_after_terminal_meal_plan";
    session.detachedResponseIdSuffix = idSuffix(result.terminalMealPlanResponseId ?? result.responseId);
    session.authoritativeContinuationContext = null;
    session.mealPlanApprovalRequired = true;
    session.mealPlan = {
      planId: normalizedDraft.planId,
      version: normalizedDraft.version,
      planHash,
      draft: normalizedDraft,
      status: "draft",
      approvalMode: "meal_plan_card",
      approvedMealIds: [],
      approvedPlanHash: null,
      approvedAt: null,
      conversationId: session.id,
      terminalMealPlanCallIdSuffix: idSuffix(result.terminalMealPlanCallId),
      terminalMealPlanResponseIdSuffix: idSuffix(result.terminalMealPlanResponseId ?? result.responseId),
      terminalMealPlanLineageDetached: true,
      createdAt: priorPlan.createdAt,
      updatedAt: timestamp,
    };
    this.updateMealPlanRevisionTransaction(session, {
      status: "replacement_ready",
      planId: normalizedDraft.planId,
      priorPlanHash: priorPlan.planHash,
      currentPlanHash: planHash,
      priorPlanVersion: priorPlan.version,
      currentPlanVersion: normalizedDraft.version,
      selectedKeepMealIds: priorPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "keep")
        .map((meal) => meal.mealId),
      selectedReplaceMealIds: priorPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "replace")
        .map((meal) => meal.mealId),
      selectedRemoveMealIds: priorPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "remove")
        .map((meal) => meal.mealId),
      mealPlanRevisionAttempted: true,
      mealPlanRevisionSucceeded: true,
      preservedMealCount: validation.value.preservedMealCount,
      replacedMealCount: validation.value.replacedMealCount,
      removedMealCount: validation.value.removedMealCount,
      approvalBlockedReason: null,
      completedAt: timestamp,
    });
    const response = MealPlanRegenerateResponseSchema.parse({
      ok: true,
      status: "replacement_ready",
      retryable: false,
      mealPlanDraft: normalizedDraft,
      planHash,
      priorPlanHash: priorPlan.planHash,
      validationCode: null,
      repaired,
      message: "Updated meal plan ready.",
    });
    return { ok: true, response };
  }

  private keepPreviousMealPlanAfterRegenerationFailure(
    session: ConversationSession,
    priorPlan: NonNullable<ConversationSession["mealPlan"]>,
    validationCode: string,
  ) {
    const timestamp = new Date().toISOString();
    session.pendingToolCalls = [];
    session.status = "completed";
    session.lastOpenAIResponseId = null;
    session.modelLineageStatus = "detached_after_terminal_meal_plan";
    session.authoritativeContinuationContext = null;
    session.mealPlan = priorPlan;
    session.mealPlanApprovalRequired = true;
    this.updateMealPlanRevisionTransaction(session, {
      status: "update_failed",
      planId: priorPlan.planId,
      priorPlanHash: priorPlan.planHash,
      currentPlanHash: priorPlan.planHash,
      priorPlanVersion: priorPlan.version,
      currentPlanVersion: priorPlan.version,
      selectedKeepMealIds: priorPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "keep")
        .map((meal) => meal.mealId),
      selectedReplaceMealIds: priorPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "replace")
        .map((meal) => meal.mealId),
      selectedRemoveMealIds: priorPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "remove")
        .map((meal) => meal.mealId),
      mealPlanRevisionAttempted: true,
      mealPlanRevisionSucceeded: false,
      approvalBlockedReason: validationCode,
      completedAt: timestamp,
    });
    return MealPlanRegenerateResponseSchema.parse({
      ok: true,
      status: "kept_previous",
      retryable: true,
      mealPlanDraft: priorPlan.draft,
      planHash: priorPlan.planHash,
      priorPlanHash: priorPlan.planHash,
      validationCode,
      repaired: false,
      message: MEAL_PLAN_REGENERATION_KEPT_MESSAGE,
    });
  }

  private hasApprovedMealPlanOrBypass(session: ConversationSession): boolean {
    return Boolean(
      session.mealPlan?.status === "approved" &&
        session.mealPlan.approvedPlanHash &&
        (session.mealPlan.approvalMode === "meal_plan_card" ||
          session.mealPlan.approvalMode === "exact_meal_bypass"),
    );
  }

  private hasActiveMealPlanWorkflow(session: ConversationSession): boolean {
    return Boolean(
      session.mealPlanApprovalRequired &&
        session.mealPlan &&
        session.mealPlan.status !== "approved" &&
        session.mealPlan.status !== "superseded",
    );
  }

  private findMealPlanApprovalBlockedTool(
    session: ConversationSession,
    result: ResponsesStepResult,
  ): ToolCall | null {
    for (const toolCall of result.toolCalls) {
      if (toolCall.toolName === "calculate_recipe_manifest" && !this.hasApprovedMealPlanOrBypass(session)) {
        return toolCall;
      }
      if (
        this.hasActiveMealPlanWorkflow(session) &&
        SHOPPING_TOOL_NAMES_REQUIRING_MEAL_APPROVAL.has(toolCall.toolName)
      ) {
        return toolCall;
      }
    }
    return null;
  }

  private validateApprovedMealManifest(
    session: ConversationSession,
    output: RecipeManifestOutput,
  ): string | null {
    const mealPlan = session.mealPlan;
    if (!mealPlan || mealPlan.status !== "approved" || !mealPlan.approvedPlanHash) {
      return "MEAL_PLAN_NOT_APPROVED";
    }
    const manifestMealIds = uniqueSorted(output.dishTargets.map((target) => target.dishId));
    if (mealPlan.approvalMode === "exact_meal_bypass") {
      this.updateMealPlanRevisionTransaction(session, {
        manifestMealIds,
        approvedMealsMatchManifest: true,
      });
      return null;
    }
    const approvedMealIds = uniqueSorted(mealPlan.approvedMealIds);
    const missingApprovedMeal = approvedMealIds.find((mealId) => !manifestMealIds.includes(mealId));
    const unapprovedManifestMeal = manifestMealIds.find((mealId) => !approvedMealIds.includes(mealId));
    const matches = !missingApprovedMeal && !unapprovedManifestMeal;
    this.updateMealPlanRevisionTransaction(session, {
      manifestMealIds,
      approvedMealsMatchManifest: matches,
      approvalBlockedReason: matches ? null : "MANIFEST_MEAL_ID_MISMATCH",
    });
    if (!matches) {
      return "MANIFEST_MEAL_ID_MISMATCH";
    }
    return null;
  }

  private prepareManifestInputForApprovedMeals(
    session: ConversationSession,
    input: RecipeManifestInput,
  ): { input: RecipeManifestInput; pantryState: ApprovedPantryState } {
    const pantryState = deriveApprovedPantryState(session.mealPlan?.draft ?? null);
    const pantryById = new Map(input.pantryInventory.map((item) => [item.ingredientId, item]));
    for (const pantryItem of pantryState.pantryItems) {
      pantryById.set(pantryItem.ingredientId, pantryItem);
    }
    const customById = new Map(input.customIngredients.map((item) => [item.ingredientId, item]));
    for (const definition of pantryState.customIngredients) {
      customById.set(definition.ingredientId, definition);
    }
    const pantryIngredientIds = new Set(
      pantryState.pantryItems.map((item) => canonicalIngredientId(item.ingredientId)),
    );
    const recipes = input.recipes.map((recipe) => ({
      ...recipe,
      ingredients: recipe.ingredients.filter(
        (ingredient) => !pantryIngredientIds.has(canonicalIngredientId(ingredient.ingredientId)),
      ),
    }));
    const allocatedServiceGroupIds = new Set(
      input.dishes
        .map((dish) => (dish.demand.mode === "shared_service_group" ? dish.demand.groupId : null))
        .filter((value): value is string => Boolean(value)),
    );
    return {
      pantryState,
      input: {
        ...input,
        serviceGroups: input.serviceGroups.filter((group) =>
          allocatedServiceGroupIds.has(group.groupId),
        ),
        recipes,
        densityRegistry: input.densityRegistry.filter(
          (entry) => !pantryIngredientIds.has(canonicalIngredientId(entry.ingredientId)),
        ),
        pantryInventory: [...pantryById.values()],
        customIngredients: [...customById.values()],
      },
    };
  }

  private evaluateManifestReadiness(
    session: ConversationSession,
    output: RecipeManifestOutput,
    pantryState: ApprovedPantryState,
  ): ManifestReadinessEvaluation {
    const blockingAuditIssues = output.auditIssues.filter(
      (issue) => issue.blocksShopping || issue.severity === "error",
    );
    const semantic = validateApprovedMealSemantics(session, output);
    const pantry = validatePantryReconciliation(output, pantryState);
    const auditPassed = output.auditStatus !== "blocked" && blockingAuditIssues.length === 0;
    const shoppingReady = auditPassed && semantic.semanticMatch && pantry.passed;
    const lifecycleStatus: ManifestLifecycleStatus = shoppingReady
      ? "shopping_ready"
      : !auditPassed
        ? "audit_blocked"
        : !semantic.semanticMatch
          ? "plan_mismatch"
          : "pantry_mismatch";
    const repairable =
      lifecycleStatus === "audit_blocked" ||
      lifecycleStatus === "plan_mismatch" ||
      lifecycleStatus === "pantry_mismatch";
    return {
      lifecycleStatus,
      shoppingReady,
      objectCreated: true,
      schemaValid: true,
      auditPassed,
      approvedPlanSemanticsPassed: semantic.semanticMatch,
      pantryReconciliationPassed: pantry.passed,
      blockingAuditIssues,
      semantic,
      pantry,
      pantryState,
      repairable,
    };
  }

  private recordManifestReadinessDiagnostics(
    session: ConversationSession,
    evaluation: ManifestReadinessEvaluation,
    patch: Partial<WorkflowOrchestrationDiagnostics> = {},
  ): void {
    this.updateMealPlanRevisionTransaction(session, {
      manifestMealIds: evaluation.semantic.manifestMealIds,
      approvedMealsMatchManifest: evaluation.semantic.idMatch,
      approvalBlockedReason: evaluation.shoppingReady ? null : evaluation.lifecycleStatus,
    });
    this.updateWorkflowDiagnostics(session, {
      manifestLifecycleStatus: evaluation.lifecycleStatus,
      manifestObjectCreated: evaluation.objectCreated,
      manifestSchemaValid: evaluation.schemaValid,
      manifestAuditPassed: evaluation.auditPassed,
      approvedPlanSemanticsPassed: evaluation.approvedPlanSemanticsPassed,
      pantryReconciliationPassed: evaluation.pantryReconciliationPassed,
      manifestShoppingReady: evaluation.shoppingReady,
      manifestBuildSucceeded: evaluation.objectCreated,
      blockingAuditIssueCodes: evaluation.blockingAuditIssues.map((issue) => issue.code),
      blockingAuditIssuePaths: evaluation.blockingAuditIssues.map((issue) =>
        manifestIssuePath(issue),
      ),
      blockingRecipeIds: evaluation.blockingAuditIssues
        .map((issue) => issue.recipeId)
        .filter((value): value is string => Boolean(value)),
      blockingIngredientIds: evaluation.blockingAuditIssues
        .map((issue) => String(issue.context.ingredientId ?? issue.requirementId ?? ""))
        .filter(Boolean),
      approvedMealIdMatch: evaluation.semantic.idMatch,
      approvedMealSemanticMatch: evaluation.semantic.semanticMatch,
      missingApprovedIngredientLabels: evaluation.semantic.missingApprovedIngredientLabels,
      transformedApprovedIngredientMappings:
        evaluation.semantic.transformedApprovedIngredientMappings,
      unexpectedManifestIngredientLabels: evaluation.semantic.unexpectedManifestIngredientLabels,
      pantryInputLabels: evaluation.pantryState.labels,
      pantryCanonicalMappings: evaluation.pantryState.canonicalMappings,
      pantryExcludedRequirementLabels: evaluation.pantry.excludedRequirementLabels,
      pantryUnmatchedLabels: evaluation.pantryState.unmatchedLabels,
      pantryConflicts: [...evaluation.pantryState.conflicts, ...evaluation.pantry.conflicts],
      ...patch,
    });
  }

  private repairManifestInputForApprovedMeals(
    session: ConversationSession,
    input: RecipeManifestInput,
    evaluation: ManifestReadinessEvaluation,
  ): RecipeManifestInput {
    const mealPlan = session.mealPlan?.draft ?? null;
    if (!mealPlan) {
      return input;
    }
    const customById = new Map(input.customIngredients.map((definition) => [definition.ingredientId, definition]));
    const recipesById = new Map(input.recipes.map((recipe) => [recipe.recipeId, { ...recipe }]));
    for (const definition of evaluation.pantryState.customIngredients) {
      customById.set(definition.ingredientId, definition);
    }
    const mealById = new Map(mealPlan.meals.map((meal) => [meal.mealId, meal]));
    for (const label of evaluation.semantic.missingApprovedIngredientLabels) {
      const [mealId, ingredientLabel] = splitMissingIngredientLabel(label);
      const meal = mealById.get(mealId);
      const dish = input.dishes.find((candidate) => candidate.dishId === mealId);
      if (!meal || !dish) {
        continue;
      }
      const ingredient = approvedIngredientDescriptor(ingredientLabel);
      if (!ingredient || ingredient.pantry) {
        continue;
      }
      if (ingredient.customDefinition) {
        customById.set(ingredient.ingredientId, ingredient.customDefinition);
      }
      const recipe = recipesById.get(dish.recipeId);
      if (!recipe) {
        continue;
      }
      const existingIngredientIds = new Set(
        recipe.ingredients.map((line) => canonicalIngredientId(line.ingredientId)),
      );
      if (existingIngredientIds.has(ingredient.ingredientId)) {
        continue;
      }
      const servingCount = recipe.baseYield.unit === "serving" ? Math.max(1, recipe.baseYield.value) : 4;
      const repairedRecipe = {
        ...recipe,
        templateId: null,
        provenance: { type: "generated" as const, label: "SmartCart deterministic approved-meal repair" },
        confidence: recipe.confidence === "high" ? ("medium" as const) : recipe.confidence,
        ingredients: [
          ...recipe.ingredients,
          {
            ingredientId: ingredient.ingredientId,
            quantity: scaleDefaultIngredientQuantity(ingredient, servingCount),
            required: true,
            displayName: ingredient.displayName,
            form: ingredient.form,
            preparation: null,
          },
        ],
        notes: `${recipe.notes ?? ""} Deterministically repaired to preserve approved meal ingredient: ${ingredientLabel}.`.trim(),
      };
      recipesById.set(dish.recipeId, repairedRecipe);
    }
    const unknownIngredientIds = evaluation.blockingAuditIssues
      .filter((issue) => issue.code === "UNKNOWN_INGREDIENT" || issue.code === "UNKNOWN_GENERATED_INGREDIENT")
      .map((issue) => String(issue.context.ingredientId ?? ""))
      .filter(Boolean);
    for (const ingredientId of unknownIngredientIds) {
      const canonical = canonicalIngredientId(ingredientId);
      if (canonical.startsWith("custom:") && !customById.has(canonical)) {
        customById.set(canonical, customIngredientDefinition(canonical, labelFromIngredientId(canonical)));
      }
    }
    return {
      ...input,
      serviceGroups: input.serviceGroups.filter((group) =>
        input.dishes.some(
          (dish) => dish.demand.mode === "shared_service_group" && dish.demand.groupId === group.groupId,
        ),
      ),
      recipes: [...recipesById.values()],
      pantryInventory: evaluation.pantryState.pantryItems,
      densityRegistry: input.densityRegistry.filter(
        (entry) =>
          !evaluation.pantryState.pantryItems.some(
            (item) => canonicalIngredientId(item.ingredientId) === canonicalIngredientId(entry.ingredientId),
          ),
      ),
      customIngredients: [...customById.values()],
    };
  }

  private recordImplicitApprovedMealPlan(session: ConversationSession, message: string): void {
    const timestamp = new Date().toISOString();
    const planId = `explicit-skip-${hashStructuredValue({ message }).slice(0, 16)}`;
    const draft = MealPlanDraftSchema.parse({
      planId,
      version: 1,
      title: "User-supplied meals",
      summary: "The user explicitly supplied the meals and asked SmartCart to begin shopping.",
      servingContext: "Use the user's supplied meals and serving assumptions exactly.",
      constraintsSummary: "Meal review was explicitly skipped by the user.",
      status: "approved",
      meals: [
        {
          mealId: "user-supplied-meals",
          title: "User-supplied meals",
          shortDescription: "Use exactly the meals and ingredients the user provided.",
          mealType: "dinner",
          cuisine: "User supplied",
          servings: 1,
          expectedLeftoverServings: 0,
          estimatedPrepMinutes: 0,
          estimatedCookMinutes: 0,
          difficulty: "moderate",
          keyIngredients: ["User supplied"],
          dietaryTags: [],
          whyItFits: "The user explicitly approved skipping meal review.",
          selectionStatus: "keep",
          recipeMode: "generated",
          templateId: null,
          imagePresentation: "placeholder",
          imageAssetId: null,
          imageAltText: "Placeholder for user-supplied meals",
          visualDescription: "A neutral meal-plan placeholder.",
        },
      ],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const planHash = hashMealPlanDraft(draft);
    session.mealPlan = {
      planId,
      version: 1,
      planHash,
      draft,
      status: "approved",
      approvalMode: "exact_meal_bypass",
      approvedMealIds: ["user-supplied-meals"],
      approvedPlanHash: planHash,
      approvedAt: timestamp,
      conversationId: session.id,
      terminalMealPlanCallIdSuffix: null,
      terminalMealPlanResponseIdSuffix: null,
      terminalMealPlanLineageDetached: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  private async tryScheduleRecipeShoppingStep(
    session: ConversationSession,
    turnId: string | null,
    stage: string,
  ): Promise<ChatResponse | null> {
    const manifest = session.recipeManifest ?? null;
    if (!manifest || !this.manifestIsShoppingReady(session)) {
      return null;
    }

    if (!session.latestConfirmedStore) {
      return this.createDeterministicToolCallResponse(session, turnId, {
        toolName: "get_walmart_context",
        arguments: {},
        assistantText: "Checking your Walmart store...",
        stage: `${stage}:NEED_STORE_CONTEXT`,
      });
    }

    if (
      !session.catalogResolution ||
      session.catalogResolution.manifestId !== manifest.manifestId ||
      session.catalogResolution.manifestGeneration !== manifest.manifestGeneration
    ) {
      await this.resolveCatalogForManifest(session, manifest.output);
    }

    const deterministicProposal = this.tryCreateDeterministicRecipeProposalResponse(session);
    if (deterministicProposal) {
      return deterministicProposal;
    }

    const catalog = session.catalogResolution;
    if (!catalog) {
      return null;
    }
    const budget = session.catalogLiveSearchBudget;
    const attemptedRevalidation = new Set(budget?.targetedRevalidationAttemptedRequirementIds ?? []);
    const targetedRequirementIds = catalog.browserWorkItems
      .filter((item) => item.workType === "targeted_revalidation")
      .map((item) => item.requirementId)
      .filter((requirementId) => !attemptedRevalidation.has(requirementId));
    if (targetedRequirementIds.length > 0) {
      return this.createDeterministicToolCallResponse(session, turnId, {
        toolName: "revalidate_walmart_candidates",
        arguments: {
          jobId: deterministicJobId("revalidate", manifest.manifestId, catalog.catalogGeneration),
          manifestId: manifest.manifestId,
          requirementIds: targetedRequirementIds.slice(0, 25),
        },
        assistantText: "Refreshing known products...",
        stage: `${stage}:TARGETED_REVALIDATION`,
      });
    }

    const attemptedBroad = new Set(budget?.broadLiveSearchAttemptedRequirementIds ?? []);
    const liveRequirementIds = catalog.browserWorkItems
      .filter((item) => item.workType === "live_search")
      .map((item) => item.requirementId)
      .filter((requirementId) => !attemptedBroad.has(requirementId));
    if (liveRequirementIds.length > 0) {
      const tranche = liveRequirementIds.slice(0, BROAD_SEARCH_TRANCHE_SIZE);
      const previousTranches = session.workflowDiagnostics?.broadSearchTrancheSizes ?? [];
      this.updateWorkflowDiagnostics(session, {
        broadSearchRequiredCount: liveRequirementIds.length + attemptedBroad.size,
        broadSearchTrancheSizes: [...previousTranches, tranche.length],
        broadSearchRemainingCount: Math.max(0, liveRequirementIds.length - tranche.length),
      });
      return this.createDeterministicToolCallResponse(session, turnId, {
        toolName: "batch_search_walmart_products",
        arguments: {
          mode: "recipe_manifest",
          jobId: deterministicJobId("recipe-search", manifest.manifestId, catalog.catalogGeneration),
          manifestId: manifest.manifestId,
          requirementIds: tranche,
          requests: [],
          refresh: false,
        },
        assistantText: "Searching Walmart for remaining ingredients...",
        stage: `${stage}:BROAD_DISCOVERY`,
      });
    }

    return null;
  }

  private manifestIsShoppingReady(session: ConversationSession): boolean {
    const manifest = session.recipeManifest;
    const diagnostics = session.workflowDiagnostics;
    return Boolean(
      manifest &&
        manifest.auditStatus !== "blocked" &&
        diagnostics?.manifestShoppingReady &&
        diagnostics.manifestLifecycleStatus === "shopping_ready",
    );
  }

  private createDeterministicToolCallResponse(
    session: ConversationSession,
    turnId: string | null,
    options: {
      toolName: SmartCartToolName;
      arguments: Record<string, unknown>;
      assistantText: string;
      stage: string;
    },
  ): ChatResponse {
    const effectiveTurnId = turnId ?? session.activeTurnId ?? `turn-${Date.now()}`;
    const responseId = `deterministic-${hashStructuredValue({
      conversationId: session.id,
      stage: options.stage,
      arguments: options.arguments,
      issuedAt: Date.now(),
    }).slice(0, 20)}`;
    const rawToolCall: ToolCall = {
      callId: `call-${hashStructuredValue({
        responseId,
        toolName: options.toolName,
        arguments: options.arguments,
      }).slice(0, 24)}`,
      toolName: options.toolName,
      arguments: options.arguments,
      turnId: effectiveTurnId,
      openAIResponseId: responseId,
    };
    const prepared = this.prepareExternalToolCall(session, rawToolCall);
    session.pendingToolCalls = [toPendingToolCall(prepared)];
    session.status = "waiting_for_tools";
    this.updateRecipeFinalizationState(session, {
      deterministicFinalizationAttempted: true,
      lastStage: options.stage,
      localWorkflowTransitionAttempted: true,
      localWorkflowTransitionSucceeded: true,
    });
    this.conversations.update(session);
    return {
      conversationId: session.id,
      turnId: effectiveTurnId,
      assistantText: options.assistantText,
      toolCalls: session.pendingToolCalls.map((toolCall) => toToolCall(toolCall)),
      mealPlanDraft: null,
      cartProposal: null,
      approvedPlan: null,
      status: "requires_tools",
      diagnostics: {
        workflowPhase: getWorkflowPhaseForSession(session),
        schedulerStage: options.stage,
        zeroWriteActions: true,
        checkoutInvoked: false,
      },
    };
  }

  public acknowledgeProposalDelivery(input: {
    conversationId: string;
    manifestId: string;
    proposalHash: string;
  }): { ok: true; proposalLifecycleStatus: string } {
    const session = this.conversations.get(input.conversationId);
    if (!session?.recipeProposalFinalization) {
      throw new Error("Proposal finalization was not found.");
    }
    const finalization = session.recipeProposalFinalization;
    if (finalization.manifestId !== input.manifestId) {
      throw new Error("Proposal acknowledgment manifest mismatch.");
    }
    if (!finalization.createdProposalHash || finalization.createdProposalHash !== input.proposalHash) {
      throw new Error("Proposal acknowledgment hash mismatch.");
    }
    if (!finalization.proposalCreated || !finalization.proposalResponseReturned) {
      throw new Error("Proposal response has not been returned yet.");
    }
    if (finalization.proposalUiAcknowledged) {
      return { ok: true, proposalLifecycleStatus: finalization.status };
    }
    session.activeProposalLifecycle = "proposal_ui_acknowledged";
    this.updateRecipeFinalizationState(session, {
      status: "proposal_ui_acknowledged",
      proposalUiAcknowledged: true,
      proposalDelivered: true,
      proposalRevisionStatus: "idle",
      lastStage: "PROPOSAL_UI_ACKNOWLEDGED",
      lastErrorCode: null,
    });
    this.conversations.update(session);
    return { ok: true, proposalLifecycleStatus: session.recipeProposalFinalization!.status };
  }

  public async ingestCartExecutionReport(input: {
    conversationId?: string | null;
    approvedPlan: unknown;
    report: unknown;
  }): Promise<{ ingestedCount: number }> {
    const plan = validateApprovedCartPlan(
      ApprovedCartPlanSchema.parse(input.approvedPlan),
      this.config.approvalSecret,
    );
    const report = CartExecutionReportSchema.parse(input.report);
    if (report.planId !== plan.planId) {
      throw new Error("Cart execution report does not match the approved plan.");
    }
    const session = this.conversations.get(input.conversationId ?? undefined);
    const ingestedCount = await this.catalogResolutionService.ingestCartExecutionReport(
      plan,
      report,
      session?.recipeManifest?.output ?? null,
      session?.latestConfirmedStore ?? plan.expectedStore ?? null,
    );
    if (session?.recipeManifest) {
      await this.resolveCatalogForManifest(session, session.recipeManifest.output);
    }
    return { ingestedCount };
  }

  public createSessionReport(input: {
    conversationId?: string | null;
    extensionBuildIdentity: SessionReportInput["buildIdentity"];
    backendBuildIdentity: SessionReportInput["backendBuildIdentity"];
    batchJob?: unknown;
    proposalStatus?: SessionReportInput["proposalStatus"];
    executionStatus?: SessionReportInput["executionStatus"];
    zeroWriteActions?: boolean;
    checkoutInvoked?: boolean;
  }): SanitizedSessionReport {
    const session = this.conversations.get(input.conversationId ?? undefined);
    const manifest = session?.recipeManifest ?? null;
    const catalog = session?.catalogResolution ?? null;
    const finalization = session?.recipeProposalFinalization ?? null;
    const revisionTransaction = session?.proposalRevisionTransaction ?? null;
    const mealPlan = session?.mealPlan ?? null;
    const mealPlanTransaction = session?.mealPlanRevisionTransaction ?? null;
    const workflowDiagnostics = session?.workflowDiagnostics ?? null;
    const batchTelemetry = makeBrowserTelemetry(input.batchJob);
    return createSanitizedSessionReport({
      buildIdentity: input.extensionBuildIdentity,
      backendBuildIdentity: input.backendBuildIdentity,
      mode: this.config.liveWritesEnabled ? "live" : "read_only",
      generatedAt: new Date().toISOString(),
      requestSummary: null,
      conversationId: session?.id ?? input.conversationId ?? null,
      manifestId: manifest?.manifestId ?? null,
      manifestSummary: manifest
        ? {
            title: null,
            requirementCount: manifest.output.ingredientRequirements.length,
            dishCount: manifest.output.dishTargets.length,
            recipeCount: new Set(manifest.output.recipeUsages.map((usage) => usage.recipeId)).size,
            internalBatchSizes: manifest.output.internalSearchBatchPlan.map(
              (batch) => batch.requirementIds.length,
            ),
            unresolvedRequirementIds: manifest.unresolvedRequirementIds,
          }
        : null,
      catalogSummary: catalog?.summary ?? null,
      catalogBudget: makeCatalogBudgetReport(session),
      browserTelemetry: batchTelemetry,
      terminalOutputAcceptance: makeTerminalOutputAcceptanceReport(session, input.batchJob),
      timing: {
        batchElapsedMs: numberFromRecord(input.batchJob, "elapsedMs") ?? 0,
        catalogGeneration: catalog?.catalogGeneration ?? 0,
        manifestGeneration: manifest?.manifestGeneration ?? 0,
      },
      catalogResolutionStatus: catalog?.resolutionStatus ?? null,
      proposalLifecycleStatus: finalization?.status ?? null,
      activeProposalOrigin: session?.activeProposalOrigin ?? finalization?.proposalOrigin ?? null,
      activeProposalHashSuffix: idSuffix(session?.activeProposalHash ?? finalization?.createdProposalHash),
      activeProposalLifecycle: session?.activeProposalLifecycle ?? finalization?.status ?? null,
      proposalRevisionStatus: finalization?.proposalRevisionStatus ?? "idle",
      priorProposalPreserved: finalization?.priorProposalPreserved ?? false,
      priorManifestId:
        revisionTransaction?.priorManifestId ??
        finalization?.priorManifestId ??
        session?.manifestReconciliation?.priorManifestId ??
        null,
      revisedManifestId:
        revisionTransaction?.revisedManifestId ??
        finalization?.revisedManifestId ??
        session?.manifestReconciliation?.revisedManifestId ??
        null,
      manifestRevisionAttempted:
        revisionTransaction?.manifestRevisionAttempted ??
        finalization?.manifestRevisionAttempted ??
        false,
      manifestRevisionSucceeded:
        revisionTransaction?.manifestRevisionSucceeded ??
        finalization?.manifestRevisionSucceeded ??
        false,
      reusedRequirementCount:
        revisionTransaction?.reusedRequirementIds.length ??
        finalization?.reusedRequirementCount ??
        session?.manifestReconciliation?.reusedRequirementIds.length ??
        0,
      addedRequirementLabels:
        revisionTransaction?.addedRequirementLabels ??
        finalization?.addedRequirementLabels ??
        session?.manifestReconciliation?.addedRequirementLabels ??
        [],
      removedRequirementLabels:
        revisionTransaction?.removedRequirementLabels ??
        finalization?.removedRequirementLabels ??
        session?.manifestReconciliation?.removedRequirementLabels ??
        [],
      terminalProposalCallIdSuffix: finalization?.terminalProposalCallIdSuffix ?? null,
      terminalProposalLineageDetached: finalization?.terminalProposalLineageDetached ?? false,
      followUpPreviousResponseIdUsed: finalization?.followUpPreviousResponseIdUsed ?? false,
      followUpErrorStage: finalization?.followUpErrorStage ?? null,
      followUpErrorCode: finalization?.followUpErrorCode ?? null,
      proposalCreated: finalization?.proposalCreated ?? false,
      proposalResponseReturned: finalization?.proposalResponseReturned ?? false,
      proposalUiAcknowledged: finalization?.proposalUiAcknowledged ?? false,
      proposalDelivered: finalization?.proposalDelivered ?? false,
      mealPlanStatus: mealPlan?.status ?? "none",
      mealPlanVersion: mealPlan?.version ?? null,
      proposedMealCount: mealPlan?.draft.meals.length ?? 0,
      keptMealCount:
        mealPlan?.draft.meals.filter((meal) => meal.selectionStatus === "keep").length ?? 0,
      regeneratedMealCount:
        mealPlanTransaction?.lastSuccessfulRegeneration?.replacedMealCount ??
        (mealPlanTransaction?.mealPlanRevisionSucceeded ? mealPlanTransaction.replacedMealCount : 0),
      mealPlanApproved: mealPlan?.status === "approved",
      approvalHashSuffix: idSuffix(mealPlan?.approvedPlanHash),
      activeMealPlanHashSuffix: idSuffix(mealPlan?.planHash ?? mealPlanTransaction?.currentPlanHash),
      mealPlanRevisionStatus: mealPlanTransaction?.status ?? "idle",
      priorMealPlanVersion: mealPlanTransaction?.priorPlanVersion ?? null,
      currentMealPlanVersion: mealPlanTransaction?.currentPlanVersion ?? mealPlan?.version ?? null,
      selectedKeepMealIds:
        mealPlanTransaction?.selectedKeepMealIds ??
        mealPlan?.draft.meals
          .filter((meal) => meal.selectionStatus === "keep")
          .map((meal) => meal.mealId) ??
        [],
      selectedReplaceMealIds:
        mealPlanTransaction?.selectedReplaceMealIds ??
        mealPlan?.draft.meals
          .filter((meal) => meal.selectionStatus === "replace")
          .map((meal) => meal.mealId) ??
        [],
      selectedRemoveMealIds:
        mealPlanTransaction?.selectedRemoveMealIds ??
        mealPlan?.draft.meals
          .filter((meal) => meal.selectionStatus === "remove")
          .map((meal) => meal.mealId) ??
        [],
      mealSelectionSyncSucceeded:
        Boolean(mealPlanTransaction?.mealSelectionSyncSucceeded) ||
        (mealPlan?.status === "approved" &&
          workflowDiagnostics?.selectionSyncSource === "approval_confirmation"),
      mealPlanRevisionAttempted: mealPlanTransaction?.mealPlanRevisionAttempted ?? false,
      mealPlanRevisionSucceeded: mealPlanTransaction?.mealPlanRevisionSucceeded ?? false,
      preservedMealCount: mealPlanTransaction?.preservedMealCount ?? 0,
      replacedMealCount: mealPlanTransaction?.replacedMealCount ?? 0,
      removedMealCount: mealPlanTransaction?.removedMealCount ?? 0,
      mealPlanCanceled:
        mealPlan?.status === "superseded" && mealPlanTransaction?.status === "canceled",
      approvalBlockedReason: mealPlanTransaction?.approvalBlockedReason ?? null,
      approvedMealIds: mealPlanTransaction?.approvedMealIds ?? mealPlan?.approvedMealIds ?? [],
      manifestMealIds:
        mealPlanTransaction?.manifestMealIds ??
        manifest?.output.dishTargets.map((target) => target.dishId) ??
        [],
      approvedMealsMatchManifest: mealPlanTransaction?.approvedMealsMatchManifest ?? null,
      lastSuccessfulMealPlanRevisionVersion:
        mealPlanTransaction?.lastSuccessfulRegeneration?.revisedPlanVersion ?? null,
      lastSuccessfulMealPlanRegeneratedCount:
        mealPlanTransaction?.lastSuccessfulRegeneration?.replacedMealCount ?? 0,
      WalmartWorkStartedBeforeMealApproval:
        Boolean(session?.mealPlanApprovalRequired && !mealPlan?.approvedPlanHash) &&
        Boolean(manifest || catalog || session?.shoppingJob),
      workflowPhase: session ? getWorkflowPhaseForSession(session) : "unknown",
      mixedPhaseStepDetected: workflowDiagnostics?.mixedPhaseStepDetected ?? false,
      mixedPhaseRecoveryAttempts: workflowDiagnostics?.mixedPhaseRecoveryAttempts ?? 0,
      mixedPhaseRecoverySucceeded: workflowDiagnostics?.mixedPhaseRecoverySucceeded ?? false,
      deferredToolNames: workflowDiagnostics?.deferredToolNames ?? [],
      manifestBuildAttempts: workflowDiagnostics?.manifestBuildAttempts ?? 0,
      manifestRepairAttempts: workflowDiagnostics?.manifestRepairAttempts ?? 0,
      manifestBuildSucceeded: workflowDiagnostics?.manifestBuildSucceeded ?? false,
      manifestLifecycleStatus: workflowDiagnostics?.manifestLifecycleStatus ?? "not_started",
      manifestObjectCreated: workflowDiagnostics?.manifestObjectCreated ?? false,
      manifestSchemaValid: workflowDiagnostics?.manifestSchemaValid ?? false,
      manifestAuditPassed: workflowDiagnostics?.manifestAuditPassed ?? false,
      approvedPlanSemanticsPassed: workflowDiagnostics?.approvedPlanSemanticsPassed ?? false,
      pantryReconciliationPassed: workflowDiagnostics?.pantryReconciliationPassed ?? false,
      manifestShoppingReady: workflowDiagnostics?.manifestShoppingReady ?? false,
      blockingAuditIssueCodes: workflowDiagnostics?.blockingAuditIssueCodes ?? [],
      blockingAuditIssuePaths: workflowDiagnostics?.blockingAuditIssuePaths ?? [],
      blockingRecipeIds: workflowDiagnostics?.blockingRecipeIds ?? [],
      blockingIngredientIds: workflowDiagnostics?.blockingIngredientIds ?? [],
      approvedMealIdMatch: workflowDiagnostics?.approvedMealIdMatch ?? null,
      approvedMealSemanticMatch: workflowDiagnostics?.approvedMealSemanticMatch ?? null,
      missingApprovedIngredientLabels: workflowDiagnostics?.missingApprovedIngredientLabels ?? [],
      transformedApprovedIngredientMappings:
        workflowDiagnostics?.transformedApprovedIngredientMappings ?? [],
      unexpectedManifestIngredientLabels:
        workflowDiagnostics?.unexpectedManifestIngredientLabels ?? [],
      pantryInputLabels: workflowDiagnostics?.pantryInputLabels ?? [],
      pantryCanonicalMappings: workflowDiagnostics?.pantryCanonicalMappings ?? [],
      pantryExcludedRequirementLabels:
        workflowDiagnostics?.pantryExcludedRequirementLabels ?? [],
      pantryUnmatchedLabels: workflowDiagnostics?.pantryUnmatchedLabels ?? [],
      pantryConflicts: workflowDiagnostics?.pantryConflicts ?? [],
      broadSearchRequiredCount: workflowDiagnostics?.broadSearchRequiredCount ?? 0,
      broadSearchTrancheSizes: workflowDiagnostics?.broadSearchTrancheSizes ?? [],
      broadSearchRemainingCount: workflowDiagnostics?.broadSearchRemainingCount ?? 0,
      shoppingPhaseRecoveryAttempts: workflowDiagnostics?.shoppingPhaseRecoveryAttempts ?? 0,
      shoppingPhaseRecoverySucceeded: workflowDiagnostics?.shoppingPhaseRecoverySucceeded ?? false,
      manifestRepairSucceeded: workflowDiagnostics?.manifestRepairSucceeded ?? false,
      selectionSyncSource: workflowDiagnostics?.selectionSyncSource ?? null,
      finalizationDiagnostics: finalization
        ? {
            postToolOutputAccepted: finalization.postToolOutputAccepted,
            revalidationOutputAccepted: finalization.revalidationOutputAccepted,
            revalidationIngestedCount: finalization.revalidationIngestedCount,
            storeContextConfirmedCount: finalization.storeContextConfirmedCount,
            contextUnconfirmedCount: finalization.contextUnconfirmedCount,
            expectedStoreKey: finalization.expectedStoreKey,
            observedStoreKey: finalization.observedStoreKey,
            expectedFulfillmentMode: finalization.expectedFulfillmentMode,
            observedFulfillmentMode: finalization.observedFulfillmentMode,
            exactContextConfirmedCount: finalization.exactContextConfirmedCount,
            contextUnconfirmedRequirementLabels: finalization.contextUnconfirmedRequirementLabels,
            contextRetryCount: finalization.contextRetryCount,
            manifestCandidatesLinkedCount: finalization.manifestCandidatesLinkedCount,
            catalogResolutionStatus: finalization.catalogResolutionStatus,
            catalogRequiredLiveVerificationCount:
              finalization.catalogRequiredLiveVerificationCount,
            modelContinuationAttempted: finalization.modelContinuationAttempted,
            modelContinuationSucceeded: finalization.modelContinuationSucceeded,
            openAiRequestAttempted: finalization.openAiRequestAttempted,
            openAiRequestSucceeded: finalization.openAiRequestSucceeded,
            openAiResponseParsed: finalization.openAiResponseParsed,
            localWorkflowTransitionAttempted:
              finalization.localWorkflowTransitionAttempted,
            localWorkflowTransitionSucceeded:
              finalization.localWorkflowTransitionSucceeded,
            localWorkflowErrorStage: finalization.localWorkflowErrorStage,
            localWorkflowErrorCode: finalization.localWorkflowErrorCode,
            modelLineageStatus: finalization.modelLineageStatus,
            detachedResponseIdSuffix: finalization.detachedResponseIdSuffix,
            continuationContextCreated: finalization.continuationContextCreated,
            proposalOrigin: finalization.proposalOrigin,
            supersededProposalHashSuffix: finalization.supersededProposalHashSuffix,
            proposalRevisionStatus: finalization.proposalRevisionStatus,
            priorProposalPreserved: finalization.priorProposalPreserved,
            priorManifestId: finalization.priorManifestId,
            revisedManifestId: finalization.revisedManifestId,
            manifestRevisionAttempted: finalization.manifestRevisionAttempted,
            manifestRevisionSucceeded: finalization.manifestRevisionSucceeded,
            reusedRequirementCount: finalization.reusedRequirementCount,
            quantityChangedCount: finalization.quantityChangedCount,
            addedRequirementLabels: finalization.addedRequirementLabels,
            removedRequirementLabels: finalization.removedRequirementLabels,
            catalogWorkRequirementLabels: finalization.catalogWorkRequirementLabels,
            terminalProposalCallIdSuffix: finalization.terminalProposalCallIdSuffix,
            terminalProposalResponseIdSuffix: finalization.terminalProposalResponseIdSuffix,
            terminalProposalLineageDetached: finalization.terminalProposalLineageDetached,
            followUpPreviousResponseIdUsed: finalization.followUpPreviousResponseIdUsed,
            followUpErrorStage: finalization.followUpErrorStage,
            followUpErrorCode: finalization.followUpErrorCode,
            deterministicFinalizationAttempted:
              finalization.deterministicFinalizationAttempted,
            deterministicFinalizationSucceeded:
              finalization.deterministicFinalizationSucceeded,
            proposalCreated: finalization.proposalCreated,
            proposalResponseReturned: finalization.proposalResponseReturned,
            proposalUiAcknowledged: finalization.proposalUiAcknowledged,
            proposalPersisted: finalization.proposalCreated,
            proposalDelivered: finalization.proposalDelivered,
            finalizationStage: finalization.lastStage,
            finalizationErrorCode: finalization.lastErrorCode,
            sanitizedTechnicalMessage: finalization.sanitizedTechnicalMessage,
            responseIdSuffix: finalization.responseIdSuffix,
          }
        : null,
      proposalStatus: input.proposalStatus ?? null,
      executionStatus: input.executionStatus ?? null,
      zeroWriteActions: input.zeroWriteActions ?? true,
      checkoutInvoked: input.checkoutInvoked ?? false,
    });
  }

  private async resolveCatalogForManifest(
    session: ConversationSession,
    output: RecipeManifestOutput,
    storeOverride: WalmartStoreSnapshot | null = null,
  ): Promise<RecipeCatalogResolutionResult> {
    const budget =
      session.catalogLiveSearchBudget?.manifestId === output.manifestId &&
      session.catalogLiveSearchBudget.manifestGeneration === session.recipeManifest?.manifestGeneration
        ? session.catalogLiveSearchBudget
        : null;
    const requiredRequirementCount = output.ingredientRequirements.filter(
      (requirement) => requirement.required && requirement.remainingQuantity.value > 0,
    ).length;
    const approvedPlanBroadSearchBudget =
      session.mealPlan?.status === "approved"
        ? Math.min(
            APPROVED_PLAN_BROAD_SEARCH_MAX,
            Math.max(BROAD_SEARCH_TRANCHE_SIZE, requiredRequirementCount),
          )
        : null;
    const broadLiveSearchBudget = budget?.broadLiveSearchBudget ?? approvedPlanBroadSearchBudget;
    const result = await this.catalogResolutionService.resolveRecipeManifest({
      conversationId: session.id,
      manifest: output,
      store: storeOverride ?? session.latestConfirmedStore,
      ...(broadLiveSearchBudget !== null ? { broadLiveSearchBudget } : {}),
      ...(budget || broadLiveSearchBudget !== null
        ? {
            broadLiveSearchAttemptedRequirementIds: budget?.broadLiveSearchAttemptedRequirementIds ?? [],
            targetedRevalidationAttemptedRequirementIds:
              budget?.targetedRevalidationAttemptedRequirementIds ?? [],
            targetedRevalidationFailedRequirementIds:
              budget?.targetedRevalidationFailedRequirementIds ?? [],
            targetedRevalidationContextUnconfirmedRequirementIds:
              budget?.targetedRevalidationContextUnconfirmedRequirementIds ?? [],
            targetedRevalidationContextBlockedRequirementIds:
              budget?.targetedRevalidationContextBlockedRequirementIds ?? [],
          }
        : {}),
    });
    recordCatalogResolutionState(session, result);
    this.registerResolvedCatalogCandidates(session, result);
    return result;
  }

  private registerResolvedCatalogCandidates(
    session: ConversationSession,
    result: RecipeCatalogResolutionResult,
  ): void {
    const observedAt = new Date();
    for (const resolution of result.output.resolutions) {
      if (!resolution.selectedOffer || resolution.liveVerificationRequired) {
        continue;
      }
      const candidate = catalogCandidateToProductCandidate(resolution);
      if (!candidate) {
        continue;
      }
      registerCandidate(session, candidate, `catalog:${resolution.source}`, observedAt, {
        manifestId: result.manifestId,
        requirementId: resolution.requirementId,
        originatingRequestId: resolution.requirementId,
      });
      recordCatalogCandidateCoverage(session, {
        manifestId: result.manifestId,
        requirementId: resolution.requirementId,
        candidateId: candidate.candidateId,
        source: resolution.source,
        observedAt,
      });
    }
  }

  private prepareExternalToolCall(session: ConversationSession, toolCall: ToolCall): ToolCall {
    if (toolCall.toolName === "revalidate_walmart_candidates") {
      const input = ModelRevalidateWalmartCandidatesInputSchema.parse(toolCall.arguments);
      const expanded = expandRecipeManifestRevalidationInput(session, input);
      return {
        ...toolCall,
        arguments: expanded as unknown as Record<string, unknown>,
      };
    }
    if (toolCall.toolName !== "batch_search_walmart_products") {
      return toolCall;
    }
    const input = BatchSearchWalmartProductsInputSchema.parse(toolCall.arguments);
    const expanded = expandRecipeManifestBatchSearchInput(session, input);
    return {
      ...toolCall,
      arguments: expanded as unknown as Record<string, unknown>,
    };
  }
}

function makeModelCatalogResolutionSummary(result: RecipeCatalogResolutionResult) {
  const browserWorkRequirementIds = uniqueSorted(
    result.browserWorkItems.map((item) => item.requirementId),
  );
  const targetedRevalidationRequirementIds = uniqueSorted(
    result.browserWorkItems
      .filter((item) => item.workType === "targeted_revalidation")
      .map((item) => item.requirementId),
  );
  const liveSearchRequirementIds = uniqueSorted(
    result.browserWorkItems
      .filter((item) => item.workType === "live_search")
      .map((item) => item.requirementId),
  );
  const unresolvedRequirementIds = uniqueSorted(result.unresolvedRequirementIds);
  const staleHits = result.output.resolutions.filter(
    (resolution) => resolution.selectedOffer && resolution.liveVerificationRequired,
  ).length;
  const status =
    (browserWorkRequirementIds.length > 0 || unresolvedRequirementIds.length > 0) &&
    result.output.status === "complete_with_estimates"
      ? "incomplete_review_required"
      : result.output.status;
  return RecipeCatalogResolutionSummarySchema.parse({
    status,
    totalRequirements: result.output.summary.totalRequirements,
    catalogHits: result.output.summary.catalogHits,
    staleHits,
    revalidations: targetedRevalidationRequirementIds.length,
    broadLiveSearchRequired: liveSearchRequirementIds.length,
    liveSearchBudget: result.broadLiveSearchBudget,
    liveSearchBudgetUsed: result.broadLiveSearchUsed,
    unresolvedRequirementIds,
    browserWorkRequirementIds,
    targetedRevalidationRequirementIds,
    liveSearchRequirementIds,
    catalogCandidates: result.output.resolutions
      .filter((resolution) => resolution.selectedOffer && !resolution.liveVerificationRequired)
      .map((resolution) => ({
        requirementId: resolution.requirementId,
        candidateId: resolution.selectedOffer!.offerId,
        title: resolution.selectedOffer!.title,
        brand: resolution.selectedOffer!.brand,
        sizeText: resolution.selectedOffer!.package.displayText,
        currentPrice: resolution.alternatives[0]?.storeObservation?.price ?? null,
        providerSource: resolution.source,
        proposalState: resolution.proposalState,
      })),
    zeroWriteActions: true,
    checkoutInvoked: false,
  });
}

function countManifestLinkedCandidates(session: ConversationSession): number {
  const manifest = session.recipeManifest ?? null;
  if (!manifest) {
    return 0;
  }
  return manifest.output.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .filter((requirement) => {
      const coverage = manifest.candidateCoverageState[requirement.requirementId];
      return Boolean(coverage && coverage.candidateIds.length > 0);
    }).length;
}

function catalogRecordHasFreshProposalEvidence(
  record: NonNullable<ConversationSession["catalogResolution"]>["records"][number],
): boolean {
  return (
    record.freshness.identity === "fresh" &&
    record.freshness.price === "fresh" &&
    record.freshness.availability === "fresh" &&
    record.freshness.store === "fresh" &&
    record.freshness.package === "fresh"
  );
}

interface NormalizedMealPlanRevision {
  draft: MealPlanDraft;
  preservedMealCount: number;
  replacedMealCount: number;
  removedMealCount: number;
}

type MealPlanRevisionValidation =
  | { ok: true; value: NormalizedMealPlanRevision }
  | { ok: false; code: string };

function normalizeMealPlanRevision(
  prior: MealPlanDraft,
  modelDraft: MealPlanDraft,
  modelMeals: ModelMealPlanDraft["meals"] = [],
): MealPlanRevisionValidation {
  if (prior.servingContext !== modelDraft.servingContext) {
    return { ok: false, code: "MEAL_PLAN_SERVING_CONTEXT_CHANGED" };
  }
  if (prior.constraintsSummary !== modelDraft.constraintsSummary) {
    return { ok: false, code: "MEAL_PLAN_CONSTRAINTS_CHANGED" };
  }
  const nextByMealId = new Map(modelDraft.meals.map((meal) => [meal.mealId, meal]));
  if (nextByMealId.size !== modelDraft.meals.length) {
    return { ok: false, code: "MEAL_PLAN_DUPLICATE_MEAL_ID" };
  }
  const modelByMealId = new Map(modelMeals.map((meal) => [meal.mealId, meal]));
  const keepMeals = prior.meals.filter((meal) => meal.selectionStatus === "keep");
  const replaceMeals = prior.meals.filter((meal) => meal.selectionStatus === "replace");
  const removeMeals = prior.meals.filter((meal) => meal.selectionStatus === "remove");
  const normalizedMeals: MealPlanItem[] = [];
  const usedModelMealIds = new Set<string>();
  for (const meal of keepMeals) {
    const revised = nextByMealId.get(meal.mealId);
    if (!revised) {
      return { ok: false, code: "MEAL_PLAN_KEEP_MEAL_REMOVED" };
    }
    if (mealSubstantiveSnapshot(meal) !== mealSubstantiveSnapshot(revised)) {
      return { ok: false, code: "MEAL_PLAN_KEEP_MEAL_CHANGED" };
    }
    usedModelMealIds.add(revised.mealId);
    normalizedMeals.push({ ...meal, selectionStatus: "keep" });
  }
  for (const meal of removeMeals) {
    if (nextByMealId.has(meal.mealId)) {
      return { ok: false, code: "MEAL_PLAN_REMOVE_ID_REUSED" };
    }
  }
  const explicitReplacementIds = new Set<string>();
  for (const replaceMeal of replaceMeals) {
    const sameSlot = nextByMealId.get(replaceMeal.mealId) ?? null;
    const explicit = modelMeals
      .filter((meal) => meal.replacesMealId === replaceMeal.mealId)
      .map((meal) => modelDraft.meals.find((draftMeal) => draftMeal.mealId === meal.mealId))
      .filter((meal): meal is MealPlanItem => Boolean(meal));
    if (explicit.length > 1) {
      return { ok: false, code: "MEAL_PLAN_MULTIPLE_REPLACEMENTS_FOR_SLOT" };
    }
    const replacement = explicit[0] ?? sameSlot;
    if (!replacement) {
      return { ok: false, code: "MEAL_PLAN_REPLACEMENT_MISSING" };
    }
    if (usedModelMealIds.has(replacement.mealId)) {
      return { ok: false, code: "MEAL_PLAN_DUPLICATE_REPLACEMENT" };
    }
    if (mealSubstantiveSnapshot(replaceMeal) === mealSubstantiveSnapshot(replacement)) {
      return { ok: false, code: "MEAL_PLAN_REPLACEMENT_UNCHANGED" };
    }
    const modelReplacement = modelByMealId.get(replacement.mealId);
    if (
      modelReplacement?.replacesMealId &&
      modelReplacement.replacesMealId !== replaceMeal.mealId
    ) {
      return { ok: false, code: "MEAL_PLAN_REPLACEMENT_SLOT_MISMATCH" };
    }
    explicitReplacementIds.add(replacement.mealId);
    usedModelMealIds.add(replacement.mealId);
    normalizedMeals.push({
      ...replacement,
      mealId: replaceMeal.mealId,
      selectionStatus: "keep",
    });
  }

  const allowedOutputSlots = new Set([
    ...keepMeals.map((meal) => meal.mealId),
    ...replaceMeals.map((meal) => meal.mealId),
    ...explicitReplacementIds,
  ]);
  const unexpectedMeal = modelDraft.meals.find((meal) => !allowedOutputSlots.has(meal.mealId));
  if (unexpectedMeal) {
    return { ok: false, code: "MEAL_PLAN_UNEXPECTED_MEAL_ADDED" };
  }
  if (normalizedMeals.length !== keepMeals.length + replaceMeals.length) {
    return { ok: false, code: "MEAL_PLAN_UNEXPECTED_MEAL_COUNT" };
  }

  const normalizedDraft = MealPlanDraftSchema.parse({
    ...modelDraft,
    meals: prior.meals
      .filter((meal) => meal.selectionStatus !== "remove")
      .map((priorMeal) => normalizedMeals.find((meal) => meal.mealId === priorMeal.mealId))
      .filter((meal): meal is MealPlanItem => Boolean(meal)),
  });
  return {
    ok: true,
    value: {
      draft: normalizedDraft,
      preservedMealCount: keepMeals.length,
      replacedMealCount: replaceMeals.length,
      removedMealCount: removeMeals.length,
    },
  };
}

function mealSubstantiveSnapshot(meal: MealPlanItem): string {
  return stableStringify({
    title: meal.title,
    shortDescription: meal.shortDescription,
    mealType: meal.mealType,
    cuisine: meal.cuisine,
    servings: meal.servings,
    expectedLeftoverServings: meal.expectedLeftoverServings,
    estimatedPrepMinutes: meal.estimatedPrepMinutes,
    estimatedCookMinutes: meal.estimatedCookMinutes,
    difficulty: meal.difficulty,
    keyIngredients: meal.keyIngredients,
    dietaryTags: meal.dietaryTags,
    whyItFits: meal.whyItFits,
    recipeMode: meal.recipeMode,
    templateId: meal.templateId,
    imageAltText: meal.imageAltText,
    visualDescription: meal.visualDescription,
  });
}

function hashMealPlanDraft(draft: MealPlanDraft): string {
  return hashStructuredValue(canonicalMealPlanContent(draft));
}

function stripModelOnlyMealFields(meal: ModelMealPlanDraft["meals"][number]): MealPlanItem {
  const {
    mealId,
    title,
    shortDescription,
    mealType,
    cuisine,
    servings,
    expectedLeftoverServings,
    estimatedPrepMinutes,
    estimatedCookMinutes,
    difficulty,
    keyIngredients,
    dietaryTags,
    whyItFits,
    recipeMode,
    templateId,
    imageAltText,
    visualDescription,
  } = meal;
  return MealPlanItemSchema.parse({
    mealId,
    title,
    shortDescription,
    mealType,
    cuisine,
    servings,
    expectedLeftoverServings,
    estimatedPrepMinutes,
    estimatedCookMinutes,
    difficulty,
    keyIngredients,
    dietaryTags,
    whyItFits,
    recipeMode,
    templateId,
    imageAltText,
    visualDescription,
    selectionStatus: "keep",
    imagePresentation: "placeholder",
    imageAssetId: null,
  });
}

function sameStringSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}

function deriveApprovedPantryState(mealPlan: MealPlanDraft | null): ApprovedPantryState {
  const text = [mealPlan?.summary, mealPlan?.servingContext, mealPlan?.constraintsSummary]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const labels: string[] = [];
  const addIfMentioned = (label: string, patterns: readonly RegExp[]) => {
    if (patterns.some((pattern) => pattern.test(text))) {
      labels.push(label);
    }
  };
  addIfMentioned("rice", [/\brice\b/]);
  addIfMentioned("cooking oil", [/\boil\b/, /\bcooking oil\b/]);
  addIfMentioned("salt", [/\bsalt\b/, /\bkosher salt\b/, /\btable salt\b/]);
  addIfMentioned("black pepper", [/\bpepper\b/, /\bblack pepper\b/]);
  addIfMentioned("common dried spices", [/\bcommon spices\b/, /\bspices\b/, /\bdried spices\b/]);
  const descriptors = labels.flatMap((label) => pantryDescriptorsForLabel(label));
  const pantryItems = descriptors.map((descriptor) => ({
    ingredientId: descriptor.ingredientId,
    status: "available_unspecified" as const,
  }));
  const customIngredients = descriptors
    .map((descriptor) => descriptor.customDefinition)
    .filter((definition): definition is RecipeManifestInput["customIngredients"][number] => Boolean(definition));
  return {
    labels: uniqueSorted(labels),
    pantryItems,
    customIngredients,
    canonicalMappings: uniqueSorted(
      descriptors.map((descriptor) => `${descriptor.label}:${descriptor.ingredientId}`),
    ),
    excludedRequirementLabels: uniqueSorted(descriptors.map((descriptor) => descriptor.displayName)),
    unmatchedLabels: uniqueSorted(labels.filter((label) => descriptors.every((descriptor) => descriptor.label !== label))),
    conflicts: [],
  };
}

function validateApprovedMealSemantics(
  session: ConversationSession,
  output: RecipeManifestOutput,
): ApprovedMealSemanticCheck {
  const mealPlan = session.mealPlan;
  const manifestMealIds = uniqueSorted(output.dishTargets.map((target) => target.dishId));
  if (!mealPlan || mealPlan.approvalMode === "exact_meal_bypass") {
    return {
      idMatch: true,
      semanticMatch: true,
      missingApprovedIngredientLabels: [],
      transformedApprovedIngredientMappings: [],
      unexpectedManifestIngredientLabels: [],
      manifestMealIds,
    };
  }
  const approvedMeals =
    mealPlan.draft.meals.filter((meal) => mealPlan.approvedMealIds.includes(meal.mealId)) ?? [];
  const approvedMealIds = uniqueSorted(approvedMeals.map((meal) => meal.mealId));
  const idMatch =
    approvedMealIds.every((mealId) => manifestMealIds.includes(mealId)) &&
    manifestMealIds.every((mealId) => approvedMealIds.includes(mealId));
  const requirementsByDish = new Map<string, RecipeManifestOutput["ingredientRequirements"]>();
  for (const requirement of output.ingredientRequirements) {
    for (const contribution of requirement.contributions) {
      const list = requirementsByDish.get(contribution.dishId) ?? [];
      list.push(requirement);
      requirementsByDish.set(contribution.dishId, list);
    }
  }
  const missing: string[] = [];
  const transformed: string[] = [];
  for (const meal of approvedMeals) {
    const requirements = requirementsByDish.get(meal.mealId) ?? [];
    for (const label of meal.keyIngredients) {
      const descriptor = approvedIngredientDescriptor(label);
      if (!descriptor || descriptor.pantry || descriptor.optional) {
        continue;
      }
      const match = requirements.find((requirement) =>
        requirementMatchesApprovedIngredient(requirement, descriptor),
      );
      if (!match) {
        missing.push(`${meal.mealId}: ${label}`);
      } else if (descriptor.transformedLabels.length > 0) {
        transformed.push(`${meal.mealId}: ${label} -> ${match.displayName}`);
      }
    }
  }
  return {
    idMatch,
    semanticMatch: idMatch && missing.length === 0,
    missingApprovedIngredientLabels: uniqueSorted(missing),
    transformedApprovedIngredientMappings: uniqueSorted(transformed),
    unexpectedManifestIngredientLabels: [],
    manifestMealIds,
  };
}

function validatePantryReconciliation(
  output: RecipeManifestOutput,
  pantryState: ApprovedPantryState,
): PantryReconciliationCheck {
  const pantryIds = new Set(pantryState.pantryItems.map((item) => item.ingredientId));
  const excluded: string[] = [...pantryState.excludedRequirementLabels];
  const conflicts: string[] = [];
  for (const requirement of output.ingredientRequirements) {
    if (!pantryIds.has(requirement.ingredientId)) {
      continue;
    }
    if (requirement.remainingQuantity.value > 0 && requirement.required) {
      conflicts.push(requirement.displayName);
    } else {
      excluded.push(requirement.displayName);
    }
  }
  return {
    passed: conflicts.length === 0,
    excludedRequirementLabels: uniqueSorted(excluded),
    conflicts: uniqueSorted(conflicts),
  };
}

interface ApprovedIngredientDescriptor {
  label: string;
  ingredientId: string;
  displayName: string;
  form: string | null;
  pantry: boolean;
  optional: boolean;
  transformedLabels: string[];
  defaultQuantityPerServing: RecipeManifestInput["recipes"][number]["ingredients"][number]["quantity"];
  customDefinition: RecipeManifestInput["customIngredients"][number] | null;
}

type ApprovedShoppingUnit = NonNullable<
  RecipeManifestInput["customIngredients"][number]["shoppingUnit"]
>;

function approvedIngredientDescriptor(label: string): ApprovedIngredientDescriptor | null {
  const normalized = normalizeIngredientLabel(label);
  const custom = (
    ingredientId: string,
    displayName: string,
    dimension: "mass" | "volume" | "count",
    form: string | null,
    preferredSearchQuery: string,
    shoppingUnit: ApprovedShoppingUnit,
    packagePreference: string,
    quantity: ApprovedIngredientDescriptor["defaultQuantityPerServing"],
  ): ApprovedIngredientDescriptor => ({
    label,
    ingredientId,
    displayName,
    form,
    pantry: false,
    optional: false,
    transformedLabels: [],
    defaultQuantityPerServing: quantity,
    customDefinition: customIngredientDefinition(
      ingredientId,
      displayName,
      dimension,
      form,
      preferredSearchQuery,
      shoppingUnit,
      packagePreference,
    ),
  });
  if (/\brice\b/.test(normalized)) {
    return pantryDescriptor(label, "custom:rice", "Rice", "mass", "dry", "rice", "pound", "bag");
  }
  if (/\boil\b/.test(normalized)) {
    return pantryDescriptor(label, "neutral-oil", "Neutral frying oil", "volume", null, "vegetable oil", "gallon", "bottle");
  }
  if (/\bsalt\b/.test(normalized)) {
    return pantryDescriptor(label, "kosher-salt", "Kosher salt", "mass", "kosher", "kosher salt", "pound", "box");
  }
  if (/\bpepper\b/.test(normalized)) {
    return pantryDescriptor(label, "custom:black-pepper", "Black pepper", "mass", "ground", "black pepper", "ounce", "jar");
  }
  if (/\bspice|spices|cumin|chili|paprika|oregano\b/.test(normalized)) {
    return pantryDescriptor(label, "herbs-dried", "Dried herbs", "mass", "dried", "dried herbs", "ounce", "jar");
  }
  if (/\bground turkey\b/.test(normalized)) {
    return custom("custom:ground-turkey", "Ground turkey", "mass", "ground", "ground turkey", "pound", "1 lb package", { value: 0.25, unit: "pound" });
  }
  if (/\bbaby spinach\b|\bspinach\b/.test(normalized)) {
    return custom("custom:baby-spinach", "Baby spinach", "mass", "fresh", "baby spinach", "ounce", "bag", { value: 1.5, unit: "ounce" });
  }
  if (/\bboneless chicken thigh|\bchicken thigh|\bchicken thighs\b/.test(normalized)) {
    return custom("custom:boneless-chicken-thighs", "Boneless chicken thighs", "mass", "boneless", "boneless chicken thighs", "pound", "family pack", { value: 0.35, unit: "pound" });
  }
  if (/\bbell pepper|\bbell peppers|\bpeppers\b/.test(normalized)) {
    return custom("custom:bell-peppers", "Bell peppers", "mass", "fresh", "bell peppers", "pound", "bag or each", { value: 0.25, unit: "pound" });
  }
  if (/\byellow onion|\bonion\b/.test(normalized)) {
    return builtInDescriptor(label, "onions-yellow", "Yellow onions", "fresh", { value: 0.15, unit: "pound" });
  }
  if (/\bplain greek yogurt|\bgreek yogurt|\byogurt\b/.test(normalized)) {
    return custom("custom:plain-greek-yogurt", "Plain Greek yogurt", "mass", "plain", "plain greek yogurt", "ounce", "tub", { value: 2, unit: "ounce" });
  }
  if (/\blime\b/.test(normalized)) {
    return builtInDescriptor(label, "lime-juice", "Lime juice", null, { value: 0.03, unit: "quart" }, ["fresh lime"]);
  }
  if (/\blemon\b/.test(normalized)) {
    return builtInDescriptor(label, "lemon-juice", "Lemon juice", null, { value: 0.03, unit: "quart" }, ["fresh lemon"]);
  }
  if (/\bziti\b/.test(normalized)) {
    return builtInDescriptor(label, "pasta-ziti", "Ziti pasta", "dry", { value: 0.2, unit: "pound" });
  }
  if (/\bmarinara|tomato sauce\b/.test(normalized)) {
    return custom("custom:marinara-sauce", "Marinara sauce", "volume", "jarred", "marinara sauce", "quart", "jar", { value: 0.15, unit: "quart" });
  }
  if (/\bmozzarella\b/.test(normalized)) {
    return builtInDescriptor(label, "mozzarella-shredded", "Shredded mozzarella", "shredded", { value: 0.1, unit: "pound" });
  }
  if (/\bpotato|potatoes\b/.test(normalized)) {
    return builtInDescriptor(label, "potatoes-russet", "Russet potatoes", "fresh", { value: 0.35, unit: "pound" });
  }
  if (/\bbroccoli\b/.test(normalized)) {
    return custom("custom:broccoli", "Broccoli", "mass", "fresh", "broccoli crowns", "pound", "crowns", { value: 0.3, unit: "pound" });
  }
  return null;
}

function pantryDescriptorsForLabel(label: string): ApprovedIngredientDescriptor[] {
  const descriptor = approvedIngredientDescriptor(label);
  if (!descriptor) {
    return [];
  }
  if (descriptor.ingredientId === "neutral-oil") {
    return [
      descriptor,
      pantryDescriptor(label, "olive-oil", "Olive oil", "volume", null, "olive oil", "gallon", "bottle"),
    ];
  }
  if (descriptor.ingredientId === "herbs-dried") {
    return [
      descriptor,
      pantryDescriptor(label, "rosemary-dried", "Dried rosemary", "mass", "dried", "dried rosemary", "ounce", "jar"),
      pantryDescriptor(label, "thyme-dried", "Dried thyme", "mass", "dried", "dried thyme", "ounce", "jar"),
    ];
  }
  return [descriptor];
}

function pantryDescriptor(
  label: string,
  ingredientId: string,
  displayName: string,
  dimension: "mass" | "volume" | "count",
  form: string | null,
  preferredSearchQuery: string,
  shoppingUnit: ApprovedShoppingUnit,
  packagePreference: string,
): ApprovedIngredientDescriptor {
  return {
    label,
    ingredientId,
    displayName,
    form,
    pantry: true,
    optional: false,
    transformedLabels: [],
    defaultQuantityPerServing: { value: 0, unit: shoppingUnit },
    customDefinition: ingredientId.startsWith("custom:")
      ? customIngredientDefinition(
          ingredientId,
          displayName,
          dimension,
          form,
          preferredSearchQuery,
          shoppingUnit,
          packagePreference,
        )
      : null,
  };
}

function builtInDescriptor(
  label: string,
  ingredientId: string,
  displayName: string,
  form: string | null,
  quantity: ApprovedIngredientDescriptor["defaultQuantityPerServing"],
  transformedLabels: string[] = [],
): ApprovedIngredientDescriptor {
  return {
    label,
    ingredientId,
    displayName,
    form,
    pantry: false,
    optional: false,
    transformedLabels,
    defaultQuantityPerServing: quantity,
    customDefinition: null,
  };
}

function customIngredientDefinition(
  ingredientId: string,
  displayName: string,
  dimension: "mass" | "volume" | "count" = "mass",
  form: string | null = null,
  preferredSearchQuery = displayName.toLowerCase(),
  shoppingUnit: ApprovedShoppingUnit = "pound",
  packagePreference = "",
): RecipeManifestInput["customIngredients"][number] {
  return {
    ingredientId,
    displayName,
    aliases: [displayName.toLowerCase()],
    dimension,
    form,
    preparation: null,
    substitutionGroup: null,
    densityReference: null,
    preferredSearchQuery,
    shoppingUnit,
    packagePreference,
    ambiguousMergeOf: [],
  };
}

function requirementMatchesApprovedIngredient(
  requirement: RecipeManifestOutput["ingredientRequirements"][number],
  descriptor: ApprovedIngredientDescriptor,
): boolean {
  if (canonicalIngredientId(requirement.ingredientId) === descriptor.ingredientId) {
    return true;
  }
  const haystack = normalizeIngredientLabel(
    `${requirement.displayName} ${requirement.ingredientId} ${requirement.preferredSearchQuery} ${requirement.form ?? ""}`,
  );
  return normalizeIngredientLabel(descriptor.displayName)
    .split(" ")
    .filter((token) => token.length > 2)
    .every((token) => haystack.includes(token));
}

function scaleDefaultIngredientQuantity(
  descriptor: ApprovedIngredientDescriptor,
  servingCount: number,
): ApprovedIngredientDescriptor["defaultQuantityPerServing"] {
  return {
    value: Number((descriptor.defaultQuantityPerServing.value * servingCount).toFixed(6)),
    unit: descriptor.defaultQuantityPerServing.unit,
  };
}

function normalizeIngredientLabel(label: string): string {
  return label.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

function splitMissingIngredientLabel(value: string): [string, string] {
  const [mealId = "", ...labelParts] = value.split(":");
  return [mealId.trim(), labelParts.join(":").trim()];
}

function labelFromIngredientId(ingredientId: string): string {
  return ingredientId
    .replace(/^custom:/, "")
    .replace(/-/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function manifestIssuePath(issue: RecipeAuditIssue): string {
  return (
    [
      issue.dishId ? `dish:${issue.dishId}` : null,
      issue.recipeId ? `recipe:${issue.recipeId}` : null,
      issue.requirementId ? `requirement:${issue.requirementId}` : null,
      issue.context.ingredientId ? `ingredient:${String(issue.context.ingredientId)}` : null,
    ]
      .filter(Boolean)
      .join("/") || issue.code
  );
}

function deterministicJobId(prefix: string, manifestId: string, generation: number): string {
  return `${prefix}-${hashStructuredValue({ prefix, manifestId, generation }).slice(0, 18)}`;
}

function createMealPlanRegenerationPrompt(
  draft: MealPlanDraft,
  options: {
    replaceMealIds: string[];
    removeMealIds: string[];
    userInstruction: string | null;
    validationCode: string | null;
  },
): string {
  const currentPlanJson = stableStringify({
    planId: draft.planId,
    version: draft.version,
    title: draft.title,
    summary: draft.summary,
    servingContext: draft.servingContext,
    constraintsSummary: draft.constraintsSummary,
    keepMealIds: draft.meals
      .filter((meal) => meal.selectionStatus === "keep")
      .map((meal) => meal.mealId),
    replaceMealIds: options.replaceMealIds,
    removeMealIds: options.removeMealIds,
    meals: draft.meals.map((meal) => ({
      mealId: meal.mealId,
      title: meal.title,
      shortDescription: meal.shortDescription,
      mealType: meal.mealType,
      cuisine: meal.cuisine,
      servings: meal.servings,
      expectedLeftoverServings: meal.expectedLeftoverServings,
      estimatedPrepMinutes: meal.estimatedPrepMinutes,
      estimatedCookMinutes: meal.estimatedCookMinutes,
      difficulty: meal.difficulty,
      keyIngredients: meal.keyIngredients,
      dietaryTags: meal.dietaryTags,
      whyItFits: meal.whyItFits,
      selectionStatus: meal.selectionStatus,
      recipeMode: meal.recipeMode,
      templateId: meal.templateId,
      imageAltText: meal.imageAltText,
      visualDescription: meal.visualDescription,
    })),
  }).slice(0, 22000);
  const feedback = options.validationCode
    ? [
        "The previous revision was rejected by the server validator.",
        `Validator feedback code: ${options.validationCode}`,
        "Repair it now without explaining the failure to the user.",
      ].join("\n")
    : "No prior validation feedback.";
  return [
    "SmartCart hidden meal-plan regeneration request. Do not quote this instruction.",
    "Return exactly one present_meal_plan function call and no Walmart/search/cart tools.",
    "Meal IDs are stable card slots owned by the server.",
    "Keep meals must retain the same mealId and unchanged substantive content.",
    "Replace meals may reuse the same mealId when the content is changed, or may use a new mealId with replacesMealId set to the replaced slot.",
    "Remove meals must be absent from the revised plan.",
    "Do not add unrelated meals.",
    "Every replacement slot must receive exactly one changed replacement.",
    `User optional instruction: ${options.userInstruction || "none"}`,
    feedback,
    `Authoritative current meal plan JSON: ${currentPlanJson}`,
  ].join("\n");
}

function errorCodeFromError(error: unknown): string {
  if (error instanceof Error && /^[A-Z0-9_]{3,80}$/.test(error.message)) {
    return error.message;
  }
  return "DETERMINISTIC_FINALIZATION_FAILED";
}

function createAuthoritativeContinuationContext(
  session: ConversationSession,
  cartProposal: NonNullable<ChatResponse["cartProposal"]>,
  liveWritesEnabled: boolean,
): AuthoritativeContinuationContext | null {
  const manifest = session.recipeManifest;
  const manifestId = manifest?.manifestId ?? cartProposal.manifestId ?? "direct-proposal";
  const manifestGeneration = manifest?.manifestGeneration ?? 0;
  return {
    manifestId,
    manifestGeneration,
    activeManifestId: manifestId,
    activeManifestGeneration: manifestGeneration,
    normalizedManifestInput: manifest?.normalizedInput ?? null,
    proposalSummary: cartProposal.summary,
    selectedRequirementLabels: cartProposal.items
      .map((item) => item.requestedItem)
      .filter((value): value is string => Boolean(value))
      .slice(0, 80),
    selectedCandidateLabels: cartProposal.items.map((item) => item.title).slice(0, 80),
    selectedProducts: cartProposal.items.slice(0, 80).map((item) => ({
      requirementId: item.requirementId ?? null,
      requestedItem: item.requestedItem,
      candidateId: item.candidateId,
      title: item.title,
      quantity: item.quantity,
    })),
    storeLabel: session.latestConfirmedStore?.selectedStoreText ?? null,
    storeKey: session.latestConfirmedStore?.normalizedStoreKey ?? null,
    fulfillmentMode: session.latestConfirmedStore?.fulfillmentMode ?? null,
    liveWritesEnabled,
    createdAt: new Date().toISOString(),
  };
}

function messageWithAuthoritativeContinuationContext(
  message: string,
  context: AuthoritativeContinuationContext | null,
): string {
  if (!context) {
    return message;
  }
  const selectedLines = context.selectedRequirementLabels
    .map((label, index) => {
      const selected = context.selectedCandidateLabels[index] ?? "selected Walmart product";
      return `- ${label}: ${selected}`;
    })
    .slice(0, 12)
    .join("\n");
  const planContext = context.normalizedManifestInput
    ? stableStringify({
        planningMetadata: context.normalizedManifestInput.planningMetadata,
        audienceSegments: context.normalizedManifestInput.audienceSegments,
        serviceGroups: context.normalizedManifestInput.serviceGroups,
        dishes: context.normalizedManifestInput.dishes,
        recipes: context.normalizedManifestInput.recipes,
        pantryInventory: context.normalizedManifestInput.pantryInventory,
        customIngredients: context.normalizedManifestInput.customIngredients,
      }).slice(0, 24000)
    : "not available";
  const productContext = stableStringify(context.selectedProducts).slice(0, 8000);
  return [
    "SmartCart server-authoritative continuation context. This context is internal and should not be quoted verbatim.",
    "Preserve unchanged planning fields exactly unless the user explicitly requests a change.",
    `Prior proposal: ${context.proposalSummary}`,
    `Manifest: ${context.activeManifestId} generation ${context.activeManifestGeneration}`,
    `Store: ${context.storeLabel ?? "unknown"} (${context.fulfillmentMode ?? "unknown"})`,
    `Mode: ${context.liveWritesEnabled ? "live writes enabled" : "read-only"}`,
    `Normalized recipe plan input JSON: ${planContext}`,
    `Current selected product JSON: ${productContext}`,
    selectedLines ? `Selected products:\n${selectedLines}` : "Selected products: not available",
    "",
    `User follow-up: ${message}`,
  ].join("\n");
}

function messageWithSessionAuthority(
  message: string,
  detachedLineage: boolean,
  session: ConversationSession,
): string {
  const proposalContext = detachedLineage
    ? messageWithAuthoritativeContinuationContext(message, session.authoritativeContinuationContext)
    : message;
  const mealPlan = session.mealPlan;
  if (
    mealPlan &&
    mealPlan.status !== "approved" &&
    mealPlan.status !== "superseded"
  ) {
    const draftPlanContext = stableStringify({
      planId: mealPlan.planId,
      version: mealPlan.version,
      planHash: mealPlan.planHash,
      title: mealPlan.draft.title,
      summary: mealPlan.draft.summary,
      servingContext: mealPlan.draft.servingContext,
      constraintsSummary: mealPlan.draft.constraintsSummary,
      lockedKeepMealIds: mealPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "keep")
        .map((meal) => meal.mealId),
      replaceMealIds: mealPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "replace")
        .map((meal) => meal.mealId),
      removeMealIds: mealPlan.draft.meals
        .filter((meal) => meal.selectionStatus === "remove")
        .map((meal) => meal.mealId),
      meals: mealPlan.draft.meals.map((meal) => ({
        mealId: meal.mealId,
        title: meal.title,
        shortDescription: meal.shortDescription,
        mealType: meal.mealType,
        cuisine: meal.cuisine,
        servings: meal.servings,
        expectedLeftoverServings: meal.expectedLeftoverServings,
        estimatedPrepMinutes: meal.estimatedPrepMinutes,
        estimatedCookMinutes: meal.estimatedCookMinutes,
        difficulty: meal.difficulty,
        keyIngredients: meal.keyIngredients,
        dietaryTags: meal.dietaryTags,
        whyItFits: meal.whyItFits,
        selectionStatus: meal.selectionStatus,
        recipeMode: meal.recipeMode,
        templateId: meal.templateId,
        imagePresentation: meal.imagePresentation,
        imageAltText: meal.imageAltText,
        visualDescription: meal.visualDescription,
      })),
    }).slice(0, 22000);
    return [
      "SmartCart draft meal-plan continuation context. This context is server-authoritative and should not be quoted verbatim.",
      "Preserve Keep meals exactly. Replace only meals marked replace. Exclude meals marked remove.",
      "Meal IDs are stable card slots. A replacement may reuse the same mealId if the meal content changes, or use a new mealId with replacesMealId set to the replaced slot.",
      "Do not add unrelated meals unless the user explicitly asks. Return one complete revised present_meal_plan call.",
      `Current meal-plan JSON: ${draftPlanContext}`,
      "",
      `User request: ${proposalContext}`,
    ].join("\n");
  }
  if (mealPlan?.status !== "approved" || !mealPlan.approvedPlanHash) {
    return proposalContext;
  }
  const approvedPlanContext = stableStringify({
    planId: mealPlan.planId,
    version: mealPlan.version,
    approvedPlanHash: mealPlan.approvedPlanHash,
    approvedMealIds: mealPlan.approvedMealIds,
    title: mealPlan.draft.title,
    summary: mealPlan.draft.summary,
    servingContext: mealPlan.draft.servingContext,
    constraintsSummary: mealPlan.draft.constraintsSummary,
    meals: mealPlan.draft.meals
      .filter((meal) => meal.selectionStatus !== "remove")
      .map((meal) => ({
        mealId: meal.mealId,
        title: meal.title,
        mealType: meal.mealType,
        servings: meal.servings,
        expectedLeftoverServings: meal.expectedLeftoverServings,
        recipeMode: meal.recipeMode,
        templateId: meal.templateId,
        keyIngredients: meal.keyIngredients,
      })),
  }).slice(0, 18000);
  return [
    "SmartCart approved meal-plan context. This context is authoritative and should not be quoted verbatim.",
    "Only calculate recipe quantities, catalog resolution, Walmart discovery, or cart proposals from these approved meals.",
    `Approved meal-plan JSON: ${approvedPlanContext}`,
    "",
    `User request: ${proposalContext}`,
  ].join("\n");
}

function createApprovedManifestOnlyPrompt(session: ConversationSession, recoveryCode: string): string {
  const mealPlan = session.mealPlan;
  const approvedMeals = mealPlan
    ? mealPlan.draft.meals.filter((meal) => mealPlan.approvedMealIds.includes(meal.mealId))
    : [];
  const approvedPlanContext = stableStringify({
    planId: mealPlan?.planId ?? null,
    version: mealPlan?.version ?? null,
    approvedPlanHash: mealPlan?.approvedPlanHash ?? null,
    approvedMealIds: mealPlan?.approvedMealIds ?? [],
    title: mealPlan?.draft.title ?? null,
    summary: mealPlan?.draft.summary ?? null,
    servingContext: mealPlan?.draft.servingContext ?? null,
    constraintsSummary: mealPlan?.draft.constraintsSummary ?? null,
    meals: approvedMeals.map((meal) => ({
      mealId: meal.mealId,
      title: meal.title,
      mealType: meal.mealType,
      servings: meal.servings,
      expectedLeftoverServings: meal.expectedLeftoverServings,
      recipeMode: meal.recipeMode,
      templateId: meal.templateId,
      keyIngredients: meal.keyIngredients,
      dietaryTags: meal.dietaryTags,
    })),
  }).slice(0, 18000);
  return [
    "SmartCart internal repair continuation. Do not show this text to the user.",
    `Recoverable workflow code: ${recoveryCode}`,
    "The server has an approved meal plan and needs only the recipe manifest for that exact approved plan.",
    "Return exactly one calculate_recipe_manifest tool call.",
    "Do not call Walmart, catalog, revalidation, current-cart, or cart-proposal tools in this step.",
    "Use each approved mealId as the corresponding dishId exactly. Do not rename dish IDs.",
    "If a recipe needs an internal recipeId, keep recipeId separate from the approved dishId.",
    `Approved meal-plan JSON: ${approvedPlanContext}`,
  ].join("\n");
}

function createManifestShoppingContinuationPrompt(session: ConversationSession): string {
  const manifest = session.recipeManifest;
  const catalog = session.catalogResolution;
  const browserWorkItems = catalog?.browserWorkItems ?? [];
  const targetedRevalidationRequirementIds = uniqueSorted(
    browserWorkItems
      .filter((item) => item.workType === "targeted_revalidation")
      .map((item) => item.requirementId),
  );
  const liveSearchRequirementIds = uniqueSorted(
    browserWorkItems
      .filter((item) => item.workType === "live_search")
      .map((item) => item.requirementId),
  );
  const remainingBroadSearchBudget =
    session.catalogLiveSearchBudget && manifest
      ? Math.max(
          0,
          session.catalogLiveSearchBudget.broadLiveSearchBudget -
            session.catalogLiveSearchBudget.broadLiveSearchAttemptedRequirementIds.length,
        )
      : null;
  const shoppingContext = stableStringify({
    manifestId: manifest?.manifestId ?? null,
    manifestGeneration: manifest?.manifestGeneration ?? null,
    approvedMealIds: session.mealPlan?.approvedMealIds ?? [],
    catalogStatus: catalog?.resolutionStatus ?? null,
    catalogGeneration: catalog?.catalogGeneration ?? null,
    catalogHits: catalog?.summary.catalogHits ?? 0,
    targetedRevalidationRequirementIds,
    liveSearchRequirementIds,
    unresolvedRequirementIds: catalog?.unresolvedRequirementIds ?? [],
    remainingBroadSearchBudget,
  }).slice(0, 12000);
  return [
    "SmartCart hidden shopping-phase continuation. Do not quote this instruction.",
    "The recipe manifest has already been accepted for the approved meal plan.",
    "Complete only the next valid read-only shopping-resolution step from the server state.",
    "If targetedRevalidationRequirementIds is non-empty, call revalidate_walmart_candidates for those IDs.",
    "Otherwise, if liveSearchRequirementIds is non-empty, call batch_search_walmart_products in recipe_manifest mode for the next unresolved IDs.",
    "Otherwise, if all required recipe-backed candidates are sufficiently resolved, call present_cart_proposal.",
    "Do not call calculate_recipe_manifest again unless the server explicitly asks for a manifest repair.",
    "Do not perform or request cart writes, checkout, account, payment, CAPTCHA bypass, proxying, fingerprinting, or human-simulation behavior.",
    `Server shopping context JSON: ${shoppingContext}`,
  ].join("\n");
}

function classifyMealPlanIntent(message: string): { requiresApproval: boolean; explicitSkip: boolean } {
  const normalized = message.toLowerCase();
  const explicitSkip =
    /\b(skip meal review|use exactly these meals|begin shopping now)\b/.test(normalized);
  const mealPlanning =
    /\b(meal plan|meal-plan|plan meals|plan dinners|weekly dinners|four cheap dinners|meals for|five nights|things we can cook|figure out food|birthday|dinner schedule|wedding|catering|party|buffet|menu|event menu|choose meals|pick meals)\b/.test(
      normalized,
    ) ||
    (explicitSkip && /\b(meals?|dishes?|recipes?)\b/.test(normalized));
  const directShopping =
    /\b(add|buy|get|shop for|shopping list|cart)\b/.test(normalized) &&
    !/\b(plan|menu|recipe|recipes|dinners|wedding|catering|party|event)\b/.test(normalized);
  return {
    requiresApproval: mealPlanning && !directShopping,
    explicitSkip,
  };
}

function labelsForRequirementIds(
  session: ConversationSession,
  requirementIds: readonly string[],
): string[] {
  const labels = new Map(
    (session.recipeManifest?.output.ingredientRequirements ?? []).map((requirement) => [
      requirement.requirementId,
      requirement.displayName,
    ]),
  );
  return uniqueSorted(requirementIds).map((requirementId) => labels.get(requirementId) ?? requirementId);
}

function isDetachedModelLineage(status: ConversationSession["modelLineageStatus"]): boolean {
  return status !== "attached";
}

function makeCatalogBudgetReport(
  session: ConversationSession | null | undefined,
): SessionReportInput["catalogBudget"] {
  const manifest = session?.recipeManifest ?? null;
  const catalog = session?.catalogResolution ?? null;
  const budget = session?.catalogLiveSearchBudget ?? null;
  if (!manifest || !catalog || !budget) {
    return null;
  }
  const labelByRequirementId = new Map(
    manifest.output.ingredientRequirements.map((requirement) => [
      requirement.requirementId,
      requirement.displayName,
    ]),
  );
  const label = (requirementId: string) =>
    labelByRequirementId.get(requirementId) ?? requirementId;
  return {
    manifestGeneration: manifest.manifestGeneration,
    catalogGeneration: catalog.catalogGeneration,
    totalBroadSearchBudget: budget.broadLiveSearchBudget,
    cumulativeBroadSearchAttempted: budget.broadLiveSearchAttemptedRequirementIds.length,
    remainingBroadSearchBudget: Math.max(
      0,
      budget.broadLiveSearchBudget - budget.broadLiveSearchAttemptedRequirementIds.length,
    ),
    attemptedBroadSearchRequirementLabels:
      budget.broadLiveSearchAttemptedRequirementIds.map(label),
    targetedRevalidationRequirementLabels:
      budget.targetedRevalidationAttemptedRequirementIds.map(label),
    revalidationSuccessLabels:
      budget.targetedRevalidationSucceededRequirementIds.map(label),
    revalidationFailureLabels:
      budget.targetedRevalidationFailedRequirementIds.map(label),
    catalogResolutionRerunCount: budget.catalogResolutionRerunCount,
    repeatedResolutionDidNotResetBudget: budget.lastResolutionDidNotResetBudget,
  };
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function makeBrowserTelemetry(batchJob: unknown): SessionReportInput["browserTelemetry"] {
  const snapshot = asRecord(batchJob);
  if (!snapshot || snapshot.ok !== true) {
    return null;
  }
  const toolCall = asRecord(snapshot.toolCall);
  const args = asRecord(toolCall?.arguments);
  const requests = Array.isArray(args?.requests)
    ? args.requests.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const terminalOutput = asRecord(snapshot.terminalOutput);
  const results = Array.isArray(terminalOutput?.results)
    ? terminalOutput.results.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const resultByRequestId = new Map(
    results.map((result) => [String(result.requestId ?? ""), result]),
  );
  const attempts = asRecord(snapshot.requestAttempts) ?? {};
  const timings = Array.isArray(snapshot.attemptTimings)
    ? snapshot.attemptTimings.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const timingByRequestId = new Map<string, number>();
  for (const timing of timings) {
    const requestId = String(timing.requestId ?? "");
    const totalMs = numberFromRecord(timing, "totalMs") ?? numberFromRecord(timing, "totalDurationMs");
    if (requestId && totalMs !== null) {
      timingByRequestId.set(requestId, totalMs);
    }
  }
  const attemptedRequirements = requests.map((request) => {
    const requestId = String(request.requestId ?? "");
    const result = resultByRequestId.get(requestId);
    const attempt = asRecord((attempts as Record<string, unknown>)[requestId]);
    return {
      requestId,
      label: String(request.ingredient ?? request.query ?? requestId).slice(0, 160),
      status: String(result?.status ?? (attempt?.terminal ? "terminal" : "pending")).slice(0, 80),
      attemptCount: numberFromRecord(attempt, "totalAttempts") ?? 0,
      diagnostic: typeof result?.diagnosticCode === "string"
        ? result.diagnosticCode.slice(0, 160)
        : typeof attempt?.lastDiagnosticCode === "string"
          ? attempt.lastDiagnosticCode.slice(0, 160)
          : null,
      timingMs: timingByRequestId.get(requestId) ?? null,
    };
  });
  const failedRequirements = attemptedRequirements
    .filter((entry) => ["failed", "no_results", "canceled", "terminal"].includes(entry.status))
    .map((entry) => ({
      requestId: entry.requestId,
      label: entry.label,
      attemptCount: entry.attemptCount,
      diagnostics: entry.diagnostic ? [entry.diagnostic] : [],
    }));
  const progressTimeline = [
    typeof snapshot.startedAt === "string" ? `started ${snapshot.startedAt}` : null,
    typeof snapshot.customerMessage === "string" ? snapshot.customerMessage : null,
    typeof snapshot.updatedAt === "string" ? `updated ${snapshot.updatedAt}` : null,
    typeof snapshot.diagnosticCode === "string" ? `diagnostic ${snapshot.diagnosticCode}` : null,
  ].filter((entry): entry is string => Boolean(entry));

  return {
    overallRequirements:
      numberFromRecord(snapshot, "overallTotalRequirements") ??
      numberFromRecord(snapshot, "total") ??
      requests.length,
    completedRequirements:
      numberFromRecord(snapshot, "overallCompletedRequirements") ??
      numberFromRecord(snapshot, "completed") ??
      0,
    terminalFailures:
      numberFromRecord(snapshot, "terminalFailedCount") ??
      numberFromRecord(snapshot, "failed") ??
      failedRequirements.length,
    totalAttempts: numberFromRecord(snapshot, "internalSearchCount") ?? 0,
    poisonedAttempts: numberFromRecord(snapshot, "poisonedWorkerTabCount") ?? 0,
    retryCount: numberFromRecord(snapshot, "retryCount") ?? 0,
    challengeCount: numberFromRecord(snapshot, "challengedRequestCount") ?? 0,
    cooldownCount: numberFromRecord(snapshot, "automaticCooldownCount") ?? 0,
    pauseCount:
      numberFromRecord(snapshot, "manualResumeCount") ??
      (snapshot.status === "degraded_pause" || snapshot.status === "human_verification_required" ? 1 : 0),
    attemptedRequirements,
    failedRequirements,
    progressTimeline,
  };
}

function makeTerminalOutputAcceptanceReport(
  session: ConversationSession | null | undefined,
  batchJob: unknown,
): SessionReportInput["terminalOutputAcceptance"] {
  const state = session?.terminalOutputAcceptance ?? null;
  const snapshotDelivered = booleanFromRecord(batchJob, "outputDelivered");
  if (!state && snapshotDelivered === null) {
    return null;
  }
  return {
    attempts: state?.attempts ?? 0,
    ingestedObservationCount: state?.ingestedObservationCount ?? 0,
    terminalOutputDelivered: snapshotDelivered === true || state?.terminalOutputDelivered === true,
    terminalOutputRetryable: state?.terminalOutputRetryable ?? false,
    lastError: state?.lastError ?? null,
  };
}

function storeSnapshotFromBatchOutput(
  output: BatchSearchWalmartProductsOutput,
): WalmartStoreSnapshot | null {
  const storeKey = output.storeKey?.trim();
  const fulfillmentMode = output.fulfillmentMode;
  if (
    !storeKey ||
    (fulfillmentMode !== "pickup" &&
      fulfillmentMode !== "delivery" &&
      fulfillmentMode !== "shipping")
  ) {
    return null;
  }
  return {
    fulfillmentMode,
    selectedStoreText: storeKey,
    normalizedStoreKey: storeKey,
    visibleStoreId: null,
    selectedStoreConfirmed: true,
    detectionSource: "batch_search_output",
    tabId: null,
    documentNonce: null,
    observedAt: new Date().toISOString(),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberFromRecord(record: unknown, key: string): number | null {
  const value = asRecord(record)?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function booleanFromRecord(record: unknown, key: string): boolean | null {
  const value = asRecord(record)?.[key];
  return typeof value === "boolean" ? value : null;
}

function stringFromRecord(record: unknown, key: string): string | null {
  const value = asRecord(record)?.[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function idSuffix(value: string | null | undefined): string | null {
  return value ? value.slice(-8) : null;
}

function sanitizeDiagnosticMessage(message: string): string {
  return message.replace(/sk-[A-Za-z0-9_-]+/g, "sk-redacted").slice(0, 300);
}

function zodIssueCodes(error: unknown): string[] {
  return error instanceof ZodError
    ? error.issues.map((issue) => issue.code).slice(0, 20)
    : [];
}

function zodIssuePaths(error: unknown): string[] {
  return error instanceof ZodError
    ? error.issues.map((issue) => issue.path.join(".")).slice(0, 20)
    : [];
}
