import { sanitizeText } from "./walmartText.js";

export interface WalmartSearchSubmission {
  ok: boolean;
  method: "visible-search-box";
  diagnostic?: string;
}

const SEARCH_INPUT_SELECTORS = [
  "input[type='search']",
  "input[name='q']",
  "input[name='query']",
  "input[aria-label*='search' i]",
  "input[placeholder*='search' i]",
  "[role='searchbox']",
  "form[action*='/search'] input"
] as const;

const HEADER_SELECTORS = ["header", "[role='banner']", "[data-testid*='header' i]", "nav"] as const;

export function submitWalmartHeaderSearch(query: string): WalmartSearchSubmission {
  const input = findPrimarySearchInput();
  if (!input) {
    return { ok: false, method: "visible-search-box", diagnostic: "SEARCH_INPUT_NOT_FOUND" };
  }

  input.focus();
  setInputValue(input, query);
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: query }));
  input.dispatchEvent(new Event("change", { bubbles: true }));

  const form = input.form ?? input.closest("form");
  const submitButton = findSearchSubmitButton(form, input);
  if (submitButton) {
    submitButton.click();
  } else if (form?.requestSubmit) {
    form.requestSubmit();
  } else if (form) {
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  }

  input.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true
    })
  );
  input.dispatchEvent(
    new KeyboardEvent("keyup", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true
    })
  );

  return { ok: true, method: "visible-search-box" };
}

function findPrimarySearchInput(): HTMLInputElement | null {
  for (const scope of preferredSearchScopes()) {
    const input = findSearchInputInScope(scope);
    if (input) {
      return input;
    }
  }
  return findSearchInputInScope(document);
}

function preferredSearchScopes(): ParentNode[] {
  return HEADER_SELECTORS.flatMap((selector) => Array.from(document.querySelectorAll(selector))).filter(
    (element) => isLikelyVisible(element)
  );
}

function findSearchInputInScope(scope: ParentNode): HTMLInputElement | null {
  for (const selector of SEARCH_INPUT_SELECTORS) {
    for (const element of Array.from(scope.querySelectorAll(selector))) {
      if (element instanceof HTMLInputElement && isLikelyPrimarySearchInput(element)) {
        return element;
      }
    }
  }
  return null;
}

function findSearchSubmitButton(
  form: HTMLFormElement | null,
  input: HTMLInputElement
): HTMLButtonElement | null {
  const scope = form ?? input.closest("header") ?? input.ownerDocument;
  const buttons = Array.from(
    scope.querySelectorAll("button[type='submit'], button[aria-label*='search' i], button")
  ).filter((button): button is HTMLButtonElement => button instanceof HTMLButtonElement);
  return (
    buttons.find((button) => isLikelyVisible(button) && /search/i.test(accessibleText(button))) ??
    buttons.find((button) => isLikelyVisible(button) && button.type === "submit") ??
    null
  );
}

function isLikelyPrimarySearchInput(input: HTMLInputElement): boolean {
  if (!isLikelyVisible(input) || input.disabled || input.readOnly) {
    return false;
  }
  const descriptor = [
    input.type,
    input.name,
    input.id,
    input.getAttribute("role"),
    input.getAttribute("aria-label"),
    input.getAttribute("placeholder"),
    input.form?.getAttribute("action")
  ]
    .map((value) => sanitizeText(value ?? "", 80))
    .join(" ");
  return /search|query|\bq\b/i.test(descriptor);
}

function accessibleText(element: Element): string {
  return sanitizeText(
    [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.textContent
    ]
      .filter(Boolean)
      .join(" "),
    120
  );
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  valueSetter?.call(input, value);
  if (!valueSetter) {
    input.value = value;
  }
}

function isLikelyVisible(element: Element): boolean {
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
