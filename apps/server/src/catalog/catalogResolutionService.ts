import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type {
  ApprovedCartPlan,
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  CartExecutionReport,
  CartLine,
  CartProposal,
  ProductCandidate,
  RevalidateWalmartCandidatesInput,
  RevalidateWalmartCandidatesOutput,
  WalmartStoreSnapshot,
} from "@smartcart/contracts";
import {
  CatalogSchemaVersion,
  InMemoryCatalogRepository,
  SanitizedCatalogDiagnosticsSchema,
  calculateDefaultLiveSearchBudget,
  productionCandidateProviders,
  resolveCatalogRequirements,
  type CandidateProvider,
  type CanonicalProductRequirement,
  type CatalogRepository,
  type CatalogResolution,
  type CatalogSource,
  type FulfillmentMode,
  type PackageDescriptor as CatalogPackageDescriptor,
  type ProductFamily,
  type ResolveCatalogRequirementsInput,
  type ResolveCatalogRequirementsOutput,
  type RetailerOffer,
  type SanitizedCatalogDiagnostics,
  type StoreIdentity,
  type StoreOfferObservation,
  type VerifiedCatalogObservation,
} from "@smartcart/catalog-core";
import type {
  ConsolidatedIngredientRequirement,
  RecipeManifestOutput,
} from "@smartcart/recipe-core";
import { repositoryRoot } from "../config.js";

export const DEFAULT_LOCAL_CATALOG_PATH = resolve(
  repositoryRoot,
  ".smartcart/catalog/catalog-v1.json",
);

export type CatalogBrowserWorkType = "targeted_revalidation" | "live_search";

export interface CatalogBrowserWorkItem {
  requirementId: string;
  label: string;
  workType: CatalogBrowserWorkType;
  reason: string;
  query: string;
  preferredPackageText: string;
  selectedCandidateId: string | null;
  itemId: string | null;
  canonicalProductUrl: string | null;
}

export interface RecipeCatalogResolutionResult {
  manifestId: string;
  catalogGeneration: number;
  output: ResolveCatalogRequirementsOutput;
  canonicalRequirements: CanonicalProductRequirement[];
  browserWorkItems: CatalogBrowserWorkItem[];
  broadLiveSearchBudget: number;
  broadLiveSearchUsed: number;
  broadLiveSearchRemaining: number;
  unresolvedRequirementIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RecipeCatalogResolutionInput {
  conversationId: string;
  householdId?: string;
  manifest: RecipeManifestOutput;
  store: WalmartStoreSnapshot | null;
  now?: Date;
  broadLiveSearchBudget?: number;
  broadLiveSearchAttemptedRequirementIds?: readonly string[];
  targetedRevalidationAttemptedRequirementIds?: readonly string[];
  targetedRevalidationFailedRequirementIds?: readonly string[];
  targetedRevalidationContextUnconfirmedRequirementIds?: readonly string[];
  targetedRevalidationContextBlockedRequirementIds?: readonly string[];
}

export interface CatalogResolutionServiceOptions {
  repository?: CatalogRepository;
  providers?: CandidateProvider[];
  catalogPath?: string;
}

export interface CatalogResolutionService {
  readonly repository: CatalogRepository;
  readonly productionProviders: CandidateProvider[];
  resolveCatalogRequirements(
    input: ResolveCatalogRequirementsInput,
  ): Promise<ResolveCatalogRequirementsOutput>;
  resolveRecipeManifest(input: RecipeCatalogResolutionInput): Promise<RecipeCatalogResolutionResult>;
  ingestBatchSearchOutput(
    input: BatchSearchWalmartProductsInput,
    output: BatchSearchWalmartProductsOutput,
  ): Promise<number>;
  ingestRevalidationOutput(
    input: RevalidateWalmartCandidatesInput,
    output: RevalidateWalmartCandidatesOutput,
  ): Promise<number>;
  ingestApprovedProposalSelections(
    proposal: CartProposal,
    manifest: RecipeManifestOutput | null,
    store: WalmartStoreSnapshot | null,
  ): Promise<number>;
  ingestCartExecutionReport(
    plan: ApprovedCartPlan,
    report: CartExecutionReport,
    manifest: RecipeManifestOutput | null,
    store: WalmartStoreSnapshot | null,
  ): Promise<number>;
  exportSanitizedCatalog(): Promise<SanitizedCatalogDiagnostics>;
  clearCatalog(): Promise<void>;
}

export class FileBackedCatalogRepository implements CatalogRepository {
  private memory = new InMemoryCatalogRepository();
  private initialized = false;

  public constructor(private readonly catalogPath = DEFAULT_LOCAL_CATALOG_PATH) {}

  async getProductFamilies() {
    await this.load();
    return this.memory.getProductFamilies();
  }

  async getRetailerOffers() {
    await this.load();
    return this.memory.getRetailerOffers();
  }

  async getStoreObservations(store: StoreIdentity, fulfillmentMode: FulfillmentMode) {
    await this.load();
    return this.memory.getStoreObservations(store, fulfillmentMode);
  }

  async upsertProductFamily(family: ProductFamily): Promise<void> {
    await this.load();
    await this.memory.upsertProductFamily(family);
    await this.persist();
  }

  async upsertRetailerOffer(offer: RetailerOffer): Promise<void> {
    await this.load();
    await this.memory.upsertRetailerOffer(offer);
    await this.persist();
  }

  async upsertStoreObservation(observation: StoreOfferObservation): Promise<void> {
    await this.load();
    await this.memory.upsertStoreObservation(observation);
    await this.persist();
  }

  async ingestVerifiedObservation(observation: VerifiedCatalogObservation): Promise<void> {
    await this.load();
    await this.memory.ingestVerifiedObservation(observation);
    await this.persist();
  }

  async exportDiagnostics(): Promise<SanitizedCatalogDiagnostics> {
    await this.load();
    return this.memory.exportDiagnostics();
  }

  async importDiagnostics(diagnostics: SanitizedCatalogDiagnostics): Promise<void> {
    await this.load();
    await this.memory.importDiagnostics(SanitizedCatalogDiagnosticsSchema.parse(diagnostics));
    await this.persist();
  }

  async clear(): Promise<void> {
    await this.load();
    const empty = emptyCatalogDiagnostics();
    await this.replaceMemory(empty);
    await this.persist();
  }

  private async load(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    try {
      const raw = await readFile(this.catalogPath, "utf8");
      const parsed = SanitizedCatalogDiagnosticsSchema.parse(JSON.parse(raw));
      if (parsed.schemaVersion !== CatalogSchemaVersion) {
        await this.replaceMemory(emptyCatalogDiagnostics());
        await this.persist();
        return;
      }
      await this.replaceMemory(parsed);
    } catch (error) {
      await this.replaceMemory(emptyCatalogDiagnostics());
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        await this.moveCorruptCatalogAside().catch(() => undefined);
      }
      await this.persist();
    }
  }

  private async replaceMemory(diagnostics: SanitizedCatalogDiagnostics): Promise<void> {
    this.memory = new InMemoryCatalogRepository(diagnostics);
  }

  private async persist(): Promise<void> {
    const diagnostics = await this.memory.exportDiagnostics();
    await mkdir(dirname(this.catalogPath), { recursive: true });
    const tempPath = `${this.catalogPath}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(diagnostics, null, 2)}\n`, "utf8");
    await rename(tempPath, this.catalogPath);
  }

  private async moveCorruptCatalogAside(): Promise<void> {
    const corruptPath = `${this.catalogPath}.corrupt`;
    await unlink(corruptPath).catch(() => undefined);
    await rename(this.catalogPath, corruptPath);
  }
}

export function createCatalogResolutionService(
  options: CatalogResolutionServiceOptions = {},
): CatalogResolutionService {
  const repository =
    options.repository ?? new FileBackedCatalogRepository(options.catalogPath ?? DEFAULT_LOCAL_CATALOG_PATH);
  const providers = options.providers ?? productionCandidateProviders();
  return {
    repository,
    productionProviders: providers,
    resolveCatalogRequirements: (input) =>
      resolveCatalogRequirements(input, repository, providers),
    resolveRecipeManifest: async (input) => {
      const now = input.now ?? new Date();
      const canonicalRequirements = canonicalRequirementsFromManifest(input.manifest);
      const broadLiveSearchBudget =
        input.broadLiveSearchBudget ?? calculateDefaultLiveSearchBudget(canonicalRequirements.length);
      const broadLiveSearchAttemptedRequirementIds = new Set(
        input.broadLiveSearchAttemptedRequirementIds ?? [],
      );
      const broadLiveSearchRemaining = Math.max(
        0,
        broadLiveSearchBudget - broadLiveSearchAttemptedRequirementIds.size,
      );
      const output = await resolveCatalogRequirements(
        {
          conversationId: input.conversationId,
          householdId: input.householdId ?? "local-household",
          manifestId: input.manifest.manifestId,
          store: storeIdentityFromSnapshot(input.store),
          fulfillmentMode: fulfillmentModeFromSnapshot(input.store),
          requirements: canonicalRequirements,
          userPreferences: { preferredBrands: [], avoidedBrands: [] },
          policy: {
            now: now.toISOString(),
            identityFreshMs: 30 * 24 * 60 * 60 * 1000,
            priceFreshMs: 30 * 60 * 1000,
            availabilityFreshMs: 30 * 60 * 1000,
            maximumLiveSearchRequirements: broadLiveSearchRemaining,
            allowEstimatedProposals: true,
            approvalRequiresFreshPrice: true,
            approvalRequiresFreshAvailability: true,
          },
        },
        repository,
        providers,
      );
      const browserWorkItems = browserWorkFromCatalogResolution(
        output.resolutions,
        canonicalRequirements,
        broadLiveSearchRemaining,
        {
          excludedBroadLiveSearchRequirementIds: broadLiveSearchAttemptedRequirementIds,
          targetedRevalidationAttemptedRequirementIds: new Set(
            input.targetedRevalidationAttemptedRequirementIds ?? [],
          ),
          targetedRevalidationFailedRequirementIds: new Set(
            input.targetedRevalidationFailedRequirementIds ?? [],
          ),
          targetedRevalidationContextUnconfirmedRequirementIds: new Set(
            input.targetedRevalidationContextUnconfirmedRequirementIds ?? [],
          ),
          targetedRevalidationContextBlockedRequirementIds: new Set(
            input.targetedRevalidationContextBlockedRequirementIds ?? [],
          ),
        },
      );
      const broadLiveSearchUsed = browserWorkItems.filter(
        (item) => item.workType === "live_search",
      ).length + broadLiveSearchAttemptedRequirementIds.size;
      const unresolvedRequirementIds = canonicalRequirements
        .map((requirement) => requirement.requirementId)
        .filter(
          (requirementId) =>
            !resolutionIsProposalReady(output.resolutions.find((entry) => entry.requirementId === requirementId)) &&
            !browserWorkItems.some((item) => item.requirementId === requirementId),
        );
      const timestamp = now.toISOString();
      return {
        manifestId: input.manifest.manifestId,
        catalogGeneration: 1,
        output,
        canonicalRequirements,
        browserWorkItems,
        broadLiveSearchBudget,
        broadLiveSearchUsed,
        broadLiveSearchRemaining: Math.max(
          0,
          broadLiveSearchBudget - broadLiveSearchAttemptedRequirementIds.size - browserWorkItems.filter((item) => item.workType === "live_search").length,
        ),
        unresolvedRequirementIds,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    },
    ingestBatchSearchOutput: (input, output) => ingestBatchSearchOutput(repository, input, output),
    ingestRevalidationOutput: (input, output) =>
      ingestRevalidationOutput(repository, input, output),
    ingestApprovedProposalSelections: (proposal, manifest, store) =>
      ingestApprovedProposalSelections(repository, proposal, manifest, store),
    ingestCartExecutionReport: (plan, report, manifest, store) =>
      ingestCartExecutionReport(repository, plan, report, manifest, store),
    exportSanitizedCatalog: () => repository.exportDiagnostics(),
    clearCatalog: async () => {
      if (repository instanceof FileBackedCatalogRepository) {
        await repository.clear();
      } else {
        await repository.importDiagnostics(emptyCatalogDiagnostics());
      }
    },
  };
}

export function createInMemoryCatalogResolutionService(
  options: Omit<CatalogResolutionServiceOptions, "repository"> & {
    repository?: CatalogRepository;
  } = {},
): CatalogResolutionService {
  return createCatalogResolutionService({
    ...options,
    repository: options.repository ?? new InMemoryCatalogRepository(),
  });
}

export function canonicalRequirementsFromManifest(
  manifest: RecipeManifestOutput,
): CanonicalProductRequirement[] {
  return manifest.ingredientRequirements
    .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
    .map(canonicalRequirementFromIngredient);
}

export function browserWorkFromCatalogResolution(
  resolutions: CatalogResolution[],
  requirements: CanonicalProductRequirement[],
  broadLiveSearchBudget: number,
  options: {
    excludedBroadLiveSearchRequirementIds?: ReadonlySet<string>;
    targetedRevalidationAttemptedRequirementIds?: ReadonlySet<string>;
    targetedRevalidationFailedRequirementIds?: ReadonlySet<string>;
    targetedRevalidationContextUnconfirmedRequirementIds?: ReadonlySet<string>;
    targetedRevalidationContextBlockedRequirementIds?: ReadonlySet<string>;
  } = {},
): CatalogBrowserWorkItem[] {
  const byRequirementId = new Map(requirements.map((requirement) => [requirement.requirementId, requirement]));
  const work: CatalogBrowserWorkItem[] = [];
  let broadLiveSearchCount = 0;
  const excludedBroadLiveSearchRequirementIds =
    options.excludedBroadLiveSearchRequirementIds ?? new Set<string>();
  const targetedRevalidationAttemptedRequirementIds =
    options.targetedRevalidationAttemptedRequirementIds ?? new Set<string>();
  const targetedRevalidationFailedRequirementIds =
    options.targetedRevalidationFailedRequirementIds ?? new Set<string>();
  const targetedRevalidationContextUnconfirmedRequirementIds =
    options.targetedRevalidationContextUnconfirmedRequirementIds ?? new Set<string>();
  const targetedRevalidationContextBlockedRequirementIds =
    options.targetedRevalidationContextBlockedRequirementIds ?? new Set<string>();
  for (const resolution of resolutions) {
    const requirement = byRequirementId.get(resolution.requirementId);
    if (!requirement) {
      continue;
    }
    if (resolution.selectedOffer && resolution.liveVerificationRequired) {
      if (targetedRevalidationContextBlockedRequirementIds.has(requirement.requirementId)) {
        continue;
      }
      if (targetedRevalidationContextUnconfirmedRequirementIds.has(requirement.requirementId)) {
        work.push({
          requirementId: requirement.requirementId,
          label: requirement.displayName,
          workType: "targeted_revalidation",
          reason: "refresh Walmart context and retry exact product",
          query: requirement.preferredSearchQuery ?? requirement.displayName,
          preferredPackageText: requirement.preferredPackageText ?? "",
          selectedCandidateId: resolution.selectedOffer.offerId,
          itemId: resolution.selectedOffer.retailerIdentity.itemId,
          canonicalProductUrl: resolution.selectedOffer.retailerIdentity.canonicalProductUrl,
        });
        continue;
      }
      if (targetedRevalidationFailedRequirementIds.has(requirement.requirementId)) {
        if (
          broadLiveSearchCount >= broadLiveSearchBudget ||
          excludedBroadLiveSearchRequirementIds.has(requirement.requirementId)
        ) {
          continue;
        }
        broadLiveSearchCount += 1;
        work.push({
          requirementId: requirement.requirementId,
          label: requirement.displayName,
          workType: "live_search",
          reason: "targeted revalidation did not confirm the known candidate",
          query: requirement.preferredSearchQuery ?? requirement.displayName,
          preferredPackageText: requirement.preferredPackageText ?? "",
          selectedCandidateId: null,
          itemId: null,
          canonicalProductUrl: null,
        });
        continue;
      }
      if (targetedRevalidationAttemptedRequirementIds.has(requirement.requirementId)) {
        continue;
      }
      work.push({
        requirementId: requirement.requirementId,
        label: requirement.displayName,
        workType: "targeted_revalidation",
        reason: resolution.freshness.availability !== "fresh"
          ? "refresh availability"
          : resolution.freshness.price !== "fresh"
            ? "refresh price"
            : "refresh exact product",
        query: requirement.preferredSearchQuery ?? requirement.displayName,
        preferredPackageText: requirement.preferredPackageText ?? "",
        selectedCandidateId: resolution.selectedOffer.offerId,
        itemId: resolution.selectedOffer.retailerIdentity.itemId,
        canonicalProductUrl: resolution.selectedOffer.retailerIdentity.canonicalProductUrl,
      });
      continue;
    }
    if (!resolution.selectedOffer || resolution.status !== "resolved") {
      if (
        broadLiveSearchCount >= broadLiveSearchBudget ||
        excludedBroadLiveSearchRequirementIds.has(requirement.requirementId)
      ) {
        continue;
      }
      broadLiveSearchCount += 1;
      work.push({
        requirementId: requirement.requirementId,
        label: requirement.displayName,
        workType: "live_search",
        reason: "catalog product identity unresolved",
        query: requirement.preferredSearchQuery ?? requirement.displayName,
        preferredPackageText: requirement.preferredPackageText ?? "",
        selectedCandidateId: null,
        itemId: null,
        canonicalProductUrl: null,
      });
    }
  }
  return work;
}

export function catalogCandidateToProductCandidate(resolution: CatalogResolution): ProductCandidate | null {
  const offer = resolution.selectedOffer;
  if (!offer) {
    return null;
  }
  return {
    candidateId: offer.offerId,
    itemId: offer.retailerIdentity.itemId,
    title: offer.title,
    brand: offer.brand,
    sizeText: offer.package.displayText,
    currentPrice: resolution.alternatives[0]?.storeObservation?.price ?? null,
    unitPriceText: null,
    rating: null,
    reviewCount: null,
    inStock: resolution.alternatives[0]?.storeObservation?.availability === "in_stock",
    fulfillmentText: resolution.alternatives[0]?.storeObservation?.availability ?? null,
    productUrl: offer.retailerIdentity.canonicalProductUrl,
    sponsored: offer.sponsored,
    addButtonVisible: false,
  };
}

async function ingestBatchSearchOutput(
  repository: CatalogRepository,
  input: BatchSearchWalmartProductsInput,
  output: BatchSearchWalmartProductsOutput,
): Promise<number> {
  const requestsById = new Map(input.requests.map((request) => [request.requestId, request]));
  let ingested = 0;
  for (const result of output.results) {
    const request = requestsById.get(result.requestId);
    if (!request?.recipeRequirement) {
      continue;
    }
    if (result.status === "already_satisfied") {
      const line = result.alreadySatisfiedBy ?? result.manifestCartCoverage?.matchedCartLines[0] ?? null;
      const packageEvidence = result.manifestCartCoverage?.parsedExistingPackageContents[0] ?? null;
      if (!line || !packageEvidence) {
        continue;
      }
      const observation = observationFromCartLine({
        line,
        requirement: request.recipeRequirement,
        store: storeIdentityFromOutput(output),
        fulfillmentMode: catalogFulfillmentMode(output.fulfillmentMode),
        source: "household_history",
        observedPackage: catalogPackageFromRecipePackage(
          packageEvidence,
          dimensionForUnit(request.recipeRequirement.remainingQuantity.unit),
        ),
      });
      if (!observation) {
        continue;
      }
      await repository.ingestVerifiedObservation(observation);
      ingested += 1;
      continue;
    }
    if (result.status !== "complete") {
      continue;
    }
    const candidate = result.candidates.find((entry) => !entry.sponsored && entry.itemId);
    if (!candidate?.itemId) {
      continue;
    }
    await repository.ingestVerifiedObservation({
      productFamily: productFamilyFromRequest(request.recipeRequirement),
      offer: retailerOfferFromCandidate(candidate, request.recipeRequirement, output),
      storeObservation: storeObservationFromCandidate(candidate, request.recipeRequirement, output),
      source: "live_walmart_search",
    });
    ingested += 1;
  }
  return ingested;
}

async function ingestRevalidationOutput(
  repository: CatalogRepository,
  _input: RevalidateWalmartCandidatesInput,
  output: RevalidateWalmartCandidatesOutput,
): Promise<number> {
  const existingOffers = new Map((await repository.getRetailerOffers()).map((offer) => [offer.offerId, offer]));
  let ingested = 0;
  for (const result of output.results) {
    if (
      (result.status !== "complete" &&
        result.status !== "unavailable" &&
        result.status !== "identity_verified_context_unconfirmed") ||
      !result.candidate
    ) {
      continue;
    }
    const existingOffer = existingOffers.get(result.candidate.candidateId);
    if (!existingOffer) {
      continue;
    }
    const observedAt = new Date().toISOString();
    const refreshedOffer: RetailerOffer = {
      ...existingOffer,
      title: result.candidate.title,
      brand: result.candidate.brand,
      package: {
        ...existingOffer.package,
        displayText: result.candidate.sizeText ?? existingOffer.package.displayText,
      },
      retailerIdentity: {
        ...existingOffer.retailerIdentity,
        itemId: result.candidate.itemId ?? existingOffer.retailerIdentity.itemId,
        productId: result.candidate.itemId ?? existingOffer.retailerIdentity.productId,
        canonicalProductUrl: result.candidate.productUrl,
      },
      lastVerifiedIdentityAt: observedAt,
      source: "known_candidate_revalidation",
      sponsored: false,
    };
    await repository.upsertRetailerOffer(refreshedOffer);
    ingested += 1;
    if (
      !result.contextConfirmed ||
      !result.observedStoreKey ||
      result.observedFulfillmentMode === "unknown" ||
      (result.status === "complete" && (!result.priceObserved || !result.availabilityObserved))
    ) {
      continue;
    }
    await repository.upsertStoreObservation({
      observationId: `obs:${result.candidate.candidateId}:${result.observedStoreKey}:${catalogFulfillmentMode(result.observedFulfillmentMode)}`,
      offerId: result.candidate.candidateId,
      store: { storeKey: result.observedStoreKey, visibleStoreId: null, label: null },
      fulfillmentMode: catalogFulfillmentMode(result.observedFulfillmentMode),
      price: result.candidate.currentPrice,
      availability: result.status === "complete" && result.candidate.inStock ? "in_stock" : "out_of_stock",
      observedPackage: refreshedOffer.package,
      observedAt,
      source: "known_candidate_revalidation",
      schemaVersion: CatalogSchemaVersion,
    });
  }
  return ingested;
}

async function ingestApprovedProposalSelections(
  repository: CatalogRepository,
  proposal: CartProposal,
  manifest: RecipeManifestOutput | null,
  store: WalmartStoreSnapshot | null,
): Promise<number> {
  if ((proposal.proposalMode ?? "direct") !== "recipe_manifest" || !manifest) {
    return 0;
  }
  const requirements = new Map(
    manifest.ingredientRequirements.map((requirement) => [requirement.requirementId, requirement]),
  );
  let ingested = 0;
  const observedAt = new Date().toISOString();
  const storeIdentity = storeIdentityFromSnapshot(proposal.expectedStore ?? store);
  const fulfillmentMode = fulfillmentModeFromSnapshot(proposal.expectedStore ?? store);
  for (const item of proposal.items) {
    if (!item.requirementId || !item.itemId || !item.sizeText) {
      continue;
    }
    const requirement = requirements.get(item.requirementId);
    if (!requirement) {
      continue;
    }
    const productFamily = productFamilyFromIngredientRequirement(requirement);
    const offer = retailerOfferFromProposalItem(item, requirement, productFamily, observedAt, "household_history");
    await repository.ingestVerifiedObservation({
      productFamily,
      offer,
      storeObservation: storeObservationForOffer({
        offerId: offer.offerId,
        store: storeIdentity,
        fulfillmentMode,
        price: item.unitPrice,
        availability: availabilityFromText(item.availability),
        observedPackage: offer.package,
        observedAt,
        source: "household_history",
      }),
      source: "household_history",
    });
    ingested += 1;
  }
  return ingested;
}

async function ingestCartExecutionReport(
  repository: CatalogRepository,
  plan: ApprovedCartPlan,
  report: CartExecutionReport,
  manifest: RecipeManifestOutput | null,
  store: WalmartStoreSnapshot | null,
): Promise<number> {
  if (!manifest || report.planId !== plan.planId || !["completed", "partial"].includes(report.status)) {
    return 0;
  }
  const requirements = new Map(
    manifest.ingredientRequirements.map((requirement) => [requirement.requirementId, requirement]),
  );
  const resultByRequestId = new Map(report.results.map((result) => [result.requestId, result]));
  let ingested = 0;
  const observedAt = new Date().toISOString();
  const storeIdentity = storeIdentityFromSnapshot(plan.expectedStore ?? store);
  const fulfillmentMode = fulfillmentModeFromSnapshot(plan.expectedStore ?? store);
  for (const item of plan.items) {
    const result = resultByRequestId.get(item.requestId);
    if (!result || !["added", "already_present"].includes(result.status) || !item.requirementId) {
      continue;
    }
    const requirement = requirements.get(item.requirementId);
    const line = report.finalCart?.items.find((entry) => cartLineMatchesApprovedPlanItem(entry, item)) ?? null;
    if (!requirement || !line || !item.itemId || !item.sizeText) {
      continue;
    }
    const productFamily = productFamilyFromIngredientRequirement(requirement);
    const offer = retailerOfferFromApprovedPlanItem(item, requirement, productFamily, observedAt, "household_history");
    await repository.ingestVerifiedObservation({
      productFamily,
      offer,
      storeObservation: storeObservationForOffer({
        offerId: offer.offerId,
        store: storeIdentity,
        fulfillmentMode,
        price: line.unitPrice ?? item.unitPrice,
        availability: "in_stock",
        observedPackage: offer.package,
        observedAt,
        source: "household_history",
      }),
      source: "household_history",
    });
    ingested += 1;
  }
  return ingested;
}

function canonicalRequirementFromIngredient(
  requirement: ConsolidatedIngredientRequirement,
): CanonicalProductRequirement {
  return {
    requirementId: requirement.requirementId,
    canonicalIngredientId: requirement.ingredientId,
    displayName: requirement.displayName,
    requiredForm: requirement.form ?? requirement.ingredientId,
    productCategory: requirement.dimension,
    compatibleDimensions: [requirement.dimension],
    quantityNeededText: requirement.remainingQuantityDisplay,
    preferredSearchQuery: requirement.preferredSearchQuery,
    preferredPackageText: requirement.preferredPackageText,
    required: requirement.required,
    brandConstraints: [],
    dietaryConstraints: [],
    substitutionAllowed: false,
    variableWeight: false,
  };
}

function productFamilyFromRequest(
  requirement: NonNullable<BatchSearchWalmartProductsInput["requests"][number]["recipeRequirement"]>,
): ProductFamily {
  return {
    productFamilyId: `family:${requirement.ingredientId}:${normalizeKey(requirement.displayName)}`,
    canonicalIngredientId: requirement.ingredientId,
    displayName: requirement.displayName,
    productCategory: dimensionForUnit(requirement.remainingQuantity.unit),
    requiredForm: requirement.form ?? requirement.ingredientId,
    compatiblePackageDimensions: [dimensionForUnit(requirement.remainingQuantity.unit)],
    compatibleBrandNames: [],
    substitutionGroup: null,
    dietaryTags: [],
  };
}

function productFamilyFromIngredientRequirement(
  requirement: ConsolidatedIngredientRequirement,
): ProductFamily {
  const dimension = dimensionForUnit(requirement.remainingQuantity.unit);
  return {
    productFamilyId: `family:${requirement.ingredientId}:${normalizeKey(requirement.displayName)}`,
    canonicalIngredientId: requirement.ingredientId,
    displayName: requirement.displayName,
    productCategory: dimension,
    requiredForm: requirement.form ?? requirement.ingredientId,
    compatiblePackageDimensions: [dimension],
    compatibleBrandNames: [],
    substitutionGroup: null,
    dietaryTags: [],
  };
}

function retailerOfferFromCandidate(
  candidate: ProductCandidate,
  requirement: NonNullable<BatchSearchWalmartProductsInput["requests"][number]["recipeRequirement"]>,
  output: BatchSearchWalmartProductsOutput,
): RetailerOffer {
  const family = productFamilyFromRequest(requirement);
  return {
    offerId: candidate.candidateId,
    retailerIdentity: {
      retailer: "walmart",
      itemId: candidate.itemId!,
      productId: candidate.itemId,
      canonicalProductUrl: candidate.productUrl,
    },
    title: candidate.title,
    brand: candidate.brand,
    package: {
      displayText: candidate.sizeText ?? "package",
      dimension: dimensionForUnit(requirement.remainingQuantity.unit),
      amount: null,
      unit: null,
      unitsPerPackage: 1,
      variableWeight: false,
    },
    compatibleProductFamilyIds: [family.productFamilyId],
    lastVerifiedIdentityAt: new Date().toISOString(),
    source: output.status === "complete" ? "live_walmart_search" : ("store_catalog" as CatalogSource),
    sponsored: candidate.sponsored,
  };
}

function storeObservationFromCandidate(
  candidate: ProductCandidate,
  requirement: NonNullable<BatchSearchWalmartProductsInput["requests"][number]["recipeRequirement"]>,
  output: BatchSearchWalmartProductsOutput,
): StoreOfferObservation {
  const storeKey = output.storeKey ?? "unknown-store";
  const fulfillmentMode = catalogFulfillmentMode(output.fulfillmentMode);
  return {
    observationId: `obs:${candidate.candidateId}:${storeKey}:${fulfillmentMode}`,
    offerId: candidate.candidateId,
    store: { storeKey, visibleStoreId: null, label: null },
    fulfillmentMode,
    price: candidate.currentPrice,
    availability: candidate.inStock ? "in_stock" : "out_of_stock",
    observedPackage: {
      displayText: candidate.sizeText ?? "package",
      dimension: dimensionForUnit(requirement.remainingQuantity.unit),
      amount: null,
      unit: null,
      unitsPerPackage: 1,
      variableWeight: false,
    },
    observedAt: new Date().toISOString(),
    source: "live_walmart_search",
    schemaVersion: CatalogSchemaVersion,
  };
}

function retailerOfferFromProposalItem(
  item: CartProposal["items"][number],
  requirement: ConsolidatedIngredientRequirement,
  family: ProductFamily,
  observedAt: string,
  source: CatalogSource,
): RetailerOffer {
  return {
    offerId: item.candidateId,
    retailerIdentity: {
      retailer: "walmart",
      itemId: item.itemId!,
      productId: item.itemId!,
      canonicalProductUrl: item.productUrl,
    },
    title: item.title,
    brand: item.brand ?? null,
    package: catalogPackageFromProposalItem(item, dimensionForUnit(requirement.remainingQuantity.unit)),
    compatibleProductFamilyIds: [family.productFamilyId],
    lastVerifiedIdentityAt: observedAt,
    source,
    sponsored: false,
  };
}

function retailerOfferFromApprovedPlanItem(
  item: ApprovedCartPlan["items"][number],
  requirement: ConsolidatedIngredientRequirement,
  family: ProductFamily,
  observedAt: string,
  source: CatalogSource,
): RetailerOffer {
  return {
    offerId: item.candidateId,
    retailerIdentity: {
      retailer: "walmart",
      itemId: item.itemId!,
      productId: item.itemId!,
      canonicalProductUrl: item.canonicalProductUrl,
    },
    title: item.title,
    brand: null,
    package: catalogPackageFromSizeText(item.sizeText ?? "package", dimensionForUnit(requirement.remainingQuantity.unit)),
    compatibleProductFamilyIds: [family.productFamilyId],
    lastVerifiedIdentityAt: observedAt,
    source,
    sponsored: false,
  };
}

function observationFromCartLine(input: {
  line: CartLine;
  requirement: NonNullable<BatchSearchWalmartProductsInput["requests"][number]["recipeRequirement"]>;
  store: StoreIdentity;
  fulfillmentMode: FulfillmentMode;
  source: CatalogSource;
  observedPackage: CatalogPackageDescriptor;
}): VerifiedCatalogObservation | null {
  if (!input.line.itemId || !input.line.productUrl) {
    return null;
  }
  const productFamily = productFamilyFromRequest(input.requirement);
  const offerId = `walmart:${input.line.itemId}`;
  const offer: RetailerOffer = {
    offerId,
    retailerIdentity: {
      retailer: "walmart",
      itemId: input.line.itemId,
      productId: input.line.itemId,
      canonicalProductUrl: input.line.productUrl,
    },
    title: input.line.title,
    brand: null,
    package: input.observedPackage,
    compatibleProductFamilyIds: [productFamily.productFamilyId],
    lastVerifiedIdentityAt: new Date().toISOString(),
    source: input.source,
    sponsored: false,
  };
  return {
    productFamily,
    offer,
    storeObservation: storeObservationForOffer({
      offerId,
      store: input.store,
      fulfillmentMode: input.fulfillmentMode,
      price: input.line.unitPrice,
      availability: input.line.quantity > 0 ? "in_stock" : "unknown",
      observedPackage: input.observedPackage,
      observedAt: offer.lastVerifiedIdentityAt ?? new Date().toISOString(),
      source: input.source,
    }),
    source: input.source,
  };
}

function storeObservationForOffer(input: {
  offerId: string;
  store: StoreIdentity;
  fulfillmentMode: FulfillmentMode;
  price: number | null | undefined;
  availability: "in_stock" | "out_of_stock" | "unknown";
  observedPackage: CatalogPackageDescriptor | null;
  observedAt: string;
  source: CatalogSource;
}): StoreOfferObservation {
  return {
    observationId: `obs:${input.offerId}:${input.store.storeKey}:${input.fulfillmentMode}`,
    offerId: input.offerId,
    store: input.store,
    fulfillmentMode: input.fulfillmentMode,
    price: input.price ?? null,
    availability: input.availability,
    observedPackage: input.observedPackage,
    observedAt: input.observedAt,
    source: input.source,
    schemaVersion: CatalogSchemaVersion,
  };
}

function catalogPackageFromProposalItem(
  item: CartProposal["items"][number],
  fallbackDimension: CatalogPackageDescriptor["dimension"],
): CatalogPackageDescriptor {
  if (item.packageContents) {
    return catalogPackageFromRecipePackage(item.packageContents, fallbackDimension);
  }
  return catalogPackageFromSizeText(item.sizeText ?? "package", fallbackDimension);
}

function catalogPackageFromRecipePackage(
  descriptor: NonNullable<CartProposal["items"][number]["packageContents"]>,
  fallbackDimension: CatalogPackageDescriptor["dimension"],
): CatalogPackageDescriptor {
  const total = descriptor.totalContents;
  return {
    displayText: descriptor.displayText,
    dimension: dimensionForUnit(total.unit) === "unknown" ? fallbackDimension : dimensionForUnit(total.unit),
    amount: total.value,
    unit: total.unit,
    unitsPerPackage: descriptor.unitsPerPackage,
    variableWeight: descriptor.variableWeight,
  };
}

function catalogPackageFromSizeText(
  sizeText: string,
  fallbackDimension: CatalogPackageDescriptor["dimension"],
): CatalogPackageDescriptor {
  return {
    displayText: sizeText,
    dimension: fallbackDimension,
    amount: null,
    unit: null,
    unitsPerPackage: 1,
    variableWeight: false,
  };
}

function availabilityFromText(value: string | null | undefined): "in_stock" | "out_of_stock" | "unknown" {
  if (!value) {
    return "unknown";
  }
  return /out of stock|unavailable/i.test(value) ? "out_of_stock" : "in_stock";
}

function cartLineMatchesApprovedPlanItem(
  line: CartLine,
  item: ApprovedCartPlan["items"][number],
): boolean {
  return Boolean(
    (item.itemId && line.itemId === item.itemId) ||
      (line.productUrl && line.productUrl === item.canonicalProductUrl),
  );
}

function storeIdentityFromOutput(output: BatchSearchWalmartProductsOutput): StoreIdentity {
  return {
    storeKey: output.storeKey ?? "unknown-store",
    visibleStoreId: null,
    label: null,
  };
}

function storeIdentityFromSnapshot(snapshot: WalmartStoreSnapshot | null): StoreIdentity {
  return {
    storeKey: snapshot?.normalizedStoreKey ?? "unknown-store",
    visibleStoreId: snapshot?.visibleStoreId ?? null,
    label: snapshot?.selectedStoreText ?? null,
  };
}

function fulfillmentModeFromSnapshot(snapshot: WalmartStoreSnapshot | null): FulfillmentMode {
  const mode = snapshot?.fulfillmentMode;
  return mode === "pickup" || mode === "delivery" || mode === "shipping" ? mode : "unknown";
}

function catalogFulfillmentMode(value: string | null | undefined): FulfillmentMode {
  return value === "pickup" || value === "delivery" || value === "shipping" ? value : "unknown";
}

function resolutionIsProposalReady(resolution: CatalogResolution | undefined): boolean {
  return Boolean(resolution?.selectedOffer && !resolution.liveVerificationRequired);
}

function dimensionForUnit(unit: string): "mass" | "volume" | "count" | "unknown" {
  if (["milligram", "gram", "kilogram", "ounce", "pound"].includes(unit)) {
    return "mass";
  }
  if (
    [
      "milliliter",
      "liter",
      "teaspoon",
      "tablespoon",
      "fluid_ounce",
      "cup",
      "pint",
      "quart",
      "gallon",
    ].includes(unit)
  ) {
    return "volume";
  }
  if (["each", "dozen"].includes(unit)) {
    return "count";
  }
  return "unknown";
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function emptyCatalogDiagnostics(): SanitizedCatalogDiagnostics {
  return {
    schemaVersion: CatalogSchemaVersion,
    productFamilies: [],
    retailerOffers: [],
    storeObservations: [],
    exportedAt: new Date(0).toISOString(),
  };
}
