import type {
  CartProposal,
  CartProposalAlternative,
  CartProposalItem,
  ModelCartProposal,
  ProposalMode,
} from "@smartcart/contracts";
import { CartProposalItemSchema, CartProposalSchema, ModelCartProposalSchema } from "@smartcart/contracts";
import {
  calculatePackageCoverage,
  convertQuantity,
  formatRecipeQuantity,
  IngredientUnitSchema,
  parsePackageDescriptor,
  type ConsolidatedIngredientRequirement,
  type DensityConversion,
  type PackageCoverage,
  type PackageDescriptor,
} from "@smartcart/recipe-core";
import type {
  ConversationRecipeManifestState,
  ConversationSession,
  RegisteredCandidate,
} from "../sessions/conversationStore.js";
import { getConversationRecipeManifest, getFreshCandidate } from "../sessions/conversationStore.js";

interface ProposalItemReference {
  requestId: string;
  requestedItem: string;
  manifestId: string | null;
  requirementId: string | null;
  candidateId: string;
  quantity: number | null;
  reason: string;
  confidence: ModelCartProposal["items"][number]["confidence"];
  alternativeCandidateIds: string[];
}

interface ProposalResolutionInput {
  proposalMode: ProposalMode;
  manifestId: string | null;
  summary: string;
  budget: number | null;
  estimatedSavingsNotes: string[];
  warnings: string[];
  items: ProposalItemReference[];
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function alternativeFromCandidate(candidate: RegisteredCandidate): CartProposalAlternative {
  return {
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    title: candidate.title,
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    currentPrice: candidate.currentPrice,
    unitPriceText: candidate.unitPriceText,
    inStock: candidate.inStock,
    fulfillmentText: candidate.fulfillmentText,
    productUrl: candidate.canonicalProductUrl,
    addButtonVisible: candidate.addButtonVisible,
  };
}

function itemFromCandidate(
  modelItem: ProposalItemReference,
  candidate: RegisteredCandidate,
  alternatives: CartProposalAlternative[],
): CartProposalItem {
  if (modelItem.quantity === null) {
    throw new Error("Direct shopping proposal items must include a quantity.");
  }
  const estimatedLineTotal =
    candidate.currentPrice === null ? null : roundMoney(candidate.currentPrice * modelItem.quantity);
  return CartProposalItemSchema.parse({
    requestId: modelItem.requestId,
    requestedItem: modelItem.requestedItem,
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    title: candidate.title,
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    productUrl: candidate.canonicalProductUrl,
    quantity: modelItem.quantity,
    unitPrice: candidate.currentPrice,
    estimatedLineTotal,
    reason: modelItem.reason,
    confidence: modelItem.confidence,
    availability: candidate.fulfillmentText,
    alternatives,
  });
}

function assertRequirementCandidateAllowed(
  manifest: ConversationRecipeManifestState,
  requirementId: string,
  candidate: RegisteredCandidate,
  errorCode: "RECIPE_CANDIDATE_NOT_ALLOWED" | "RECIPE_ALTERNATIVE_NOT_ALLOWED" =
    "RECIPE_CANDIDATE_NOT_ALLOWED",
): void {
  if (candidate.manifestId !== manifest.manifestId) {
    throw new Error(
      candidate.manifestId ? "RECIPE_CANDIDATE_MANIFEST_MISMATCH" : "RECIPE_CANDIDATE_NOT_ALLOWED",
    );
  }
  if (candidate.requirementId !== requirementId) {
    throw new Error(errorCode);
  }
  const coverage = manifest.candidateCoverageState[requirementId];
  if (!coverage || !coverage.candidateIds.includes(candidate.candidateId)) {
    throw new Error(errorCode);
  }
}

function recipeBackedItemFromCandidate(
  modelItem: ProposalItemReference,
  candidate: RegisteredCandidate,
  alternatives: CartProposalAlternative[],
  requirement: ConsolidatedIngredientRequirement,
  densityRegistry: DensityConversion[],
): CartProposalItem {
  const parsedPackage = parsePackageDescriptor({
    packageId: candidate.candidateId,
    sizeText: candidate.sizeText,
    title: candidate.title,
  });
  const blockingIssues: string[] = [];
  let packageContents: PackageDescriptor | null = null;
  let packageCoverage: PackageCoverage | null = null;
  let quantity = 1;
  if (!parsedPackage.ok || !parsedPackage.descriptor) {
    blockingIssues.push("Package contents could not be resolved conservatively.");
  } else {
    packageContents = parsedPackage.descriptor;
    packageCoverage = calculatePackageCoverage(requirement, parsedPackage.descriptor, {
      densityRegistry,
    });
    quantity = Math.max(1, packageCoverage.packageCount);
    for (const coverageIssue of packageCoverage.issues) {
      if (coverageIssue.blocksShopping) {
        blockingIssues.push(coverageIssue.message);
      }
    }
  }
  const quantityAwareWriteRequired = quantity > 1;
  if (quantityAwareWriteRequired) {
    blockingIssues.push("Quantity-aware recipe cart writing is required before this proposal can be committed.");
  }
  const estimatedLineTotal =
    candidate.currentPrice === null ? null : roundMoney(candidate.currentPrice * quantity);
  return CartProposalItemSchema.parse({
    requestId: requirement.requirementId,
    requestedItem: requirement.displayName,
    manifestId: modelItem.manifestId,
    requirementId: requirement.requirementId,
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    title: candidate.title,
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    productUrl: candidate.canonicalProductUrl,
    quantity,
    unitPrice: candidate.currentPrice,
    estimatedLineTotal,
    reason: modelItem.reason,
    confidence: modelItem.confidence,
    availability: candidate.fulfillmentText,
    alternatives,
    requiredQuantityDisplay: requirement.remainingQuantityDisplay,
    packageContents,
    packageCoverage,
    calculatedPackageCount: packageCoverage?.packageCount ?? null,
    minimumPackageCount: packageCoverage?.packageCount ?? null,
    totalPurchasedQuantityDisplay: packageCoverage
      ? formatCoverageQuantity(packageCoverage.totalPurchasedAmount, requirement, densityRegistry)
      : null,
    coverageStatus: packageCoverage?.coverageStatus ?? "blocked",
    contributionSummary: requirement.usedBy.slice(0, 8).join(", "),
    contributingRecipes: requirement.contributingRecipes,
    packageParseConfidence: packageContents?.confidence ?? null,
    variableWeight: packageContents?.variableWeight ?? false,
    purchaseLimit: packageContents?.purchaseLimit ?? null,
    approvalBlockingIssues: blockingIssues,
    mathematicallyCovered: packageCoverage?.coverageStatus === "covered",
    approvalEligible: blockingIssues.length === 0,
    currentWriterSupported: !quantityAwareWriteRequired,
    quantityAwareWriteRequired,
  });
}

export function auditAndResolveRecipeProposal(
  session: ConversationSession,
  input: ProposalResolutionInput,
): CartProposal {
  const proposalBlockingIssues: string[] = [];
  const proposalWarnings: string[] = [];
  const manifest =
    input.proposalMode === "recipe_manifest"
      ? getConversationRecipeManifest(session, input.manifestId)
      : null;

  if (input.proposalMode === "direct") {
    if (input.manifestId || input.items.some((item) => item.manifestId || item.requirementId)) {
      throw new Error("Recipe manifest fields are not allowed in direct proposals.");
    }
  }

  if (input.proposalMode === "recipe_manifest" && !manifest) {
    throw new Error("RECIPE_MANIFEST_REQUIRED");
  }

  const requirementsById = new Map(
    manifest?.output.ingredientRequirements.map((requirement) => [requirement.requirementId, requirement]) ?? [],
  );

  const items = input.items.map((modelItem) => {
    const candidate = getFreshCandidate(session, modelItem.candidateId);
    if (input.proposalMode === "recipe_manifest") {
      if (!manifest) {
        throw new Error("RECIPE_MANIFEST_REQUIRED");
      }
      const manifestId = modelItem.manifestId ?? input.manifestId;
      if (manifestId !== manifest.manifestId) {
        throw new Error("RECIPE_CANDIDATE_MANIFEST_MISMATCH");
      }
      if (!modelItem.requirementId) {
        throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
      }
      const requirement = requirementsById.get(modelItem.requirementId);
      if (!requirement) {
        throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
      }
      assertRequirementCandidateAllowed(manifest, requirement.requirementId, candidate);
      const alternatives = modelItem.alternativeCandidateIds.map((candidateId) => {
        const alternative = getFreshCandidate(session, candidateId);
        assertRequirementCandidateAllowed(
          manifest,
          requirement.requirementId,
          alternative,
          "RECIPE_ALTERNATIVE_NOT_ALLOWED",
        );
        return alternativeFromCandidate(alternative);
      });
      manifest.candidateCoverageState[requirement.requirementId] = {
        ...manifest.candidateCoverageState[requirement.requirementId]!,
        selectedCandidateId: candidate.candidateId,
      };
      return recipeBackedItemFromCandidate(
        { ...modelItem, manifestId: manifest.manifestId },
        candidate,
        alternatives,
        requirement,
        manifest.output.densityRegistry,
      );
    }

    const alternatives = modelItem.alternativeCandidateIds.map((candidateId) =>
      alternativeFromCandidate(getFreshCandidate(session, candidateId)),
    );
    return itemFromCandidate(modelItem, candidate, alternatives);
  });

  let manifestId: string | null = null;
  let recipePlanSummary: CartProposal["recipePlanSummary"] = null;
  if (input.proposalMode === "recipe_manifest") {
    if (!manifest) {
      throw new Error("RECIPE_MANIFEST_REQUIRED");
    }
    manifestId = manifest.manifestId;
    if (manifest.auditStatus === "blocked") {
      proposalBlockingIssues.push("Recipe manifest is blocked by audit issues.");
    }
    const selectedRequirementIds = items
      .map((item) => item.requirementId)
      .filter((value): value is string => Boolean(value));
    const selectedSet = new Set(selectedRequirementIds);
    const requiredRequirementIds = manifest.output.ingredientRequirements
      .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
      .map((requirement) => requirement.requirementId);
    const optionalRequirementIds = manifest.output.ingredientRequirements
      .filter((requirement) => !requirement.required && requirement.remainingQuantity.value > 0)
      .map((requirement) => requirement.requirementId);
    const missing = requiredRequirementIds.filter((requirementId) => !selectedSet.has(requirementId));
    const optionalOmitted = optionalRequirementIds.filter((requirementId) => !selectedSet.has(requirementId));
    if (manifest.unresolvedRequirementIds.length > 0) {
      proposalBlockingIssues.push(
        `${manifest.unresolvedRequirementIds.length} required recipe requirements have not been searched yet.`,
      );
    }
    if (missing.length > 0) {
      proposalBlockingIssues.push(`${missing.length} required recipe ingredients are missing from the proposal.`);
    }
    const duplicateRequirementIds = findDuplicates(selectedRequirementIds);
    if (duplicateRequirementIds.length > 0) {
      proposalBlockingIssues.push("A recipe requirement is covered more than once.");
    }
    if (items.length !== selectedRequirementIds.length) {
      proposalBlockingIssues.push("Recipe proposal contains an item without manifest requirement linkage.");
    }
    if (optionalOmitted.length > 0) {
      proposalWarnings.push(`${optionalOmitted.length} optional recipe ingredients were omitted for review.`);
    }
    recipePlanSummary = {
      guestEquivalents: manifest.output.guestEquivalents,
      dishCount: manifest.output.dishTargets.length,
      recipeCount: new Set(manifest.output.recipeUsages.map((usage) => usage.recipeId)).size,
      uniqueIngredientCount: manifest.output.ingredientRequirements.length,
      auditStatus: manifest.output.auditStatus,
      requiredSearchBatchSizes: manifest.output.internalSearchBatchPlan.map(
        (batch) => batch.requirementIds.length,
      ),
      blockingWarningCount: manifest.output.auditIssues.filter((entry) => entry.blocksShopping).length,
    };
  }

  const itemBlockingIssues = items.flatMap((item) => item.approvalBlockingIssues ?? []);
  const allBlockingIssues = [...proposalBlockingIssues, ...itemBlockingIssues];
  const quantityAwareWriteRequired = items.some((item) => item.quantityAwareWriteRequired === true);
  const approvalEligible = allBlockingIssues.length === 0 && !quantityAwareWriteRequired;
  const estimatedSubtotal = roundMoney(
    items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0),
  );
  return CartProposalSchema.parse({
    proposalMode: input.proposalMode,
    summary: input.summary,
    budget: input.budget,
    estimatedSubtotal,
    items,
    estimatedSavingsNotes: input.estimatedSavingsNotes,
    warnings: [...input.warnings, ...proposalWarnings, ...allBlockingIssues].slice(0, 20),
    manifestId,
    recipePlanSummary,
    approvalEligible,
    quantityAwareWriteRequired,
    approvalBlockingIssues: allBlockingIssues.slice(0, 30),
  });
}

export function resolveModelCartProposal(
  session: ConversationSession,
  modelProposal: ModelCartProposal,
): CartProposal {
  const parsed = ModelCartProposalSchema.parse(modelProposal);
  return auditAndResolveRecipeProposal(session, {
    proposalMode: parsed.proposalMode ?? "direct",
    manifestId: parsed.manifestId ?? null,
    summary: parsed.summary,
    budget: parsed.budget,
    estimatedSavingsNotes: parsed.estimatedSavingsNotes,
    warnings: parsed.warnings,
    items: parsed.items.map((item) => ({
      requestId: item.requestId,
      requestedItem: item.requestedItem,
      manifestId: item.manifestId ?? null,
      requirementId: item.requirementId ?? null,
      candidateId: item.candidateId,
      quantity: item.quantity,
      reason: item.reason,
      confidence: item.confidence,
      alternativeCandidateIds: item.alternativeCandidateIds,
    })),
  });
}

export function resolveEditableCartProposal(
  session: ConversationSession,
  proposal: CartProposal,
): CartProposal {
  const parsed = CartProposalSchema.parse(proposal);
  return auditAndResolveRecipeProposal(session, {
    proposalMode: parsed.proposalMode ?? "direct",
    manifestId: parsed.manifestId ?? null,
    summary: parsed.summary,
    budget: parsed.budget,
    estimatedSavingsNotes: parsed.estimatedSavingsNotes,
    warnings: parsed.warnings,
    items: parsed.items.map((item) => ({
      requestId: item.requestId,
      requestedItem: item.requestedItem,
      manifestId: item.manifestId ?? null,
      requirementId: item.requirementId ?? null,
      candidateId: item.candidateId,
      quantity: item.quantity,
      reason: item.reason,
      confidence: item.confidence,
      alternativeCandidateIds: item.alternatives.map((alternative) => alternative.candidateId),
    })),
  });
}

function findDuplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }
  return [...duplicates].sort((left, right) => left.localeCompare(right));
}

function formatCoverageQuantity(
  quantity: PackageCoverage["totalPurchasedAmount"],
  requirement: ConsolidatedIngredientRequirement,
  densityRegistry: DensityConversion[],
): string {
  const match = requirement.remainingQuantityDisplay.match(
    /\b(milligram|gram|kilogram|ounce|pound|milliliter|liter|teaspoon|tablespoon|fluid_ounce|cup|pint|quart|gallon|each|dozen)\b/,
  );
  const parsed = IngredientUnitSchema.safeParse(match?.[1]);
  if (!parsed.success) {
    return formatRecipeQuantity(quantity);
  }
  const converted = convertQuantity(quantity, parsed.data, {
    ingredientId: requirement.ingredientId,
    densityRegistry,
  });
  return formatRecipeQuantity(converted.ok ? converted.quantity : quantity);
}
