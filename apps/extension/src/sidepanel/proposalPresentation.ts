import type { CartProposal, CartProposalItem } from "@smartcart/contracts";

export type CoveragePresentationKind =
  | "exact_each_covered"
  | "each_item_estimated"
  | "variable_weight_estimated"
  | "unresolved";

export interface CoveragePresentation {
  kind: CoveragePresentationKind;
  purchasedText: string;
  coverageText: string;
  explanation: string | null;
}

export interface ProposalReviewSummary {
  subtotalText: string;
  itemCount: number;
  reviewRequiredItemCount: number;
  blockedItemCount: number;
  storeText: string;
  fulfillmentMode: string;
  modeText: string;
  priceWarning: string | null;
}

export type ProposalLayoutSection =
  | "header"
  | "recipe_summary"
  | "discovery_summary"
  | "items"
  | "notes"
  | "writer_blocker"
  | "review_footer"
  | "actions";

export function coveragePresentationForItem(item: CartProposalItem): CoveragePresentation {
  if (!item.manifestId) {
    return {
      kind: "unresolved",
      purchasedText: item.totalPurchasedQuantityDisplay ?? `${item.quantity} item`,
      coverageText: formatCoverageStatus(item.coverageStatus),
      explanation: null,
    };
  }

  if (isCountEachRequirement(item) && candidateLooksLikeSingleEachItem(item)) {
    if (item.coverageStatus === "covered" && item.totalPurchasedQuantityDisplay) {
      return {
        kind: "exact_each_covered",
        purchasedText: item.totalPurchasedQuantityDisplay,
        coverageText: "covered",
        explanation: null,
      };
    }
    return {
      kind: "each_item_estimated",
      purchasedText: `${Math.max(1, item.calculatedPackageCount ?? item.quantity)} each`,
      coverageText: "review required",
      explanation: "Final weight and price may vary.",
    };
  }

  if (!isCountEachRequirement(item) && candidateLooksVariableWeight(item)) {
    return {
      kind: "variable_weight_estimated",
      purchasedText: item.totalPurchasedQuantityDisplay ?? "unresolved",
      coverageText: "blocked",
      explanation:
        "SmartCart found the product, but exact weight coverage cannot be proven from this package.",
    };
  }

  return {
    kind: "unresolved",
    purchasedText: item.totalPurchasedQuantityDisplay ?? "unresolved",
    coverageText: formatCoverageStatus(item.coverageStatus),
    explanation: item.totalPurchasedQuantityDisplay
      ? null
      : "Package quantity needs item-specific review before approval.",
  };
}

export function proposalReviewSummary(
  proposal: CartProposal,
  liveWritesEnabled: boolean,
): ProposalReviewSummary {
  const blockedItemCount = proposal.items.filter((item) => isBlockedItem(item)).length;
  const reviewRequiredItemCount = proposal.items.filter((item) =>
    isReviewRequiredItem(item),
  ).length;
  const storeText = proposal.expectedStore?.selectedStoreText ?? "Store not confirmed";
  const fulfillmentMode = proposal.expectedStore?.fulfillmentMode ?? "unknown";
  return {
    subtotalText:
      proposal.estimatedSubtotal === null ? "Price pending" : `$${proposal.estimatedSubtotal.toFixed(2)}`,
    itemCount: proposal.items.length,
    reviewRequiredItemCount,
    blockedItemCount,
    storeText,
    fulfillmentMode,
    modeText: liveWritesEnabled ? "Live cart writes enabled" : "Read-only verification mode",
    priceWarning: proposal.items.some((item) => coveragePresentationForItem(item).explanation)
      ? "Final prices or weights may vary for review-required items."
      : null,
  };
}

export function proposalDiscoverySummary(proposal: CartProposal): string | null {
  if (!proposal.manifestId) {
    return null;
  }
  const unresolvedByDiscovery = proposal.items.filter((item) => !item.candidateId).length;
  if (unresolvedByDiscovery > 0) {
    return null;
  }
  if (
    proposal.items.some(
      (item) =>
        item.coverageStatus === "blocked" ||
        item.coverageStatus === "review_required" ||
        (item.approvalBlockingIssues?.length ?? 0) > 0,
    )
  ) {
    return "All requested products were found. One or more package quantities still need review.";
  }
  return "All requested products were found.";
}

export function proposalLayoutSections(proposal: CartProposal): ProposalLayoutSection[] {
  return [
    "header",
    ...(proposal.recipePlanSummary ? (["recipe_summary"] as const) : []),
    ...(proposalDiscoverySummary(proposal) ? (["discovery_summary"] as const) : []),
    "items",
    ...(proposal.estimatedSavingsNotes.length > 0 || proposal.warnings.length > 0
      ? (["notes"] as const)
      : []),
    ...(proposalBlockedForWriter(proposal) ? (["writer_blocker"] as const) : []),
    "review_footer",
    "actions",
  ];
}

function isBlockedItem(item: CartProposalItem): boolean {
  return item.coverageStatus === "blocked" || (item.approvalBlockingIssues?.length ?? 0) > 0;
}

function isReviewRequiredItem(item: CartProposalItem): boolean {
  return (
    isBlockedItem(item) ||
    item.coverageStatus === "review_required" ||
    item.approvalEligible === false ||
    item.currentWriterSupported === false
  );
}

function proposalBlockedForWriter(proposal: CartProposal): boolean {
  return (
    proposal.approvalEligible === false ||
    proposal.quantityAwareWriteRequired === true ||
    proposal.items.some((item) => item.currentWriterSupported === false)
  );
}

function isCountEachRequirement(item: CartProposalItem): boolean {
  const required = `${item.requiredQuantityDisplay ?? ""} ${item.remainingQuantityAfterExistingDisplay ?? ""}`;
  return /\b(?:each|ea)\b/i.test(required) && !/\b(?:ounce|oz|pound|lb|gram|kg|cup|quart|gallon)\b/i.test(required);
}

function candidateLooksLikeSingleEachItem(item: CartProposalItem): boolean {
  const structuredPackage = item.packageContents;
  if (
    structuredPackage &&
    (structuredPackage.dimension === "mass" ||
      structuredPackage.dimension === "volume" ||
      (structuredPackage.dimension === "count" && structuredPackage.totalContents.value !== 1))
  ) {
    return false;
  }

  const explicitPackageText = `${item.sizeText ?? ""} ${structuredPackage?.displayText ?? ""}`.toLowerCase();
  if (containsPackagedQuantity(explicitPackageText)) {
    return false;
  }

  const candidateText = `${item.sizeText ?? ""} ${item.title}`.toLowerCase();
  const textWithoutUnitPrices = stripUnitPriceMetadata(candidateText);
  if (containsPackagedQuantity(textWithoutUnitPrices)) {
    return false;
  }
  return /\b(?:each|ea)\b/.test(textWithoutUnitPrices);
}

function candidateLooksVariableWeight(item: CartProposalItem): boolean {
  if (item.variableWeight === true || item.packageContents?.variableWeight === true) {
    return true;
  }
  const text = `${item.sizeText ?? ""} ${item.title} ${item.availability ?? ""}`.toLowerCase();
  return /\b(?:variable weight|price varies|sold by weight|estimated weight|average weight|per lb|\/lb)\b/.test(
    text,
  );
}

function stripUnitPriceMetadata(text: string): string {
  return text
    .replace(/\$\s*\d+(?:\.\d+)?\s*(?:\/|per)\s*(?:lb|pound|oz|ounce|each|ea)\b/gi, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:¢|cents)\s*(?:\/|per)\s*(?:lb|pound|oz|ounce|each|ea)\b/gi, " ");
}

function containsPackagedQuantity(text: string): boolean {
  return /\b\d+(?:\.\d+)?\s*(?:pound|pounds|lb|lbs|ounce|ounces|oz|gram|grams|g|kilogram|kilograms|kg|count|ct|dozen|pack|packs)\b/i.test(
    text,
  );
}

function formatCoverageStatus(status: CartProposalItem["coverageStatus"]): string {
  return status ? status.replace(/_/g, " ") : "unknown";
}
