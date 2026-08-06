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
  type Quantity,
} from "@smartcart/recipe-core";
import type {
  ConversationRecipeManifestState,
  ConversationSession,
  RegisteredCandidate,
} from "../sessions/conversationStore.js";
import {
  getConversationRecipeManifest,
  getFreshCandidate,
  getFreshRecipeCandidateObservation,
} from "../sessions/conversationStore.js";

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
  session: ConversationSession,
  manifest: ConversationRecipeManifestState,
  requirementId: string,
  candidate: RegisteredCandidate,
  errorCode: "RECIPE_CANDIDATE_NOT_ALLOWED" | "RECIPE_ALTERNATIVE_NOT_ALLOWED" =
    "RECIPE_CANDIDATE_NOT_ALLOWED",
): void {
  const coverage = manifest.candidateCoverageState[requirementId];
  if (!coverage || !coverage.candidateIds.includes(candidate.candidateId)) {
    throw new Error(errorCode);
  }
  try {
    getFreshRecipeCandidateObservation(session, {
      manifestId: manifest.manifestId,
      manifestGeneration: manifest.manifestGeneration,
      requirementId,
      candidateId: candidate.candidateId,
      storeKey: session.latestConfirmedStore?.normalizedStoreKey ?? null,
      fulfillmentMode: session.latestConfirmedStore?.fulfillmentMode ?? null,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "RECIPE_CANDIDATE_NOT_ALLOWED") {
      const observations = session.recipeCandidateObservations
        ? [...session.recipeCandidateObservations.values()]
        : [];
      const other = observations.find((entry) => entry.candidateId === candidate.candidateId);
      if (other?.manifestId && other.manifestId !== manifest.manifestId) {
        throw new Error("RECIPE_CANDIDATE_MANIFEST_MISMATCH");
      }
    }
    throw errorCode === "RECIPE_ALTERNATIVE_NOT_ALLOWED" ? new Error(errorCode) : error;
  }
}

function recipeBackedItemFromCandidate(
  modelItem: ProposalItemReference,
  candidate: RegisteredCandidate,
  alternatives: CartProposalAlternative[],
  requirement: ConsolidatedIngredientRequirement,
  densityRegistry: DensityConversion[],
  existingCoverage: ConversationRecipeManifestState["candidateCoverageState"][string]["manifestCartCoverage"],
): CartProposalItem {
  const effectiveRequirement = requirementWithExistingCoverage(requirement, existingCoverage);
  const parsedPackage = parsePackageDescriptor({
    packageId: candidate.candidateId,
    sizeText: candidate.sizeText,
    title: candidate.title,
  });
  const blockingIssues: string[] = [];
  const compatibility = evaluateRecipeCandidateCompatibility(requirement, candidate);
  if (compatibility.status === "incompatible") {
    blockingIssues.push(`${compatibility.code}: selected product is incompatible with ${requirement.displayName}.`);
  }
  if (compatibility.status === "review_required") {
    blockingIssues.push(`${compatibility.code}: selected product requires review before approval.`);
  }
  let packageContents: PackageDescriptor | null = null;
  let packageCoverage: PackageCoverage | null = null;
  let quantity = 1;
  if (!parsedPackage.ok || !parsedPackage.descriptor) {
    blockingIssues.push("Package contents could not be resolved conservatively.");
  } else {
    packageContents = parsedPackage.descriptor;
    packageCoverage = calculatePackageCoverage(effectiveRequirement, parsedPackage.descriptor, {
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
    requiredQuantityDisplay: requirement.requiredQuantityDisplay,
    packageContents,
    packageCoverage,
    calculatedPackageCount: packageCoverage?.packageCount ?? null,
    minimumPackageCount: packageCoverage?.packageCount ?? null,
    totalPurchasedQuantityDisplay: packageCoverage
      ? formatCoverageQuantity(packageCoverage.totalPurchasedAmount, effectiveRequirement, densityRegistry)
      : null,
    existingCartCoverage: existingCoverage,
    existingCoverageDisplay: existingCoverage?.existingCoveredQuantityDisplay ?? null,
    remainingQuantityAfterExistingDisplay:
      existingCoverage?.remainingQuantityDisplay ?? requirement.remainingQuantityDisplay,
    finalCoverageDisplay: packageCoverage
      ? formatRecipeQuantity(
          addSameUnitQuantities(
            existingCoverage?.existingCoveredQuantity ?? zeroQuantity(effectiveRequirement.remainingQuantity.unit),
            packageCoverage.totalPurchasedAmount,
          ),
        )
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
      assertRequirementCandidateAllowed(session, manifest, requirement.requirementId, candidate);
      const alternatives = modelItem.alternativeCandidateIds.map((candidateId) => {
        const alternative = getFreshCandidate(session, candidateId);
        assertRequirementCandidateAllowed(
          session,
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
        manifest.candidateCoverageState[requirement.requirementId]?.manifestCartCoverage ?? null,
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
      .filter((requirement) => !requirementIsFullyCoveredByCart(manifest, requirement.requirementId))
      .map((requirement) => requirement.requirementId);
    const optionalRequirementIds = manifest.output.ingredientRequirements
      .filter((requirement) => !requirement.required && requirement.remainingQuantity.value > 0)
      .filter((requirement) => !requirementIsFullyCoveredByCart(manifest, requirement.requirementId))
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

export function buildCatalogBackedRecipeProposal(session: ConversationSession): CartProposal | null {
  const manifest = session.recipeManifest ?? null;
  const catalog = session.catalogResolution ?? null;
  if (!manifest || !catalog) {
    return null;
  }
  if (
    catalog.manifestId !== manifest.manifestId ||
    catalog.manifestGeneration !== manifest.manifestGeneration ||
    catalog.resolutionStatus !== "complete" ||
    catalog.browserWorkItems.length > 0 ||
    catalog.unresolvedRequirementIds.length > 0 ||
    manifest.unresolvedRequirementIds.length > 0
  ) {
    return null;
  }

  const recordsByRequirementId = new Map(
    catalog.records.map((record) => [record.requirementId, record]),
  );
  const requiredRequirements = manifest.output.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .filter((requirement) => !requirementIsFullyCoveredByCart(manifest, requirement.requirementId));
  if (requiredRequirements.length === 0) {
    return null;
  }

  const items: ProposalItemReference[] = [];
  for (const requirement of requiredRequirements) {
    const record = recordsByRequirementId.get(requirement.requirementId);
    if (
      !record?.selectedOffer ||
      record.liveVerificationRequired ||
      record.verificationRequirements.length > 0 ||
      !catalogRecordIsProposalReady(record)
    ) {
      return null;
    }
    const coverage = manifest.candidateCoverageState[requirement.requirementId];
    if (!coverage?.candidateIds.includes(record.selectedOffer.offerId)) {
      return null;
    }
    getFreshRecipeCandidateObservation(session, {
      manifestId: manifest.manifestId,
      manifestGeneration: manifest.manifestGeneration,
      requirementId: requirement.requirementId,
      candidateId: record.selectedOffer.offerId,
      storeKey: session.latestConfirmedStore?.normalizedStoreKey ?? null,
      fulfillmentMode: session.latestConfirmedStore?.fulfillmentMode ?? null,
    });
    const alternativeCandidateIds = coverage.candidateIds
      .filter((candidateId) => candidateId !== record.selectedOffer!.offerId)
      .filter((candidateId) => session.candidates.has(candidateId))
      .slice(0, 8);
    items.push({
      requestId: requirement.requirementId.slice(0, 80),
      requestedItem: requirement.displayName,
      manifestId: manifest.manifestId,
      requirementId: requirement.requirementId,
      candidateId: record.selectedOffer.offerId,
      quantity: null,
      reason: deterministicRecipeProposalReason(record.providerSource),
      confidence: "high",
      alternativeCandidateIds,
    });
  }

  return auditAndResolveRecipeProposal(session, {
    proposalMode: "recipe_manifest",
    manifestId: manifest.manifestId,
    summary: "Review the refreshed Walmart products for this recipe plan.",
    budget: null,
    estimatedSavingsNotes: [],
    warnings: [],
    items,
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

function deterministicRecipeProposalReason(source: string): string {
  if (source === "known_candidate_revalidation") {
    return "Known product refreshed for the selected store.";
  }
  if (source === "live_walmart_search") {
    return "Live Walmart result matched this recipe requirement.";
  }
  return "Catalog-ranked product matched this recipe requirement.";
}

function catalogRecordIsProposalReady(
  record: NonNullable<ConversationSession["catalogResolution"]>["records"][number],
): boolean {
  return (
    record.freshness.identity === "fresh" &&
    record.freshness.price === "fresh" &&
    record.freshness.availability === "fresh" &&
    record.freshness.store === "fresh" &&
    record.freshness.package === "fresh"
  );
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

function requirementWithExistingCoverage(
  requirement: ConsolidatedIngredientRequirement,
  existingCoverage: ConversationRecipeManifestState["candidateCoverageState"][string]["manifestCartCoverage"],
): ConsolidatedIngredientRequirement {
  if (
    !existingCoverage ||
    existingCoverage.status === "not_present" ||
    existingCoverage.status === "unresolved"
  ) {
    return requirement;
  }
  return {
    ...requirement,
    remainingQuantity: existingCoverage.remainingQuantity,
    remainingQuantityDisplay: existingCoverage.remainingQuantityDisplay,
  };
}

function requirementIsFullyCoveredByCart(
  manifest: ConversationRecipeManifestState,
  requirementId: string,
): boolean {
  return manifest.candidateCoverageState[requirementId]?.manifestCartCoverage?.status === "fully_covered";
}

function zeroQuantity(unit: Quantity["unit"]): Quantity {
  return { value: 0, unit };
}

function addSameUnitQuantities(left: Quantity, right: Quantity): Quantity {
  if (left.unit !== right.unit) {
    return right;
  }
  return {
    value: Number((left.value + right.value).toFixed(6)),
    unit: left.unit,
  };
}

function evaluateRecipeCandidateCompatibility(
  requirement: ConsolidatedIngredientRequirement,
  candidate: RegisteredCandidate,
): {
  status: "compatible" | "review_required" | "incompatible";
  code: "RECIPE_CANDIDATE_INGREDIENT_MISMATCH" | "RECIPE_CANDIDATE_FORM_MISMATCH" | "RECIPE_CANDIDATE_REVIEW_REQUIRED";
} {
  const text = normalizeCompatibilityText(
    `${candidate.title} ${candidate.brand ?? ""} ${candidate.sizeText ?? ""}`,
  );
  const profile = INGREDIENT_COMPATIBILITY_PROFILES[requirement.ingredientId];
  if (profile) {
    if (profile.negative.some((pattern) => pattern.test(text))) {
      return { status: "incompatible", code: profile.code };
    }
    return profile.positive.some((pattern) => pattern.test(text))
      ? { status: "compatible", code: "RECIPE_CANDIDATE_REVIEW_REQUIRED" }
      : { status: "review_required", code: "RECIPE_CANDIDATE_REVIEW_REQUIRED" };
  }
  const terms = normalizeCompatibilityText(`${requirement.displayName} ${requirement.ingredientId}`)
    .split(" ")
    .filter((term) => term.length > 3 && !["fresh", "whole", "great", "value"].includes(term));
  if (terms.length === 0) {
    return { status: "review_required", code: "RECIPE_CANDIDATE_REVIEW_REQUIRED" };
  }
  const overlap = terms.filter((term) => text.includes(term)).length;
  return overlap >= Math.min(2, terms.length)
    ? { status: "compatible", code: "RECIPE_CANDIDATE_REVIEW_REQUIRED" }
    : { status: "review_required", code: "RECIPE_CANDIDATE_REVIEW_REQUIRED" };
}

const INGREDIENT_COMPATIBILITY_PROFILES: Record<
  string,
  {
    positive: RegExp[];
    negative: RegExp[];
    code: "RECIPE_CANDIDATE_INGREDIENT_MISMATCH" | "RECIPE_CANDIDATE_FORM_MISMATCH";
  }
> = {
  "butter-unsalted": {
    positive: [/\bunsalted\b/, /\bsweet cream\b/],
    negative: [/\bsalted\b/, /\bmargarine\b/, /\bspread\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "butter-salted": {
    positive: [/\bsalted\b/],
    negative: [/\bunsalted\b/, /\bmargarine\b/, /\bspread\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "mozzarella-shredded": {
    positive: [/\bshredded\b.*\bmozzarella\b/, /\bmozzarella\b.*\bshredded\b/],
    negative: [/\bfresh\b/, /\bpearls?\b/, /\blog\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "mozzarella-fresh": {
    positive: [/\bfresh\b.*\bmozzarella\b/, /\bmozzarella\b.*\bfresh\b/, /\bmozzarella pearls?\b/],
    negative: [/\bshredded\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "olive-oil": {
    positive: [/\bolive oil\b/],
    negative: [/\bvegetable oil\b/, /\bcanola\b/, /\bfrying oil\b/, /\bneutral oil\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "neutral-oil": {
    positive: [/\bvegetable oil\b/, /\bcanola\b/, /\bfrying oil\b/, /\bneutral oil\b/],
    negative: [/\bolive oil\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "tomatoes-fresh": {
    positive: [/\bfresh\b.*\btomatoes?\b/, /\btomatoes?\b/],
    negative: [/\bcanned\b/, /\bcrushed\b/, /\bpaste\b/, /\bsauce\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "tomatoes-crushed-canned": {
    positive: [/\bcrushed\b.*\btomatoes?\b/, /\btomatoes?\b.*\bcrushed\b/, /\bcanned\b.*\btomatoes?\b/],
    negative: [/\bfresh\b/, /\broma\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
  "milk-whole": {
    positive: [/\bwhole\b.*\bmilk\b/, /\bvitamin d\b.*\bmilk\b/],
    negative: [/\balmond\b/, /\boat\b/, /\bsoy\b/, /\bcoconut\b/, /\bskim\b/, /\b2%\b/, /\b1%\b/],
    code: "RECIPE_CANDIDATE_INGREDIENT_MISMATCH",
  },
  "eggs-whole": {
    positive: [/\beggs?\b/, /\blarge eggs?\b/],
    negative: [/\begg whites?\b/, /\bsubstitute\b/, /\bvegan\b/],
    code: "RECIPE_CANDIDATE_FORM_MISMATCH",
  },
};

function normalizeCompatibilityText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
