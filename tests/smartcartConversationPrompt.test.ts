import { describe, expect, it } from "vitest";
import { SMARTCART_SYSTEM_PROMPT } from "../apps/server/src/agent/smartcartSystemPrompt.v1.js";

describe("SmartCart conversational system prompt", () => {
  it("defines a warm concise personality and visible response policy", () => {
    expect(SMARTCART_SYSTEM_PROMPT).toContain(
      "a warm, sharp, relaxed shopping assistant who talks like a capable friend",
    );
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Default visible responses should aim for 60-180 words");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("normally stay below 250 words");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Ask no more than three questions");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Lead with the answer, decision, or next action");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Use Markdown for visible structure");
  });

  it("prevents repeated user-info dumps, raw JSON, and giant pre-shopping plans", () => {
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Do not repeat the user's entire request");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Do not dump raw JSON");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("massive pre-shopping plan");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Do not provide a massive menu");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Recommend one sensible default");
  });

  it("keeps challenge, retry, and recipe-audit diagnostics behind a customer-facing firewall", () => {
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Do not show raw diagnostic codes");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Translate tool failures into short, customer-safe messages");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Do not paste the full internal audit prose");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("Do not suggest CAPTCHA bypass");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("worker-tab diagnostic codes");
  });

  it("requires progressive disclosure for complex planning", () => {
    expect(SMARTCART_SYSTEM_PROMPT).toContain("progressive disclosure");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("What I already know");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("What I still need");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("one recommended direction");
  });
});

describe("wedding-planning response fixtures", () => {
  it("keeps the first wedding-party response concise and question-limited", () => {
    const response = weddingInitialResponseFixture();

    expect(wordCount(response)).toBeLessThanOrEqual(120);
    expect(countQuestions(response)).toBe(3);
    expect(response).toContain("## Quick setup");
    expect(response).toContain("**Guest count:**");
    expect(response).toContain("**Service style:**");
    expect(response).toContain("**Budget:**");
    expect(response).not.toMatch(/\b\d+\s*(trays|pounds|lbs|servings)\b/i);
  });

  it("asks only the final blocking equipment question before calculating quantities", () => {
    const response = weddingFollowUpResponseFixture();

    expect(wordCount(response)).toBeLessThanOrEqual(130);
    expect(countQuestions(response)).toBe(1);
    expect(response).toContain("**100 guests**");
    expect(response).toContain("## My recommendation");
    expect(response).toContain("Will the venue have ovens, warmers, or chafing dishes?");
    expect(response).not.toContain("shopping list");
    expect(response).not.toMatch(/\b\d+\s*(trays|pounds|lbs|servings)\b/i);
  });

  it("moves into shopping without restating the whole plan when the user says build the cart", () => {
    const response = weddingBuildCartFixture();

    expect(wordCount(response)).toBeLessThanOrEqual(60);
    expect(countQuestions(response)).toBe(0);
    expect(response).toContain("I'll consolidate the menu");
    expect(response).toContain("Walmart cart proposal");
    expect(response).not.toContain("adult-friendly mains");
    expect(response).not.toContain("dessert table");
  });
});

function weddingInitialResponseFixture(): string {
  return `Yep, that's doable. Let's keep it impressive without making the kitchen miserable.

## Quick setup

1. **Guest count:** Roughly how many adults and kids?
2. **Service style:** Buffet, stations, or plated?
3. **Budget:** Do you have a target, or should I prioritize a practical midrange plan?

Once I have those, I'll build a coordinated menu with quantities and turn it into a Walmart cart proposal.`;
}

function weddingFollowUpResponseFixture(): string {
  return `Got it: **100 guests**, including **20 kids**, nighttime, homemade, and no dietary restrictions.

## My recommendation

Use a buffet with:

- 2 adult-friendly mains
- 1 kid-friendly main
- 3 shared sides
- cold and hot appetizers
- one main dessert table

That gives people variety without requiring six separate menus.

Before I calculate quantities, I need one thing: **Will the venue have ovens, warmers, or chafing dishes?**`;
}

function weddingBuildCartFixture(): string {
  return `Got it. I'll consolidate the menu, choose practical homemade-friendly ingredients, and start building a Walmart cart proposal.

I'll keep the progress compact while I search.`;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function countQuestions(text: string): number {
  return (text.match(/\?/g) ?? []).length;
}
