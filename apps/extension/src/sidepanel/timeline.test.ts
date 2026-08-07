import type { CartProposal, MealPlanDraft } from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import type { ShoppingProgressUpdate } from "./conversationLoop.js";
import {
  createTimelineState,
  selectTimelineEntries,
  timelineReducer,
  type TimelineEntry,
  type TimelineState,
} from "./timeline.js";
import { parseStoredTimelineEnvelope, serializeTimelineState } from "./timelineStorage.js";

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

function mealPlan(version: number, title = `Meal Plan ${version}`): MealPlanDraft {
  return {
    planId: "weekly-plan",
    version,
    title,
    summary: "A concise weeknight meal plan.",
    servingContext: "Two adults for weeknight dinners.",
    constraintsSummary: "Keep prep practical.",
    status: "draft",
    meals: [
      {
        mealId: `meal-${version}`,
        title: `Dinner ${version}`,
        shortDescription: "A structured dinner card.",
        mealType: "dinner",
        cuisine: "American",
        servings: 2,
        expectedLeftoverServings: 1,
        estimatedPrepMinutes: 10,
        estimatedCookMinutes: 25,
        difficulty: "easy",
        keyIngredients: ["chicken", "broccoli"],
        dietaryTags: [],
        whyItFits: "It matches the requested constraints.",
        selectionStatus: "keep",
        recipeMode: "generated",
        templateId: null,
        imagePresentation: "placeholder",
        imageAssetId: null,
        imageAltText: "Dinner placeholder",
        visualDescription: "A local placeholder for a dinner card.",
      },
    ],
    createdAt: at(version),
    updatedAt: at(version),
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

  it("keeps the current proposal visible while a proposal revision is updating", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "upsert_proposal", proposal: proposal("Original proposal."), now: at(1) });
    state = reduce(state, {
      type: "set_proposal_revision",
      revision: {
        status: "updating",
        message: "Updating proposal...",
        priorProposalHash: "hash-old",
        activeProposalHash: "hash-old",
      },
      now: at(2),
    });

    const entries = selectTimelineEntries(state);
    expect(entries.map((entry) => entry.kind)).toEqual(["proposal", "proposal_revision"]);
    expect(entries.find((entry) => entry.kind === "proposal")?.kind).toBe("proposal");
    expect(
      entries.find((entry) => entry.kind === "proposal_revision")?.kind === "proposal_revision"
        ? entries.find((entry) => entry.kind === "proposal_revision")?.payload.status
        : null,
    ).toBe("updating");
  });

  it("appends a replacement proposal while preserving the old proposal as superseded", () => {
    let state = createTimelineState();
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Original proposal."),
      proposalHash: "hash-old",
      now: at(1),
    });
    const originalProposalId = selectTimelineEntries(state).find((entry) => entry.kind === "proposal")?.entryId;
    state = reduce(state, {
      type: "set_proposal_revision",
      revision: {
        status: "updating",
        message: "Updating proposal...",
        priorProposalHash: "hash-old",
        activeProposalHash: "hash-old",
      },
      now: at(2),
    });
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Updated proposal."),
      proposalHash: "hash-new",
      now: at(3),
    });
    state = reduce(state, {
      type: "set_proposal_revision",
      revision: {
        status: "replacement_ready",
        message: "Updated proposal ready.",
        priorProposalHash: "hash-old",
        activeProposalHash: "hash-new",
      },
      now: at(4),
    });

    const entries = selectTimelineEntries(state);
    const proposals = entries.filter((entry) => entry.kind === "proposal");
    expect(proposals).toHaveLength(2);
    expect(proposals[0]?.entryId).toBe(originalProposalId);
    expect(proposals[0]?.status).toBe("superseded");
    expect(proposals[0]?.supersededByProposalHash).toBe("hash-new");
    expect(proposals[1]?.status).toBe("active");
    expect(proposals[1]?.sequence).toBeGreaterThan(proposals[0]?.sequence ?? 0);
    expect(proposals[1]?.payload.summary).toBe("Updated proposal.");
    expect(proposals.filter((entry) => entry.status === "active")).toHaveLength(1);
    expect(
      entries.find((entry) => entry.kind === "proposal_revision")?.kind === "proposal_revision"
        ? entries.find((entry) => entry.kind === "proposal_revision")?.payload.status
        : null,
    ).toBe("replacement_ready");
  });

  it("places a revised proposal after the follow-up request and completed progress", () => {
    let state = createTimelineState();
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Original proposal."),
      proposalHash: "hash-old",
      now: at(1),
    });
    state = reduce(state, {
      type: "append_message",
      role: "user",
      text: "Replace green beans with broccoli.",
      now: at(2),
    });
    state = reduce(state, {
      type: "upsert_progress",
      progress: progress("COMPLETED", 1),
      now: at(3),
    });
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Updated broccoli proposal."),
      proposalHash: "hash-new",
      now: at(4),
    });

    const entries = selectTimelineEntries(state);
    expect(entries.map((entry) => entry.kind)).toEqual([
      "proposal",
      "message",
      "progress",
      "proposal",
    ]);
    expect(entries[3]?.kind === "proposal" ? entries[3].proposalHash : null).toBe("hash-new");
  });

  it("keeps the original proposal active when replacement fails", () => {
    let state = createTimelineState();
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Original proposal."),
      proposalHash: "hash-old",
      now: at(1),
    });
    state = reduce(state, {
      type: "set_proposal_revision",
      revision: {
        status: "updating",
        message: "Updating proposal...",
        priorProposalHash: "hash-old",
        activeProposalHash: "hash-old",
      },
      now: at(2),
    });
    state = reduce(state, {
      type: "set_proposal_revision",
      revision: {
        status: "update_failed",
        message: "SmartCart kept the previous proposal.",
        priorProposalHash: "hash-old",
        activeProposalHash: "hash-old",
      },
      now: at(3),
    });

    const proposals = selectTimelineEntries(state).filter((entry) => entry.kind === "proposal");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.kind === "proposal" ? proposals[0].status : null).toBe("active");
    expect(proposals[0]?.kind === "proposal" ? proposals[0].payload.summary : null).toBe("Original proposal.");
  });

  it("persists multiple proposal versions and active status through remount storage", () => {
    let state = createTimelineState();
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Original proposal."),
      proposalHash: "hash-old",
      now: at(1),
    });
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: proposal("Updated proposal."),
      proposalHash: "hash-new",
      now: at(2),
    });

    const stored = serializeTimelineState("conversation-1", state, at(3));
    const restored = parseStoredTimelineEnvelope(stored, "conversation-1");
    const proposals = selectTimelineEntries(restored ?? createTimelineState()).filter(
      (entry) => entry.kind === "proposal",
    );

    expect(proposals).toHaveLength(2);
    expect(proposals[0]?.kind === "proposal" ? proposals[0].status : null).toBe("superseded");
    expect(proposals[1]?.kind === "proposal" ? proposals[1].status : null).toBe("active");
  });

  it("versions meal-plan drafts and preserves approval status", () => {
    let state = createTimelineState();
    state = reduce(state, {
      type: "append_meal_plan",
      mealPlan: mealPlan(1, "Original dinners"),
      planHash: "plan-old",
      now: at(1),
    });
    state = reduce(state, {
      type: "append_meal_plan",
      mealPlan: mealPlan(2, "Revised dinners"),
      planHash: "plan-new",
      now: at(2),
    });
    state = reduce(state, {
      type: "mark_meal_plan_approved",
      planHash: "plan-new",
      now: at(3),
    });

    const entries = selectTimelineEntries(state).filter((entry) => entry.kind === "meal_plan");
    expect(entries).toHaveLength(2);
    expect(entries[0]?.kind === "meal_plan" ? entries[0].status : null).toBe("superseded");
    expect(entries[0]?.kind === "meal_plan" ? entries[0].supersededByPlanHash : null).toBe("plan-new");
    expect(entries[1]?.kind === "meal_plan" ? entries[1].status : null).toBe("approved");
    expect(entries[1]?.kind === "meal_plan" ? entries[1].payload.status : null).toBe("approved");
  });

  it("updates meal selection changes within one server version in place", () => {
    let state = createTimelineState();
    const original = mealPlan(1, "Original dinners");
    const revisedSelection: MealPlanDraft = {
      ...original,
      meals: original.meals.map((meal, index) =>
        index === 0 ? { ...meal, selectionStatus: "replace" } : meal,
      ),
      updatedAt: at(2),
    };
    state = reduce(state, {
      type: "append_meal_plan",
      mealPlan: original,
      planHash: "hash-before-selection",
      now: at(1),
    });
    state = reduce(state, {
      type: "append_meal_plan",
      mealPlan: revisedSelection,
      planHash: "hash-after-selection",
      now: at(2),
    });

    const entries = selectTimelineEntries(state).filter((entry) => entry.kind === "meal_plan");
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry?.kind === "meal_plan" ? entry.planHash : null).toBe("hash-after-selection");
    expect(entry?.kind === "meal_plan" ? entry.payload.meals[0]?.selectionStatus : null).toBe("replace");
  });

  it("persists meal-plan revision state through storage", () => {
    let state = createTimelineState();
    state = reduce(state, {
      type: "append_meal_plan",
      mealPlan: mealPlan(1, "Original dinners"),
      planHash: "plan-old",
      now: at(1),
    });
    state = reduce(state, {
      type: "set_meal_plan_revision",
      revision: {
        status: "regenerating",
        message: "Regenerating selected meals...",
        priorPlanHash: "plan-old",
        activePlanHash: "plan-old",
      },
      now: at(2),
    });

    const stored = serializeTimelineState("conversation-1", state, at(3));
    const restored = parseStoredTimelineEnvelope(stored, "conversation-1");
    const entries = selectTimelineEntries(restored ?? createTimelineState());

    const revision = entries.find(
      (entry): entry is Extract<TimelineEntry, { kind: "meal_plan_revision" }> =>
        entry.kind === "meal_plan_revision",
    );
    expect(revision?.payload.status).toBe("regenerating");
  });

  it("removes proposal revision state when the proposal is cleared", () => {
    let state = createTimelineState();
    state = reduce(state, { type: "upsert_proposal", proposal: proposal(), now: at(1) });
    state = reduce(state, {
      type: "set_proposal_revision",
      revision: {
        status: "update_failed",
        message: "SmartCart couldn't update the proposal, so your previous proposal was kept. Try the change again.",
        priorProposalHash: "hash-old",
        activeProposalHash: "hash-old",
      },
      now: at(2),
    });

    state = reduce(state, { type: "remove_proposal" });

    expect(selectTimelineEntries(state)).toEqual([]);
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
