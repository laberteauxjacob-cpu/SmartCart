import type {
  CartProposal,
  CartProposalAlternative,
  CartProposalItem,
  ModelCartProposal
} from "@smartcart/contracts";
import { CartProposalSchema, ModelCartProposalSchema } from "@smartcart/contracts";
import type { ConversationSession, RegisteredCandidate } from "../sessions/conversationStore.js";
import { getFreshCandidate } from "../sessions/conversationStore.js";

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function alternativeFromCandidate(candidate: RegisteredCandidate): CartProposalAlternative {
  return {
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    title: candidate.title,
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    currentPrice: candidate.currentPrice,
    unitPriceText: candidate.unitPriceText,
    inStock: candidate.inStock,
    fulfillmentText: candidate.fulfillmentText,
    productUrl: candidate.canonicalProductUrl,
    addButtonVisible: candidate.addButtonVisible
  };
}

function itemFromCandidate(
  modelItem: ModelCartProposal["items"][number],
  candidate: RegisteredCandidate,
  alternatives: CartProposalAlternative[]
): CartProposalItem {
  const estimatedLineTotal =
    candidate.currentPrice === null ? null : roundMoney(candidate.currentPrice * modelItem.quantity);
  return {
    requestId: modelItem.requestId,
    requestedItem: modelItem.requestedItem,
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    title: candidate.title,
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    productUrl: candidate.canonicalProductUrl,
    quantity: modelItem.quantity,
    unitPrice: candidate.currentPrice,
    estimatedLineTotal,
    reason: modelItem.reason,
    confidence: modelItem.confidence,
    availability: candidate.fulfillmentText,
    alternatives
  };
}

export function resolveModelCartProposal(
  session: ConversationSession,
  modelProposal: ModelCartProposal
): CartProposal {
  const parsed = ModelCartProposalSchema.parse(modelProposal);
  const items = parsed.items.map((modelItem) => {
    const candidate = getFreshCandidate(session, modelItem.candidateId);
    const alternatives = modelItem.alternativeCandidateIds.map((candidateId) =>
      alternativeFromCandidate(getFreshCandidate(session, candidateId))
    );
    return itemFromCandidate(modelItem, candidate, alternatives);
  });
  const estimatedSubtotal = roundMoney(
    items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0)
  );
  return CartProposalSchema.parse({
    summary: parsed.summary,
    budget: parsed.budget,
    estimatedSubtotal,
    items,
    estimatedSavingsNotes: parsed.estimatedSavingsNotes,
    warnings: parsed.warnings
  });
}

export function resolveEditableCartProposal(
  session: ConversationSession,
  proposal: CartProposal
): CartProposal {
  const parsed = CartProposalSchema.parse(proposal);
  const items = parsed.items.map((item) => {
    const candidate = getFreshCandidate(session, item.candidateId);
    const alternatives = item.alternatives
      .map((alternative) => getFreshCandidate(session, alternative.candidateId))
      .map(alternativeFromCandidate);
    return itemFromCandidate(
      {
        requestId: item.requestId,
        requestedItem: item.requestedItem,
        candidateId: item.candidateId,
        quantity: item.quantity,
        reason: item.reason,
        confidence: item.confidence,
        alternativeCandidateIds: item.alternatives.map((alternative) => alternative.candidateId)
      },
      candidate,
      alternatives
    );
  });
  const estimatedSubtotal = roundMoney(
    items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0)
  );
  return CartProposalSchema.parse({
    ...parsed,
    estimatedSubtotal,
    items
  });
}
