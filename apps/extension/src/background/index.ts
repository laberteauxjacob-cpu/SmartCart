import type {
  ApprovedCartPlan,
  CartExecutionItemResult,
  CartExecutionReport,
  CartSnapshot,
  ToolCall
} from "@smartcart/contracts";

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void (async () => {
    try {
      switch (message?.type) {
        case "SMARTCART_GET_WALMART_STATUS":
          sendResponse(await getWalmartStatus());
          return;
        case "SMARTCART_EXECUTE_TOOL":
          sendResponse(await executeToolCall(message.toolCall as ToolCall));
          return;
        case "SMARTCART_COMMIT_PLAN":
          sendResponse(
            await commitApprovedPlan(
              message.approvedPlan as ApprovedCartPlan,
              String(message.serverUrl ?? "http://127.0.0.1:4317")
            )
          );
          return;
        case "SMARTCART_OPEN_CART":
          await openWalmartCart();
          sendResponse({ ok: true });
          return;
        default:
          sendResponse({ error: "Unknown SmartCart background message." });
      }
    } catch (error) {
      sendResponse({ error: error instanceof Error ? error.message : "Unknown background error." });
    }
  })();
  return true;
});

async function getActiveWalmartTab(): Promise<chrome.tabs.Tab | null> {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id && active.url?.startsWith("https://www.walmart.com/")) {
    return active;
  }
  const [walmartTab] = await chrome.tabs.query({ url: "https://www.walmart.com/*" });
  return walmartTab?.id ? walmartTab : null;
}

async function ensureWalmartTab(): Promise<chrome.tabs.Tab> {
  const existing = await getActiveWalmartTab();
  if (existing?.id) {
    return existing;
  }
  return chrome.tabs.create({ url: "https://www.walmart.com/" });
}

async function waitForTabComplete(tabId: number, timeoutMs = 15000): Promise<void> {
  const current = await chrome.tabs.get(tabId);
  if (current.status === "complete") {
    await delay(700);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out waiting for Walmart page to load."));
    }, timeoutMs);

    function listener(updatedTabId: number, info: chrome.tabs.TabChangeInfo) {
      if (updatedTabId === tabId && info.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
  await delay(700);
}

async function navigateTab(tabId: number, url: string): Promise<void> {
  await chrome.tabs.update(tabId, { url, active: true });
  await waitForTabComplete(tabId);
}

async function sendToContent<TResponse>(tabId: number, message: unknown): Promise<TResponse> {
  const response = await chrome.tabs.sendMessage(tabId, message);
  if (response?.error) {
    throw new Error(String(response.error));
  }
  return response as TResponse;
}

async function getWalmartStatus(): Promise<{
  ok: boolean;
  text: string;
  selectedStoreText: string | null;
}> {
  const tab = await getActiveWalmartTab();
  if (!tab?.id) {
    return { ok: false, text: "Open Walmart.com", selectedStoreText: null };
  }
  try {
    const context = await sendToContent<{
      isWalmart: boolean;
      pageType: string;
      selectedStoreText: string | null;
      challengeDetected: boolean;
    }>(tab.id, {
      type: "SMARTCART_TOOL",
      toolCall: { id: "status", name: "get_walmart_context", arguments: {} }
    });
    if (context.challengeDetected) {
      return { ok: false, text: "Walmart verification needed", selectedStoreText: null };
    }
    return {
      ok: context.isWalmart,
      text: context.isWalmart ? `Walmart ${context.pageType}` : "Open Walmart.com",
      selectedStoreText: context.selectedStoreText
    };
  } catch {
    return { ok: false, text: "Refresh Walmart tab", selectedStoreText: null };
  }
}

async function executeToolCall(toolCall: ToolCall): Promise<unknown> {
  if (toolCall.name === "present_cart_proposal") {
    throw new Error("present_cart_proposal is handled by the SmartCart side panel.");
  }
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  if (toolCall.name === "search_walmart_products") {
    const query = String(toolCall.arguments.query ?? "").trim().slice(0, 120);
    const url = new URL("https://www.walmart.com/search");
    url.searchParams.set("q", query);
    await navigateTab(tab.id, url.toString());
    let challengeDetected = false;
    try {
      const context = await sendToContent<{ challengeDetected: boolean }>(tab.id, {
        type: "SMARTCART_TOOL",
        toolCall: { id: `${toolCall.id}:context`, name: "get_walmart_context", arguments: {} }
      });
      challengeDetected = context.challengeDetected;
    } catch {
      challengeDetected = false;
    }
    return { query, pageLoaded: true, challengeDetected };
  }
  return sendToContent(tab.id, { type: "SMARTCART_TOOL", toolCall });
}

async function commitApprovedPlan(
  approvedPlan: ApprovedCartPlan,
  serverUrl: string
): Promise<CartExecutionReport> {
  await validatePlanWithServer(approvedPlan, serverUrl);
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }

  const addResults: CartExecutionItemResult[] = [];
  let blocked = false;

  for (const [index, item] of approvedPlan.items.entries()) {
    if (!isApprovedWalmartProductUrl(item.productUrl)) {
      addResults.push({
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: item.quantity,
        verifiedQuantity: 0,
        status: "failed",
        message: "Rejected an approved item with an invalid Walmart product URL."
      });
      continue;
    }
    await navigateTab(tab.id, item.productUrl);
    const result = await sendToContent<CartExecutionItemResult>(tab.id, {
      type: "SMARTCART_ADD_APPROVED_ITEM",
      item
    });
    addResults.push(result);
    if (/verification challenge|captcha/i.test(result.message)) {
      blocked = true;
      break;
    }
    if (index < approvedPlan.items.length - 1) {
      await delay(900);
    }
  }

  await navigateTab(tab.id, "https://www.walmart.com/cart");
  const reconciled = await sendToContent<CartExecutionItemResult[]>(tab.id, {
    type: "SMARTCART_RECONCILE_CART",
    approvedPlan
  });
  const finalCart = await sendToContent<CartSnapshot>(tab.id, { type: "SMARTCART_CART_SNAPSHOT" });
  const mergedResults = mergeResults(addResults, reconciled);
  const allAdded = mergedResults.every((result) => result.status === "added");
  const anyAdded = mergedResults.some((result) => result.status === "added");

  return {
    planId: approvedPlan.planId,
    status: blocked ? "blocked" : allAdded ? "completed" : anyAdded ? "partial" : "failed",
    checkoutInvoked: false,
    results: mergedResults,
    finalCart,
    subtotalVerified: finalCart.subtotal !== null,
    warnings: blocked ? ["Stopped because Walmart displayed a verification challenge."] : []
  };
}

function mergeResults(
  addResults: CartExecutionItemResult[],
  reconciled: CartExecutionItemResult[]
): CartExecutionItemResult[] {
  return addResults.map((result) => {
    const verified = reconciled.find((entry) => entry.requestId === result.requestId);
    if (!verified) {
      return result;
    }
    if (result.status === "failed") {
      return result;
    }
    return verified;
  });
}

async function validatePlanWithServer(plan: ApprovedCartPlan, serverUrl: string): Promise<void> {
  const response = await fetch(`${serverUrl}/api/plans/validate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(plan)
  });
  if (!response.ok) {
    throw new Error("The approved cart plan failed server validation.");
  }
  const result = (await response.json()) as { valid?: boolean };
  if (!result.valid) {
    throw new Error("The approved cart plan token is invalid.");
  }
}

function isApprovedWalmartProductUrl(productUrl: string): boolean {
  try {
    const url = new URL(productUrl);
    return (
      url.protocol === "https:" &&
      url.hostname === "www.walmart.com" &&
      url.pathname.includes("/ip/")
    );
  } catch {
    return false;
  }
}

async function openWalmartCart(): Promise<void> {
  const tab = await ensureWalmartTab();
  if (!tab.id) {
    throw new Error("No usable Walmart tab is available.");
  }
  await navigateTab(tab.id, "https://www.walmart.com/cart");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
