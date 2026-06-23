import type { ShaderExample, UniformValue } from './ShaderExample';

export interface FrameState {
  time: number;
  timeDelta: number;
  frame: number;
  resolution: [number, number];
  /** [x, y, clickX, clickY] — pixel coords, clickX/Y are last click position */
  mouse: [number, number, number, number];
  /** [x, y] — pixel coords of the previous frame's mouse position (y-up) */
  mousePrev: [number, number];
}

export interface RendererCapabilities {
  supportsCompute: boolean;
  apiTarget: 'webgl2' | 'webgpu';
}

export interface Renderer {
  readonly capabilities: RendererCapabilities;
  init(canvas: HTMLCanvasElement): Promise<void>;
  compile(example: ShaderExample): Promise<void>;
  setUniform(name: string, value: UniformValue): void;
  setTexture(channel: number, source: TexImageSource): void;
  render(state: FrameState): void;
  /** Compute readback. WebGL2 always rejects. */
  readback(passId: string): Promise<ArrayBuffer>;
  dispose(): void;
}
