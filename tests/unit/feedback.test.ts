import { describe, expect, it } from 'vitest';
import { getFeedbackTiming } from '../../src/core/feedback';

describe('getFeedbackTiming', () => {
  it('defaults to one substep and preserves a normal delta', () => {
    expect(getFeedbackTiming(1 / 60, undefined)).toEqual({
      substeps: 1,
      substepDelta: 1 / 60,
    });
  });

  it('floors and clamps requested substeps to 1..4', () => {
    expect(getFeedbackTiming(0.02, -4).substeps).toBe(1);
    expect(getFeedbackTiming(0.02, 3.9).substeps).toBe(3);
    expect(getFeedbackTiming(0.02, 99).substeps).toBe(4);
    expect(getFeedbackTiming(0.02, Number.NaN).substeps).toBe(1);
  });

  it('clamps long frame deltas before dividing them', () => {
    expect(getFeedbackTiming(1, 2)).toEqual({
      substeps: 2,
      substepDelta: 1 / 60,
    });
  });

  it('turns invalid deltas into zero', () => {
    expect(getFeedbackTiming(-1, 3).substepDelta).toBe(0);
    expect(getFeedbackTiming(Number.NaN, 3).substepDelta).toBe(0);
  });

  it('gives three equal simulation deltas for the glacial default', () => {
    const timing = getFeedbackTiming(1 / 60, 3);
    expect(timing.substeps).toBe(3);
    expect(timing.substepDelta).toBeCloseTo(1 / 180);
  });
});
