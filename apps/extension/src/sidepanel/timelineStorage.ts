import {
  CartExecutionReportSchema,
  CartProposalSchema,
  MealPlanDraftSchema,
  ShoppingJobPhaseSchema,
  type CartExecutionReport,
  type CartProposal,
  type MealPlanDraft,
} from "@smartcart/contracts";
import type { ShoppingProgressUpdate } from "./conversationLoop.js";
import {
  normalizeTimelineState,
  selectTimelineEntries,
  type TimelineEntry,
  type TimelineMessagePayload,
  type MealPlanRevisionPayload,
  type ProposalRevisionPayload,
  type TimelineState,
} from "./timeline.js";

export const TIMELINE_STORAGE_SCHEMA_VERSION = 1;
export const TIMELINE_STORAGE_MAX_ENTRIES = 80;
export const TIMELINE_STORAGE_MAX_TEXT_CHARS = 2000;
export const TIMELINE_STORAGE_MAX_JSON_CHARS = 200_000;

export interface TimelineStorageArea {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

interface StoredTimelineEnvelope {
  schemaVersion: typeof TIMELINE_STORAGE_SCHEMA_VERSION;
  conversationId: string;
  savedAt: string;
  state: TimelineState;
}

const MESSAGE_ROLES = new Set<TimelineMessagePayload["role"]>([
  "user",
  "assistant",
  "status",
  "error",
]);
const SINGLETON_KINDS = new Set<TimelineEntry["kind"]>([
  "progress",
  "proposal_revision",
  "meal_plan_revision",
  "execution_report",
]);
const PROHIBITED_STORAGE_KEY_PATTERN =
  /(?:secret|token|cookie|credential|password|rawhtml|raw_html|html|address|payment|account)/i;

export function makeChromeSessionTimelineStorage(): TimelineStorageArea {
  return {
    get: (keys) => chrome.storage.session.get(keys) as Promise<Record<string, unknown>>,
    set: (items) => chrome.storage.session.set(items),
    remove: (keys) => chrome.storage.session.remove(keys),
  };
}

export function timelineStorageKey(conversationId: string): string {
  return `smartcart:timeline:${encodeURIComponent(conversationId)}`;
}

export async function loadStoredTimeline(
  storage: TimelineStorageArea,
  conversationId: string,
): Promise<TimelineState | null> {
  const key = timelineStorageKey(conversationId);
  const result = await storage.get(key);
  return parseStoredTimelineEnvelope(result[key], conversationId);
}

export async function saveStoredTimeline(
  storage: TimelineStorageArea,
  conversationId: string,
  state: TimelineState,
): Promise<void> {
  await storage.set({ [timelineStorageKey(conversationId)]: serializeTimelineState(conversationId, state) });
}

export async function clearStoredTimeline(
  storage: TimelineStorageArea,
  conversationId: string,
): Promise<void> {
  await storage.remove(timelineStorageKey(conversationId));
}

export function serializeTimelineState(
  conversationId: string,
  state: TimelineState,
  savedAt = new Date().toISOString(),
): StoredTimelineEnvelope {
  let sanitizedState = sanitizeTimelineForStorage(state);
  let envelope: StoredTimelineEnvelope = {
    schemaVersion: TIMELINE_STORAGE_SCHEMA_VERSION,
    conversationId,
    savedAt,
    state: sanitizedState,
  };
  while (
    JSON.stringify(envelope).length > TIMELINE_STORAGE_MAX_JSON_CHARS &&
    sanitizedState.entries.length > 0
  ) {
    sanitizedState = normalizeTimelineState({
      nextSequence: sanitizedState.nextSequence,
      entries: sanitizedState.entries.slice(1),
    });
    envelope = {
      schemaVersion: TIMELINE_STORAGE_SCHEMA_VERSION,
      conversationId,
      savedAt,
      state: sanitizedState,
    };
  }
  return envelope;
}

export function parseStoredTimelineEnvelope(
  value: unknown,
  expectedConversationId: string,
): TimelineState | null {
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "conversationId", "savedAt", "state"])) {
    return null;
  }
  if (
    value.schemaVersion !== TIMELINE_STORAGE_SCHEMA_VERSION ||
    value.conversationId !== expectedConversationId ||
    typeof value.savedAt !== "string"
  ) {
    return null;
  }
  return parseTimelineState(value.state);
}

export function sanitizeTimelineForStorage(state: TimelineState): TimelineState {
  const entries = selectTimelineEntries(state)
    .map((entry) => sanitizeTimelineEntry(entry))
    .filter((entry): entry is TimelineEntry => entry !== null)
    .slice(-TIMELINE_STORAGE_MAX_ENTRIES);
  return normalizeTimelineState({
    nextSequence: state.nextSequence,
    entries,
  });
}

function parseTimelineState(value: unknown): TimelineState | null {
  if (!isRecord(value) || !hasExactKeys(value, ["nextSequence", "entries"])) {
    return null;
  }
  if (!isPositiveInteger(value.nextSequence) || !Array.isArray(value.entries)) {
    return null;
  }
  const entries: TimelineEntry[] = [];
  const singletonKinds = new Set<TimelineEntry["kind"]>();
  const entryIds = new Set<string>();
  for (const rawEntry of value.entries) {
    const entry = parseTimelineEntry(rawEntry);
    if (!entry || entryIds.has(entry.entryId)) {
      return null;
    }
    if (SINGLETON_KINDS.has(entry.kind)) {
      if (singletonKinds.has(entry.kind)) {
        return null;
      }
      singletonKinds.add(entry.kind);
    }
    entryIds.add(entry.entryId);
    entries.push(entry);
  }
  if (entries.length > TIMELINE_STORAGE_MAX_ENTRIES) {
    return null;
  }
  return normalizeTimelineState({ nextSequence: value.nextSequence, entries });
}

function parseTimelineEntry(value: unknown): TimelineEntry | null {
  if (
    !isRecord(value) ||
    !hasRequiredKeys(value, ["entryId", "sequence", "createdAt", "updatedAt", "kind", "payload"])
  ) {
    return null;
  }
  if (
    typeof value.entryId !== "string" ||
    !isPositiveInteger(value.sequence) ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return null;
  }
  if (value.kind === "message") {
    const payload = parseMessagePayload(value.payload);
    return payload
      ? {
          entryId: value.entryId,
          sequence: value.sequence,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
          kind: "message",
          payload,
        }
      : null;
  }
  if (value.kind === "progress") {
    const payload = sanitizeProgressPayload(value.payload);
    return payload
      ? {
          entryId: value.entryId,
          sequence: value.sequence,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
          kind: "progress",
          payload,
        }
      : null;
  }
  if (value.kind === "proposal") {
    const payload = parseProposalPayload(value.payload);
    if (!payload) {
      return null;
    }
    return {
      entryId: value.entryId,
      sequence: value.sequence,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      kind: "proposal",
      proposalHash: typeof value.proposalHash === "string" ? value.proposalHash : `legacy-${value.sequence}`,
      proposalRevisionNumber: nonNegativeNumber(value.proposalRevisionNumber) ?? 1,
      proposalOrigin:
        value.proposalOrigin === "deterministic_catalog_backed"
          ? "deterministic_catalog_backed"
          : "model_present_cart_proposal",
      manifestId: typeof value.manifestId === "string" ? value.manifestId : null,
      manifestGeneration: nonNegativeNumber(value.manifestGeneration),
      status:
        value.status === "updating" ||
        value.status === "superseded" ||
        value.status === "update_failed"
          ? value.status
          : "active",
      supersededByProposalHash:
        typeof value.supersededByProposalHash === "string" ? value.supersededByProposalHash : null,
      payload,
    };
  }
  if (value.kind === "meal_plan") {
    const payload = parseMealPlanPayload(value.payload);
    if (!payload) {
      return null;
    }
    return {
      entryId: value.entryId,
      sequence: value.sequence,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      kind: "meal_plan",
      planHash: typeof value.planHash === "string" ? value.planHash : `legacy-${value.sequence}`,
      planId: typeof value.planId === "string" ? value.planId : payload.planId,
      planVersion: nonNegativeNumber(value.planVersion) ?? payload.version,
      status:
        value.status === "revising" || value.status === "approved" || value.status === "superseded"
          ? value.status
          : "draft",
      supersededByPlanHash:
        typeof value.supersededByPlanHash === "string" ? value.supersededByPlanHash : null,
      payload,
    };
  }
  if (value.kind === "proposal_revision") {
    const payload = parseProposalRevisionPayload(value.payload);
    return payload
      ? {
          entryId: value.entryId,
          sequence: value.sequence,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
          kind: "proposal_revision",
          payload,
        }
      : null;
  }
  if (value.kind === "meal_plan_revision") {
    const payload = parseMealPlanRevisionPayload(value.payload);
    return payload
      ? {
          entryId: value.entryId,
          sequence: value.sequence,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
          kind: "meal_plan_revision",
          payload,
        }
      : null;
  }
  if (value.kind === "execution_report") {
    const payload = parseExecutionReportPayload(value.payload);
    return payload
      ? {
          entryId: value.entryId,
          sequence: value.sequence,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
          kind: "execution_report",
          payload,
        }
      : null;
  }
  return null;
}

function sanitizeTimelineEntry(entry: TimelineEntry): TimelineEntry | null {
  const base = {
    entryId: entry.entryId,
    sequence: entry.sequence,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
  if (entry.kind === "message") {
    const payload = parseMessagePayload(entry.payload);
    return payload ? { ...base, kind: "message", payload } : null;
  }
  if (entry.kind === "progress") {
    const payload = sanitizeProgressPayload(entry.payload);
    return payload ? { ...base, kind: "progress", payload } : null;
  }
  if (entry.kind === "proposal") {
    const payload = parseProposalPayload(entry.payload);
    return payload
      ? {
          ...base,
          kind: "proposal",
          proposalHash: entry.proposalHash,
          proposalRevisionNumber: entry.proposalRevisionNumber,
          proposalOrigin: entry.proposalOrigin,
          manifestId: entry.manifestId,
          manifestGeneration: entry.manifestGeneration,
          status: entry.status,
          supersededByProposalHash: entry.supersededByProposalHash,
          payload,
        }
      : null;
  }
  if (entry.kind === "meal_plan") {
    const payload = parseMealPlanPayload(entry.payload);
    return payload
      ? {
          ...base,
          kind: "meal_plan",
          planHash: entry.planHash,
          planId: entry.planId,
          planVersion: entry.planVersion,
          status: entry.status,
          supersededByPlanHash: entry.supersededByPlanHash,
          payload,
        }
      : null;
  }
  if (entry.kind === "proposal_revision") {
    const payload = parseProposalRevisionPayload(entry.payload);
    return payload ? { ...base, kind: "proposal_revision", payload } : null;
  }
  if (entry.kind === "meal_plan_revision") {
    const payload = parseMealPlanRevisionPayload(entry.payload);
    return payload ? { ...base, kind: "meal_plan_revision", payload } : null;
  }
  const payload = parseExecutionReportPayload(entry.payload);
  return payload ? { ...base, kind: "execution_report", payload } : null;
}

function parseMessagePayload(value: unknown): TimelineMessagePayload | null {
  if (!isRecord(value) || !hasExactKeys(value, ["role", "text"])) {
    return null;
  }
  if (!MESSAGE_ROLES.has(value.role as TimelineMessagePayload["role"]) || typeof value.text !== "string") {
    return null;
  }
  return {
    role: value.role as TimelineMessagePayload["role"],
    text: truncateText(value.text),
  };
}

function sanitizeProgressPayload(value: unknown): ShoppingProgressUpdate | null {
  if (!isRecord(value)) {
    return null;
  }
  const phase = ShoppingJobPhaseSchema.safeParse(value.phase);
  if (!phase.success) {
    return null;
  }
  const completed = nonNegativeNumber(value.completed);
  const total = nonNegativeNumber(value.total);
  const elapsedMs = nonNegativeNumber(value.elapsedMs);
  const failed = nonNegativeNumber(value.failed);
  if (completed === null || total === null || elapsedMs === null || failed === null) {
    return null;
  }
  const progress: ShoppingProgressUpdate = {
    phase: phase.data,
    completed,
    total,
    currentWave: null,
    elapsedMs,
    failed,
  };
  setOptionalString(progress, "startedAt", value.startedAt);
  setOptionalString(progress, "updatedAt", value.updatedAt);
  setOptionalString(progress, "lastProgressAt", value.lastProgressAt);
  setOptionalBoolean(progress, "stalled", value.stalled);
  setOptionalNumber(progress, "recoverableFailedCount", value.recoverableFailedCount);
  setOptionalNumber(progress, "terminalFailedCount", value.terminalFailedCount);
  setOptionalNumber(progress, "challengedRequestCount", value.challengedRequestCount);
  setOptionalNumber(progress, "retryingCount", value.retryingCount);
  setOptionalNumber(progress, "retryQueueSize", value.retryQueueSize);
  setOptionalNumber(progress, "recoveredRetryCount", value.recoveredRetryCount);
  if (value.pausedReason === "human_verification" || value.pausedReason === "degraded_recovery") {
    progress.pausedReason = value.pausedReason;
  } else if (value.pausedReason === null) {
    progress.pausedReason = null;
  }
  setOptionalNumber(progress, "nextActionDelayMs", value.nextActionDelayMs);
  setOptionalNumber(progress, "overallTotalRequirements", value.overallTotalRequirements);
  setOptionalNumber(progress, "overallCompletedRequirements", value.overallCompletedRequirements);
  setOptionalNumber(progress, "totalBatchCount", value.totalBatchCount);
  setOptionalNumber(progress, "currentBatchIndex", value.currentBatchIndex);
  setOptionalNumber(progress, "currentBatchSize", value.currentBatchSize);
  setOptionalNumber(progress, "currentBatchCompleted", value.currentBatchCompleted);
  if (typeof value.customerMessage === "string") {
    progress.customerMessage = truncateText(value.customerMessage);
  } else if (value.customerMessage === null) {
    progress.customerMessage = null;
  }
  if (
    value.customerPhase === "first_pass" ||
    value.customerPhase === "retrying" ||
    value.customerPhase === "cooling_down" ||
    value.customerPhase === "paused" ||
    value.customerPhase === "optimizing"
  ) {
    progress.customerPhase = value.customerPhase;
  }
  if (typeof value.currentItemLabel === "string") {
    progress.currentItemLabel = truncateText(value.currentItemLabel, 160);
  } else if (value.currentItemLabel === null) {
    progress.currentItemLabel = null;
  }
  setOptionalNumber(progress, "remainingCount", value.remainingCount);
  setOptionalNumber(progress, "cooldownRemainingMs", value.cooldownRemainingMs);
  if (typeof value.approxEtaMs === "number" || value.approxEtaMs === null) {
    progress.approxEtaMs = value.approxEtaMs;
  }
  if (value.searchPass === "first_pass" || value.searchPass === "retry_pass") {
    progress.searchPass = value.searchPass;
  }
  return progress;
}

function parseProposalPayload(value: unknown): CartProposal | null {
  const parsed = CartProposalSchema.safeParse(sanitizeJsonValue(value));
  return parsed.success ? parsed.data : null;
}

function parseMealPlanPayload(value: unknown): MealPlanDraft | null {
  const parsed = MealPlanDraftSchema.safeParse(sanitizeJsonValue(value));
  return parsed.success ? parsed.data : null;
}

function parseProposalRevisionPayload(value: unknown): ProposalRevisionPayload | null {
  if (!isRecord(value) || !hasExactKeys(value, ["status", "message", "priorProposalHash", "activeProposalHash"])) {
    return null;
  }
  if (
    value.status !== "idle" &&
    value.status !== "updating" &&
    value.status !== "replacement_ready" &&
    value.status !== "update_failed"
  ) {
    return null;
  }
  return {
    status: value.status,
    message: typeof value.message === "string" ? truncateText(value.message, 240) : null,
    priorProposalHash: typeof value.priorProposalHash === "string" ? truncateText(value.priorProposalHash, 64) : null,
    activeProposalHash: typeof value.activeProposalHash === "string" ? truncateText(value.activeProposalHash, 64) : null,
  };
}

function parseMealPlanRevisionPayload(value: unknown): MealPlanRevisionPayload | null {
  if (!isRecord(value) || !hasExactKeys(value, ["status", "message", "priorPlanHash", "activePlanHash"])) {
    return null;
  }
  if (
    value.status !== "idle" &&
    value.status !== "updating_selections" &&
    value.status !== "regenerating" &&
    value.status !== "replacement_ready" &&
    value.status !== "update_failed" &&
    value.status !== "approved" &&
    value.status !== "canceled"
  ) {
    return null;
  }
  return {
    status: value.status,
    message: typeof value.message === "string" ? truncateText(value.message, 240) : null,
    priorPlanHash: typeof value.priorPlanHash === "string" ? truncateText(value.priorPlanHash, 64) : null,
    activePlanHash: typeof value.activePlanHash === "string" ? truncateText(value.activePlanHash, 64) : null,
  };
}

function parseExecutionReportPayload(value: unknown): CartExecutionReport | null {
  const parsed = CartExecutionReportSchema.safeParse(sanitizeJsonValue(value));
  return parsed.success ? parsed.data : null;
}

function sanitizeJsonValue(value: unknown, key = "", depth = 0): unknown {
  if (depth > 10) {
    return null;
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return truncateText(/url/i.test(key) ? sanitizeUrlString(value) : value, 4000);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 120).map((entry) => sanitizeJsonValue(entry, key, depth + 1));
  }
  if (!isRecord(value)) {
    return null;
  }
  const sanitized: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of Object.entries(value)) {
    if (PROHIBITED_STORAGE_KEY_PATTERN.test(entryKey)) {
      continue;
    }
    sanitized[entryKey] = sanitizeJsonValue(entryValue, entryKey, depth + 1);
  }
  return sanitized;
}

function sanitizeUrlString(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value;
  }
}

function setOptionalString<T extends object, K extends keyof T>(target: T, key: K, value: unknown) {
  if (typeof value === "string") {
    target[key] = truncateText(value) as T[K];
  }
}

function setOptionalBoolean<T extends object, K extends keyof T>(target: T, key: K, value: unknown) {
  if (typeof value === "boolean") {
    target[key] = value as T[K];
  }
}

function setOptionalNumber<T extends object, K extends keyof T>(target: T, key: K, value: unknown) {
  const parsed = nonNegativeNumber(value);
  if (parsed !== null) {
    target[key] = parsed as T[K];
  }
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function truncateText(value: string, max = TIMELINE_STORAGE_MAX_TEXT_CHARS): string {
  return value.length > max ? value.slice(0, max) : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const expected = [...keys].sort();
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function hasRequiredKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
