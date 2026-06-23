import { describe, it, expect } from 'vitest';
import example from '../../src/examples/05-rain-on-glass/index';

describe('05-rain-on-glass example', () => {
  it('declares webgl2 support and both sim + image sources', () => {
    expect(example.id).toBe('05-rain-on-glass');
    expect(example.supports).toEqual(['webgl2']);
    expect(example.sources.webgl2?.fragment).toBeTruthy();
    expect(example.sources.webgl2?.buffer).toBeTruthy();
  });

  it('binds a background texture on channel 0', () => {
    expect(example.textures?.some(t => t.channel === 0)).toBe(true);
  });

  it('has all numeric uniform defaults within their min/max', () => {
    for (const u of example.uniforms) {
      if (typeof u.default === 'number' && u.min !== undefined && u.max !== undefined) {
        expect(u.default).toBeGreaterThanOrEqual(u.min);
        expect(u.default).toBeLessThanOrEqual(u.max);
      }
    }
  });
});
