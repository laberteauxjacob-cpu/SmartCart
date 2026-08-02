import type {
  ApprovedCartPlanItem,
  CartSnapshot,
  RetailerContext,
  WalmartStoreSnapshot,
} from "@smartcart/contracts";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  cartQuantityDeltaForApprovedItem,
  cartQuantityForApprovedItem,
  extractWalmartCartSnapshot,
  normalizeCartProductTitle,
  parseCartSnapshot,
  unexpectedNewCartLines,
} from "../packages/retailer-core/src/index.js";
import { loadConfig } from "../apps/server/src/config.js";
import {
  compareStoreContextToExpected,
  confirmedStoreSnapshotFromContext,
} from "../apps/extension/src/background/walmartStoreContinuity.js";
import {
  cartVerificationSnapshotFromCart,
  shouldPreserveVerifiedAddResult,
  type CartVerificationSnapshot,
  waitForApprovedCartDelta,
  waitForStableFinalCart,
} from "../apps/extension/src/background/cartVerificationPolling.js";
import { analyzeCurrentCartPage } from "../apps/extension/src/content/walmart/walmartCartParser.js";
import { reconcileCartQuantities } from "../apps/extension/src/content/walmart/walmartCartReconciler.js";
import { detectWalmartStoreContext } from "../apps/extension/src/content/walmart/walmartStoreContext.js";
import {
  walmartLiveBreadCartDeliverySelectedFixtureHtml,
  walmartLiveBreadCartDifferentStoreFixtureHtml,
  walmartLiveBreadEggsSplitIdentityCartFixtureHtml,
  walmartLiveBreadCartFixtureHtml,
  walmartLiveBreadCartStoreUnavailableFixtureHtml,
  walmartLiveOnionAssociatedPriceCartFixtureHtml,
  walmartLiveOnionCartFixtureHtml,
  walmartLiveOnionMissingItemPriceCartFixtureHtml,
  walmartLiveOnionCartRemoveOnlyFixtureHtml,
  walmartLiveOnionSiblingBranchCartFixtureHtml,
  walmartPhoenixSearchStoreFixtureHtml,
} from "../packages/test-fixtures/src/index.js";

const productUrl = "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752";

describe("Walmart post-write cart verification", () => {
  it("extracts the live-cart bread item by item ID, canonical URL, quantity, and price", () => {
    const result = parseCartSnapshot(walmartLiveBreadCartFixtureHtml);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      itemId: "10315752",
      productUrl,
      title: "Great Value White Sandwich Bread, 20 oz",
      quantity: 1,
      unitPrice: 1.62,
      lineTotal: 1.62,
    });
    expect(result.itemCount).toBe(1);
    expect(result.subtotal).toBe(1.62);
  });

  it("keeps order fees, estimated totals, and popularity badges out of item fields", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveBreadCartFixtureHtml),
    );

    expect(extraction.snapshot.items[0]?.unitPrice).toBe(1.62);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(6.99);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(8.61);
    expect(extraction.snapshot.items[0]?.title).toBe("Great Value White Sandwich Bread, 20 oz");
    expect(
      normalizeCartProductTitle(
        "10K+ bought since yesterday Great Value White Sandwich Bread, 20 oz",
      ),
    ).toBe("Great Value White Sandwich Bread, 20 oz");
  });

  it("excludes recommended products and reports sanitized cart parser diagnostics", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveBreadCartFixtureHtml),
    );

    expect(extraction.snapshot.items.map((item) => item.itemId)).toEqual(["10315752"]);
    expect(extraction.snapshot.items.map((item) => item.itemId)).not.toContain("9101");
    expect(extraction.diagnostics.acceptedCartItemCount).toBe(1);
    expect(extraction.diagnostics.recommendationCardCountExcluded).toBeGreaterThan(0);
    expect(extraction.diagnostics.promotionalPanelsExcluded).toBeGreaterThan(0);
    expect(extraction.diagnostics.canonicalProductUrlPaths).toEqual([
      "/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752",
    ]);
    expect(JSON.stringify(extraction.diagnostics)).not.toContain("<section");
  });

  it("extracts the live onion cart item by cart-semantic root, item ID, quantity, and price", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionCartFixtureHtml),
    );

    expect(extraction.snapshot.items).toHaveLength(1);
    expect(extraction.snapshot.items[0]).toMatchObject({
      itemId: "10447842",
      productUrl: "https://www.walmart.com/ip/seort/10447842",
      title: "Fresh Yellow Onions, 3 lb Bag",
      quantity: 1,
      unitPrice: 3.44,
      lineTotal: 3.44,
    });
    expect(extraction.snapshot.itemCount).toBe(1);
    expect(extraction.snapshot.subtotal).toBe(3.44);
    expect(extraction.diagnostics.acceptedCartItemCount).toBe(1);
    expect(extraction.diagnostics.itemIds).toEqual(["10447842"]);
    expect(extraction.diagnostics.normalizedTitles).toEqual(["Fresh Yellow Onions, 3 lb Bag"]);

    const onionSample = extraction.diagnostics.samples.find(
      (sample) => sample.itemId === "10447842",
    );
    expect(onionSample).toMatchObject({
      accepted: true,
      chosenRootStrategy: "product-identity-lca",
      uniqueProductIdentitiesInRoot: 1,
      hasRemoveControl: true,
      hasSaveForLaterControl: true,
      hasDecrementControl: true,
      hasIncrementControl: true,
      quantityCandidate: 1,
      parsedQuantity: 1,
      selectedItemPrice: 3.44,
      parsedPrice: 3.44,
    });
    expect(onionSample?.quantityDetectionSource).toMatch(/stepper|quantity/i);
    expect(onionSample?.priceDetectionSource).toMatch(/price/i);
    expect(onionSample?.priceCandidates).toContain(3.44);
  });

  it("does not confuse onion package size, unit price, fees, or estimated total with cart values", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionCartFixtureHtml),
    );

    expect(extraction.snapshot.items[0]?.quantity).toBe(1);
    expect(extraction.snapshot.items[0]?.quantity).not.toBe(3);
    expect(extraction.snapshot.items[0]?.unitPrice).toBe(3.44);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(7.2);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(6.99);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(10.43);
    expect(extraction.snapshot.subtotal).toBe(3.44);
    expect(extraction.snapshot.subtotal).not.toBe(1);
    expect(extraction.diagnostics.summary).toMatchObject({
      parsedItemCount: 1,
      parsedSubtotal: 3.44,
      estimatedTotal: 10.43,
    });
    expect(extraction.diagnostics.summary.subtotalSource).toMatch(/subtotal/i);
  });

  it("deduplicates onion links and excludes recommendation products from real-cart samples", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionCartFixtureHtml),
    );

    expect(extraction.snapshot.items.map((item) => item.itemId)).toEqual(["10447842"]);
    expect(extraction.diagnostics.actualCartItemRootCount).toBe(1);
    expect(extraction.diagnostics.recommendationCardCountExcluded).toBeGreaterThan(0);
    expect(extraction.diagnostics.samples.map((sample) => sample.itemId)).toEqual(["10447842"]);
    expect(extraction.diagnostics.samples.map((sample) => sample.normalizedTitle)).toEqual([
      "Fresh Yellow Onions, 3 lb Bag",
    ]);
  });

  it("resolves a live-shaped onion card across sibling identity, price, action, and quantity branches", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionSiblingBranchCartFixtureHtml),
    );
    const onionSample = extraction.diagnostics.samples.find(
      (sample) => sample.itemId === "10447842",
    );
    const productBranchLevel = onionSample?.ancestorLadder.find(
      (level) => level.safeAttributes["data-testid"] === "cart-product-identity-branch",
    );
    const selectedLevel = onionSample?.ancestorLadder.find((level) => level.selected);

    expect(extraction.snapshot.items).toHaveLength(1);
    expect(extraction.snapshot.items[0]).toMatchObject({
      itemId: "10447842",
      title: "Fresh Yellow Onions, 3 lb Bag",
      quantity: 1,
      unitPrice: 3.44,
      lineTotal: 3.44,
    });
    expect(extraction.snapshot.itemCount).toBe(1);
    expect(extraction.snapshot.subtotal).toBe(3.44);
    expect(extraction.diagnostics.acceptedCartItemCount).toBe(1);
    expect(onionSample).toMatchObject({
      accepted: true,
      chosenRootStrategy: "product-identity-lca",
      hasRemoveControl: true,
      hasSaveForLaterControl: true,
      hasDecrementControl: true,
      hasIncrementControl: true,
      parsedPrice: 3.44,
      parsedQuantity: 1,
      insideAuthoritativeActiveCartContainer: true,
    });
    expect(productBranchLevel).toMatchObject({
      hasPriceLikeContent: false,
      hasRemoveControl: false,
      selected: false,
    });
    expect(selectedLevel).toMatchObject({
      safeAttributes: { "data-testid": "cart-card" },
      currencyCandidates: [3.44],
      quantityCandidates: [1],
      itemIds: ["10447842"],
    });
  });

  it("extracts the live-shaped bread and eggs cart when title evidence lives on exact identity links", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveBreadEggsSplitIdentityCartFixtureHtml),
    );
    const breadSample = extraction.diagnostics.samples.find(
      (sample) => sample.itemId === "10315752",
    );
    const eggsSample = extraction.diagnostics.samples.find(
      (sample) => sample.itemId === "103020312",
    );
    const selectedRoots = extraction.diagnostics.samples.map((sample) =>
      sample.ancestorLadder.find((level) => level.selected),
    );

    expect(extraction.snapshot.items).toHaveLength(2);
    expect(extraction.snapshot.items.map((item) => item.itemId)).toEqual(["10315752", "103020312"]);
    expect(extraction.snapshot.items.map((item) => item.quantity)).toEqual([1, 1]);
    expect(extraction.snapshot.items.map((item) => item.title)).toEqual([
      "Great Value White Sandwich Bread, 20 oz",
      "Great Value White Large Eggs, 12 Count",
    ]);
    expect(extraction.snapshot.itemCount).toBe(2);
    expect(extraction.snapshot.subtotal).toBeNull();
    expect(extraction.diagnostics.actualCartItemRootCount).toBe(2);
    expect(extraction.diagnostics.acceptedCartItemCount).toBe(2);
    expect(extraction.diagnostics.itemIds).toEqual(["10315752", "103020312"]);
    expect(extraction.diagnostics.parsedQuantities).toEqual([1, 1]);
    expect(extraction.diagnostics.samples.map((sample) => sample.itemId)).not.toContain("9101");
    expect(extraction.diagnostics.samples.map((sample) => sample.itemId)).not.toContain("10291062");
    expect(extraction.diagnostics.recommendationCardCountExcluded).toBeGreaterThan(0);

    for (const sample of [breadSample, eggsSample]) {
      expect(sample).toMatchObject({
        accepted: true,
        chosenRootStrategy: "product-identity-lca",
        uniqueProductIdentitiesInRoot: 1,
        hasRemoveControl: true,
        hasSaveForLaterControl: true,
        hasDecrementControl: true,
        hasIncrementControl: true,
        quantityCandidate: 1,
        parsedQuantity: 1,
        insideAuthoritativeActiveCartContainer: true,
        identitySource: "identity-evidence:item-id",
        noCrossProductAssociation: true,
      });
      expect(sample?.titleSource).toMatch(/identity evidence:product-link aria-label/i);
    }
    expect(selectedRoots).toEqual([
      expect.objectContaining({
        safeAttributes: { "data-testid": "active-cart-line", "aria-label": "Cart line one" },
        itemIds: ["10315752"],
        hasRemoveControl: true,
        hasSaveForLaterControl: true,
        hasDecrementControl: true,
        hasIncrementControl: true,
        quantityCandidates: [1],
        insideAuthoritativeActiveCartContainer: true,
      }),
      expect.objectContaining({
        safeAttributes: { "data-testid": "active-cart-line", "aria-label": "Cart line two" },
        itemIds: ["103020312"],
        hasRemoveControl: true,
        hasSaveForLaterControl: true,
        hasDecrementControl: true,
        hasIncrementControl: true,
        quantityCandidates: [1],
        insideAuthoritativeActiveCartContainer: true,
      }),
    ]);
    expect(breadSample?.normalizedTitle).not.toContain("Eggs");
    expect(eggsSample?.normalizedTitle).not.toContain("Bread");
  });

  it("keeps multi-identity roots and identity links without exact title evidence rejected", () => {
    const multiIdentity = extractWalmartCartSnapshot(
      documentFromHtml(`
        <main>
          <section data-testid="active-cart-items" aria-label="Cart items">
            <article data-testid="active-cart-line">
              <a href="/ip/seort/10315752" aria-label="Great Value White Sandwich Bread, 20 oz, 1 in cart"></a>
              <a href="/ip/seort/103020312" aria-label="Great Value White Large Eggs, 12 Count, 1 in cart"></a>
              <button aria-label="Remove Great Value White Sandwich Bread, 20 oz">Remove</button>
              <button aria-label="Save for later Great Value White Sandwich Bread, 20 oz">Save for later</button>
              <button aria-label="Remove one Great Value White Sandwich Bread, 20 oz">-</button>
              <span aria-label="Quantity 1">1</span>
              <button aria-label="Add one Great Value White Sandwich Bread, 20 oz">+</button>
            </article>
          </section>
        </main>
      `),
    );
    const noTitleEvidence = extractWalmartCartSnapshot(
      documentFromHtml(`
        <main>
          <section data-testid="active-cart-items" aria-label="Cart items">
            <article data-testid="active-cart-line">
              <a href="/ip/seort/10315752" aria-label="1 in cart"></a>
              <button aria-label="Remove item">Remove</button>
              <button aria-label="Save for later item">Save for later</button>
              <button aria-label="Remove one item">-</button>
              <span aria-label="Quantity 1">1</span>
              <button aria-label="Add one item">+</button>
            </article>
          </section>
        </main>
      `),
    );

    expect(multiIdentity.snapshot.items).toEqual([]);
    expect(multiIdentity.diagnostics.actualCartItemRootCount).toBe(0);
    expect(noTitleEvidence.snapshot.items).toEqual([]);
    expect(noTitleEvidence.diagnostics.actualCartItemRootCount).toBe(0);
    expect(noTitleEvidence.diagnostics.rejectionReasons["not cart item root"]).toBeGreaterThan(0);
  });

  it("excludes saved-for-later and hidden Pokemon products even when they expose Remove controls and prices", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionSiblingBranchCartFixtureHtml),
    );
    const pokemonDiagnostics = extraction.diagnostics.excludedProductSamples.filter(
      (sample) => sample.itemId === "19994265476",
    );

    expect(extraction.snapshot.items.map((item) => item.itemId)).toEqual(["10447842"]);
    expect(extraction.diagnostics.samples.map((sample) => sample.itemId)).toEqual(["10447842"]);
    expect(extraction.diagnostics.samples.map((sample) => sample.normalizedTitle)).toEqual([
      "Fresh Yellow Onions, 3 lb Bag",
    ]);
    expect(pokemonDiagnostics.length).toBeGreaterThan(0);
    expect(
      pokemonDiagnostics.some((sample) => sample.rejectionReason === "excluded saved for later"),
    ).toBe(true);
    expect(
      pokemonDiagnostics.some((sample) => sample.rejectionReason === "hidden or inactive"),
    ).toBe(true);
    expect(JSON.stringify(pokemonDiagnostics)).toContain("Saved for later");
  });

  it("parses sibling-branch split subtotal while keeping fees and estimated total separate", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionSiblingBranchCartFixtureHtml),
    );

    expect(extraction.snapshot.itemCount).toBe(1);
    expect(extraction.snapshot.subtotal).toBe(3.44);
    expect(extraction.diagnostics.summary).toMatchObject({
      parsedItemCount: 1,
      parsedSubtotal: 3.44,
      subtotalCurrencyCandidates: [3.44],
      estimatedTotal: 10.43,
      estimatedTotalCurrencyCandidates: [10.43],
    });
    expect(extraction.diagnostics.summary.subtotalCurrencyCandidates).not.toContain(6.99);
    expect(extraction.diagnostics.summary.subtotalCurrencyCandidates).not.toContain(10.43);
  });

  it("accepts an exact active cart onion item when Walmart does not expose item-local price", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionMissingItemPriceCartFixtureHtml),
    );
    const onionSample = extraction.diagnostics.samples.find(
      (sample) => sample.itemId === "10447842",
    );

    expect(extraction.snapshot.items).toHaveLength(1);
    expect(extraction.snapshot.items[0]).toMatchObject({
      itemId: "10447842",
      productUrl: "https://www.walmart.com/ip/seort/10447842",
      title: "Fresh Yellow Onions, 3 lb Bag",
      quantity: 1,
      unitPrice: null,
      lineTotal: null,
    });
    expect(extraction.snapshot.itemCount).toBe(1);
    expect(extraction.snapshot.subtotal).toBeNull();
    expect(extraction.diagnostics.actualCartItemRootCount).toBe(1);
    expect(extraction.diagnostics.acceptedCartItemCount).toBe(1);
    expect(onionSample).toMatchObject({
      accepted: true,
      parsedQuantity: 1,
      parsedPrice: null,
      priceStatus: "unavailable",
      selectedItemPrice: null,
      hasRemoveControl: true,
      hasSaveForLaterControl: true,
      hasDecrementControl: true,
      hasIncrementControl: true,
      insideAuthoritativeActiveCartContainer: true,
    });
    expect(onionSample?.priceAssociationDiagnostics.some((candidate) => candidate.selected)).toBe(
      false,
    );
  });

  it("verifies exact approved onion quantity with null item price and null subtotal", () => {
    const before = cartSnapshot([]);
    const after = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionMissingItemPriceCartFixtureHtml),
    ).snapshot;
    const approved = approvedOnionItem();

    expect(after.items[0]?.unitPrice).toBeNull();
    expect(after.subtotal).toBeNull();
    expect(cartQuantityDeltaForApprovedItem(before, after, approved)).toBe(1);
    expect(cartQuantityForApprovedItem(after, approved)).toBe(1);
    expect(unexpectedNewCartLines(before, after, approved)).toEqual([]);
  });

  it("accepts the cart root before optional sibling-branch price resolution", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionAssociatedPriceCartFixtureHtml),
    );
    const onionSample = extraction.diagnostics.samples.find(
      (sample) => sample.itemId === "10447842",
    );
    const selectedLevel = onionSample?.ancestorLadder.find((level) => level.selected);
    const selectedPriceProbe = onionSample?.priceAssociationDiagnostics.find(
      (candidate) => candidate.selected,
    );

    expect(extraction.snapshot.items).toHaveLength(1);
    expect(extraction.snapshot.items[0]).toMatchObject({
      itemId: "10447842",
      title: "Fresh Yellow Onions, 3 lb Bag",
      quantity: 1,
      unitPrice: 3.44,
      lineTotal: 3.44,
    });
    expect(extraction.snapshot.subtotal).toBe(3.44);
    expect(onionSample).toMatchObject({
      accepted: true,
      chosenRootStrategy: "product-identity-lca",
      parsedQuantity: 1,
      parsedPrice: 3.44,
      priceStatus: "resolved",
      insideAuthoritativeActiveCartContainer: true,
    });
    expect(selectedLevel).toMatchObject({
      safeAttributes: { "data-testid": "cart-line-identity-controls" },
      hasPriceLikeContent: false,
      quantityCandidates: [1],
      itemIds: ["10447842"],
    });
    expect(selectedPriceProbe).toMatchObject({
      safeAttributes: {
        "data-automation-id": "product-price",
        "aria-label": "current price $3.44",
      },
      parsedCurrencyCandidates: [3.44],
      insideActiveCart: true,
      insideSummary: false,
      insideRecommendation: false,
      insideSavedForLater: false,
      insidePromotion: false,
      reason: "selected item-local price",
    });
    expect(selectedPriceProbe?.nearestCommonAncestor?.safeAttributes).toMatchObject({
      "data-testid": "cart-row-associated-price",
    });
  });

  it("treats sfl-grid and sfl-line-items as hard saved-for-later boundaries", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionMissingItemPriceCartFixtureHtml),
    );
    const pokemonDiagnostics = extraction.diagnostics.excludedProductSamples.filter(
      (sample) => sample.itemId === "19994265476",
    );

    expect(extraction.snapshot.items.map((item) => item.itemId)).toEqual(["10447842"]);
    expect(extraction.diagnostics.samples.map((sample) => sample.itemId)).toEqual(["10447842"]);
    expect(pokemonDiagnostics.length).toBeGreaterThan(0);
    expect(
      pokemonDiagnostics.every((sample) => sample.rejectionReason === "excluded saved for later"),
    ).toBe(true);
    expect(pokemonDiagnostics.some((sample) => sample.hasRemoveControl)).toBe(true);
    expect(
      pokemonDiagnostics.flatMap((sample) =>
        sample.ancestorLadder.map((level) => level.insideAuthoritativeActiveCartContainer),
      ),
    ).not.toContain(true);
  });

  it.each([
    ["$3.07", "3", "07", 3.07],
    ["$3.44", "3", "44", 3.44],
    ["$9.82", "9", "82", 9.82],
    ["$7.47", "7", "47", 7.47],
  ])(
    "parses split item price %s without concatenating dollars and cents",
    (_label, dollars, cents, expected) => {
      const extraction = extractWalmartCartSnapshot(
        documentFromHtml(splitPriceCartHtml({ dollars, cents })),
      );

      expect(extraction.snapshot.items[0]?.unitPrice).toBe(expected);
      expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(
        Number(`${dollars}${cents}.${cents}`),
      );
      expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(7.2);
    },
  );

  it("uses current split price instead of Was price or unit price", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(
        splitPriceCartHtml({
          dollars: "9",
          cents: "97",
          ariaLabel: "current price $9.97 Was $14.97",
          extraPriceMarkup: "<span>Was $14.97</span>",
        }),
      ),
    );

    expect(extraction.snapshot.items[0]?.unitPrice).toBe(9.97);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(14.97);
    expect(extraction.snapshot.items[0]?.unitPrice).not.toBe(7.2);
    expect(extraction.diagnostics.samples[0]?.priceCandidates).toContain(9.97);
    expect(extraction.diagnostics.samples[0]?.priceCandidates).toContain(14.97);
  });

  it("accepts a real cart item with Remove and quantity stepper even when Save for later is omitted", () => {
    const extraction = extractWalmartCartSnapshot(
      documentFromHtml(walmartLiveOnionCartRemoveOnlyFixtureHtml),
    );

    expect(extraction.snapshot.items).toHaveLength(1);
    expect(extraction.snapshot.items[0]).toMatchObject({
      itemId: "10447842",
      title: "Fresh Yellow Onions, 3 lb Bag",
      quantity: 1,
      unitPrice: 3.44,
    });
    expect(extraction.diagnostics.samples[0]).toMatchObject({
      hasRemoveControl: true,
      hasSaveForLaterControl: false,
      hasDecrementControl: true,
      hasIncrementControl: true,
      accepted: true,
    });
  });

  it("does not interpret Walmart+ same-day promotional copy or an unselected Delivery tab as fulfillment delivery", () => {
    const context = retailerContextFromFixture(walmartLiveBreadCartFixtureHtml, "cart-doc", "cart");

    expect(context.fulfillmentMode).toBe("pickup");
    expect(context.selectedStoreText).toBe("Phoenix N Metro Parkway W Supercenter");
    expect(context.storeDetectionSource).not.toMatch(/promotion|recommend/i);
  });

  it("returns temporarily unavailable when the cart page lacks an authoritative store label", () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const cartContext = retailerContextFromFixture(
      walmartLiveBreadCartStoreUnavailableFixtureHtml,
      "cart-doc",
      "cart",
    );
    const verification = compareStoreContextToExpected(expectedStore, cartContext, {
      tabId: 44,
      expectedDocumentNonce: "cart-doc",
    });

    expect(cartContext.fulfillmentMode).toBe("unknown");
    expect(verification.status).toBe("STORE_CONTEXT_TEMPORARILY_UNAVAILABLE");
    expect(verification.observedStore).toBeNull();
  });

  it("rejects generic pickup options heading residue as a cart store name while preserving pickup mode", () => {
    const context = retailerContextFromFixture(walmartLiveOnionCartFixtureHtml, "cart-doc", "cart");

    expect(context.fulfillmentMode).toBe("pickup");
    expect(context.selectedStoreText).toBeNull();
    expect(context.selectedStoreConfirmed).toBe(false);
    expect(context.storeContext).toBeNull();
    expect(context.diagnostic).toBe("STORE_LOCATION_NOT_VISIBLE");
    expect(JSON.stringify(context)).not.toContain("and options heading");
  });

  it("does not make an exact item write fail when cart-page store context is unavailable", async () => {
    await withDom(
      walmartLiveBreadCartStoreUnavailableFixtureHtml,
      "https://www.walmart.com/cart",
      async () => {
        const results = await reconcileCartQuantities({
          planId: "00000000-0000-4000-8000-000000000001",
          summary: "One loaf.",
          budget: null,
          estimatedSubtotal: 1.62,
          items: [approvedBreadItem()],
          expectedStore: storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc"),
          sourceHash: "0".repeat(64),
          approvalToken: "signed-token-not-validated-in-content",
        });

        expect(results[0]).toMatchObject({
          requestId: "bread",
          status: "added",
          verifiedQuantity: 1,
          message: "Verified final cart quantity.",
        });
      },
    );
  });

  it("still fails actual selected-store and selected-fulfillment changes", () => {
    const expectedStore = storeFromFixture(walmartPhoenixSearchStoreFixtureHtml, "expected-doc");
    const storeMismatch = compareStoreContextToExpected(
      expectedStore,
      retailerContextFromFixture(walmartLiveBreadCartDifferentStoreFixtureHtml, "cart-doc", "cart"),
      { tabId: 44, expectedDocumentNonce: "cart-doc" },
    );
    const fulfillmentChange = compareStoreContextToExpected(
      expectedStore,
      retailerContextFromFixture(
        walmartLiveBreadCartDeliverySelectedFixtureHtml,
        "delivery-doc",
        "cart",
      ),
      { tabId: 44, expectedDocumentNonce: "delivery-doc" },
    );

    expect(storeMismatch.status).toBe("CONFIRMED_DIFFERENT_STORE");
    expect(fulfillmentChange.status).toBe("FULFILLMENT_CHANGED");
  });

  it("verifies approved quantity delta and keeps existing cart items distinct", () => {
    const before = cartSnapshot([
      {
        itemId: "9101",
        title: "Great Value Tortilla Chips, 13 oz",
        quantity: 1,
        productUrl: "https://www.walmart.com/ip/Great-Value-Tortilla-Chips-13-oz/9101",
      },
    ]);
    const after = cartSnapshot([
      {
        itemId: "9101",
        title: "Great Value Tortilla Chips, 13 oz",
        quantity: 1,
        productUrl: "https://www.walmart.com/ip/Great-Value-Tortilla-Chips-13-oz/9101",
      },
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
    ]);

    expect(cartQuantityDeltaForApprovedItem(before, after, approvedBreadItem())).toBe(1);
    expect(cartQuantityForApprovedItem(after, approvedBreadItem())).toBe(1);
    expect(unexpectedNewCartLines(before, after, approvedBreadItem())).toEqual([]);
  });

  it("verifies exact delta when the same approved item already existed before Add", () => {
    const before = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
    ]);
    const after = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 2,
        productUrl,
      },
    ]);

    expect(cartQuantityDeltaForApprovedItem(before, after, approvedBreadItem())).toBe(1);
    expect(unexpectedNewCartLines(before, after, approvedBreadItem())).toEqual([]);
  });

  it("keeps unexpected item detection active", () => {
    const before = cartSnapshot([]);
    const after = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
      {
        itemId: "9101",
        title: "Great Value Tortilla Chips, 13 oz",
        quantity: 1,
        productUrl: "https://www.walmart.com/ip/Great-Value-Tortilla-Chips-13-oz/9101",
      },
    ]);

    expect(
      unexpectedNewCartLines(before, after, approvedBreadItem()).map((item) => item.itemId),
    ).toEqual(["9101"]);
  });

  it("polls through incomplete post-Add snapshots and confirms bread without a repeat Add", async () => {
    const baseline = cartSnapshot([]);
    const breadCart = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
    ]);
    const addClicks = 1;
    const reader = sequenceReader([
      verificationSnapshot(cartSnapshot([]), {
        acceptedCartItemCount: 0,
        actualCartItemRootCount: 0,
        parsedSummaryItemCount: 1,
        itemIds: ["10315752"],
        parsedQuantities: [],
      }),
      verificationSnapshot(breadCart),
      verificationSnapshot(breadCart),
    ]);

    const result = await waitForApprovedCartDelta({
      baselineCart: baseline,
      approvedItem: approvedBreadItem(),
      expectedDelta: 1,
      readCartVerificationSnapshot: reader.read,
      ...fakePollingClock(),
    });

    expect(result.code).toBe("CART_VERIFICATION_CONFIRMED");
    expect(result.verifiedQuantity).toBe(1);
    expect(result.diagnostics.attemptCount).toBe(3);
    expect(result.diagnostics.expectedIdentitySeen).toBe(true);
    expect(result.diagnostics.noRepeatClickConfirmed).toBe(true);
    expect(result.diagnostics.checkoutInvoked).toBe(false);
    expect(reader.readCount()).toBe(3);
    expect(addClicks).toBe(1);
  });

  it("confirms an egg delta from a bread baseline while unchanged unrelated lines remain stable", async () => {
    const chipsUrl = "https://www.walmart.com/ip/Great-Value-Tortilla-Chips-13-oz/9101";
    const baseline = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
      {
        itemId: "9101",
        title: "Great Value Tortilla Chips, 13 oz",
        quantity: 1,
        productUrl: chipsUrl,
      },
    ]);
    const finalCart = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
      {
        itemId: "9101",
        title: "Great Value Tortilla Chips, 13 oz",
        quantity: 1,
        productUrl: chipsUrl,
      },
      {
        itemId: "103020312",
        title: "Great Value White Large Eggs, 12 Count",
        quantity: 1,
        productUrl: "https://www.walmart.com/ip/seort/103020312",
      },
    ]);
    const reader = sequenceReader([
      verificationSnapshot(cartSnapshot([]), {
        acceptedCartItemCount: 0,
        actualCartItemRootCount: 0,
        parsedSummaryItemCount: 3,
        itemIds: ["10315752", "103020312"],
        parsedQuantities: [],
      }),
      verificationSnapshot(finalCart),
      verificationSnapshot(finalCart),
    ]);

    const result = await waitForApprovedCartDelta({
      baselineCart: baseline,
      approvedItem: approvedEggsItem(),
      expectedDelta: 1,
      readCartVerificationSnapshot: reader.read,
      ...fakePollingClock(),
    });

    expect(result.code).toBe("CART_VERIFICATION_CONFIRMED");
    expect(cartQuantityForApprovedItem(result.snapshot.cart, approvedBreadItem())).toBe(1);
    expect(cartQuantityForApprovedItem(result.snapshot.cart, approvedEggsItem())).toBe(1);
    expect(result.snapshot.cart.subtotal).toBeNull();
    expect(result.snapshot.cart.items.find((item) => item.itemId === "9101")?.quantity).toBe(1);
  });

  it("requires stable confirmation when the correct item flickers between transient snapshots", async () => {
    const baseline = cartSnapshot([]);
    const breadCart = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
    ]);
    const reader = sequenceReader([
      verificationSnapshot(breadCart),
      verificationSnapshot(cartSnapshot([]), {
        acceptedCartItemCount: 0,
        actualCartItemRootCount: 0,
        parsedSummaryItemCount: 1,
        itemIds: ["10315752"],
      }),
      verificationSnapshot(breadCart),
      verificationSnapshot(breadCart),
    ]);

    const result = await waitForApprovedCartDelta({
      baselineCart: baseline,
      approvedItem: approvedBreadItem(),
      expectedDelta: 1,
      readCartVerificationSnapshot: reader.read,
      ...fakePollingClock(),
    });

    expect(result.code).toBe("CART_VERIFICATION_CONFIRMED");
    expect(result.diagnostics.attemptCount).toBe(4);
    expect(result.diagnostics.stabilityCount).toBe(2);
  });

  it("stops polling on unexpected cart lines and quantity-exceeded observations", async () => {
    const baseline = cartSnapshot([]);
    const unexpectedReader = sequenceReader([
      verificationSnapshot(
        cartSnapshot([
          {
            itemId: "10315752",
            title: "Great Value White Sandwich Bread, 20 oz",
            quantity: 1,
            productUrl,
          },
          {
            itemId: "9101",
            title: "Great Value Tortilla Chips, 13 oz",
            quantity: 1,
            productUrl: "https://www.walmart.com/ip/Great-Value-Tortilla-Chips-13-oz/9101",
          },
        ]),
      ),
    ]);
    const quantityReader = sequenceReader([
      verificationSnapshot(
        cartSnapshot([
          {
            itemId: "10315752",
            title: "Great Value White Sandwich Bread, 20 oz",
            quantity: 2,
            productUrl,
          },
        ]),
      ),
    ]);

    await expect(
      waitForApprovedCartDelta({
        baselineCart: baseline,
        approvedItem: approvedBreadItem(),
        expectedDelta: 1,
        readCartVerificationSnapshot: unexpectedReader.read,
        ...fakePollingClock(),
      }),
    ).resolves.toMatchObject({
      code: "CART_VERIFICATION_UNEXPECTED_ITEM",
      unexpectedLine: expect.objectContaining({ itemId: "9101" }),
    });
    await expect(
      waitForApprovedCartDelta({
        baselineCart: baseline,
        approvedItem: approvedBreadItem(),
        expectedDelta: 1,
        readCartVerificationSnapshot: quantityReader.read,
        ...fakePollingClock(),
      }),
    ).resolves.toMatchObject({
      code: "CART_VERIFICATION_QUANTITY_EXCEEDED",
      verifiedQuantity: 2,
    });
  });

  it("times out safely without cart-control clicks when the cart never hydrates", async () => {
    const baseline = cartSnapshot([]);
    const controlClicks = 0;
    const reader = sequenceReader([
      verificationSnapshot(cartSnapshot([]), {
        acceptedCartItemCount: 0,
        actualCartItemRootCount: 0,
        parsedSummaryItemCount: 1,
        itemIds: ["10315752"],
        parsedQuantities: [],
      }),
    ]);

    const result = await waitForApprovedCartDelta({
      baselineCart: baseline,
      approvedItem: approvedBreadItem(),
      expectedDelta: 1,
      readCartVerificationSnapshot: reader.read,
      timeoutMs: 1_200,
      pollIntervalMs: 600,
      ...fakePollingClock(),
    });

    expect(result.code).toBe("CART_VERIFICATION_TIMEOUT");
    expect(result.verifiedQuantity).toBe(0);
    expect(result.diagnostics.terminalVerificationCode).toBe("CART_VERIFICATION_TIMEOUT");
    expect(result.diagnostics.checkoutInvoked).toBe(false);
    expect(controlClicks).toBe(0);
  });

  it("waits through an incomplete final snapshot and verifies the two-item final cart", async () => {
    const finalCart = cartSnapshot([
      {
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        quantity: 1,
        productUrl,
      },
      {
        itemId: "103020312",
        title: "Great Value White Large Eggs, 12 Count",
        quantity: 1,
        productUrl: "https://www.walmart.com/ip/seort/103020312",
      },
    ]);
    const reader = sequenceReader([
      verificationSnapshot(cartSnapshot([]), {
        acceptedCartItemCount: 0,
        actualCartItemRootCount: 0,
        parsedSummaryItemCount: 2,
        itemIds: ["10315752", "103020312"],
      }),
      verificationSnapshot(finalCart),
      verificationSnapshot(finalCart),
    ]);

    const result = await waitForStableFinalCart({
      approvedItems: [approvedBreadItem(), approvedEggsItem()],
      expectedFinalQuantities: { bread: 1, eggs: 1 },
      readCartVerificationSnapshot: reader.read,
      ...fakePollingClock(),
    });

    expect(result.code).toBe("CART_VERIFICATION_CONFIRMED");
    expect(result.snapshot.cart.items.map((item) => item.itemId)).toEqual([
      "10315752",
      "103020312",
    ]);
    expect(result.snapshot.cart.items.map((item) => item.quantity)).toEqual([1, 1]);
    expect(result.snapshot.cart.subtotal).toBeNull();
    expect(result.diagnostics.stabilityCount).toBe(2);
    expect(shouldPreserveVerifiedAddResult("CART_VERIFICATION_TIMEOUT", "added", "failed")).toBe(
      true,
    );
    expect(shouldPreserveVerifiedAddResult("CART_VERIFICATION_CONFIRMED", "added", "failed")).toBe(
      false,
    );
    expect(shouldPreserveVerifiedAddResult("CART_VERIFICATION_CHALLENGE", "added", "failed")).toBe(
      false,
    );
  });

  it("analyzes the current cart without clicks, quantity changes, removals, or checkout", () => {
    const html = walmartLiveBreadCartFixtureHtml.replace(
      "</aside>",
      '<button id="checkout">Checkout</button></aside>',
    );
    return withDom(html, "https://www.walmart.com/cart", () => {
      let clicks = 0;
      for (const control of Array.from(document.querySelectorAll("button"))) {
        control.addEventListener("click", () => {
          clicks += 1;
        });
      }

      const analysis = analyzeCurrentCartPage("cart-doc");

      expect(clicks).toBe(0);
      expect(analysis.diagnostics.zeroWriteActions).toBe(true);
      expect(analysis.diagnostics.checkoutInvoked).toBe(false);
      expect(analysis.diagnostics.itemIds).toEqual(["10315752"]);
      expect(analysis.diagnostics.selectedFulfillmentMode).toBe("pickup");
    });
  });

  it("analyzes the live onion cart fixture read-only with no cart-control invocation", () => {
    const html = walmartLiveOnionCartFixtureHtml.replace(
      "</aside>",
      '<button id="checkout">Checkout</button></aside>',
    );
    return withDom(html, "https://www.walmart.com/cart", () => {
      let clicks = 0;
      for (const control of Array.from(document.querySelectorAll("button"))) {
        control.addEventListener("click", () => {
          clicks += 1;
        });
      }

      const analysis = analyzeCurrentCartPage("onion-doc");

      expect(clicks).toBe(0);
      expect(analysis.cart).toMatchObject({
        itemCount: 1,
        subtotal: 3.44,
        challengeDetected: false,
      });
      expect(analysis.diagnostics.itemIds).toEqual(["10447842"]);
      expect(analysis.diagnostics.selectedFulfillmentMode).toBe("pickup");
      expect(analysis.diagnostics.selectedStoreText).toBeNull();
      expect(analysis.diagnostics.storeContextStatus).toBe("temporarily_unavailable");
      expect(analysis.diagnostics.zeroWriteActions).toBe(true);
      expect(analysis.diagnostics.checkoutInvoked).toBe(false);
    });
  });

  it("analyzes the null-price onion cart fixture read-only with no cart-control invocation", () => {
    const html = walmartLiveOnionMissingItemPriceCartFixtureHtml.replace(
      "</aside>",
      '<button id="checkout">Checkout</button></aside>',
    );
    return withDom(html, "https://www.walmart.com/cart", () => {
      let clicks = 0;
      for (const control of Array.from(document.querySelectorAll("button, a[role='button']"))) {
        control.addEventListener("click", () => {
          clicks += 1;
        });
      }

      const analysis = analyzeCurrentCartPage("onion-doc");

      expect(clicks).toBe(0);
      expect(analysis.cart).toMatchObject({
        itemCount: 1,
        subtotal: null,
        challengeDetected: false,
      });
      expect(analysis.diagnostics.itemIds).toEqual(["10447842"]);
      expect(analysis.diagnostics.acceptedCartItemCount).toBe(1);
      expect(analysis.diagnostics.parsedPrices).toEqual([null]);
      expect(analysis.diagnostics.zeroWriteActions).toBe(true);
      expect(analysis.diagnostics.checkoutInvoked).toBe(false);
    });
  });

  it("keeps SMARTCART_LIVE_WRITES_ENABLED=false enforced in config parsing", () => {
    const config = loadConfig({
      OPENAI_API_KEY: "configured",
      SMARTCART_ALLOWED_ORIGIN: "chrome-extension://smartcart",
      SMARTCART_APPROVAL_SECRET: "approval-secret-with-more-than-thirty-two-characters",
      SMARTCART_LIVE_WRITES_ENABLED: "false",
    } as NodeJS.ProcessEnv);

    expect(config.liveWritesEnabled).toBe(false);
  });
});

function documentFromHtml(html: string): Document {
  return new JSDOM(html, { url: "https://www.walmart.com/cart", pretendToBeVisual: true }).window
    .document;
}

async function withDom<T>(html: string, url: string, run: () => Promise<T> | T): Promise<T> {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  const previous = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    MutationObserver: (globalThis as any).MutationObserver,
    NodeFilter: (globalThis as any).NodeFilter,
  };
  Object.defineProperty(dom.window.document, "readyState", {
    value: "complete",
    configurable: true,
  });
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).NodeFilter = dom.window.NodeFilter;
  try {
    return await run();
  } finally {
    (globalThis as any).window = previous.window;
    (globalThis as any).document = previous.document;
    (globalThis as any).MutationObserver = previous.MutationObserver;
    (globalThis as any).NodeFilter = previous.NodeFilter;
    dom.window.close();
  }
}

function retailerContextFromFixture(
  html: string,
  documentNonce: string,
  pageType: RetailerContext["pageType"],
): RetailerContext {
  const dom = new JSDOM(html, { url: "https://www.walmart.com/cart", pretendToBeVisual: true });
  try {
    const store = detectWalmartStoreContext(dom.window.document, {
      documentNonce,
      observedAt: "2026-07-31T00:00:00.000Z",
      pageType,
    });
    return {
      isWalmart: true,
      pageType,
      fulfillmentMode: store.fulfillmentMode,
      selectedStoreText: store.selectedStoreText,
      selectedStoreConfirmed: store.selectedStoreConfirmed,
      storeDetectionSource: store.storeDetectionSource,
      normalizedStoreKey: store.normalizedStoreKey,
      visibleStoreId: store.visibleStoreId,
      storeContext: store.storeContext,
      documentNonce,
      signedInHint: true,
      challengeDetected: false,
      currentUrl: "https://www.walmart.com/cart",
      ...(store.diagnostic ? { diagnostic: store.diagnostic } : {}),
    };
  } finally {
    dom.window.close();
  }
}

function storeFromFixture(html: string, documentNonce: string): WalmartStoreSnapshot {
  const context = retailerContextFromFixture(html, documentNonce, "search");
  const store = confirmedStoreSnapshotFromContext(context, 44);
  if (!store) {
    throw new Error("Fixture did not produce a confirmed store.");
  }
  return store;
}

function approvedBreadItem(): ApprovedCartPlanItem {
  return {
    requestId: "bread",
    requestedItem: "white bread",
    candidateId: "cand-bread",
    itemId: "10315752",
    title: "Great Value White Sandwich Bread, 20 oz",
    sizeText: "20 oz",
    productUrl,
    canonicalProductUrl: productUrl,
    quantity: 1,
    unitPrice: 1.62,
    estimatedLineTotal: 1.62,
  };
}

function approvedOnionItem(): ApprovedCartPlanItem {
  return {
    requestId: "onion",
    requestedItem: "yellow onions",
    candidateId: "cand-onion",
    itemId: "10447842",
    title: "Fresh Yellow Onions, 3 lb Bag",
    sizeText: "3 lb",
    productUrl: "https://www.walmart.com/ip/seort/10447842",
    canonicalProductUrl: "https://www.walmart.com/ip/seort/10447842",
    quantity: 1,
    unitPrice: 3.44,
    estimatedLineTotal: 3.44,
  };
}

function approvedEggsItem(): ApprovedCartPlanItem {
  return {
    requestId: "eggs",
    requestedItem: "large eggs",
    candidateId: "cand-eggs",
    itemId: "103020312",
    title: "Great Value White Large Eggs, 12 Count",
    sizeText: "12 Count",
    productUrl: "https://www.walmart.com/ip/seort/103020312",
    canonicalProductUrl: "https://www.walmart.com/ip/seort/103020312",
    quantity: 1,
    unitPrice: 1.47,
    estimatedLineTotal: 1.47,
  };
}

function cartSnapshot(
  items: Array<{
    itemId: string | null;
    title: string;
    quantity: number;
    productUrl: string | null;
  }>,
): CartSnapshot {
  return {
    items: items.map((item) => ({
      ...item,
      unitPrice: item.itemId === "10315752" ? 1.62 : 2.24,
      lineTotal: item.itemId === "10315752" ? 1.62 * item.quantity : 2.24 * item.quantity,
    })),
    subtotal: null,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    challengeDetected: false,
  };
}

function verificationSnapshot(
  cart: CartSnapshot,
  overrides: Partial<Omit<CartVerificationSnapshot, "cart">> = {},
): CartVerificationSnapshot {
  return cartVerificationSnapshotFromCart(cart, overrides);
}

function sequenceReader(snapshots: CartVerificationSnapshot[]): {
  read: () => Promise<CartVerificationSnapshot>;
  readCount: () => number;
} {
  let index = 0;
  return {
    read: async () => {
      const snapshot = snapshots[Math.min(index, snapshots.length - 1)];
      index += 1;
      if (!snapshot) {
        throw new Error("No cart verification snapshots configured.");
      }
      return snapshot;
    },
    readCount: () => index,
  };
}

function fakePollingClock(): {
  now: () => number;
  delay: (ms: number) => Promise<void>;
} {
  let currentTime = 0;
  return {
    now: () => currentTime,
    delay: async (ms: number) => {
      currentTime += ms;
    },
  };
}

function splitPriceCartHtml({
  dollars,
  cents,
  ariaLabel = `current price $${dollars}.${cents}`,
  extraPriceMarkup = "",
}: {
  dollars: string;
  cents: string;
  ariaLabel?: string;
  extraPriceMarkup?: string;
}): string {
  const itemId = `900${dollars}${cents}`;
  return `
<!doctype html>
<html>
  <body>
    <main>
      <section data-testid="active-cart-items" aria-label="Cart items">
        <article data-testid="cart-card" aria-label="Split Price Test Item">
          <a href="/ip/Split-Price-Test-Item/${itemId}" data-testid="cart-item-title">
            <span>Split Price Test Item, 1 ct</span>
          </a>
          <div data-testid="cart-item-price" aria-label="${ariaLabel}">
            <span class="price-characteristic">$${dollars}</span>
            <span class="price-mantissa">${cents}</span>
            ${extraPriceMarkup}
          </div>
          <span data-testid="unit-price">7.2 cents/oz</span>
          <div data-testid="quantity-stepper" aria-label="Quantity controls">
            <button aria-label="Remove one Split Price Test Item">-</button>
            <span aria-label="Quantity 1">1</span>
            <button aria-label="Add one Split Price Test Item">+</button>
          </div>
          <button aria-label="Remove Split Price Test Item">Remove</button>
          <button aria-label="Save for later Split Price Test Item">Save for later</button>
        </article>
      </section>
    </main>
  </body>
</html>`;
}
