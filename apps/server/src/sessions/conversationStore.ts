import { createHash, randomUUID } from "node:crypto";
import {
  parseBatchSearchExecutionInput,
  type BatchSearchWalmartProductsInput,
  type BatchSearchWalmartProductsExecutionInput,
  type BatchSearchWalmartProductsOutput,
  type BatchSearchWalmartRequest,
  type ChatResponse,
  type MealPlanDraft,
  type ModelRevalidateWalmartCandidatesInput,
  type ProductCandidate,
  type RevalidateWalmartCandidatesInput,
  type RevalidateWalmartCandidatesOutput,
  type RetailerContext,
  type ShoppingJobPhase,
  type SmartCartToolName,
  type ToolCall,
  type WalmartStoreSnapshot,
} from "@smartcart/contracts";
import type {
  CatalogFreshness,
  CatalogResolution,
  CatalogResolutionSummary,
  CatalogSource,
  RetailerOffer,
  VerificationRequirement,
} from "@smartcart/catalog-core";
import type { RecipeManifestInput, RecipeManifestOutput } from "@smartcart/recipe-core";
import type {
  CatalogBrowserWorkItem,
  RecipeCatalogResolutionResult,
} from "../catalog/catalogResolutionService.js";

export interface RegisteredCandidate {
  candidateId: string;
  itemId: string | null;
  canonicalProductUrl: string;
  title: string;
  normalizedTitle: string;
  brand: string | null;
  sizeText: string | null;
  currentPrice: number | null;
  unitPriceText: string | null;
  inStock: boolean;
  fulfillmentText: string | null;
  sponsored: boolean;
  addButtonVisible: boolean;
  sourceQuery: string;
  observedAt: string;
}

export interface RecipeCandidateCoverageRecord {
  manifestId: string;
  manifestGeneration: number;
  requirementId: string;
  batchId: string;
  requestId: string;
  candidateIds: string[];
  observedAt: string;
  resultStatus: BatchSearchWalmartProductsOutput["results"][number]["status"];
  selectedCandidateId: string | null;
  manifestCartCoverage: BatchSearchWalmartProductsOutput["results"][number]["manifestCartCoverage"] | null;
}

export interface RecipeCandidateObservation {
  manifestId: string;
  manifestGeneration: number;
  requirementId: string;
  candidateId: string;
  requestId: string;
  batchId: string;
  storeKey: string;
  fulfillmentMode: string;
  extensionBuild: string;
  observedAt: string;
  resultStatus: BatchSearchWalmartProductsOutput["results"][number]["status"];
}

export type ModelLineageStatus =
  | "attached"
  | "detached_after_deterministic_finalization"
  | "detached_after_terminal_proposal"
  | "detached_after_terminal_meal_plan";

export type ProposalOrigin = "model_present_cart_proposal" | "deterministic_catalog_backed";

export type ProposalLifecycleStatus =
  | "not_ready"
  | "ready_to_finalize"
  | "finalizing"
  | "proposal_created"
  | "proposal_response_returned"
  | "proposal_ui_acknowledged"
  | "proposal_replaced"
  | "proposal_update_failed"
  | "retryable_failure";

export type ProposalRevisionStatus = "idle" | "updating" | "replacement_ready" | "update_failed";

export interface ManifestReconciliationState {
  priorManifestId: string | null;
  revisedManifestId: string | null;
  reusedRequirementIds: string[];
  quantityChangedRequirementIds: string[];
  addedRequirementIds: string[];
  removedRequirementIds: string[];
  incompatibleRequirementIds: string[];
  addedRequirementLabels: string[];
  removedRequirementLabels: string[];
}

export interface ConversationMealPlanState {
  planId: string;
  version: number;
  planHash: string;
  draft: MealPlanDraft;
  status: "draft" | "revising" | "approved" | "superseded";
  approvalMode: "meal_plan_card" | "exact_meal_bypass";
  approvedMealIds: string[];
  approvedPlanHash: string | null;
  approvedAt: string | null;
  conversationId: string;
  terminalMealPlanCallIdSuffix: string | null;
  terminalMealPlanResponseIdSuffix: string | null;
  terminalMealPlanLineageDetached: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MealPlanRevisionTransactionState {
  revisionId: string;
  status:
    | "idle"
    | "updating_selections"
    | "regenerating"
    | "replacement_ready"
    | "update_failed"
    | "approved"
    | "canceled";
  planId: string | null;
  priorPlanHash: string | null;
  currentPlanHash: string | null;
  priorPlanVersion: number | null;
  currentPlanVersion: number | null;
  selectedKeepMealIds: string[];
  selectedReplaceMealIds: string[];
  selectedRemoveMealIds: string[];
  mealSelectionSyncSucceeded: boolean;
  mealPlanRevisionAttempted: boolean;
  mealPlanRevisionSucceeded: boolean;
  preservedMealCount: number;
  replacedMealCount: number;
  removedMealCount: number;
  mealPlanCanceled: boolean;
  approvalBlockedReason: string | null;
  approvedMealIds: string[];
  manifestMealIds: string[];
  approvedMealsMatchManifest: boolean | null;
  lastSuccessfulRegeneration: {
    priorPlanVersion: number;
    revisedPlanVersion: number;
    preservedMealCount: number;
    replacedMealCount: number;
    removedMealCount: number;
  } | null;
  startedAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface ProposalRevisionTransactionState {
  revisionId: string;
  status: "started" | "manifest_revised" | "succeeded" | "failed";
  priorProposalHash: string | null;
  revisedProposalHash: string | null;
  priorManifestId: string | null;
  revisedManifestId: string | null;
  manifestRevisionAttempted: boolean;
  manifestRevisionSucceeded: boolean;
  reusedRequirementIds: string[];
  quantityChangedRequirementIds: string[];
  addedRequirementIds: string[];
  removedRequirementIds: string[];
  addedRequirementLabels: string[];
  removedRequirementLabels: string[];
  catalogWorkRequirementIds: string[];
  startedAt: string;
  completedAt: string | null;
  errorStage: string | null;
  errorCode: string | null;
}

export interface RecipeProposalFinalizationState {
  manifestId: string;
  manifestGeneration: number;
  catalogGeneration: number;
  status: ProposalLifecycleStatus;
  proposalOrigin: ProposalOrigin | null;
  attemptCount: number;
  lastStage: string | null;
  lastErrorCode: string | null;
  selectedCandidateIds: string[];
  createdProposalHash: string | null;
  supersededProposalHashSuffix: string | null;
  proposalCreated: boolean;
  proposalResponseReturned: boolean;
  proposalUiAcknowledged: boolean;
  proposalDelivered: boolean;
  proposalRevisionStatus: ProposalRevisionStatus;
  priorProposalPreserved: boolean;
  priorManifestId: string | null;
  revisedManifestId: string | null;
  manifestRevisionAttempted: boolean;
  manifestRevisionSucceeded: boolean;
  reusedRequirementCount: number;
  quantityChangedCount: number;
  addedRequirementLabels: string[];
  removedRequirementLabels: string[];
  catalogWorkRequirementLabels: string[];
  postToolOutputAccepted: boolean;
  revalidationOutputAccepted: boolean;
  revalidationIngestedCount: number;
  storeContextConfirmedCount: number;
  contextUnconfirmedCount: number;
  expectedStoreKey: string | null;
  observedStoreKey: string | null;
  expectedFulfillmentMode: string | null;
  observedFulfillmentMode: string | null;
  exactContextConfirmedCount: number;
  contextUnconfirmedRequirementLabels: string[];
  contextRetryCount: number;
  manifestCandidatesLinkedCount: number;
  catalogResolutionStatus: string | null;
  catalogRequiredLiveVerificationCount: number;
  modelContinuationAttempted: boolean;
  modelContinuationSucceeded: boolean;
  openAiRequestAttempted: boolean;
  openAiRequestSucceeded: boolean;
  openAiResponseParsed: boolean;
  localWorkflowTransitionAttempted: boolean;
  localWorkflowTransitionSucceeded: boolean;
  localWorkflowErrorStage: string | null;
  localWorkflowErrorCode: string | null;
  modelLineageStatus: ModelLineageStatus;
  detachedResponseIdSuffix: string | null;
  continuationContextCreated: boolean;
  terminalProposalCallIdSuffix: string | null;
  terminalProposalResponseIdSuffix: string | null;
  terminalProposalLineageDetached: boolean;
  followUpPreviousResponseIdUsed: boolean;
  followUpErrorStage: string | null;
  followUpErrorCode: string | null;
  deterministicFinalizationAttempted: boolean;
  deterministicFinalizationSucceeded: boolean;
  sanitizedTechnicalMessage: string | null;
  responseIdSuffix: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthoritativeContinuationContext {
  manifestId: string;
  manifestGeneration: number;
  activeManifestId: string;
  activeManifestGeneration: number;
  normalizedManifestInput: RecipeManifestInput | null;
  proposalSummary: string;
  selectedRequirementLabels: string[];
  selectedCandidateLabels: string[];
  selectedProducts: Array<{
    requirementId: string | null;
    requestedItem: string;
    candidateId: string;
    title: string;
    quantity: number;
  }>;
  storeLabel: string | null;
  storeKey: string | null;
  fulfillmentMode: string | null;
  liveWritesEnabled: boolean;
  createdAt: string;
}

export interface ManifestRevisionState {
  turnId: string;
  count: number;
  inputHashes: string[];
  outputHashes: string[];
  blockedOutputHashes: string[];
}

export interface WorkflowOrchestrationDiagnostics {
  workflowPhase: string;
  mixedPhaseStepDetected: boolean;
  mixedPhaseRecoveryAttempts: number;
  mixedPhaseRecoverySucceeded: boolean;
  deferredToolNames: string[];
  manifestBuildAttempts: number;
  manifestRepairAttempts: number;
  manifestBuildSucceeded: boolean;
  manifestLifecycleStatus:
    | "not_started"
    | "constructing"
    | "constructed"
    | "audit_blocked"
    | "plan_mismatch"
    | "pantry_mismatch"
    | "repairing"
    | "repair_exhausted"
    | "shopping_ready";
  manifestObjectCreated: boolean;
  manifestSchemaValid: boolean;
  manifestAuditPassed: boolean;
  approvedPlanSemanticsPassed: boolean;
  pantryReconciliationPassed: boolean;
  manifestShoppingReady: boolean;
  blockingAuditIssueCodes: string[];
  blockingAuditIssuePaths: string[];
  blockingRecipeIds: string[];
  blockingIngredientIds: string[];
  approvedMealIdMatch: boolean | null;
  approvedMealSemanticMatch: boolean | null;
  missingApprovedIngredientLabels: string[];
  transformedApprovedIngredientMappings: string[];
  unexpectedManifestIngredientLabels: string[];
  pantryInputLabels: string[];
  pantryCanonicalMappings: string[];
  pantryExcludedRequirementLabels: string[];
  pantryUnmatchedLabels: string[];
  pantryConflicts: string[];
  broadSearchRequiredCount: number;
  broadSearchTrancheSizes: number[];
  broadSearchRemainingCount: number;
  shoppingPhaseRecoveryAttempts: number;
  shoppingPhaseRecoverySucceeded: boolean;
  manifestRepairSucceeded: boolean;
  lastRecoverableCode: string | null;
  selectionSyncSource: "explicit_selection_update" | "approval_confirmation" | "restored_authoritative_state" | null;
  updatedAt: string;
}

export type ConversationStatus = "idle" | "running" | "waiting_for_tools" | "completed" | "error";

export type PendingToolCallStatus = "pending" | "completed";

export interface PendingToolCall {
  callId: string;
  toolName: SmartCartToolName;
  arguments: Record<string, unknown>;
  argumentsHash: string;
  turnId: string;
  openAIResponseId: string;
  status: PendingToolCallStatus;
  issuedAt: string;
}

export interface ProcessedToolOutput {
  callId: string;
  toolName: SmartCartToolName;
  turnId: string;
  openAIResponseId: string;
  normalizedOutput: string;
  outputHash: string;
  receivedAt: string;
}

export interface ResponseHistoryItem {
  responseId: string;
  turnId: string;
  output: unknown[];
  receivedAt: string;
}

export interface ShoppingJobState {
  jobId: string;
  phase: ShoppingJobPhase;
  totalRequestCount: number;
  completedCount: number;
  failedCount: number;
  candidateCount: number;
  cacheHitCount: number;
  retryCount: number;
  latestBatchId: string | null;
  successfulRequestIds: string[];
  failedRequestIds: string[];
  startedAt: string;
  updatedAt: string;
}

export interface TerminalOutputAcceptanceState {
  stage: "BATCH_TERMINAL_OUTPUT_ACCEPTANCE";
  attempts: number;
  toolName: string;
  jobIdSuffix: string | null;
  batchIdSuffix: string | null;
  ingestionAttempted: boolean;
  ingestionCompleted: boolean;
  ingestedObservationCount: number;
  catalogResolutionBeforeGeneration: number | null;
  catalogResolutionAfterGeneration: number | null;
  catalogHitsBefore: number | null;
  catalogHitsAfter: number | null;
  catalogResolutionReran: boolean;
  terminalOutputRetryable: boolean;
  terminalOutputDelivered: boolean;
  lastError: string | null;
  issueCodes: string[];
  issuePaths: string[];
  updatedAt: string;
}

export interface ConversationRecipeManifestState {
  manifestId: string;
  manifestGeneration: number;
  sourceHash: string;
  normalizedInputHash: string;
  normalizedInput: RecipeManifestInput | null;
  output: RecipeManifestOutput;
  auditStatus: RecipeManifestOutput["auditStatus"];
  createdAt: string;
  originatingTurnId: string;
  searchedRequirementIds: string[];
  unresolvedRequirementIds: string[];
  candidateCoverageState: Record<string, RecipeCandidateCoverageRecord>;
}

export interface ConversationCatalogResolutionRecord {
  requirementId: string;
  providerSource: CatalogSource;
  selectedOffer: RetailerOffer | null;
  alternatives: CatalogResolution["alternatives"];
  freshness: CatalogFreshness;
  verificationRequirements: VerificationRequirement[];
  liveVerificationRequired: boolean;
  liveSearchRequired: boolean;
  proposalState: CatalogResolution["proposalState"];
  status: CatalogResolution["status"];
  unresolvedReason: string | null;
}

export interface ConversationCatalogResolutionState {
  manifestId: string;
  manifestGeneration: number;
  catalogGeneration: number;
  resolutionStatus: "complete" | "complete_with_estimates" | "incomplete_review_required" | "blocked";
  summary: CatalogResolutionSummary;
  records: ConversationCatalogResolutionRecord[];
  browserWorkItems: CatalogBrowserWorkItem[];
  liveSearchBudget: number;
  liveSearchBudgetUsed: number;
  unresolvedRequirementIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ConversationCatalogLiveSearchBudgetState {
  manifestId: string;
  manifestGeneration: number;
  broadLiveSearchBudget: number;
  broadLiveSearchAttemptedRequirementIds: string[];
  broadLiveSearchCompletedRequirementIds: string[];
  broadLiveSearchFailedRequirementIds: string[];
  targetedRevalidationAttemptedRequirementIds: string[];
  targetedRevalidationSucceededRequirementIds: string[];
  targetedRevalidationFailedRequirementIds: string[];
  targetedRevalidationContextUnconfirmedRequirementIds: string[];
  targetedRevalidationContextBlockedRequirementIds: string[];
  targetedRevalidationContextRetryRequirementIds: string[];
  catalogExpansionAuthorizationCount: number;
  catalogResolutionRerunCount: number;
  lastResolutionDidNotResetBudget: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationSession {
  id: string;
  activeTurnId: string | null;
  status: ConversationStatus;
  lastOpenAIResponseId: string | null;
  responseHistory: ResponseHistoryItem[];
  modelLineageStatus: ModelLineageStatus;
  detachedResponseIdSuffix: string | null;
  authoritativeContinuationContext: AuthoritativeContinuationContext | null;
  activeProposalOrigin: ProposalOrigin | null;
  activeProposalHash: string | null;
  activeProposalManifestId: string | null;
  activeProposalLifecycle: ProposalLifecycleStatus | null;
  pendingToolCalls: PendingToolCall[];
  processedToolOutputs: Map<string, ProcessedToolOutput>;
  processedToolOutputBatches: Map<string, ChatResponse>;
  candidates: Map<string, RegisteredCandidate>;
  recipeCandidateObservations?: Map<string, RecipeCandidateObservation>;
  recipeManifest?: ConversationRecipeManifestState | null;
  catalogResolution?: ConversationCatalogResolutionState | null;
  catalogLiveSearchBudget?: ConversationCatalogLiveSearchBudgetState | null;
  recipeProposalFinalization?: RecipeProposalFinalizationState | null;
  mealPlan?: ConversationMealPlanState | null;
  mealPlanApprovalRequired?: boolean;
  mealPlanRevisionTransaction?: MealPlanRevisionTransactionState | null;
  mealPlanOperationResults?: Map<string, unknown>;
  proposalRevisionTransaction?: ProposalRevisionTransactionState | null;
  manifestRevisionState?: ManifestRevisionState | null;
  workflowDiagnostics?: WorkflowOrchestrationDiagnostics | null;
  latestConfirmedStore: WalmartStoreSnapshot | null;
  shoppingJob: ShoppingJobState | null;
  terminalOutputAcceptance?: TerminalOutputAcceptanceState | null;
  manifestReconciliation?: ManifestReconciliationState | null;
  createdAt: Date;
  updatedAt: Date;
}

export class ConversationStore {
  private readonly sessions = new Map<string, ConversationSession>();
  private readonly locks = new Map<string, Promise<void>>();

  public get(id: string | undefined): ConversationSession | null {
    if (!id) {
      return null;
    }
    const existing = this.sessions.get(id) ?? null;
    if (existing) {
      existing.updatedAt = new Date();
    }
    return existing;
  }

  public create(): ConversationSession {
    const session: ConversationSession = {
      id: randomUUID(),
      activeTurnId: null,
      status: "idle",
      lastOpenAIResponseId: null,
      responseHistory: [],
      modelLineageStatus: "attached",
      detachedResponseIdSuffix: null,
      authoritativeContinuationContext: null,
      activeProposalOrigin: null,
      activeProposalHash: null,
      activeProposalManifestId: null,
      activeProposalLifecycle: null,
      pendingToolCalls: [],
      processedToolOutputs: new Map(),
      processedToolOutputBatches: new Map(),
      candidates: new Map(),
      recipeCandidateObservations: new Map(),
      recipeManifest: null,
      catalogResolution: null,
      catalogLiveSearchBudget: null,
      recipeProposalFinalization: null,
      mealPlan: null,
      mealPlanApprovalRequired: false,
      mealPlanRevisionTransaction: null,
      mealPlanOperationResults: new Map(),
      proposalRevisionTransaction: null,
      manifestRevisionState: null,
      workflowDiagnostics: null,
      latestConfirmedStore: null,
      shoppingJob: null,
      terminalOutputAcceptance: null,
      manifestReconciliation: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  public getOrCreate(id?: string): ConversationSession {
    return this.get(id) ?? this.create();
  }

  public update(session: ConversationSession): void {
    session.updatedAt = new Date();
    this.sessions.set(session.id, session);
  }

  public delete(id: string): boolean {
    return this.sessions.delete(id);
  }

  public async withConversationLock<T>(conversationId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(conversationId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.catch(() => undefined).then(() => current);
    this.locks.set(conversationId, chained);

    await previous.catch(() => undefined);
    try {
      return await run();
    } finally {
      release();
      if (this.locks.get(conversationId) === chained) {
        this.locks.delete(conversationId);
      }
    }
  }
}

export function normalizeCandidateTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function registerCandidate(
  session: ConversationSession,
  candidate: ProductCandidate,
  sourceQuery: string,
  observedAt = new Date(),
  linkage: {
    manifestId?: string | null;
    requirementId?: string | null;
    originatingRequestId?: string | null;
    batchId?: string | null;
    storeKey?: string | null;
    fulfillmentMode?: string | null;
    extensionBuild?: string | null;
    resultStatus?: RecipeCandidateObservation["resultStatus"];
  } = {},
): RegisteredCandidate {
  const record: RegisteredCandidate = {
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    canonicalProductUrl: candidate.productUrl,
    title: candidate.title,
    normalizedTitle: normalizeCandidateTitle(candidate.title),
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    currentPrice: candidate.currentPrice,
    unitPriceText: candidate.unitPriceText,
    inStock: candidate.inStock,
    fulfillmentText: candidate.fulfillmentText,
    sponsored: candidate.sponsored,
    addButtonVisible: candidate.addButtonVisible,
    sourceQuery,
    observedAt: observedAt.toISOString(),
  };
  session.candidates.set(record.candidateId, record);
  if (linkage.manifestId && linkage.requirementId) {
    recordRecipeCandidateObservation(session, {
      manifestId: linkage.manifestId,
      manifestGeneration: session.recipeManifest?.manifestId === linkage.manifestId
        ? session.recipeManifest.manifestGeneration
        : 0,
      requirementId: linkage.requirementId,
      candidateId: record.candidateId,
      requestId: linkage.originatingRequestId ?? linkage.requirementId,
      batchId: linkage.batchId ?? "manual",
      storeKey: linkage.storeKey ?? "unknown-store",
      fulfillmentMode: linkage.fulfillmentMode ?? "unknown",
      extensionBuild: linkage.extensionBuild ?? "unknown",
      observedAt: record.observedAt,
      resultStatus: linkage.resultStatus ?? "complete",
    });
  }
  return record;
}

export function recipeCandidateObservationKey(
  manifestId: string,
  manifestGeneration: number,
  requirementId: string,
  candidateId: string,
): string {
  return [manifestId, manifestGeneration, requirementId, candidateId].join("::");
}

export function recordRecipeCandidateObservation(
  session: ConversationSession,
  observation: RecipeCandidateObservation,
): void {
  session.recipeCandidateObservations ??= new Map();
  session.recipeCandidateObservations.set(
    recipeCandidateObservationKey(
      observation.manifestId,
      observation.manifestGeneration,
      observation.requirementId,
      observation.candidateId,
    ),
    observation,
  );
}

export function getFreshRecipeCandidateObservation(
  session: ConversationSession,
  options: {
    manifestId: string;
    manifestGeneration: number;
    requirementId: string;
    candidateId: string;
    maxAgeMs?: number;
    storeKey?: string | null;
    fulfillmentMode?: string | null;
    extensionBuild?: string | null;
  },
): RecipeCandidateObservation {
  const observation = session.recipeCandidateObservations?.get(
    recipeCandidateObservationKey(
      options.manifestId,
      options.manifestGeneration,
      options.requirementId,
      options.candidateId,
    ),
  );
  if (!observation) {
    throw new Error("RECIPE_CANDIDATE_NOT_ALLOWED");
  }
  const observedAt = Date.parse(observation.observedAt);
  const maxAgeMs = options.maxAgeMs ?? 2 * 60 * 60 * 1000;
  if (!Number.isFinite(observedAt) || Date.now() - observedAt > maxAgeMs) {
    throw new Error("RECIPE_CANDIDATE_STALE");
  }
  if (options.storeKey && observation.storeKey !== "unknown-store" && observation.storeKey !== options.storeKey) {
    throw new Error("RECIPE_CANDIDATE_STALE");
  }
  if (
    options.fulfillmentMode &&
    observation.fulfillmentMode !== "unknown" &&
    observation.fulfillmentMode !== options.fulfillmentMode
  ) {
    throw new Error("RECIPE_CANDIDATE_STALE");
  }
  if (
    options.extensionBuild &&
    observation.extensionBuild !== "unknown" &&
    observation.extensionBuild !== options.extensionBuild
  ) {
    throw new Error("RECIPE_CANDIDATE_STALE");
  }
  return observation;
}

export function recordConfirmedStoreContext(
  session: ConversationSession,
  context: RetailerContext,
): WalmartStoreSnapshot | null {
  const store = context.storeContext ?? null;
  return recordConfirmedStoreSnapshot(session, store);
}

export function recordConfirmedStoreSnapshot(
  session: ConversationSession,
  store: WalmartStoreSnapshot | null | undefined,
): WalmartStoreSnapshot | null {
  if (!store?.selectedStoreConfirmed) {
    return null;
  }
  session.latestConfirmedStore = store;
  return store;
}

export function recordBatchSearchJobOutput(
  session: ConversationSession,
  output: BatchSearchWalmartProductsOutput,
  observedAt = new Date(),
): ShoppingJobState {
  const failedRequestIds = output.results
    .filter(
      (result) =>
        result.status === "failed" || result.status === "no_results" || result.status === "canceled",
    )
    .map((result) => result.requestId);
  const successfulRequestIds = output.results
    .filter((result) => result.status === "complete" || result.status === "already_satisfied")
    .map((result) => result.requestId);
  const phase: ShoppingJobPhase =
    output.status === "complete"
      ? "OPTIMIZING_CART"
      : output.status === "partial"
        ? "PARTIAL"
        : output.status === "canceled"
          ? "CANCELED"
          : output.status === "challenge"
            ? "FAILED"
            : "FAILED";
  const timestamp = observedAt.toISOString();
  const existing = session.shoppingJob?.jobId === output.jobId ? session.shoppingJob : null;
  const state: ShoppingJobState = {
    jobId: output.jobId,
    phase,
    totalRequestCount: output.results.length,
    completedCount: output.completedCount,
    failedCount: output.failedCount,
    candidateCount: output.candidateCount,
    cacheHitCount: output.cacheHitCount,
    retryCount: output.retryCount,
    latestBatchId: output.batchId,
    successfulRequestIds,
    failedRequestIds,
    startedAt: existing?.startedAt ?? timestamp,
    updatedAt: timestamp,
  };
  session.shoppingJob = state;
  return state;
}

export function recordRecipeManifestOutput(
  session: ConversationSession,
  output: RecipeManifestOutput,
  originatingTurnId: string,
  observedAt = new Date(),
  normalizedInput: RecipeManifestInput | null = null,
): ConversationRecipeManifestState {
  const requiredRequirementIds = output.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map((requirement) => requirement.requirementId);
  const existing =
    session.recipeManifest?.manifestId === output.manifestId ? session.recipeManifest : null;
  const sameGeneration =
    existing &&
    existing.originatingTurnId === originatingTurnId &&
    existing.normalizedInputHash === output.normalizedInputHash;
  const priorManifest = session.recipeManifest ?? null;
  const searchedRequirementIds = sameGeneration ? existing.searchedRequirementIds : [];
  const unresolvedRequirementIds = requiredRequirementIds.filter(
    (requirementId) => !searchedRequirementIds.includes(requirementId),
  );
  const revisionChangesManifest =
    priorManifest &&
    (priorManifest.manifestId !== output.manifestId ||
      priorManifest.sourceHash !== output.sourceHash ||
      priorManifest.normalizedInputHash !== output.normalizedInputHash);
  const reconciliation = !sameGeneration && revisionChangesManifest
    ? reconcileManifestRevision(session, priorManifest, output)
    : null;
  const reconciledSearchedRequirementIds = reconciliation
    ? uniqueSorted([
        ...searchedRequirementIds,
        ...reconciliation.reusedRequirementIds,
        ...reconciliation.quantityChangedRequirementIds,
      ])
    : searchedRequirementIds;
  const state: ConversationRecipeManifestState = {
    manifestId: output.manifestId,
    manifestGeneration: sameGeneration
      ? existing.manifestGeneration
      : (priorManifest?.manifestGeneration ?? 0) + 1,
    sourceHash: output.sourceHash,
    normalizedInputHash: output.normalizedInputHash,
    normalizedInput: normalizedInput ?? existing?.normalizedInput ?? null,
    output,
    auditStatus: output.auditStatus,
    createdAt: sameGeneration ? existing.createdAt : observedAt.toISOString(),
    originatingTurnId,
    searchedRequirementIds: reconciledSearchedRequirementIds,
    unresolvedRequirementIds: reconciliation
      ? requiredRequirementIds.filter(
          (requirementId) => !new Set(reconciledSearchedRequirementIds).has(requirementId),
        )
      : unresolvedRequirementIds,
    candidateCoverageState: sameGeneration
      ? existing.candidateCoverageState
      : reconciliation?.candidateCoverageState ?? {},
  };
  session.recipeManifest = state;
  if (!sameGeneration) {
    session.catalogResolution = null;
    session.catalogLiveSearchBudget = null;
    session.recipeProposalFinalization = null;
    session.manifestReconciliation =
      revisionChangesManifest && priorManifest
        ? reconciliation?.summary ?? {
            priorManifestId: priorManifest.manifestId,
            revisedManifestId: output.manifestId,
            reusedRequirementIds: [],
            quantityChangedRequirementIds: [],
            addedRequirementIds: requiredRequirementIds,
            removedRequirementIds: [],
            incompatibleRequirementIds: [],
            addedRequirementLabels: output.ingredientRequirements
              .filter((requirement) => requiredRequirementIds.includes(requirement.requirementId))
              .map((requirement) => requirement.displayName),
            removedRequirementLabels: [],
          }
        : null;
  }
  return state;
}

function reconcileManifestRevision(
  session: ConversationSession,
  prior: ConversationRecipeManifestState,
  output: RecipeManifestOutput,
): {
  candidateCoverageState: Record<string, RecipeCandidateCoverageRecord>;
  summary: ManifestReconciliationState;
  reusedRequirementIds: string[];
  quantityChangedRequirementIds: string[];
} {
  const priorRequirementsByKey = new Map(
    prior.output.ingredientRequirements.map((requirement) => [
      manifestRequirementSemanticKey(requirement),
      requirement,
    ]),
  );
  const revisedKeys = new Set<string>();
  const candidateCoverageState: Record<string, RecipeCandidateCoverageRecord> = {};
  const reusedRequirementIds: string[] = [];
  const quantityChangedRequirementIds: string[] = [];
  const addedRequirementIds: string[] = [];
  const incompatibleRequirementIds: string[] = [];
  const nextGeneration = prior.manifestGeneration + 1;

  for (const requirement of output.ingredientRequirements) {
    const semanticKey = manifestRequirementSemanticKey(requirement);
    revisedKeys.add(semanticKey);
    const previousRequirement = priorRequirementsByKey.get(semanticKey);
    if (!previousRequirement) {
      addedRequirementIds.push(requirement.requirementId);
      continue;
    }
    const previousCoverage = prior.candidateCoverageState[previousRequirement.requirementId];
    if (!previousCoverage || previousCoverage.candidateIds.length === 0) {
      incompatibleRequirementIds.push(requirement.requirementId);
      continue;
    }
    const quantityChanged = stableStringify(previousRequirement.remainingQuantity) !== stableStringify(requirement.remainingQuantity);
    if (quantityChanged) {
      quantityChangedRequirementIds.push(requirement.requirementId);
    } else {
      reusedRequirementIds.push(requirement.requirementId);
    }
    candidateCoverageState[requirement.requirementId] = {
      ...previousCoverage,
      manifestId: output.manifestId,
      manifestGeneration: nextGeneration,
      requirementId: requirement.requirementId,
      requestId: requirement.requirementId,
      selectedCandidateId: previousCoverage.selectedCandidateId,
      manifestCartCoverage: quantityChanged ? null : previousCoverage.manifestCartCoverage,
    };
    relinkRecipeCandidateObservations(session, prior, {
      previousRequirementId: previousRequirement.requirementId,
      revisedManifestId: output.manifestId,
      revisedManifestGeneration: nextGeneration,
      revisedRequirementId: requirement.requirementId,
    });
  }

  const removedRequirementIds = prior.output.ingredientRequirements
    .filter((requirement) => !revisedKeys.has(manifestRequirementSemanticKey(requirement)))
    .map((requirement) => requirement.requirementId);
  const addedRequirementLabels = output.ingredientRequirements
    .filter((requirement) => addedRequirementIds.includes(requirement.requirementId))
    .map((requirement) => requirement.displayName);
  const removedRequirementLabels = prior.output.ingredientRequirements
    .filter((requirement) => removedRequirementIds.includes(requirement.requirementId))
    .map((requirement) => requirement.displayName);

  return {
    candidateCoverageState,
    summary: {
      priorManifestId: prior.manifestId,
      revisedManifestId: output.manifestId,
      reusedRequirementIds: uniqueSorted(reusedRequirementIds),
      quantityChangedRequirementIds: uniqueSorted(quantityChangedRequirementIds),
      addedRequirementIds: uniqueSorted(addedRequirementIds),
      removedRequirementIds: uniqueSorted(removedRequirementIds),
      incompatibleRequirementIds: uniqueSorted(incompatibleRequirementIds),
      addedRequirementLabels: uniqueSorted(addedRequirementLabels),
      removedRequirementLabels: uniqueSorted(removedRequirementLabels),
    },
    reusedRequirementIds: uniqueSorted(reusedRequirementIds),
    quantityChangedRequirementIds: uniqueSorted(quantityChangedRequirementIds),
  };
}

function manifestRequirementSemanticKey(
  requirement: RecipeManifestOutput["ingredientRequirements"][number],
): string {
  return [
    requirement.ingredientId,
    requirement.displayName.toLowerCase().replace(/\s+/g, " ").trim(),
    requirement.form ?? "",
    requirement.dimension,
    requirement.required ? "required" : "optional",
  ].join("::");
}

function relinkRecipeCandidateObservations(
  session: ConversationSession,
  prior: ConversationRecipeManifestState,
  options: {
    previousRequirementId: string;
    revisedManifestId: string;
    revisedManifestGeneration: number;
    revisedRequirementId: string;
  },
): void {
  const observations = session.recipeCandidateObservations
    ? [...session.recipeCandidateObservations.values()]
    : [];
  for (const observation of observations) {
    if (
      observation.manifestId !== prior.manifestId ||
      observation.manifestGeneration !== prior.manifestGeneration ||
      observation.requirementId !== options.previousRequirementId
    ) {
      continue;
    }
    recordRecipeCandidateObservation(session, {
      ...observation,
      manifestId: options.revisedManifestId,
      manifestGeneration: options.revisedManifestGeneration,
      requirementId: options.revisedRequirementId,
      requestId: options.revisedRequirementId,
      observedAt: observation.observedAt,
    });
  }
}

export function recordCatalogResolutionState(
  session: ConversationSession,
  result: RecipeCatalogResolutionResult,
  observedAt = new Date(),
): ConversationCatalogResolutionState {
  const manifest = session.recipeManifest;
  if (!manifest || manifest.manifestId !== result.manifestId) {
    throw new Error("RECIPE_MANIFEST_NOT_FOUND");
  }
  const existing =
    session.catalogResolution?.manifestId === result.manifestId &&
    session.catalogResolution.manifestGeneration === manifest.manifestGeneration
      ? session.catalogResolution
      : null;
  const budgetState = ensureCatalogLiveSearchBudgetState(
    session,
    result.manifestId,
    manifest.manifestGeneration,
    result.broadLiveSearchBudget,
    observedAt,
  );
  const priorRerunCount = budgetState.catalogResolutionRerunCount;
  budgetState.catalogResolutionRerunCount += 1;
  budgetState.lastResolutionDidNotResetBudget = priorRerunCount > 0;
  budgetState.updatedAt = observedAt.toISOString();
  const catalogGeneration = (existing?.catalogGeneration ?? 0) + 1;
  const unresolved = new Set<string>([
    ...result.browserWorkItems.map((item) => item.requirementId),
    ...result.unresolvedRequirementIds,
  ]);
  const timestamp = observedAt.toISOString();
  const summary: CatalogResolutionSummary = {
    ...result.output.summary,
    liveSearchBudget: budgetState.broadLiveSearchBudget,
    liveSearchBudgetUsed: budgetState.broadLiveSearchAttemptedRequirementIds.length,
  };
  const state: ConversationCatalogResolutionState = {
    manifestId: result.manifestId,
    manifestGeneration: manifest.manifestGeneration,
    catalogGeneration,
    resolutionStatus:
      unresolved.size > 0 && result.output.status === "complete_with_estimates"
        ? "incomplete_review_required"
        : result.output.status,
    summary,
    records: result.output.resolutions.map((resolution) => ({
      requirementId: resolution.requirementId,
      providerSource: resolution.source,
      selectedOffer: resolution.selectedOffer,
      alternatives: resolution.alternatives,
      freshness: resolution.freshness,
      verificationRequirements: resolution.alternatives[0]?.verificationRequired ?? [],
      liveVerificationRequired: resolution.liveVerificationRequired,
      liveSearchRequired: resolution.liveSearchRequired,
      proposalState: resolution.proposalState,
      status: resolution.status,
      unresolvedReason: resolution.unresolvedReason,
    })),
    browserWorkItems: result.browserWorkItems,
    liveSearchBudget: result.broadLiveSearchBudget,
    liveSearchBudgetUsed: result.broadLiveSearchUsed,
    unresolvedRequirementIds: [...unresolved].sort((left, right) => left.localeCompare(right)),
    createdAt: existing?.createdAt ?? result.createdAt,
    updatedAt: timestamp,
  };
  session.catalogResolution = state;
  if (session.recipeManifest?.manifestId === result.manifestId) {
    const required = session.recipeManifest.output.ingredientRequirements
      .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
      .map((requirement) => requirement.requirementId);
    const catalogReady = result.output.resolutions
      .filter((resolution) => resolution.selectedOffer && !resolution.liveVerificationRequired)
      .map((resolution) => resolution.requirementId);
    const searched = new Set([...session.recipeManifest.searchedRequirementIds, ...catalogReady]);
    session.recipeManifest.searchedRequirementIds = [...searched].sort((left, right) =>
      left.localeCompare(right),
    );
    session.recipeManifest.unresolvedRequirementIds = required.filter(
      (requirementId) => !searched.has(requirementId) || unresolved.has(requirementId),
    );
  }
  return state;
}

export function recordCatalogCandidateCoverage(
  session: ConversationSession,
  options: {
    manifestId: string;
    requirementId: string;
    candidateId: string;
    source: CatalogSource;
    observedAt?: Date;
  },
): void {
  const manifest = getConversationRecipeManifest(session, options.manifestId);
  const observedAt = (options.observedAt ?? new Date()).toISOString();
  const existing = manifest.candidateCoverageState[options.requirementId];
  manifest.candidateCoverageState[options.requirementId] = {
    manifestId: manifest.manifestId,
    manifestGeneration: manifest.manifestGeneration,
    requirementId: options.requirementId,
    batchId: `catalog:${options.source}`,
    requestId: options.requirementId,
    candidateIds: uniqueSorted([...(existing?.candidateIds ?? []), options.candidateId]),
    observedAt,
    resultStatus: "complete",
    selectedCandidateId: existing?.selectedCandidateId ?? null,
    manifestCartCoverage: existing?.manifestCartCoverage ?? null,
  };
  recordRecipeCandidateObservation(session, {
    manifestId: manifest.manifestId,
    manifestGeneration: manifest.manifestGeneration,
    requirementId: options.requirementId,
    candidateId: options.candidateId,
    requestId: options.requirementId,
    batchId: `catalog:${options.source}`,
    storeKey: session.latestConfirmedStore?.normalizedStoreKey ?? "unknown-store",
    fulfillmentMode: session.latestConfirmedStore?.fulfillmentMode ?? "unknown",
    extensionBuild: "catalog",
    observedAt,
    resultStatus: "complete",
  });
}

export function ensureCatalogLiveSearchBudgetState(
  session: ConversationSession,
  manifestId: string,
  manifestGeneration: number,
  broadLiveSearchBudget: number,
  observedAt = new Date(),
): ConversationCatalogLiveSearchBudgetState {
  const existing =
    session.catalogLiveSearchBudget?.manifestId === manifestId &&
    session.catalogLiveSearchBudget.manifestGeneration === manifestGeneration
      ? session.catalogLiveSearchBudget
      : null;
  if (existing) {
    existing.broadLiveSearchBudget = broadLiveSearchBudget;
    existing.updatedAt = observedAt.toISOString();
    return existing;
  }
  const timestamp = observedAt.toISOString();
  const state: ConversationCatalogLiveSearchBudgetState = {
    manifestId,
    manifestGeneration,
    broadLiveSearchBudget,
    broadLiveSearchAttemptedRequirementIds: [],
    broadLiveSearchCompletedRequirementIds: [],
    broadLiveSearchFailedRequirementIds: [],
    targetedRevalidationAttemptedRequirementIds: [],
    targetedRevalidationSucceededRequirementIds: [],
    targetedRevalidationFailedRequirementIds: [],
    targetedRevalidationContextUnconfirmedRequirementIds: [],
    targetedRevalidationContextBlockedRequirementIds: [],
    targetedRevalidationContextRetryRequirementIds: [],
    catalogExpansionAuthorizationCount: 0,
    catalogResolutionRerunCount: 0,
    lastResolutionDidNotResetBudget: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  session.catalogLiveSearchBudget = state;
  return state;
}

export function recordBroadLiveSearchAttempt(
  session: ConversationSession,
  manifestId: string,
  requirementIds: readonly string[],
  observedAt = new Date(),
): ConversationCatalogLiveSearchBudgetState {
  const manifest = getConversationRecipeManifest(session, manifestId);
  const budget = ensureCatalogLiveSearchBudgetState(
    session,
    manifest.manifestId,
    manifest.manifestGeneration,
    session.catalogLiveSearchBudget?.broadLiveSearchBudget ?? Math.max(10, Math.ceil(requirementIds.length * 0.2)),
    observedAt,
  );
  budget.broadLiveSearchAttemptedRequirementIds = uniqueSorted([
    ...budget.broadLiveSearchAttemptedRequirementIds,
    ...requirementIds,
  ]);
  budget.updatedAt = observedAt.toISOString();
  return budget;
}

export function recordTargetedRevalidationAttempt(
  session: ConversationSession,
  manifestId: string,
  requirementIds: readonly string[],
  observedAt = new Date(),
): ConversationCatalogLiveSearchBudgetState {
  const manifest = getConversationRecipeManifest(session, manifestId);
  const budget = ensureCatalogLiveSearchBudgetState(
    session,
    manifest.manifestId,
    manifest.manifestGeneration,
    session.catalogLiveSearchBudget?.broadLiveSearchBudget ?? 0,
    observedAt,
  );
  budget.targetedRevalidationAttemptedRequirementIds = uniqueSorted([
    ...budget.targetedRevalidationAttemptedRequirementIds,
    ...requirementIds,
  ]);
  budget.updatedAt = observedAt.toISOString();
  return budget;
}

export function getConversationRecipeManifest(
  session: ConversationSession,
  manifestId: string | null | undefined,
): ConversationRecipeManifestState {
  if (!manifestId) {
    throw new Error("RECIPE_MANIFEST_REQUIRED");
  }
  const manifest = session.recipeManifest;
  if (!manifest || manifest.manifestId !== manifestId) {
    throw new Error("RECIPE_MANIFEST_NOT_FOUND");
  }
  if (manifest.auditStatus === "blocked") {
    throw new Error("RECIPE_MANIFEST_BLOCKED");
  }
  return manifest;
}

export function expandRecipeManifestBatchSearchInput(
  session: ConversationSession,
  input: BatchSearchWalmartProductsInput,
): BatchSearchWalmartProductsExecutionInput {
  if ((input.mode ?? "direct") !== "recipe_manifest") {
    return parseBatchSearchExecutionInput(input);
  }
  const manifest = getConversationRecipeManifest(session, input.manifestId);
  const byRequirementId = new Map(
    manifest.output.ingredientRequirements.map((requirement) => [requirement.requirementId, requirement]),
  );
  const catalogResolution =
    session.catalogResolution?.manifestId === manifest.manifestId &&
    session.catalogResolution.manifestGeneration === manifest.manifestGeneration
      ? session.catalogResolution
      : null;
  const catalogWorkByRequirementId =
    catalogResolution
      ? new Map(
          catalogResolution.browserWorkItems
            .filter((item) => item.workType === "live_search")
            .map((item) => [item.requirementId, item]),
        )
      : null;
  const allowedRequirementIds = catalogWorkByRequirementId
    ? new Set(catalogWorkByRequirementId.keys())
    : null;
  const requestedRequirementIds = uniqueSorted(input.requirementIds ?? []);
  if (catalogResolution) {
    const invalidRequirementIds = requestedRequirementIds.filter(
      (requirementId) => !allowedRequirementIds?.has(requirementId),
    );
    if (invalidRequirementIds.length > 0) {
      throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
    }
    const budgetState = ensureCatalogLiveSearchBudgetState(
      session,
      manifest.manifestId,
      manifest.manifestGeneration,
      catalogResolution.liveSearchBudget,
    );
    const alreadyAttempted = new Set(budgetState.broadLiveSearchAttemptedRequirementIds);
    const repeatedRequirementIds = requestedRequirementIds.filter((requirementId) =>
      alreadyAttempted.has(requirementId),
    );
    if (repeatedRequirementIds.length > 0) {
      throw new Error("RECIPE_MANIFEST_INCOMPLETE");
    }
    const remainingBudget =
      budgetState.broadLiveSearchBudget - budgetState.broadLiveSearchAttemptedRequirementIds.length;
    if (requestedRequirementIds.length > remainingBudget) {
      throw new Error("RECIPE_MANIFEST_INCOMPLETE");
    }
  }
  const filteredRequirementIds = allowedRequirementIds
    ? requestedRequirementIds.filter((requirementId) => allowedRequirementIds.has(requirementId))
    : requestedRequirementIds;
  const effectiveRequirementIds =
    filteredRequirementIds.length > 0 || !allowedRequirementIds
      ? filteredRequirementIds
      : [...allowedRequirementIds].slice(0, 25);
  const requests: BatchSearchWalmartRequest[] = effectiveRequirementIds.map((requirementId) => {
    const requirement = byRequirementId.get(requirementId);
    if (!requirement) {
      throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
    }
    const catalogWork = catalogWorkByRequirementId?.get(requirementId) ?? null;
    return {
      requestId: requirement.requirementId.slice(0, 80),
      query: catalogWork?.query ?? requirement.preferredSearchQuery,
      ingredient: requirement.displayName,
      quantityNeededText: requirement.remainingQuantityDisplay,
      preferredPackageText: catalogWork?.preferredPackageText ?? requirement.preferredPackageText,
      maximumCandidates: 5,
      required: requirement.required,
      mealUses: requirement.usedBy.slice(0, 12),
      manifestId: manifest.manifestId,
      requirementId: requirement.requirementId,
      recipeRequirement: {
        manifestId: manifest.manifestId,
        requirementId: requirement.requirementId,
        ingredientId: requirement.ingredientId,
        displayName: requirement.displayName,
        form: requirement.form,
        requiredQuantity: requirement.requiredQuantity,
        remainingQuantity: requirement.remainingQuantity,
        requiredQuantityDisplay: requirement.requiredQuantityDisplay,
        remainingQuantityDisplay: requirement.remainingQuantityDisplay,
        densityRegistry: manifest.output.densityRegistry,
      },
    };
  });
  if (catalogResolution && effectiveRequirementIds.length > 0) {
    recordBroadLiveSearchAttempt(session, manifest.manifestId, effectiveRequirementIds);
  }
  const requiredRequirementIds = manifest.output.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map((requirement) => requirement.requirementId);
  const batchIndex = manifest.output.internalSearchBatchPlan.findIndex((batch) =>
    arraysEqual(batch.requirementIds, effectiveRequirementIds),
  );
  const expanded = {
    ...input,
    requirementIds: effectiveRequirementIds,
    requests,
    internalProgress: {
      overallTotalRequirements: requiredRequirementIds.length,
      overallCompletedRequirements: manifest.searchedRequirementIds.filter((requirementId) =>
        requiredRequirementIds.includes(requirementId),
      ).length,
      totalBatchCount: manifest.output.internalSearchBatchPlan.length,
      currentBatchIndex: batchIndex >= 0 ? batchIndex + 1 : null,
      currentBatchSize: requests.length,
      currentBatchCompleted: 0,
    },
  };
  return parseBatchSearchExecutionInput(expanded);
}

export function expandRecipeManifestRevalidationInput(
  session: ConversationSession,
  input: ModelRevalidateWalmartCandidatesInput,
): RevalidateWalmartCandidatesInput {
  const manifest = getConversationRecipeManifest(session, input.manifestId);
  const catalogResolution = session.catalogResolution;
  if (
    !catalogResolution ||
    catalogResolution.manifestId !== manifest.manifestId ||
    catalogResolution.manifestGeneration !== manifest.manifestGeneration
  ) {
    throw new Error("RECIPE_MANIFEST_STALE");
  }
  const requestedRequirementIds = uniqueSorted(input.requirementIds);
  const budgetState =
    session.catalogLiveSearchBudget?.manifestId === manifest.manifestId &&
    session.catalogLiveSearchBudget.manifestGeneration === manifest.manifestGeneration
      ? session.catalogLiveSearchBudget
      : null;
  const contextRetryRequirementIds = requestedRequirementIds.filter((requirementId) =>
    budgetState?.targetedRevalidationContextUnconfirmedRequirementIds.includes(requirementId),
  );
  if (budgetState && contextRetryRequirementIds.length > 0) {
    budgetState.targetedRevalidationContextRetryRequirementIds = uniqueSorted([
      ...budgetState.targetedRevalidationContextRetryRequirementIds,
      ...contextRetryRequirementIds,
    ]);
    budgetState.updatedAt = new Date().toISOString();
  }
  const workByRequirementId = new Map(
    catalogResolution.browserWorkItems
      .filter((item) => item.workType === "targeted_revalidation")
      .map((item) => [item.requirementId, item]),
  );
  const recordsByRequirementId = new Map(
    catalogResolution.records.map((record) => [record.requirementId, record]),
  );
  const requests = requestedRequirementIds.map((requirementId) => {
    const work = workByRequirementId.get(requirementId);
    const record = recordsByRequirementId.get(requirementId);
    if (!work || !record) {
      throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
    }
    if (!record.selectedOffer || !work.selectedCandidateId || !work.itemId || !work.canonicalProductUrl) {
      throw new Error("RECIPE_CANDIDATE_NOT_ALLOWED");
    }
    if (!record.liveVerificationRequired || record.verificationRequirements.length === 0) {
      throw new Error("RECIPE_CANDIDATE_STALE");
    }
    const observation = record.alternatives[0]?.storeObservation ?? null;
    return {
      requestId: requirementId.slice(0, 80),
      manifestId: manifest.manifestId,
      requirementId,
      expectedStore: session.latestConfirmedStore,
      expectedStoreKey: session.latestConfirmedStore?.normalizedStoreKey ?? null,
      expectedFulfillmentMode: session.latestConfirmedStore?.fulfillmentMode ?? "unknown",
      manifestGeneration: manifest.manifestGeneration,
      catalogGeneration: catalogResolution.catalogGeneration,
      candidate: {
        candidateId: record.selectedOffer.offerId,
        itemId: record.selectedOffer.retailerIdentity.itemId,
        title: record.selectedOffer.title,
        brand: record.selectedOffer.brand,
        sizeText: record.selectedOffer.package.displayText,
        currentPrice: observation?.price ?? null,
        unitPriceText: null,
        rating: null,
        reviewCount: null,
        sponsored: false,
        inStock: observation?.availability !== "out_of_stock",
        fulfillmentText: observation?.availability ?? null,
        productUrl: record.selectedOffer.retailerIdentity.canonicalProductUrl,
        addButtonVisible: false,
      },
    };
  });
  recordTargetedRevalidationAttempt(session, manifest.manifestId, requestedRequirementIds);
  return {
    jobId: input.jobId,
    manifestId: manifest.manifestId,
    requests,
  };
}

export function recordRecipeManifestBatchSearch(
  session: ConversationSession,
  input: BatchSearchWalmartProductsInput,
  output: BatchSearchWalmartProductsOutput,
): void {
  if ((input.mode ?? "direct") !== "recipe_manifest" || !input.manifestId) {
    return;
  }
  const manifest = getConversationRecipeManifest(session, input.manifestId);
  const requestsById = new Map(input.requests.map((request) => [request.requestId, request]));
  const successful = output.results
    .filter((result) => result.status === "complete" || result.status === "already_satisfied")
    .map((result) => requestsById.get(result.requestId)?.requirementId ?? result.requestId);
  const searched = new Set([...manifest.searchedRequirementIds, ...successful]);
  const required = manifest.output.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map((requirement) => requirement.requirementId);
  manifest.searchedRequirementIds = [...searched].sort((left, right) => left.localeCompare(right));
  manifest.unresolvedRequirementIds = required.filter(
    (requirementId) => !searched.has(requirementId),
  );
  const budgetState = ensureCatalogLiveSearchBudgetState(
    session,
    manifest.manifestId,
    manifest.manifestGeneration,
    session.catalogLiveSearchBudget?.broadLiveSearchBudget ??
      session.catalogResolution?.liveSearchBudget ??
      Math.max(10, Math.ceil(required.length * 0.2)),
  );
  const completedRequirementIds: string[] = [];
  const failedRequirementIds: string[] = [];
  const observedAt = new Date().toISOString();
  for (const result of output.results) {
    const request = requestsById.get(result.requestId);
    const requirementId = request?.requirementId ?? result.requestId;
    if (!requirementId) {
      continue;
    }
    if (result.status === "complete" || result.status === "already_satisfied") {
      completedRequirementIds.push(requirementId);
    }
    if (result.status === "failed" || result.status === "no_results" || result.status === "canceled") {
      failedRequirementIds.push(requirementId);
    }
    manifest.candidateCoverageState[requirementId] = {
      manifestId: manifest.manifestId,
      manifestGeneration: manifest.manifestGeneration,
      requirementId,
      batchId: output.batchId,
      requestId: result.requestId,
      candidateIds: result.candidates.map((candidate) => candidate.candidateId),
      observedAt,
      resultStatus: result.status,
      selectedCandidateId: manifest.candidateCoverageState[requirementId]?.selectedCandidateId ?? null,
      manifestCartCoverage: result.manifestCartCoverage ?? null,
    };
    for (const candidate of result.candidates) {
      recordRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: manifest.manifestGeneration,
        requirementId,
        candidateId: candidate.candidateId,
        requestId: result.requestId,
        batchId: output.batchId,
        storeKey: output.storeKey ?? "unknown-store",
        fulfillmentMode: output.fulfillmentMode ?? "unknown",
        extensionBuild: output.extensionSchemaVersion ?? "unknown",
        observedAt,
        resultStatus: result.status,
      });
    }
  }
  budgetState.broadLiveSearchCompletedRequirementIds = uniqueSorted([
    ...budgetState.broadLiveSearchCompletedRequirementIds,
    ...completedRequirementIds,
  ]);
  budgetState.broadLiveSearchFailedRequirementIds = uniqueSorted([
    ...budgetState.broadLiveSearchFailedRequirementIds,
    ...failedRequirementIds,
  ]);
  budgetState.updatedAt = observedAt;
}

export function recordRecipeManifestRevalidation(
  session: ConversationSession,
  input: RevalidateWalmartCandidatesInput,
  output: RevalidateWalmartCandidatesOutput,
): void {
  if (!input.manifestId) {
    return;
  }
  const manifest = getConversationRecipeManifest(session, input.manifestId);
  const requestById = new Map(input.requests.map((request) => [request.requestId, request]));
  const attemptedRequirementIds = input.requests
    .map((request) => request.requirementId)
    .filter((value): value is string => Boolean(value));
  const succeededRequirementIds: string[] = [];
  const failedRequirementIds: string[] = [];
  const contextUnconfirmedRequirementIds: string[] = [];
  const contextBlockedRequirementIds: string[] = [];
  const linkedRequirementIds: string[] = [];
  const priorBudget =
    session.catalogLiveSearchBudget?.manifestId === manifest.manifestId &&
    session.catalogLiveSearchBudget.manifestGeneration === manifest.manifestGeneration
      ? session.catalogLiveSearchBudget
      : null;
  const priorContextUnconfirmed = new Set(
    priorBudget?.targetedRevalidationContextUnconfirmedRequirementIds ?? [],
  );
  const observedAt = new Date().toISOString();
  for (const result of output.results) {
    const request = requestById.get(result.requestId);
    const requirementId = result.requirementId ?? request?.requirementId ?? null;
    if (!requirementId) {
      continue;
    }
    if (result.status === "complete" && result.contextConfirmed && result.candidate) {
      succeededRequirementIds.push(requirementId);
      linkedRequirementIds.push(requirementId);
      const existing = manifest.candidateCoverageState[requirementId];
      manifest.candidateCoverageState[requirementId] = {
        manifestId: manifest.manifestId,
        manifestGeneration: manifest.manifestGeneration,
        requirementId,
        batchId: "catalog:targeted_revalidation",
        requestId: result.requestId,
        candidateIds: uniqueSorted([...(existing?.candidateIds ?? []), result.candidate.candidateId]),
        observedAt,
        resultStatus: "complete",
        selectedCandidateId: existing?.selectedCandidateId ?? null,
        manifestCartCoverage: existing?.manifestCartCoverage ?? null,
      };
      recordRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: manifest.manifestGeneration,
        requirementId,
        candidateId: result.candidate.candidateId,
        requestId: result.requestId,
        batchId: "catalog:targeted_revalidation",
        storeKey:
          result.observedStoreKey ??
          output.storeKey ??
          request?.expectedStoreKey ??
          "unknown-store",
        fulfillmentMode:
          result.observedFulfillmentMode ??
          output.fulfillmentMode ??
          request?.expectedFulfillmentMode ??
          "unknown",
        extensionBuild: `catalog:${request?.catalogGeneration ?? "unknown"}`,
        observedAt,
        resultStatus: "complete",
      });
      continue;
    }
    if (result.status === "identity_verified_context_unconfirmed") {
      if (
        result.storeVerificationStatus === "CONFIRMED_DIFFERENT_STORE" ||
        result.storeVerificationStatus === "FULFILLMENT_CHANGED" ||
        priorContextUnconfirmed.has(requirementId)
      ) {
        contextBlockedRequirementIds.push(requirementId);
      } else {
        contextUnconfirmedRequirementIds.push(requirementId);
      }
      continue;
    }
    if (result.status === "unavailable" || result.status === "failed") {
      failedRequirementIds.push(requirementId);
    }
  }
  if (linkedRequirementIds.length > 0) {
    const required = manifest.output.ingredientRequirements
      .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
      .map((requirement) => requirement.requirementId);
    const searched = new Set([...manifest.searchedRequirementIds, ...linkedRequirementIds]);
    manifest.searchedRequirementIds = [...searched].sort((left, right) => left.localeCompare(right));
    manifest.unresolvedRequirementIds = required.filter((requirementId) => !searched.has(requirementId));
  }
  const budgetState = recordTargetedRevalidationAttempt(
    session,
    manifest.manifestId,
    attemptedRequirementIds,
  );
  budgetState.targetedRevalidationSucceededRequirementIds = uniqueSorted([
    ...budgetState.targetedRevalidationSucceededRequirementIds,
    ...succeededRequirementIds,
  ]);
  budgetState.targetedRevalidationFailedRequirementIds = uniqueSorted([
    ...budgetState.targetedRevalidationFailedRequirementIds,
    ...failedRequirementIds,
  ]).filter((requirementId) => !succeededRequirementIds.includes(requirementId));
  budgetState.targetedRevalidationContextUnconfirmedRequirementIds = uniqueSorted([
    ...budgetState.targetedRevalidationContextUnconfirmedRequirementIds,
    ...contextUnconfirmedRequirementIds,
  ]).filter(
    (requirementId) =>
      !succeededRequirementIds.includes(requirementId) &&
      !contextBlockedRequirementIds.includes(requirementId),
  );
  budgetState.targetedRevalidationContextBlockedRequirementIds = uniqueSorted([
    ...budgetState.targetedRevalidationContextBlockedRequirementIds,
    ...contextBlockedRequirementIds,
  ]).filter((requirementId) => !succeededRequirementIds.includes(requirementId));
  budgetState.updatedAt = observedAt;
}

export function recordShoppingJobPhase(
  session: ConversationSession,
  phase: ShoppingJobPhase,
  observedAt = new Date(),
): ShoppingJobState | null {
  if (!session.shoppingJob) {
    return null;
  }
  session.shoppingJob = {
    ...session.shoppingJob,
    phase,
    updatedAt: observedAt.toISOString(),
  };
  return session.shoppingJob;
}

export function startConversationTurn(session: ConversationSession): string {
  const turnId = randomUUID();
  session.activeTurnId = turnId;
  session.status = "running";
  session.pendingToolCalls = [];
  session.processedToolOutputs.clear();
  session.processedToolOutputBatches.clear();
  session.updatedAt = new Date();
  return turnId;
}

export function stableStringify(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(",")}}`;
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hashStructuredValue(value: unknown): string {
  return sha256(stableStringify(value));
}

export function toPendingToolCall(toolCall: ToolCall, issuedAt = new Date()): PendingToolCall {
  return {
    callId: toolCall.callId,
    toolName: toolCall.toolName,
    arguments: toolCall.arguments,
    argumentsHash: hashStructuredValue(toolCall.arguments),
    turnId: toolCall.turnId,
    openAIResponseId: toolCall.openAIResponseId,
    status: "pending",
    issuedAt: issuedAt.toISOString(),
  };
}

export function toToolCall(pending: PendingToolCall): ToolCall {
  return {
    callId: pending.callId,
    toolName: pending.toolName,
    arguments: pending.arguments,
    turnId: pending.turnId,
    openAIResponseId: pending.openAIResponseId,
  };
}

export function recordResponseHistory(
  session: ConversationSession,
  turnId: string,
  responseId: string,
  output: unknown[],
): void {
  session.responseHistory.push({
    responseId,
    turnId,
    output,
    receivedAt: new Date().toISOString(),
  });
}

export function makeToolOutputBatchKey(
  outputs: Array<{
    callId: string;
    toolName: SmartCartToolName;
    turnId: string;
    openAIResponseId: string;
    output: unknown;
  }>,
): string {
  const normalized = outputs
    .map((output) => ({
      callId: output.callId,
      toolName: output.toolName,
      turnId: output.turnId,
      openAIResponseId: output.openAIResponseId,
      outputHash: hashStructuredValue(output.output),
    }))
    .sort((left, right) => left.callId.localeCompare(right.callId));
  return hashStructuredValue(normalized);
}

export function cloneChatResponse(response: ChatResponse): ChatResponse {
  return JSON.parse(JSON.stringify(response)) as ChatResponse;
}

export function getFreshCandidate(
  session: ConversationSession,
  candidateId: string,
  maxAgeMs = 2 * 60 * 60 * 1000,
): RegisteredCandidate {
  const candidate = session.candidates.get(candidateId);
  if (!candidate) {
    throw new Error(`Unknown or cross-conversation candidate ID: ${candidateId}.`);
  }
  const observedAt = Date.parse(candidate.observedAt);
  if (!Number.isFinite(observedAt) || Date.now() - observedAt > maxAgeMs) {
    throw new Error(`Stale candidate ID: ${candidateId}.`);
  }
  return candidate;
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}
