import GUI from 'lil-gui';
import type { UniformSchema, UniformValue } from '../core/ShaderExample';
import { hexToVec3, vec3ToHex } from '../lib/color';

export type UniformChangeCallback = (name: string, value: UniformValue) => void;

/** Build a lil-gui panel from a UniformSchema array.
 *  Returns a cleanup function that destroys the GUI. */
export function buildControls(
  container: HTMLElement,
  schemas: UniformSchema[],
  onChange: UniformChangeCallback
): () => void {
  if (!schemas.length) return () => undefined;

  const gui = new GUI({ container, title: 'Parameters', width: 220 });

  const proxy: Record<string, unknown> = {};

  for (const schema of schemas) {
    const label = schema.label ?? schema.name;
    const def = schema.default;

    switch (schema.type) {
      case 'float':
      case 'int': {
        proxy[schema.name] = def as number;
        const ctrl = gui.add(proxy, schema.name, schema.min, schema.max, schema.step);
        ctrl.name(label);
        ctrl.onChange((v: number) => onChange(schema.name, v));
        break;
      }
      case 'bool': {
        proxy[schema.name] = def as boolean;
        const ctrl = gui.add(proxy, schema.name);
        ctrl.name(label);
        ctrl.onChange((v: boolean) => onChange(schema.name, v));
        break;
      }
      case 'color': {
        const vec = def as [number, number, number];
        proxy[schema.name] = vec3ToHex(vec);
        const ctrl = gui.addColor(proxy, schema.name);
        ctrl.name(label);
        ctrl.onChange((hex: string) => onChange(schema.name, hexToVec3(hex)));
        break;
      }
      case 'vec2': {
        const v = def as [number, number];
        const sub = gui.addFolder(label);
        const p = { x: v[0], y: v[1] };
        const emit = () => onChange(schema.name, [p.x, p.y]);
        sub.add(p, 'x', schema.min, schema.max, schema.step).onChange(emit);
        sub.add(p, 'y', schema.min, schema.max, schema.step).onChange(emit);
        break;
      }
      case 'vec3': {
        const v = def as [number, number, number];
        const sub = gui.addFolder(label);
        const p = { x: v[0], y: v[1], z: v[2] };
        const emit = () => onChange(schema.name, [p.x, p.y, p.z]);
        sub.add(p, 'x', schema.min, schema.max, schema.step).onChange(emit);
        sub.add(p, 'y', schema.min, schema.max, schema.step).onChange(emit);
        sub.add(p, 'z', schema.min, schema.max, schema.step).onChange(emit);
        break;
      }
      case 'vec4': {
        const v = def as [number, number, number, number];
        const sub = gui.addFolder(label);
        const p = { x: v[0], y: v[1], z: v[2], w: v[3] };
        const emit = () => onChange(schema.name, [p.x, p.y, p.z, p.w]);
        ['x', 'y', 'z', 'w'].forEach(k =>
          sub.add(p, k, schema.min, schema.max, schema.step).onChange(emit)
        );
        break;
      }
    }
  }

  return () => gui.destroy();
}
