import { z } from "zod";

export const CatalogSchemaVersion = "catalog-core.v1";

export const RetailerSchema = z.enum(["walmart", "unknown"]);
export const FulfillmentModeSchema = z.enum(["pickup", "delivery", "shipping", "unknown"]);
export const QuantityDimensionSchema = z.enum(["mass", "volume", "count", "unknown"]);
export const CatalogConfidenceSchema = z.enum(["high", "medium", "low"]);
export const CatalogSourceSchema = z.enum([
  "household_history",
  "store_catalog",
  "global_catalog",
  "known_candidate_revalidation",
  "live_walmart_search",
  "estimated",
  "unresolved",
]);
export const CatalogFreshnessStatusSchema = z.enum(["fresh", "stale", "missing", "unknown"]);
export const ProposalConfidenceStateSchema = z.enum([
  "verified_live",
  "recently_observed",
  "known_product_price_stale",
  "estimated_catalog_match",
  "unresolved",
]);
export const CatalogResolutionStatusSchema = z.enum([
  "resolved",
  "estimated",
  "unresolved",
  "blocked",
]);
export const CatalogProposalStatusSchema = z.enum([
  "complete",
  "complete_with_estimates",
  "incomplete_review_required",
  "blocked",
]);
export const VerificationRequirementSchema = z.enum([
  "identity",
  "price",
  "availability",
  "store",
  "package",
  "live_search",
]);

export type Retailer = z.infer<typeof RetailerSchema>;
export type FulfillmentMode = z.infer<typeof FulfillmentModeSchema>;
export type CatalogConfidence = z.infer<typeof CatalogConfidenceSchema>;
export type CatalogSource = z.infer<typeof CatalogSourceSchema>;
export type CatalogFreshnessStatus = z.infer<typeof CatalogFreshnessStatusSchema>;
export type ProposalConfidenceState = z.infer<typeof ProposalConfidenceStateSchema>;
export type CatalogResolutionStatus = z.infer<typeof CatalogResolutionStatusSchema>;
export type CatalogProposalStatus = z.infer<typeof CatalogProposalStatusSchema>;
export type VerificationRequirement = z.infer<typeof VerificationRequirementSchema>;

export const PackageDescriptorSchema = z
  .object({
    displayText: z.string().min(1),
    dimension: QuantityDimensionSchema,
    amount: z.number().finite().positive().nullable(),
    unit: z.string().min(1).nullable(),
    unitsPerPackage: z.number().int().positive().default(1),
    variableWeight: z.boolean().default(false),
  })
  .strict();
export type PackageDescriptor = z.infer<typeof PackageDescriptorSchema>;

export const CanonicalProductRequirementSchema = z
  .object({
    requirementId: z.string().min(1),
    canonicalIngredientId: z.string().min(1),
    displayName: z.string().min(1),
    requiredForm: z.string().min(1),
    productCategory: z.string().min(1),
    compatibleDimensions: z.array(QuantityDimensionSchema).min(1),
    quantityNeededText: z.string().min(1),
    preferredSearchQuery: z.string().min(1).optional(),
    preferredPackageText: z.string().optional(),
    required: z.boolean().default(true),
    brandConstraints: z.array(z.string().min(1)).default([]),
    dietaryConstraints: z.array(z.string().min(1)).default([]),
    substitutionAllowed: z.boolean().default(false),
    variableWeight: z.boolean().default(false),
  })
  .strict();
export type CanonicalProductRequirement = z.infer<typeof CanonicalProductRequirementSchema>;

export const ProductFamilySchema = z
  .object({
    productFamilyId: z.string().min(1),
    canonicalIngredientId: z.string().min(1),
    displayName: z.string().min(1),
    productCategory: z.string().min(1),
    requiredForm: z.string().min(1),
    compatiblePackageDimensions: z.array(QuantityDimensionSchema).min(1),
    compatibleBrandNames: z.array(z.string().min(1)).default([]),
    substitutionGroup: z.string().nullable().default(null),
    dietaryTags: z.array(z.string().min(1)).default([]),
  })
  .strict();
export type ProductFamily = z.infer<typeof ProductFamilySchema>;

export const RetailerProductIdentitySchema = z
  .object({
    retailer: RetailerSchema,
    itemId: z.string().min(1),
    productId: z.string().min(1).nullable().default(null),
    canonicalProductUrl: z.string().url(),
  })
  .strict();
export type RetailerProductIdentity = z.infer<typeof RetailerProductIdentitySchema>;

export const RetailerOfferSchema = z
  .object({
    offerId: z.string().min(1),
    retailerIdentity: RetailerProductIdentitySchema,
    title: z.string().min(1),
    brand: z.string().min(1).nullable(),
    package: PackageDescriptorSchema,
    compatibleProductFamilyIds: z.array(z.string().min(1)).min(1),
    lastVerifiedIdentityAt: z.string().datetime().nullable(),
    source: CatalogSourceSchema,
    sponsored: z.boolean().default(false),
  })
  .strict();
export type RetailerOffer = z.infer<typeof RetailerOfferSchema>;

export const StoreIdentitySchema = z
  .object({
    storeKey: z.string().min(1),
    visibleStoreId: z.string().nullable().default(null),
    label: z.string().nullable().default(null),
  })
  .strict();
export type StoreIdentity = z.infer<typeof StoreIdentitySchema>;

export const StoreOfferObservationSchema = z
  .object({
    observationId: z.string().min(1),
    offerId: z.string().min(1),
    store: StoreIdentitySchema,
    fulfillmentMode: FulfillmentModeSchema,
    price: z.number().finite().nonnegative().nullable(),
    availability: z.enum(["in_stock", "out_of_stock", "unknown"]),
    observedPackage: PackageDescriptorSchema.nullable(),
    observedAt: z.string().datetime(),
    source: CatalogSourceSchema,
    schemaVersion: z.string().min(1),
  })
  .strict();
export type StoreOfferObservation = z.infer<typeof StoreOfferObservationSchema>;

export const CandidateObservationSchema = z
  .object({
    requirementId: z.string().min(1),
    offerId: z.string().min(1),
    source: CatalogSourceSchema,
    confidence: CatalogConfidenceSchema,
    observedAt: z.string().datetime(),
    diagnostics: z.array(z.string()).default([]),
  })
  .strict();
export type CandidateObservation = z.infer<typeof CandidateObservationSchema>;

export const CatalogCandidateSchema = z
  .object({
    requirementId: z.string().min(1),
    productFamily: ProductFamilySchema,
    offer: RetailerOfferSchema,
    storeObservation: StoreOfferObservationSchema.nullable(),
    source: CatalogSourceSchema,
    confidence: CatalogConfidenceSchema,
    verificationRequired: z.array(VerificationRequirementSchema).default([]),
    diagnostics: z.array(z.string()).default([]),
    elapsedMs: z.number().finite().nonnegative().default(0),
  })
  .strict();
export type CatalogCandidate = z.infer<typeof CatalogCandidateSchema>;

export const CatalogFreshnessSchema = z
  .object({
    identity: CatalogFreshnessStatusSchema,
    price: CatalogFreshnessStatusSchema,
    availability: CatalogFreshnessStatusSchema,
    store: CatalogFreshnessStatusSchema,
    package: CatalogFreshnessStatusSchema,
  })
  .strict();
export type CatalogFreshness = z.infer<typeof CatalogFreshnessSchema>;

export const CatalogResolutionPolicySchema = z
  .object({
    now: z.string().datetime(),
    identityFreshMs: z.number().int().positive().default(30 * 24 * 60 * 60 * 1000),
    priceFreshMs: z.number().int().positive().default(30 * 60 * 1000),
    availabilityFreshMs: z.number().int().positive().default(30 * 60 * 1000),
    maximumLiveSearchRequirements: z.number().int().nonnegative(),
    allowEstimatedProposals: z.boolean().default(true),
    approvalRequiresFreshPrice: z.boolean().default(true),
    approvalRequiresFreshAvailability: z.boolean().default(true),
  })
  .strict();
export type CatalogResolutionPolicy = z.infer<typeof CatalogResolutionPolicySchema>;

export const CatalogResolutionSchema = z
  .object({
    requirementId: z.string().min(1),
    status: CatalogResolutionStatusSchema,
    proposalState: ProposalConfidenceStateSchema,
    productFamily: ProductFamilySchema.nullable(),
    selectedOffer: RetailerOfferSchema.nullable(),
    alternatives: z.array(CatalogCandidateSchema).default([]),
    source: CatalogSourceSchema,
    confidence: CatalogConfidenceSchema,
    freshness: CatalogFreshnessSchema,
    liveVerificationRequired: z.boolean(),
    liveSearchRequired: z.boolean(),
    unresolvedReason: z.string().nullable(),
    diagnostics: z.array(z.string()).default([]),
    elapsedMs: z.number().finite().nonnegative(),
  })
  .strict();
export type CatalogResolution = z.infer<typeof CatalogResolutionSchema>;

export const CatalogResolutionSummarySchema = z
  .object({
    totalRequirements: z.number().int().nonnegative(),
    catalogHits: z.number().int().nonnegative(),
    householdHistoryHits: z.number().int().nonnegative(),
    storeCatalogHits: z.number().int().nonnegative(),
    globalCatalogHits: z.number().int().nonnegative(),
    revalidations: z.number().int().nonnegative(),
    liveSearches: z.number().int().nonnegative(),
    unresolved: z.number().int().nonnegative(),
    liveSearchBudgetUsed: z.number().int().nonnegative(),
    liveSearchBudget: z.number().int().nonnegative(),
    proposalConfidenceDistribution: z.record(ProposalConfidenceStateSchema, z.number().int().nonnegative()),
    sourceCounts: z.record(CatalogSourceSchema, z.number().int().nonnegative()),
  })
  .strict();
export type CatalogResolutionSummary = z.infer<typeof CatalogResolutionSummarySchema>;

export const ResolveCatalogRequirementsInputSchema = z
  .object({
    conversationId: z.string().min(1),
    householdId: z.string().min(1),
    manifestId: z.string().min(1),
    store: StoreIdentitySchema,
    fulfillmentMode: FulfillmentModeSchema,
    requirements: z.array(CanonicalProductRequirementSchema).min(1),
    userPreferences: z
      .object({
        preferredBrands: z.array(z.string().min(1)).default([]),
        avoidedBrands: z.array(z.string().min(1)).default([]),
      })
      .strict()
      .default({ preferredBrands: [], avoidedBrands: [] }),
    policy: CatalogResolutionPolicySchema,
  })
  .strict();
export type ResolveCatalogRequirementsInput = z.infer<typeof ResolveCatalogRequirementsInputSchema>;

export const ResolveCatalogRequirementsOutputSchema = z
  .object({
    conversationId: z.string().min(1),
    householdId: z.string().min(1),
    manifestId: z.string().min(1),
    status: CatalogProposalStatusSchema,
    resolutions: z.array(CatalogResolutionSchema),
    summary: CatalogResolutionSummarySchema,
    zeroWriteActions: z.literal(true),
    checkoutInvoked: z.literal(false),
    elapsedMs: z.number().finite().nonnegative(),
  })
  .strict();
export type ResolveCatalogRequirementsOutput = z.infer<typeof ResolveCatalogRequirementsOutputSchema>;

export interface CatalogRepository {
  getProductFamilies(): Promise<ProductFamily[]>;
  getRetailerOffers(): Promise<RetailerOffer[]>;
  getStoreObservations(store: StoreIdentity, fulfillmentMode: FulfillmentMode): Promise<StoreOfferObservation[]>;
  upsertProductFamily(family: ProductFamily): Promise<void>;
  upsertRetailerOffer(offer: RetailerOffer): Promise<void>;
  upsertStoreObservation(observation: StoreOfferObservation): Promise<void>;
  ingestVerifiedObservation(observation: VerifiedCatalogObservation): Promise<void>;
  exportDiagnostics(): Promise<SanitizedCatalogDiagnostics>;
  importDiagnostics(diagnostics: SanitizedCatalogDiagnostics): Promise<void>;
}

export interface VerifiedCatalogObservation {
  productFamily: ProductFamily;
  offer: RetailerOffer;
  storeObservation?: StoreOfferObservation | null;
  source: CatalogSource;
}

export interface SanitizedCatalogDiagnostics {
  schemaVersion: string;
  productFamilies: ProductFamily[];
  retailerOffers: RetailerOffer[];
  storeObservations: StoreOfferObservation[];
  exportedAt: string;
}

export const SanitizedCatalogDiagnosticsSchema = z
  .object({
    schemaVersion: z.string().min(1),
    productFamilies: z.array(ProductFamilySchema),
    retailerOffers: z.array(RetailerOfferSchema),
    storeObservations: z.array(StoreOfferObservationSchema),
    exportedAt: z.string().datetime(),
  })
  .strict();

export class InMemoryCatalogRepository implements CatalogRepository {
  private readonly productFamilies = new Map<string, ProductFamily>();
  private readonly retailerOffers = new Map<string, RetailerOffer>();
  private readonly storeObservations = new Map<string, StoreOfferObservation>();

  constructor(seed: Partial<SanitizedCatalogDiagnostics> = {}) {
    for (const family of seed.productFamilies ?? []) {
      this.productFamilies.set(family.productFamilyId, ProductFamilySchema.parse(family));
    }
    for (const offer of seed.retailerOffers ?? []) {
      if (!offer.sponsored) {
        this.retailerOffers.set(offer.offerId, RetailerOfferSchema.parse(offer));
      }
    }
    for (const observation of seed.storeObservations ?? []) {
      this.storeObservations.set(observation.observationId, StoreOfferObservationSchema.parse(observation));
    }
  }

  async getProductFamilies(): Promise<ProductFamily[]> {
    return [...this.productFamilies.values()].sort(byId((family) => family.productFamilyId));
  }

  async getRetailerOffers(): Promise<RetailerOffer[]> {
    return [...this.retailerOffers.values()].sort(byId((offer) => offer.offerId));
  }

  async getStoreObservations(
    store: StoreIdentity,
    fulfillmentMode: FulfillmentMode,
  ): Promise<StoreOfferObservation[]> {
    return [...this.storeObservations.values()]
      .filter(
        (observation) =>
          observation.store.storeKey === store.storeKey &&
          observation.fulfillmentMode === fulfillmentMode,
      )
      .sort(byId((observation) => observation.observationId));
  }

  async upsertProductFamily(family: ProductFamily): Promise<void> {
    this.productFamilies.set(family.productFamilyId, ProductFamilySchema.parse(family));
  }

  async upsertRetailerOffer(offer: RetailerOffer): Promise<void> {
    const parsed = RetailerOfferSchema.parse(offer);
    if (parsed.sponsored) {
      return;
    }
    this.retailerOffers.set(parsed.offerId, parsed);
  }

  async upsertStoreObservation(observation: StoreOfferObservation): Promise<void> {
    this.storeObservations.set(observation.observationId, StoreOfferObservationSchema.parse(observation));
  }

  async ingestVerifiedObservation(observation: VerifiedCatalogObservation): Promise<void> {
    await this.upsertProductFamily(observation.productFamily);
    await this.upsertRetailerOffer({ ...observation.offer, source: observation.source });
    if (observation.storeObservation) {
      await this.upsertStoreObservation({ ...observation.storeObservation, source: observation.source });
    }
  }

  async exportDiagnostics(): Promise<SanitizedCatalogDiagnostics> {
    return {
      schemaVersion: CatalogSchemaVersion,
      productFamilies: await this.getProductFamilies(),
      retailerOffers: await this.getRetailerOffers(),
      storeObservations: [...this.storeObservations.values()].sort(byId((entry) => entry.observationId)),
      exportedAt: new Date(0).toISOString(),
    };
  }

  async importDiagnostics(diagnostics: SanitizedCatalogDiagnostics): Promise<void> {
    for (const family of diagnostics.productFamilies) {
      await this.upsertProductFamily(family);
    }
    for (const offer of diagnostics.retailerOffers) {
      await this.upsertRetailerOffer(offer);
    }
    for (const observation of diagnostics.storeObservations) {
      await this.upsertStoreObservation(observation);
    }
  }
}

export class LocalDevelopmentCatalogRepository extends InMemoryCatalogRepository {
  readonly storageLabel = "smartcart-local-development-catalog";
}

export interface CandidateProviderResult {
  providerName: string;
  source: CatalogSource;
  candidates: CatalogCandidate[];
  confidence: CatalogConfidence;
  freshness: CatalogFreshness;
  verificationRequirements: VerificationRequirement[];
  diagnostics: string[];
  elapsedMs: number;
}

export interface CandidateProviderContext {
  repository: CatalogRepository;
  input: ResolveCatalogRequirementsInput;
  liveSearchBudgetRemaining: number;
  liveSearchSpentRequirementIds: Set<string>;
  knownCandidatesByRequirementId?: Map<string, CatalogCandidate[]>;
}

export interface CandidateProvider {
  readonly name: string;
  readonly source: CatalogSource;
  resolve(
    requirement: CanonicalProductRequirement,
    context: CandidateProviderContext,
  ): Promise<CandidateProviderResult>;
}

export class HouseholdHistoryProvider implements CandidateProvider {
  readonly name = "HouseholdHistoryProvider";
  readonly source = "household_history" as const;

  async resolve(
    requirement: CanonicalProductRequirement,
    context: CandidateProviderContext,
  ): Promise<CandidateProviderResult> {
    const candidates = await catalogCandidatesForRequirement(requirement, context, this.source);
    return providerResult(this.name, this.source, candidates.filter((candidate) => candidate.confidence === "high"));
  }
}

export class StoreCatalogProvider implements CandidateProvider {
  readonly name = "StoreCatalogProvider";
  readonly source = "store_catalog" as const;

  async resolve(
    requirement: CanonicalProductRequirement,
    context: CandidateProviderContext,
  ): Promise<CandidateProviderResult> {
    return providerResult(this.name, this.source, await catalogCandidatesForRequirement(requirement, context, this.source));
  }
}

export class GlobalCatalogProvider implements CandidateProvider {
  readonly name = "GlobalCatalogProvider";
  readonly source = "global_catalog" as const;

  async resolve(
    requirement: CanonicalProductRequirement,
    context: CandidateProviderContext,
  ): Promise<CandidateProviderResult> {
    const candidates = await catalogCandidatesForRequirement(requirement, context, this.source);
    return providerResult(
      this.name,
      this.source,
      candidates.map((candidate) => ({
        ...candidate,
        storeObservation: null,
        verificationRequired: uniqueVerificationRequirements([
          ...candidate.verificationRequired,
          "price",
          "availability",
        ]),
      })),
    );
  }
}

export class KnownCandidateRevalidationProvider implements CandidateProvider {
  readonly name = "KnownCandidateRevalidationProvider";
  readonly source = "known_candidate_revalidation" as const;

  async resolve(
    requirement: CanonicalProductRequirement,
    context: CandidateProviderContext,
  ): Promise<CandidateProviderResult> {
    const known = context.knownCandidatesByRequirementId?.get(requirement.requirementId) ?? [];
    const stale = known.filter((candidate) => candidate.verificationRequired.length > 0);
    return providerResult(
      this.name,
      this.source,
      stale.map((candidate) => ({
        ...candidate,
        source: this.source,
        confidence: candidate.confidence === "low" ? "medium" : candidate.confidence,
        diagnostics: [...candidate.diagnostics, "known identity selected for targeted revalidation"],
      })),
    );
  }
}

export class SyntheticLiveWalmartSearchProvider implements CandidateProvider {
  readonly name = "SyntheticLiveWalmartSearchProvider";
  readonly source = "live_walmart_search" as const;

  async resolve(
    requirement: CanonicalProductRequirement,
    context: CandidateProviderContext,
  ): Promise<CandidateProviderResult> {
    if (!shouldSpendLiveSearch(requirement, context)) {
      return providerResult(this.name, this.source, [], ["live search budget not spent"]);
    }
    context.liveSearchSpentRequirementIds.add(requirement.requirementId);
    const family = productFamilyFromRequirement(requirement);
    const offer = syntheticLiveOffer(requirement, family, context.input.policy.now);
    const observation = syntheticObservation(offer, context.input.store, context.input.fulfillmentMode, context.input.policy.now);
    return providerResult(this.name, this.source, [
      candidateFor(requirement, family, offer, observation, this.source, "medium", []),
    ]);
  }
}

/**
 * Compatibility alias for older tests. Production code must use
 * productionCandidateProviders() and route live discovery through browser work.
 */
export class LiveWalmartSearchProvider extends SyntheticLiveWalmartSearchProvider {}

export function defaultCandidateProviders(): CandidateProvider[] {
  return [
    new HouseholdHistoryProvider(),
    new StoreCatalogProvider(),
    new GlobalCatalogProvider(),
    new KnownCandidateRevalidationProvider(),
    new SyntheticLiveWalmartSearchProvider(),
  ];
}

export function productionCandidateProviders(): CandidateProvider[] {
  return [
    new HouseholdHistoryProvider(),
    new StoreCatalogProvider(),
    new GlobalCatalogProvider(),
    new KnownCandidateRevalidationProvider(),
  ];
}

export async function resolveCatalogRequirements(
  input: ResolveCatalogRequirementsInput,
  repository: CatalogRepository,
  providers: CandidateProvider[] = defaultCandidateProviders(),
): Promise<ResolveCatalogRequirementsOutput> {
  const parsed = ResolveCatalogRequirementsInputSchema.parse(input);
  const startedAt = Date.now();
  const liveSearchSpentRequirementIds = new Set<string>();
  const knownCandidatesByRequirementId = new Map<string, CatalogCandidate[]>();
  const resolutions: CatalogResolution[] = [];

  for (const requirement of parsed.requirements) {
    let selected: CatalogCandidate | null = null;
    const providerDiagnostics: string[] = [];
    for (const provider of providers) {
      const result = await provider.resolve(requirement, {
        repository,
        input: parsed,
        liveSearchBudgetRemaining:
          parsed.policy.maximumLiveSearchRequirements - liveSearchSpentRequirementIds.size,
        liveSearchSpentRequirementIds,
        knownCandidatesByRequirementId,
      });
      providerDiagnostics.push(...result.diagnostics);
      if (result.candidates.length > 0) {
        const nextSelected = rankCandidates(result.candidates, parsed.userPreferences)[0] ?? null;
        if (nextSelected) {
          if (provider.source !== "known_candidate_revalidation") {
            const existingKnown = knownCandidatesByRequirementId.get(requirement.requirementId) ?? [];
            const existingHasStoreObservation = existingKnown.some((candidate) => candidate.storeObservation);
            if (provider.source !== "global_catalog" || !existingHasStoreObservation) {
              knownCandidatesByRequirementId.set(requirement.requirementId, result.candidates);
            }
          }
          const replacedSelection = shouldReplaceSelectedCandidate(selected, nextSelected);
          if (replacedSelection) {
            selected = nextSelected;
          }
          if (
            replacedSelection &&
            (nextSelected.verificationRequired.length === 0 ||
              provider.source === "live_walmart_search" ||
              provider.source === "known_candidate_revalidation")
          ) {
            break;
          }
        }
      }
    }
    resolutions.push(resolutionFromCandidate(requirement, selected, parsed, providerDiagnostics));
  }

  const summary = summarizeResolutions(resolutions, parsed.policy.maximumLiveSearchRequirements);
  return {
    conversationId: parsed.conversationId,
    householdId: parsed.householdId,
    manifestId: parsed.manifestId,
    status: proposalStatusFromResolutions(resolutions),
    resolutions,
    summary,
    zeroWriteActions: true,
    checkoutInvoked: false,
    elapsedMs: Math.max(0, Date.now() - startedAt),
  };
}

export async function orchestrateCatalogFirstManifest(
  input: ResolveCatalogRequirementsInput,
  repository: CatalogRepository,
  providers: CandidateProvider[] = defaultCandidateProviders(),
): Promise<ResolveCatalogRequirementsOutput> {
  return resolveCatalogRequirements(input, repository, providers);
}

export function calculateDefaultLiveSearchBudget(totalRequirements: number): number {
  return Math.max(10, Math.ceil(totalRequirements * 0.2));
}

export function makeCatalogBenchmarkRequirements(count: number): CanonicalProductRequirement[] {
  return Array.from({ length: count }, (_entry, index) => ({
    requirementId: `req-${String(index).padStart(2, "0")}`,
    canonicalIngredientId: `ingredient-${String(index).padStart(2, "0")}`,
    displayName: `Ingredient ${index}`,
    requiredForm: index % 11 === 0 ? "exact_brand" : index % 7 === 0 ? "ambiguous" : "standard",
    productCategory: "grocery",
    compatibleDimensions: ["count"],
    quantityNeededText: "1 package",
    preferredSearchQuery: `Ingredient ${index}`,
    preferredPackageText: "standard package",
    required: true,
    brandConstraints: index % 13 === 0 ? ["Great Value"] : [],
    dietaryConstraints: index % 17 === 0 ? ["vegetarian"] : [],
    substitutionAllowed: index % 7 !== 0,
    variableWeight: index % 19 === 0,
  }));
}

export function seedCatalogForRequirements(
  requirements: CanonicalProductRequirement[],
  options: {
    warmPercent: number;
    now: string;
    stalePriceRequirementIds?: Set<string>;
    unavailableRequirementIds?: Set<string>;
  },
): SanitizedCatalogDiagnostics {
  const warmCount = Math.floor(requirements.length * options.warmPercent);
  const productFamilies: ProductFamily[] = [];
  const retailerOffers: RetailerOffer[] = [];
  const storeObservations: StoreOfferObservation[] = [];
  const staleAt = new Date(Date.parse(options.now) - 72 * 60 * 60 * 1000).toISOString();
  for (const requirement of requirements.slice(0, warmCount)) {
    const family = productFamilyFromRequirement(requirement);
    const offer = syntheticLiveOffer(requirement, family, options.now);
    productFamilies.push(family);
    retailerOffers.push({ ...offer, source: "global_catalog" });
    storeObservations.push({
      ...syntheticObservation(
        offer,
        { storeKey: "mesa", visibleStoreId: "1234", label: "Mesa Supercenter" },
        "pickup",
        options.stalePriceRequirementIds?.has(requirement.requirementId) ? staleAt : options.now,
      ),
      availability: options.unavailableRequirementIds?.has(requirement.requirementId)
        ? "out_of_stock"
        : "in_stock",
      source: "store_catalog",
    });
  }
  return {
    schemaVersion: CatalogSchemaVersion,
    productFamilies,
    retailerOffers,
    storeObservations,
    exportedAt: options.now,
  };
}

async function catalogCandidatesForRequirement(
  requirement: CanonicalProductRequirement,
  context: CandidateProviderContext,
  source: CatalogSource,
): Promise<CatalogCandidate[]> {
  const families = (await context.repository.getProductFamilies()).filter((family) =>
    familyMatchesRequirement(family, requirement),
  );
  const offers = await context.repository.getRetailerOffers();
  const observations = await context.repository.getStoreObservations(
    context.input.store,
    context.input.fulfillmentMode,
  );
  const observationByOfferId = new Map(observations.map((observation) => [observation.offerId, observation]));
  return families.flatMap((family) =>
    offers
      .filter(
        (offer) =>
          !offer.sponsored &&
          offer.compatibleProductFamilyIds.includes(family.productFamilyId) &&
          offerMatchesRequirement(offer, requirement),
      )
      .map((offer) => {
        const observation = observationByOfferId.get(offer.offerId) ?? null;
        const freshness = freshnessFor(offer, observation, context.input.policy, context.input.store);
        const verificationRequired = verificationForFreshness(freshness);
        return candidateFor(
          requirement,
          family,
          offer,
          observation,
          source,
          verificationRequired.length === 0 ? "high" : "medium",
          verificationRequired,
        );
      }),
  );
}

function providerResult(
  providerName: string,
  source: CatalogSource,
  candidates: CatalogCandidate[],
  diagnostics: string[] = [],
): CandidateProviderResult {
  return {
    providerName,
    source,
    candidates,
    confidence: candidates[0]?.confidence ?? "low",
    freshness: candidates[0]
      ? freshnessForCandidate(candidates[0])
      : { identity: "missing", price: "missing", availability: "missing", store: "missing", package: "missing" },
    verificationRequirements: candidates[0]?.verificationRequired ?? [],
    diagnostics,
    elapsedMs: 0,
  };
}

function rankCandidates(
  candidates: CatalogCandidate[],
  preferences: ResolveCatalogRequirementsInput["userPreferences"],
): CatalogCandidate[] {
  const preferredBrands = new Set(preferences.preferredBrands.map(normalizeText));
  const avoidedBrands = new Set(preferences.avoidedBrands.map(normalizeText));
  return [...candidates].sort((left, right) => {
    const leftBrand = normalizeText(left.offer.brand ?? "");
    const rightBrand = normalizeText(right.offer.brand ?? "");
    const leftScore =
      (left.confidence === "high" ? 20 : left.confidence === "medium" ? 10 : 0) +
      (preferredBrands.has(leftBrand) ? 5 : 0) -
      (avoidedBrands.has(leftBrand) ? 20 : 0) -
      left.verificationRequired.length;
    const rightScore =
      (right.confidence === "high" ? 20 : right.confidence === "medium" ? 10 : 0) +
      (preferredBrands.has(rightBrand) ? 5 : 0) -
      (avoidedBrands.has(rightBrand) ? 20 : 0) -
      right.verificationRequired.length;
    return rightScore - leftScore || left.offer.offerId.localeCompare(right.offer.offerId);
  });
}

function shouldReplaceSelectedCandidate(
  current: CatalogCandidate | null,
  next: CatalogCandidate,
): boolean {
  if (!current) {
    return true;
  }
  if (next.source === "live_walmart_search" || next.source === "known_candidate_revalidation") {
    return true;
  }
  if (current.verificationRequired.length === 0) {
    return false;
  }
  if (next.verificationRequired.length === 0) {
    return true;
  }
  if (current.storeObservation && !next.storeObservation) {
    return false;
  }
  if (!current.storeObservation && next.storeObservation) {
    return true;
  }
  return next.verificationRequired.length < current.verificationRequired.length;
}

function resolutionFromCandidate(
  requirement: CanonicalProductRequirement,
  selected: CatalogCandidate | null,
  input: ResolveCatalogRequirementsInput,
  diagnostics: string[],
): CatalogResolution {
  if (!selected) {
    return {
      requirementId: requirement.requirementId,
      status: input.policy.allowEstimatedProposals ? "estimated" : "unresolved",
      proposalState: input.policy.allowEstimatedProposals ? "estimated_catalog_match" : "unresolved",
      productFamily: input.policy.allowEstimatedProposals ? productFamilyFromRequirement(requirement) : null,
      selectedOffer: null,
      alternatives: [],
      source: input.policy.allowEstimatedProposals ? "estimated" : "unresolved",
      confidence: "low",
      freshness: {
        identity: "missing",
        price: "missing",
        availability: "missing",
        store: "missing",
        package: "missing",
      },
      liveVerificationRequired: false,
      liveSearchRequired: shouldRequirementPreferLiveSearch(requirement),
      unresolvedReason: input.policy.allowEstimatedProposals
        ? "No catalog candidate found within live-search budget; estimate requires review."
        : "No catalog candidate found.",
      diagnostics,
      elapsedMs: 0,
    };
  }
  const freshness = freshnessForCandidate(selected);
  const proposalState = proposalStateFor(selected, freshness);
  return {
    requirementId: requirement.requirementId,
    status: proposalState === "unresolved" ? "unresolved" : selected.source === "estimated" ? "estimated" : "resolved",
    proposalState,
    productFamily: selected.productFamily,
    selectedOffer: selected.offer,
    alternatives: [selected],
    source: selected.source,
    confidence: selected.confidence,
    freshness,
    liveVerificationRequired: selected.verificationRequired.length > 0,
    liveSearchRequired: selected.verificationRequired.includes("live_search"),
    unresolvedReason: null,
    diagnostics: [...diagnostics, ...selected.diagnostics],
    elapsedMs: selected.elapsedMs,
  };
}

function summarizeResolutions(
  resolutions: CatalogResolution[],
  liveSearchBudget: number,
): CatalogResolutionSummary {
  const sourceCounts = emptySourceCounts();
  const distribution = emptyProposalDistribution();
  for (const resolution of resolutions) {
    sourceCounts[resolution.source] += 1;
    distribution[resolution.proposalState] += 1;
  }
  const liveSearches = sourceCounts.live_walmart_search;
  return {
    totalRequirements: resolutions.length,
    catalogHits:
      sourceCounts.household_history + sourceCounts.store_catalog + sourceCounts.global_catalog,
    householdHistoryHits: sourceCounts.household_history,
    storeCatalogHits: sourceCounts.store_catalog,
    globalCatalogHits: sourceCounts.global_catalog,
    revalidations: sourceCounts.known_candidate_revalidation,
    liveSearches,
    unresolved: resolutions.filter((resolution) => resolution.proposalState === "unresolved").length,
    liveSearchBudgetUsed: liveSearches,
    liveSearchBudget,
    proposalConfidenceDistribution: distribution,
    sourceCounts,
  };
}

function proposalStatusFromResolutions(resolutions: CatalogResolution[]): CatalogProposalStatus {
  if (resolutions.some((resolution) => resolution.status === "blocked")) {
    return "blocked";
  }
  if (resolutions.some((resolution) => resolution.liveVerificationRequired)) {
    return "incomplete_review_required";
  }
  if (resolutions.some((resolution) => resolution.proposalState === "unresolved")) {
    return "incomplete_review_required";
  }
  if (
    resolutions.some(
      (resolution) =>
        resolution.proposalState === "estimated_catalog_match" ||
        resolution.proposalState === "known_product_price_stale",
    )
  ) {
    return "complete_with_estimates";
  }
  return "complete";
}

function proposalStateFor(
  candidate: CatalogCandidate,
  freshness: CatalogFreshness,
): ProposalConfidenceState {
  const proposalReady =
    candidate.verificationRequired.length === 0 &&
    freshness.identity === "fresh" &&
    freshness.price === "fresh" &&
    freshness.availability === "fresh" &&
    freshness.store === "fresh" &&
    freshness.package === "fresh";
  if (
    (candidate.source === "live_walmart_search" ||
      candidate.source === "known_candidate_revalidation") &&
    proposalReady
  ) {
    return "verified_live";
  }
  if (
    freshness.identity === "fresh" &&
    freshness.price === "fresh" &&
    freshness.availability === "fresh" &&
    freshness.store === "fresh" &&
    freshness.package === "fresh"
  ) {
    return "recently_observed";
  }
  if (
    freshness.identity === "fresh" &&
    (freshness.price === "stale" ||
      freshness.price === "missing" ||
      freshness.availability === "stale" ||
      freshness.availability === "missing" ||
      freshness.store === "stale" ||
      freshness.store === "missing" ||
      freshness.package === "stale" ||
      freshness.package === "missing")
  ) {
    return "known_product_price_stale";
  }
  return "estimated_catalog_match";
}

function freshnessForCandidate(candidate: CatalogCandidate): CatalogFreshness {
  return {
    identity: candidate.verificationRequired.includes("identity") ? "stale" : "fresh",
    price: !candidate.storeObservation
      ? "missing"
      : candidate.verificationRequired.includes("price")
        ? "stale"
        : "fresh",
    availability: !candidate.storeObservation
      ? "missing"
      : candidate.verificationRequired.includes("availability")
        ? "stale"
        : "fresh",
    store: !candidate.storeObservation
      ? "missing"
      : candidate.verificationRequired.includes("store")
        ? "stale"
        : "fresh",
    package: candidate.verificationRequired.includes("package") ? "stale" : "fresh",
  };
}

function freshnessFor(
  offer: RetailerOffer,
  observation: StoreOfferObservation | null,
  policy: CatalogResolutionPolicy,
  store: StoreIdentity,
): CatalogFreshness {
  const now = Date.parse(policy.now);
  const identityAt = Date.parse(offer.lastVerifiedIdentityAt ?? "");
  const observationAt = Date.parse(observation?.observedAt ?? "");
  const identityFresh = Number.isFinite(identityAt) && now - identityAt <= policy.identityFreshMs;
  const observationFresh = Number.isFinite(observationAt);
  const priceFresh = observationFresh && now - observationAt <= policy.priceFreshMs;
  const availabilityFresh = observationFresh && now - observationAt <= policy.availabilityFreshMs;
  const storeMatches = observation?.store.storeKey === store.storeKey;
  return {
    identity: identityFresh ? "fresh" : offer.lastVerifiedIdentityAt ? "stale" : "missing",
    price: !observation ? "missing" : priceFresh ? "fresh" : "stale",
    availability: !observation
      ? "missing"
      : availabilityFresh && observation.availability === "in_stock"
        ? "fresh"
        : "stale",
    store: !observation ? "missing" : storeMatches ? "fresh" : "stale",
    package: observation?.observedPackage ? "fresh" : "unknown",
  };
}

function verificationForFreshness(freshness: CatalogFreshness): VerificationRequirement[] {
  const requirements: VerificationRequirement[] = [];
  for (const key of ["identity", "price", "availability", "store", "package"] as const) {
    if (freshness[key] !== "fresh") {
      requirements.push(key);
    }
  }
  return requirements;
}

function candidateFor(
  requirement: CanonicalProductRequirement,
  productFamily: ProductFamily,
  offer: RetailerOffer,
  storeObservation: StoreOfferObservation | null,
  source: CatalogSource,
  confidence: CatalogConfidence,
  verificationRequired: VerificationRequirement[],
): CatalogCandidate {
  return {
    requirementId: requirement.requirementId,
    productFamily,
    offer,
    storeObservation,
    source,
    confidence,
    verificationRequired,
    diagnostics: [],
    elapsedMs: 0,
  };
}

function shouldSpendLiveSearch(
  requirement: CanonicalProductRequirement,
  context: CandidateProviderContext,
): boolean {
  if (context.liveSearchBudgetRemaining <= 0) {
    return false;
  }
  return shouldRequirementPreferLiveSearch(requirement);
}

function shouldRequirementPreferLiveSearch(requirement: CanonicalProductRequirement): boolean {
  return (
    requirement.brandConstraints.length > 0 ||
    requirement.dietaryConstraints.length > 0 ||
    requirement.variableWeight ||
    requirement.requiredForm.includes("ambiguous") ||
    requirement.requiredForm.includes("exact")
  );
}

function productFamilyFromRequirement(requirement: CanonicalProductRequirement): ProductFamily {
  return {
    productFamilyId: `family:${requirement.canonicalIngredientId}:${normalizeText(requirement.requiredForm)}`,
    canonicalIngredientId: requirement.canonicalIngredientId,
    displayName: requirement.displayName,
    productCategory: requirement.productCategory,
    requiredForm: requirement.requiredForm,
    compatiblePackageDimensions: requirement.compatibleDimensions,
    compatibleBrandNames: requirement.brandConstraints,
    substitutionGroup: requirement.substitutionAllowed ? requirement.canonicalIngredientId : null,
    dietaryTags: requirement.dietaryConstraints,
  };
}

function syntheticLiveOffer(
  requirement: CanonicalProductRequirement,
  family: ProductFamily,
  observedAt: string,
): RetailerOffer {
  const normalizedId = requirement.requirementId.replace(/[^A-Za-z0-9_-]/g, "-");
  return {
    offerId: `walmart:${normalizedId}`,
    retailerIdentity: {
      retailer: "walmart",
      itemId: `item-${normalizedId}`,
      productId: `product-${normalizedId}`,
      canonicalProductUrl: `https://www.walmart.com/ip/smartcart-catalog/${encodeURIComponent(normalizedId)}`,
    },
    title: `${requirement.displayName} ${requirement.preferredPackageText ?? "standard package"}`,
    brand: requirement.brandConstraints[0] ?? "Great Value",
    package: {
      displayText: requirement.preferredPackageText ?? "standard package",
      dimension: requirement.compatibleDimensions[0] ?? "unknown",
      amount: 1,
      unit: requirement.compatibleDimensions[0] ?? "each",
      unitsPerPackage: 1,
      variableWeight: requirement.variableWeight,
    },
    compatibleProductFamilyIds: [family.productFamilyId],
    lastVerifiedIdentityAt: observedAt,
    source: "live_walmart_search",
    sponsored: false,
  };
}

function syntheticObservation(
  offer: RetailerOffer,
  store: StoreIdentity,
  fulfillmentMode: FulfillmentMode,
  observedAt: string,
): StoreOfferObservation {
  return {
    observationId: `obs:${offer.offerId}:${store.storeKey}:${fulfillmentMode}`,
    offerId: offer.offerId,
    store,
    fulfillmentMode,
    price: 2.99,
    availability: "in_stock",
    observedPackage: offer.package,
    observedAt,
    source: "live_walmart_search",
    schemaVersion: CatalogSchemaVersion,
  };
}

function familyMatchesRequirement(
  family: ProductFamily,
  requirement: CanonicalProductRequirement,
): boolean {
  return (
    family.canonicalIngredientId === requirement.canonicalIngredientId &&
    normalizeText(family.requiredForm) === normalizeText(requirement.requiredForm) &&
    requirement.compatibleDimensions.some((dimension) =>
      family.compatiblePackageDimensions.includes(dimension),
    )
  );
}

function offerMatchesRequirement(
  offer: RetailerOffer,
  requirement: CanonicalProductRequirement,
): boolean {
  if (offer.sponsored) {
    return false;
  }
  if (!requirement.compatibleDimensions.includes(offer.package.dimension)) {
    return false;
  }
  if (requirement.brandConstraints.length === 0) {
    return true;
  }
  const brand = normalizeText(offer.brand ?? "");
  return requirement.brandConstraints.map(normalizeText).includes(brand);
}

function uniqueVerificationRequirements(
  requirements: VerificationRequirement[],
): VerificationRequirement[] {
  return [...new Set(requirements)];
}

function emptyProposalDistribution(): Record<ProposalConfidenceState, number> {
  return {
    verified_live: 0,
    recently_observed: 0,
    known_product_price_stale: 0,
    estimated_catalog_match: 0,
    unresolved: 0,
  };
}

function emptySourceCounts(): Record<CatalogSource, number> {
  return {
    household_history: 0,
    store_catalog: 0,
    global_catalog: 0,
    known_candidate_revalidation: 0,
    live_walmart_search: 0,
    estimated: 0,
    unresolved: 0,
  };
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function byId<T>(selector: (value: T) => string): (left: T, right: T) => number {
  return (left, right) => selector(left).localeCompare(selector(right));
}
