import { describe, expect, it } from "vitest";
import {
  calculateComposerTextareaSizing,
  composerShouldStack,
  COMPOSER_BUTTON_HEIGHT_PX,
  COMPOSER_MAX_HEIGHT_PX,
  COMPOSER_MIN_HEIGHT_PX,
} from "./composerLayout.js";

describe("composer layout", () => {
  it("uses minimum height for empty input", () => {
    expect(calculateComposerTextareaSizing({ value: "", scrollHeight: 400 })).toEqual({
      heightPx: COMPOSER_MIN_HEIGHT_PX,
      overflowY: "hidden",
    });
  });

  it("grows multiline input within bounds", () => {
    expect(calculateComposerTextareaSizing({ value: "line 1\nline 2\nline 3", scrollHeight: 94 }))
      .toEqual({
        heightPx: 94,
        overflowY: "hidden",
      });
  });

  it("stops long input at maximum height and scrolls internally", () => {
    expect(calculateComposerTextareaSizing({ value: "long".repeat(500), scrollHeight: 900 }))
      .toEqual({
        heightPx: COMPOSER_MAX_HEIGHT_PX,
        overflowY: "auto",
      });
  });

  it("keeps the send button fixed near normal control height", () => {
    expect(COMPOSER_BUTTON_HEIGHT_PX).toBeGreaterThanOrEqual(40);
    expect(COMPOSER_BUTTON_HEIGHT_PX).toBeLessThanOrEqual(44);
  });

  it("does not use the textarea height as the send button height", () => {
    const textarea = calculateComposerTextareaSizing({ value: "long".repeat(500), scrollHeight: 900 });
    expect(textarea.heightPx).toBeGreaterThan(COMPOSER_BUTTON_HEIGHT_PX);
  });

  it("stacks only at narrow side-panel widths", () => {
    expect(composerShouldStack(390)).toBe(true);
    expect(composerShouldStack(520)).toBe(false);
  });

  it("resets to minimum height after send or remount with empty input", () => {
    const beforeSend = calculateComposerTextareaSizing({ value: "long".repeat(500), scrollHeight: 900 });
    const afterSend = calculateComposerTextareaSizing({ value: "", scrollHeight: beforeSend.heightPx });
    const afterRemount = calculateComposerTextareaSizing({ value: "", scrollHeight: 0 });

    expect(afterSend.heightPx).toBe(COMPOSER_MIN_HEIGHT_PX);
    expect(afterRemount.heightPx).toBe(COMPOSER_MIN_HEIGHT_PX);
  });
});
