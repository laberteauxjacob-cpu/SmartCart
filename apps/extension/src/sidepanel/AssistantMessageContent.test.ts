import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  assistantCollapseButtonLabel,
  AssistantMessageContent,
  messageClassName,
  safeMarkdownUrl,
  shouldCollapseAssistantMessage,
} from "./AssistantMessageContent.js";

describe("AssistantMessageContent Markdown rendering", () => {
  it("renders bold, headings, lists, and inline code semantically", () => {
    const html = renderMarkdown(`## Quick setup

**Guest count:** 120

- appetizers
- \`desserts\`

1. Pick service style`);

    expect(html).toContain("<h2>Quick setup</h2>");
    expect(html).toContain("<strong>Guest count:</strong>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<code>desserts</code>");
  });

  it("renders GFM checklists and tables", () => {
    const html = renderMarkdown(`- [x] confirmed
- [ ] equipment

| Item | Count |
| --- | ---: |
| trays | 4 |`);

    expect(html).toContain("<input");
    expect(html).toContain("type=\"checkbox\"");
    expect(html).toContain("<table>");
    expect(html).toContain("<th>Item</th>");
    expect(html).toContain("<td>trays</td>");
  });

  it("ignores raw HTML and does not render active scripts or handlers", () => {
    const html = renderMarkdown(`Hello <strong onclick="alert(1)">bad</strong>

<script>window.smartcartPwned = true</script>

<iframe src="https://example.com"></iframe>`);

    expect(html).not.toContain("onclick");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("smartcartPwned");
  });

  it("allows safe http and https links with noopener noreferrer", () => {
    const html = renderMarkdown("[Open example](https://example.com/path)");

    expect(html).toContain('href="https://example.com/path"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
  });

  it("rejects javascript links and private Walmart account/cart URLs", () => {
    const html = renderMarkdown(`[Bad](javascript:alert(1))

[Cart](https://www.walmart.com/cart)

[Account](https://www.walmart.com/account/login)`);

    expect(html).not.toContain("javascript:");
    expect(html).not.toContain('href="https://www.walmart.com/cart"');
    expect(html).not.toContain('href="https://www.walmart.com/account/login"');
    expect(safeMarkdownUrl("https://www.walmart.com/search?q=apples")).toBe(
      "https://www.walmart.com/search?q=apples",
    );
    expect(safeMarkdownUrl("mailto:test@example.com")).toBeUndefined();
  });
});

describe("assistant message presentation helpers", () => {
  it("keeps user, status, and error messages plain while assistant messages are selectable", () => {
    expect(messageClassName("assistant")).toBe("message assistant selectable-message");
    expect(messageClassName("user")).toBe("message user");
    expect(messageClassName("status")).toBe("message status");
    expect(messageClassName("error")).toBe("message error");

    const userHtml = renderToStaticMarkup(
      createElement("div", { className: messageClassName("user") }, "<strong>not trusted</strong>"),
    );
    expect(userHtml).toContain("&lt;strong&gt;not trusted&lt;/strong&gt;");
  });

  it("collapses long rendered assistant messages and leaves short messages open", () => {
    expect(
      shouldCollapseAssistantMessage({
        renderedHeightPx: 240,
        renderedLineCount: 23,
      }),
    ).toBe(true);
    expect(
      shouldCollapseAssistantMessage({
        renderedHeightPx: 120,
        renderedLineCount: 6,
      }),
    ).toBe(false);
    expect(
      shouldCollapseAssistantMessage({
        renderedHeightPx: 400,
      }),
    ).toBe(true);
  });

  it("uses accessible expand and collapse labels", () => {
    expect(assistantCollapseButtonLabel(false)).toBe("Show details");
    expect(assistantCollapseButtonLabel(true)).toBe("Show less");
  });

  it("keeps complete assistant text in the rendered DOM for selection and copying", () => {
    const longText = Array.from({ length: 30 }, (_, index) => `Line ${index + 1}`).join("\n\n");
    const html = renderMarkdown(longText);

    expect(html).toContain('class="assistant-message-shell');
    expect(html).toContain('data-character-count="');
    expect(html).toContain("Line 1");
    expect(html).toContain("Line 30");
  });
});

function renderMarkdown(markdown: string): string {
  return renderToStaticMarkup(createElement(AssistantMessageContent, { text: markdown }));
}
