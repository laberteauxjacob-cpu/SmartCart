import { createHmac, createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  assertCurrentWriterEligiblePlan,
  assertCurrentWriterEligibleProposal,
  type ApprovedCartPlan,
  type ApprovedCartPlanItem,
  ApprovedCartPlanSchema,
  type CartProposal,
  CartProposalSchema,
  type WalmartStoreSnapshot
} from "@smartcart/contracts";

function roundNullableMoney(value: number | null): number | null {
  return value === null ? null : Math.round((value + Number.EPSILON) * 100) / 100;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

export function normalizeProposalItems(proposal: CartProposal): ApprovedCartPlanItem[] {
  const parsed = CartProposalSchema.parse(proposal);
  return parsed.items.map((item) => ({
    requestId: item.requestId,
    requestedItem: item.requestedItem,
    candidateId: item.candidateId,
    itemId: item.itemId,
    title: item.title,
    sizeText: item.sizeText ?? null,
    productUrl: item.productUrl,
    canonicalProductUrl: item.productUrl,
    quantity: item.quantity,
    unitPrice: roundNullableMoney(item.unitPrice),
    estimatedLineTotal: roundNullableMoney(item.estimatedLineTotal),
    manifestId: item.manifestId,
    requirementId: item.requirementId,
    calculatedPackageCount: item.calculatedPackageCount,
    quantityAwareWriteRequired: item.quantityAwareWriteRequired,
    currentWriterSupported: item.currentWriterSupported,
    approvalBlockingIssues: item.approvalBlockingIssues
  }));
}

export function planHashPayload(
  plan: Pick<ApprovedCartPlan, "summary" | "budget" | "estimatedSubtotal" | "items"> & {
    expectedStore?: WalmartStoreSnapshot | null;
  }
): string {
  return canonicalJson({
    summary: plan.summary,
    budget: roundNullableMoney(plan.budget),
    estimatedSubtotal: roundNullableMoney(plan.estimatedSubtotal),
    items: plan.items,
    expectedStore: plan.expectedStore ?? null
  });
}

export function hashApprovedPlanPayload(
  plan: Pick<ApprovedCartPlan, "summary" | "budget" | "estimatedSubtotal" | "items"> & {
    expectedStore?: WalmartStoreSnapshot | null;
  }
): string {
  return createHash("sha256").update(planHashPayload(plan)).digest("hex");
}

function signPlan(planId: string, sourceHash: string, secret: string): string {
  return createHmac("sha256", secret).update(`${planId}.${sourceHash}`).digest("base64url");
}

export function createApprovedCartPlan(
  proposal: CartProposal,
  secret: string,
  expectedStore: WalmartStoreSnapshot | null = proposal.expectedStore ?? null
): ApprovedCartPlan {
  const parsed = CartProposalSchema.parse(proposal);
  assertCurrentWriterEligibleProposal(parsed);
  const planBase = {
    summary: parsed.summary,
    budget: roundNullableMoney(parsed.budget),
    estimatedSubtotal: roundNullableMoney(parsed.estimatedSubtotal),
    items: normalizeProposalItems(parsed),
    expectedStore
  };
  const planId = randomUUID();
  const sourceHash = hashApprovedPlanPayload(planBase);
  const approvalToken = signPlan(planId, sourceHash, secret);
  return ApprovedCartPlanSchema.parse({
    planId,
    ...planBase,
    sourceHash,
    approvalToken
  });
}

export function validateApprovedCartPlan(plan: ApprovedCartPlan, secret: string): ApprovedCartPlan {
  const parsed = ApprovedCartPlanSchema.parse(plan);
  const expectedHash = hashApprovedPlanPayload({
    ...parsed,
    expectedStore: parsed.expectedStore ?? null
  });
  if (parsed.sourceHash !== expectedHash) {
    throw new Error("Approved plan payload does not match its source hash.");
  }
  const expectedToken = signPlan(parsed.planId, parsed.sourceHash, secret);
  const received = Buffer.from(parsed.approvalToken);
  const expected = Buffer.from(expectedToken);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new Error("Approved plan token is invalid.");
  }
  assertCurrentWriterEligiblePlan(parsed);
  return parsed;
}
