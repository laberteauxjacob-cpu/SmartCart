import { describe, expect, it } from "vitest";
import {
  isNearTimelineBottom,
  scrollStateAfterJumpToLatest,
  scrollStateAfterTimelineActivity,
  scrollStateAfterUserScroll,
} from "./scrollToLatest.js";

describe("timeline scroll state", () => {
  it("treats near-bottom state as following new output", () => {
    expect(
      isNearTimelineBottom({ scrollTop: 920, clientHeight: 500, scrollHeight: 1440 }),
    ).toBe(true);

    expect(
      scrollStateAfterTimelineActivity({
        shouldFollowLatest: true,
        showJumpToLatest: false,
      }),
    ).toEqual({ shouldFollowLatest: true, showJumpToLatest: false });
  });

  it("does not auto-jump when the user has scrolled up", () => {
    const scrolledUp = scrollStateAfterUserScroll(
      { scrollTop: 200, clientHeight: 500, scrollHeight: 1400 },
      { shouldFollowLatest: true, showJumpToLatest: false },
    );
    expect(scrolledUp).toEqual({ shouldFollowLatest: false, showJumpToLatest: false });

    expect(scrollStateAfterTimelineActivity(scrolledUp)).toEqual({
      shouldFollowLatest: false,
      showJumpToLatest: true,
    });
  });

  it("jump to latest returns to bottom-following mode", () => {
    expect(scrollStateAfterJumpToLatest()).toEqual({
      shouldFollowLatest: true,
      showJumpToLatest: false,
    });
  });
});
