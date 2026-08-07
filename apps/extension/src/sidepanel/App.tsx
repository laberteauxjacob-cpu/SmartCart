import type {
  ApprovedCartPlan,
  CartExecutionReport,
  CartProposal,
  CartProposalAlternative,
  CartProposalItem,
  ChatResponse,
  MealPlanCancelResponse,
  MealPlanDraft,
  MealPlanItem,
  MealPlanRegenerateResponse,
  MealPlanSelectionUpdateResponse,
  SmartCartApiErrorEnvelope,
  StoreVerificationResult,
  ToolCall,
  ToolOutput,
} from "@smartcart/contracts";
import type { ConnectorDiagnostics } from "../background/walmartContentScriptConnection.js";
import type { BatchJobSnapshot } from "../background/walmartBatchJob.js";
import type { WalmartCartParserDiagnostics } from "@smartcart/retailer-core/walmart-cart-extraction";
import type { WalmartSearchParserDiagnostics } from "@smartcart/retailer-core/walmart-search-extraction";
import { createSanitizedSessionReport, type CartJobStatus } from "@smartcart/platform-core";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { EXTENSION_BUILD_IDENTITY, type SmartCartBuildIdentity } from "../buildIdentity.js";
import {
  clearStoredConversationId,
  getStoredConversationId,
  setStoredConversationId,
} from "../storage/conversationStorage.js";
import {
  makeToolOutput,
  runSmartCartConversationLoop,
  type ChatStepRequest,
  type ShoppingProgressUpdate,
} from "./conversationLoop.js";
import {
  acknowledgeBatchDelivery,
  batchDeliveryFromSnapshot,
  clearDeliveredBatchJob,
  type BatchDeliveryContext,
} from "./batchDelivery.js";
import { AssistantMessageContent, messageClassName } from "./AssistantMessageContent.js";
import {
  buildIdentitiesMismatch,
  formatBuildLabel,
  makeBuildDiagnosticsPayload,
} from "./buildDiagnostics.js";
import { calculateComposerTextareaSizing } from "./composerLayout.js";
import {
  coveragePresentationForItem,
  proposalDiscoverySummary,
  proposalReviewSummary,
} from "./proposalPresentation.js";
import {
  scrollStateAfterJumpToLatest,
  scrollStateAfterTimelineActivity,
  scrollStateAfterUserScroll,
} from "./scrollToLatest.js";
import {
  createTimelineState,
  selectTimelineEntries,
  timelineReducer,
  type TimelineMessageRole,
  type MealPlanRevisionPayload,
  type ProposalRevisionPayload,
  type TimelineEntry,
  type TimelineState,
} from "./timeline.js";
import {
  clearStoredTimeline,
  loadStoredTimeline,
  makeChromeSessionTimelineStorage,
  saveStoredTimeline,
} from "./timelineStorage.js";

const SERVER_URL = import.meta.env.VITE_SMARTCART_SERVER_URL ?? "http://127.0.0.1:4317";
const PROPOSAL_UPDATE_FAILED_MESSAGE =
  "SmartCart couldn't update the proposal, so your previous proposal was kept. Try the change again.";

type MessageRole = TimelineMessageRole;

interface WalmartStatus {
  ok: boolean;
  text: string;
  pageType: string;
  fulfillmentMode: string;
  selectedStoreText: string | null;
  selectedStoreConfirmed: boolean;
  storeDetectionSource: string;
  normalizedStoreKey: string | null;
  visibleStoreId: string | null;
  connectorStatus: ConnectorDiagnostics["status"];
  connectorDiagnostics: ConnectorDiagnostics | null;
  diagnostic?: string;
}

interface BackendHealth {
  ok: boolean;
  liveWritesEnabled: boolean;
  buildIdentity: SmartCartBuildIdentity | null;
}

interface SearchPageParserAnalysis {
  extensionBuildIdentity: SmartCartBuildIdentity;
  pageType: string;
  currentUrl: string | null;
  documentNonce: string;
  navigationIdSuffix: string | null;
  diagnostics: WalmartSearchParserDiagnostics;
}

interface CartPageParserAnalysis {
  extensionBuildIdentity: SmartCartBuildIdentity;
  pageType: string;
  currentUrlPath: string | null;
  documentNonce: string;
  connectorDiagnostics: ConnectorDiagnostics | null;
  cart: {
    itemCount: number;
    subtotal: number | null;
    challengeDetected: boolean;
  };
  diagnostics: WalmartCartParserDiagnostics & {
    selectedFulfillmentMode: string;
    selectedFulfillmentDetectionSource: string;
    selectedStoreText: string | null;
    selectedStoreDetectionSource: string;
    storeContextStatus: "confirmed" | "temporarily_unavailable";
    storeContextDiagnostic: string | null;
    zeroWriteActions: true;
    checkoutInvoked: false;
  };
}

interface ConnectorTestResult {
  ok: boolean;
  finalState: ConnectorDiagnostics["finalState"];
  code: string | null;
  error?: string;
  connectorDiagnostics: ConnectorDiagnostics | null;
  readOnly: true;
  zeroCartReads: true;
  zeroWriteActions: true;
  checkoutInvoked: false;
}

interface SanitizedStoreSnapshot {
  fulfillmentMode: string;
  selectedStoreText: string;
  normalizedStoreKey: string;
  visibleStoreId: string | null;
  detectionSource: string;
  tabIdSuffix: string | null;
  documentNonceSuffix: string | null;
  observedAt: string;
}

interface SanitizedStoreVerificationDiagnostics {
  status: string;
  pageType: string;
  expectedStore: SanitizedStoreSnapshot | null;
  observedStore: SanitizedStoreSnapshot | null;
  observedFulfillmentMode: string;
  documentNonceSuffix: string | null;
  checkedAt: string;
  diagnostic?: string;
}

interface StoreContinuityPreflightAnalysis {
  ok: boolean;
  readOnly: true;
  zeroAddClicks: true;
  checkoutInvoked: false;
  expectedStore: SanitizedStoreSnapshot | null;
  startingPageResult: SanitizedStoreVerificationDiagnostics;
  cartPageResult: SanitizedStoreVerificationDiagnostics | null;
  productPageResult: SanitizedStoreVerificationDiagnostics | null;
  finalPreflightResult: string;
  productPath: string;
  generatedAt: string;
}

async function postJson<TResponse>(path: string, body: unknown): Promise<TResponse> {
  const response = await fetch(`${SERVER_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw await SmartCartApiError.fromResponse(response);
  }
  return (await response.json()) as TResponse;
}

class SmartCartApiError extends Error {
  public constructor(
    message: string,
    public readonly envelope: SmartCartApiErrorEnvelope,
  ) {
    super(message);
    this.name = "SmartCartApiError";
  }

  public static async fromResponse(response: Response): Promise<SmartCartApiError> {
    const fallback: SmartCartApiErrorEnvelope = {
      ok: false,
      code: "SMARTCART_API_ERROR",
      userMessage: "SmartCart could not complete that action. Try again.",
      retryable: true,
      operation: "unknown",
    };
    try {
      const parsed = (await response.json()) as Partial<SmartCartApiErrorEnvelope>;
      if (
        parsed.ok === false &&
        typeof parsed.code === "string" &&
        typeof parsed.userMessage === "string" &&
        typeof parsed.retryable === "boolean" &&
        typeof parsed.operation === "string"
      ) {
        return new SmartCartApiError(parsed.userMessage, parsed as SmartCartApiErrorEnvelope);
      }
    } catch {
      // Keep customer output generic for non-JSON server failures.
    }
    return new SmartCartApiError(fallback.userMessage, fallback);
  }
}

function safeErrorMessage(error: unknown, fallback: string): string {
  return error instanceof SmartCartApiError ? error.message : fallback;
}

class RecoverableConnectorPauseError extends Error {
  public constructor(message = "Walmart needs a refresh. Your approved meal plan is saved.") {
    super(message);
    this.name = "RecoverableConnectorPauseError";
  }
}

const RECOVERABLE_CONNECTOR_CODES = new Set([
  "BOOTSTRAP_PING_FAILED",
  "CONTENT_SCRIPT_MISSING",
  "STALE_DOCUMENT",
  "RUNTIME_INITIALIZATION_FAILED",
]);

function proposalHashFromResponse(response: ChatResponse): string | null {
  const hash = response.diagnostics?.proposalHash;
  return typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash) ? hash : null;
}

export function App() {
  const [timeline, dispatchTimeline] = useReducer(timelineReducer, undefined, createTimelineState);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [backendHealth, setBackendHealth] = useState<BackendHealth>({
    ok: false,
    liveWritesEnabled: false,
    buildIdentity: null,
  });
  const [walmartStatus, setWalmartStatus] = useState<WalmartStatus>({
    ok: false,
    text: "No Walmart tab checked",
    pageType: "unknown",
    fulfillmentMode: "unknown",
    selectedStoreText: null,
    selectedStoreConfirmed: false,
    storeDetectionSource: "none",
    normalizedStoreKey: null,
    visibleStoreId: null,
    connectorStatus: "missing",
    connectorDiagnostics: null,
  });
  const [proposal, setProposal] = useState<CartProposal | null>(null);
  const [, setMealPlanDraft] = useState<MealPlanDraft | null>(null);
  const [approvedPlan, setApprovedPlan] = useState<ApprovedCartPlan | null>(null);
  const [executionReport, setExecutionReport] = useState<CartExecutionReport | null>(null);
  const [shoppingProgress, setShoppingProgress] = useState<ShoppingProgressUpdate | null>(null);
  const [proposalRevision, setProposalRevision] = useState<ProposalRevisionPayload>({
    status: "idle",
    message: null,
    priorProposalHash: null,
    activeProposalHash: null,
  });
  const [mealPlanRevision, setMealPlanRevision] = useState<MealPlanRevisionPayload>({
    status: "idle",
    message: null,
    priorPlanHash: null,
    activePlanHash: null,
  });
  const [mealPlanSelectionPending, setMealPlanSelectionPending] = useState(false);
  const [timelineConversationId, setTimelineConversationId] = useState<string | null>(null);
  const [timelinePersistenceReady, setTimelinePersistenceReady] = useState(false);
  const [diagnostics, setDiagnostics] = useState<unknown[]>([]);
  const [parserAnalysis, setParserAnalysis] = useState<SearchPageParserAnalysis | null>(null);
  const [cartParserAnalysis, setCartParserAnalysis] = useState<CartPageParserAnalysis | null>(null);
  const [connectorTestResult, setConnectorTestResult] = useState<ConnectorTestResult | null>(null);
  const [storeContinuityAnalysis, setStoreContinuityAnalysis] =
    useState<StoreContinuityPreflightAnalysis | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const timelineSentinelRef = useRef<HTMLDivElement | null>(null);
  const activeProposalEntryRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const diagnosticsCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const diagnosticsReturnFocusRef = useRef<HTMLElement | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const resumeAttemptedRef = useRef(false);
  const activeBatchSnapshotRef = useRef<BatchJobSnapshot | null>(null);
  const proposalRef = useRef<CartProposal | null>(null);
  const activeProposalHashRef = useRef<string | null>(null);
  const mealPlanDraftRef = useRef<MealPlanDraft | null>(null);
  const activeMealPlanHashRef = useRef<string | null>(null);
  const proposalRevisionRef = useRef<ProposalRevisionPayload>({
    status: "idle",
    message: null,
    priorProposalHash: null,
    activeProposalHash: null,
  });
  const mealPlanRevisionRef = useRef<MealPlanRevisionPayload>({
    status: "idle",
    message: null,
    priorPlanHash: null,
    activePlanHash: null,
  });
  const mealPlanOperationLockedRef = useRef(false);
  const mealPlanSelectionPromiseRef = useRef<Promise<void> | null>(null);
  const executionReportRef = useRef<CartExecutionReport | null>(null);
  const shoppingProgressRef = useRef<ShoppingProgressUpdate | null>(null);
  const timelineStorageRef = useRef(makeChromeSessionTimelineStorage());
  const shouldFollowLatestRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const timelineEntries = useMemo(() => selectTimelineEntries(timeline), [timeline]);
  const timelineActivityKey = useMemo(
    () =>
      timelineEntries
        .map((entry) => `${entry.entryId}:${entry.sequence}:${entry.updatedAt}`)
        .join("|"),
    [timelineEntries],
  );

  const connectorBuildMismatch = useMemo(() => {
    const diagnostics =
      walmartStatus.connectorDiagnostics ?? connectorTestResult?.connectorDiagnostics;
    if (!diagnostics) {
      return false;
    }
    return (
      buildIdentitiesMismatch(EXTENSION_BUILD_IDENTITY, diagnostics.extensionBuild) ||
      buildIdentitiesMismatch(EXTENSION_BUILD_IDENTITY, diagnostics.contentScriptBuild) ||
      buildIdentitiesMismatch(EXTENSION_BUILD_IDENTITY, diagnostics.bootstrapBuild) ||
      buildIdentitiesMismatch(EXTENSION_BUILD_IDENTITY, diagnostics.runtimeBuild)
    );
  }, [connectorTestResult?.connectorDiagnostics, walmartStatus.connectorDiagnostics]);

  const buildMismatch = useMemo(
    () =>
      (backendHealth.ok &&
        buildIdentitiesMismatch(EXTENSION_BUILD_IDENTITY, backendHealth.buildIdentity)) ||
      connectorBuildMismatch,
    [backendHealth, connectorBuildMismatch],
  );

  const buildDiagnosticsPayload = useMemo(
    () => makeBuildDiagnosticsPayload(EXTENSION_BUILD_IDENTITY, backendHealth.buildIdentity),
    [backendHealth.buildIdentity],
  );

  useEffect(() => {
    void getStoredConversationId().then(async (storedConversationId) => {
      conversationIdRef.current = storedConversationId;
      if (storedConversationId) {
        const storedTimeline = await loadStoredTimeline(
          timelineStorageRef.current,
          storedConversationId,
        ).catch(() => null);
        if (storedTimeline) {
          hydrateVisibleTimelineState(storedTimeline);
        }
      }
      setTimelineConversationId(storedConversationId);
      setTimelinePersistenceReady(true);
      void resumeStoredBatchJob();
    });
    void refreshBackend();
    void refreshWalmartStatus();
  }, []);

  useEffect(() => {
    if (!timelineConversationId || !timelinePersistenceReady) {
      return;
    }
    void saveStoredTimeline(timelineStorageRef.current, timelineConversationId, timeline).catch(
      () => undefined,
    );
  }, [timeline, timelineConversationId, timelinePersistenceReady]);

  useLayoutEffect(() => {
    const nextState = scrollStateAfterTimelineActivity({
      shouldFollowLatest: shouldFollowLatestRef.current,
      showJumpToLatest,
    });
    shouldFollowLatestRef.current = nextState.shouldFollowLatest;
    setShowJumpToLatest(nextState.showJumpToLatest);
    if (nextState.shouldFollowLatest) {
      scrollToLatest("auto");
    }
  }, [timelineActivityKey]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      if (shouldFollowLatestRef.current) {
        scrollToLatest("auto");
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    syncComposerTextareaHeight();
  }, [input]);

  useEffect(() => {
    if (!diagnosticsOpen) {
      diagnosticsReturnFocusRef.current?.focus();
      diagnosticsReturnFocusRef.current = null;
      return undefined;
    }
    diagnosticsReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    diagnosticsCloseButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDiagnosticsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [diagnosticsOpen]);

  useEffect(() => {
    if (!shoppingProgress?.startedAt || isTerminalShoppingPhase(shoppingProgress.phase)) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      commitShoppingProgress((current) => {
        if (!current?.startedAt || isTerminalShoppingPhase(current.phase)) {
          return current;
        }
        const startedAtMs = Date.parse(current.startedAt);
        const lastProgressAtMs = Date.parse(current.lastProgressAt ?? current.startedAt);
        return {
          ...current,
          elapsedMs: Number.isFinite(startedAtMs) ? Math.max(0, Date.now() - startedAtMs) : 0,
          stalled: Number.isFinite(lastProgressAtMs)
            ? Date.now() - lastProgressAtMs > 45000
            : false,
        };
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [shoppingProgress?.phase, shoppingProgress?.startedAt]);

  async function refreshBackend() {
    try {
      const response = await fetch(`${SERVER_URL}/health`);
      const health = (await response.json()) as Partial<BackendHealth>;
      setBackendHealth({
        ok: response.ok && Boolean(health.ok),
        liveWritesEnabled: health.liveWritesEnabled === true,
        buildIdentity: normalizeBackendBuildIdentity(health.buildIdentity),
      });
    } catch {
      setBackendHealth({ ok: false, liveWritesEnabled: false, buildIdentity: null });
    }
  }

  async function refreshWalmartStatus() {
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTCART_GET_WALMART_STATUS" });
      setWalmartStatus({
        ok: Boolean(response?.ok),
        text: String(response?.text ?? "Unable to inspect Walmart tab"),
        pageType: String(response?.pageType ?? "unknown"),
        fulfillmentMode: String(response?.fulfillmentMode ?? "unknown"),
        selectedStoreText: response?.selectedStoreText ?? null,
        selectedStoreConfirmed: Boolean(response?.selectedStoreConfirmed),
        storeDetectionSource: String(response?.storeDetectionSource ?? "none"),
        normalizedStoreKey: response?.normalizedStoreKey ?? null,
        visibleStoreId: response?.visibleStoreId ?? null,
        connectorStatus: normalizeConnectorStatus(response?.connectorStatus),
        connectorDiagnostics: normalizeConnectorDiagnostics(response?.connectorDiagnostics),
        ...(response?.diagnostic ? { diagnostic: String(response.diagnostic) } : {}),
      });
    } catch {
      setWalmartStatus({
        ok: false,
        text: "Unable to reach the extension background worker",
        pageType: "unknown",
        fulfillmentMode: "unknown",
        selectedStoreText: null,
        selectedStoreConfirmed: false,
        storeDetectionSource: "none",
        normalizedStoreKey: null,
        visibleStoreId: null,
        connectorStatus: "failed",
        connectorDiagnostics: null,
      });
    }
  }

  function nowIso(): string {
    return new Date().toISOString();
  }

  function appendMessage(role: MessageRole, text: string) {
    dispatchTimeline({ type: "append_message", role, text, now: nowIso() });
  }

  function hydrateVisibleTimelineState(nextTimeline: TimelineState) {
    dispatchTimeline({ type: "hydrate", state: nextTimeline });
    const restoredProgress = latestTimelinePayload(nextTimeline, "progress");
    const restoredProposal = latestTimelinePayload(nextTimeline, "proposal");
    const restoredMealPlan = latestTimelinePayload(nextTimeline, "meal_plan");
    const restoredProposalRevision = latestTimelinePayload(nextTimeline, "proposal_revision");
    const restoredMealPlanRevision = latestTimelinePayload(nextTimeline, "meal_plan_revision");
    const restoredExecutionReport = latestTimelinePayload(nextTimeline, "execution_report");
    const restoredActiveProposalEntry = selectTimelineEntries(nextTimeline)
      .filter((entry) => entry.kind === "proposal" && entry.status === "active")
      .at(-1);
    const restoredActiveMealPlanEntry = selectTimelineEntries(nextTimeline)
      .filter((entry) => entry.kind === "meal_plan" && entry.status !== "superseded")
      .at(-1);
    shoppingProgressRef.current = restoredProgress;
    proposalRef.current = restoredProposal;
    activeProposalHashRef.current =
      restoredActiveProposalEntry?.kind === "proposal" ? restoredActiveProposalEntry.proposalHash : null;
    mealPlanDraftRef.current = restoredMealPlan;
    activeMealPlanHashRef.current =
      restoredActiveMealPlanEntry?.kind === "meal_plan" ? restoredActiveMealPlanEntry.planHash : null;
    proposalRevisionRef.current = restoredProposalRevision ?? {
      status: "idle",
      message: null,
      priorProposalHash: null,
      activeProposalHash: null,
    };
    mealPlanRevisionRef.current = restoredMealPlanRevision ?? {
      status: "idle",
      message: null,
      priorPlanHash: null,
      activePlanHash: null,
    };
    executionReportRef.current = restoredExecutionReport;
    setShoppingProgress(restoredProgress);
    setProposal(restoredProposal);
    setMealPlanDraft(restoredMealPlan);
    setProposalRevision(proposalRevisionRef.current);
    setMealPlanRevision(mealPlanRevisionRef.current);
    setExecutionReport(restoredExecutionReport);
    setApprovedPlan(null);
  }

  function commitShoppingProgress(
    update:
      | ShoppingProgressUpdate
      | null
      | ((current: ShoppingProgressUpdate | null) => ShoppingProgressUpdate | null),
  ) {
    const next = typeof update === "function" ? update(shoppingProgressRef.current) : update;
    shoppingProgressRef.current = next;
    setShoppingProgress(next);
    if (next) {
      dispatchTimeline({ type: "upsert_progress", progress: next, now: nowIso() });
    } else {
      dispatchTimeline({ type: "remove_progress" });
    }
  }

  function commitProposal(
    update: CartProposal | null | ((current: CartProposal | null) => CartProposal | null),
  ) {
    const next = typeof update === "function" ? update(proposalRef.current) : update;
    proposalRef.current = next;
    setProposal(next);
    setApprovedPlan(null);
    if (next) {
      dispatchTimeline({
        type: "upsert_proposal",
        proposal: next,
        proposalHash: activeProposalHashRef.current,
        now: nowIso(),
      });
    } else {
      proposalRevisionRef.current = {
        status: "idle",
        message: null,
        priorProposalHash: null,
        activeProposalHash: null,
      };
      setProposalRevision(proposalRevisionRef.current);
      dispatchTimeline({ type: "remove_proposal" });
    }
  }

  function commitProposalFromResponse(response: ChatResponse, proposalHash: string | null) {
    if (!response.cartProposal) {
      return;
    }
    proposalRef.current = response.cartProposal;
    setProposal(response.cartProposal);
    setApprovedPlan(null);
    if (proposalHash) {
      activeProposalHashRef.current = proposalHash;
    }
    dispatchTimeline({
      type: "upsert_proposal",
      proposal: response.cartProposal,
      proposalHash,
      proposalOrigin: response.diagnostics?.activeProposalOrigin === "deterministic_catalog_backed"
        ? "deterministic_catalog_backed"
        : "model_present_cart_proposal",
      manifestGeneration:
        typeof response.diagnostics?.manifestGeneration === "number"
          ? response.diagnostics.manifestGeneration
          : null,
      now: nowIso(),
    });
  }

  function commitMealPlanFromResponse(response: ChatResponse) {
    if (!response.mealPlanDraft) {
      return;
    }
    const planHash =
      typeof response.diagnostics?.mealPlanHash === "string"
        ? response.diagnostics.mealPlanHash
        : `${response.mealPlanDraft.planId}:${response.mealPlanDraft.version}`;
    mealPlanDraftRef.current = response.mealPlanDraft;
    activeMealPlanHashRef.current = planHash;
    setMealPlanDraft(response.mealPlanDraft);
    dispatchTimeline({
      type: "append_meal_plan",
      mealPlan: response.mealPlanDraft,
      planHash,
      now: nowIso(),
    });
    if (mealPlanRevisionRef.current.status === "regenerating") {
      commitMealPlanRevision({
        status: "replacement_ready",
        message: null,
        priorPlanHash: mealPlanRevisionRef.current.priorPlanHash,
        activePlanHash: planHash,
      });
    }
  }

  function commitProposalRevision(revision: ProposalRevisionPayload) {
    proposalRevisionRef.current = revision;
    setProposalRevision(revision);
    if (revision.status === "idle") {
      dispatchTimeline({ type: "remove_proposal_revision" });
    } else {
      dispatchTimeline({ type: "set_proposal_revision", revision, now: nowIso() });
    }
  }

  function commitMealPlanRevision(revision: MealPlanRevisionPayload) {
    mealPlanRevisionRef.current = revision;
    setMealPlanRevision(revision);
    if (revision.status === "idle") {
      dispatchTimeline({ type: "remove_meal_plan_revision" });
    } else {
      dispatchTimeline({ type: "set_meal_plan_revision", revision, now: nowIso() });
    }
  }

  function commitExecutionReport(report: CartExecutionReport | null) {
    executionReportRef.current = report;
    setExecutionReport(report);
    if (report) {
      dispatchTimeline({ type: "upsert_execution_report", report, now: nowIso() });
    } else {
      dispatchTimeline({ type: "remove_execution_report" });
    }
  }

  function clearReviewTimeline() {
    proposalRef.current = null;
    activeProposalHashRef.current = null;
    mealPlanDraftRef.current = null;
    activeMealPlanHashRef.current = null;
    proposalRevisionRef.current = {
      status: "idle",
      message: null,
      priorProposalHash: null,
      activeProposalHash: null,
    };
    mealPlanRevisionRef.current = {
      status: "idle",
      message: null,
      priorPlanHash: null,
      activePlanHash: null,
    };
    executionReportRef.current = null;
    shoppingProgressRef.current = null;
    mealPlanDraftRef.current = null;
    activeMealPlanHashRef.current = null;
    setProposal(null);
    setMealPlanDraft(null);
    setProposalRevision(proposalRevisionRef.current);
    setMealPlanRevision(mealPlanRevisionRef.current);
    setApprovedPlan(null);
    setExecutionReport(null);
    setShoppingProgress(null);
    dispatchTimeline({ type: "clear_review_entries" });
  }

  function scrollToLatest(behavior: ScrollBehavior) {
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = window.requestAnimationFrame(() => {
      (activeProposalEntryRef.current ?? timelineSentinelRef.current)?.scrollIntoView({
        block: "end",
        behavior,
      });
      scrollRafRef.current = null;
    });
  }

  function handleConversationScroll() {
    const container = scrollRef.current;
    if (!container) {
      return;
    }
    const nextState = scrollStateAfterUserScroll({
      scrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
    }, {
      shouldFollowLatest: shouldFollowLatestRef.current,
      showJumpToLatest,
    });
    shouldFollowLatestRef.current = nextState.shouldFollowLatest;
    setShowJumpToLatest(nextState.showJumpToLatest);
  }

  function jumpToLatest() {
    const nextState = scrollStateAfterJumpToLatest();
    shouldFollowLatestRef.current = nextState.shouldFollowLatest;
    setShowJumpToLatest(nextState.showJumpToLatest);
    scrollToLatest("smooth");
  }

  function syncComposerTextareaHeight() {
    const textarea = composerTextareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = "auto";
    const sizing = calculateComposerTextareaSizing({
      value: input,
      scrollHeight: textarea.scrollHeight,
    });
    textarea.style.height = `${sizing.heightPx}px`;
    textarea.style.overflowY = sizing.overflowY;
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busyRef.current) {
      return;
    }
    setInput("");
    if (proposalRef.current) {
      commitProposalRevision({
        status: "updating",
        message: "Updating proposal...",
        priorProposalHash: activeProposalHashRef.current,
        activeProposalHash: activeProposalHashRef.current,
      });
    } else if (
      mealPlanDraftRef.current &&
      activeMealPlanHashRef.current &&
      mealPlanDraftRef.current.status !== "approved" &&
      mealPlanDraftRef.current.status !== "superseded"
    ) {
      commitMealPlanRevision({
        status: "regenerating",
        message: "Regenerating selected meals...",
        priorPlanHash: activeMealPlanHashRef.current,
        activePlanHash: activeMealPlanHashRef.current,
      });
    } else {
      clearReviewTimeline();
    }
    cancelRequestedRef.current = false;
    appendMessage("user", trimmed);
    await runConversation({ message: trimmed });
  }

  async function executeBatchTool(
    toolCall: ToolCall,
    onProgress: (update: ShoppingProgressUpdate) => void,
    isCanceled: () => boolean,
  ): Promise<BatchJobSnapshot> {
    const start = await chrome.runtime.sendMessage({
      type: "SMARTCART_BATCH_JOB_START",
      toolCall,
      conversationId: conversationIdRef.current,
    });
    const snapshot = normalizeBatchJobSnapshot(start);
    if (!snapshot) {
      throw new Error("SmartCart could not start the batch search job.");
    }
    return continueBatchJob(snapshot, onProgress, isCanceled);
  }

  async function executeToolWithConnectorRecovery(toolCall: ToolCall): Promise<unknown> {
    const first = await chrome.runtime.sendMessage({
      type: "SMARTCART_EXECUTE_TOOL",
      toolCall,
    });
    if (!first?.error) {
      return first;
    }
    const code = typeof first.code === "string" ? first.code : null;
    if (!code || !RECOVERABLE_CONNECTOR_CODES.has(code)) {
      throw new Error(connectorUserMessage(code) ?? "SmartCart could not complete the Walmart step.");
    }
    const connectorTest = (await chrome.runtime.sendMessage({
      type: "SMARTCART_TEST_CONNECTOR",
    })) as ConnectorTestResult;
    setConnectorTestResult(connectorTest);
    if (connectorTest.connectorDiagnostics) {
      setWalmartStatus((current) => ({
        ...current,
        connectorStatus: connectorTest.connectorDiagnostics?.status ?? current.connectorStatus,
        connectorDiagnostics: connectorTest.connectorDiagnostics,
      }));
    }
    if (connectorTest.ok) {
      const retry = await chrome.runtime.sendMessage({
        type: "SMARTCART_EXECUTE_TOOL",
        toolCall,
      });
      if (!retry?.error) {
        return retry;
      }
    }
    commitShoppingProgress((current) => ({
      phase: "PARTIAL",
      completed: current?.completed ?? 0,
      total: current?.total ?? 0,
      currentWave: null,
      elapsedMs: current?.elapsedMs ?? 0,
      failed: current?.failed ?? 0,
      customerPhase: "paused",
      customerMessage: "Walmart needs a refresh. Your approved meal plan is saved.",
    }));
    throw new RecoverableConnectorPauseError();
  }

  async function continueBatchJob(
    initialSnapshot: BatchJobSnapshot,
    onProgress: (update: ShoppingProgressUpdate) => void,
    isCanceled: () => boolean,
  ): Promise<BatchJobSnapshot> {
    let snapshot = initialSnapshot;
    activeBatchSnapshotRef.current = snapshot;
    onProgress(progressFromBatchSnapshot(snapshot));
    while (!snapshot.terminalOutput) {
      if (isPausedBatchSnapshot(snapshot)) {
        return snapshot;
      }
      if (snapshot.nextActionDelayMs > 0) {
        await sleep(snapshot.nextActionDelayMs);
        if (isCanceled()) {
          continue;
        }
      }
      if (isCanceled()) {
        const canceled = await chrome.runtime.sendMessage({
          type: "SMARTCART_BATCH_JOB_CANCEL",
          jobId: snapshot.jobId,
          batchId: snapshot.batchId,
        });
        snapshot = requireBatchJobSnapshot(canceled, "SmartCart could not cancel the batch job.");
      } else {
        const next = await chrome.runtime.sendMessage({
          type: "SMARTCART_BATCH_JOB_RUN_NEXT_WAVE",
          jobId: snapshot.jobId,
          batchId: snapshot.batchId,
          expectedGeneration: snapshot.generation,
        });
        snapshot = requireBatchJobSnapshot(next, "SmartCart could not continue the batch job.");
      }
      activeBatchSnapshotRef.current = snapshot;
      onProgress(progressFromBatchSnapshot(snapshot));
    }
    return snapshot;
  }

  async function resumeStoredBatchJob() {
    if (resumeAttemptedRef.current || busyRef.current) {
      return;
    }
    resumeAttemptedRef.current = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTCART_BATCH_JOB_RESUME" });
      const snapshot = normalizeBatchJobSnapshot(response);
      if (!snapshot) {
        return;
      }
      if (snapshot.outputDelivered && snapshot.terminalOutput) {
        await clearDeliveredBatchJob(
          (message) => chrome.runtime.sendMessage(message),
          batchDeliveryFromSnapshot(snapshot),
        );
        return;
      }
      commitShoppingProgress(progressFromBatchSnapshot(snapshot));
      activeBatchSnapshotRef.current = snapshot;
      if (snapshot.conversationId) {
        conversationIdRef.current = snapshot.conversationId;
        setTimelineConversationId(snapshot.conversationId);
        setTimelinePersistenceReady(true);
        await setStoredConversationId(snapshot.conversationId);
      }
      if (isPausedBatchSnapshot(snapshot)) {
        appendMessage("status", customerMessageForBatchSnapshot(snapshot));
        return;
      }
      busyRef.current = true;
      setBusy(true);
      const terminalSnapshot = snapshot.terminalOutput
        ? snapshot
        : await continueBatchJob(snapshot, commitShoppingProgress, () => cancelRequestedRef.current);
      if (!terminalSnapshot.terminalOutput) {
        throw new Error("The saved batch search did not produce a terminal output.");
      }
      await runConversation({
        toolOutputs: [makeToolOutput(terminalSnapshot.toolCall, terminalSnapshot.terminalOutput)],
        batchDelivery: batchDeliveryFromSnapshot(terminalSnapshot),
      });
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error ? error.message : "Could not resume the saved batch search.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function runConversation(payload: {
    message?: string;
    toolOutputs?: ToolOutput[];
    batchDelivery?: BatchDeliveryContext;
  }): Promise<void> {
    busyRef.current = true;
    cancelRequestedRef.current = false;
    setBusy(true);
    let conversationLoopError = false;
    let batchDelivery = payload.batchDelivery ?? null;
    let proposalReplacementReceived = false;
    try {
      await runSmartCartConversationLoop({
        initialConversationId: conversationIdRef.current,
        payload,
        postChat: (request: ChatStepRequest) => postJson<ChatResponse>("/api/chat", request),
        executeTool: executeToolWithConnectorRecovery,
        executeBatchTool: async (toolCall, onProgress, isCanceled) => {
          const terminalSnapshot = await executeBatchTool(toolCall, onProgress, isCanceled);
          if (!terminalSnapshot.terminalOutput) {
            throw new Error(customerMessageForBatchSnapshot(terminalSnapshot));
          }
          batchDelivery = batchDeliveryFromSnapshot(terminalSnapshot);
          return terminalSnapshot.terminalOutput;
        },
        onResponse: async (response) => {
          setDiagnostics((current) => [
            ...current
              .filter(
                (entry) =>
                  typeof entry === "object" &&
                  entry !== null &&
                  (entry as { conversationId?: unknown }).conversationId === response.conversationId,
              )
              .slice(-8),
            response,
          ]);
          conversationIdRef.current = response.conversationId;
          setTimelineConversationId(response.conversationId);
          setTimelinePersistenceReady(true);
          await setStoredConversationId(response.conversationId);
        },
        onAssistantText: (text) => appendMessage("assistant", text),
        onStatus: (text) => appendMessage("status", text),
        onShoppingProgress: commitShoppingProgress,
        isCanceled: () => cancelRequestedRef.current,
        onMealPlanReady: (response) => {
          commitMealPlanFromResponse(response);
        },
        onProposalReady: async (response) => {
          proposalReplacementReceived = true;
          commitShoppingProgress((current) =>
            current ? { ...current, phase: "PROPOSAL_READY" } : current,
          );
          const previousHash = activeProposalHashRef.current;
          const proposalHash = proposalHashFromResponse(response);
          commitProposalFromResponse(response, proposalHash);
          setApprovedPlan(response.approvedPlan ?? null);
          activeProposalHashRef.current = proposalHash;
          commitProposalRevision({
            status: previousHash && proposalHash && previousHash !== proposalHash
              ? "replacement_ready"
              : "idle",
            message:
              previousHash && proposalHash && previousHash !== proposalHash
                ? "Updated proposal ready."
                : null,
            priorProposalHash: previousHash,
            activeProposalHash: proposalHash,
          });
          if (proposalHash && response.cartProposal?.manifestId) {
            try {
              await postJson("/api/proposals/delivery-ack", {
                conversationId: response.conversationId,
                manifestId: response.cartProposal.manifestId,
                proposalHash,
              });
              commitProposalRevision({
                status: "idle",
                message: null,
                priorProposalHash: previousHash,
                activeProposalHash: proposalHash,
              });
            } catch {
              // A delivery ack is diagnostic lifecycle state only; the proposal remains visible.
            }
          }
        },
        onError: (message) => {
          conversationLoopError = true;
          const preservingProposal = proposalRevisionRef.current.status === "updating" && Boolean(proposalRef.current);
          const preservingMealPlan =
            mealPlanRevisionRef.current.status === "regenerating" &&
            Boolean(mealPlanDraftRef.current);
          if (preservingProposal) {
            commitProposalRevision({
              ...proposalRevisionRef.current,
              status: "update_failed",
              message: PROPOSAL_UPDATE_FAILED_MESSAGE,
            });
          }
          if (preservingMealPlan) {
            commitMealPlanRevision({
              ...mealPlanRevisionRef.current,
              status: "update_failed",
              message: "Your current meal plan was kept. Choose another replacement or retry.",
            });
          }
          if (preservingProposal) {
            appendMessage("error", PROPOSAL_UPDATE_FAILED_MESSAGE);
          } else if (!preservingMealPlan) {
            appendMessage("error", message);
          }
        },
      });
      if (
        !conversationLoopError &&
        !proposalReplacementReceived &&
        proposalRevisionRef.current.status === "updating" &&
        Boolean(proposalRef.current)
      ) {
        commitProposalRevision({
          ...proposalRevisionRef.current,
          status: "update_failed",
          message: PROPOSAL_UPDATE_FAILED_MESSAGE,
        });
        appendMessage("error", PROPOSAL_UPDATE_FAILED_MESSAGE);
      }
      if (
        !conversationLoopError &&
        mealPlanRevisionRef.current.status === "regenerating" &&
        Boolean(mealPlanDraftRef.current)
      ) {
        commitMealPlanRevision({
          ...mealPlanRevisionRef.current,
          status: "update_failed",
          message: "Your current meal plan was kept. Choose another replacement or retry.",
        });
      }
      if (!conversationLoopError && batchDelivery) {
        await acknowledgeBatchDelivery(
          (message) => chrome.runtime.sendMessage(message),
          batchDelivery,
        );
      }
    } catch (error) {
      if (error instanceof RecoverableConnectorPauseError) {
        return;
      }
      const preservingProposal = proposalRevisionRef.current.status === "updating" && Boolean(proposalRef.current);
      if (preservingProposal) {
        commitProposalRevision({
          ...proposalRevisionRef.current,
          status: "update_failed",
          message: PROPOSAL_UPDATE_FAILED_MESSAGE,
        });
      }
      appendMessage(
        "error",
        preservingProposal
          ? PROPOSAL_UPDATE_FAILED_MESSAGE
          : error instanceof Error
            ? error.message
            : "Unexpected SmartCart error.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
      void refreshBackend();
      void refreshWalmartStatus();
    }
  }

  async function startNewConversation() {
    const previousConversationId = conversationIdRef.current ?? timelineConversationId;
    conversationIdRef.current = null;
    setTimelineConversationId(null);
    setTimelinePersistenceReady(true);
    setInput("");
    dispatchTimeline({ type: "reset" });
    proposalRef.current = null;
    activeProposalHashRef.current = null;
    mealPlanDraftRef.current = null;
    activeMealPlanHashRef.current = null;
    proposalRevisionRef.current = {
      status: "idle",
      message: null,
      priorProposalHash: null,
      activeProposalHash: null,
    };
    mealPlanRevisionRef.current = {
      status: "idle",
      message: null,
      priorPlanHash: null,
      activePlanHash: null,
    };
    mealPlanOperationLockedRef.current = false;
    mealPlanSelectionPromiseRef.current = null;
    shoppingProgressRef.current = null;
    executionReportRef.current = null;
    setProposal(null);
    setMealPlanDraft(null);
    setProposalRevision(proposalRevisionRef.current);
    setMealPlanRevision(mealPlanRevisionRef.current);
    setApprovedPlan(null);
    setExecutionReport(null);
    setShoppingProgress(null);
    setMealPlanSelectionPending(false);
    setDiagnostics([]);
    setParserAnalysis(null);
    setCartParserAnalysis(null);
    setStoreContinuityAnalysis(null);
    activeBatchSnapshotRef.current = null;
    cancelRequestedRef.current = false;
    if (previousConversationId) {
      await clearStoredTimeline(timelineStorageRef.current, previousConversationId);
    }
    await clearStoredConversationId();
  }

  async function cancelShoppingJob() {
    cancelRequestedRef.current = true;
    commitShoppingProgress((current) => (current ? { ...current, phase: "CANCELED" } : current));
    try {
      const currentBatch = activeBatchSnapshotRef.current;
      const response = await chrome.runtime.sendMessage({
        type: "SMARTCART_BATCH_JOB_CANCEL",
        jobId: currentBatch?.jobId,
        batchId: currentBatch?.batchId,
      });
      const snapshot = normalizeBatchJobSnapshot(response);
      if (snapshot) {
        activeBatchSnapshotRef.current = snapshot;
        commitShoppingProgress(progressFromBatchSnapshot(snapshot));
      }
      appendMessage("status", "Canceled the Walmart batch search. No cart changes were made.");
    } catch {
      appendMessage("status", "Cancel requested. SmartCart will stop before the next shopping step.");
    }
  }

  async function resumePausedShoppingJob() {
    if (busyRef.current) {
      return;
    }
    try {
      busyRef.current = true;
      setBusy(true);
      const currentBatch = activeBatchSnapshotRef.current;
      const response = await chrome.runtime.sendMessage({
        type: "SMARTCART_BATCH_JOB_RESUME",
        jobId: currentBatch?.jobId,
        batchId: currentBatch?.batchId,
      });
      let snapshot = requireBatchJobSnapshot(response, "SmartCart could not resume the batch search.");
      activeBatchSnapshotRef.current = snapshot;
      commitShoppingProgress(progressFromBatchSnapshot(snapshot));
      if (isPausedBatchSnapshot(snapshot)) {
        appendMessage("status", customerMessageForBatchSnapshot(snapshot));
        return;
      }
      snapshot = await continueBatchJob(snapshot, commitShoppingProgress, () => cancelRequestedRef.current);
      if (!snapshot.terminalOutput) {
        appendMessage("status", customerMessageForBatchSnapshot(snapshot));
        return;
      }
      await runConversation({
        toolOutputs: [makeToolOutput(snapshot.toolCall, snapshot.terminalOutput)],
        batchDelivery: batchDeliveryFromSnapshot(snapshot),
      });
    } catch (error) {
      appendMessage("error", error instanceof Error ? error.message : "Could not resume the batch search.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function updateProposalItem(requestId: string, update: Partial<CartProposalItem>) {
    commitProposal((current) => {
      if (!current) {
        return current;
      }
      const items = current.items.map((item) => {
        if (item.requestId !== requestId) {
          return item;
        }
        const nextItem = { ...item, ...update };
        if (item.manifestId && update.quantity !== undefined) {
          nextItem.quantity = Math.max(item.quantity, Number(update.quantity) || item.quantity);
        }
        const lineTotal =
          nextItem.unitPrice === null
            ? null
            : Math.round(nextItem.unitPrice * nextItem.quantity * 100) / 100;
        return { ...nextItem, estimatedLineTotal: lineTotal };
      });
      return {
        ...current,
        items,
        estimatedSubtotal:
          Math.round(items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0) * 100) /
          100,
      };
    });
  }

  function removeProposalItem(requestId: string) {
    commitProposal((current) => {
      if (!current) {
        return current;
      }
      const items = current.items.filter((item) => item.requestId !== requestId);
      if (items.length === 0) {
        return null;
      }
      return {
        ...current,
        items,
        estimatedSubtotal:
          Math.round(items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0) * 100) /
          100,
      };
    });
  }

  function chooseAlternative(item: CartProposalItem, alternative: CartProposalAlternative) {
    updateProposalItem(item.requestId, {
      candidateId: alternative.candidateId,
      itemId: alternative.itemId,
      title: alternative.title,
      brand: alternative.brand,
      sizeText: alternative.sizeText,
      productUrl: alternative.productUrl,
      unitPrice: alternative.currentPrice,
      availability: alternative.fulfillmentText,
      reason: "Selected by the user from returned Walmart alternatives.",
    });
  }

  async function waitForMealPlanSelectionSync(): Promise<void> {
    const pending = mealPlanSelectionPromiseRef.current;
    if (pending) {
      await pending;
    }
  }

  async function runMealPlanOperation(run: () => Promise<void>): Promise<void> {
    if (mealPlanOperationLockedRef.current) {
      return;
    }
    mealPlanOperationLockedRef.current = true;
    try {
      await waitForMealPlanSelectionSync();
      await run();
    } finally {
      mealPlanOperationLockedRef.current = false;
    }
  }

  async function updateMealSelection(mealId: string, selectionStatus: MealPlanItem["selectionStatus"]) {
    const current = mealPlanDraftRef.current;
    const planHash = activeMealPlanHashRef.current;
    const conversationId = conversationIdRef.current;
    if (!current || !planHash || !conversationId || busyRef.current || mealPlanSelectionPending || mealPlanOperationLockedRef.current) {
      return;
    }
    const syncPromise = (async () => {
      setMealPlanSelectionPending(true);
      commitMealPlanRevision({
        status: "updating_selections",
        message: "Saving your selections...",
        priorPlanHash: planHash,
        activePlanHash: planHash,
      });
      try {
        const response = await postJson<MealPlanSelectionUpdateResponse>(
          "/api/meal-plans/selections",
          {
            conversationId,
            planId: current.planId,
            version: current.version,
            currentPlanHash: planHash,
            selections: current.meals.map((meal) => ({
              mealId: meal.mealId,
              selectionStatus: meal.mealId === mealId ? selectionStatus : meal.selectionStatus,
            })),
          },
        );
        mealPlanDraftRef.current = response.mealPlanDraft;
        activeMealPlanHashRef.current = response.planHash;
        setMealPlanDraft(response.mealPlanDraft);
        dispatchTimeline({
          type: "append_meal_plan",
          mealPlan: response.mealPlanDraft,
          planHash: response.planHash,
          now: nowIso(),
        });
        commitMealPlanRevision({
          status: "idle",
          message: null,
          priorPlanHash: planHash,
          activePlanHash: response.planHash,
        });
      } catch (error) {
        commitMealPlanRevision({
          status: "update_failed",
          message: safeErrorMessage(
            error,
            "SmartCart couldn't save that meal selection, so your previous meal plan was kept.",
          ),
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
      } finally {
        setMealPlanSelectionPending(false);
        mealPlanSelectionPromiseRef.current = null;
      }
    })();
    mealPlanSelectionPromiseRef.current = syncPromise;
    await syncPromise;
  }

  async function regenerateSelectedMeals() {
    await runMealPlanOperation(async () => {
      const current = mealPlanDraftRef.current;
      const planHash = activeMealPlanHashRef.current;
      const conversationId = conversationIdRef.current;
      if (!current || !planHash || !conversationId || busy) {
        return;
      }
      const replaceMealIds = current.meals
        .filter((meal) => meal.selectionStatus === "replace")
        .map((meal) => meal.mealId);
      const removeMealIds = current.meals
        .filter((meal) => meal.selectionStatus === "remove")
        .map((meal) => meal.mealId);
      if (replaceMealIds.length === 0) {
        commitMealPlanRevision({
          status: "update_failed",
          message: "Mark one or more meals Replace before regenerating.",
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
        return;
      }
      setBusy(true);
      busyRef.current = true;
      commitMealPlanRevision({
        status: "regenerating",
        message: `Regenerating ${replaceMealIds.length} meal${replaceMealIds.length === 1 ? "" : "s"}...`,
        priorPlanHash: planHash,
        activePlanHash: planHash,
      });
      try {
        const response = await postJson<MealPlanRegenerateResponse>("/api/meal-plans/regenerate", {
          conversationId,
          planId: current.planId,
          version: current.version,
          planHash,
          replaceMealIds,
          removeMealIds,
          userInstruction: null,
          operationId: `meal-regen-${current.planId}-${current.version}-${Date.now()}`,
        });
        mealPlanDraftRef.current = response.mealPlanDraft;
        activeMealPlanHashRef.current = response.planHash;
        setMealPlanDraft(response.mealPlanDraft);
        dispatchTimeline({
          type: "append_meal_plan",
          mealPlan: response.mealPlanDraft,
          planHash: response.planHash,
          now: nowIso(),
        });
        commitMealPlanRevision({
          status: response.status === "replacement_ready" ? "replacement_ready" : "update_failed",
          message:
            response.status === "replacement_ready"
              ? null
              : response.message || "Your current meal plan was kept. Choose another replacement or retry.",
          priorPlanHash: response.priorPlanHash,
          activePlanHash: response.planHash,
        });
      } catch (error) {
        commitMealPlanRevision({
          status: "update_failed",
          message: safeErrorMessage(
            error,
            "Your current meal plan was kept. Choose another replacement or retry.",
          ),
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    });
  }

  async function approveMealPlanAndBuildProposal() {
    await runMealPlanOperation(async () => {
      const current = mealPlanDraftRef.current;
      const planHash = activeMealPlanHashRef.current;
      const conversationId = conversationIdRef.current;
      if (!current || !planHash || !conversationId || busy) {
        return;
      }
      if (current.meals.some((meal) => meal.selectionStatus === "replace")) {
        commitMealPlanRevision({
          status: "update_failed",
          message: "Regenerate meals marked Replace before approval.",
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
        return;
      }
      if (current.meals.filter((meal) => meal.selectionStatus === "keep").length === 0) {
        commitMealPlanRevision({
          status: "update_failed",
          message: "Keep at least one meal before approval.",
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
        return;
      }
      setBusy(true);
      busyRef.current = true;
      try {
        const approval = await postJson<{
          ok: true;
          planId: string;
          version: number;
          planHash: string;
          approvedAt: string;
          approvedMealIds: string[];
          status: "approved";
          mealPlanDraft: MealPlanDraft;
        }>("/api/meal-plans/approve", {
          conversationId,
          planId: current.planId,
          version: current.version,
          planHash,
        });
        mealPlanDraftRef.current = approval.mealPlanDraft;
        activeMealPlanHashRef.current = approval.planHash;
        setMealPlanDraft(approval.mealPlanDraft);
        dispatchTimeline({
          type: "append_meal_plan",
          mealPlan: approval.mealPlanDraft,
          planHash: approval.planHash,
          now: nowIso(),
        });
        dispatchTimeline({ type: "mark_meal_plan_approved", planHash: approval.planHash, now: nowIso() });
        commitMealPlanRevision({
          status: "approved",
          message: null,
          priorPlanHash: planHash,
          activePlanHash: approval.planHash,
        });
        appendMessage("status", "Meal plan approved. SmartCart can now calculate quantities and build the proposal.");
        await runConversation({
          message:
            "The meal plan has been approved. Calculate the recipe manifest and build the read-only Walmart proposal from the approved meals.",
        });
      } catch (error) {
        commitMealPlanRevision({
          status: "update_failed",
          message: safeErrorMessage(
            error,
            "SmartCart could not approve that meal plan yet. Review the meal card and try again.",
          ),
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    });
  }

  async function cancelMealPlan() {
    await runMealPlanOperation(async () => {
      const current = mealPlanDraftRef.current;
      const planHash = activeMealPlanHashRef.current;
      const conversationId = conversationIdRef.current;
      if (!current || !planHash || !conversationId || busy) {
        return;
      }
      setBusy(true);
      busyRef.current = true;
      try {
        await postJson<MealPlanCancelResponse>("/api/meal-plans/cancel", {
          conversationId,
          planId: current.planId,
          version: current.version,
          planHash,
        });
        const canceled: MealPlanDraft = { ...current, status: "superseded", updatedAt: nowIso() };
        mealPlanDraftRef.current = null;
        activeMealPlanHashRef.current = null;
        setMealPlanDraft(null);
        dispatchTimeline({
          type: "append_meal_plan",
          mealPlan: canceled,
          planHash,
          now: nowIso(),
        });
        commitMealPlanRevision({
          status: "canceled",
          message: null,
          priorPlanHash: planHash,
          activePlanHash: null,
        });
      } catch (error) {
        commitMealPlanRevision({
          status: "update_failed",
          message: safeErrorMessage(error, "SmartCart could not cancel the meal plan. Try again."),
          priorPlanHash: planHash,
          activePlanHash: planHash,
        });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    });
  }

  async function buildWalmartCart() {
    if (!proposal || busy) {
      return;
    }
    setBusy(true);
    commitExecutionReport(null);
    try {
      appendMessage("status", "Locking the reviewed plan for approval...");
      const approved =
        approvedPlan ??
        (
          await postJson<{ approvedPlan: ApprovedCartPlan }>("/api/proposals/approve", {
            conversationId: conversationIdRef.current ?? undefined,
            proposal,
          })
        ).approvedPlan;
      setApprovedPlan(approved);
      appendMessage(
        "status",
        backendHealth.liveWritesEnabled
          ? `Adding approved item 1 of ${approved.items.length}...`
          : "Verifying approved Walmart items in read-only mode...",
      );
      const report = (await chrome.runtime.sendMessage({
        type: "SMARTCART_COMMIT_PLAN",
        approvedPlan: approved,
        serverUrl: SERVER_URL,
      })) as CartExecutionReport;
      commitExecutionReport(report);
      await postJson("/api/catalog/cart-execution-report", {
        conversationId: conversationIdRef.current ?? null,
        approvedPlan: approved,
        report,
      }).catch(() => undefined);
      appendMessage(
        report.status === "completed" || report.status === "read_only" ? "assistant" : "error",
        report.status === "completed"
          ? "The approved items were added and the cart was verified as accurately as possible."
          : report.status === "read_only"
            ? "Read-only verification finished. SmartCart did not click Add or change the Walmart cart."
            : "SmartCart finished with issues. Review the item-level report below.",
      );
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error ? error.message : "Could not build the Walmart cart.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function openWalmartCart() {
    await chrome.runtime.sendMessage({ type: "SMARTCART_OPEN_CART" });
  }

  async function runSearchDiagnostic() {
    setBusy(true);
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTCART_TEST_WALMART_SEARCH" });
      appendMessage(
        response?.search?.code ? "error" : "status",
        `Test Walmart Search: page ${response?.pageType ?? "unknown"}, candidates ${response?.candidateCount ?? 0}${
          response?.search?.code ? `, ${response.search.code}` : ""
        }.`,
      );
      await refreshWalmartStatus();
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error ? error.message : "Walmart search diagnostic failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function runConnectorTest() {
    setBusy(true);
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTCART_TEST_CONNECTOR" });
      const connectorDiagnostics = normalizeConnectorDiagnostics(response?.connectorDiagnostics);
      const result: ConnectorTestResult = {
        ok: Boolean(response?.ok),
        finalState:
          response?.finalState === "CONNECTOR_READY" ? "CONNECTOR_READY" : "CONNECTOR_FAILED",
        code: response?.code ? String(response.code) : null,
        ...(response?.error ? { error: String(response.error) } : {}),
        connectorDiagnostics,
        readOnly: true,
        zeroCartReads: true,
        zeroWriteActions: true,
        checkoutInvoked: false,
      };
      setConnectorTestResult(result);
      if (connectorDiagnostics) {
        setWalmartStatus((current) => ({
          ...current,
          ok: connectorDiagnostics.finalState === "CONNECTOR_READY",
          text:
            connectorDiagnostics.finalState === "CONNECTOR_READY"
              ? "Walmart connector ready"
              : connectorStatusTextFromDiagnostics(connectorDiagnostics),
          pageType:
            connectorDiagnostics.pageType === "unknown"
              ? current.pageType
              : connectorDiagnostics.pageType,
          connectorStatus: connectorDiagnostics.status,
          connectorDiagnostics,
        }));
      }
      appendMessage(
        result.ok ? "status" : "error",
        `Test Walmart Connector: ${result.finalState}${result.code ? ` (${result.code})` : ""}.`,
      );
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error ? error.message : "Walmart connector test failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyConnectorDiagnostics() {
    const diagnosticsPayload = makeConnectorDiagnosticsPayload(
      connectorTestResult,
      walmartStatus.connectorDiagnostics,
    );
    if (!diagnosticsPayload.connectorDiagnostics) {
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnosticsPayload, null, 2));
      appendMessage("status", "Copied sanitized connector diagnostics.");
    } catch {
      appendMessage("error", "Could not copy connector diagnostics to the clipboard.");
    }
  }

  async function copyBuildDiagnostics() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildDiagnosticsPayload, null, 2));
      appendMessage("status", "Copied sanitized build diagnostics.");
    } catch {
      appendMessage("error", "Could not copy diagnostics to the clipboard.");
    }
  }

  async function copyBatchDiagnostics() {
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTCART_BATCH_JOB_GET" });
      await navigator.clipboard.writeText(
        JSON.stringify(makeBatchDiagnosticsPayload(normalizeBatchJobSnapshot(response)), null, 2),
      );
      appendMessage("status", "Copied sanitized batch diagnostics.");
    } catch {
      appendMessage("error", "Could not copy batch diagnostics to the clipboard.");
    }
  }

  function makeLocalSessionReportPayload(snapshot: BatchJobSnapshot | null) {
    const completedCount =
      shoppingProgress?.overallCompletedRequirements ?? shoppingProgress?.completed ?? 0;
    const totalCount = shoppingProgress?.overallTotalRequirements ?? shoppingProgress?.total ?? 0;
    return createSanitizedSessionReport({
      buildIdentity: EXTENSION_BUILD_IDENTITY,
      backendBuildIdentity: backendHealth.buildIdentity,
      mode: backendHealth.liveWritesEnabled ? "live" : "read_only",
      requestSummary: null,
      conversationId: conversationIdRef.current,
      manifestId: proposal?.manifestId ?? manifestIdFromApprovedPlan(approvedPlan),
      manifestSummary: null,
      catalogSummary: null,
      browserTelemetry: null,
      timing: {
        shoppingElapsedMs: shoppingProgress?.elapsedMs ?? 0,
        batchElapsedMs: snapshot?.elapsedMs ?? 0,
        completedCount,
        totalCount,
        retryQueueSize: shoppingProgress?.retryQueueSize ?? 0,
      },
      proposalStatus: sessionProposalStatus(proposal),
      executionStatus: sessionExecutionStatus(executionReport, shoppingProgress),
      zeroWriteActions: executionReport ? executionReport.status === "read_only" : true,
      checkoutInvoked: executionReport?.checkoutInvoked ?? false,
    });
  }

  async function makeSessionReportPayload() {
    const response = await chrome.runtime.sendMessage({ type: "SMARTCART_BATCH_JOB_GET" });
    const snapshot = normalizeBatchJobSnapshot(response) ?? activeBatchSnapshotRef.current;
    try {
      return await postJson("/api/session-report", {
        conversationId: conversationIdRef.current,
        extensionBuildIdentity: EXTENSION_BUILD_IDENTITY,
        batchJob: snapshot,
        proposalStatus: sessionProposalStatus(proposal),
        executionStatus: sessionExecutionStatus(executionReport, shoppingProgress),
        zeroWriteActions: executionReport ? executionReport.status === "read_only" : true,
        checkoutInvoked: executionReport?.checkoutInvoked ?? false,
      });
    } catch {
      return makeLocalSessionReportPayload(snapshot);
    }
  }

  async function copySessionReport() {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(await makeSessionReportPayload(), null, 2),
      );
      appendMessage("status", "Copied sanitized session report.");
    } catch {
      appendMessage("error", "Could not copy session report to the clipboard.");
    }
  }

  async function analyzeCurrentSearchPage() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "SMARTCART_ANALYZE_WALMART_SEARCH_PAGE",
      });
      if (response?.error) {
        throw new Error(String(response.error));
      }
      setParserAnalysis({
        extensionBuildIdentity: EXTENSION_BUILD_IDENTITY,
        pageType: String(response?.pageType ?? "unknown"),
        currentUrl: response?.currentUrl ?? null,
        documentNonce: String(response?.documentNonce ?? "unknown"),
        navigationIdSuffix: response?.navigationIdSuffix ?? null,
        diagnostics: response?.diagnostics as WalmartSearchParserDiagnostics,
      });
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error
          ? error.message
          : "Could not analyze the current Walmart search page.",
      );
    }
  }

  async function copyParserDiagnostics() {
    if (!parserAnalysis) {
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(parserAnalysis, null, 2));
      appendMessage("status", "Copied sanitized parser diagnostics.");
    } catch {
      appendMessage("error", "Could not copy parser diagnostics to the clipboard.");
    }
  }

  async function analyzeCurrentCart() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "SMARTCART_ANALYZE_WALMART_CART",
      });
      if (response?.error) {
        const connectorDiagnostics = normalizeConnectorDiagnostics(response?.connectorDiagnostics);
        if (connectorDiagnostics) {
          setWalmartStatus((current) => ({
            ...current,
            ok: false,
            text: connectorStatusTextFromDiagnostics(connectorDiagnostics),
            connectorStatus: connectorDiagnostics.status,
            connectorDiagnostics,
          }));
        }
        throw new Error(connectorUserMessage(response?.code) ?? String(response.error));
      }
      if (response?.connectorRestored) {
        appendMessage("status", "Walmart connector restored. Analyzing the current cart...");
      }
      setCartParserAnalysis({
        extensionBuildIdentity: EXTENSION_BUILD_IDENTITY,
        pageType: String(response?.pageType ?? "unknown"),
        currentUrlPath: response?.currentUrlPath ?? null,
        documentNonce: String(response?.documentNonce ?? "unknown"),
        connectorDiagnostics: normalizeConnectorDiagnostics(response?.connectorDiagnostics),
        cart: {
          itemCount: Number(response?.cart?.itemCount ?? 0),
          subtotal: response?.cart?.subtotal ?? null,
          challengeDetected: Boolean(response?.cart?.challengeDetected),
        },
        diagnostics: response?.diagnostics as CartPageParserAnalysis["diagnostics"],
      });
      appendMessage("status", "Analyzed the current Walmart cart without writes.");
      await refreshWalmartStatus();
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error ? error.message : "Could not analyze the current Walmart cart.",
      );
    }
  }

  async function copyCartParserDiagnostics() {
    if (!cartParserAnalysis) {
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(cartParserAnalysis, null, 2));
      appendMessage("status", "Copied sanitized cart parser diagnostics.");
    } catch {
      appendMessage("error", "Could not copy cart parser diagnostics to the clipboard.");
    }
  }

  async function verifyStoreContinuity() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "SMARTCART_VERIFY_STORE_CONTINUITY",
      });
      if (response?.error) {
        throw new Error(String(response.error));
      }
      setStoreContinuityAnalysis(response as StoreContinuityPreflightAnalysis);
      appendMessage(
        response?.ok ? "status" : "error",
        `Store continuity preflight: ${String(response?.finalPreflightResult ?? "unknown")}.`,
      );
      await refreshWalmartStatus();
    } catch (error) {
      appendMessage(
        "error",
        error instanceof Error ? error.message : "Could not verify Walmart store continuity.",
      );
    }
  }

  async function copyStoreDiagnostics() {
    if (!storeContinuityAnalysis) {
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(storeContinuityAnalysis, null, 2));
      appendMessage("status", "Copied sanitized store diagnostics.");
    } catch {
      appendMessage("error", "Could not copy store diagnostics to the clipboard.");
    }
  }

  function renderProgressCard(progress: ShoppingProgressUpdate) {
    return (
      <section className="shopping-progress-card" aria-label="Shopping job progress">
        <div>
          <span className="progress-phase">{formatShoppingPhase(progress)}</span>
          <strong>{formatShoppingProgressSummary(progress)}</strong>
        </div>
        <div className="progress-meta">
          {formatCurrentRecipeBatchProgress(progress) ? (
            <span>{formatCurrentRecipeBatchProgress(progress)}</span>
          ) : null}
          {progress.currentItemLabel ? <span>{progress.currentItemLabel}</span> : null}
          {typeof progress.remainingCount === "number" && progress.remainingCount > 0 ? (
            <span>{progress.remainingCount} remaining</span>
          ) : null}
          <span>{formatElapsedMs(progress.elapsedMs)}</span>
          {formatApproxEta(progress) ? <span>{formatApproxEta(progress)}</span> : null}
          {progress.failed > 0 ? <span>{progress.failed} failed</span> : null}
          {progress.retryQueueSize ? <span>{progress.retryQueueSize} will be retried</span> : null}
          {progress.recoveredRetryCount ? (
            <span>{progress.recoveredRetryCount} recovered</span>
          ) : null}
          {progress.stalled ? <span className="warning-text">No new progress</span> : null}
          {progress.customerMessage ? (
            <span className="warning-text">{progress.customerMessage}</span>
          ) : null}
        </div>
        <div className="progress-actions">
          {isPausedShoppingPhase(progress.phase) ? (
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => void resumePausedShoppingJob()}
            >
              {progress.phase === "HUMAN_VERIFICATION_REQUIRED"
                ? "Resume after verification"
                : "Resume search"}
            </button>
          ) : null}
          <button
            type="button"
            className="secondary-button"
            disabled={isTerminalShoppingPhase(progress.phase)}
            onClick={() => void cancelShoppingJob()}
          >
            Cancel
          </button>
        </div>
      </section>
    );
  }

  function renderMealPlanCard(
    plan: MealPlanDraft,
    entry?: Extract<TimelineEntry, { kind: "meal_plan" }>,
  ) {
    const isApproved = (entry?.status ?? plan.status) === "approved";
    const isSuperseded = entry?.status === "superseded";
    const replaceCount = plan.meals.filter((meal) => meal.selectionStatus === "replace").length;
    const keptMealCount = plan.meals.filter((meal) => meal.selectionStatus === "keep").length;
    const planControlsDisabled =
      busy ||
      mealPlanSelectionPending ||
      mealPlanOperationLockedRef.current ||
      mealPlanRevision.status === "regenerating" ||
      mealPlanRevision.status === "updating_selections";
    const approvalHelper = mealPlanSelectionPending
      ? "Saving your selections..."
      : mealPlanRevision.status === "regenerating"
        ? "Regenerating selected meals..."
        : replaceCount > 0
          ? "Regenerate meals marked Replace before approval."
          : keptMealCount === 0
            ? "Keep at least one meal before approval."
            : null;
    const approvalDisabled = planControlsDisabled || replaceCount > 0 || keptMealCount === 0;
    return (
      <section className={`meal-plan-card ${isSuperseded ? "superseded" : ""}`}>
        <div className="meal-plan-header">
          <div>
            <span className="eyebrow">Meal plan v{plan.version}</span>
            <h2>{isSuperseded ? "Previous Meal Plan" : plan.title}</h2>
            <p>{plan.summary}</p>
          </div>
          <div className={`meal-plan-status ${isApproved ? "approved" : "draft"}`}>
            {isApproved ? "Approved" : isSuperseded ? "Replaced" : "Needs review"}
          </div>
        </div>
        <div className="meal-plan-context">
          <span>{plan.servingContext}</span>
          <span>{plan.constraintsSummary}</span>
        </div>
        <div className="meal-grid">
          {plan.meals
            .filter((meal) => meal.selectionStatus !== "remove" || !isSuperseded)
            .map((meal) => (
              <article key={meal.mealId} className={`meal-card ${meal.selectionStatus}`}>
                <div
                  className={`meal-image-placeholder ${placeholderClassForMeal(meal)}`}
                  role="img"
                  aria-label={meal.imageAltText || `${meal.title} placeholder`}
                >
                  <span>{meal.mealType.replace(/_/g, " ")}</span>
                </div>
                <div className="meal-card-body">
                  <h3>{meal.title}</h3>
                  <p>{meal.shortDescription}</p>
                  <div className="meal-meta">
                    <span>{meal.servings} servings</span>
                    {meal.expectedLeftoverServings > 0 ? (
                      <span>{meal.expectedLeftoverServings} leftovers</span>
                    ) : null}
                    <span>
                      {meal.estimatedPrepMinutes + meal.estimatedCookMinutes} min total
                    </span>
                    <span>{meal.difficulty}</span>
                  </div>
                  <div className="meal-tags">
                    <span>{meal.cuisine}</span>
                    {meal.dietaryTags.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                  <p className="why-it-fits">{meal.whyItFits}</p>
                  <div className="key-ingredients">
                    {meal.keyIngredients.map((ingredient) => (
                      <span key={ingredient}>{ingredient}</span>
                    ))}
                  </div>
                </div>
                {!isApproved && !isSuperseded ? (
                  <div className="meal-card-actions">
                    <button
                      type="button"
                      className={meal.selectionStatus === "keep" ? "primary-button" : "secondary-button"}
                      disabled={planControlsDisabled}
                      onClick={() => void updateMealSelection(meal.mealId, "keep")}
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      className={meal.selectionStatus === "replace" ? "primary-button" : "secondary-button"}
                      disabled={planControlsDisabled}
                      onClick={() => void updateMealSelection(meal.mealId, "replace")}
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={planControlsDisabled}
                      onClick={() => void updateMealSelection(meal.mealId, "remove")}
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
              </article>
            ))}
        </div>
        {!isApproved && !isSuperseded ? (
          <div className="meal-plan-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={planControlsDisabled || replaceCount === 0}
              onClick={() => void regenerateSelectedMeals()}
            >
              Regenerate selected
            </button>
            <button type="button" className="secondary-button" disabled={planControlsDisabled} onClick={() => void cancelMealPlan()}>
              Cancel plan
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={approvalDisabled}
              onClick={() => void approveMealPlanAndBuildProposal()}
            >
              Approve meals & build proposal
            </button>
            {approvalHelper ? <p className="meal-plan-helper">{approvalHelper}</p> : null}
          </div>
        ) : null}
      </section>
    );
  }

  function renderMealPlanRevisionCard(revision: MealPlanRevisionPayload) {
    if (revision.status === "idle" || !revision.message) {
      return null;
    }
    return (
      <section className={`meal-plan-revision ${revision.status}`}>
        <span>{revision.message}</span>
      </section>
    );
  }

  function renderSupersededProposalCard(entry: Extract<TimelineEntry, { kind: "proposal" }>) {
    const subtotal =
      entry.payload.estimatedSubtotal === null
        ? "subtotal unknown"
        : `$${entry.payload.estimatedSubtotal.toFixed(2)}`;
    return (
      <details className="proposal previous-proposal">
        <summary>
          <div>
            <h2>Previous Cart Preview</h2>
            <p>
              {entry.payload.items.length} items - {subtotal}
            </p>
            <span>Replaced by a newer proposal</span>
          </div>
          <strong>View details</strong>
        </summary>
        {renderProposalCard(entry.payload, { historical: true })}
      </details>
    );
  }

  function renderProposalCard(displayProposal: CartProposal, options: { historical?: boolean } = {}) {
    const displaySubtotalDelta =
      displayProposal.budget && displayProposal.estimatedSubtotal !== null
        ? Math.round((displayProposal.budget - displayProposal.estimatedSubtotal) * 100) / 100
        : null;
    const blockedForCurrentWriter = proposalBlockedForWriter(displayProposal);
    const reviewSummary = proposalReviewSummary(displayProposal, backendHealth.liveWritesEnabled);
    const discoverySummary = proposalDiscoverySummary(displayProposal);
    const proposalUpdating = options.historical === true || proposalRevision.status === "updating";
    const visibleWarnings = displayProposal.warnings.filter(
      (warning) => !/^Package contents could not be resolved conservatively\.?$/i.test(warning),
    );

    return (
      <section className="proposal">
        {proposalRevision.status !== "idle" && proposalRevision.message ? (
          <div
            className={`proposal-revision-banner ${proposalRevision.status}`}
            role={proposalRevision.status === "update_failed" ? "alert" : "status"}
          >
            {proposalRevision.message}
          </div>
        ) : null}
        <div className="proposal-header">
          <div>
            <h2>Cart Preview</h2>
            <p>{displayProposal.summary}</p>
            {displayProposal.expectedStore ? (
              <p className="store-context-line">
                Expected store: {displayProposal.expectedStore.selectedStoreText} (
                {displayProposal.expectedStore.fulfillmentMode})
              </p>
            ) : null}
          </div>
          <div className="proposal-total">
            <span>Estimated</span>
            <strong>{reviewSummary.subtotalText}</strong>
            {displaySubtotalDelta !== null ? (
              <small>
                {displaySubtotalDelta >= 0
                  ? `$${displaySubtotalDelta.toFixed(2)} left`
                  : `$${Math.abs(displaySubtotalDelta).toFixed(2)} over`}
              </small>
            ) : null}
          </div>
        </div>

        {displayProposal.recipePlanSummary ? (
          <div className="recipe-plan-summary">
            <span>{displayProposal.recipePlanSummary.guestEquivalents} guest equivalents</span>
            <span>{displayProposal.recipePlanSummary.dishCount} dishes</span>
            <span>{displayProposal.recipePlanSummary.recipeCount} recipes</span>
            <span>{displayProposal.recipePlanSummary.uniqueIngredientCount} ingredients</span>
            <span>{displayProposal.recipePlanSummary.auditStatus}</span>
            <span>
              batches {displayProposal.recipePlanSummary.requiredSearchBatchSizes.join(", ")}
            </span>
          </div>
        ) : null}
        {discoverySummary ? <div className="proposal-discovery-summary">{discoverySummary}</div> : null}

        <div className="proposal-items">
          {displayProposal.items.map((item) => {
            const coverage = coveragePresentationForItem(item);
            return (
              <article key={item.requestId} className="proposal-item">
                <div className="item-main">
                  <span className="requested">{item.requestedItem}</span>
                  <h3>{item.title}</h3>
                  <p>{item.reason}</p>
                  <div className="item-meta">
                    <span>{item.sizeText ?? "Size unknown"}</span>
                    <span>{item.availability ?? "Availability unknown"}</span>
                    <span>{item.confidence} confidence</span>
                  </div>
                  {item.manifestId ? (
                    <div className="coverage-summary">
                      <span>Required: {item.requiredQuantityDisplay ?? "unknown"}</span>
                      {item.existingCoverageDisplay ? (
                        <span>Already in cart: {item.existingCoverageDisplay}</span>
                      ) : null}
                      {item.remainingQuantityAfterExistingDisplay ? (
                        <span>Still needed: {item.remainingQuantityAfterExistingDisplay}</span>
                      ) : null}
                      <span>Quantity: {item.calculatedPackageCount ?? item.quantity}</span>
                      <span>Purchased: {coverage.purchasedText}</span>
                      {item.finalCoverageDisplay ? (
                        <span>Final coverage: {item.finalCoverageDisplay}</span>
                      ) : null}
                      <span>Coverage: {coverage.coverageText}</span>
                      {coverage.explanation ? (
                        <span className="warning-text">{coverage.explanation}</span>
                      ) : null}
                      {item.contributionSummary ? (
                        <span>Used in: {item.contributionSummary}</span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="item-controls">
                  <label>
                    Qty
                    <input
                      type="number"
                      min="1"
                      max="99"
                      value={item.quantity}
                      disabled={proposalUpdating || Boolean(item.manifestId)}
                      onChange={(event) =>
                        updateProposalItem(item.requestId, {
                          quantity: Math.max(1, Number(event.currentTarget.value) || 1),
                        })
                      }
                    />
                  </label>
                  <strong>
                    {item.estimatedLineTotal === null
                      ? "Price unknown"
                      : `$${item.estimatedLineTotal.toFixed(2)}`}
                  </strong>
                  {item.alternatives.length > 0 ? (
                    <select
                      aria-label={`Alternatives for ${item.requestedItem}`}
                      disabled={proposalUpdating}
                      onChange={(event) => {
                        const alternative = item.alternatives.find(
                          (entry) => entry.candidateId === event.currentTarget.value,
                        );
                        if (alternative) {
                          chooseAlternative(item, alternative);
                        }
                      }}
                      defaultValue=""
                    >
                      <option value="" disabled>
                        Alternatives
                      </option>
                      {item.alternatives.map((alternative) => (
                        <option key={alternative.candidateId} value={alternative.candidateId}>
                          {alternative.title}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <button
                    type="button"
                    disabled={proposalUpdating}
                    onClick={() => removeProposalItem(item.requestId)}
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    disabled={proposalUpdating}
                    onClick={() =>
                      sendMessage(`Find a cheaper replacement for ${item.requestedItem}.`)
                    }
                  >
                    Find cheaper
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {displayProposal.estimatedSavingsNotes.length > 0 || visibleWarnings.length > 0 ? (
          <div className="proposal-notes">
            {displayProposal.estimatedSavingsNotes.map((note) => (
              <p key={note}>{note}</p>
            ))}
            {visibleWarnings.map((warning) => (
              <p key={warning} className="warning-text">
                {warning}
              </p>
            ))}
          </div>
        ) : null}

        {blockedForCurrentWriter ? (
          <div className="proposal-blocker">
            Quantity-aware recipe proposals can be reviewed here, but Build Walmart Cart is
            disabled until the quantity-aware writer milestone is complete.
          </div>
        ) : null}

        <div className="proposal-review-footer" aria-label="Proposal review summary">
          <div className="review-total">
            <span>Estimated subtotal</span>
            <strong>{reviewSummary.subtotalText}</strong>
          </div>
          <div className="review-meta">
            <span>{reviewSummary.itemCount} items</span>
            <span>{reviewSummary.reviewRequiredItemCount} need review</span>
            <span>{reviewSummary.blockedItemCount} blocked</span>
            <span>{reviewSummary.storeText}</span>
            <span>{reviewSummary.fulfillmentMode}</span>
            <span>{reviewSummary.modeText}</span>
            {reviewSummary.priceWarning ? (
              <span className="warning-text">{reviewSummary.priceWarning}</span>
            ) : null}
          </div>
        </div>

        {!options.historical ? <div className="approval-row">
          <button
            type="button"
            className="secondary-button"
            disabled={proposalUpdating}
            onClick={() => commitProposal(null)}
          >
            Cancel proposal
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={busy || proposalUpdating || blockedForCurrentWriter}
            onClick={buildWalmartCart}
          >
            {backendHealth.liveWritesEnabled ? "Build Walmart Cart" : "Verify Approved Items"}
          </button>
        </div> : null}
      </section>
    );
  }

  function renderExecutionReport(report: CartExecutionReport) {
    return (
      <section className="execution-report">
        <div className="report-header">
          <h2>Cart Report</h2>
          <button type="button" onClick={openWalmartCart}>
            Open Walmart Cart
          </button>
        </div>
        {report.results.map((result) => (
          <div key={`${result.requestId}-${result.itemId}`} className={`report-line ${result.status}`}>
            <strong>{result.title}</strong>
            <span>
              {result.status}: {result.message}
            </span>
          </div>
        ))}
        {report.warnings.map((warning) => (
          <div key={warning} className="report-warning">
            {warning}
          </div>
        ))}
        {report.storeVerification?.length ? (
          <div className="store-verification-report">
            {report.storeVerification.map((verification, index) => (
              <StoreVerificationLine
                key={`${verification.status}-${verification.checkedAt}-${index}`}
                verification={verification}
              />
            ))}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <div className="header-title-row">
            <h1>SmartCart</h1>
            <span
              className="build-label"
              title={`Built ${EXTENSION_BUILD_IDENTITY.buildTime} (${EXTENSION_BUILD_IDENTITY.buildMode})`}
            >
              {formatBuildLabel(EXTENSION_BUILD_IDENTITY)}
            </span>
          </div>
          <p>Conversational Walmart cart builder</p>
        </div>
        <div className="header-actions">
          <button type="button" className="ghost-button" onClick={startNewConversation}>
            New conversation
          </button>
          <button
            type="button"
            className="ghost-button diagnostics-open-button"
            aria-label="Developer diagnostics"
            onClick={() => setDiagnosticsOpen(true)}
          >
            <span className="wide-label">Developer diagnostics</span>
            <span className="narrow-label">Dev</span>
          </button>
        </div>
      </header>

      <section
        className={`build-mismatch-warning ${buildMismatch ? "" : "is-empty"}`}
        role={buildMismatch ? "alert" : undefined}
      >
        {buildMismatch ? (
          <>SmartCart build mismatch. Reload the extension and restart the backend.</>
        ) : null}
      </section>

      <section className="status-row" aria-label="Connection status">
        <span className={backendHealth.ok ? "status-pill ok" : "status-pill warn"}>
          Backend {backendHealth.ok ? "ready" : "offline"}
        </span>
        <span className={backendHealth.liveWritesEnabled ? "status-pill warn" : "status-pill ok"}>
          {backendHealth.liveWritesEnabled
            ? "Live cart writes enabled"
            : "Read-only verification mode"}
        </span>
        <button type="button" className="status-pill button-pill" onClick={refreshWalmartStatus}>
          Refresh Walmart Context
        </button>
        <button
          type="button"
          className="status-pill button-pill"
          disabled={busy}
          onClick={runConnectorTest}
        >
          Test Walmart Connector
        </button>
        <span className={walmartStatus.ok ? "status-pill ok" : "status-pill warn"}>
          {walmartStatus.text}
        </span>
        <span className={connectorStatusClass(walmartStatus.connectorStatus)}>
          Walmart connector {connectorStatusLabel(walmartStatus.connectorStatus)}
        </span>
        <span className="status-pill">Page {walmartStatus.pageType}</span>
        <span className="status-pill">Current mode {walmartStatus.fulfillmentMode}</span>
        {walmartStatus.selectedStoreText ? (
          <span className="status-pill">
            Current observed store {walmartStatus.selectedStoreText}
          </span>
        ) : null}
        <span
          className={walmartStatus.selectedStoreConfirmed ? "status-pill ok" : "status-pill warn"}
        >
          {walmartStatus.selectedStoreConfirmed
            ? "Current tab store confirmed"
            : "Current tab store unconfirmed"}
        </span>
        <span className="status-pill">Source {walmartStatus.storeDetectionSource}</span>
        {walmartStatus.diagnostic ? (
          <span className="status-pill warn">{walmartStatus.diagnostic}</span>
        ) : null}
        {import.meta.env.DEV ? (
          <button
            type="button"
            className="status-pill button-pill"
            disabled={busy}
            onClick={runSearchDiagnostic}
          >
            Test Walmart Search
          </button>
        ) : null}
      </section>

      <section className="conversation" ref={scrollRef} onScroll={handleConversationScroll}>
        {timelineEntries.length === 0 ? (
          <div className="empty-state">
            Tell SmartCart what groceries or household products you need.
          </div>
        ) : null}
        {timelineEntries.map((entry) => {
          if (entry.kind === "message") {
            return (
              <div key={entry.entryId} className={messageClassName(entry.payload.role)}>
                {entry.payload.role === "assistant" ? (
                  <AssistantMessageContent text={entry.payload.text} />
                ) : (
                  entry.payload.text
                )}
              </div>
            );
          }
          if (entry.kind === "progress") {
            return <div key={entry.entryId}>{renderProgressCard(entry.payload)}</div>;
          }
          if (entry.kind === "meal_plan") {
            return <div key={entry.entryId}>{renderMealPlanCard(entry.payload, entry)}</div>;
          }
          if (entry.kind === "proposal") {
            return (
              <div
                key={entry.entryId}
                ref={entry.status === "active" ? activeProposalEntryRef : undefined}
              >
                {entry.status === "superseded"
                  ? renderSupersededProposalCard(entry)
                  : renderProposalCard(entry.payload)}
              </div>
            );
          }
          if (entry.kind === "proposal_revision") {
            return null;
          }
          if (entry.kind === "meal_plan_revision") {
            return <div key={entry.entryId}>{renderMealPlanRevisionCard(entry.payload)}</div>;
          }
          return <div key={entry.entryId}>{renderExecutionReport(entry.payload)}</div>;
        })}
        <div ref={timelineSentinelRef} className="timeline-sentinel" aria-hidden="true" />
      </section>
      {showJumpToLatest ? (
        <button type="button" className="jump-to-latest" onClick={jumpToLatest}>
          Jump to latest
        </button>
      ) : null}

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void sendMessage(input);
        }}
      >
        <textarea
          ref={composerTextareaRef}
          aria-label="Message SmartCart"
          value={input}
          onChange={(event) => setInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void sendMessage(input);
            }
          }}
          placeholder="Build a Walmart cart for two adults..."
          rows={2}
        />
        <button type="submit" className="primary-button" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>

      {diagnosticsOpen ? (
        <div
          className="diagnostics-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="developer-diagnostics-title"
        >
          <section className="diagnostics-drawer">
            <header className="diagnostics-drawer-header">
              <h2 id="developer-diagnostics-title">Developer diagnostics</h2>
              <button
                ref={diagnosticsCloseButtonRef}
                type="button"
                className="secondary-button"
                onClick={() => setDiagnosticsOpen(false)}
              >
                Close
              </button>
            </header>
            <div className="diagnostics-drawer-body">
        <div className="build-diagnostics">
          <dl>
            <div>
              <dt>Extension version</dt>
              <dd>{EXTENSION_BUILD_IDENTITY.extensionVersion}</dd>
            </div>
            <div>
              <dt>Extension commit</dt>
              <dd>{EXTENSION_BUILD_IDENTITY.commit}</dd>
            </div>
            <div>
              <dt>Extension build time</dt>
              <dd>{EXTENSION_BUILD_IDENTITY.buildTime}</dd>
            </div>
            <div>
              <dt>Background commit</dt>
              <dd>{walmartStatus.connectorDiagnostics?.extensionBuild.commit ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Backend commit</dt>
              <dd>{backendHealth.buildIdentity?.commit ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Backend build time</dt>
              <dd>{backendHealth.buildIdentity?.buildTime ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Connector status</dt>
              <dd>{connectorStatusLabel(walmartStatus.connectorStatus)}</dd>
            </div>
            <div>
              <dt>Connector document</dt>
              <dd>{walmartStatus.connectorDiagnostics?.documentIdSuffix ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Connector page</dt>
              <dd>{walmartStatus.connectorDiagnostics?.pageType ?? walmartStatus.pageType}</dd>
            </div>
            <div>
              <dt>Connector path</dt>
              <dd>{walmartStatus.connectorDiagnostics?.validatedUrlPath ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Connector final state</dt>
              <dd>{walmartStatus.connectorDiagnostics?.finalState ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Connector failure code</dt>
              <dd>
                {walmartStatus.connectorDiagnostics?.failureCode ??
                  connectorTestResult?.code ??
                  "none"}
              </dd>
            </div>
            <div>
              <dt>Active tab found</dt>
              <dd>{walmartStatus.connectorDiagnostics?.tabIdSuffix ? "yes" : "unknown"}</dd>
            </div>
            <div>
              <dt>Initial ping</dt>
              <dd>{walmartStatus.connectorDiagnostics?.initialPingResult ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Cached document ID used</dt>
              <dd>
                {walmartStatus.connectorDiagnostics?.initialPingTarget
                  ? String(
                      walmartStatus.connectorDiagnostics.initialPingTarget.cachedDocumentIdUsed,
                    )
                  : "unknown"}
              </dd>
            </div>
            <div>
              <dt>Minimal probe</dt>
              <dd>{walmartStatus.connectorDiagnostics?.minimalProbeResult ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Bootstrap file</dt>
              <dd>{walmartStatus.connectorDiagnostics?.bootstrapFilePath ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Bootstrap injection</dt>
              <dd>{walmartStatus.connectorDiagnostics?.bootstrapInjectionResult ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Post-injection ping</dt>
              <dd>{walmartStatus.connectorDiagnostics?.postInjectionPingResult ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Bootstrap commit</dt>
              <dd>
                {walmartStatus.connectorDiagnostics?.bootstrapBuild?.commit ??
                  walmartStatus.connectorDiagnostics?.contentScriptBuild?.commit ??
                  "unknown"}
              </dd>
            </div>
            <div>
              <dt>Content commit</dt>
              <dd>{walmartStatus.connectorDiagnostics?.contentScriptBuild?.commit ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Runtime commit</dt>
              <dd>{walmartStatus.connectorDiagnostics?.runtimeBuild?.commit ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Runtime initialization</dt>
              <dd>
                {walmartStatus.connectorDiagnostics?.runtimeInitializationResult ?? "unknown"}
              </dd>
            </div>
            <div>
              <dt>Runtime ready</dt>
              <dd>{walmartStatus.connectorDiagnostics?.runtimeReadyResult ?? "unknown"}</dd>
            </div>
          </dl>
          <button type="button" className="secondary-button" onClick={copyBuildDiagnostics}>
            Copy diagnostics
          </button>
          <button type="button" className="secondary-button" onClick={copyBatchDiagnostics}>
            Copy Batch Diagnostics
          </button>
          <button type="button" className="secondary-button" onClick={copySessionReport}>
            Copy Session Report
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={
              !walmartStatus.connectorDiagnostics && !connectorTestResult?.connectorDiagnostics
            }
            onClick={copyConnectorDiagnostics}
          >
            Copy Connector Diagnostics
          </button>
        </div>
        <div className="parser-diagnostics">
          <div className="parser-diagnostics-actions">
            <p>Walmart connector diagnostics</p>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={runConnectorTest}
            >
              Test Walmart Connector
            </button>
          </div>
          {walmartStatus.connectorDiagnostics ? (
            <pre>{JSON.stringify(walmartStatus.connectorDiagnostics, null, 2)}</pre>
          ) : (
            <p>Connector diagnostics have not been collected for the current Walmart page.</p>
          )}
        </div>
        <div className="parser-diagnostics">
          <div className="parser-diagnostics-actions">
            <button type="button" className="secondary-button" onClick={analyzeCurrentSearchPage}>
              Analyze Current Walmart Search Page
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={!parserAnalysis}
              onClick={copyParserDiagnostics}
            >
              Copy Parser Diagnostics
            </button>
          </div>
          {parserAnalysis ? (
            <pre>{JSON.stringify(parserAnalysis, null, 2)}</pre>
          ) : (
            <p>Parser diagnostics have not been collected for the current Walmart page.</p>
          )}
        </div>
        <div className="parser-diagnostics">
          <div className="parser-diagnostics-actions">
            <button type="button" className="secondary-button" onClick={analyzeCurrentCart}>
              Analyze Current Walmart Cart
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={!cartParserAnalysis}
              onClick={copyCartParserDiagnostics}
            >
              Copy Cart Parser Diagnostics
            </button>
          </div>
          {cartParserAnalysis ? (
            <pre>{JSON.stringify(cartParserAnalysis, null, 2)}</pre>
          ) : (
            <p>Cart parser diagnostics have not been collected for the current Walmart cart.</p>
          )}
        </div>
        <div className="parser-diagnostics">
          <div className="parser-diagnostics-actions">
            <button type="button" className="secondary-button" onClick={verifyStoreContinuity}>
              Verify Store Continuity
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={!storeContinuityAnalysis}
              onClick={copyStoreDiagnostics}
            >
              Copy Store Diagnostics
            </button>
          </div>
          {storeContinuityAnalysis ? (
            <pre>{JSON.stringify(storeContinuityAnalysis, null, 2)}</pre>
          ) : (
            <p>
              Store continuity diagnostics have not been collected for the current Walmart page.
            </p>
          )}
        </div>
        <pre>{JSON.stringify(diagnostics, null, 2)}</pre>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}

function StoreVerificationLine({ verification }: { verification: StoreVerificationResult }) {
  return (
    <div className={`store-verification-line ${verification.status.toLowerCase()}`}>
      <strong>{formatStoreVerificationHeading(verification)}</strong>
      <span>Expected store: {verification.expectedStore?.selectedStoreText ?? "unknown"}</span>
      <span>
        Current observed store: {verification.observedStore?.selectedStoreText ?? "unavailable"}
      </span>
      <span>Fulfillment observation: {verification.observedFulfillmentMode}</span>
    </div>
  );
}

function formatStoreVerificationHeading(verification: StoreVerificationResult): string {
  const label =
    verification.pageType === "product"
      ? "Product-page store result"
      : verification.pageType === "cart"
        ? "Cart-page store observation"
        : `${verification.pageType}-page store observation`;
  return `${label}: ${formatStoreVerificationStatus(verification.status)}`;
}

function formatStoreVerificationStatus(status: string): string {
  return status
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

function placeholderClassForMeal(meal: MealPlanItem): string {
  const text = `${meal.mealType} ${meal.cuisine} ${meal.dietaryTags.join(" ")}`.toLowerCase();
  if (/dessert|cupcake|cookie|brownie/.test(text)) {
    return "sweet";
  }
  if (/vegetarian|salad|vegetable|side/.test(text)) {
    return "vegetable";
  }
  if (/appetizer|snack|late_night/.test(text)) {
    return "small-bites";
  }
  if (/italian|pasta/.test(text)) {
    return "pasta";
  }
  return "savory";
}

function manifestIdFromApprovedPlan(plan: ApprovedCartPlan | null): string | null {
  return plan?.items.find((item) => item.manifestId)?.manifestId ?? null;
}

function proposalBlockedForWriter(proposal: CartProposal): boolean {
  return (
    proposal.approvalEligible === false ||
    proposal.quantityAwareWriteRequired === true ||
    proposal.items.some((item) => item.currentWriterSupported === false)
  );
}

function sessionProposalStatus(
  proposal: CartProposal | null,
): "complete" | "complete_with_estimates" | "incomplete_review_required" | "blocked" | null {
  if (!proposal) {
    return null;
  }
  if (proposal.recipePlanSummary?.auditStatus === "blocked") {
    return "blocked";
  }
  if (proposal.approvalEligible === false || (proposal.approvalBlockingIssues?.length ?? 0) > 0) {
    return "incomplete_review_required";
  }
  if (
    proposal.quantityAwareWriteRequired === true ||
    proposal.recipePlanSummary?.auditStatus === "review_required"
  ) {
    return "complete_with_estimates";
  }
  return "complete";
}

function sessionExecutionStatus(
  report: CartExecutionReport | null,
  progress: ShoppingProgressUpdate | null,
): CartJobStatus | null {
  if (report) {
    if (report.status === "completed") {
      return "completed";
    }
    if (report.status === "failed" || report.status === "partial" || report.status === "blocked") {
      return "failed";
    }
    return null;
  }
  if (!progress) {
    return null;
  }
  if (progress.phase === "CANCELED") {
    return "canceled";
  }
  if (progress.phase === "COMPLETED") {
    return "completed";
  }
  if (progress.phase === "FAILED" || progress.phase === "PARTIAL") {
    return "failed";
  }
  if (progress.phase === "COMMITTING" || progress.phase === "VERIFYING") {
    return "running";
  }
  return null;
}

function formatShoppingPhase(progress: ShoppingProgressUpdate): string {
  if (progress.customerPhase === "first_pass") {
    return "First pass";
  }
  if (progress.customerPhase === "retrying") {
    return "Retrying ingredients";
  }
  if (progress.customerPhase === "cooling_down") {
    return "Cooling down";
  }
  if (progress.customerPhase === "paused") {
    return "Paused";
  }
  if (progress.customerPhase === "optimizing") {
    return "Optimizing proposal";
  }
  const phase = progress.phase;
  if (phase === "HUMAN_VERIFICATION_REQUIRED") {
    return "Human verification required";
  }
  if (phase === "DEGRADED_PAUSE") {
    return "Paused before retrying";
  }
  return phase
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

function formatShoppingProgressSummary(progress: ShoppingProgressUpdate): string {
  if (
    typeof progress.overallCompletedRequirements === "number" &&
    typeof progress.overallTotalRequirements === "number" &&
    progress.overallTotalRequirements > progress.total
  ) {
    return `${progress.overallCompletedRequirements}/${progress.overallTotalRequirements} ingredients complete`;
  }
  return `${progress.completed}/${progress.total} searched`;
}

function formatCurrentRecipeBatchProgress(progress: ShoppingProgressUpdate): string | null {
  if (
    typeof progress.currentBatchIndex !== "number" ||
    typeof progress.totalBatchCount !== "number" ||
    typeof progress.currentBatchSize !== "number"
  ) {
    return null;
  }
  const currentCompleted =
    typeof progress.currentBatchCompleted === "number"
      ? progress.currentBatchCompleted
      : progress.completed;
  return `Batch ${progress.currentBatchIndex} of ${progress.totalBatchCount}: ${currentCompleted}/${progress.currentBatchSize}`;
}

function formatElapsedMs(value: number): string {
  const seconds = Math.max(0, Math.round(value / 1000));
  return seconds < 60
    ? `${seconds}s elapsed`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s elapsed`;
}

function formatApproxEta(progress: ShoppingProgressUpdate): string | null {
  if (typeof progress.approxEtaMs !== "number" || progress.approxEtaMs <= 0) {
    return null;
  }
  const seconds = Math.max(1, Math.round(progress.approxEtaMs / 1000));
  const text =
    seconds < 60
      ? `${seconds}s`
      : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `About ${text} remaining`;
}

function normalizeBatchJobSnapshot(value: unknown): BatchJobSnapshot | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.error) {
    throw new Error(String(record.error));
  }
  if (record.ok === false) {
    throw new Error(String(record.code ?? "BATCH_JOB_ERROR"));
  }
  if (record.job === null) {
    return null;
  }
  if (record.ok === true && typeof record.jobId === "string") {
    return value as BatchJobSnapshot;
  }
  return null;
}

function requireBatchJobSnapshot(value: unknown, fallbackMessage: string): BatchJobSnapshot {
  const snapshot = normalizeBatchJobSnapshot(value);
  if (!snapshot) {
    throw new Error(fallbackMessage);
  }
  return snapshot;
}

function progressFromBatchSnapshot(snapshot: BatchJobSnapshot): ShoppingProgressUpdate {
  const lastProgressAtMs = Date.parse(snapshot.lastProgressAt);
  return {
    phase: snapshot.phase,
    completed: snapshot.completed,
    total: snapshot.total,
    currentWave: snapshot.currentWave,
    elapsedMs: snapshot.elapsedMs,
    failed: snapshot.failed,
    startedAt: snapshot.startedAt,
    updatedAt: snapshot.updatedAt,
    lastProgressAt: snapshot.lastProgressAt,
    stalled:
      snapshot.phase === "BATCH_SEARCHING" &&
      Number.isFinite(lastProgressAtMs) &&
      Date.now() - lastProgressAtMs > 45000,
    diagnosticCode: snapshot.diagnosticCode,
    recoverableFailedCount: snapshot.recoverableFailedCount,
    terminalFailedCount: snapshot.terminalFailedCount,
    challengedRequestCount: snapshot.challengedRequestCount,
    retryingCount: snapshot.retryingCount,
    retryQueueSize: snapshot.retryQueueSize,
    recoveredRetryCount: snapshot.recoveredRetryCount,
    pausedReason: snapshot.pausedReason,
    nextActionDelayMs: snapshot.nextActionDelayMs,
    concurrencyMode: snapshot.concurrencyMode,
    overallTotalRequirements: snapshot.overallTotalRequirements,
    overallCompletedRequirements: snapshot.overallCompletedRequirements,
    totalBatchCount: snapshot.totalBatchCount,
    currentBatchIndex: snapshot.currentBatchIndex,
    currentBatchSize: snapshot.currentBatchSize,
    currentBatchCompleted: snapshot.currentBatchCompleted,
    customerMessage: snapshot.customerMessage,
    customerPhase: snapshot.customerPhase,
    currentItemLabel: snapshot.currentItemLabel,
    remainingCount: snapshot.remainingCount,
    cooldownRemainingMs: snapshot.cooldownRemainingMs,
    approxEtaMs: snapshot.approxEtaMs,
    searchPass: snapshot.searchPass,
  };
}

function latestTimelinePayload(
  state: TimelineState,
  kind: "progress",
): ShoppingProgressUpdate | null;
function latestTimelinePayload(state: TimelineState, kind: "proposal"): CartProposal | null;
function latestTimelinePayload(state: TimelineState, kind: "meal_plan"): MealPlanDraft | null;
function latestTimelinePayload(
  state: TimelineState,
  kind: "proposal_revision",
): ProposalRevisionPayload | null;
function latestTimelinePayload(
  state: TimelineState,
  kind: "meal_plan_revision",
): MealPlanRevisionPayload | null;
function latestTimelinePayload(
  state: TimelineState,
  kind: "execution_report",
): CartExecutionReport | null;
function latestTimelinePayload(
  state: TimelineState,
  kind: "progress" | "proposal" | "meal_plan" | "proposal_revision" | "meal_plan_revision" | "execution_report",
): ShoppingProgressUpdate | CartProposal | MealPlanDraft | ProposalRevisionPayload | MealPlanRevisionPayload | CartExecutionReport | null {
  const entries = selectTimelineEntries(state);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!entry || entry.kind !== kind) {
      continue;
    }
    if (entry.kind === "proposal" && entry.status === "superseded") {
      continue;
    }
    if (entry.kind === "meal_plan" && entry.status === "superseded") {
      continue;
    }
    if (entry.kind === kind) {
      return entry.payload;
    }
  }
  return null;
}

function isPausedBatchSnapshot(snapshot: BatchJobSnapshot): boolean {
  return snapshot.phase === "HUMAN_VERIFICATION_REQUIRED" || snapshot.phase === "DEGRADED_PAUSE";
}

function isPausedShoppingPhase(phase: ShoppingProgressUpdate["phase"]): boolean {
  return phase === "HUMAN_VERIFICATION_REQUIRED" || phase === "DEGRADED_PAUSE";
}

function customerMessageForBatchSnapshot(snapshot: BatchJobSnapshot): string {
  return (
    snapshot.customerMessage ??
    "SmartCart paused the saved Walmart search before making any cart changes. You can resume from the progress card."
  );
}

function isTerminalShoppingPhase(phase: ShoppingProgressUpdate["phase"]): boolean {
  return (
    phase === "OPTIMIZING_CART" ||
    phase === "PROPOSAL_READY" ||
    phase === "AWAITING_APPROVAL" ||
    phase === "COMMITTING" ||
    phase === "VERIFYING" ||
    phase === "COMPLETED" ||
    phase === "PARTIAL" ||
    phase === "FAILED" ||
    phase === "CANCELED"
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function makeBatchDiagnosticsPayload(snapshot: BatchJobSnapshot | null) {
  return {
    generatedAt: new Date().toISOString(),
    extensionBuildIdentity: EXTENSION_BUILD_IDENTITY,
    batchJob: snapshot
      ? {
          jobId: sanitizeDiagnosticsField(snapshot.jobId),
          batchId: sanitizeDiagnosticsField(snapshot.batchId),
          status: sanitizeDiagnosticsField(snapshot.status),
          generation: snapshot.generation,
          activeWaveLeaseId: snapshot.activeWaveLeaseId
            ? sanitizeDiagnosticsField(snapshot.activeWaveLeaseId)
            : null,
          activeWaveGeneration: snapshot.activeWaveGeneration,
          phase: sanitizeDiagnosticsField(snapshot.phase),
          completed: snapshot.completed,
          total: snapshot.total,
          failed: snapshot.failed,
          currentWave: snapshot.currentWave,
          elapsedMs: snapshot.elapsedMs,
          searchConcurrency: snapshot.searchConcurrency,
          internalSearchCount: snapshot.internalSearchCount,
          cacheHitCount: snapshot.cacheHitCount,
          retryCount: snapshot.retryCount,
          candidateCount: snapshot.candidateCount,
          pendingCount: snapshot.pendingCount,
          activeRequestCount: snapshot.activeRequestIds.length,
          workerTabCount: snapshot.workerTabCount,
          poisonedWorkerTabCount: snapshot.poisonedWorkerTabCount,
          recoverableFailedCount: snapshot.recoverableFailedCount,
          terminalFailedCount: snapshot.terminalFailedCount,
          challengedRequestCount: snapshot.challengedRequestCount,
          retryingCount: snapshot.retryingCount,
          retryQueueSize: snapshot.retryQueueSize,
          recoveredRetryCount: snapshot.recoveredRetryCount,
          resumeCount: snapshot.resumeCount,
          pausedReason: snapshot.pausedReason,
          nextActionDelayMs: snapshot.nextActionDelayMs,
          concurrencyMode: snapshot.concurrencyMode,
          overallTotalRequirements: snapshot.overallTotalRequirements,
          overallCompletedRequirements: snapshot.overallCompletedRequirements,
          totalBatchCount: snapshot.totalBatchCount,
          currentBatchIndex: snapshot.currentBatchIndex,
          currentBatchSize: snapshot.currentBatchSize,
          currentBatchCompleted: snapshot.currentBatchCompleted,
          customerMessage: snapshot.customerMessage,
          customerPhase: snapshot.customerPhase,
          currentItemLabel: snapshot.currentItemLabel
            ? sanitizeDiagnosticsField(snapshot.currentItemLabel)
            : null,
          remainingCount: snapshot.remainingCount,
          cooldownRemainingMs: snapshot.cooldownRemainingMs,
          approxEtaMs: snapshot.approxEtaMs,
          searchPass: snapshot.searchPass,
          circuitEpoch: snapshot.circuitEpoch,
          automaticCooldownCount: snapshot.automaticCooldownCount,
          manualResumeCount: snapshot.manualResumeCount,
          concurrencyPromotions: snapshot.concurrencyPromotions,
          concurrencyDemotions: snapshot.concurrencyDemotions,
          humanVerification: snapshot.humanVerification,
          cancellationRequested: snapshot.cancellationRequested,
          outputDelivered: snapshot.outputDelivered,
          diagnosticCode: snapshot.diagnosticCode
            ? sanitizeDiagnosticsField(snapshot.diagnosticCode)
            : null,
          buildIdentity: snapshot.buildIdentity,
          terminalOutput: snapshot.terminalOutput
            ? {
                status: snapshot.terminalOutput.status,
                completedCount: snapshot.terminalOutput.completedCount,
                failedCount: snapshot.terminalOutput.failedCount,
                elapsedMs: snapshot.terminalOutput.elapsedMs,
                internalSearchCount: snapshot.terminalOutput.internalSearchCount,
                searchConcurrency: snapshot.terminalOutput.searchConcurrency,
                candidateCount: snapshot.terminalOutput.candidateCount,
                cacheHitCount: snapshot.terminalOutput.cacheHitCount,
                retryCount: snapshot.terminalOutput.retryCount,
                zeroWriteActions: snapshot.terminalOutput.zeroWriteActions,
                checkoutInvoked: snapshot.terminalOutput.checkoutInvoked,
              }
            : null,
        }
      : null,
  };
}

function sanitizeDiagnosticsField(value: unknown): string {
  return String(value ?? "unknown")
    .replace(/[^A-Za-z0-9:_.+\-TZ]/g, "_")
    .slice(0, 120);
}

function normalizeBackendBuildIdentity(value: unknown): SmartCartBuildIdentity | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Partial<Record<keyof SmartCartBuildIdentity, unknown>>;
  return {
    commit: String(record.commit ?? "unknown"),
    buildTime: String(record.buildTime ?? "unknown"),
    extensionVersion: String(record.extensionVersion ?? "unknown"),
    buildMode: String(record.buildMode ?? "unknown"),
  };
}

function normalizeConnectorStatus(value: unknown): ConnectorDiagnostics["status"] {
  if (
    value === "ready" ||
    value === "missing" ||
    value === "recovering" ||
    value === "build_mismatch" ||
    value === "failed"
  ) {
    return value;
  }
  return "failed";
}

function normalizeConnectorDiagnostics(value: unknown): ConnectorDiagnostics | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  return value as ConnectorDiagnostics;
}

function connectorStatusClass(status: ConnectorDiagnostics["status"]): string {
  return status === "ready" ? "status-pill ok" : "status-pill warn";
}

function connectorStatusLabel(status: ConnectorDiagnostics["status"]): string {
  switch (status) {
    case "ready":
      return "ready";
    case "missing":
      return "missing";
    case "recovering":
      return "recovering";
    case "build_mismatch":
      return "build mismatch";
    case "failed":
      return "failed";
  }
}

function connectorStatusTextFromDiagnostics(diagnostics: ConnectorDiagnostics): string {
  if (diagnostics.finalState === "CONNECTOR_READY") {
    return "Walmart connector ready";
  }
  switch (diagnostics.failureCode) {
    case "CONTENT_SCRIPT_BUILD_MISMATCH":
      return "SmartCart build mismatch. Reload the extension and restart the backend.";
    case "HOST_PERMISSION_MISSING":
      return "Walmart access not granted";
    case "PROBE_PERMISSION_DENIED":
      return "Chrome blocked connector";
    case "BOOTSTRAP_INJECTION_FAILED":
    case "BOOTSTRAP_PING_FAILED":
      return "Connector bootstrap failed";
    case "RUNTIME_INITIALIZATION_FAILED":
      return "Connector reader failed";
    case "STALE_DOCUMENT":
      return "Walmart page changed";
    default:
      return "Walmart connector unavailable";
  }
}

function makeConnectorDiagnosticsPayload(
  connectorTestResult: ConnectorTestResult | null,
  fallbackDiagnostics: ConnectorDiagnostics | null,
) {
  const diagnostics = connectorTestResult?.connectorDiagnostics ?? fallbackDiagnostics;
  return {
    generatedAt: new Date().toISOString(),
    extensionBuildIdentity: EXTENSION_BUILD_IDENTITY,
    connectorTest: connectorTestResult
      ? {
          ok: connectorTestResult.ok,
          finalState: connectorTestResult.finalState,
          code: connectorTestResult.code,
          readOnly: connectorTestResult.readOnly,
          zeroCartReads: connectorTestResult.zeroCartReads,
          zeroWriteActions: connectorTestResult.zeroWriteActions,
          checkoutInvoked: connectorTestResult.checkoutInvoked,
        }
      : null,
    connectorDiagnostics: diagnostics
      ? {
          status: diagnostics.status,
          finalState: diagnostics.finalState,
          failureCode: diagnostics.failureCode,
          tabIdSuffix: diagnostics.tabIdSuffix,
          documentIdSuffix: diagnostics.documentIdSuffix,
          pageType: diagnostics.pageType,
          validatedUrlPath: diagnostics.validatedUrlPath,
          extensionBuild: diagnostics.extensionBuild,
          contentScriptBuild: diagnostics.contentScriptBuild,
          bootstrapBuild: diagnostics.bootstrapBuild,
          runtimeBuild: diagnostics.runtimeBuild,
          permissionPreflight: diagnostics.permissionPreflight,
          initialPingTarget: diagnostics.initialPingTarget,
          initialPingResult: diagnostics.initialPingResult,
          minimalProbeResult: diagnostics.minimalProbeResult,
          minimalProbe: diagnostics.minimalProbe,
          bootstrapFilePath: diagnostics.bootstrapFilePath,
          runtimeFilePath: diagnostics.runtimeFilePath,
          bootstrapInjectionResult: diagnostics.bootstrapInjectionResult,
          postInjectionPingResult: diagnostics.postInjectionPingResult,
          runtimeInitializationResult: diagnostics.runtimeInitializationResult,
          runtimeReadyResult: diagnostics.runtimeReadyResult,
          pingReady: diagnostics.pingReady,
          pingBootstrapStatus: diagnostics.pingBootstrapStatus,
          pingRuntimeStatus: diagnostics.pingRuntimeStatus,
          pingResult: diagnostics.pingResult,
          injectionAttempted: diagnostics.injectionAttempted,
          injectionResult: diagnostics.injectionResult,
          retryCount: diagnostics.retryCount,
          sanitizedErrorMessage: diagnostics.sanitizedErrorMessage,
          message: diagnostics.message,
          stateMachine: diagnostics.stateMachine,
        }
      : null,
  };
}

function connectorUserMessage(code: unknown): string | null {
  switch (code) {
    case "CONTENT_SCRIPT_BUILD_MISMATCH":
      return "SmartCart build mismatch. Reload the extension and restart the backend.";
    case "HOST_PERMISSION_MISSING":
      return "Chrome has not granted SmartCart access to Walmart. Open the extension details and allow walmart.com.";
    case "PROBE_PERMISSION_DENIED":
      return "Chrome blocked SmartCart from connecting to this Walmart tab.";
    case "BOOTSTRAP_INJECTION_FAILED":
      return "SmartCart's Walmart connector could not start on this page.";
    case "BOOTSTRAP_PING_FAILED":
      return "SmartCart started its connector, but the page did not respond.";
    case "RUNTIME_INITIALIZATION_FAILED":
      return "SmartCart connected to Walmart, but its page reader could not start.";
    case "STALE_DOCUMENT":
      return "Walmart changed pages during the operation. Try again after the page finishes loading.";
    case "CONTENT_SCRIPT_PERMISSION_DENIED":
    case "NON_WALMART_TAB":
    case "UNSAFE_RETRY_BLOCKED":
    case "CONTENT_SCRIPT_MISSING":
      return "SmartCart could not connect to this Walmart page. No cart changes were made.";
    default:
      return null;
  }
}
