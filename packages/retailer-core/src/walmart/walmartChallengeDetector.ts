import { JSDOM } from "jsdom";
import { sanitizeText } from "./walmartText.js";

const CHALLENGE_PATTERNS = [
  /captcha/i,
  /robot/i,
  /verify you are human/i,
  /are you a human/i,
  /press and hold/i,
  /security check/i,
  /unusual traffic/i,
  /blocked/i
];

export function detectChallengeFromText(text: string): boolean {
  const sanitized = sanitizeText(text, 5000);
  return CHALLENGE_PATTERNS.some((pattern) => pattern.test(sanitized));
}

export function detectChallengeFromHtml(html: string): boolean {
  const dom = new JSDOM(html);
  const document = dom.window.document;
  const visibleText = sanitizeText(document.body?.textContent ?? "", 5000);
  return detectChallengeFromText(visibleText);
}
