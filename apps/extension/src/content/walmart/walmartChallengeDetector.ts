import { sanitizeText } from "./walmartText.js";

const CHALLENGE_PATTERNS = [
  /captcha/i,
  /verify you are human/i,
  /are you a human/i,
  /press and hold/i,
  /security check/i,
  /unusual traffic/i,
  /robot/i
];

export function detectChallenge(): boolean {
  const text = sanitizeText(document.body?.textContent ?? "", 5000);
  return CHALLENGE_PATTERNS.some((pattern) => pattern.test(text));
}
