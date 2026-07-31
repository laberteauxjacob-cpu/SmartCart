import type {
  ApprovedCartPlan,
  CartExecutionReport,
  CartProposal,
  CartProposalAlternative,
  CartProposalItem,
  ChatResponse,
  ToolCall,
  ToolOutput
} from "@smartcart/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  clearStoredConversationId,
  getStoredConversationId,
  setStoredConversationId
} from "../storage/conversationStorage.js";

const SERVER_URL = import.meta.env.VITE_SMARTCART_SERVER_URL ?? "http://127.0.0.1:4317";

type MessageRole = "user" | "assistant" | "status" | "error";

interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
}

interface WalmartStatus {
  ok: boolean;
  text: string;
  selectedStoreText: string | null;
}

interface BackendHealth {
  ok: boolean;
  liveWritesEnabled: boolean;
}

function messageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function postJson<TResponse>(path: string, body: unknown): Promise<TResponse> {
  const response = await fetch(`${SERVER_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return (await response.json()) as TResponse;
}

function toolProgressText(toolCall: ToolCall): string {
  if (toolCall.name === "search_walmart_products") {
    const query = String(toolCall.arguments.query ?? "products");
    return `Searching Walmart for ${query}...`;
  }
  if (toolCall.name === "get_visible_product_candidates") {
    const requestedItem = String(toolCall.arguments.requestedItem ?? "products");
    return `Comparing available ${requestedItem}...`;
  }
  if (toolCall.name === "get_current_cart_snapshot") {
    return "Checking the current Walmart cart...";
  }
  return "Checking the Walmart tab...";
}

export function App() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [backendHealth, setBackendHealth] = useState<BackendHealth>({
    ok: false,
    liveWritesEnabled: false
  });
  const [walmartStatus, setWalmartStatus] = useState<WalmartStatus>({
    ok: false,
    text: "No Walmart tab checked",
    selectedStoreText: null
  });
  const [proposal, setProposal] = useState<CartProposal | null>(null);
  const [approvedPlan, setApprovedPlan] = useState<ApprovedCartPlan | null>(null);
  const [executionReport, setExecutionReport] = useState<CartExecutionReport | null>(null);
  const [diagnostics, setDiagnostics] = useState<unknown[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const subtotalDelta = useMemo(() => {
    if (!proposal?.budget || proposal.estimatedSubtotal === null) {
      return null;
    }
    return Math.round((proposal.budget - proposal.estimatedSubtotal) * 100) / 100;
  }, [proposal]);

  useEffect(() => {
    void getStoredConversationId().then(setConversationId);
    void refreshBackend();
    void refreshWalmartStatus();
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, proposal, executionReport]);

  async function refreshBackend() {
    try {
      const response = await fetch(`${SERVER_URL}/health`);
      const health = (await response.json()) as Partial<BackendHealth>;
      setBackendHealth({
        ok: response.ok && Boolean(health.ok),
        liveWritesEnabled: health.liveWritesEnabled === true
      });
    } catch {
      setBackendHealth({ ok: false, liveWritesEnabled: false });
    }
  }

  async function refreshWalmartStatus() {
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTCART_GET_WALMART_STATUS" });
      setWalmartStatus({
        ok: Boolean(response?.ok),
        text: String(response?.text ?? "Unable to inspect Walmart tab"),
        selectedStoreText: response?.selectedStoreText ?? null
      });
    } catch {
      setWalmartStatus({
        ok: false,
        text: "Unable to reach the extension background worker",
        selectedStoreText: null
      });
    }
  }

  function appendMessage(role: MessageRole, text: string) {
    setMessages((current) => [...current, { id: messageId(), role, text }]);
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) {
      return;
    }
    setInput("");
    setProposal(null);
    setApprovedPlan(null);
    setExecutionReport(null);
    appendMessage("user", trimmed);
    await runConversation({ message: trimmed });
  }

  async function runConversation(payload: {
    message?: string;
    toolOutputs?: ToolOutput[];
  }): Promise<void> {
    setBusy(true);
    try {
      let nextPayload: { message?: string; toolOutputs?: ToolOutput[] } = payload;
      for (let step = 0; step < 24; step += 1) {
        const response = await postJson<ChatResponse>("/api/chat", {
          conversationId: conversationId ?? undefined,
          message: nextPayload.message,
          toolOutputs: nextPayload.toolOutputs ?? []
        });
        setDiagnostics((current) => [...current.slice(-8), response]);
        setConversationId(response.conversationId);
        await setStoredConversationId(response.conversationId);

        if (response.status === "error") {
          appendMessage("error", response.error ?? "SmartCart hit an error.");
          return;
        }
        if (response.assistantText) {
          appendMessage("assistant", response.assistantText);
        }
        if (response.status === "proposal_ready" && response.cartProposal) {
          setProposal(response.cartProposal);
          setApprovedPlan(response.approvedPlan ?? null);
          appendMessage("status", "Your cart is ready to review.");
          return;
        }
        if (response.status === "requires_tools") {
          const outputs: ToolOutput[] = [];
          for (const toolCall of response.toolCalls) {
            appendMessage("status", toolProgressText(toolCall));
            const output = await chrome.runtime.sendMessage({
              type: "SMARTCART_EXECUTE_TOOL",
              toolCall
            });
            outputs.push({ id: toolCall.id, name: toolCall.name, output });
          }
          nextPayload = { toolOutputs: outputs };
          continue;
        }
        return;
      }
      appendMessage("error", "SmartCart stopped after too many tool steps. Please try again.");
    } catch (error) {
      appendMessage("error", error instanceof Error ? error.message : "Unexpected SmartCart error.");
    } finally {
      setBusy(false);
      void refreshBackend();
      void refreshWalmartStatus();
    }
  }

  async function startNewConversation() {
    setConversationId(null);
    setMessages([]);
    setProposal(null);
    setApprovedPlan(null);
    setExecutionReport(null);
    await clearStoredConversationId();
  }

  function updateProposalItem(requestId: string, update: Partial<CartProposalItem>) {
    setProposal((current) => {
      if (!current) {
        return current;
      }
      setApprovedPlan(null);
      const items = current.items.map((item) => {
        if (item.requestId !== requestId) {
          return item;
        }
        const nextItem = { ...item, ...update };
        const lineTotal =
          nextItem.unitPrice === null
            ? null
            : Math.round(nextItem.unitPrice * nextItem.quantity * 100) / 100;
        return { ...nextItem, estimatedLineTotal: lineTotal };
      });
      return {
        ...current,
        items,
        estimatedSubtotal: Math.round(items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0) * 100) / 100
      };
    });
  }

  function removeProposalItem(requestId: string) {
    setProposal((current) => {
      if (!current) {
        return current;
      }
      setApprovedPlan(null);
      const items = current.items.filter((item) => item.requestId !== requestId);
      if (items.length === 0) {
        return null;
      }
      return {
        ...current,
        items,
        estimatedSubtotal: Math.round(items.reduce((sum, item) => sum + (item.estimatedLineTotal ?? 0), 0) * 100) / 100
      };
    });
  }

  function chooseAlternative(item: CartProposalItem, alternative: CartProposalAlternative) {
    updateProposalItem(item.requestId, {
      candidateId: alternative.candidateId,
      itemId: alternative.itemId,
      title: alternative.title,
      brand: alternative.brand,
      sizeText: alternative.sizeText,
      productUrl: alternative.productUrl,
      unitPrice: alternative.currentPrice,
      availability: alternative.fulfillmentText,
      reason: "Selected by the user from returned Walmart alternatives."
    });
  }

  async function buildWalmartCart() {
    if (!proposal || busy) {
      return;
    }
    setBusy(true);
    setExecutionReport(null);
    try {
      appendMessage("status", "Locking the reviewed plan for approval...");
      const approved =
        approvedPlan ??
        (
          await postJson<{ approvedPlan: ApprovedCartPlan }>("/api/proposals/approve", {
            conversationId: conversationId ?? undefined,
            proposal
          })
        ).approvedPlan;
      setApprovedPlan(approved);
      appendMessage(
        "status",
        backendHealth.liveWritesEnabled
          ? `Adding approved item 1 of ${approved.items.length}...`
          : "Verifying approved Walmart items in read-only mode..."
      );
      const report = (await chrome.runtime.sendMessage({
        type: "SMARTCART_COMMIT_PLAN",
        approvedPlan: approved,
        serverUrl: SERVER_URL
      })) as CartExecutionReport;
      setExecutionReport(report);
      appendMessage(
        report.status === "completed" || report.status === "read_only" ? "assistant" : "error",
        report.status === "completed"
          ? "The approved items were added and the cart was verified as accurately as possible."
          : report.status === "read_only"
            ? "Read-only verification finished. SmartCart did not click Add or change the Walmart cart."
          : "SmartCart finished with issues. Review the item-level report below."
      );
    } catch (error) {
      appendMessage("error", error instanceof Error ? error.message : "Could not build the Walmart cart.");
    } finally {
      setBusy(false);
    }
  }

  async function openWalmartCart() {
    await chrome.runtime.sendMessage({ type: "SMARTCART_OPEN_CART" });
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <h1>SmartCart</h1>
          <p>Conversational Walmart cart builder</p>
        </div>
        <button type="button" className="ghost-button" onClick={startNewConversation}>
          New conversation
        </button>
      </header>

      <section className="status-row" aria-label="Connection status">
        <span className={backendHealth.ok ? "status-pill ok" : "status-pill warn"}>
          Backend {backendHealth.ok ? "ready" : "offline"}
        </span>
        <span className={backendHealth.liveWritesEnabled ? "status-pill warn" : "status-pill ok"}>
          {backendHealth.liveWritesEnabled ? "Live cart writes enabled" : "Read-only verification mode"}
        </span>
        <button type="button" className="status-pill button-pill" onClick={refreshWalmartStatus}>
          {walmartStatus.text}
        </button>
        {walmartStatus.selectedStoreText ? (
          <span className="status-pill">{walmartStatus.selectedStoreText}</span>
        ) : null}
      </section>

      <section className="conversation" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="empty-state">
            Tell SmartCart what groceries or household products you need.
          </div>
        ) : null}
        {messages.map((message) => (
          <div key={message.id} className={`message ${message.role}`}>
            {message.text}
          </div>
        ))}

        {proposal ? (
          <section className="proposal">
            <div className="proposal-header">
              <div>
                <h2>Cart Preview</h2>
                <p>{proposal.summary}</p>
              </div>
              <div className="proposal-total">
                <span>Estimated</span>
                <strong>${proposal.estimatedSubtotal?.toFixed(2) ?? "?"}</strong>
                {subtotalDelta !== null ? (
                  <small>{subtotalDelta >= 0 ? `$${subtotalDelta.toFixed(2)} left` : `$${Math.abs(subtotalDelta).toFixed(2)} over`}</small>
                ) : null}
              </div>
            </div>

            <div className="proposal-items">
              {proposal.items.map((item) => (
                <article key={item.requestId} className="proposal-item">
                  <div className="item-main">
                    <span className="requested">{item.requestedItem}</span>
                    <h3>{item.title}</h3>
                    <p>{item.reason}</p>
                    <div className="item-meta">
                      <span>{item.sizeText ?? "Size unknown"}</span>
                      <span>{item.availability ?? "Availability unknown"}</span>
                      <span>{item.confidence} confidence</span>
                    </div>
                  </div>
                  <div className="item-controls">
                    <label>
                      Qty
                      <input
                        type="number"
                        min="1"
                        max="99"
                        value={item.quantity}
                        onChange={(event) =>
                          updateProposalItem(item.requestId, {
                            quantity: Math.max(1, Number(event.currentTarget.value) || 1)
                          })
                        }
                      />
                    </label>
                    <strong>
                      {item.estimatedLineTotal === null
                        ? "Price unknown"
                        : `$${item.estimatedLineTotal.toFixed(2)}`}
                    </strong>
                    {item.alternatives.length > 0 ? (
                      <select
                        aria-label={`Alternatives for ${item.requestedItem}`}
                        onChange={(event) => {
                          const alternative = item.alternatives.find(
                            (entry) => entry.candidateId === event.currentTarget.value
                          );
                          if (alternative) {
                            chooseAlternative(item, alternative);
                          }
                        }}
                        defaultValue=""
                      >
                        <option value="" disabled>
                          Alternatives
                        </option>
                        {item.alternatives.map((alternative) => (
                          <option key={alternative.candidateId} value={alternative.candidateId}>
                            {alternative.title}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <button type="button" onClick={() => removeProposalItem(item.requestId)}>
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => sendMessage(`Find a cheaper replacement for ${item.requestedItem}.`)}
                    >
                      Find cheaper
                    </button>
                  </div>
                </article>
              ))}
            </div>

            {proposal.estimatedSavingsNotes.length > 0 || proposal.warnings.length > 0 ? (
              <div className="proposal-notes">
                {proposal.estimatedSavingsNotes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
                {proposal.warnings.map((warning) => (
                  <p key={warning} className="warning-text">
                    {warning}
                  </p>
                ))}
              </div>
            ) : null}

            <div className="approval-row">
              <button type="button" className="secondary-button" onClick={() => setProposal(null)}>
                Cancel proposal
              </button>
              <button type="button" className="primary-button" disabled={busy} onClick={buildWalmartCart}>
                {backendHealth.liveWritesEnabled ? "Build Walmart Cart" : "Verify Approved Items"}
              </button>
            </div>
          </section>
        ) : null}

        {executionReport ? (
          <section className="execution-report">
            <div className="report-header">
              <h2>Cart Report</h2>
              <button type="button" onClick={openWalmartCart}>
                Open Walmart Cart
              </button>
            </div>
            {executionReport.results.map((result) => (
              <div key={`${result.requestId}-${result.itemId}`} className={`report-line ${result.status}`}>
                <strong>{result.title}</strong>
                <span>
                  {result.status}: {result.message}
                </span>
              </div>
            ))}
            {executionReport.warnings.map((warning) => (
              <div key={warning} className="report-warning">
                {warning}
              </div>
            ))}
          </section>
        ) : null}
      </section>

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void sendMessage(input);
        }}
      >
        <textarea
          value={input}
          onChange={(event) => setInput(event.currentTarget.value)}
          placeholder="Build a Walmart cart for two adults..."
          rows={3}
        />
        <button type="submit" className="primary-button" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>

      <details className="diagnostics">
        <summary>Developer diagnostics</summary>
        <pre>{JSON.stringify(diagnostics, null, 2)}</pre>
      </details>
    </main>
  );
}
