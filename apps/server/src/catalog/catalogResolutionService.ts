import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type {
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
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
      const broadLiveSearchBudget = calculateDefaultLiveSearchBudget(canonicalRequirements.length);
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
            priceFreshMs: 24 * 60 * 60 * 1000,
            availabilityFreshMs: 6 * 60 * 60 * 1000,
            maximumLiveSearchRequirements: broadLiveSearchBudget,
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
        broadLiveSearchBudget,
      );
      const broadLiveSearchUsed = browserWorkItems.filter(
        (item) => item.workType === "live_search",
      ).length;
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
        unresolvedRequirementIds,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    },
    ingestBatchSearchOutput: (input, output) => ingestBatchSearchOutput(repository, input, output),
    ingestRevalidationOutput: (input, output) =>
      ingestRevalidationOutput(repository, input, output),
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
): CatalogBrowserWorkItem[] {
  const byRequirementId = new Map(requirements.map((requirement) => [requirement.requirementId, requirement]));
  const work: CatalogBrowserWorkItem[] = [];
  let broadLiveSearchCount = 0;
  for (const resolution of resolutions) {
    const requirement = byRequirementId.get(resolution.requirementId);
    if (!requirement) {
      continue;
    }
    if (resolution.selectedOffer && resolution.liveVerificationRequired) {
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
      if (broadLiveSearchCount >= broadLiveSearchBudget) {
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
    if (result.status !== "complete") {
      continue;
    }
    const request = requestsById.get(result.requestId);
    if (!request?.recipeRequirement) {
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
    if ((result.status !== "complete" && result.status !== "unavailable") || !result.candidate) {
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
    await repository.upsertStoreObservation({
      observationId: `obs:${result.candidate.candidateId}:${output.storeKey ?? "unknown-store"}:${catalogFulfillmentMode(output.fulfillmentMode)}`,
      offerId: result.candidate.candidateId,
      store: { storeKey: output.storeKey ?? "unknown-store", visibleStoreId: null, label: null },
      fulfillmentMode: catalogFulfillmentMode(output.fulfillmentMode),
      price: result.candidate.currentPrice,
      availability: result.status === "complete" && result.candidate.inStock ? "in_stock" : "out_of_stock",
      observedPackage: refreshedOffer.package,
      observedAt,
      source: "known_candidate_revalidation",
      schemaVersion: CatalogSchemaVersion,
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
