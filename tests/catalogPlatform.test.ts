import { describe, expect, it } from "vitest";
import {
  GlobalCatalogProvider,
  InMemoryCatalogRepository,
  LiveWalmartSearchProvider,
  StoreCatalogProvider,
  calculateDefaultLiveSearchBudget,
  makeCatalogBenchmarkRequirements,
  orchestrateCatalogFirstManifest,
  resolveCatalogRequirements,
  seedCatalogForRequirements,
  type CandidateProvider,
  type CandidateProviderResult,
  type CanonicalProductRequirement,
  type ProductFamily,
  type RetailerOffer,
  type StoreOfferObservation,
} from "@smartcart/catalog-core";
import {
  ChromeWalmartWebExecutor,
  InMemoryPlatformRepository,
  MobileRetailerHandoffExecutor,
  SmartCartAccountSchema,
  UnsupportedCartExecutor,
  createSanitizedSessionReport,
  mobileMilestones,
  sessionReportContainsProhibitedData,
  simulatePairedExtensionCartJobFlow,
} from "@smartcart/platform-core";

const now = "2026-08-05T00:00:00.000Z";
const store = { storeKey: "mesa", visibleStoreId: "1234", label: "Mesa Supercenter" };

describe("catalog-first resolution", () => {
  it("resolves a 61-item warm manifest without producing 61 live searches", async () => {
    const requirements = makeCatalogBenchmarkRequirements(61);
    const output = await resolveCatalogRequirements(
      inputFor(requirements, 13),
      new InMemoryCatalogRepository(
        seedCatalogForRequirements(requirements, { warmPercent: 0.9, now }),
      ),
    );

    expect(output.resolutions).toHaveLength(61);
    expect(output.summary.liveSearches).toBeLessThanOrEqual(7);
    expect(output.summary.liveSearches).toBeLessThan(61);
    expect(new Set(output.resolutions.map((entry) => entry.requirementId)).size).toBe(61);
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
  });

  it("uses known exact products for broad discovery bypass and revalidates stale price or availability", async () => {
    const requirements = makeCatalogBenchmarkRequirements(6);
    const stalePrice = new Set(["req-00"]);
    const unavailable = new Set(["req-01"]);
    const output = await resolveCatalogRequirements(
      inputFor(requirements, 10),
      new InMemoryCatalogRepository(
        seedCatalogForRequirements(requirements, {
          warmPercent: 1,
          now,
          stalePriceRequirementIds: stalePrice,
          unavailableRequirementIds: unavailable,
        }),
      ),
    );

    expect(output.summary.liveSearches).toBe(0);
    expect(output.summary.revalidations).toBeGreaterThanOrEqual(2);
    expect(output.resolutions.find((entry) => entry.requirementId === "req-00")?.source).toBe(
      "known_candidate_revalidation",
    );
    expect(output.resolutions.find((entry) => entry.requirementId === "req-01")?.source).toBe(
      "known_candidate_revalidation",
    );
  });

  it("keeps product identity across store change while invalidating store observations", async () => {
    const requirements = makeCatalogBenchmarkRequirements(1);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, { warmPercent: 1, now }),
    );
    const output = await resolveCatalogRequirements(
      {
        ...inputFor(requirements, 10),
        store: { storeKey: "tempe", visibleStoreId: "5678", label: "Tempe Supercenter" },
      },
      repository,
    );

    expect(output.resolutions[0]?.selectedOffer).not.toBeNull();
    expect(output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(output.resolutions[0]?.freshness.store).toBe("missing");
    expect(output.resolutions[0]?.liveVerificationRequired).toBe(true);
  });

  it("rejects incompatible forms and allows brand preferences to affect ranking", async () => {
    const baseRequirement = makeCatalogBenchmarkRequirements(1)[0]!;
    const family: ProductFamily = {
      productFamilyId: "family:milk:whole",
      canonicalIngredientId: "milk",
      displayName: "Whole milk",
      productCategory: "dairy",
      requiredForm: "whole",
      compatiblePackageDimensions: ["volume"],
      compatibleBrandNames: [],
      substitutionGroup: null,
      dietaryTags: [],
    };
    const offers: RetailerOffer[] = ["Budget", "Preferred"].map((brand) => ({
      offerId: `walmart:${brand.toLowerCase()}`,
      retailerIdentity: {
        retailer: "walmart",
        itemId: brand,
        productId: brand,
        canonicalProductUrl: `https://www.walmart.com/ip/${brand}/1`,
      },
      title: `${brand} whole milk`,
      brand,
      package: {
        displayText: "1 gallon",
        dimension: "volume",
        amount: 1,
        unit: "gallon",
        unitsPerPackage: 1,
        variableWeight: false,
      },
      compatibleProductFamilyIds: [family.productFamilyId],
      lastVerifiedIdentityAt: now,
      source: "global_catalog",
      sponsored: false,
    }));
    const observations: StoreOfferObservation[] = offers.map((offer) => ({
      observationId: `obs:${offer.offerId}`,
      offerId: offer.offerId,
      store,
      fulfillmentMode: "pickup",
      price: 3.5,
      availability: "in_stock",
      observedPackage: offer.package,
      observedAt: now,
      source: "store_catalog",
      schemaVersion: "catalog-core.v1",
    }));
    const repository = new InMemoryCatalogRepository({
      schemaVersion: "catalog-core.v1",
      productFamilies: [family],
      retailerOffers: offers,
      storeObservations: observations,
      exportedAt: now,
    });

    const preferredOutput = await resolveCatalogRequirements(
      {
        ...inputFor([
          {
            ...baseRequirement,
            requirementId: "milk",
            canonicalIngredientId: "milk",
            displayName: "Whole milk",
            requiredForm: "whole",
            compatibleDimensions: ["volume"],
            brandConstraints: [],
          },
        ]),
        userPreferences: { preferredBrands: ["Preferred"], avoidedBrands: [] },
      },
      repository,
    );
    expect(preferredOutput.resolutions[0]?.selectedOffer?.brand).toBe("Preferred");

    const incompatibleOutput = await resolveCatalogRequirements(
      inputFor([
        {
          ...baseRequirement,
          requirementId: "milk-2",
          canonicalIngredientId: "milk",
          displayName: "Buttermilk",
          requiredForm: "cultured",
          compatibleDimensions: ["volume"],
          brandConstraints: [],
          dietaryConstraints: [],
          variableWeight: false,
        },
      ]),
      repository,
    );
    expect(incompatibleOutput.resolutions[0]?.selectedOffer).toBeNull();
    expect(incompatibleOutput.resolutions[0]?.status).toBe("estimated");
  });

  it("enforces live-search budgets and still returns reviewable terminal states", async () => {
    const requirements = makeCatalogBenchmarkRequirements(61).map((requirement) => ({
      ...requirement,
      requiredForm: "ambiguous exact brand",
      brandConstraints: ["Great Value"],
      substitutionAllowed: false,
    }));
    const output = await orchestrateCatalogFirstManifest(
      inputFor(requirements, 10),
      new InMemoryCatalogRepository(),
    );

    expect(output.summary.liveSearches).toBe(10);
    expect(output.status).toBe("complete_with_estimates");
    expect(output.resolutions).toHaveLength(61);
    expect(output.resolutions.every((resolution) => resolution.status !== "blocked")).toBe(true);
    expect(output.summary.proposalConfidenceDistribution.estimated_catalog_match).toBeGreaterThan(0);
  });

  it("continues through later providers when an earlier provider is partial", async () => {
    const requirements = makeCatalogBenchmarkRequirements(3);
    const partialProvider: CandidateProvider = {
      name: "PartialProvider",
      source: "household_history",
      resolve: async (): Promise<CandidateProviderResult> => ({
        providerName: "PartialProvider",
        source: "household_history",
        candidates: [],
        confidence: "low",
        freshness: {
          identity: "missing",
          price: "missing",
          availability: "missing",
          store: "missing",
          package: "missing",
        },
        verificationRequirements: [],
        diagnostics: ["partial"],
        elapsedMs: 0,
      }),
    };
    const output = await resolveCatalogRequirements(
      inputFor(requirements, 10),
      new InMemoryCatalogRepository(
        seedCatalogForRequirements(requirements, { warmPercent: 1, now }),
      ),
      [partialProvider, new StoreCatalogProvider(), new GlobalCatalogProvider(), new LiveWalmartSearchProvider()],
    );

    expect(output.summary.catalogHits).toBe(3);
    expect(output.resolutions.every((resolution) => resolution.selectedOffer)).toBe(true);
  });
});

describe("platform contracts and cart jobs", () => {
  it("keeps cart execution separate from proposal generation and models executor support explicitly", () => {
    expect(ChromeWalmartWebExecutor.capabilities()).toMatchObject({
      canAddItems: true,
      canSetQuantity: false,
      integrationType: "browser_extension",
    });
    expect(MobileRetailerHandoffExecutor.capabilities()).toMatchObject({
      canAddItems: false,
      canOpenRetailerApp: true,
      integrationType: "retailer_handoff",
    });
    expect(UnsupportedCartExecutor.capabilities()).toMatchObject({
      canAddItems: false,
      integrationType: "unsupported",
    });
  });

  it("simulates paired extension CartJob claim, progress, completion, and cancellation boundaries", async () => {
    const flow = await simulatePairedExtensionCartJobFlow(new InMemoryPlatformRepository());

    expect(flow.claimed?.assignedDeviceId).toBe(flow.device.deviceId);
    expect(flow.completed?.status).toBe("completed");
    expect(flow.approvalPreserved).toBe(true);
    expect(flow.cancellationPreserved).toBe(true);
    expect(flow.events.map((event) => event.type)).toEqual([
      "created",
      "assigned",
      "permission_requested",
      "progress",
      "completed",
    ]);
    expect(flow.zeroWriteActions).toBe(true);
    expect(flow.checkoutInvoked).toBe(false);
  });

  it("rejects retailer credential fields from sync schemas", () => {
    expect(() =>
      SmartCartAccountSchema.parse({
        schemaVersion: "platform-core.v1",
        revision: 0,
        updatedAt: now,
        accountId: "account-1",
        emailHash: "hash",
        displayName: "Owner",
        walmartCookie: "do-not-sync",
      }),
    ).toThrow();
  });

  it("creates a sanitized session report without prohibited data", () => {
    const catalogSummary = {
      totalRequirements: 61,
      catalogHits: 55,
      householdHistoryHits: 10,
      storeCatalogHits: 30,
      globalCatalogHits: 15,
      revalidations: 3,
      liveSearches: 6,
      unresolved: 0,
      liveSearchBudgetUsed: 6,
      liveSearchBudget: 13,
      proposalConfidenceDistribution: {
        verified_live: 6,
        recently_observed: 40,
        known_product_price_stale: 5,
        estimated_catalog_match: 10,
        unresolved: 0,
      },
      sourceCounts: {
        household_history: 10,
        store_catalog: 30,
        global_catalog: 15,
        known_candidate_revalidation: 3,
        live_walmart_search: 6,
        estimated: 0,
        unresolved: 0,
      },
    };
    const report = createSanitizedSessionReport({
      buildIdentity: {
        commit: "3e93df3",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      mode: "catalog planning",
      conversationId: "conversation-1",
      manifestId: "manifest-1",
      catalogSummary,
      timing: { manifestMs: 1000, catalogMs: 500 },
      proposalStatus: "complete_with_estimates",
      executionStatus: null,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.readableSummary).toContain("61 requirements");
    expect(sessionReportContainsProhibitedData(report)).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/cookie|credential|payment|address|rawHtml/i);
  });

  it("documents the mobile roadmap without requiring app automation", () => {
    expect(mobileMilestones()).toContain("remote CartJob launch");
    expect(mobileMilestones()).toContain("official retailer adapter when available");
  });
});

function inputFor(
  requirements: CanonicalProductRequirement[],
  maximumLiveSearchRequirements = calculateDefaultLiveSearchBudget(requirements.length),
) {
  return {
    conversationId: "conversation-1",
    householdId: "household-1",
    manifestId: "manifest-1",
    store,
    fulfillmentMode: "pickup" as const,
    requirements,
    userPreferences: { preferredBrands: [], avoidedBrands: [] },
    policy: {
      now,
      identityFreshMs: 30 * 24 * 60 * 60 * 1000,
      priceFreshMs: 24 * 60 * 60 * 1000,
      availabilityFreshMs: 6 * 60 * 60 * 1000,
      maximumLiveSearchRequirements,
      allowEstimatedProposals: true,
      approvalRequiresFreshPrice: true,
      approvalRequiresFreshAvailability: true,
    },
  };
}
