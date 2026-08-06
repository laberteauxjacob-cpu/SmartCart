import type { CartProposal } from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import type { ShoppingProgressUpdate } from "./conversationLoop.js";
import { createTimelineState, selectTimelineEntries, timelineReducer, type TimelineState } from "./timeline.js";
import {
  TIMELINE_STORAGE_MAX_ENTRIES,
  TIMELINE_STORAGE_MAX_TEXT_CHARS,
  clearStoredTimeline,
  loadStoredTimeline,
  parseStoredTimelineEnvelope,
  saveStoredTimeline,
  serializeTimelineState,
  timelineStorageKey,
  type TimelineStorageArea,
} from "./timelineStorage.js";

const at = (second: number) => `2026-08-05T00:00:${String(second).padStart(2, "0")}.000Z`;

class MemoryTimelineStorage implements TimelineStorageArea {
  public readonly data = new Map<string, unknown>();

  public async get(keys: string | string[]): Promise<Record<string, unknown>> {
    const requestedKeys = Array.isArray(keys) ? keys : [keys];
    const result: Record<string, unknown> = {};
    for (const key of requestedKeys) {
      if (this.data.has(key)) {
        result[key] = this.data.get(key);
      }
    }
    return result;
  }

  public async set(items: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(items)) {
      this.data.set(key, value);
    }
  }

  public async remove(keys: string | string[]): Promise<void> {
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      this.data.delete(key);
    }
  }
}

function reduce(state: TimelineState, action: Parameters<typeof timelineReducer>[1]) {
  return timelineReducer(state, action);
}

function progress(phase: ShoppingProgressUpdate["phase"], completed: number): ShoppingProgressUpdate {
  return {
    phase,
    completed,
    total: 6,
    currentWave: 12,
    elapsedMs: completed * 1000,
    failed: 0,
    diagnosticCode: "developer-only-code",
    customerPhase: "first_pass",
    currentItemLabel: "Yellow onion",
  };
}

function proposal(overrides: Partial<CartProposal> = {}): CartProposal {
  return {
    proposalMode: "recipe_manifest",
    summary: "Review dinner ingredients.",
    budget: null,
    estimatedSubtotal: 12.34,
    items: [
      {
        requestId: "req-onion",
        requestedItem: "Yellow onion",
        candidateId: "candidate-onion",
        itemId: "10447842",
        title: "Fresh Whole Yellow Onion, Each",
        brand: null,
        sizeText: "Each",
        productUrl: "https://www.walmart.com/ip/seort/10447842?private=value",
        quantity: 1,
        unitPrice: 0.99,
        estimatedLineTotal: 0.99,
        reason: "Matches the onion requirement.",
        confidence: "high",
        alternatives: [],
        manifestId: "manifest-1",
        requirementId: "req-onion",
        requiredQuantityDisplay: "1 each",
        calculatedPackageCount: 1,
        minimumPackageCount: 1,
        totalPurchasedQuantityDisplay: null,
        coverageStatus: "blocked",
        contributionSummary: "Dinner",
        approvalBlockingIssues: ["Package contents could not be resolved conservatively."],
        mathematicallyCovered: false,
        approvalEligible: false,
        currentWriterSupported: true,
        quantityAwareWriteRequired: false,
      },
    ],
    expectedStore: {
      fulfillmentMode: "pickup",
      selectedStoreText: "Walmart Supercenter",
      normalizedStoreKey: "store-1",
      visibleStoreId: "1234",
      selectedStoreConfirmed: true,
      detectionSource: "page",
      tabId: null,
      documentNonce: null,
      observedAt: "2026-08-05T00:00:00.000Z",
    },
    estimatedSavingsNotes: [],
    warnings: [],
    manifestId: "manifest-1",
    approvalEligible: false,
    quantityAwareWriteRequired: false,
    approvalBlockingIssues: ["Package contents could not be resolved conservatively."],
    ...overrides,
  };
}

describe("timeline storage", () => {
  it("rehydrates a remounted timeline and updates restored progress in place", () => {
    let original = createTimelineState();
    original = reduce(original, { type: "append_message", role: "user", text: "Plan dinner", now: at(1) });
    original = reduce(original, { type: "append_message", role: "assistant", text: "Planning", now: at(2) });
    original = reduce(original, { type: "upsert_progress", progress: progress("BATCH_SEARCHING", 2), now: at(3) });
    original = reduce(original, { type: "upsert_proposal", proposal: proposal(), now: at(4) });
    const savedProgressId = selectTimelineEntries(original).find((entry) => entry.kind === "progress")?.entryId;
    const savedProposalId = selectTimelineEntries(original).find((entry) => entry.kind === "proposal")?.entryId;

    const restored = parseStoredTimelineEnvelope(
      serializeTimelineState("conversation-1", original, at(5)),
      "conversation-1",
    );
    expect(restored).not.toBeNull();

    let remounted = reduce(createTimelineState(), {
      type: "hydrate",
      state: restored ?? createTimelineState(),
    });
    remounted = reduce(remounted, {
      type: "upsert_progress",
      progress: progress("COMPLETED", 6),
      now: at(6),
    });
    const entries = selectTimelineEntries(remounted);

    expect(entries.map((entry) => entry.kind)).toEqual(["message", "message", "progress", "proposal"]);
    expect(entries.filter((entry) => entry.kind === "progress")).toHaveLength(1);
    expect(entries.filter((entry) => entry.kind === "proposal")).toHaveLength(1);
    expect(entries.find((entry) => entry.kind === "progress")?.entryId).toBe(savedProgressId);
    expect(entries.find((entry) => entry.kind === "proposal")?.entryId).toBe(savedProposalId);
    expect(entries.find((entry) => entry.kind === "progress")?.updatedAt).toBe(at(6));
  });

  it("resets safely for corrupt, incompatible, and wrong-conversation storage", () => {
    const state = reduce(createTimelineState(), {
      type: "append_message",
      role: "user",
      text: "Keep this in the right conversation",
      now: at(1),
    });
    const envelope = serializeTimelineState("conversation-1", state, at(2));

    expect(parseStoredTimelineEnvelope({ broken: true }, "conversation-1")).toBeNull();
    expect(
      parseStoredTimelineEnvelope({ ...envelope, schemaVersion: 999 }, "conversation-1"),
    ).toBeNull();
    expect(parseStoredTimelineEnvelope(envelope, "conversation-2")).toBeNull();
  });

  it("clears the stored timeline for a new conversation", async () => {
    const storage = new MemoryTimelineStorage();
    const state = reduce(createTimelineState(), {
      type: "append_message",
      role: "user",
      text: "Old conversation",
      now: at(1),
    });

    await saveStoredTimeline(storage, "conversation-old", state);
    expect(await loadStoredTimeline(storage, "conversation-old")).not.toBeNull();

    await clearStoredTimeline(storage, "conversation-old");

    expect(await loadStoredTimeline(storage, "conversation-old")).toBeNull();
    expect(storage.data.has(timelineStorageKey("conversation-old"))).toBe(false);
  });

  it("stores a persisted batch progress entry even when there was no prior timeline", async () => {
    const storage = new MemoryTimelineStorage();
    const state = reduce(createTimelineState(), {
      type: "upsert_progress",
      progress: progress("DEGRADED_PAUSE", 3),
      now: at(1),
    });

    await saveStoredTimeline(storage, "conversation-batch", state);
    const restored = await loadStoredTimeline(storage, "conversation-batch");

    expect(selectTimelineEntries(restored ?? createTimelineState()).map((entry) => entry.kind)).toEqual([
      "progress",
    ]);
  });

  it("restores a prior visible timeline when there is no active batch", async () => {
    const storage = new MemoryTimelineStorage();
    let state = createTimelineState();
    state = reduce(state, { type: "append_message", role: "user", text: "Plan dinner", now: at(1) });
    state = reduce(state, { type: "upsert_proposal", proposal: proposal(), now: at(2) });

    await saveStoredTimeline(storage, "conversation-visible", state);
    const restored = await loadStoredTimeline(storage, "conversation-visible");

    expect(selectTimelineEntries(restored ?? createTimelineState()).map((entry) => entry.kind)).toEqual([
      "message",
      "proposal",
    ]);
  });

  it("persists proposal revision state across a side-panel remount", async () => {
    const storage = new MemoryTimelineStorage();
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

    await saveStoredTimeline(storage, "conversation-revision", state);
    const restored = await loadStoredTimeline(storage, "conversation-revision");
    const entries = selectTimelineEntries(restored ?? createTimelineState());

    expect(entries.map((entry) => entry.kind)).toEqual(["proposal", "proposal_revision"]);
    expect(
      entries.find((entry) => entry.kind === "proposal_revision")?.kind === "proposal_revision"
        ? entries.find((entry) => entry.kind === "proposal_revision")?.payload.status
        : null,
    ).toBe("update_failed");
  });

  it("bounds stored entries and sanitizes private-looking fields", () => {
    let state = createTimelineState();
    for (let index = 0; index < TIMELINE_STORAGE_MAX_ENTRIES + 5; index += 1) {
      state = reduce(state, {
        type: "append_message",
        role: "status",
        text: `Status ${index} ${"x".repeat(TIMELINE_STORAGE_MAX_TEXT_CHARS + 50)}`,
        now: at(1),
      });
    }
    state = reduce(state, {
      type: "upsert_progress",
      progress: progress("BATCH_SEARCHING", 2),
      now: at(2),
    });
    state = reduce(state, {
      type: "upsert_proposal",
      proposal: {
        ...proposal(),
        accountData: "must not persist",
      } as CartProposal,
      now: at(3),
    });

    const envelope = serializeTimelineState("conversation-private", state, at(4));
    const serialized = JSON.stringify(envelope);
    const restored = parseStoredTimelineEnvelope(envelope, "conversation-private");
    const entries = selectTimelineEntries(restored ?? createTimelineState());
    const restoredProposal = entries.find((entry) => entry.kind === "proposal");
    const restoredProgress = entries.find((entry) => entry.kind === "progress");

    expect(entries.length).toBeLessThanOrEqual(TIMELINE_STORAGE_MAX_ENTRIES);
    expect(serialized).not.toContain("must not persist");
    expect(serialized).not.toContain("private=value");
    expect(serialized).not.toContain("developer-only-code");
    expect(serialized).not.toContain("composer draft");
    expect(restoredProgress?.kind === "progress" ? restoredProgress.payload.currentWave : undefined).toBeNull();
    expect(
      restoredProposal?.kind === "proposal" ? restoredProposal.payload.items[0]?.productUrl : undefined,
    ).toBe("https://www.walmart.com/ip/seort/10447842");
    for (const entry of entries) {
      if (entry.kind === "message") {
        expect(entry.payload.text.length).toBeLessThanOrEqual(TIMELINE_STORAGE_MAX_TEXT_CHARS);
      }
    }
  });
});
