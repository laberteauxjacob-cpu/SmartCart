import { describe, expect, it } from "vitest";
import { createApprovedCartPlan } from "../apps/server/src/security/approval.js";
import {
  buildSampleAcceptanceProposal,
  mockCandidates,
  MockWalmartConnector,
  sampleAcceptanceRequest
} from "../packages/test-fixtures/src/index.js";

const secret = "acceptance-test-secret-with-more-than-thirty-two-characters";

describe("fixture-based SmartCart acceptance flow", () => {
  it("builds the sample grocery proposal and commits only after approval", async () => {
    const connector = new MockWalmartConnector();
    const context = await connector.getContext();
    expect(context.selectedStoreText).toBe("Mesa Supercenter");
    expect(sampleAcceptanceRequest).toContain("We already have ketchup and rice");

    const proposal = buildSampleAcceptanceProposal(mockCandidates);
    const titles = proposal.items.map((item) => item.title.toLowerCase()).join(" ");
    expect(titles).not.toContain("ketchup");
    expect(titles).not.toContain("rice");
    expect(titles).not.toContain("spaghetti");
    expect(proposal.estimatedSubtotal).toBeLessThan(100);

    const beforeApproval = await connector.getCart();
    expect(beforeApproval.items).toHaveLength(0);

    const approvedPlan = createApprovedCartPlan(proposal, secret);
    const report = await connector.commitApprovedPlan(approvedPlan);

    expect(report.checkoutInvoked).toBe(false);
    expect(connector.checkoutInvoked).toBe(false);
    expect(report.status).toBe("completed");
    expect(report.results).toHaveLength(approvedPlan.items.length);
    expect(report.finalCart?.items.map((item) => item.productUrl)).toEqual(
      approvedPlan.items.map((item) => item.productUrl)
    );
  });

  it("reports failures when an approved product is unavailable", async () => {
    const unavailableCandidates = mockCandidates.map((candidate, index) =>
      index === 0 ? { ...candidate, inStock: false } : candidate
    );
    const connector = new MockWalmartConnector(unavailableCandidates);
    const proposal = buildSampleAcceptanceProposal(unavailableCandidates);
    const approvedPlan = createApprovedCartPlan(proposal, secret);
    const report = await connector.commitApprovedPlan(approvedPlan);

    expect(report.status).toBe("partial");
    expect(report.results[0]).toMatchObject({
      status: "failed",
      verifiedQuantity: 0
    });
  });
});
