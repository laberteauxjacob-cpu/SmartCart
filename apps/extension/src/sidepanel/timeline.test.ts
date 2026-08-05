import type { CartProposal } from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import type { ShoppingProgressUpdate } from "./conversationLoop.js";
import {
  createTimelineState,
  selectTimelineEntries,
  timelineReducer,
  type TimelineState,
} from "./timeline.js";

const at = (second: number) => `2026-08-05T00:00:${String(second).padStart(2, "0")}.000Z`;

function reduce(state: TimelineState, action: Parameters<typeof timelineReducer>[1]) {
  return timelineReducer(state, action);
}

function progress(phase: ShoppingProgressUpdate["phase"], completed: number): ShoppingProgressUpdate {
  return {
    phase,
    completed,
    total: 6,
    currentWave: null,
    elapsedMs: completed * 1000,
    failed: 0,
  };
}

function proposal(summary = "Review the proposal."): CartProposal {
  return {
    summary,
    budget: null,
    estimatedSubtotal: 12.34,
    items: [
      {
        requestId: "req-bread",
        requestedItem: "Bread",
        candidateId: "cand-bread",
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        brand: "Great Value",
        sizeText: "20 oz",
        productUrl: "https://www.walmart.com/ip/seort/10315752",
        quantity: 1,
        unitPrice: 1.62,
        estimatedLineTotal: 1.62,
        reason: "Matches bread.",
        confidence: "high",
        alternatives: [],
      },
    ],
    estimatedSavingsNotes: [],
    warnings: [],
  };
}

describe("timelineReducer", () => {
  it("keeps stable chronological ordering across messages, progress, proposals, and later statuses", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "append_message", role: "user", text: "Plan dinner", now: at(1) });
    state = reduce(state, { type: "append_message", role: "assistant", text: "Planning", now: at(2) });
    state = reduce(state, { type: "upsert_progress", progress: progress("BATCH_SEARCHING", 2), now: at(3) });
    state = reduce(state, { type: "upsert_progress", progress: progress("COMPLETED", 6), now: at(4) });
    state = reduce(state, { type: "upsert_proposal", proposal: proposal(), now: at(5) });
    state = reduce(state, { type: "append_message", role: "status", text: "Copied diagnostics", now: at(6) });

    expect(selectTimelineEntries(state).map((entry) => entry.kind)).toEqual([
      "message",
      "message",
      "progress",
      "proposal",
      "message",
    ]);
  });

  it("updates progress in place without duplicate progress entries", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "upsert_progress", progress: progress("BATCH_SEARCHING", 1), now: at(1) });
    const firstProgressId = selectTimelineEntries(state)[0]?.entryId;
    state = reduce(state, { type: "upsert_progress", progress: progress("BATCH_SEARCHING", 3), now: at(2) });
    state = reduce(state, { type: "upsert_progress", progress: progress("COMPLETED", 6), now: at(3) });

    const entries = selectTimelineEntries(state);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.entryId).toBe(firstProgressId);
    expect(entries[0]?.updatedAt).toBe(at(3));
    expect(entries[0]?.kind).toBe("progress");
    if (entries[0]?.kind === "progress") {
      expect(entries[0].payload.completed).toBe(6);
    }
  });

  it("places terminal progress before the proposal", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "append_message", role: "user", text: "Search", now: at(1) });
    state = reduce(state, { type: "upsert_progress", progress: progress("COMPLETED", 6), now: at(2) });
    state = reduce(state, { type: "upsert_proposal", proposal: proposal(), now: at(3) });

    expect(selectTimelineEntries(state).map((entry) => entry.kind)).toEqual([
      "message",
      "progress",
      "proposal",
    ]);
  });

  it("does not insert delayed tool output above newer entries", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "append_message", role: "user", text: "Start", now: at(1) });
    state = reduce(state, { type: "append_message", role: "status", text: "User copied report", now: at(8) });
    state = reduce(state, { type: "append_message", role: "assistant", text: "Delayed result", now: at(2) });

    expect(selectTimelineEntries(state).map((entry) => entry.kind)).toEqual([
      "message",
      "message",
      "message",
    ]);
    expect(selectTimelineEntries(state)[2]?.createdAt).toBe(at(2));
  });

  it("preserves persisted batch resume ordering by updating the original progress entry", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "append_message", role: "status", text: "Recovered saved job", now: at(1) });
    state = reduce(state, { type: "upsert_progress", progress: progress("DEGRADED_PAUSE", 4), now: at(2) });
    const progressId = selectTimelineEntries(state)[1]?.entryId;
    state = reduce(state, { type: "append_message", role: "status", text: "Resume requested", now: at(3) });
    state = reduce(state, { type: "upsert_progress", progress: progress("BATCH_SEARCHING", 5), now: at(4) });

    const entries = selectTimelineEntries(state);
    expect(entries.map((entry) => entry.kind)).toEqual(["message", "progress", "message"]);
    expect(entries[1]?.entryId).toBe(progressId);
  });

  it("clears the timeline for a new conversation", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "append_message", role: "user", text: "Old", now: at(1) });
    state = reduce(state, { type: "upsert_progress", progress: progress("COMPLETED", 6), now: at(2) });

    state = reduce(state, { type: "reset" });

    expect(selectTimelineEntries(state)).toEqual([]);
    expect(state.nextSequence).toBe(1);
  });
});
