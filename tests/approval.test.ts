import { describe, expect, it } from "vitest";
import {
  createApprovedCartPlan,
  normalizeProposalItems,
  validateApprovedCartPlan
} from "../apps/server/src/security/approval.js";
import { buildSampleAcceptanceProposal, mockCandidates } from "../packages/test-fixtures/src/index.js";

const secret = "approval-test-secret-with-more-than-thirty-two-characters";

describe("approval token security", () => {
  it("normalizes and validates an approved proposal", () => {
    const proposal = buildSampleAcceptanceProposal(mockCandidates);
    const plan = createApprovedCartPlan(proposal, secret);

    expect(plan.items).toEqual(normalizeProposalItems(proposal));
    expect(validateApprovedCartPlan(plan, secret).planId).toBe(plan.planId);
  });

  it("rejects modified approved plans", () => {
    const proposal = buildSampleAcceptanceProposal(mockCandidates);
    const plan = createApprovedCartPlan(proposal, secret);
    const tampered = {
      ...plan,
      items: [{ ...plan.items[0]!, quantity: plan.items[0]!.quantity + 1 }, ...plan.items.slice(1)]
    };

    expect(() => validateApprovedCartPlan(tampered, secret)).toThrow(/source hash/i);
  });

  it("rejects unapproved write attempts and arbitrary URLs", () => {
    const proposal = buildSampleAcceptanceProposal(mockCandidates);
    const plan = createApprovedCartPlan(proposal, secret);
    expect(() =>
      validateApprovedCartPlan({ ...plan, approvalToken: "not-approved" }, secret)
    ).toThrow(/token/i);

    expect(() =>
      createApprovedCartPlan(
        {
          ...proposal,
          items: [
            {
              ...proposal.items[0]!,
              productUrl: "https://example.com/not-walmart"
            }
          ]
        },
        secret
      )
    ).toThrow(/walmart/i);
  });
});
