import type {
  ApprovedCartPlanItem,
  CartExecutionItemResult,
  CartLine,
  CartSnapshot,
} from "@smartcart/contracts";
import {
  cartLineMatchesApprovedItem,
  cartQuantityDeltaForApprovedItem,
  cartQuantityForApprovedItem,
  normalizeCartProductTitle,
  unexpectedNewCartLines,
} from "@smartcart/retailer-core/walmart-cart-extraction";

export const DEFAULT_CART_VERIFICATION_TIMEOUT_MS = 20_000;
export const DEFAULT_CART_VERIFICATION_POLL_INTERVAL_MS = 600;
export const DEFAULT_CART_VERIFICATION_STABLE_OBSERVATIONS = 2;

export type CartVerificationCode =
  | "CART_VERIFICATION_PENDING"
  | "CART_VERIFICATION_CONFIRMED"
  | "CART_VERIFICATION_TIMEOUT"
  | "CART_VERIFICATION_UNEXPECTED_ITEM"
  | "CART_VERIFICATION_CHALLENGE"
  | "CART_VERIFICATION_QUANTITY_EXCEEDED";

export interface CartVerificationSnapshot {
  cart: CartSnapshot;
  acceptedCartItemCount: number;
  actualCartItemRootCount: number;
  parsedSummaryItemCount: number | null;
  itemIds: Array<string | null>;
  parsedQuantities: number[];
  challengeDetected: boolean;
  diagnosticCode: string | null;
}

export interface CartVerificationDiagnostics {
  attemptCount: number;
  elapsedMs: number;
  bestObservedItemCount: number;
  bestAcceptedCartLineCount: number;
  expectedIdentitySeen: boolean;
  observedQuantitySequence: number[];
  stabilityCount: number;
  terminalVerificationCode: CartVerificationCode;
  noRepeatClickConfirmed: true;
  checkoutInvoked: false;
}

export interface CartDeltaVerificationResult {
  code: CartVerificationCode;
  snapshot: CartVerificationSnapshot;
  verifiedQuantity: number | null;
  unexpectedLine: CartLine | null;
  diagnostics: CartVerificationDiagnostics;
}

export interface StableCartVerificationResult {
  code: CartVerificationCode;
  snapshot: CartVerificationSnapshot;
  diagnostics: CartVerificationDiagnostics;
}

interface PollingClock {
  now?: () => number;
  delay?: (ms: number) => Promise<void>;
}

export interface WaitForApprovedCartDeltaOptions extends PollingClock {
  baselineCart: CartSnapshot;
  approvedItem: ApprovedCartPlanItem;
  expectedDelta: number;
  readCartVerificationSnapshot: () => Promise<CartVerificationSnapshot>;
  timeoutMs?: number;
  pollIntervalMs?: number;
  requiredConsecutiveMatches?: number;
}

export interface WaitForStableBaselineCartOptions extends PollingClock {
  readCartVerificationSnapshot: () => Promise<CartVerificationSnapshot>;
  timeoutMs?: number;
  pollIntervalMs?: number;
  requiredConsecutiveMatches?: number;
}

export interface WaitForStableFinalCartOptions extends PollingClock {
  approvedItems: ApprovedCartPlanItem[];
  expectedFinalQuantities: Record<string, number>;
  readCartVerificationSnapshot: () => Promise<CartVerificationSnapshot>;
  timeoutMs?: number;
  pollIntervalMs?: number;
  requiredConsecutiveMatches?: number;
}

export function cartVerificationSnapshotFromCart(
  cart: CartSnapshot,
  overrides: Partial<Omit<CartVerificationSnapshot, "cart">> = {},
): CartVerificationSnapshot {
  return {
    cart,
    acceptedCartItemCount: overrides.acceptedCartItemCount ?? cart.items.length,
    actualCartItemRootCount: overrides.actualCartItemRootCount ?? cart.items.length,
    parsedSummaryItemCount: overrides.parsedSummaryItemCount ?? cart.itemCount,
    itemIds: uniqueNullableStrings([
      ...cart.items.map((item) => item.itemId),
      ...(overrides.itemIds ?? []),
    ]),
    parsedQuantities: overrides.parsedQuantities ?? cart.items.map((item) => item.quantity),
    challengeDetected: overrides.challengeDetected ?? cart.challengeDetected,
    diagnosticCode: overrides.diagnosticCode ?? null,
  };
}

export async function waitForApprovedCartDelta({
  baselineCart,
  approvedItem,
  expectedDelta,
  readCartVerificationSnapshot,
  timeoutMs = DEFAULT_CART_VERIFICATION_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_CART_VERIFICATION_POLL_INTERVAL_MS,
  requiredConsecutiveMatches = DEFAULT_CART_VERIFICATION_STABLE_OBSERVATIONS,
  now = Date.now,
  delay = defaultDelay,
}: WaitForApprovedCartDeltaOptions): Promise<CartDeltaVerificationResult> {
  const tracker = createDiagnosticsTracker(now);
  const startedAt = now();
  const targetQuantity = cartQuantityForApprovedItem(baselineCart, approvedItem) + expectedDelta;
  let bestSnapshot: CartVerificationSnapshot | null = null;
  let lastConfirmedQuantity: number | null = null;
  let stabilityCount = 0;

  while (now() - startedAt <= timeoutMs) {
    const snapshot = await readCartVerificationSnapshot();
    bestSnapshot = betterSnapshot(bestSnapshot, snapshot);
    const observedQuantity = cartQuantityForApprovedItem(snapshot.cart, approvedItem);
    tracker.observe(snapshot, approvedItem, observedQuantity);

    const hardFailure = evaluateHardFailure(baselineCart, snapshot, approvedItem, targetQuantity);
    if (hardFailure) {
      return resultFromSnapshot(
        hardFailure.code,
        snapshot,
        tracker.finish(hardFailure.code, stabilityCount),
        {
          verifiedQuantity: observedQuantity,
          unexpectedLine: hardFailure.unexpectedLine,
        },
      );
    }

    const quantityDelta = cartQuantityDeltaForApprovedItem(
      baselineCart,
      snapshot.cart,
      approvedItem,
    );
    const confirmed = quantityDelta === expectedDelta && observedQuantity === targetQuantity;
    if (confirmed) {
      stabilityCount = lastConfirmedQuantity === observedQuantity ? stabilityCount + 1 : 1;
      lastConfirmedQuantity = observedQuantity;
      if (stabilityCount >= requiredConsecutiveMatches) {
        return resultFromSnapshot(
          "CART_VERIFICATION_CONFIRMED",
          snapshot,
          tracker.finish("CART_VERIFICATION_CONFIRMED", stabilityCount),
          { verifiedQuantity: observedQuantity, unexpectedLine: null },
        );
      }
    } else {
      stabilityCount = 0;
      lastConfirmedQuantity = null;
    }

    if (now() - startedAt >= timeoutMs) {
      break;
    }
    await delay(pollIntervalMs);
  }

  const terminalSnapshot = bestSnapshot ?? (await readCartVerificationSnapshot());
  const verifiedQuantity = cartQuantityForApprovedItem(terminalSnapshot.cart, approvedItem);
  return resultFromSnapshot(
    "CART_VERIFICATION_TIMEOUT",
    terminalSnapshot,
    tracker.finish("CART_VERIFICATION_TIMEOUT", stabilityCount),
    { verifiedQuantity, unexpectedLine: null },
  );
}

export async function waitForStableBaselineCart({
  readCartVerificationSnapshot,
  timeoutMs = 8_000,
  pollIntervalMs = DEFAULT_CART_VERIFICATION_POLL_INTERVAL_MS,
  requiredConsecutiveMatches = DEFAULT_CART_VERIFICATION_STABLE_OBSERVATIONS,
  now = Date.now,
  delay = defaultDelay,
}: WaitForStableBaselineCartOptions): Promise<StableCartVerificationResult> {
  const tracker = createDiagnosticsTracker(now);
  const startedAt = now();
  let bestSnapshot: CartVerificationSnapshot | null = null;
  let lastSignature: string | null = null;
  let stabilityCount = 0;

  while (now() - startedAt <= timeoutMs) {
    const snapshot = await readCartVerificationSnapshot();
    bestSnapshot = betterSnapshot(bestSnapshot, snapshot);
    tracker.observe(snapshot, null, null);

    if (snapshot.challengeDetected || snapshot.cart.challengeDetected) {
      return stableResult(
        "CART_VERIFICATION_CHALLENGE",
        snapshot,
        tracker.finish("CART_VERIFICATION_CHALLENGE", stabilityCount),
      );
    }

    const signature = cartSnapshotSignature(snapshot.cart);
    const hasExistingItems =
      snapshot.cart.items.length > 0 || (snapshot.parsedSummaryItemCount ?? 0) > 0;
    stabilityCount = signature === lastSignature ? stabilityCount + 1 : 1;
    lastSignature = signature;
    if (!hasExistingItems || stabilityCount >= requiredConsecutiveMatches) {
      return stableResult(
        "CART_VERIFICATION_CONFIRMED",
        snapshot,
        tracker.finish("CART_VERIFICATION_CONFIRMED", stabilityCount),
      );
    }

    if (now() - startedAt >= timeoutMs) {
      break;
    }
    await delay(pollIntervalMs);
  }

  const terminalSnapshot = bestSnapshot ?? (await readCartVerificationSnapshot());
  return stableResult(
    "CART_VERIFICATION_TIMEOUT",
    terminalSnapshot,
    tracker.finish("CART_VERIFICATION_TIMEOUT", stabilityCount),
  );
}

export async function waitForStableFinalCart({
  approvedItems,
  expectedFinalQuantities,
  readCartVerificationSnapshot,
  timeoutMs = DEFAULT_CART_VERIFICATION_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_CART_VERIFICATION_POLL_INTERVAL_MS,
  requiredConsecutiveMatches = DEFAULT_CART_VERIFICATION_STABLE_OBSERVATIONS,
  now = Date.now,
  delay = defaultDelay,
}: WaitForStableFinalCartOptions): Promise<StableCartVerificationResult> {
  const tracker = createDiagnosticsTracker(now);
  const startedAt = now();
  let bestSnapshot: CartVerificationSnapshot | null = null;
  let lastSignature: string | null = null;
  let stabilityCount = 0;

  while (now() - startedAt <= timeoutMs) {
    const snapshot = await readCartVerificationSnapshot();
    bestSnapshot = betterSnapshot(bestSnapshot, snapshot);
    tracker.observe(snapshot, null, null);

    if (snapshot.challengeDetected || snapshot.cart.challengeDetected) {
      return stableResult(
        "CART_VERIFICATION_CHALLENGE",
        snapshot,
        tracker.finish("CART_VERIFICATION_CHALLENGE", stabilityCount),
      );
    }

    const allExpectedQuantitiesMatch = approvedItems.every((item) => {
      const expectedQuantity = expectedFinalQuantities[item.requestId];
      return (
        expectedQuantity === undefined ||
        cartQuantityForApprovedItem(snapshot.cart, item) === expectedQuantity
      );
    });
    const signature = cartSnapshotSignature(snapshot.cart);
    stabilityCount =
      allExpectedQuantitiesMatch && signature === lastSignature
        ? stabilityCount + 1
        : allExpectedQuantitiesMatch
          ? 1
          : 0;
    lastSignature = signature;

    if (stabilityCount >= requiredConsecutiveMatches) {
      return stableResult(
        "CART_VERIFICATION_CONFIRMED",
        snapshot,
        tracker.finish("CART_VERIFICATION_CONFIRMED", stabilityCount),
      );
    }

    if (now() - startedAt >= timeoutMs) {
      break;
    }
    await delay(pollIntervalMs);
  }

  const terminalSnapshot = bestSnapshot ?? (await readCartVerificationSnapshot());
  return stableResult(
    "CART_VERIFICATION_TIMEOUT",
    terminalSnapshot,
    tracker.finish("CART_VERIFICATION_TIMEOUT", stabilityCount),
  );
}

export function shouldPreserveVerifiedAddResult(
  finalVerificationCode: CartVerificationCode,
  addStatus: CartExecutionItemResult["status"],
  reconciledStatus: CartExecutionItemResult["status"],
): boolean {
  return (
    addStatus === "added" &&
    reconciledStatus === "failed" &&
    !finalVerificationCanDowngrade(finalVerificationCode)
  );
}

function evaluateHardFailure(
  baselineCart: CartSnapshot,
  snapshot: CartVerificationSnapshot,
  approvedItem: ApprovedCartPlanItem,
  targetQuantity: number,
): { code: CartVerificationCode; unexpectedLine: CartLine | null } | null {
  if (snapshot.challengeDetected || snapshot.cart.challengeDetected) {
    return { code: "CART_VERIFICATION_CHALLENGE", unexpectedLine: null };
  }
  const conflictingIdentity = findConflictingApprovedIdentity(snapshot.cart, approvedItem);
  if (conflictingIdentity) {
    return { code: "CART_VERIFICATION_UNEXPECTED_ITEM", unexpectedLine: conflictingIdentity };
  }
  const unexpected = unexpectedNewCartLines(baselineCart, snapshot.cart, approvedItem);
  if (unexpected.length > 0) {
    return { code: "CART_VERIFICATION_UNEXPECTED_ITEM", unexpectedLine: unexpected[0] ?? null };
  }
  const observedQuantity = cartQuantityForApprovedItem(snapshot.cart, approvedItem);
  if (observedQuantity > targetQuantity) {
    return { code: "CART_VERIFICATION_QUANTITY_EXCEEDED", unexpectedLine: null };
  }
  return null;
}

function finalVerificationCanDowngrade(code: CartVerificationCode): boolean {
  return (
    code === "CART_VERIFICATION_CONFIRMED" ||
    code === "CART_VERIFICATION_CHALLENGE" ||
    code === "CART_VERIFICATION_UNEXPECTED_ITEM" ||
    code === "CART_VERIFICATION_QUANTITY_EXCEEDED"
  );
}

function findConflictingApprovedIdentity(
  snapshot: CartSnapshot,
  approvedItem: ApprovedCartPlanItem,
): CartLine | null {
  if (!approvedItem.itemId) {
    return null;
  }
  const approvedTitle = normalizeCartProductTitle(approvedItem.title).toLowerCase();
  return (
    snapshot.items.find(
      (line) =>
        line.itemId !== null &&
        line.itemId !== approvedItem.itemId &&
        normalizeCartProductTitle(line.title).toLowerCase() === approvedTitle &&
        cartLineMatchesApprovedItem(line, approvedItem),
    ) ?? null
  );
}

function resultFromSnapshot(
  code: CartVerificationCode,
  snapshot: CartVerificationSnapshot,
  diagnostics: CartVerificationDiagnostics,
  values: { verifiedQuantity: number | null; unexpectedLine: CartLine | null },
): CartDeltaVerificationResult {
  return {
    code,
    snapshot,
    verifiedQuantity: values.verifiedQuantity,
    unexpectedLine: values.unexpectedLine,
    diagnostics,
  };
}

function stableResult(
  code: CartVerificationCode,
  snapshot: CartVerificationSnapshot,
  diagnostics: CartVerificationDiagnostics,
): StableCartVerificationResult {
  return { code, snapshot, diagnostics };
}

function createDiagnosticsTracker(now: () => number): {
  observe: (
    snapshot: CartVerificationSnapshot,
    approvedItem: ApprovedCartPlanItem | null,
    observedQuantity: number | null,
  ) => void;
  finish: (code: CartVerificationCode, stabilityCount: number) => CartVerificationDiagnostics;
} {
  const startedAt = now();
  let attemptCount = 0;
  let bestObservedItemCount = 0;
  let bestAcceptedCartLineCount = 0;
  let expectedIdentitySeen = false;
  const observedQuantitySequence: number[] = [];

  return {
    observe(snapshot, approvedItem, observedQuantity) {
      attemptCount += 1;
      bestObservedItemCount = Math.max(
        bestObservedItemCount,
        snapshot.cart.itemCount,
        snapshot.parsedSummaryItemCount ?? 0,
      );
      bestAcceptedCartLineCount = Math.max(
        bestAcceptedCartLineCount,
        snapshot.acceptedCartItemCount,
      );
      if (approvedItem) {
        expectedIdentitySeen =
          expectedIdentitySeen ||
          Boolean(
            (approvedItem.itemId && snapshot.itemIds.includes(approvedItem.itemId)) ||
            snapshot.cart.items.some((line) => cartLineMatchesApprovedItem(line, approvedItem)),
          );
      }
      if (observedQuantity !== null) {
        observedQuantitySequence.push(observedQuantity);
        if (observedQuantitySequence.length > 40) {
          observedQuantitySequence.shift();
        }
      }
    },
    finish(code, stabilityCount) {
      return {
        attemptCount,
        elapsedMs: Math.max(0, now() - startedAt),
        bestObservedItemCount,
        bestAcceptedCartLineCount,
        expectedIdentitySeen,
        observedQuantitySequence,
        stabilityCount,
        terminalVerificationCode: code,
        noRepeatClickConfirmed: true,
        checkoutInvoked: false,
      };
    },
  };
}

function betterSnapshot(
  current: CartVerificationSnapshot | null,
  candidate: CartVerificationSnapshot,
): CartVerificationSnapshot {
  if (!current) {
    return candidate;
  }
  const currentScore = current.acceptedCartItemCount * 10 + current.cart.items.length;
  const candidateScore = candidate.acceptedCartItemCount * 10 + candidate.cart.items.length;
  return candidateScore >= currentScore ? candidate : current;
}

function cartSnapshotSignature(cart: CartSnapshot): string {
  const itemSignatures = cart.items
    .map(
      (item) =>
        `${item.itemId ?? item.productUrl ?? normalizeCartProductTitle(item.title)}:${item.quantity}`,
    )
    .sort();
  return JSON.stringify({
    items: itemSignatures,
    itemCount: cart.itemCount,
    challengeDetected: cart.challengeDetected,
  });
}

function uniqueNullableStrings(values: Array<string | null>): Array<string | null> {
  return Array.from(new Set(values));
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
