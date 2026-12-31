export const PULL_DEADZONE_PX = 18;
export const PULL_RAW_THRESHOLD_PX = 120;
export const PULL_MAX_VISUAL_PX = 84;

export interface PullProgressState {
  pullDistance: number;
  progress: number;
  shouldTrigger: boolean;
}

export function computePullProgress(rawDeltaY: number, isAtTop: boolean): PullProgressState {
  if (!isAtTop || !Number.isFinite(rawDeltaY) || rawDeltaY <= PULL_DEADZONE_PX) {
    return {
      pullDistance: 0,
      progress: 0,
      shouldTrigger: false,
    };
  }

  const effectiveDelta = rawDeltaY - PULL_DEADZONE_PX;
  const pullDistance = Math.min(
    PULL_MAX_VISUAL_PX,
    Math.round(PULL_MAX_VISUAL_PX * (1 - Math.exp(-effectiveDelta / 78)))
  );
  const progress = Math.min(1, Number((rawDeltaY / PULL_RAW_THRESHOLD_PX).toFixed(3)));

  return {
    pullDistance,
    progress,
    shouldTrigger: rawDeltaY >= PULL_RAW_THRESHOLD_PX,
  };
}
