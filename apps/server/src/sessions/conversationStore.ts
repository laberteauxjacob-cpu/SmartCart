import { randomUUID } from "node:crypto";
import type { ProductCandidate, ToolCall } from "@smartcart/contracts";

export interface RegisteredCandidate {
  candidateId: string;
  itemId: string | null;
  canonicalProductUrl: string;
  title: string;
  normalizedTitle: string;
  brand: string | null;
  sizeText: string | null;
  currentPrice: number | null;
  unitPriceText: string | null;
  inStock: boolean;
  fulfillmentText: string | null;
  sponsored: boolean;
  addButtonVisible: boolean;
  sourceQuery: string;
  observedAt: string;
}

export interface ConversationSession {
  id: string;
  lastResponseId: string | null;
  pendingToolCalls: ToolCall[];
  candidates: Map<string, RegisteredCandidate>;
  createdAt: Date;
  updatedAt: Date;
}

export class ConversationStore {
  private readonly sessions = new Map<string, ConversationSession>();

  public getOrCreate(id?: string): ConversationSession {
    if (id) {
      const existing = this.sessions.get(id);
      if (existing) {
        existing.updatedAt = new Date();
        return existing;
      }
    }
    const session: ConversationSession = {
      id: randomUUID(),
      lastResponseId: null,
      pendingToolCalls: [],
      candidates: new Map(),
      createdAt: new Date(),
      updatedAt: new Date()
    };
    this.sessions.set(session.id, session);
    return session;
  }

  public update(session: ConversationSession): void {
    session.updatedAt = new Date();
    this.sessions.set(session.id, session);
  }

  public delete(id: string): boolean {
    return this.sessions.delete(id);
  }
}

export function normalizeCandidateTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function registerCandidate(
  session: ConversationSession,
  candidate: ProductCandidate,
  sourceQuery: string,
  observedAt = new Date()
): RegisteredCandidate {
  const record: RegisteredCandidate = {
    candidateId: candidate.candidateId,
    itemId: candidate.itemId,
    canonicalProductUrl: candidate.productUrl,
    title: candidate.title,
    normalizedTitle: normalizeCandidateTitle(candidate.title),
    brand: candidate.brand,
    sizeText: candidate.sizeText,
    currentPrice: candidate.currentPrice,
    unitPriceText: candidate.unitPriceText,
    inStock: candidate.inStock,
    fulfillmentText: candidate.fulfillmentText,
    sponsored: candidate.sponsored,
    addButtonVisible: candidate.addButtonVisible,
    sourceQuery,
    observedAt: observedAt.toISOString()
  };
  session.candidates.set(record.candidateId, record);
  return record;
}

export function getFreshCandidate(
  session: ConversationSession,
  candidateId: string,
  maxAgeMs = 2 * 60 * 60 * 1000
): RegisteredCandidate {
  const candidate = session.candidates.get(candidateId);
  if (!candidate) {
    throw new Error(`Unknown or cross-conversation candidate ID: ${candidateId}.`);
  }
  const observedAt = Date.parse(candidate.observedAt);
  if (!Number.isFinite(observedAt) || Date.now() - observedAt > maxAgeMs) {
    throw new Error(`Stale candidate ID: ${candidateId}.`);
  }
  return candidate;
}
