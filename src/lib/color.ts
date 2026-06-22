/**
 * Convert a hex string '#rrggbb' to a [r, g, b] tuple in 0–1 range.
 * Throws if the string is not valid hex color format.
 */
export function hexToVec3(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid hex color: "${hex}"`);
  }
  const n = parseInt(clean, 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

/**
 * Convert a [r, g, b] tuple (0–1 range) to a '#rrggbb' hex string.
 */
export function vec3ToHex(v: [number, number, number]): string {
  const toHex = (c: number) => Math.floor(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${toHex(v[0])}${toHex(v[1])}${toHex(v[2])}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}
