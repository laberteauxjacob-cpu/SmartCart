import type { CartProposal, ModelCartProposal } from "@smartcart/contracts";
import { ModelCartProposalSchema } from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import {
  resolveEditableCartProposal,
  resolveModelCartProposal,
} from "../apps/server/src/agent/proposalResolver.js";
import {
  createApprovedCartPlan,
  validateApprovedCartPlan,
} from "../apps/server/src/security/approval.js";
import type { ConversationSession } from "../apps/server/src/sessions/conversationStore.js";
import { registerCandidate } from "../apps/server/src/sessions/conversationStore.js";
import { mockCandidates } from "../packages/test-fixtures/src/index.js";

const secret = "proposal-resolver-test-secret-with-more-than-thirty-two-characters";

function createSession(id: string): ConversationSession {
  return {
    id,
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
    latestConfirmedStore: null,
    shoppingJob: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function modelProposal(candidateId = "cand-ground-beef"): ModelCartProposal {
  return {
    summary: "One approved registry-backed item.",
    budget: 20,
    items: [
      {
        requestId: "ground-beef",
        requestedItem: "80/20 ground beef",
        candidateId,
        quantity: 2,
        reason: "The observed candidate matches the requested grocery item.",
        confidence: "high",
        alternativeCandidateIds: ["cand-buns"],
      },
    ],
    estimatedSavingsNotes: [],
    warnings: [],
  };
}

describe("proposal candidate registry resolver", () => {
  it("resolves model proposals from conversation-owned candidate facts", () => {
    const session = createSession("session-with-candidates");
    registerCandidate(session, mockCandidates[0]!, "80/20 ground beef");
    registerCandidate(session, mockCandidates[1]!, "hamburger buns");

    const proposal = resolveModelCartProposal(session, modelProposal());

    expect(proposal.items[0]).toMatchObject({
      candidateId: "cand-ground-beef",
      itemId: "1001",
      title: "Great Value 80/20 Ground Beef, 2 lb",
      productUrl: "https://www.walmart.com/ip/Great-Value-80-20-Ground-Beef-2-lb/1001",
      unitPrice: 8.94,
      estimatedLineTotal: 17.88,
    });
    expect(proposal.items[0]?.alternatives[0]).toMatchObject({
      candidateId: "cand-buns",
      productUrl: "https://www.walmart.com/ip/Great-Value-Hamburger-Buns-8-Count/2001",
    });
  });

  it("rejects product identity fields in model-facing proposal items", () => {
    const parsed = ModelCartProposalSchema.safeParse({
      ...modelProposal(),
      items: [
        {
          ...modelProposal().items[0]!,
          title: "Justin's Classic Peanut Butter, 16 oz",
          itemId: "3333",
          productUrl: "https://www.walmart.com/ip/Justins-Classic-Peanut-Butter-16-oz/3333",
          unitPrice: 6.98,
        },
      ],
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects unknown, cross-conversation, and stale candidate IDs", () => {
    const session = createSession("session-a");
    const otherSession = createSession("session-b");
    registerCandidate(session, mockCandidates[0]!, "80/20 ground beef");

    expect(() => resolveModelCartProposal(session, modelProposal("missing-candidate"))).toThrow(
      /unknown|cross-conversation/i,
    );
    expect(() => resolveModelCartProposal(otherSession, modelProposal())).toThrow(
      /unknown|cross-conversation/i,
    );

    const staleSession = createSession("stale-session");
    registerCandidate(
      staleSession,
      mockCandidates[0]!,
      "80/20 ground beef",
      new Date(Date.now() - 3 * 60 * 60 * 1000),
    );
    expect(() => resolveModelCartProposal(staleSession, modelProposal())).toThrow(/stale/i);
  });

  it("re-resolves edited proposals before signing approval tokens", () => {
    const session = createSession("editable-session");
    registerCandidate(session, mockCandidates[0]!, "80/20 ground beef");

    const tamperedProposal: CartProposal = {
      summary: "Tampered client proposal.",
      budget: 20,
      estimatedSubtotal: 6.98,
      items: [
        {
          requestId: "ground-beef",
          requestedItem: "80/20 ground beef",
          candidateId: "cand-ground-beef",
          itemId: "3333",
          title: "Justin's Classic Peanut Butter, 16 oz",
          brand: "Justin's",
          sizeText: "16 oz",
          productUrl: "https://www.walmart.com/ip/Justins-Classic-Peanut-Butter-16-oz/3333",
          quantity: 1,
          unitPrice: 6.98,
          estimatedLineTotal: 6.98,
          reason: "Tampered identity should not be signed.",
          confidence: "high",
          availability: "Pickup today",
          alternatives: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    };

    const resolved = resolveEditableCartProposal(session, tamperedProposal);
    const plan = createApprovedCartPlan(resolved, secret);

    expect(plan.items[0]).toMatchObject({
      candidateId: "cand-ground-beef",
      itemId: "1001",
      title: "Great Value 80/20 Ground Beef, 2 lb",
      productUrl: "https://www.walmart.com/ip/Great-Value-80-20-Ground-Beef-2-lb/1001",
      canonicalProductUrl: "https://www.walmart.com/ip/Great-Value-80-20-Ground-Beef-2-lb/1001",
      unitPrice: 8.94,
    });
    expect(validateApprovedCartPlan(plan, secret).planId).toBe(plan.planId);
    expect(() =>
      validateApprovedCartPlan(
        {
          ...plan,
          items: [
            {
              ...plan.items[0]!,
              productUrl: "https://www.walmart.com/ip/Justins-Classic-Peanut-Butter-16-oz/3333",
            },
            ...plan.items.slice(1),
          ],
        },
        secret,
      ),
    ).toThrow(/source hash/i);
  });
});
