export const WALMART_HUMAN_VERIFICATION_DIAGNOSTIC = "WALMART_HUMAN_VERIFICATION_REQUIRED";

export type WalmartHumanVerificationSignal =
  | "challenge_flag"
  | "page_type_challenge"
  | "page_type_login"
  | "url_challenge"
  | "visible_text";

export interface WalmartHumanVerificationInput {
  challengeDetected?: boolean | null;
  pageType?: string | null;
  url?: string | null;
  visibleText?: string | null;
  documentNonce?: string | null;
  observedAt?: string | null;
}

export interface WalmartHumanVerificationDiagnostic {
  detected: boolean;
  signals: WalmartHumanVerificationSignal[];
  pageType: string | null;
  urlPath: string | null;
  documentNonce: string | null;
  observedAt: string;
}

const CHALLENGE_PATH_PATTERN =
  /(?:^|\/)(blocked|challenge|verify|captcha|robot-or-human)(?:\/|$)|\/blocked\b/i;
const CHALLENGE_TEXT_PATTERNS = [
  /captcha/i,
  /robot\s+or\s+human/i,
  /verify you are human/i,
  /are you a human/i,
  /press\s+(and|&)?\s*hold/i,
  /security check/i,
  /unusual traffic/i,
  /blocked/i,
];

export function detectWalmartHumanVerification(
  input: WalmartHumanVerificationInput,
): WalmartHumanVerificationDiagnostic {
  const signals: WalmartHumanVerificationSignal[] = [];
  const pageType = sanitizePageType(input.pageType);
  const urlPath = sanitizeUrlPath(input.url);

  if (input.challengeDetected) {
    signals.push("challenge_flag");
  }
  if (pageType === "challenge") {
    signals.push("page_type_challenge");
  }
  if (pageType === "login") {
    signals.push("page_type_login");
  }
  if (urlPath && CHALLENGE_PATH_PATTERN.test(urlPath)) {
    signals.push("url_challenge");
  }
  if (input.visibleText && detectHumanVerificationText(input.visibleText)) {
    signals.push("visible_text");
  }

  return {
    detected: signals.length > 0,
    signals: [...new Set(signals)],
    pageType,
    urlPath,
    documentNonce: sanitizeNonce(input.documentNonce),
    observedAt: sanitizeObservedAt(input.observedAt),
  };
}

function detectHumanVerificationText(text: string): boolean {
  const sanitized = text.replace(/\s+/g, " ").trim().slice(0, 5000);
  return CHALLENGE_TEXT_PATTERNS.some((pattern) => pattern.test(sanitized));
}

function sanitizePageType(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  return value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || null;
}

function sanitizeUrlPath(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    return new URL(value).pathname.slice(0, 160) || "/";
  } catch {
    return value.replace(/[^A-Za-z0-9/_?&=.-]/g, "").slice(0, 160) || null;
  }
}

function sanitizeNonce(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  return value.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80) || null;
}

function sanitizeObservedAt(value: string | null | undefined): string {
  if (!value) {
    return new Date().toISOString();
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : new Date().toISOString();
}
