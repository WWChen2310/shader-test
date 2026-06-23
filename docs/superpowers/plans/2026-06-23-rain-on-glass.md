# Rain on Glass (`05-rain-on-glass`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a realistic "water droplets on a rainy window" shader example whose droplets/streaks refract a landscape photo, persistently accumulate and run downward, and can be wiped away with the mouse.

**Architecture:** Introduce a generic, optional **ping-pong feedback buffer** into `WebGL2Renderer` (Shadertoy "Buffer A + Image" model). A simulation fragment shader maintains a persistent water-state texture (RGBA16F, RGBA8 fallback); an image fragment shader reads that state plus the background photo to composite refraction, fog, and specular. A new `iMousePrev` built-in enables gap-free segment-based wiping.

**Tech Stack:** TypeScript, Vite, WebGL2 (GLSL ES 3.00), Vitest (jsdom unit), Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-06-23-rain-on-glass-design.md`

**Conventions (read once):**
- Built-in uniforms set by the renderer every frame: `iTime` (float), `iTimeDelta` (float), `iFrame` (float), `iResolution` (vec2), `iMouse` (vec4 = x,y current; z,w last click), `iMousePrev` (vec2 = previous-frame x,y). All mouse coords are **pixels, y-up** (origin bottom-left).
- Reserved samplers: `iPrevious` (sim reads last state), `iBuffer` (image reads current state), `iChannel0..n` (input textures).
- UV convention in shaders: `uv = gl_FragCoord.xy / iResolution`, y-up. Background uploaded with FLIP_Y so `texture(iChannel0, uv)` is upright.
- Do NOT use `--no-verify` on commits.

---

## File Structure

- **Modify** `src/core/Renderer.ts` — add `mousePrev` to `FrameState`.
- **Modify** `src/inputs/builtins.ts` — track previous-frame mouse, return it as `mousePrev`.
- **Create** `tests/unit/builtins.test.ts` — unit test for the `mousePrev` lag behavior.
- **Modify** `src/core/ShaderExample.ts` — add optional `buffer?` WebGL2 simulation source.
- **Modify** `src/core/WebGL2Renderer.ts` — optional ping-pong feedback buffer + `iMousePrev` uniform.
- **Create** `src/examples/05-rain-on-glass/index.ts` — the example (sim + image GLSL).
- **Create** `src/examples/05-rain-on-glass/background.jpg` — local landscape photo.
- **Create** `src/examples/05-rain-on-glass/README.md` — asset source/attribution.
- **Create** `tests/unit/example-rain.test.ts` — structural test for the example.
- **Modify** `tests/e2e/smoke.spec.ts` — include `05-rain-on-glass` + a mouse-wipe test.

---

## Task 1: `iMousePrev` built-in (FrameState + builtins tracking)

**Files:**
- Modify: `src/core/Renderer.ts:3-10`
- Modify: `src/inputs/builtins.ts`
- Test: `tests/unit/builtins.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/builtins.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { createBuiltinTracker } from '../../src/inputs/builtins';

function fakeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 100;
  canvas.height = 100;
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} }) as DOMRect;
  return canvas;
}

describe('builtin tracker mousePrev', () => {
  it('starts mousePrev at the origin', () => {
    const tracker = createBuiltinTracker();
    const state = tracker.tick(0);
    expect(state.mousePrev).toEqual([0, 0]);
  });

  it('mousePrev lags exactly one frame behind mouse', () => {
    const tracker = createBuiltinTracker();
    const canvas = fakeCanvas();
    tracker.attachMouse(canvas);

    tracker.tick(0); // frame 0: snapshot prevMouse = [0,0]

    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 50, clientY: 20 }));
    const s1 = tracker.tick(16); // mouse now [50, 80] (y flipped), mousePrev still [0,0]
    expect(s1.mouse[0]).toBeCloseTo(50);
    expect(s1.mouse[1]).toBeCloseTo(80);
    expect(s1.mousePrev).toEqual([0, 0]);

    const s2 = tracker.tick(32); // no new move; mousePrev now reflects last frame's mouse
    expect(s2.mousePrev[0]).toBeCloseTo(50);
    expect(s2.mousePrev[1]).toBeCloseTo(80);
  });

  it('reset() clears mousePrev back to origin', () => {
    const tracker = createBuiltinTracker();
    const canvas = fakeCanvas();
    tracker.attachMouse(canvas);
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    tracker.tick(0);
    tracker.tick(16);
    tracker.reset();
    const state = tracker.tick(0);
    expect(state.mousePrev).toEqual([0, 0]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -- builtins`
Expected: FAIL — `state.mousePrev` is `undefined` (property does not exist yet).

- [ ] **Step 3: Add `mousePrev` to `FrameState`**

In `src/core/Renderer.ts`, update the interface (lines 3-10):

```ts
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
```

- [ ] **Step 4: Track previous mouse in `builtins.ts`**

In `src/inputs/builtins.ts`, add a `prevMouse` variable and include it in the returned state. Replace the closure body:

```ts
export function createBuiltinTracker(): BuiltinTracker {
  let startTime = -1;
  let lastTime = -1;
  let frame = 0;
  let resolution: [number, number] = [1, 1];
  let mouse: [number, number, number, number] = [0, 0, 0, 0];
  let prevMouse: [number, number] = [0, 0];

  return {
    tick(timestamp: number): FrameState {
      if (startTime < 0) {
        startTime = timestamp;
        lastTime = timestamp;
      }
      const time = (timestamp - startTime) / 1000;
      const timeDelta = (timestamp - lastTime) / 1000;
      lastTime = timestamp;
      const state: FrameState = { time, timeDelta, frame, resolution, mouse, mousePrev: prevMouse };
      prevMouse = [mouse[0], mouse[1]];
      frame++;
      return state;
    },

    attachMouse(canvas: HTMLCanvasElement): () => void {
      const onMove = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left) * (canvas.width / rect.width);
        const y = canvas.height - (e.clientY - rect.top) * (canvas.height / rect.height);
        mouse = [x, y, mouse[2], mouse[3]];
      };
      const onClick = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left) * (canvas.width / rect.width);
        const y = canvas.height - (e.clientY - rect.top) * (canvas.height / rect.height);
        mouse = [x, y, x, y];
      };
      canvas.addEventListener('mousemove', onMove);
      canvas.addEventListener('click', onClick);
      return () => {
        canvas.removeEventListener('mousemove', onMove);
        canvas.removeEventListener('click', onClick);
      };
    },

    setResolution(w: number, h: number): void {
      resolution = [w, h];
    },

    reset(): void {
      startTime = -1;
      lastTime = -1;
      frame = 0;
      prevMouse = [0, 0];
    },
  };
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npm test -- builtins`
Expected: PASS (3 passing).

- [ ] **Step 6: Commit**

```bash
git add src/core/Renderer.ts src/inputs/builtins.ts tests/unit/builtins.test.ts
git commit -m "feat(core): add iMousePrev built-in for segment-based input"
```

---

## Task 2: Add optional `buffer?` simulation source to `ShaderExample`

**Files:**
- Modify: `src/core/ShaderExample.ts:35-57`

- [ ] **Step 1: Add `buffer` to `ShaderSources` and the webgl2 Pick**

In `src/core/ShaderExample.ts`, update `ShaderSources` and the `sources` shape:

```ts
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
  uniforms: UniformSchema[];
  textures?: TextureInput[];
  sources: {
    webgl2?: Pick<ShaderSources, 'vertex' | 'fragment' | 'buffer'>;
    webgpu?: Pick<ShaderSources, 'render' | 'compute'>;
  };
}
```

- [ ] **Step 2: Verify types still compile**

Run: `npm run build`
Expected: PASS (tsc + vite build succeed; no example uses `buffer` yet, so nothing breaks).

- [ ] **Step 3: Commit**

```bash
git add src/core/ShaderExample.ts
git commit -m "feat(core): allow optional WebGL2 simulation (buffer) source"
```

---

## Task 3: Ping-pong feedback buffer in `WebGL2Renderer`

**Files:**
- Modify: `src/core/WebGL2Renderer.ts` (full replacement below)

> No unit test: jsdom has no WebGL2 context, so this is verified by the Playwright e2e tests in Task 6. Type-checking via `npm run build` is the per-task gate.

- [ ] **Step 1: Replace the file contents**

Replace the entire contents of `src/core/WebGL2Renderer.ts` with:

```ts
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
}

export class WebGL2Renderer implements Renderer {
  private gl!: WebGL2RenderingContext;
  private vao!: WebGLVertexArrayObject;
  private passes: PassState[] = [];
  private uniformCache = new Map<string, WebGLUniformLocation | null>();
  private channelTextures = new Map<number, WebGLTexture>();

  // Feedback (ping-pong) state — only used when an example declares a `buffer` source.
  private feedback = false;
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

    this.imageProgram = this.buildProgram(src.vertex ?? DEFAULT_VERT, src.fragment, 'image');
    this.feedback = !!src.buffer;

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
      const readT = this.bufTex![this.readIdx];
      const writeIdx = 1 - this.readIdx;

      // --- Simulation pass: write next state into the write buffer ---
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos![writeIdx]);
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.simProgram);
      this.bindSampler(this.simProgram, 'iPrevious', readT, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // --- Image pass: composite the just-written state to the canvas ---
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.imageProgram);
      this.bindSampler(this.imageProgram, 'iBuffer', this.bufTex![writeIdx], 0);
      this.bindChannels(this.imageProgram, 1); // iChannelN start at unit 1 (iBuffer holds unit 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      this.readIdx = writeIdx;
    } else {
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.imageProgram);
      this.bindChannels(this.imageProgram, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  private bindSampler(program: WebGLProgram, name: string, tex: WebGLTexture, unit: number): void {
    const { gl } = this;
    const cacheKey = `${program}:${name}`;
    let loc = this.uniformCache.get(cacheKey);
    if (loc === undefined) {
      loc = gl.getUniformLocation(program, name);
      this.uniformCache.set(cacheKey, loc);
    }
    if (!loc) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  private bindChannels(program: WebGLProgram, baseUnit: number): void {
    const { gl } = this;
    this.channelTextures.forEach((tex, channel) => {
      const name = `iChannel${channel}`;
      const cacheKey = `${program}:${name}`;
      let loc = this.uniformCache.get(cacheKey);
      if (loc === undefined) {
        loc = gl.getUniformLocation(program, name);
        this.uniformCache.set(cacheKey, loc);
      }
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
```

- [ ] **Step 2: Verify it compiles**

Run: `npm run build`
Expected: PASS (tsc + vite build succeed).

- [ ] **Step 3: Run existing unit tests (no regression)**

Run: `npm test`
Expected: PASS (existing registry/color/math + Task 1 builtins tests).

- [ ] **Step 4: Commit**

```bash
git add src/core/WebGL2Renderer.ts
git commit -m "feat(core): optional ping-pong feedback buffer in WebGL2Renderer"
```

---

## Task 4: Download the background landscape photo

**Files:**
- Create: `src/examples/05-rain-on-glass/background.jpg`
- Create: `src/examples/05-rain-on-glass/README.md`

- [ ] **Step 1: Download a sized landscape photo**

Lorem Picsum serves stable, Unsplash-licensed photos by id at an exact size (no local resize tool needed). Id `1018` is a mountain/lake landscape.

Run (from repo root):

```bash
mkdir -p src/examples/05-rain-on-glass
curl -L -o src/examples/05-rain-on-glass/background.jpg "https://picsum.photos/id/1018/1280/720.jpg"
```

- [ ] **Step 2: Verify the download is a real JPEG of reasonable size**

Run: `node -e "const s=require('fs').statSync('src/examples/05-rain-on-glass/background.jpg').size; if(s<30000) throw new Error('too small: '+s); console.log('ok', s)"`
Expected: prints `ok <bytes>` with bytes > 30000. If it fails, retry the curl, or use the fallback `curl -L -o src/examples/05-rain-on-glass/background.jpg "https://picsum.photos/id/1036/1280/720.jpg"` (another landscape id).

- [ ] **Step 3: Write the attribution README**

Create `src/examples/05-rain-on-glass/README.md`:

```markdown
# 05 — Rain on Glass

Water droplets on a rainy window, refracting the landscape behind. Uses a ping-pong
feedback buffer (sim pass + image pass). Mouse drag wipes the glass; fog and trails
accumulate and run downward over time.

## Background asset

`background.jpg` — landscape photo from [Lorem Picsum](https://picsum.photos) id `1018`
(served under the Unsplash License, free to use). Fetched at 1280×720:
`https://picsum.photos/id/1018/1280/720.jpg`.

To refresh the asset:

```bash
curl -L -o background.jpg "https://picsum.photos/id/1018/1280/720.jpg"
```
```

- [ ] **Step 4: Commit**

```bash
git add src/examples/05-rain-on-glass/background.jpg src/examples/05-rain-on-glass/README.md
git commit -m "chore(example): add rain-on-glass background photo + attribution"
```

---

## Task 5: The `05-rain-on-glass` example module

**Files:**
- Create: `src/examples/05-rain-on-glass/index.ts`
- Test: `tests/unit/example-rain.test.ts`

- [ ] **Step 1: Write the failing structural test**

Create `tests/unit/example-rain.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -- example-rain`
Expected: FAIL — cannot resolve `../../src/examples/05-rain-on-glass/index` (module does not exist yet).

- [ ] **Step 3: Create the example module**

Create `src/examples/05-rain-on-glass/index.ts`:

```ts
import type { ShaderExample } from '../../core/ShaderExample';

// --- Simulation pass: maintains the persistent water state (R=mass, G=down-velocity) ---
const bufferGLSL = `#version 300 es
precision highp float;

uniform vec2 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrame;
uniform vec4 iMouse;
uniform vec2 iMousePrev;
uniform sampler2D iPrevious;

uniform float uFogRate;
uniform float uDropRate;
uniform float uWipeRadius;
uniform float uGravity;

out vec4 fragColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// distance from point p to segment a-b
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  vec2 texel = 1.0 / iResolution;

  // Start dry.
  if (iFrame < 1.5) { fragColor = vec4(0.0); return; }

  vec4 prev = texture(iPrevious, uv);
  float water = prev.r;
  float vel = prev.g;

  // Condensation / fog build-up.
  float fogN = hash21(gl_FragCoord.xy * 0.7 + floor(iTime * 4.0));
  water += uFogRate * iTimeDelta * (0.4 + 0.6 * fogN);

  // Stochastic droplet spawning on a coarse grid.
  vec2 cell = floor(gl_FragCoord.xy / 6.0);
  float seed = hash21(cell + floor(iTime * 3.0));
  if (seed > 1.0 - uDropRate * 0.06) {
    water = max(water, 0.6 + 0.4 * hash21(cell));
  }

  // Gravity: heavy drops run downward, pulling water from above and leaving a trail.
  float runMask = smoothstep(0.45, 0.8, water);
  vel = mix(vel, runMask, 0.1);
  vec2 up = vec2(0.0, texel.y) * (1.0 + vel * uGravity * 60.0);
  float above = texture(iPrevious, uv + up).r;
  water = mix(water, max(water, above * 0.98), runMask * 0.5);

  // Merge with horizontal neighbours (surface tension-ish).
  float nL = texture(iPrevious, uv - vec2(texel.x, 0.0)).r;
  float nR = texture(iPrevious, uv + vec2(texel.x, 0.0)).r;
  water = max(water, (nL + nR) * 0.5 * 0.92 * runMask);

  // Evaporation so wiped areas slowly re-fog.
  water *= (1.0 - 0.05 * iTimeDelta);
  vel *= 0.96;

  // Mouse wipe — only when the cursor actually moved this frame (passing, not resting).
  float moved = length(iMouse.xy - iMousePrev);
  if (moved > 0.5) {
    float d = segDist(gl_FragCoord.xy, iMousePrev, iMouse.xy);
    float wipe = smoothstep(uWipeRadius, uWipeRadius * 0.4, d);
    water *= (1.0 - wipe);
    vel *= (1.0 - wipe);
  }

  water = clamp(water, 0.0, 1.5);
  fragColor = vec4(water, vel, 0.0, 1.0);
}`;

// --- Image pass: refraction + fog + specular composite over the landscape photo ---
const fragmentGLSL = `#version 300 es
precision highp float;

uniform vec2 iResolution;
uniform sampler2D iBuffer;
uniform sampler2D iChannel0;

uniform float uRefraction;
uniform float uFogBlur;

out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  vec2 texel = 1.0 / iResolution;

  float hC = texture(iBuffer, uv).r;
  float hL = texture(iBuffer, uv - vec2(texel.x, 0.0)).r;
  float hR = texture(iBuffer, uv + vec2(texel.x, 0.0)).r;
  float hD = texture(iBuffer, uv - vec2(0.0, texel.y)).r;
  float hU = texture(iBuffer, uv + vec2(0.0, texel.y)).r;

  vec2 grad = vec2(hR - hL, hU - hD);
  vec3 nrm = normalize(vec3(-grad * 4.0, 1.0));
  float slope = length(grad);

  // Droplet edges and wiped (near-dry) glass read as clear; flat fog reads blurry.
  float droplet = smoothstep(0.02, 0.25, slope);
  float clarity = clamp(droplet + (1.0 - smoothstep(0.0, 0.15, hC)), 0.0, 1.0);

  // Refraction: displace the background sample by the surface gradient.
  vec2 aspect = vec2(iResolution.y / iResolution.x, 1.0);
  vec2 refr = nrm.xy * uRefraction * (0.3 + hC);
  vec2 bgUv = uv + refr * aspect;

  // Fog via mip LOD: foggy -> high lod (blurred), clear -> lod 0 (sharp).
  float lod = uFogBlur * (1.0 - clarity);
  vec3 base = textureLod(iChannel0, bgUv, lod).rgb;

  // Frosted, cooled haze for the fogged glass.
  float fogAmt = (1.0 - clarity) * smoothstep(0.05, 0.5, hC);
  float luma = dot(base, vec3(0.299, 0.587, 0.114));
  vec3 col = mix(base, vec3(luma), 0.35 * fogAmt);
  col = mix(col, col * 0.9 + 0.18, fogAmt);

  // Wet specular sheen + fresnel rim on droplet surfaces.
  vec3 lightDir = normalize(vec3(-0.3, 0.6, 0.7));
  float spec = pow(max(dot(nrm, lightDir), 0.0), 40.0) * droplet;
  col += spec * 0.6;
  float fres = pow(1.0 - nrm.z, 3.0) * droplet;
  col += fres * vec3(0.5, 0.6, 0.7) * 0.3;

  // Rainy mood: slight cool tint + vignette. (Photo is already sRGB; no extra gamma.)
  col *= vec3(0.96, 0.98, 1.02);
  vec2 vg = uv * 2.0 - 1.0;
  col *= 1.0 - dot(vg, vg) * 0.18;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const example: ShaderExample = {
  id: '05-rain-on-glass',
  title: 'Rain on Glass',
  description:
    'Rainy window seen from inside: droplets and runny trails refract a landscape photo via a ping-pong feedback buffer. Drag the mouse to wipe the fog; it accumulates and runs down over time.',
  supports: ['webgl2'],
  passes: [
    { id: 'sim', label: 'Water Sim' },
    { id: 'image', label: 'Composite' },
  ],
  uniforms: [
    { name: 'uFogRate', type: 'float', default: 0.15, min: 0, max: 1, step: 0.01, label: 'Fog Rate' },
    { name: 'uDropRate', type: 'float', default: 0.5, min: 0, max: 1, step: 0.01, label: 'Drop Rate' },
    { name: 'uRefraction', type: 'float', default: 0.12, min: 0, max: 0.4, step: 0.005, label: 'Refraction' },
    { name: 'uWipeRadius', type: 'float', default: 40.0, min: 5, max: 120, step: 1, label: 'Wipe Radius' },
    { name: 'uFogBlur', type: 'float', default: 4.0, min: 0, max: 8, step: 0.1, label: 'Fog Blur' },
    { name: 'uGravity', type: 'float', default: 0.5, min: 0, max: 1, step: 0.01, label: 'Gravity' },
  ],
  textures: [
    { channel: 0, url: '/src/examples/05-rain-on-glass/background.jpg', label: 'Landscape' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL, buffer: bufferGLSL },
  },
};

export default example;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm test -- example-rain`
Expected: PASS (3 passing).

- [ ] **Step 5: Commit**

```bash
git add src/examples/05-rain-on-glass/index.ts tests/unit/example-rain.test.ts
git commit -m "feat(example): 05 rain on glass — feedback-buffer water + refraction"
```

---

## Task 6: e2e coverage for the example

**Files:**
- Modify: `tests/e2e/smoke.spec.ts:3-7` and add one test

- [ ] **Step 1: Add the example to the e2e list**

In `tests/e2e/smoke.spec.ts`, update the `EXAMPLES` array (lines 3-7):

```ts
const EXAMPLES = [
  '01-procedural-plasma',
  '02-raymarch-sdf',
  '03-post-edge-detect',
  '05-rain-on-glass',
];
```

This automatically extends the "all webgl2 examples are listed" and "compiles and renders non-black output" parametrized tests to cover `05-rain-on-glass`.

- [ ] **Step 2: Add a dedicated mouse-wipe test**

Add this test inside the `test.describe('Shader Test Harness smoke tests', ...)` block, after the parametrized `for` loop (i.e. before the closing `});` of the describe):

```ts
  test('05-rain-on-glass survives a mouse wipe without errors', async ({ page }) => {
    await selectExample(page, '05-rain-on-glass');

    const box = await page.locator('#main-canvas').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5, { steps: 12 });
    }
    await page.waitForTimeout(300);

    const errorVisible = await page.locator('#error-console.visible').isVisible();
    expect(errorVisible, 'Error console visible after wipe').toBe(false);

    const hasPixels = await canvasHasNonBlackPixels(page);
    expect(hasPixels, 'Canvas is black after wipe').toBe(true);
  });
```

- [ ] **Step 3: Run the e2e suite**

Run: `npm run test:e2e`
Expected: PASS — all examples (incl. `05-rain-on-glass`) compile and render non-black; the wipe test passes. Playwright auto-starts the dev server.

- [ ] **Step 4: Commit**

```bash
git add tests/e2e/smoke.spec.ts
git commit -m "test(e2e): cover 05-rain-on-glass render + mouse wipe"
```

---

## Task 7: Full verification

- [ ] **Step 1: Type-check + production build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 2: Unit tests with coverage**

Run: `npm run test:coverage`
Expected: PASS; coverage thresholds (80%) for the included files (`src/inputs/**`, `src/core/registry.ts`, `src/core/ShaderCompileError.ts`, `src/lib/**`) still met — the new `builtins.test.ts` covers the `builtins.ts` additions.

- [ ] **Step 3: e2e tests**

Run: `npm run test:e2e`
Expected: PASS.

- [ ] **Step 4: Manual visual check (optional but recommended)**

Run: `npm run dev`, open the served URL, select `05 — Rain on Glass`. Confirm: landscape visible through fogging glass, droplets refract and run downward, fog accumulates over a few seconds, dragging the mouse wipes a persistent clear streak that slowly re-fogs. Adjust sliders to taste.

- [ ] **Step 5: Final no-op commit guard**

Run: `git status`
Expected: clean working tree (all changes committed across Tasks 1-6). If anything is uncommitted, commit it with an appropriate `feat`/`test`/`chore` message.

---

## Self-Review (completed by plan author)

- **Spec coverage:** refraction (Task 5 image pass), persistent accumulation (Task 3 buffer + Task 5 sim), persistent mouse wipe (Task 1 `iMousePrev` + Task 5 wipe), fog/frosted glass (Task 5 mip-LOD), background asset (Task 4), WebGL2-only (Task 5 `supports`), ping-pong engine extension (Task 3), `buffer?` type (Task 2), tests (Tasks 1/5/6/7). All spec sections map to a task.
- **Placeholders:** none — every code step contains complete code; every run step has an exact command and expected result.
- **Type consistency:** `mousePrev: [number, number]` is defined in Task 1 and consumed identically in Task 3 (`state.mousePrev`) and the sim shader (`iMousePrev` vec2). `buffer?` defined in Task 2, read in Task 3 (`src.buffer`) and supplied in Task 5 (`sources.webgl2.buffer`). Sampler names `iPrevious`/`iBuffer`/`iChannel0` consistent between Task 3 binding and Task 5 shader declarations. Helper names `ensureBuffers`/`disposeBuffers`/`bindSampler`/`bindChannels` consistent within Task 3.
```
