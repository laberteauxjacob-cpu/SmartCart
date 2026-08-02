import type { CartProposal, ProductCandidate } from "@smartcart/contracts";
import { CartProposalSchema } from "@smartcart/contracts";
import { roundMoney } from "@smartcart/retailer-core";

function findCandidate(candidates: ProductCandidate[], candidateId: string): ProductCandidate {
  const candidate = candidates.find((item) => item.candidateId === candidateId);
  if (!candidate) {
    throw new Error(`Missing mock candidate ${candidateId}`);
  }
  return candidate;
}

export function buildSampleAcceptanceProposal(candidates: ProductCandidate[]): CartProposal {
  const selections = [
    { candidateId: "cand-ground-beef", requestedItem: "80/20 ground beef", quantity: 1 },
    { candidateId: "cand-buns", requestedItem: "hamburger buns", quantity: 1 },
    { candidateId: "cand-cheese", requestedItem: "cheese slices", quantity: 1 },
    { candidateId: "cand-tortillas", requestedItem: "flour tortillas", quantity: 1 },
    { candidateId: "cand-chicken", requestedItem: "boneless chicken breast", quantity: 1 },
    { candidateId: "cand-broccoli", requestedItem: "frozen broccoli", quantity: 3 },
    { candidateId: "cand-eggs", requestedItem: "breakfast eggs", quantity: 1 },
    { candidateId: "cand-oatmeal", requestedItem: "breakfast oats", quantity: 1 },
    { candidateId: "cand-apples", requestedItem: "fruit snacks", quantity: 1 },
    { candidateId: "cand-chips", requestedItem: "snacks for quesadillas", quantity: 1 }
  ];

  const items = selections.map((selection) => {
    const candidate = findCandidate(candidates, selection.candidateId);
    const lineTotal =
      candidate.currentPrice === null
        ? null
        : roundMoney(candidate.currentPrice * selection.quantity);
    return {
      requestId: selection.requestedItem.replace(/[^a-z0-9]+/gi, "-").toLowerCase(),
      requestedItem: selection.requestedItem,
      candidateId: candidate.candidateId,
      itemId: candidate.itemId,
      title: candidate.title,
      brand: candidate.brand,
      sizeText: candidate.sizeText,
      productUrl: candidate.productUrl,
      quantity: selection.quantity,
      unitPrice: candidate.currentPrice,
      estimatedLineTotal: lineTotal,
      reason:
        selection.candidateId === "cand-ground-beef"
          ? "The 2 lb package fits smash burgers for two adults without buying excess meat."
          : "This is an in-stock practical package size that keeps the plan under budget.",
      confidence: "high" as const,
      availability: candidate.fulfillmentText,
      alternatives: []
    };
  });

  const estimatedSubtotal = roundMoney(
    items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0)
  );

  return CartProposalSchema.parse({
    summary: "Four days of groceries for two adults with burgers, quesadillas, chicken meals, breakfasts, and snacks.",
    budget: 100,
    estimatedSubtotal,
    items,
    estimatedSavingsNotes: ["Skipped ketchup and rice because the user said they already have them."],
    warnings: ["Prices and availability must be verified in the user's selected Walmart store."]
  });
}
