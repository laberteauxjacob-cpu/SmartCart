import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(process.cwd(), "apps/extension/src/sidepanel/styles.css"), "utf8");
const appSource = readFileSync(resolve(process.cwd(), "apps/extension/src/sidepanel/App.tsx"), "utf8");
const contractsSource = readFileSync(resolve(process.cwd(), "packages/contracts/src/index.ts"), "utf8");

describe("side-panel shell layout", () => {
  it("uses named grid areas so optional build warnings cannot shift composer placement", () => {
    expect(styles).toContain("grid-template-areas");
    expect(styles).toContain('"header"');
    expect(styles).toContain('"build_warning"');
    expect(styles).toContain('"status"');
    expect(styles).toContain('"conversation"');
    expect(styles).toContain('"composer"');
    expect(styles).toContain("grid-template-rows: auto auto auto minmax(0, 1fr) auto");
    expect(styles).toContain(".build-mismatch-warning.is-empty");
  });

  it("keeps conversation as the only primary flexible vertical region", () => {
    expect(styles).toMatch(/\.conversation\s*\{[\s\S]*grid-area:\s*conversation;/);
    expect(styles).toMatch(/\.conversation\s*\{[\s\S]*overflow-y:\s*auto;/);
    expect(styles).toMatch(/\.conversation\s*\{[\s\S]*min-height:\s*0;/);
    expect(styles).toMatch(/\.composer\s*\{[\s\S]*grid-area:\s*composer;/);
    expect(styles).toMatch(/\.composer textarea\s*\{[\s\S]*max-height:\s*140px;/);
    expect(styles).toMatch(/\.composer \.primary-button\s*\{[\s\S]*height:\s*42px;/);
  });

  it("moves diagnostics into the header and keeps the drawer as a fixed overlay", () => {
    expect(styles).not.toContain(".diagnostics-bar");
    expect(styles).toContain(".diagnostics-open-button");
    expect(styles).toMatch(/\.diagnostics-overlay\s*\{[\s\S]*position:\s*fixed;/);
    expect(styles).toMatch(/\.diagnostics-drawer\s*\{[\s\S]*height:\s*100dvh;/);
    expect(styles).toContain(".narrow-label");
    expect(appSource).toContain('aria-label="Developer diagnostics"');
    expect(appSource).toContain("diagnosticsReturnFocusRef.current?.focus");
  });

  it("targets the active proposal entry when jumping to the revised proposal", () => {
    expect(appSource).toContain("activeProposalEntryRef");
    expect(appSource).toContain("activeProposalEntryRef.current ?? timelineSentinelRef.current");
  });

  it("renders local image-ready meal placeholders without remote image URLs", () => {
    expect(styles).toContain(".meal-image-placeholder");
    expect(styles).toContain("aspect-ratio: 4 / 3");
    expect(contractsSource).toContain("imagePresentation");
    expect(appSource).toContain("imageAltText");
    expect(appSource).not.toContain("<img");
    expect(appSource).not.toContain("https://");
  });

  it("serializes meal-plan card actions behind selection sync", () => {
    expect(appSource).toContain("mealPlanOperationLockedRef");
    expect(appSource).toContain("mealPlanSelectionPromiseRef");
    expect(appSource).toContain("await waitForMealPlanSelectionSync()");
    expect(appSource).toContain('"/api/meal-plans/regenerate"');
    expect(appSource).not.toContain("Regenerate only these meal-plan items");
  });

  it("keeps recoverable meal-plan errors inside card state instead of raw timeline output", () => {
    expect(appSource).toContain("SmartCartApiError");
    expect(appSource).toContain("safeErrorMessage");
    expect(appSource).toContain("Your current meal plan was kept. Choose another replacement or retry.");
    expect(appSource).not.toContain('appendMessage(\\n        "error",\\n        error instanceof Error ? error.message');
  });
});
