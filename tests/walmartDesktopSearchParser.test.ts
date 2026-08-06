import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import type { ProductCandidate } from "@smartcart/contracts";
import {
  analyzeCurrentSearchPage,
  getVisibleProductCandidates,
} from "../apps/extension/src/content/walmart/walmartSearchParser.js";
import { resolveEditableCartProposal } from "../apps/server/src/agent/proposalResolver.js";
import { createApprovedCartPlan } from "../apps/server/src/security/approval.js";
import type { ConversationSession } from "../apps/server/src/sessions/conversationStore.js";
import { registerCandidate } from "../apps/server/src/sessions/conversationStore.js";
import {
  extractWalmartSearchCandidates,
  type WalmartSearchParserDiagnostics,
} from "../packages/retailer-core/src/index.js";
import {
  MockWalmartConnector,
  walmartDesktopBreadSearchFixtureHtml,
  walmartDesktopCrossContaminationFixtureHtml,
  walmartGenericInStoreHomeFixtureHtml,
} from "../packages/test-fixtures/src/index.js";

const breadSearchUrl = "https://www.walmart.com/search?q=cheap%20white%20bread%20loaf";
const secret = "desktop-parser-test-secret-with-more-than-thirty-two-characters";

describe("Walmart desktop search candidate extraction", () => {
  it("discovers normal desktop bread product cards with optional fields missing", () => {
    const result = extractFixture(walmartDesktopBreadSearchFixtureHtml);
    const titles = result.candidates.map((candidate) => candidate.title);

    expect(titles).toContain("Sola Non GMO Gluten Free Bread, 14 oz");
    expect(titles).toContain("Sara Lee Texas Toast Bread, 24 oz");
    expect(titles).toContain("Canyon Bakehouse Mountain White Gluten Free Bread, 18 oz");
    expect(result.diagnostics.finalParserStatus).toBe("accepted_candidates");
    expect(result.diagnostics.acceptedCandidateCount).toBeGreaterThanOrEqual(4);
  });

  it("treats image, title, and tracking links for the same item as one identity", () => {
    const saraLee = candidateByItemId(
      extractFixture(walmartDesktopBreadSearchFixtureHtml).candidates,
      "8201",
    );

    expect(saraLee.title).toBe("Sara Lee Texas Toast Bread, 24 oz");
    expect(saraLee.productUrl).toBe(
      "https://www.walmart.com/ip/Sara-Lee-Texas-Toast-Bread-24-oz/8201",
    );
    expect(saraLee.itemId).toBe("8201");
  });

  it("rejects broad multi-product ancestors in favor of smaller coherent roots", () => {
    const result = extractFixture(walmartDesktopCrossContaminationFixtureHtml);

    expect(result.candidates.map((candidate) => candidate.itemId)).toEqual(["8201", "8301"]);
    expect(
      result.diagnostics.samples.some((sample) => sample.uniqueCanonicalIdentitiesInRoot > 1),
    ).toBe(false);
  });

  it("keeps Sara Lee title, price, URL, and item ID from the same card", () => {
    const saraLee = candidateByItemId(
      extractFixture(walmartDesktopBreadSearchFixtureHtml).candidates,
      "8201",
    );

    expect(saraLee).toMatchObject({
      title: "Sara Lee Texas Toast Bread, 24 oz",
      currentPrice: 4.17,
      itemId: "8201",
      productUrl: "https://www.walmart.com/ip/Sara-Lee-Texas-Toast-Bread-24-oz/8201",
    });
  });

  it("does not cross-contaminate Canyon Bakehouse data into Sara Lee", () => {
    const candidates = extractFixture(walmartDesktopCrossContaminationFixtureHtml).candidates;
    const saraLee = candidateByItemId(candidates, "8201");

    expect(saraLee.title).not.toContain("Canyon");
    expect(saraLee.currentPrice).toBe(4.17);
  });

  it("parses split and accessible current prices without rating, review, size, or unit-price contamination", () => {
    const candidates = extractFixture(walmartDesktopBreadSearchFixtureHtml).candidates;

    expect(candidateByItemId(candidates, "8201").currentPrice).toBe(4.17);
    expect(candidateByItemId(candidates, "8301").currentPrice).toBe(6.47);
    expect(candidateByItemId(candidates, "8201").currentPrice).not.toBe(4.6);
    expect(candidateByItemId(candidates, "8201").currentPrice).not.toBe(24);
    expect(candidateByItemId(candidates, "8201").unitPriceText).toBe("$0.17/oz");
  });

  it("extracts sponsored cards and never returns a sponsored carousel as one mixed candidate", () => {
    const result = extractFixture(walmartDesktopBreadSearchFixtureHtml);
    const sponsored = result.candidates.filter((candidate) => candidate.sponsored);

    expect(sponsored.map((candidate) => candidate.itemId)).toEqual(["8101", "8102"]);
    expect(
      result.candidates.every((candidate) => !candidate.title.includes("Sola Sweet Oat Sola Non")),
    ).toBe(true);
  });

  it("does not require optional rating, unit price, brand, size, fulfillment, or Add button", () => {
    const canyon = candidateByItemId(
      extractFixture(walmartDesktopBreadSearchFixtureHtml).candidates,
      "8301",
    );

    expect(canyon.title).toBe("Canyon Bakehouse Mountain White Gluten Free Bread, 18 oz");
    expect(canyon.rating).toBeNull();
    expect(canyon.unitPriceText).toBeNull();
    expect(canyon.brand).toBeNull();
    expect(canyon.fulfillmentText).toBeNull();
    expect(canyon.addButtonVisible).toBe(true);
  });

  it("ignores persistent skeleton cards after loaded products", () => {
    const result = extractFixture(walmartDesktopBreadSearchFixtureHtml);

    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.diagnostics.rejectionCounts["missing canonical URL"]).toBe(0);
  });

  it("keeps candidate IDs stable when desktop results reorder", () => {
    const original = extractFixture(walmartDesktopBreadSearchFixtureHtml).candidates;
    const reorderedHtml = walmartDesktopBreadSearchFixtureHtml.replace(
      /<article data-testid="item-card" data-item-id="8201"[\s\S]*?<\/article>\s*<article data-testid="item-card" data-item-id="8301"[\s\S]*?<\/article>/,
      (match) => {
        const articles = match.match(/<article[\s\S]*?<\/article>/g) ?? [];
        return `${articles[1] ?? ""}${articles[0] ?? ""}`;
      },
    );
    const reordered = extractFixture(reorderedHtml).candidates;
    const idsByItemId = new Map(
      original.map((candidate) => [candidate.itemId, candidate.candidateId]),
    );

    for (const candidate of reordered) {
      expect(candidate.candidateId).toBe(idsByItemId.get(candidate.itemId));
    }
  });

  it("blocks candidate parsing on non-search pages and rejects malicious URLs", () => {
    const nonSearch = extractWalmartSearchCandidates(
      new JSDOM(walmartGenericInStoreHomeFixtureHtml).window.document,
      {
        pageType: "home",
        pageUrl: "https://www.walmart.com/",
      },
    );
    const malicious = extractFixture(`
      <!doctype html><html><body><main>
        <article data-testid="item-card">
          <a href="javascript:alert(1)">Bad Bread</a>
          <a href="https://example.com/ip/Bad-Bread/9999">Bad Bread</a>
          <div aria-label="current price $1.00"></div>
        </article>
      </main></body></html>`);

    expect(nonSearch.candidates).toEqual([]);
    expect(nonSearch.diagnostics.finalParserStatus).toBe("not_search_page");
    expect(malicious.candidates).toEqual([]);
  });

  it("retries during bounded hydration instead of immediately returning zero", async () => {
    await withDom(
      '<!doctype html><html><body><main data-testid="search-results"></main></body></html>',
      breadSearchUrl,
      async (dom) => {
        const promise = getVisibleProductCandidates("cheap white bread loaf", 8);
        dom.window.setTimeout(() => {
          dom.window.document.querySelector("main")?.insertAdjacentHTML(
            "beforeend",
            `<article data-testid="item-card" data-item-id="8401">
              <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/8401">
                <span data-automation-id="product-title">Great Value White Sandwich Bread, 20 oz</span>
              </a>
              <div aria-label="current price $1.42"></div>
            </article>`,
          );
        }, 60);

        const output = await promise;

        expect(output.candidates[0]).toMatchObject({
          itemId: "8401",
          title: "Great Value White Sandwich Bread, 20 oz",
          currentPrice: 1.42,
        });
      },
    );
  });

  it("returns sanitized parser diagnostics without OpenAI, writes, or raw HTML", async () => {
    await withDom(walmartDesktopBreadSearchFixtureHtml, breadSearchUrl, () => {
      const analysis = analyzeCurrentSearchPage("document-abcdef12", "12345678");
      const serialized = JSON.stringify(analysis);

      expect(analysis.diagnostics.ipLinksFound).toBeGreaterThan(0);
      expect(analysis.diagnostics.samples[0]).toHaveProperty("canonicalProductPath");
      expect(serialized).not.toContain("<article");
      expect(serialized).not.toContain("cookie");
      expect(serialized).not.toContain("sk-");
    });
  });

  it("preserves registry authority, read-only cart safety, and checkout blocking", async () => {
    const candidates = extractFixture(walmartDesktopBreadSearchFixtureHtml).candidates;
    const saraLee = candidateByItemId(candidates, "8201");
    const session = createSession();
    registerCandidate(session, saraLee, "cheap white bread loaf");
    const resolved = resolveEditableCartProposal(session, {
      summary: "Tampered proposal",
      budget: null,
      estimatedSubtotal: 0.01,
      items: [
        {
          requestId: "bread",
          requestedItem: "cheap white bread loaf",
          candidateId: saraLee.candidateId,
          itemId: "9999",
          title: "Wrong Bread",
          brand: null,
          sizeText: null,
          productUrl: "https://www.walmart.com/ip/Wrong-Bread/9999",
          quantity: 1,
          unitPrice: 0.01,
          estimatedLineTotal: 0.01,
          reason: "User selected bread",
          confidence: "high",
          alternatives: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    });
    const plan = createApprovedCartPlan(resolved, secret);
    const connector = new MockWalmartConnector([saraLee]);
    const before = await connector.getCart();
    await connector.searchProducts("cheap white bread loaf");
    await connector.getCandidates({ requestedItem: "cheap white bread loaf", maximumResults: 8 });
    const after = await connector.getCart();

    expect(plan.items[0]).toMatchObject({
      itemId: "8201",
      title: "Sara Lee Texas Toast Bread, 24 oz",
      productUrl: "https://www.walmart.com/ip/Sara-Lee-Texas-Toast-Bread-24-oz/8201",
      unitPrice: 4.17,
    });
    expect(before.items).toHaveLength(0);
    expect(after.items).toHaveLength(0);
    expect(connector.checkoutInvoked).toBe(false);
  });
});

function extractFixture(html: string): {
  candidates: ProductCandidate[];
  diagnostics: WalmartSearchParserDiagnostics;
} {
  const dom = new JSDOM(html, { url: breadSearchUrl, pretendToBeVisual: true });
  return extractWalmartSearchCandidates(dom.window.document, {
    maximumResults: 12,
    pageUrl: breadSearchUrl,
    pageType: "search",
  });
}

function candidateByItemId(candidates: ProductCandidate[], itemId: string): ProductCandidate {
  const candidate = candidates.find((entry) => entry.itemId === itemId);
  if (!candidate) {
    throw new Error(`Missing candidate ${itemId}`);
  }
  return candidate;
}

async function withDom<T>(
  html: string,
  url: string,
  run: (dom: JSDOM) => Promise<T> | T,
): Promise<T> {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  const previous = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    MutationObserver: (globalThis as any).MutationObserver,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  try {
    return await run(dom);
  } finally {
    (globalThis as any).window = previous.window;
    (globalThis as any).document = previous.document;
    (globalThis as any).MutationObserver = previous.MutationObserver;
    dom.window.close();
  }
}

function createSession(): ConversationSession {
  return {
    id: "desktop-search-parser-session",
    activeTurnId: null,
    status: "idle",
    lastOpenAIResponseId: null,
    responseHistory: [],
    modelLineageStatus: "attached",
    detachedResponseIdSuffix: null,
    authoritativeContinuationContext: null,
    activeProposalOrigin: null,
    activeProposalHash: null,
    activeProposalManifestId: null,
    activeProposalLifecycle: null,
    pendingToolCalls: [],
    processedToolOutputs: new Map(),
    processedToolOutputBatches: new Map(),
    candidates: new Map(),
    latestConfirmedStore: null,
    shoppingJob: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}
