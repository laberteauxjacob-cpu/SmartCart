import type { CartExecutionReport, CartProposal } from "@smartcart/contracts";
import type { ShoppingProgressUpdate } from "./conversationLoop.js";

export type TimelineMessageRole = "user" | "assistant" | "status" | "error";

export interface TimelineMessagePayload {
  role: TimelineMessageRole;
  text: string;
}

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
      payload: CartProposal;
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
      return upsertSingletonEntry(state, "proposal", action.now, {
        entryId: `proposal-${state.nextSequence}`,
        sequence: state.nextSequence,
        createdAt: action.now,
        updatedAt: action.now,
        kind: "proposal",
        payload: action.proposal,
      });
    case "remove_proposal":
      return removeKinds(state, new Set(["proposal"]));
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
      return removeKinds(state, new Set(["progress", "proposal", "execution_report"]));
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
