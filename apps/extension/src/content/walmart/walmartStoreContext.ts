import type { WalmartFulfillmentMode, WalmartStoreSnapshot } from "@smartcart/contracts";
import { sanitizeText } from "./walmartText.js";

export interface WalmartStoreContext {
  fulfillmentMode: WalmartFulfillmentMode;
  selectedStoreText: string | null;
  selectedStoreConfirmed: boolean;
  storeDetectionSource: string;
  normalizedStoreKey: string | null;
  visibleStoreId: string | null;
  storeContext: WalmartStoreSnapshot | null;
  documentNonce: string | null;
  diagnostic?: string;
}

interface CandidateText {
  text: string;
  source: string;
}

const CONTROL_SELECTORS = [
  "[data-automation-id='store-button']",
  "[data-testid='store-selector']",
  "[data-testid*='store' i]",
  "[data-testid*='location' i]",
  "[data-testid*='cart' i][data-testid*='fulfillment' i]",
  "[data-testid*='fulfillment' i]",
  "[data-testid*='pickup' i]",
  "[data-testid*='delivery' i]",
  "[data-automation-id*='store' i]",
  "[data-automation-id*='location' i]",
  "[data-automation-id*='cart' i][data-automation-id*='fulfillment' i]",
  "[data-automation-id*='fulfillment' i]",
  "[data-automation-id*='pickup' i]",
  "[data-automation-id*='delivery' i]",
  "[aria-label*='store' i]",
  "[aria-label*='location' i]",
  "button[aria-label*='pickup' i]",
  "button[aria-label*='delivery' i]",
  "button[aria-label*='shipping' i]",
  "button[aria-label*='in-store' i]",
  "button[aria-label*='in store' i]",
  "a[aria-label*='pickup' i]",
  "a[aria-label*='delivery' i]",
  "[role='button'][aria-label*='pickup' i]",
  "[role='button'][aria-label*='delivery' i]"
] as const;

const HEADER_SELECTORS = [
  "header",
  "[role='banner']",
  "[data-testid*='header' i]",
  "[data-automation-id*='header' i]",
  "nav"
] as const;

const LOCATION_HINT = /(?:supercenter|neighborhood market|market|parkway|metro|store\s*[#0-9]|walmart|\.{2,})/i;
const TIME_WINDOW =
  /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\s*(?:-|to|\u2013|\u2014)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi;
const TIME_WINDOW_ONCE =
  /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\s*(?:-|to|\u2013|\u2014)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i;
const DATE_WORDS =
  /\b(?:today|tomorrow|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi;
const DATE_WORDS_ONCE =
  /\b(?:today|tomorrow|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i;

export function emptyStoreContext(diagnostic?: string): WalmartStoreContext {
  return {
    fulfillmentMode: "unknown",
    selectedStoreText: null,
    selectedStoreConfirmed: false,
    storeDetectionSource: "none",
    normalizedStoreKey: null,
    visibleStoreId: null,
    storeContext: null,
    documentNonce: null,
    ...(diagnostic ? { diagnostic } : {})
  };
}

export function detectFulfillmentMode(text: string): WalmartFulfillmentMode {
  if (/\bpickup\b/i.test(text)) {
    return "pickup";
  }
  if (/\bdeliver(?:y|ed|ing)?\b/i.test(text)) {
    return "delivery";
  }
  if (/\b(?:shipping|ship(?:ped|ping)?|ship to home)\b/i.test(text)) {
    return "shipping";
  }
  if (/\bin\s*-?\s*store\b/i.test(text)) {
    return "in-store";
  }
  return "unknown";
}

export function detectStoreContextFromTexts(
  texts: CandidateText[],
  options: { documentNonce?: string | null; observedAt?: string } = {}
): WalmartStoreContext {
  let bestMode: WalmartFulfillmentMode = "unknown";
  let sawLocationLikeFulfillmentText = false;

  for (const candidate of texts) {
    const text = sanitizeForContext(candidate.text, 300);
    if (!text) {
      continue;
    }
    const mode = detectFulfillmentMode(text);
    if (bestMode === "unknown" && mode !== "unknown") {
      bestMode = mode;
    }
    if (mode === "unknown") {
      continue;
    }
    if (hasLocationLikeFulfillmentText(text)) {
      sawLocationLikeFulfillmentText = true;
    }

    const fragmentLocation = extractLocationFromFragments(splitCandidateFragments(candidate.text));
    const location = fragmentLocation ?? extractLocationFromCombinedText(text);
    if (location) {
      const snapshot = makeStoreSnapshot({
        fulfillmentMode: mode,
        selectedStoreText: location,
        detectionSource: candidate.source,
        documentNonce: options.documentNonce ?? null,
        observedAt: options.observedAt ?? new Date().toISOString()
      });
      return {
        fulfillmentMode: mode,
        selectedStoreText: location,
        selectedStoreConfirmed: true,
        storeDetectionSource: candidate.source,
        normalizedStoreKey: snapshot.normalizedStoreKey,
        visibleStoreId: snapshot.visibleStoreId,
        storeContext: snapshot,
        documentNonce: snapshot.documentNonce
      };
    }
  }

  if (bestMode !== "unknown" && bestMode !== "in-store") {
    return {
      ...emptyStoreContext("STORE_LOCATION_NOT_VISIBLE"),
      fulfillmentMode: bestMode,
      storeDetectionSource: "fulfillment-control"
    };
  }

  return emptyStoreContext(
    sawLocationLikeFulfillmentText && bestMode !== "unknown" ? "STORE_TEXT_VISIBLE_BUT_UNPARSED" : undefined
  );
}

export function detectWalmartStoreContext(
  root: ParentNode = document,
  options: { documentNonce?: string | null; observedAt?: string } = {}
): WalmartStoreContext {
  const texts = collectHeaderFulfillmentTexts(root);
  return detectStoreContextFromTexts(texts, options);
}

export async function waitForWalmartStoreContext(
  timeoutMs = 4500,
  pollMs = 150,
  documentNonce: string | null = null
): Promise<WalmartStoreContext> {
  const startedAt = Date.now();
  let best = detectWalmartStoreContext(document, { documentNonce });
  if (best.selectedStoreConfirmed || best.fulfillmentMode !== "unknown" || best.diagnostic) {
    return best;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    let pollTimer = window.setTimeout(check, pollMs);
    const timeoutTimer = window.setTimeout(check, timeoutMs);
    const observer = new MutationObserver(check);

    function finish() {
      if (done) {
        return;
      }
      done = true;
      window.clearTimeout(pollTimer);
      window.clearTimeout(timeoutTimer);
      observer.disconnect();
      resolve();
    }

    function check() {
      best = detectWalmartStoreContext(document, { documentNonce });
      if (
        best.selectedStoreConfirmed ||
        best.fulfillmentMode !== "unknown" ||
        best.diagnostic ||
        Date.now() - startedAt >= timeoutMs
      ) {
        finish();
        return;
      }
      window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(check, pollMs);
    }

    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  });

  return best;
}

export function collectHeaderFulfillmentTexts(root: ParentNode): CandidateText[] {
  const headers = findHeaderScopes(root);
  const candidates: CandidateText[] = [];
  const seen = new Set<Element>();

  for (const scope of headers) {
    for (const control of findControls(scope)) {
      if (seen.has(control) || !isLikelyVisible(control)) {
        continue;
      }
      seen.add(control);
      candidates.push(...candidateTextsForControl(control));
    }
    const headerText = sanitizeForContext(scope.textContent ?? "", 300);
    if (detectFulfillmentMode(headerText) !== "unknown") {
      candidates.push({ text: headerText, source: "header-visible-text" });
    }
  }

  for (const control of findControls(root)) {
    if (seen.has(control) || !isLikelyVisible(control)) {
      continue;
    }
    seen.add(control);
    candidates.push(...candidateTextsForControl(control));
  }

  return candidates;
}

function candidateTextsForControl(element: Element): CandidateText[] {
  const texts: CandidateText[] = [];
  const sourcePrefix = sourcePrefixForElement(element);
  const accessibleName = [
    element.getAttribute("aria-label"),
    element.getAttribute("title"),
    element.getAttribute("data-testid"),
    element.getAttribute("data-automation-id")
  ]
    .map((value) => sanitizeForContext(value ?? "", 300))
    .filter(Boolean)
    .join(" ");
  if (accessibleName) {
    texts.push({ text: accessibleName, source: `${sourcePrefix}-accessible-name` });
  }
  const visibleText = collectVisibleTextFragments(element).join(" ");
  if (visibleText) {
    texts.push({ text: visibleText, source: `${sourcePrefix}-button-text` });
  }
  return texts;
}

function sourcePrefixForElement(element: Element): string {
  if (element.closest("[role='dialog'], [data-testid*='drawer' i], [data-automation-id*='drawer' i]")) {
    return "location-drawer";
  }
  if (element.closest("[data-testid*='cart' i], [data-automation-id*='cart' i]")) {
    return "cart-header";
  }
  if (
    element.closest(
      "[data-testid*='fulfillment' i], [data-automation-id*='fulfillment' i], [data-testid*='pickup' i], [data-testid*='delivery' i]"
    )
  ) {
    return "product-fulfillment";
  }
  if (element.closest("header, [role='banner'], nav")) {
    return "header";
  }
  return "fulfillment-control";
}

function findHeaderScopes(root: ParentNode): Element[] {
  const scopes: Element[] = [];
  const seen = new Set<Element>();
  for (const selector of HEADER_SELECTORS) {
    for (const element of Array.from(root.querySelectorAll(selector))) {
      if (!seen.has(element) && isLikelyVisible(element)) {
        seen.add(element);
        scopes.push(element);
      }
    }
  }
  return scopes;
}

function findControls(root: ParentNode): Element[] {
  const controls: Element[] = [];
  const seen = new Set<Element>();
  for (const selector of CONTROL_SELECTORS) {
    for (const element of Array.from(root.querySelectorAll(selector))) {
      if (!seen.has(element)) {
        seen.add(element);
        controls.push(element);
      }
    }
  }
  return controls;
}

function collectVisibleTextFragments(element: Element): string[] {
  const documentView = element.ownerDocument.defaultView;
  const textNodeFilter = documentView?.NodeFilter?.SHOW_TEXT ?? 4;
  const walker = element.ownerDocument.createTreeWalker(element, textNodeFilter);
  const fragments: string[] = [];
  let node = walker.nextNode();
  while (node) {
    const parent = node.parentElement;
    const text = sanitizeForContext(node.textContent ?? "", 120);
    if (text && (!parent || isLikelyVisible(parent))) {
      fragments.push(text);
    }
    node = walker.nextNode();
  }
  return fragments;
}

function splitCandidateFragments(text: string): string[] {
  return text
    .split(/[\n\r|,]+/)
    .map((fragment) => sanitizeForContext(fragment, 160))
    .filter(Boolean);
}

function extractLocationFromFragments(fragments: string[]): string | null {
  for (const fragment of fragments) {
    const location = cleanupLocationText(fragment);
    if (location && locationLooksSpecific(location)) {
      return location;
    }
  }
  return null;
}

function extractLocationFromCombinedText(text: string): string | null {
  const cleaned = cleanupLocationText(text);
  if (cleaned && locationLooksSpecific(cleaned)) {
    return cleaned;
  }
  const match = cleaned.match(
    /([A-Za-z][A-Za-z0-9.' ]{2,80}(?:Supercenter|Neighborhood Market|Market|Parkway|Metro)[A-Za-z0-9.' ]{0,40})/i
  );
  return match?.[1] ? sanitizeForContext(match[1], 120) : null;
}

function cleanupLocationText(text: string): string {
  return sanitizeForContext(text, 180)
    .replace(/\b(?:pickup|delivery|deliver|shipping|ship|in\s*-?\s*store)\b/gi, " ")
    .replace(DATE_WORDS, " ")
    .replace(TIME_WINDOW, " ")
    .replace(/\b(?:available|from|at|near|change|current|location|selected|tomorrow|today)\b/gi, " ")
    .replace(/\b(?:opens|closes|open|closed)\b\s*(?:at)?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?/gi, " ")
    .replace(/^[-\s:;.,]+|[-\s:;.,]+$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function locationLooksSpecific(text: string): boolean {
  const normalized = sanitizeForContext(text, 120);
  if (!/[A-Za-z]/.test(normalized) || normalized.length < 4) {
    return false;
  }
  if (/^(?:in\s*-?\s*store|pickup|delivery|shipping|store|location|change|current)$/i.test(normalized)) {
    return false;
  }
  if (TIME_WINDOW_ONCE.test(normalized) || DATE_WORDS_ONCE.test(normalized)) {
    return false;
  }
  return LOCATION_HINT.test(normalized) || normalized.split(/\s+/).length >= 3;
}

function hasLocationLikeFulfillmentText(text: string): boolean {
  return detectFulfillmentMode(text) !== "unknown" && LOCATION_HINT.test(cleanupLocationText(text));
}

function makeStoreSnapshot(input: {
  fulfillmentMode: WalmartFulfillmentMode;
  selectedStoreText: string;
  detectionSource: string;
  documentNonce: string | null;
  observedAt: string;
}): WalmartStoreSnapshot {
  const visibleStoreId = extractVisibleStoreId(input.selectedStoreText);
  const selectedStoreText = sanitizeForContext(input.selectedStoreText, 160)
    .replace(/\bstore\s*(?:#|number|no\.?)?\s*\d{3,6}\b/gi, " ")
    .replace(/\b#\s*\d{3,6}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    fulfillmentMode: input.fulfillmentMode,
    selectedStoreText,
    normalizedStoreKey: normalizeStoreKey(selectedStoreText) ?? "unknown-store",
    visibleStoreId,
    selectedStoreConfirmed: true,
    detectionSource: input.detectionSource,
    tabId: null,
    documentNonce: input.documentNonce,
    observedAt: input.observedAt
  };
}

function isLikelyVisible(element: Element): boolean {
  if (element.getAttribute("hidden") !== null || element.getAttribute("aria-hidden") === "true") {
    return false;
  }
  const style = element.getAttribute("style") ?? "";
  if (/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$)/i.test(style)) {
    return false;
  }
  return true;
}

function sanitizeForContext(value: string, maxLength: number): string {
  return sanitizeText(value.replace(/\u00a0/g, " "), maxLength);
}

function normalizeStoreKey(value: string | null | undefined): string | null {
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

function extractVisibleStoreId(value: string | null | undefined): string | null {
  const text = String(value ?? "");
  const match =
    text.match(/\bstore\s*(?:#|number|no\.?)?\s*(\d{3,6})\b/i) ??
    text.match(/\b#\s*(\d{3,6})\b/);
  return match?.[1] ?? null;
}
