import type {
  BatchSearchResult,
  BatchSearchWalmartRequest,
  CartLine,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  ToolCall,
} from "@smartcart/contracts";
import {
  BatchSearchCache,
  clampBatchSearchConcurrency,
  consolidateShoppingManifest,
  existingCartSatisfiesRequest,
  rankProductCandidatesForRequest,
  selectBudgetAwareCandidates,
  type BatchRankedProductCandidate,
  type ShoppingManifestRequest,
} from "@smartcart/retailer-core/walmart-batch-shopping";
import { describe, expect, it } from "vitest";
import {
  executeWalmartBatchSearch,
  type WalmartBatchSearchDeps,
} from "../apps/extension/src/background/walmartBatchSearch.js";
import {
  evaluateManifestCartCoverage,
  requestWithManifestCartCoverage,
} from "../apps/extension/src/background/manifestCartCoverage.js";
import { runSmartCartConversationLoop } from "../apps/extension/src/sidepanel/conversationLoop.js";

describe("batch shopping workflow helpers", () => {
  it("consolidates repeated meal ingredients into stable capped requests", () => {
    const requests: ShoppingManifestRequest[] = [
      manifestRequest("onion-a", "yellow onions", "yellow onions", "1 onion", "3 lb bag", [
        "tacos",
      ]),
      manifestRequest("onion-b", "yellow onions", "yellow onions", "2 onions", "3 lb bag", [
        "soup",
      ]),
      ...Array.from({ length: 30 }, (_, index) =>
        manifestRequest(
          `req-${index}`,
          `ingredient ${index}`,
          `ingredient ${index}`,
          "1",
          "standard package",
          ["weekly plan"],
        ),
      ),
    ];

    const consolidated = consolidateShoppingManifest(requests, 25);

    expect(consolidated).toHaveLength(25);
    expect(consolidated[0]).toMatchObject({
      requestId: "onion-a",
      ingredient: "yellow onions",
      mealUses: ["tacos", "soup"],
    });
    expect(consolidated[0]?.quantityNeededText).toContain("1 onion");
    expect(consolidated[0]?.quantityNeededText).toContain("2 onions");
  });

  it("clamps batch search concurrency to the safe 1-4 range with default 3", () => {
    expect(clampBatchSearchConcurrency(undefined)).toBe(3);
    expect(clampBatchSearchConcurrency(0)).toBe(1);
    expect(clampBatchSearchConcurrency("3")).toBe(3);
    expect(clampBatchSearchConcurrency(99)).toBe(4);
  });

  it("ranks practical organic candidates ahead of sponsored huge bulk options", () => {
    const ranked = rankProductCandidatesForRequest({
      query: "yellow onions",
      ingredient: "yellow onions",
      preferredPackageText: "3 lb bag",
      maximumCandidates: 3,
      candidates: [
        candidate("cand-bulk", "Sponsored Yellow Onions, 20 lb Bag", {
          itemId: "2000",
          sizeText: "20 lb",
          currentPrice: 12,
          sponsored: true,
        }),
        candidate("cand-practical", "Fresh Yellow Onions, 3 lb Bag", {
          itemId: "3000",
          sizeText: "3 lb",
          currentPrice: 3.44,
          sponsored: false,
        }),
      ],
    });

    expect(ranked[0]?.candidateId).toBe("cand-practical");
    expect(ranked[0]?.localScoreExplanation).toContain("package");
  });

  it("re-optimizes from existing alternatives before exceeding a budget", () => {
    const expensive = rankedCandidate("cand-expensive", "Name Brand Pasta Sauce", 10, 92);
    const affordable = rankedCandidate("cand-affordable", "Store Brand Pasta Sauce", 3, 74);

    const selection = selectBudgetAwareCandidates(
      [{ requestId: "sauce", required: true, candidates: [expensive, affordable] }],
      5,
    );

    expect(selection.selectedCandidateIds.sauce).toBe("cand-affordable");
    expect(selection.overBudget).toBe(false);
  });

  it("keeps short-lived search cache store-aware and invalidates on store change", () => {
    let now = 1000;
    const cache = new BatchSearchCache<string>(10 * 60 * 1000, () => now);
    const storeA = storeContext("store-a").storeContext!;
    const storeB = storeContext("store-b").storeContext!;
    const key = {
      query: "eggs",
      store: storeA,
      fulfillmentMode: "pickup" as const,
      preferredPackageText: "dozen",
      schemaVersion: "extension-a",
    };

    cache.set(key, "cached-eggs");
    expect(cache.get(key)).toBe("cached-eggs");
    cache.invalidateForStoreChange(storeB);
    expect(cache.get(key)).toBeNull();
    cache.set(key, "fresh-eggs");
    now += 11 * 60 * 1000;
    expect(cache.get(key)).toBeNull();
  });

  it("detects current-cart items without mutating the cart", () => {
    const line = {
      itemId: "10447842",
      title: "Fresh Yellow Onions, 3 lb Bag",
      quantity: 1,
      unitPrice: 3.44,
      lineTotal: 3.44,
      productUrl: "https://www.walmart.com/ip/Fresh-Yellow-Onions-3-lb-Bag/10447842",
    };

    expect(
      existingCartSatisfiesRequest(line, { ingredient: "yellow onions", query: "yellow onions" }),
    ).toBe(true);
  });
});

describe("extension batch search runner", () => {
  it("runs bounded concurrent temporary search tabs, retries only failed requests, and preserves partial results", async () => {
    const stats = makeRunnerStats();
    const requests = makeBatchRequests(["milk", "eggs", "rice", "beans", "apples"]);
    const attemptByRequest = new Map<string, number>();
    const deps = makeDeps(stats, {
      searchRequestInTab: async (_tabId, request) => {
        stats.activeSearches += 1;
        stats.maxActiveSearches = Math.max(stats.maxActiveSearches, stats.activeSearches);
        await delay(5);
        stats.activeSearches -= 1;
        const attempt = attemptByRequest.get(request.requestId) ?? 0;
        attemptByRequest.set(request.requestId, attempt + 1);
        if (request.requestId === "eggs" && attempt === 0) {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_REDIRECTED_TO_HOME" };
        }
        if (request.requestId === "rice") {
          return { status: "failed", candidates: [], diagnosticCode: "SEARCH_NAVIGATION_FAILED" };
        }
        if (request.requestId === "beans") {
          return { status: "no_results", candidates: [], diagnosticCode: "NO_RESULTS" };
        }
        return {
          status: "complete",
          candidates: [candidate(`cand-${request.requestId}`, `${request.query} product`)],
          diagnosticCode: null,
        };
      },
    });

    const output = await executeWalmartBatchSearch(
      { jobId: "weekly", requests, refresh: false },
      deps,
    );

    expect(output.status).toBe("partial");
    expect(output.completedCount).toBe(3);
    expect(output.failedCount).toBe(2);
    expect(output.internalSearchCount).toBe(7);
    expect(output.retryCount).toBe(2);
    expect(stats.maxActiveSearches).toBeLessThanOrEqual(3);
    expect(stats.openedTabs).toHaveLength(7);
    expect(stats.closedTabs).toEqual(stats.openedTabs);
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
  });

  it("uses existing cart and cache hits without opening search tabs", async () => {
    const stats = makeRunnerStats();
    const context = storeContext("store-a");
    const cache = new BatchSearchCache<BatchSearchResult>(10 * 60 * 1000, () => 1000);
    cache.set(
      {
        query: "eggs",
        store: context.storeContext!,
        fulfillmentMode: "pickup",
        preferredPackageText: "standard package",
        schemaVersion: "extension-a",
      },
      {
        requestId: "cached-old",
        query: "eggs",
        status: "complete",
        candidates: [rankedCandidate("cand-eggs", "Large White Eggs, 12 ct", 2.52, 88)],
        diagnosticCode: null,
        cacheHit: false,
        retryCount: 0,
      },
    );
    const deps = makeDeps(stats, {
      context,
      cache,
      cart: {
        items: [
          {
            itemId: "10447842",
            title: "Fresh Yellow Onions, 3 lb Bag",
            quantity: 1,
            unitPrice: 3.44,
            lineTotal: 3.44,
            productUrl: "https://www.walmart.com/ip/Fresh-Yellow-Onions-3-lb-Bag/10447842",
          },
        ],
        subtotal: 3.44,
        itemCount: 1,
        challengeDetected: false,
      },
    });

    const output = await executeWalmartBatchSearch(
      {
        jobId: "cached-week",
        requests: makeBatchRequests(["yellow onions", "eggs"]),
        refresh: false,
      },
      deps,
    );

    expect(output.completedCount).toBe(2);
    expect(output.cacheHitCount).toBe(1);
    expect(output.internalSearchCount).toBe(0);
    expect(stats.openedTabs).toEqual([]);
    expect(output.results[0]).toMatchObject({ status: "already_satisfied" });
    expect(output.results[1]).toMatchObject({ requestId: "eggs", cacheHit: true });
    expect(output.existingCartItems).toHaveLength(1);
  });

  it("calculates recipe-manifest existing-cart coverage quantitatively before search", async () => {
    const butterRequest = recipeRequirementRequest({
      requirementId: "req-butter-unsalted",
      ingredientId: "butter-unsalted",
      displayName: "Unsalted butter",
      remainingValue: 13.770833,
      unit: "pound",
    });
    const milkRequest = recipeRequirementRequest({
      requirementId: "req-milk-whole",
      ingredientId: "milk-whole",
      displayName: "Whole milk",
      remainingValue: 2.703125,
      unit: "gallon",
    });

    const butterCoverage = evaluateManifestCartCoverage(
      [cartLine("Great Value Unsalted Butter, 16 oz Box, 4 Sticks", 1)],
      butterRequest,
    );
    const milkCoverage = evaluateManifestCartCoverage(
      [cartLine("Great Value Whole Vitamin D Milk, 1 Gallon", 1)],
      milkRequest,
    );
    const fullCoverage = evaluateManifestCartCoverage(
      [cartLine("Great Value Unsalted Butter, 16 oz Box, 4 Sticks", 2)],
      recipeRequirementRequest({
        requirementId: "req-small-butter",
        ingredientId: "butter-unsalted",
        displayName: "Unsalted butter",
        remainingValue: 1.5,
        unit: "pound",
      }),
    );
    const unresolved = evaluateManifestCartCoverage(
      [cartLine("Great Value Unsalted Butter Family Pack", 1)],
      butterRequest,
    );
    const saltedMismatch = evaluateManifestCartCoverage(
      [cartLine("Great Value Salted Butter, 16 oz Box", 1)],
      butterRequest,
    );

    expect(butterCoverage).toMatchObject({
      status: "partially_covered",
      existingCoveredQuantity: { value: 1, unit: "pound" },
      remainingQuantity: { value: 12.770833, unit: "pound" },
    });
    expect(milkCoverage).toMatchObject({
      status: "partially_covered",
      existingCoveredQuantity: { value: 1, unit: "gallon" },
      remainingQuantity: { value: 1.703125, unit: "gallon" },
    });
    expect(requestWithManifestCartCoverage(butterRequest, butterCoverage)?.quantityNeededText).toBe(
      "12.7708 pound",
    );
    expect(fullCoverage).toMatchObject({
      status: "fully_covered",
      existingCoveredQuantity: { value: 1.5, unit: "pound" },
      remainingQuantity: { value: 0, unit: "pound" },
    });
    expect(unresolved).toMatchObject({
      status: "unresolved",
      existingCoveredQuantity: { value: 0, unit: "pound" },
    });
    expect(unresolved?.diagnosticCodes).toContain("PACKAGE_CONTENT_UNRESOLVED");
    expect(saltedMismatch).toMatchObject({
      status: "not_present",
      existingCoveredQuantity: { value: 0, unit: "pound" },
      remainingQuantity: { value: 13.770833, unit: "pound" },
    });
  });

  it("does not skip recipe-manifest search when existing cart coverage is only partial", async () => {
    const stats = makeRunnerStats();
    let searchedQuantityText: string | null = null;
    const deps = makeDeps(stats, {
      cart: {
        items: [cartLine("Great Value Unsalted Butter, 16 oz Box, 4 Sticks", 1)],
        subtotal: 4,
        itemCount: 1,
        challengeDetected: false,
      },
      searchRequestInTab: async (_tabId, request) => {
        searchedQuantityText = request.quantityNeededText;
        return {
          status: "complete",
          candidates: [candidate("cand-butter", "Great Value Unsalted Butter, 16 oz Box")],
          diagnosticCode: null,
        };
      },
    });

    const output = await executeWalmartBatchSearch(
      {
        mode: "recipe_manifest",
        jobId: "recipe-butter",
        manifestId: "manifest-a",
        requirementIds: ["req-butter-unsalted"],
        requests: [
          recipeRequirementRequest({
            requirementId: "req-butter-unsalted",
            ingredientId: "butter-unsalted",
            displayName: "Unsalted butter",
            remainingValue: 13.770833,
            unit: "pound",
          }),
        ],
        refresh: false,
      },
      deps,
    );

    expect(stats.openedTabs).toHaveLength(1);
    expect(searchedQuantityText).toBe("12.7708 pound");
    expect(output.results[0]).toMatchObject({
      status: "complete",
      manifestCartCoverage: {
        status: "partially_covered",
        existingCoveredQuantity: { value: 1, unit: "pound" },
        remainingQuantity: { value: 12.770833, unit: "pound" },
      },
    });
  });

  it("stops scheduling new requests after a Walmart challenge and closes opened tabs", async () => {
    const stats = makeRunnerStats();
    const deps = makeDeps(stats, {
      concurrency: 2,
      searchRequestInTab: async (_tabId, request) =>
        request.requestId === "milk"
          ? { status: "challenge", candidates: [], diagnosticCode: "WALMART_CHALLENGE_OR_LOGIN" }
          : {
              status: "complete",
              candidates: [candidate(`cand-${request.requestId}`, `${request.query} product`)],
              diagnosticCode: null,
            },
    });

    const output = await executeWalmartBatchSearch(
      {
        jobId: "challenge-week",
        requests: makeBatchRequests(["milk", "eggs", "rice", "beans"]),
        refresh: false,
      },
      deps,
    );

    expect(output.status).toBe("challenge");
    expect(output.internalSearchCount).toBe(2);
    expect(stats.closedTabs).toEqual(stats.openedTabs);
    expect(
      output.results
        .slice(2)
        .every((result) => result.diagnosticCode === "BATCH_STOPPED_FOR_CHALLENGE"),
    ).toBe(true);
  });
});

describe("batch conversation loop", () => {
  it("treats a 12-item batch as one tool step with aggregated progress", async () => {
    const itemNames = Array.from({ length: 12 }, (_, index) => `item-${index}`);
    const requests = makeBatchRequests(itemNames);
    const toolCall: ToolCall = {
      callId: "call_batch",
      toolName: "batch_search_walmart_products",
      arguments: { jobId: "weekly", requests, refresh: false },
      turnId: "00000000-0000-4000-8000-000000000001",
      openAIResponseId: "resp_batch",
    };
    const statuses: string[] = [];
    const progressPhases: string[] = [];
    let postCount = 0;
    let executeCount = 0;
    let proposalItemCount = 0;
    const batchMetrics = {
      internalSearchCount: 12,
      searchConcurrency: 3,
      elapsedMs: 90000,
      candidateCount: 36,
    };

    await runSmartCartConversationLoop({
      initialConversationId: null,
      payload: { message: "Plan meals and shop for the week." },
      postChat: async () => {
        postCount += 1;
        if (postCount === 1) {
          return {
            conversationId: "00000000-0000-4000-8000-000000000010",
            turnId: toolCall.turnId,
            assistantText: null,
            toolCalls: [toolCall],
            cartProposal: null,
            approvedPlan: null,
            status: "requires_tools",
          };
        }
        return {
          conversationId: "00000000-0000-4000-8000-000000000010",
          turnId: toolCall.turnId,
          assistantText: null,
          toolCalls: [],
          cartProposal: {
            items: requests.map((request) => ({
              requestId: request.requestId,
              candidateId: `cand-${request.requestId}`,
            })),
          } as never,
          approvedPlan: null,
          status: "proposal_ready",
        };
      },
      executeTool: async () => {
        executeCount += 1;
        return {
          jobId: "weekly",
          batchId: "batch-1",
          status: "complete",
          results: requests.map((request) => ({
            requestId: request.requestId,
            query: request.query,
            status: "complete",
            candidates: [
              rankedCandidate(`cand-${request.requestId}`, `${request.query} product`, 2.5, 88),
              rankedCandidate(
                `alt-${request.requestId}-1`,
                `${request.query} alternative`,
                2.95,
                82,
              ),
              rankedCandidate(
                `alt-${request.requestId}-2`,
                `${request.query} value pack`,
                3.25,
                78,
              ),
            ],
            diagnosticCode: null,
            cacheHit: false,
            retryCount: 0,
          })),
          completedCount: 12,
          failedCount: 0,
          elapsedMs: batchMetrics.elapsedMs,
          internalSearchCount: batchMetrics.internalSearchCount,
          searchConcurrency: batchMetrics.searchConcurrency,
          candidateCount: batchMetrics.candidateCount,
          cacheHitCount: 0,
          retryCount: 0,
          existingCartItems: [],
          zeroWriteActions: true,
          checkoutInvoked: false,
        };
      },
      onResponse: () => undefined,
      onAssistantText: () => undefined,
      onStatus: (status) => statuses.push(status),
      onShoppingProgress: (progress) => progressPhases.push(progress.phase),
      onProposalReady: (response) => {
        proposalItemCount = Number(response.cartProposal?.items?.length ?? 0);
      },
      onError: (message) => {
        throw new Error(message);
      },
    });

    expect(executeCount).toBe(1);
    expect(postCount).toBe(2);
    expect(batchMetrics).toMatchObject({
      internalSearchCount: 12,
      searchConcurrency: 3,
      elapsedMs: 90000,
      candidateCount: 36,
    });
    expect(proposalItemCount).toBe(12);
    expect(statuses).toEqual(["Searching Walmart for 12 groceries in one batch..."]);
    expect(progressPhases).toEqual(["BATCH_SEARCHING", "OPTIMIZING_CART"]);
  });

  it("keeps a 25-item manifest from expanding into 50 model/tool steps", async () => {
    const requests = makeBatchRequests(
      Array.from({ length: 25 }, (_, index) => `weekly-item-${index}`),
    );
    const toolCall: ToolCall = {
      callId: "call_batch_25",
      toolName: "batch_search_walmart_products",
      arguments: { jobId: "weekly-25", requests, refresh: false },
      turnId: "00000000-0000-4000-8000-000000000031",
      openAIResponseId: "resp_batch_25",
    };
    let postCount = 0;
    let executeCount = 0;

    await runSmartCartConversationLoop({
      initialConversationId: null,
      payload: { message: "Build a large weekly cart." },
      postChat: async () => {
        postCount += 1;
        return postCount === 1
          ? {
              conversationId: "00000000-0000-4000-8000-000000000030",
              turnId: toolCall.turnId,
              assistantText: null,
              toolCalls: [toolCall],
              cartProposal: null,
              approvedPlan: null,
              status: "requires_tools",
            }
          : {
              conversationId: "00000000-0000-4000-8000-000000000030",
              turnId: toolCall.turnId,
              assistantText: "Ready.",
              toolCalls: [],
              cartProposal: null,
              approvedPlan: null,
              status: "completed",
            };
      },
      executeTool: async () => {
        executeCount += 1;
        return {
          jobId: "weekly-25",
          batchId: "batch-25",
          status: "complete",
          results: requests.map((request) => ({
            requestId: request.requestId,
            query: request.query,
            status: "complete",
            candidates: [
              rankedCandidate(`cand-${request.requestId}`, `${request.query} product`, 2.5, 88),
            ],
            diagnosticCode: null,
            cacheHit: false,
            retryCount: 0,
          })),
          completedCount: 25,
          failedCount: 0,
          elapsedMs: 90000,
          internalSearchCount: 25,
          searchConcurrency: 3,
          candidateCount: 25,
          cacheHitCount: 0,
          retryCount: 0,
          existingCartItems: [],
          zeroWriteActions: true,
          checkoutInvoked: false,
        };
      },
      onResponse: () => undefined,
      onAssistantText: () => undefined,
      onStatus: () => undefined,
      onShoppingProgress: () => undefined,
      onProposalReady: () => undefined,
      onError: (message) => {
        throw new Error(message);
      },
    });

    expect(executeCount).toBe(1);
    expect(postCount).toBe(2);
  });

  it("uses a recoverable pause message instead of the old too-many-steps failure", async () => {
    const errors: string[] = [];
    await runSmartCartConversationLoop({
      initialConversationId: null,
      payload: { message: "keep searching" },
      maxSteps: 1,
      postChat: async () => ({
        conversationId: "00000000-0000-4000-8000-000000000020",
        turnId: "00000000-0000-4000-8000-000000000021",
        assistantText: null,
        toolCalls: [
          {
            callId: "call_context",
            toolName: "get_walmart_context",
            arguments: {},
            turnId: "00000000-0000-4000-8000-000000000021",
            openAIResponseId: "resp_context",
          },
        ],
        cartProposal: null,
        approvedPlan: null,
        status: "requires_tools",
      }),
      executeTool: async () => ({
        isWalmart: true,
        pageType: "home",
        fulfillmentMode: "pickup",
        selectedStoreText: "Mesa",
        selectedStoreConfirmed: true,
        storeDetectionSource: "header",
        signedInHint: true,
        challengeDetected: false,
        currentUrl: "https://www.walmart.com/",
      }),
      onResponse: () => undefined,
      onAssistantText: () => undefined,
      onStatus: () => undefined,
      onProposalReady: () => undefined,
      onError: (message) => errors.push(message),
    });

    expect(errors[0]).toContain("paused while preparing your cart");
    expect(errors[0]).toContain("No cart changes were made");
    expect(errors[0]).not.toContain("too many tool steps");
  });
});

function manifestRequest(
  requestId: string,
  ingredient: string,
  searchQuery: string,
  quantityNeededText: string,
  preferredPackageText: string,
  mealUses: string[],
): ShoppingManifestRequest {
  return {
    requestId,
    ingredient,
    searchQuery,
    quantityNeededText,
    preferredPackageText,
    maximumPackages: 1,
    required: true,
    mealUses,
    constraints: [],
    notes: "",
  };
}

function makeBatchRequests(names: string[]): BatchSearchWalmartRequest[] {
  return names.map((name) => ({
    requestId: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    query: name,
    ingredient: name,
    quantityNeededText: "1 package",
    preferredPackageText: "standard package",
    maximumCandidates: 3,
    required: true,
    mealUses: ["weekly plan"],
  }));
}

function recipeRequirementRequest(options: {
  requirementId: string;
  ingredientId: string;
  displayName: string;
  remainingValue: number;
  unit: NonNullable<BatchSearchWalmartRequest["recipeRequirement"]>["remainingQuantity"]["unit"];
}): BatchSearchWalmartRequest {
  return {
    requestId: options.requirementId,
    query: options.displayName,
    ingredient: options.displayName,
    quantityNeededText: `${options.remainingValue} ${options.unit}`,
    preferredPackageText: "standard package",
    maximumCandidates: 3,
    required: true,
    mealUses: ["wedding fixture"],
    manifestId: "manifest-a",
    requirementId: options.requirementId,
    recipeRequirement: {
      manifestId: "manifest-a",
      requirementId: options.requirementId,
      ingredientId: options.ingredientId,
      displayName: options.displayName,
      requiredQuantity: { value: options.remainingValue, unit: options.unit },
      remainingQuantity: { value: options.remainingValue, unit: options.unit },
      requiredQuantityDisplay: `${options.remainingValue} ${options.unit}`,
      remainingQuantityDisplay: `${options.remainingValue} ${options.unit}`,
      densityRegistry: [],
    },
  };
}

function cartLine(title: string, quantity: number): CartLine {
  return {
    itemId: title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60),
    title,
    quantity,
    unitPrice: null,
    lineTotal: null,
    productUrl: "https://www.walmart.com/ip/sanitized/123456",
  };
}

function makeRunnerStats() {
  return {
    activeSearches: 0,
    maxActiveSearches: 0,
    nextTabId: 100,
    openedTabs: [] as number[],
    closedTabs: [] as number[],
  };
}

function makeDeps(
  stats: ReturnType<typeof makeRunnerStats>,
  options: Partial<WalmartBatchSearchDeps> & {
    context?: RetailerContext;
    cart?: CartSnapshot;
    searchRequestInTab?: WalmartBatchSearchDeps["searchRequestInTab"];
  } = {},
): WalmartBatchSearchDeps {
  return {
    concurrency: options.concurrency ?? 3,
    schemaVersion: options.schemaVersion ?? "extension-a",
    now: options.now ?? (() => 1000),
    buildSearchUrl:
      options.buildSearchUrl ??
      ((query) => `https://www.walmart.com/search?q=${encodeURIComponent(query)}`),
    createSearchTab:
      options.createSearchTab ??
      (async () => {
        const id = stats.nextTabId;
        stats.nextTabId += 1;
        stats.openedTabs.push(id);
        return { id };
      }),
    closeTab:
      options.closeTab ??
      (async (tabId) => {
        stats.closedTabs.push(tabId);
      }),
    readCurrentCart:
      options.readCurrentCart ??
      (async () =>
        options.cart ?? {
          items: [],
          subtotal: 0,
          itemCount: 0,
          challengeDetected: false,
        }),
    readCurrentContext:
      options.readCurrentContext ?? (async () => options.context ?? storeContext("store-a")),
    searchRequestInTab:
      options.searchRequestInTab ??
      (async (_tabId, request) => ({
        status: "complete",
        candidates: [candidate(`cand-${request.requestId}`, `${request.query} product`)],
        diagnosticCode: null,
      })),
    ...(options.cache ? { cache: options.cache } : {}),
  };
}

function storeContext(key: string): RetailerContext {
  return {
    isWalmart: true,
    pageType: "search",
    fulfillmentMode: "pickup",
    selectedStoreText: "Mesa Supercenter",
    selectedStoreConfirmed: true,
    storeDetectionSource: "header",
    normalizedStoreKey: key,
    visibleStoreId: key,
    storeContext: {
      fulfillmentMode: "pickup",
      selectedStoreText: "Mesa Supercenter",
      normalizedStoreKey: key,
      visibleStoreId: key,
      selectedStoreConfirmed: true,
      detectionSource: "header",
      tabId: null,
      documentNonce: "doc-a",
      observedAt: "2026-07-31T00:00:00.000Z",
    },
    documentNonce: "doc-a",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/search?q=eggs",
  };
}

function rankedCandidate(
  candidateId: string,
  title: string,
  currentPrice: number,
  localScore: number,
): BatchRankedProductCandidate {
  return {
    ...candidate(candidateId, title, { currentPrice }),
    localScore,
    localScoreExplanation: `${localScore} local score`,
  };
}

function candidate(
  candidateId: string,
  title: string,
  overrides: Partial<ProductCandidate> = {},
): ProductCandidate {
  const itemId =
    overrides.itemId ??
    candidateId
      .replace(/[^0-9]/g, "")
      .padEnd(6, "1")
      .slice(0, 8);
  return {
    candidateId,
    itemId,
    title,
    brand: overrides.brand ?? "Great Value",
    sizeText: overrides.sizeText ?? "1 ct",
    currentPrice: overrides.currentPrice ?? 2.5,
    unitPriceText: overrides.unitPriceText ?? "$2.50/ct",
    rating: overrides.rating ?? 4.5,
    reviewCount: overrides.reviewCount ?? 120,
    sponsored: overrides.sponsored ?? false,
    inStock: overrides.inStock ?? true,
    fulfillmentText: overrides.fulfillmentText ?? "Pickup today",
    productUrl:
      overrides.productUrl ?? `https://www.walmart.com/ip/${encodeURIComponent(title)}/${itemId}`,
    addButtonVisible: overrides.addButtonVisible ?? true,
  };
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
