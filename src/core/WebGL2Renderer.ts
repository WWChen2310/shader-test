import type { Renderer, RendererCapabilities, FrameState } from './Renderer';
import type { ShaderExample, UniformValue } from './ShaderExample';
import { ShaderCompileError, parseGLSLLog } from './ShaderCompileError';
import { getFeedbackTiming } from './feedback';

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
}

export class WebGL2Renderer implements Renderer {
  private gl!: WebGL2RenderingContext;
  private vao!: WebGLVertexArrayObject;
  private passes: PassState[] = [];
  // Keyed by the program object itself — String(WebGLProgram) is identical for every
  // program, so a string key would collide once there is more than one program.
  private uniformCache = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private channelTextures = new Map<number, WebGLTexture>();

  // Feedback (ping-pong) state — only used when an example declares a `buffer` source.
  private feedback = false;
  private feedbackSubsteps: number | undefined = 1;
  private simProgram: WebGLProgram | null = null;
  private imageProgram: WebGLProgram | null = null;
  private fbos: [WebGLFramebuffer, WebGLFramebuffer] | null = null;
  private bufTex: [WebGLTexture, WebGLTexture] | null = null;
  private bufSize: [number, number] = [0, 0];
  private readIdx = 0;
  private floatOk = false;

  readonly capabilities: RendererCapabilities = {
    supportsCompute: false,
    apiTarget: 'webgl2',
  };

  async init(canvas: HTMLCanvasElement): Promise<void> {
    // preserveDrawingBuffer keeps the canvas readable via readPixels/toDataURL after
    // compositing — needed for screenshot/pixel-based tests in headless browsers.
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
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

    this.imageProgram = this.buildProgram(src.vertex ?? DEFAULT_VERT, src.fragment, 'image');
    this.feedback = !!src.buffer;
    this.feedbackSubsteps = example.feedbackSubsteps;

    if (this.feedback) {
      this.simProgram = this.buildProgram(DEFAULT_VERT, src.buffer!, 'sim');
      this.floatOk = !!this.gl.getExtension('EXT_color_buffer_float');
      this.passes = [{ program: this.simProgram }, { program: this.imageProgram }];
    } else {
      this.passes = [{ program: this.imageProgram }];
    }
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

  /** Cached uniform location lookup, scoped per program. */
  private location(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    let perProgram = this.uniformCache.get(program);
    if (!perProgram) {
      perProgram = new Map();
      this.uniformCache.set(program, perProgram);
    }
    let loc = perProgram.get(name);
    if (loc === undefined) {
      loc = this.gl.getUniformLocation(program, name);
      perProgram.set(name, loc);
    }
    return loc;
  }

  setUniform(name: string, value: UniformValue): void {
    const { gl, passes } = this;
    if (!passes.length) return;

    for (const { program } of passes) {
      gl.useProgram(program);

      const loc = this.location(program, name);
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
    const { gl } = this;
    if (!this.imageProgram) return;

    const [w, h] = state.resolution;

    // Built-in uniforms (applied to every program via the passes loop).
    this.setUniform('iTime', state.time);
    this.setUniform('iTimeDelta', state.timeDelta);
    this.setUniform('iFrame', state.frame);
    this.setUniform('iResolution', [w, h]);
    this.setUniform('iMouse', state.mouse);
    this.setUniform('iMousePrev', state.mousePrev);

    if (this.feedback && this.simProgram) {
      this.ensureBuffers(w, h);
      const timing = getFeedbackTiming(state.timeDelta, this.feedbackSubsteps);

      for (let step = 0; step < timing.substeps; step++) {
        const writeIdx = 1 - this.readIdx;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos![writeIdx]!);
        gl.viewport(0, 0, w, h);
        gl.useProgram(this.simProgram);
        const dtLoc = this.location(this.simProgram, 'iTimeDelta');
        if (dtLoc) gl.uniform1f(dtLoc, timing.substepDelta);
        this.bindSampler(this.simProgram, 'iPrevious', this.bufTex![this.readIdx]!, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.readIdx = writeIdx;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.imageProgram);
      this.bindSampler(this.imageProgram, 'iBuffer', this.bufTex![this.readIdx]!, 0);
      this.bindChannels(this.imageProgram, 1); // iChannelN start at unit 1 (iBuffer holds unit 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.imageProgram);
      this.bindChannels(this.imageProgram, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  private bindSampler(program: WebGLProgram, name: string, tex: WebGLTexture, unit: number): void {
    const { gl } = this;
    const loc = this.location(program, name);
    if (!loc) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  private bindChannels(program: WebGLProgram, baseUnit: number): void {
    const { gl } = this;
    this.channelTextures.forEach((tex, channel) => {
      const loc = this.location(program, `iChannel${channel}`);
      if (!loc) return;
      const unit = baseUnit + channel;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, unit);
    });
  }

  private ensureBuffers(w: number, h: number): void {
    const { gl } = this;
    if (this.bufTex && this.bufSize[0] === w && this.bufSize[1] === h) return;
    this.disposeBuffers();

    const makeTex = (): WebGLTexture => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      const internal = this.floatOk ? gl.RGBA16F : gl.RGBA8;
      const type = this.floatOk ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    const t0 = makeTex();
    const t1 = makeTex();

    const makeFbo = (tex: WebGLTexture): WebGLFramebuffer => {
      const f = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return f;
    };
    const f0 = makeFbo(t0);
    const f1 = makeFbo(t1);

    // If float targets are not framebuffer-complete, fall back to RGBA8 once.
    if (this.floatOk && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(f0);
      gl.deleteFramebuffer(f1);
      gl.deleteTexture(t0);
      gl.deleteTexture(t1);
      this.floatOk = false;
      this.ensureBuffers(w, h);
      return;
    }

    for (const f of [f0, f1]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.bufTex = [t0, t1];
    this.fbos = [f0, f1];
    this.bufSize = [w, h];
    this.readIdx = 0;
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
    if (this.imageProgram) {
      gl.deleteProgram(this.imageProgram);
      this.imageProgram = null;
    }
    if (this.simProgram) {
      gl.deleteProgram(this.simProgram);
      this.simProgram = null;
    }
    this.passes = [];
    this.feedback = false;
    this.feedbackSubsteps = 1;
    this.disposeBuffers();
    this.uniformCache.clear();
  }

  private disposeBuffers(): void {
    const { gl } = this;
    if (!gl) return;
    if (this.fbos) {
      this.fbos.forEach(f => gl.deleteFramebuffer(f));
      this.fbos = null;
    }
    if (this.bufTex) {
      this.bufTex.forEach(t => gl.deleteTexture(t));
      this.bufTex = null;
    }
    this.bufSize = [0, 0];
    this.readIdx = 0;
  }
}
