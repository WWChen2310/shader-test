import type { Renderer, RendererCapabilities, FrameState } from './Renderer';
import type { ShaderExample, UniformValue } from './ShaderExample';
import { ShaderCompileError, parseGLSLLog } from './ShaderCompileError';

const DEFAULT_VERT = `#version 300 es
void main() {
  // Full-screen triangle via gl_VertexID
  vec2 positions[3];
  positions[0] = vec2(-1.0, -1.0);
  positions[1] = vec2(3.0, -1.0);
  positions[2] = vec2(-1.0, 3.0);
  gl_Position = vec4(positions[gl_VertexID], 0.0, 1.0);
}`;

interface PassState {
  program: WebGLProgram;
  fbo: WebGLFramebuffer | null;
  colorTex: WebGLTexture | null;
}

export class WebGL2Renderer implements Renderer {
  private gl!: WebGL2RenderingContext;
  private vao!: WebGLVertexArrayObject;
  private passes: PassState[] = [];
  private uniformCache = new Map<string, WebGLUniformLocation | null>();
  private channelTextures = new Map<number, WebGLTexture>();

  readonly capabilities: RendererCapabilities = {
    supportsCompute: false,
    apiTarget: 'webgl2',
  };

  async init(canvas: HTMLCanvasElement): Promise<void> {
    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('WebGL2 is not supported in this browser.');
    this.gl = gl;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
  }

  async compile(example: ShaderExample): Promise<void> {
    this.disposePasses();
    const src = example.sources.webgl2;
    if (!src?.fragment) {
      throw new Error(`Example "${example.id}" has no WebGL2 fragment source.`);
    }

    const passId = example.passes[0]?.id ?? 'main';
    const program = this.buildProgram(
      src.vertex ?? DEFAULT_VERT,
      src.fragment,
      passId
    );
    this.passes = [{ program, fbo: null, colorTex: null }];
    this.uniformCache.clear();
  }

  private buildProgram(vertSrc: string, fragSrc: string, passId: string): WebGLProgram {
    const { gl } = this;
    const vert = this.compileShader(gl.VERTEX_SHADER, vertSrc, passId);
    const frag = this.compileShader(gl.FRAGMENT_SHADER, fragSrc, passId);

    const program = gl.createProgram()!;
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);

    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? 'Unknown link error';
      throw new ShaderCompileError([{ passId, line: null, message: log }]);
    }
    return program;
  }

  private compileShader(type: number, source: string, passId: string): WebGLShader {
    const { gl } = this;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? 'Unknown shader error';
      const errors = parseGLSLLog(log, passId);
      throw new ShaderCompileError(errors.length ? errors : [{ passId, line: null, message: log }]);
    }
    return shader;
  }

  setUniform(name: string, value: UniformValue): void {
    const { gl, passes } = this;
    if (!passes.length) return;

    for (const { program } of passes) {
      gl.useProgram(program);

      const cacheKey = `${program}:${name}`;
      let loc = this.uniformCache.get(cacheKey);
      if (loc === undefined) {
        loc = gl.getUniformLocation(program, name);
        this.uniformCache.set(cacheKey, loc);
      }
      if (!loc) continue;

      if (typeof value === 'boolean') {
        gl.uniform1i(loc, value ? 1 : 0);
      } else if (typeof value === 'number') {
        gl.uniform1f(loc, value);
      } else if (value.length === 2) {
        gl.uniform2fv(loc, value);
      } else if (value.length === 3) {
        gl.uniform3fv(loc, value);
      } else {
        gl.uniform4fv(loc, value);
      }
    }
  }

  setTexture(channel: number, source: TexImageSource): void {
    const { gl } = this;
    let tex = this.channelTextures.get(channel);
    if (!tex) {
      tex = gl.createTexture()!;
      this.channelTextures.set(channel, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  render(state: FrameState): void {
    const { gl, passes } = this;
    if (!passes.length) return;

    const [w, h] = state.resolution;
    gl.viewport(0, 0, w, h);

    const { program } = passes[0]!;
    gl.useProgram(program);

    // Built-in uniforms
    this.setUniform('iTime', state.time);
    this.setUniform('iTimeDelta', state.timeDelta);
    this.setUniform('iFrame', state.frame);
    this.setUniform('iResolution', [w, h]);
    this.setUniform('iMouse', state.mouse);

    // Channel textures
    this.channelTextures.forEach((tex, channel) => {
      const cacheKey = `${program}:iChannel${channel}`;
      let loc = this.uniformCache.get(cacheKey);
      if (loc === undefined) {
        loc = gl.getUniformLocation(program, `iChannel${channel}`);
        this.uniformCache.set(cacheKey, loc);
      }
      if (loc) {
        gl.activeTexture(gl.TEXTURE0 + channel);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(loc, channel);
      }
    });

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  async readback(_passId: string): Promise<ArrayBuffer> {
    return Promise.reject(new Error('WebGL2 does not support compute readback.'));
  }

  dispose(): void {
    this.disposePasses();
    this.channelTextures.forEach(tex => this.gl?.deleteTexture(tex));
    this.channelTextures.clear();
    if (this.gl && this.vao) this.gl.deleteVertexArray(this.vao);
  }

  private disposePasses(): void {
    const { gl } = this;
    if (!gl) return;
    for (const { program, fbo, colorTex } of this.passes) {
      gl.deleteProgram(program);
      if (fbo) gl.deleteFramebuffer(fbo);
      if (colorTex) gl.deleteTexture(colorTex);
    }
    this.passes = [];
    this.uniformCache.clear();
  }
}
