export type ApiTarget = 'webgl2' | 'webgpu';

export type UniformType = 'float' | 'int' | 'bool' | 'color' | 'vec2' | 'vec3' | 'vec4';

export type UniformValue =
  | number
  | boolean
  | [number, number]
  | [number, number, number]
  | [number, number, number, number];

export interface UniformSchema {
  name: string;
  type: UniformType;
  default: UniformValue;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
}

export interface PassDef {
  id: string;
  label?: string;
  isCompute?: boolean;
  computeWorkgroups?: [number, number, number];
}

export interface TextureInput {
  channel: number;
  url: string;
  label?: string;
}

export interface ShaderSources {
  /** WebGL2: optional custom vertex shader (defaults to full-screen triangle) */
  vertex?: string;
  /** WebGL2: fragment shader source (GLSL ES 3.0) */
  fragment?: string;
  /** WebGL2: optional simulation/feedback fragment (GLSL ES 3.0). When present the
   *  renderer runs a ping-pong buffer: this writes state, `fragment` composites it. */
  buffer?: string;
  /** WebGPU: render shader module (WGSL with @vertex + @fragment entry points) */
  render?: string;
  /** WebGPU: compute shader module (WGSL with @compute entry point) */
  compute?: string;
}

export interface ShaderExample {
  id: string;
  title: string;
  description: string;
  supports: ApiTarget[];
  passes: PassDef[];
  /** Number of ping-pong simulation draws per displayed frame. WebGL2 clamps to 1..4. */
  feedbackSubsteps?: number;
  uniforms: UniformSchema[];
  textures?: TextureInput[];
  sources: {
    webgl2?: Pick<ShaderSources, 'vertex' | 'fragment' | 'buffer'>;
    webgpu?: Pick<ShaderSources, 'render' | 'compute'>;
  };
}
