import type {
  ApprovedCartPlan,
  CandidateRequest,
  CartExecutionReport,
  CartSnapshot,
  ProductCandidate,
  RetailerContext,
  SearchStatus
} from "@smartcart/contracts";

export interface RetailerConnector {
  getContext(): Promise<RetailerContext>;
  searchProducts(query: string): Promise<SearchStatus>;
  getCandidates(request: CandidateRequest): Promise<ProductCandidate[]>;
  getCart(): Promise<CartSnapshot>;
  commitApprovedPlan(plan: ApprovedCartPlan): Promise<CartExecutionReport>;
}
