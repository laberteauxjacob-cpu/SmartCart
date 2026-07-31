import type {
  RetailerContext,
  StoreVerificationResult,
  StoreVerificationStatus,
  WalmartFulfillmentMode,
  WalmartPageType,
  WalmartStoreSnapshot
} from "@smartcart/contracts";

export const STORE_NOT_SELECTED_MESSAGE = "Select a Walmart store before building the cart.";
export const STORE_CONTEXT_UNAVAILABLE_MESSAGE =
  "Your store was selected, but SmartCart could not verify it on the current Walmart page. No cart changes were made.";
export const STORE_CHANGED_MESSAGE =
  "Walmart is now using a different store than the approved proposal. No cart changes were made.";
export const FULFILLMENT_CHANGED_MESSAGE =
  "The fulfillment method changed after approval. Review the proposal again before adding anything.";
export const STALE_STORE_CONTEXT_MESSAGE =
  "SmartCart's store confirmation expired after navigation. No cart changes were made.";

export interface StoreVerificationOptions {
  tabId: number | null;
  expectedDocumentNonce?: string | null;
  checkedAt?: string;
}

export interface SanitizedStoreVerificationDiagnostics {
  status: StoreVerificationStatus;
  pageType: WalmartPageType;
  expectedStore: SanitizedStoreSnapshot | null;
  observedStore: SanitizedStoreSnapshot | null;
  observedFulfillmentMode: WalmartFulfillmentMode;
  documentNonceSuffix: string | null;
  checkedAt: string;
  diagnostic?: string;
}

export interface SanitizedStoreSnapshot {
  fulfillmentMode: WalmartFulfillmentMode;
  selectedStoreText: string;
  normalizedStoreKey: string;
  visibleStoreId: string | null;
  detectionSource: string;
  tabIdSuffix: string | null;
  documentNonceSuffix: string | null;
  observedAt: string;
}

export function attachStoreSnapshotTab(
  store: WalmartStoreSnapshot,
  tabId: number | null
): WalmartStoreSnapshot {
  return {
    ...store,
    tabId
  };
}

export function confirmedStoreSnapshotFromContext(
  context: RetailerContext,
  tabId: number | null
): WalmartStoreSnapshot | null {
  const store = context.storeContext ?? null;
  if (store?.selectedStoreConfirmed) {
    return attachStoreSnapshotTab(store, tabId);
  }
  if (!context.selectedStoreConfirmed || !context.selectedStoreText) {
    return null;
  }
  const normalizedStoreKey =
    context.normalizedStoreKey ?? normalizeWalmartStoreKey(context.selectedStoreText);
  if (!normalizedStoreKey) {
    return null;
  }
  return {
    fulfillmentMode: context.fulfillmentMode,
    selectedStoreText: context.selectedStoreText,
    normalizedStoreKey,
    visibleStoreId: context.visibleStoreId ?? extractVisibleWalmartStoreId(context.selectedStoreText),
    selectedStoreConfirmed: true,
    detectionSource: context.storeDetectionSource,
    tabId,
    documentNonce: context.documentNonce ?? null,
    observedAt: new Date().toISOString()
  };
}

export function compareStoreContextToExpected(
  expectedStore: WalmartStoreSnapshot | null | undefined,
  context: RetailerContext,
  options: StoreVerificationOptions
): StoreVerificationResult {
  const checkedAt = options.checkedAt ?? new Date().toISOString();
  if (!expectedStore) {
    return makeVerificationResult("STORE_NOT_SELECTED", null, null, context, checkedAt, {
      diagnostic: "APPROVED_PLAN_MISSING_EXPECTED_STORE"
    });
  }

  const observedStore = confirmedStoreSnapshotFromContext(context, options.tabId);
  if (
    observedStore?.documentNonce &&
    options.expectedDocumentNonce &&
    observedStore.documentNonce !== options.expectedDocumentNonce
  ) {
    return makeVerificationResult("STALE_STORE_CONTEXT", expectedStore, observedStore, context, checkedAt, {
      diagnostic: "DOCUMENT_NONCE_MISMATCH"
    });
  }

  if (!observedStore) {
    if (
      expectedStore.fulfillmentMode !== "unknown" &&
      context.fulfillmentMode !== "unknown" &&
      expectedStore.fulfillmentMode !== context.fulfillmentMode
    ) {
      return makeVerificationResult("FULFILLMENT_CHANGED", expectedStore, null, context, checkedAt, {
        diagnostic: context.diagnostic ?? "SELECTED_FULFILLMENT_MODE_CHANGED"
      });
    }
    const status =
      context.pageType === "cart" || (context.fulfillmentMode === "unknown" && !context.diagnostic)
        ? "STORE_CONTEXT_TEMPORARILY_UNAVAILABLE"
        : "STORE_CONTEXT_UNCONFIRMED";
    return makeVerificationResult(status, expectedStore, null, context, checkedAt, {
      diagnostic: context.diagnostic ?? "NO_CONFIRMED_VISIBLE_STORE"
    });
  }

  if (
    expectedStore.fulfillmentMode !== "unknown" &&
    observedStore.fulfillmentMode !== "unknown" &&
    expectedStore.fulfillmentMode !== observedStore.fulfillmentMode
  ) {
    return makeVerificationResult("FULFILLMENT_CHANGED", expectedStore, observedStore, context, checkedAt);
  }

  if (!walmartStoreSnapshotsMatch(expectedStore, observedStore)) {
    return makeVerificationResult("CONFIRMED_DIFFERENT_STORE", expectedStore, observedStore, context, checkedAt);
  }

  return makeVerificationResult("CONFIRMED_SAME_STORE", expectedStore, observedStore, context, checkedAt);
}

export function isStoreVerificationReadyToAdd(result: StoreVerificationResult): boolean {
  return result.status === "CONFIRMED_SAME_STORE";
}

export function messageForStoreVerificationStatus(status: StoreVerificationStatus): string {
  switch (status) {
    case "CONFIRMED_SAME_STORE":
      return "Same Walmart store confirmed.";
    case "CONFIRMED_DIFFERENT_STORE":
      return STORE_CHANGED_MESSAGE;
    case "FULFILLMENT_CHANGED":
      return FULFILLMENT_CHANGED_MESSAGE;
    case "STORE_CONTEXT_TEMPORARILY_UNAVAILABLE":
    case "STORE_CONTEXT_UNCONFIRMED":
      return STORE_CONTEXT_UNAVAILABLE_MESSAGE;
    case "STALE_STORE_CONTEXT":
      return STALE_STORE_CONTEXT_MESSAGE;
    case "STORE_NOT_SELECTED":
      return STORE_NOT_SELECTED_MESSAGE;
  }
}

export function sanitizeStoreVerificationDiagnostics(
  result: StoreVerificationResult
): SanitizedStoreVerificationDiagnostics {
  const base: SanitizedStoreVerificationDiagnostics = {
    status: result.status,
    pageType: result.pageType,
    expectedStore: sanitizeStoreSnapshot(result.expectedStore),
    observedStore: sanitizeStoreSnapshot(result.observedStore),
    observedFulfillmentMode: result.observedFulfillmentMode,
    documentNonceSuffix: suffixId(result.documentNonce),
    checkedAt: result.checkedAt
  };
  return result.diagnostic ? { ...base, diagnostic: result.diagnostic } : base;
}

function makeVerificationResult(
  status: StoreVerificationStatus,
  expectedStore: WalmartStoreSnapshot | null,
  observedStore: WalmartStoreSnapshot | null,
  context: RetailerContext,
  checkedAt: string,
  options: { diagnostic?: string } = {}
): StoreVerificationResult {
  const result: StoreVerificationResult = {
    status,
    pageType: context.pageType,
    expectedStore,
    observedStore,
    observedFulfillmentMode: context.fulfillmentMode,
    currentUrl: context.currentUrl,
    documentNonce: context.documentNonce ?? observedStore?.documentNonce ?? null,
    checkedAt,
    message: messageForStoreVerificationStatus(status)
  };
  return options.diagnostic ? { ...result, diagnostic: options.diagnostic } : result;
}

function sanitizeStoreSnapshot(store: WalmartStoreSnapshot | null): SanitizedStoreSnapshot | null {
  if (!store) {
    return null;
  }
  return {
    fulfillmentMode: store.fulfillmentMode,
    selectedStoreText: store.selectedStoreText,
    normalizedStoreKey: store.normalizedStoreKey,
    visibleStoreId: store.visibleStoreId,
    detectionSource: store.detectionSource,
    tabIdSuffix: suffixId(store.tabId),
    documentNonceSuffix: suffixId(store.documentNonce),
    observedAt: store.observedAt
  };
}

function suffixId(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return String(value).slice(-8);
}

function normalizeWalmartStoreKey(value: string | null | undefined): string | null {
  const normalized = String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bstore\s*(?:#|number|no\.?)?\s*\d{3,6}\b/gi, " ")
    .replace(/\b#\s*\d{3,6}\b/g, " ")
    .replace(/\b(?:walmart|supercenter|neighborhood\s+market)\b/gi, " ")
    .replace(/\.{2,}/g, " ")
    .replace(/[^a-z0-9]+/gi, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-");
  return normalized || null;
}

function extractVisibleWalmartStoreId(value: string | null | undefined): string | null {
  const text = String(value ?? "");
  const match =
    text.match(/\bstore\s*(?:#|number|no\.?)?\s*(\d{3,6})\b/i) ??
    text.match(/\b#\s*(\d{3,6})\b/);
  return match?.[1] ?? null;
}

function walmartStoreSnapshotsMatch(
  expected: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null | undefined,
  observed: Pick<WalmartStoreSnapshot, "normalizedStoreKey" | "visibleStoreId"> | null | undefined
): boolean {
  if (!expected || !observed) {
    return false;
  }
  if (expected.visibleStoreId && observed.visibleStoreId) {
    return expected.visibleStoreId === observed.visibleStoreId;
  }
  const expectedKey = normalizeWalmartStoreKey(expected.normalizedStoreKey);
  const observedKey = normalizeWalmartStoreKey(observed.normalizedStoreKey);
  if (!expectedKey || !observedKey) {
    return false;
  }
  if (expectedKey === observedKey) {
    return true;
  }
  const [shorter, longer] =
    expectedKey.length <= observedKey.length ? [expectedKey, observedKey] : [observedKey, expectedKey];
  return shorter.length >= 12 && longer.startsWith(shorter);
}
