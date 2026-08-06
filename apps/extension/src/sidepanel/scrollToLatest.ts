export interface TimelineScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface TimelineScrollState {
  shouldFollowLatest: boolean;
  showJumpToLatest: boolean;
}

const DEFAULT_BOTTOM_THRESHOLD_PX = 72;

export function isNearTimelineBottom(
  metrics: TimelineScrollMetrics,
  thresholdPx = DEFAULT_BOTTOM_THRESHOLD_PX,
): boolean {
  const remaining = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return remaining <= thresholdPx;
}

export function scrollStateAfterUserScroll(
  metrics: TimelineScrollMetrics,
  previous: TimelineScrollState = { shouldFollowLatest: true, showJumpToLatest: false },
  thresholdPx = DEFAULT_BOTTOM_THRESHOLD_PX,
): TimelineScrollState {
  const nearBottom = isNearTimelineBottom(metrics, thresholdPx);
  return {
    shouldFollowLatest: nearBottom,
    showJumpToLatest: nearBottom ? false : previous.showJumpToLatest,
  };
}

export function scrollStateAfterTimelineActivity(
  previous: TimelineScrollState,
): TimelineScrollState {
  if (previous.shouldFollowLatest) {
    return { shouldFollowLatest: true, showJumpToLatest: false };
  }
  return { shouldFollowLatest: false, showJumpToLatest: true };
}

export function scrollStateAfterJumpToLatest(): TimelineScrollState {
  return { shouldFollowLatest: true, showJumpToLatest: false };
}
