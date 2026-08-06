import type { CartProposal, CartProposalItem } from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import {
  coveragePresentationForItem,
  proposalDiscoverySummary,
  proposalLayoutSections,
  proposalReviewSummary,
} from "./proposalPresentation.js";

function item(overrides: Partial<CartProposalItem> = {}): CartProposalItem {
  return {
    requestId: "req-onion",
    requestedItem: "Yellow onion",
    candidateId: "cand-onion",
    itemId: "10447842",
    title: "Fresh Yellow Onion, Each",
    brand: null,
    sizeText: "Each",
    productUrl: "https://www.walmart.com/ip/seort/10447842",
    quantity: 1,
    unitPrice: 0.78,
    estimatedLineTotal: 0.78,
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
    ...overrides,
  };
}

function proposal(overrides: Partial<CartProposal> = {}): CartProposal {
  return {
    proposalMode: "recipe_manifest",
    summary: "Review dinner ingredients.",
    budget: null,
    estimatedSubtotal: 12.34,
    items: [item()],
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
    warnings: ["Package contents could not be resolved conservatively."],
    manifestId: "manifest-1",
    approvalEligible: false,
    quantityAwareWriteRequired: false,
    approvalBlockingIssues: ["Package contents could not be resolved conservatively."],
    ...overrides,
  };
}

describe("proposal presentation", () => {
  it("places the review footer after proposal items and warnings and next to actions", () => {
    const sections = proposalLayoutSections(proposal());

    expect(sections.indexOf("items")).toBeLessThan(sections.indexOf("notes"));
    expect(sections.indexOf("notes")).toBeLessThan(sections.indexOf("review_footer"));
    expect(sections[sections.length - 2]).toBe("review_footer");
    expect(sections[sections.length - 1]).toBe("actions");
  });

  it("uses the bottom review subtotal and counts from the proposal", () => {
    const summary = proposalReviewSummary(
      proposal({
        estimatedSubtotal: 44.91,
        items: [
          item(),
          item({
            requestId: "req-bread",
            requestedItem: "Bread",
            candidateId: "cand-bread",
            title: "Great Value White Sandwich Bread, 20 oz",
            sizeText: "20 oz",
            requiredQuantityDisplay: "20 ounce",
            totalPurchasedQuantityDisplay: "20 ounce",
            coverageStatus: "covered",
            approvalBlockingIssues: [],
            approvalEligible: true,
          }),
        ],
      }),
      false,
    );

    expect(summary.subtotalText).toBe("$44.91");
    expect(summary.itemCount).toBe(2);
    expect(summary.reviewRequiredItemCount).toBe(1);
    expect(summary.blockedItemCount).toBe(1);
    expect(summary.storeText).toBe("Walmart Supercenter");
    expect(summary.fulfillmentMode).toBe("pickup");
    expect(summary.modeText).toBe("Read-only verification mode");
  });

  it("does not display purchased unresolved for a one-each produce requirement", () => {
    const coverage = coveragePresentationForItem(item());

    expect(coverage.kind).toBe("each_item_estimated");
    expect(coverage.purchasedText).toBe("1 each");
    expect(coverage.coverageText).toBe("review required");
    expect(coverage.explanation).toBe("Final weight and price may vary.");
  });

  it("treats the live each-onion title with per-pound unit-price metadata as review-required each coverage", () => {
    const coverage = coveragePresentationForItem(
      item({
        title: "Overall pick Fresh Whole Yellow Onion, Each $0.99 $1.12/lb",
        sizeText: "Each",
        requiredQuantityDisplay: "1 each",
        totalPurchasedQuantityDisplay: null,
        coverageStatus: "blocked",
      }),
    );

    expect(coverage.kind).toBe("each_item_estimated");
    expect(coverage.purchasedText).toBe("1 each");
    expect(coverage.coverageText).toBe("review required");
    expect(coverage.explanation).toBe("Final weight and price may vary.");
  });

  it("keeps the live each-onion candidate blocked for a mass-based onion requirement", () => {
    const coverage = coveragePresentationForItem(
      item({
        title: "Overall pick Fresh Whole Yellow Onion, Each $0.99 $1.12/lb",
        sizeText: "Each",
        requiredQuantityDisplay: "3 pound",
        totalPurchasedQuantityDisplay: null,
        variableWeight: true,
        coverageStatus: "blocked",
      }),
    );

    expect(coverage.kind).toBe("variable_weight_estimated");
    expect(coverage.purchasedText).toBe("unresolved");
    expect(coverage.coverageText).toBe("blocked");
    expect(coverage.explanation).toContain("exact weight coverage cannot be proven");
  });

  it("does not classify a three-pound onion bag as a one-each item", () => {
    const coverage = coveragePresentationForItem(
      item({
        title: "Fresh Yellow Onions, 3 lb Bag",
        sizeText: "3 lb Bag",
        requiredQuantityDisplay: "1 each",
        totalPurchasedQuantityDisplay: null,
        coverageStatus: "blocked",
      }),
    );

    expect(coverage.kind).toBe("unresolved");
    expect(coverage.purchasedText).toBe("unresolved");
  });

  it("keeps mass-based variable-weight produce mathematically blocked", () => {
    const coverage = coveragePresentationForItem(
      item({
        requestId: "req-onions-by-weight",
        requiredQuantityDisplay: "3 pound",
        title: "Fresh Yellow Onions, sold by weight",
        sizeText: "Price varies by weight",
        totalPurchasedQuantityDisplay: null,
        variableWeight: true,
        coverageStatus: "blocked",
      }),
    );

    expect(coverage.kind).toBe("variable_weight_estimated");
    expect(coverage.purchasedText).toBe("unresolved");
    expect(coverage.coverageText).toBe("blocked");
    expect(coverage.explanation).toContain("exact weight coverage cannot be proven");
  });

  it("never fabricates exact weight for each-item produce", () => {
    const coverage = coveragePresentationForItem(item());

    expect(coverage.purchasedText).not.toMatch(/\b(?:pound|lb|ounce|oz)\b/i);
  });

  it("distinguishes product discovery from package coverage review", () => {
    expect(proposalDiscoverySummary(proposal())).toBe(
      "All requested products were found. One or more package quantities still need review.",
    );
  });
});
