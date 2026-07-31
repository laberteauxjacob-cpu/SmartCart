import type {
  ApprovedCartPlan,
  CandidateRequest,
  CartExecutionReport,
  CartLine,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  SearchStatus
} from "@smartcart/contracts";
import type { RetailerConnector } from "@smartcart/retailer-core";
import { mockCandidates } from "./mockWalmartFixtures.js";

export class MockWalmartConnector implements RetailerConnector {
  public checkoutInvoked = false;
  private readonly candidates: ProductCandidate[];
  private readonly cartLines = new Map<string, CartLine>();
  private lastQuery = "";

  public constructor(candidates: ProductCandidate[] = mockCandidates) {
    this.candidates = candidates;
  }

  public async getContext(): Promise<RetailerContext> {
    return {
      isWalmart: true,
      pageType: "home",
      fulfillmentMode: "pickup",
      selectedStoreText: "Mesa Supercenter",
      selectedStoreConfirmed: true,
      storeDetectionSource: "header-accessible-name",
      signedInHint: true,
      challengeDetected: false,
      currentUrl: "https://www.walmart.com/"
    };
  }

  public async searchProducts(query: string): Promise<SearchStatus> {
    this.lastQuery = query;
    return {
      query,
      pageLoaded: true,
      challengeDetected: false,
      startingPageType: "home",
      resultingPageType: "search",
      startingUrl: "https://www.walmart.com/",
      resultingUrl: `https://www.walmart.com/search?q=${encodeURIComponent(query)}`,
      fulfillmentMode: "pickup",
      selectedStoreText: "Mesa Supercenter",
      storeDetectionSource: "header-accessible-name",
      searchMethod: "direct-url-fallback",
      contentScriptReady: true,
      productCardCount: this.candidates.length
    };
  }

  public async getCandidates(request: CandidateRequest): Promise<ProductCandidate[]> {
    const terms = `${request.requestedItem} ${this.lastQuery}`.toLowerCase();
    const matching = this.candidates.filter((candidate) => {
      const haystack = `${candidate.title} ${candidate.brand ?? ""}`.toLowerCase();
      return terms
        .split(/\s+/)
        .filter((term) => term.length > 2)
        .some((term) => haystack.includes(term));
    });
    return (matching.length > 0 ? matching : this.candidates).slice(0, request.maximumResults);
  }

  public async getCart(): Promise<CartSnapshot> {
    const items = Array.from(this.cartLines.values());
    return {
      items,
      subtotal: items.reduce((sum, item) => sum + (item.lineTotal ?? 0), 0),
      itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
      challengeDetected: false
    };
  }

  public async commitApprovedPlan(plan: ApprovedCartPlan): Promise<CartExecutionReport> {
    const results = plan.items.map((item) => {
      const candidate = this.candidates.find((entry) => entry.productUrl === item.productUrl);
      if (!candidate?.inStock) {
        return {
          requestId: item.requestId,
          itemId: item.itemId,
          title: item.title,
          requestedQuantity: item.quantity,
          verifiedQuantity: 0,
          status: "failed" as const,
          message: "The approved item is unavailable in the mock store."
        };
      }
      this.cartLines.set(item.productUrl, {
        itemId: item.itemId,
        title: item.title,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.estimatedLineTotal,
        productUrl: item.productUrl
      });
      return {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity: item.quantity,
        status: "added" as const,
        message: "Added exactly as approved in the mock connector."
      };
    });
    const finalCart = await this.getCart();
    const allAdded = results.every((result) => result.status === "added");
    return {
      planId: plan.planId,
      status: allAdded ? "completed" : "partial",
      checkoutInvoked: false,
      results,
      finalCart,
      subtotalVerified: true,
      warnings: []
    };
  }
}
