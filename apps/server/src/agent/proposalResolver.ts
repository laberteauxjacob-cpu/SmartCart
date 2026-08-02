import type {
  CartProposal,
  CartProposalAlternative,
  CartProposalItem,
  ModelCartProposal
} from "@smartcart/contracts";
import { CartProposalItemSchema, CartProposalSchema, ModelCartProposalSchema } from "@smartcart/contracts";
import {
  calculatePackageCoverage,
  convertQuantity,
  formatRecipeQuantity,
  IngredientUnitSchema,
  parsePackageDescriptor,
  type ConsolidatedIngredientRequirement,
  type PackageCoverage,
  type PackageDescriptor,
} from "@smartcart/recipe-core";
import type { ConversationSession, RegisteredCandidate } from "../sessions/conversationStore.js";
import { getConversationRecipeManifest, getFreshCandidate } from "../sessions/conversationStore.js";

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
    addButtonVisible: candidate.addButtonVisible
  };
}

function itemFromCandidate(
  modelItem: ModelCartProposal["items"][number],
  candidate: RegisteredCandidate,
  alternatives: CartProposalAlternative[]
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
    alternatives
  });
}

function recipeBackedItemFromCandidate(
  modelItem: ModelCartProposal["items"][number],
  candidate: RegisteredCandidate,
  alternatives: CartProposalAlternative[],
  requirement: ConsolidatedIngredientRequirement,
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
    packageCoverage = calculatePackageCoverage(requirement, parsedPackage.descriptor);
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
      ? formatCoverageQuantity(packageCoverage.totalPurchasedAmount, requirement)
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

export function resolveModelCartProposal(
  session: ConversationSession,
  modelProposal: ModelCartProposal
): CartProposal {
  const parsed = ModelCartProposalSchema.parse(modelProposal);
  const proposalBlockingIssues: string[] = [];
  const items = parsed.items.map((modelItem) => {
    const candidate = getFreshCandidate(session, modelItem.candidateId);
    const alternatives = modelItem.alternativeCandidateIds.map((candidateId) =>
      alternativeFromCandidate(getFreshCandidate(session, candidateId))
    );
    if (modelItem.manifestId || modelItem.requirementId) {
      const manifest = getConversationRecipeManifest(session, modelItem.manifestId);
      if (manifest.auditStatus === "blocked") {
        proposalBlockingIssues.push("Recipe manifest is blocked by audit issues.");
      }
      const requirement = manifest.output.ingredientRequirements.find(
        (entry) => entry.requirementId === modelItem.requirementId,
      );
      if (!requirement) {
        throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
      }
      return recipeBackedItemFromCandidate(modelItem, candidate, alternatives, requirement);
    }
    return itemFromCandidate(modelItem, candidate, alternatives);
  });
  const manifestIds = uniqueNonNull(items.map((item) => item.manifestId));
  const manifestId = manifestIds.length === 1 ? manifestIds[0]! : null;
  let recipePlanSummary: CartProposal["recipePlanSummary"] = null;
  if (manifestId) {
    const manifest = getConversationRecipeManifest(session, manifestId);
    const selectedRequirementIds = new Set(items.map((item) => item.requirementId).filter(Boolean));
    const requiredRequirementIds = manifest.output.ingredientRequirements
      .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
      .map((requirement) => requirement.requirementId);
    const missing = requiredRequirementIds.filter((requirementId) => !selectedRequirementIds.has(requirementId));
    if (manifest.unresolvedRequirementIds.length > 0) {
      proposalBlockingIssues.push(
        `${manifest.unresolvedRequirementIds.length} required recipe requirements have not been searched yet.`,
      );
    }
    if (missing.length > 0) {
      proposalBlockingIssues.push(`${missing.length} required recipe ingredients are missing from the proposal.`);
    }
    const duplicateRequirementIds = findDuplicates(
      items.map((item) => item.requirementId).filter((value): value is string => Boolean(value)),
    );
    if (duplicateRequirementIds.length > 0) {
      proposalBlockingIssues.push("A recipe requirement is covered more than once.");
    }
    recipePlanSummary = {
      guestEquivalents: manifest.output.guestEquivalents,
      dishCount: manifest.output.dishTargets.length,
      recipeCount: Object.keys(manifest.output.recipeScaleFactors).length,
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
    items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0)
  );
  return CartProposalSchema.parse({
    summary: parsed.summary,
    budget: parsed.budget,
    estimatedSubtotal,
    items,
    estimatedSavingsNotes: parsed.estimatedSavingsNotes,
    warnings: [...parsed.warnings, ...allBlockingIssues].slice(0, 20),
    manifestId,
    recipePlanSummary,
    approvalEligible,
    quantityAwareWriteRequired,
    approvalBlockingIssues: allBlockingIssues.slice(0, 30),
  });
}

export function resolveEditableCartProposal(
  session: ConversationSession,
  proposal: CartProposal
): CartProposal {
  const parsed = CartProposalSchema.parse(proposal);
  const items = parsed.items.map((item) => {
    const candidate = getFreshCandidate(session, item.candidateId);
    const alternatives = item.alternatives
      .map((alternative) => getFreshCandidate(session, alternative.candidateId))
      .map(alternativeFromCandidate);
    if (item.manifestId || item.requirementId) {
      const manifest = getConversationRecipeManifest(session, item.manifestId);
      const requirement = manifest.output.ingredientRequirements.find(
        (entry) => entry.requirementId === item.requirementId,
      );
      if (!requirement) {
        throw new Error("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
      }
      return recipeBackedItemFromCandidate(
        {
          requestId: requirement.requirementId,
          requestedItem: requirement.displayName,
          manifestId: item.manifestId,
          requirementId: requirement.requirementId,
          candidateId: item.candidateId,
          quantity: null,
          reason: item.reason,
          confidence: item.confidence,
          alternativeCandidateIds: item.alternatives.map((alternative) => alternative.candidateId),
        },
        candidate,
        alternatives,
        requirement,
      );
    }
    return itemFromCandidate(
      {
        requestId: item.requestId,
        requestedItem: item.requestedItem,
        manifestId: null,
        requirementId: null,
        candidateId: item.candidateId,
        quantity: item.quantity,
        reason: item.reason,
        confidence: item.confidence,
        alternativeCandidateIds: item.alternatives.map((alternative) => alternative.candidateId)
      },
      candidate,
      alternatives
    );
  });
  const estimatedSubtotal = roundMoney(
    items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0)
  );
  const quantityAwareWriteRequired = items.some((item) => item.quantityAwareWriteRequired === true);
  const approvalBlockingIssues = items.flatMap((item) => item.approvalBlockingIssues ?? []);
  return CartProposalSchema.parse({
    ...parsed,
    estimatedSubtotal,
    items,
    quantityAwareWriteRequired,
    approvalEligible: approvalBlockingIssues.length === 0 && !quantityAwareWriteRequired,
    approvalBlockingIssues,
  });
}

function uniqueNonNull(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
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
  });
  return formatRecipeQuantity(converted.ok ? converted.quantity : quantity);
}
