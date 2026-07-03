import { describe, expect, it } from 'vitest';
import example from '../../src/examples/07-glacial-flow/index';

describe('07-glacial-flow example', () => {
  it('declares WebGL2 feedback rendering with three substeps', () => {
    expect(example.id).toBe('07-glacial-flow');
    expect(example.supports).toEqual(['webgl2']);
    expect(example.feedbackSubsteps).toBe(3);
    expect(example.sources.webgl2?.buffer).toBeTruthy();
    expect(example.sources.webgl2?.fragment).toBeTruthy();
  });

  it('is a textureless color-field effect', () => {
    expect(example.textures).toBeUndefined();
    expect(example.passes.map(pass => pass.id)).toEqual(['sim', 'image']);
    expect(example.description.toLowerCase()).not.toContain('particle');
  });

  it('contains feedback, domain-warp, and mouse hooks', () => {
    const sim = example.sources.webgl2?.buffer ?? '';
    const image = example.sources.webgl2?.fragment ?? '';
    expect(sim).toContain('iPrevious');
    expect(sim).toContain('iMousePrev');
    expect(sim).toContain('vorticity');
    expect(image).toContain('iBuffer');
    expect(image).toContain('domainWarp');
    expect(image).toContain('linearSrgbToOklab');
  });

  it('keeps numeric defaults inside declared ranges', () => {
    for (const uniform of example.uniforms) {
      if (
        typeof uniform.default === 'number'
        && uniform.min !== undefined
        && uniform.max !== undefined
      ) {
        expect(uniform.default).toBeGreaterThanOrEqual(uniform.min);
        expect(uniform.default).toBeLessThanOrEqual(uniform.max);
      }
    }
  });
});
