import { describe, it, expect } from 'vitest';
import { hexToVec3, vec3ToHex } from '../../src/lib/color';

describe('hexToVec3', () => {
  it('converts #ff0000 to [1, 0, 0]', () => {
    expect(hexToVec3('#ff0000')).toEqual([1, 0, 0]);
  });
  it('converts #000000 to [0, 0, 0]', () => {
    expect(hexToVec3('#000000')).toEqual([0, 0, 0]);
  });
  it('converts #ffffff to [1, 1, 1]', () => {
    const result = hexToVec3('#ffffff');
    expect(result[0]).toBeCloseTo(1);
    expect(result[1]).toBeCloseTo(1);
    expect(result[2]).toBeCloseTo(1);
  });
  it('works without leading #', () => {
    expect(hexToVec3('00ff00')).toEqual([0, 1, 0]);
  });
  it('throws on invalid input', () => {
    expect(() => hexToVec3('gg0000')).toThrow('Invalid hex color');
    expect(() => hexToVec3('#12345')).toThrow('Invalid hex color');
  });
});

describe('vec3ToHex', () => {
  it('converts [1, 0, 0] to #ff0000', () => {
    expect(vec3ToHex([1, 0, 0])).toBe('#ff0000');
  });
  it('converts [0, 0, 0] to #000000', () => {
    expect(vec3ToHex([0, 0, 0])).toBe('#000000');
  });
  it('clamps values outside 0-1 range', () => {
    expect(vec3ToHex([2, -1, 0.5])).toBe('#ff007f');
  });
  it('roundtrips with hexToVec3', () => {
    const hex = '#4a9bce';
    const result = vec3ToHex(hexToVec3(hex));
    expect(result).toBe(hex);
  });
});
