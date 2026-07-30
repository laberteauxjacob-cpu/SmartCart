// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function sanitizeText(value: unknown, maxLength = 180): string {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function nullableText(value: unknown, maxLength = 120): string | null {
  const sanitized = sanitizeText(value, maxLength);
  return sanitized.length > 0 ? sanitized : null;
}

export function parsePrice(value: unknown): number | null {
  const text = sanitizeText(value, 80);
  const match = text.match(/\$?\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)/);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? roundMoney(parsed) : null;
}

export function parseRating(value: unknown): number | null {
  const text = sanitizeText(value, 100);
  const match = text.match(/([0-5](?:\.[0-9])?)\s*(?:out of|stars?|rating)/i);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 5 ? parsed : null;
}

export function parseReviewCount(value: unknown): number | null {
  const text = sanitizeText(value, 100);
  const match = text.match(/([0-9]+(?:,[0-9]{3})*)\s*(?:reviews?|ratings?)/i);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number(match[1].replace(/,/g, ""));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function parseQuantity(value: unknown): number | null {
  const text = sanitizeText(value, 40);
  const match = text.match(/([0-9]+)/);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function stableId(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `sc-${(hash >>> 0).toString(36)}`;
}
