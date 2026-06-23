import { describe, it, expect } from 'vitest';
import { deduplicateById, loadRegistry } from '../../src/core/registry';
import type { ShaderExample } from '../../src/core/ShaderExample';

function makeExample(id: string): ShaderExample {
  return {
    id,
    title: id,
    description: '',
    supports: ['webgl2'],
    passes: [{ id: 'main' }],
    uniforms: [],
    sources: { webgl2: { fragment: '' } },
  };
}

describe('deduplicateById', () => {
  it('returns examples unchanged when ids are unique', () => {
    const examples = [makeExample('a'), makeExample('b'), makeExample('c')];
    expect(deduplicateById(examples)).toHaveLength(3);
  });

  it('removes duplicates keeping first occurrence', () => {
    const first = makeExample('dup');
    const second = { ...makeExample('dup'), title: 'second' };
    const result = deduplicateById([first, second, makeExample('other')]);
    expect(result).toHaveLength(2);
    expect(result.find(e => e.id === 'dup')?.title).toBe('dup');
  });

  it('returns empty array for empty input', () => {
    expect(deduplicateById([])).toEqual([]);
  });
});

describe('loadRegistry', () => {
  it('loads all example modules sorted by id', async () => {
    const examples = await loadRegistry();
    const ids = examples.map(e => e.id);
    expect(ids).toContain('01-procedural-plasma');
    expect(ids).toContain('05-rain-on-glass');
    expect([...ids]).toEqual([...ids].sort((a, b) => a.localeCompare(b)));
  });
});
