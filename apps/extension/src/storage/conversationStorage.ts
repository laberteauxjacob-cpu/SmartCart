const CONVERSATION_KEY = "smartcart:conversationId";

export async function getStoredConversationId(): Promise<string | null> {
  const result = await chrome.storage.local.get(CONVERSATION_KEY);
  return typeof result[CONVERSATION_KEY] === "string" ? result[CONVERSATION_KEY] : null;
}

export async function setStoredConversationId(conversationId: string): Promise<void> {
  await chrome.storage.local.set({ [CONVERSATION_KEY]: conversationId });
}

export async function clearStoredConversationId(): Promise<void> {
  await chrome.storage.local.remove(CONVERSATION_KEY);
}
