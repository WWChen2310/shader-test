export interface FeedbackTiming {
  substeps: number;
  substepDelta: number;
}

export function getFeedbackTiming(
  frameDelta: number,
  requestedSubsteps: number | undefined,
): FeedbackTiming {
  const requested = Number.isFinite(requestedSubsteps)
    ? Math.floor(requestedSubsteps!)
    : 1;
  const substeps = Math.min(4, Math.max(1, requested));
  const safeDelta = Number.isFinite(frameDelta) && frameDelta > 0
    ? Math.min(frameDelta, 1 / 30)
    : 0;
  return { substeps, substepDelta: safeDelta / substeps };
}
