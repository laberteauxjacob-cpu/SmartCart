import type { BatchJobSnapshot } from "../background/walmartBatchJob.js";

export interface BatchDeliveryContext {
  jobId: string;
  batchId: string;
}

type BatchDeliveryMessage =
  | {
      type: "SMARTCART_BATCH_JOB_MARK_DELIVERED";
      jobId: string;
      batchId: string;
    }
  | {
      type: "SMARTCART_BATCH_JOB_CLEAR";
      jobId: string;
      batchId: string;
    };

export type BatchDeliveryMessageSender = (message: BatchDeliveryMessage) => Promise<unknown>;

export function batchDeliveryFromSnapshot(snapshot: BatchJobSnapshot): BatchDeliveryContext {
  return {
    jobId: snapshot.jobId,
    batchId: snapshot.batchId,
  };
}

export async function acknowledgeBatchDelivery(
  sendMessage: BatchDeliveryMessageSender,
  delivery: BatchDeliveryContext,
): Promise<void> {
  const marked = normalizeDeliveredSnapshot(
    await sendMessage({
      type: "SMARTCART_BATCH_JOB_MARK_DELIVERED",
      jobId: delivery.jobId,
      batchId: delivery.batchId,
    }),
  );
  if (
    !marked ||
    marked.jobId !== delivery.jobId ||
    marked.batchId !== delivery.batchId ||
    marked.outputDelivered !== true
  ) {
    throw new Error("SmartCart could not acknowledge the saved batch output.");
  }
  await clearDeliveredBatchJob(sendMessage, delivery);
}

export async function clearDeliveredBatchJob(
  sendMessage: BatchDeliveryMessageSender,
  delivery: BatchDeliveryContext,
): Promise<void> {
  const cleared = await sendMessage({
    type: "SMARTCART_BATCH_JOB_CLEAR",
    jobId: delivery.jobId,
    batchId: delivery.batchId,
  });
  if (!isClearSuccess(cleared)) {
    throw new Error("SmartCart could not clear the delivered batch output.");
  }
}

function normalizeDeliveredSnapshot(value: unknown): BatchJobSnapshot | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.ok === false) {
    throw new Error(String(record.code ?? "BATCH_JOB_ERROR"));
  }
  if (record.ok === true && typeof record.jobId === "string") {
    return value as BatchJobSnapshot;
  }
  return null;
}

function isClearSuccess(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.ok === false) {
    throw new Error(String(record.code ?? "BATCH_JOB_ERROR"));
  }
  return record.ok === true && record.jobId === undefined;
}
