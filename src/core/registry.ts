import type { ShaderExample } from './ShaderExample';

// Vite glob — picks up every examples/*/index.ts
const modules = import.meta.glob<{ default: ShaderExample }>(
  '../examples/*/index.ts',
  { eager: false }
);

/** Load all examples, sorted by id. */
export async function loadRegistry(): Promise<ShaderExample[]> {
  const loaded = await Promise.all(
    Object.values(modules).map(factory => factory().then(m => m.default))
  );
  return deduplicateById(loaded).sort((a, b) => a.id.localeCompare(b.id));
}

/** Exposed for unit testing with injected modules. */
export function deduplicateById(examples: ShaderExample[]): ShaderExample[] {
  const seen = new Map<string, ShaderExample>();
  for (const ex of examples) {
    if (seen.has(ex.id)) {
      console.warn(`[registry] Duplicate example id "${ex.id}" — keeping first occurrence`);
    } else {
      seen.set(ex.id, ex);
    }
  }
  return [...seen.values()];
}
