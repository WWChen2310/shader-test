import { describe, it, expect } from 'vitest';
import { clamp, lerp, smoothstep } from '../../src/lib/math';

describe('clamp', () => {
  it('returns value when within range', () => {
    expect(clamp(0.5, 0, 1)).toBe(0.5);
  });
  it('clamps to min when below', () => {
    expect(clamp(-1, 0, 1)).toBe(0);
  });
  it('clamps to max when above', () => {
    expect(clamp(2, 0, 1)).toBe(1);
  });
});

describe('lerp', () => {
  it('returns a at t=0', () => {
    expect(lerp(0, 10, 0)).toBe(0);
  });
  it('returns b at t=1', () => {
    expect(lerp(0, 10, 1)).toBe(10);
  });
  it('returns midpoint at t=0.5', () => {
    expect(lerp(0, 10, 0.5)).toBe(5);
  });
});

describe('smoothstep', () => {
  it('returns 0 at left edge', () => {
    expect(smoothstep(0, 1, 0)).toBe(0);
  });
  it('returns 1 at right edge', () => {
    expect(smoothstep(0, 1, 1)).toBe(1);
  });
  it('returns 0.5 at midpoint', () => {
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
  });
  it('clamps below edge0', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
  });
  it('clamps above edge1', () => {
    expect(smoothstep(0, 1, 2)).toBe(1);
  });
});
