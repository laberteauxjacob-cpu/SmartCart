import type { CartExecutionReport, CartProposal, MealPlanDraft } from "@smartcart/contracts";
import type { ShoppingProgressUpdate } from "./conversationLoop.js";

export type TimelineMessageRole = "user" | "assistant" | "status" | "error";
export type ProposalRevisionStatus = "idle" | "updating" | "replacement_ready" | "update_failed";
export type MealPlanRevisionStatus =
  | "idle"
  | "updating_selections"
  | "regenerating"
  | "replacement_ready"
  | "update_failed"
  | "approved"
  | "canceled";

export interface TimelineMessagePayload {
  role: TimelineMessageRole;
  text: string;
}

export interface ProposalRevisionPayload {
  status: ProposalRevisionStatus;
  message: string | null;
  priorProposalHash: string | null;
  activeProposalHash: string | null;
}

export interface MealPlanRevisionPayload {
  status: MealPlanRevisionStatus;
  message: string | null;
  priorPlanHash: string | null;
  activePlanHash: string | null;
}

export type ProposalTimelineStatus = "active" | "updating" | "superseded" | "update_failed";
export type ProposalTimelineOrigin = "model_present_cart_proposal" | "deterministic_catalog_backed";

export type MealPlanTimelineStatus = "draft" | "revising" | "approved" | "superseded";

export type TimelineEntry =
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "message";
      payload: TimelineMessagePayload;
    }
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "progress";
      payload: ShoppingProgressUpdate;
    }
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "proposal";
      proposalHash: string;
      proposalRevisionNumber: number;
      proposalOrigin: ProposalTimelineOrigin;
      manifestId: string | null;
      manifestGeneration: number | null;
      status: ProposalTimelineStatus;
      supersededByProposalHash: string | null;
      payload: CartProposal;
    }
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "meal_plan";
      planHash: string;
      planId: string;
      planVersion: number;
      status: MealPlanTimelineStatus;
      supersededByPlanHash: string | null;
      payload: MealPlanDraft;
    }
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "proposal_revision";
      payload: ProposalRevisionPayload;
    }
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "meal_plan_revision";
      payload: MealPlanRevisionPayload;
    }
  | {
      entryId: string;
      sequence: number;
      createdAt: string;
      updatedAt: string;
      kind: "execution_report";
      payload: CartExecutionReport;
    };

export interface TimelineState {
  nextSequence: number;
  entries: TimelineEntry[];
}

export type TimelineAction =
  | {
      type: "append_message";
      role: TimelineMessageRole;
      text: string;
      now: string;
    }
  | {
      type: "upsert_progress";
      progress: ShoppingProgressUpdate;
      now: string;
    }
  | {
      type: "remove_progress";
    }
  | {
      type: "upsert_proposal";
      proposal: CartProposal;
      now: string;
      proposalHash?: string | null;
      proposalOrigin?: ProposalTimelineOrigin;
      manifestGeneration?: number | null;
    }
  | {
      type: "append_meal_plan";
      mealPlan: MealPlanDraft;
      planHash: string;
      now: string;
    }
  | {
      type: "mark_meal_plan_approved";
      planHash: string;
      now: string;
    }
  | {
      type: "set_proposal_revision";
      revision: ProposalRevisionPayload;
      now: string;
    }
  | {
      type: "remove_proposal_revision";
    }
  | {
      type: "set_meal_plan_revision";
      revision: MealPlanRevisionPayload;
      now: string;
    }
  | {
      type: "remove_meal_plan_revision";
    }
  | {
      type: "remove_proposal";
    }
  | {
      type: "upsert_execution_report";
      report: CartExecutionReport;
      now: string;
    }
  | {
      type: "remove_execution_report";
    }
  | {
      type: "clear_review_entries";
    }
  | {
      type: "hydrate";
      state: TimelineState;
    }
  | {
      type: "reset";
    };

export function createTimelineState(): TimelineState {
  return { nextSequence: 1, entries: [] };
}

export function timelineReducer(state: TimelineState, action: TimelineAction): TimelineState {
  switch (action.type) {
    case "append_message":
      return appendEntry(state, {
        entryId: `message-${state.nextSequence}`,
        sequence: state.nextSequence,
        createdAt: action.now,
        updatedAt: action.now,
        kind: "message",
        payload: { role: action.role, text: action.text },
      });
    case "upsert_progress":
      return upsertSingletonEntry(state, "progress", action.now, {
        entryId: `progress-${state.nextSequence}`,
        sequence: state.nextSequence,
        createdAt: action.now,
        updatedAt: action.now,
        kind: "progress",
        payload: action.progress,
      });
    case "remove_progress":
      return removeKinds(state, new Set(["progress"]));
    case "upsert_proposal":
      return upsertVersionedProposal(state, action);
    case "append_meal_plan":
      return appendVersionedMealPlan(state, action);
    case "mark_meal_plan_approved":
      return updateMealPlanStatus(state, action.planHash, "approved", action.now);
    case "set_proposal_revision":
      return setProposalRevisionEntry(state, action);
    case "remove_proposal_revision":
      return restoreActiveProposal(removeKinds(state, new Set(["proposal_revision"])));
    case "set_meal_plan_revision":
      return setMealPlanRevisionEntry(state, action);
    case "remove_meal_plan_revision":
      return removeKinds(state, new Set(["meal_plan_revision"]));
    case "remove_proposal":
      return removeKinds(state, new Set(["proposal", "proposal_revision"]));
    case "upsert_execution_report":
      return upsertSingletonEntry(state, "execution_report", action.now, {
        entryId: `execution-report-${state.nextSequence}`,
        sequence: state.nextSequence,
        createdAt: action.now,
        updatedAt: action.now,
        kind: "execution_report",
        payload: action.report,
      });
    case "remove_execution_report":
      return removeKinds(state, new Set(["execution_report"]));
    case "clear_review_entries":
      return removeKinds(state, new Set(["progress", "proposal", "proposal_revision", "meal_plan_revision", "execution_report", "meal_plan"]));
    case "hydrate":
      return normalizeTimelineState(action.state);
    case "reset":
      return createTimelineState();
  }
}

export function selectTimelineEntries(state: TimelineState): TimelineEntry[] {
  return [...state.entries].sort((left, right) => left.sequence - right.sequence);
}

export function normalizeTimelineState(state: TimelineState): TimelineState {
  const entries = selectTimelineEntries(state);
  const highestSequence = entries.reduce(
    (highest, entry) => Math.max(highest, entry.sequence),
    0,
  );
  return {
    nextSequence: Math.max(1, state.nextSequence, highestSequence + 1),
    entries,
  };
}

function appendEntry(state: TimelineState, entry: TimelineEntry): TimelineState {
  return {
    nextSequence: state.nextSequence + 1,
    entries: [...state.entries, entry],
  };
}

function setMealPlanRevisionEntry(
  state: TimelineState,
  action: Extract<TimelineAction, { type: "set_meal_plan_revision" }>,
): TimelineState {
  return upsertSingletonEntry(state, "meal_plan_revision", action.now, {
    entryId: `meal-plan-revision-${state.nextSequence}`,
    sequence: state.nextSequence,
    createdAt: action.now,
    updatedAt: action.now,
    kind: "meal_plan_revision",
    payload: action.revision,
  });
}

function setProposalRevisionEntry(
  state: TimelineState,
  action: Extract<TimelineAction, { type: "set_proposal_revision" }>,
): TimelineState {
  const proposalStatus: ProposalTimelineStatus =
    action.revision.status === "updating" ? "updating" : "active";
  const markedState: TimelineState = {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "proposal" && (entry.status === "active" || entry.status === "updating")
        ? { ...entry, status: proposalStatus, updatedAt: action.now }
        : entry,
    ),
  };
  return upsertSingletonEntry(markedState, "proposal_revision", action.now, {
    entryId: `proposal-revision-${markedState.nextSequence}`,
    sequence: markedState.nextSequence,
    createdAt: action.now,
    updatedAt: action.now,
    kind: "proposal_revision",
    payload: action.revision,
  });
}

function upsertVersionedProposal(
  state: TimelineState,
  action: Extract<TimelineAction, { type: "upsert_proposal" }>,
): TimelineState {
  const proposalHash = action.proposalHash ?? `proposal-${state.nextSequence}`;
  const existing = state.entries.find(
    (entry) => entry.kind === "proposal" && entry.proposalHash === proposalHash,
  );
  if (existing?.kind === "proposal") {
    return {
      ...state,
      entries: state.entries.map((entry) =>
        entry.kind === "proposal" && entry.proposalHash === proposalHash
          ? {
              ...entry,
              updatedAt: action.now,
              status: "active",
              payload: action.proposal,
            }
          : entry.kind === "proposal" && entry.status === "active"
            ? { ...entry, status: "superseded", supersededByProposalHash: proposalHash, updatedAt: action.now }
            : entry,
      ),
    };
  }
  const activeProposal = [...state.entries]
    .reverse()
    .find((entry): entry is Extract<TimelineEntry, { kind: "proposal" }> =>
      entry.kind === "proposal" && (entry.status === "active" || entry.status === "updating")
    );
  const nextRevisionNumber =
    state.entries.filter((entry) => entry.kind === "proposal").length + 1;
  const nextState = {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "proposal" && (entry.status === "active" || entry.status === "updating")
        ? { ...entry, status: "superseded" as const, supersededByProposalHash: proposalHash, updatedAt: action.now }
        : entry,
    ),
  };
  return appendEntry(nextState, {
    entryId: `proposal-${state.nextSequence}`,
    sequence: state.nextSequence,
    createdAt: action.now,
    updatedAt: action.now,
    kind: "proposal",
    proposalHash,
    proposalRevisionNumber: activeProposal ? nextRevisionNumber : 1,
    proposalOrigin: action.proposalOrigin ?? "model_present_cart_proposal",
    manifestId: action.proposal.manifestId ?? null,
    manifestGeneration: action.manifestGeneration ?? null,
    status: "active",
    supersededByProposalHash: null,
    payload: action.proposal,
  });
}

function appendVersionedMealPlan(
  state: TimelineState,
  action: Extract<TimelineAction, { type: "append_meal_plan" }>,
): TimelineState {
  const existing = state.entries.find(
    (entry) =>
      entry.kind === "meal_plan" &&
      entry.planId === action.mealPlan.planId &&
      entry.planVersion === action.mealPlan.version,
  );
  if (existing) {
    return {
      ...state,
      entries: state.entries.map((entry) =>
        entry.kind === "meal_plan" &&
        entry.planId === action.mealPlan.planId &&
        entry.planVersion === action.mealPlan.version
          ? {
              ...entry,
              planHash: action.planHash,
              payload: action.mealPlan,
              status: action.mealPlan.status,
              updatedAt: action.now,
            }
          : entry,
      ),
    };
  }
  const supersededState = {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "meal_plan" && entry.status !== "superseded"
        ? {
            ...entry,
            status: "superseded" as const,
            supersededByPlanHash: action.planHash,
            updatedAt: action.now,
          }
        : entry,
    ),
  };
  return appendEntry(supersededState, {
    entryId: `meal-plan-${state.nextSequence}`,
    sequence: state.nextSequence,
    createdAt: action.now,
    updatedAt: action.now,
    kind: "meal_plan",
    planHash: action.planHash,
    planId: action.mealPlan.planId,
    planVersion: action.mealPlan.version,
    status: action.mealPlan.status,
    supersededByPlanHash: null,
    payload: action.mealPlan,
  });
}

function updateMealPlanStatus(
  state: TimelineState,
  planHash: string,
  status: MealPlanTimelineStatus,
  now: string,
): TimelineState {
  return {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "meal_plan" && entry.planHash === planHash
        ? { ...entry, status, payload: { ...entry.payload, status }, updatedAt: now }
        : entry,
    ),
  };
}

function restoreActiveProposal(state: TimelineState): TimelineState {
  const latestNonSuperseded = [...state.entries]
    .reverse()
    .find((entry): entry is Extract<TimelineEntry, { kind: "proposal" }> =>
      entry.kind === "proposal" && entry.status !== "superseded"
    );
  if (!latestNonSuperseded) {
    return state;
  }
  return {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "proposal" && entry.proposalHash === latestNonSuperseded.proposalHash
        ? { ...entry, status: "active" as const }
        : entry,
    ),
  };
}

function upsertSingletonEntry<K extends TimelineEntry["kind"]>(
  state: TimelineState,
  kind: K,
  now: string,
  nextEntry: Extract<TimelineEntry, { kind: K }>,
): TimelineState {
  const existing = state.entries.find((entry) => entry.kind === kind);
  if (!existing) {
    return appendEntry(state, nextEntry);
  }
  return {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === kind ? { ...nextEntry, entryId: entry.entryId, sequence: entry.sequence, createdAt: entry.createdAt, updatedAt: now } : entry,
    ),
  };
}

function removeKinds(state: TimelineState, kinds: Set<TimelineEntry["kind"]>): TimelineState {
  return {
    ...state,
    entries: state.entries.filter((entry) => !kinds.has(entry.kind)),
  };
}
