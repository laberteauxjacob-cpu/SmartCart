export const COMPOSER_LINE_HEIGHT_PX = 20;
export const COMPOSER_MIN_ROWS = 2;
export const COMPOSER_MAX_ROWS = 6;
export const COMPOSER_VERTICAL_PADDING_PX = 20;
export const COMPOSER_BUTTON_HEIGHT_PX = 42;
export const COMPOSER_NARROW_WIDTH_PX = 420;

export const COMPOSER_MIN_HEIGHT_PX =
  COMPOSER_MIN_ROWS * COMPOSER_LINE_HEIGHT_PX + COMPOSER_VERTICAL_PADDING_PX;
export const COMPOSER_MAX_HEIGHT_PX =
  COMPOSER_MAX_ROWS * COMPOSER_LINE_HEIGHT_PX + COMPOSER_VERTICAL_PADDING_PX;

export interface ComposerTextareaSizingInput {
  value: string;
  scrollHeight: number;
}

export interface ComposerTextareaSizing {
  heightPx: number;
  overflowY: "hidden" | "auto";
}

export function calculateComposerTextareaSizing(
  input: ComposerTextareaSizingInput,
): ComposerTextareaSizing {
  if (input.value.trim().length === 0) {
    return { heightPx: COMPOSER_MIN_HEIGHT_PX, overflowY: "hidden" };
  }
  const boundedHeight = Math.min(
    Math.max(input.scrollHeight, COMPOSER_MIN_HEIGHT_PX),
    COMPOSER_MAX_HEIGHT_PX,
  );
  return {
    heightPx: boundedHeight,
    overflowY: input.scrollHeight > COMPOSER_MAX_HEIGHT_PX ? "auto" : "hidden",
  };
}

export function composerShouldStack(widthPx: number): boolean {
  return widthPx <= COMPOSER_NARROW_WIDTH_PX;
}
