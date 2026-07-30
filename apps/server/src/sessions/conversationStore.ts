import { randomUUID } from "node:crypto";
import type { ToolCall } from "@smartcart/contracts";

export interface ConversationSession {
  id: string;
  lastResponseId: string | null;
  pendingToolCalls: ToolCall[];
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
