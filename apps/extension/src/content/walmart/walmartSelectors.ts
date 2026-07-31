import { sanitizeText } from "./walmartText.js";

export function isVisible(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  if (element.getAttribute("hidden") !== null || element.getAttribute("aria-hidden") === "true") {
    return false;
  }
  const style = window.getComputedStyle(element);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    (style.opacity !== "" && Number(style.opacity) === 0)
  ) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function firstText(root: ParentNode, selectors: string[], maxLength = 180): string {
  for (const selector of selectors) {
    const element = root.querySelector(selector);
    const text = sanitizeText(element?.textContent ?? "", maxLength);
    if (text && isVisible(element)) {
      return text;
    }
  }
  return "";
}

export function visibleButtonsByText(pattern: RegExp): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll("button"))
    .filter((button): button is HTMLButtonElement => button instanceof HTMLButtonElement)
    .filter((button) => isVisible(button) && pattern.test(sanitizeText(button.textContent ?? "", 80)));
}

export function diagnosticSummary(action: string, missing: string): string {
  return sanitizeText(
    `${action} failed on ${window.location.href}. Missing ${missing}. Page text: ${document.body?.textContent ?? ""}`,
    360
  );
}
