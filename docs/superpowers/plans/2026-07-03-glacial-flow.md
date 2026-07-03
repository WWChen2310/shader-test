# Glacial Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a WebGL2 feedback-fluid example whose domain-warped navy, cyan, pearl, and violet color field resembles slow glacial silk and responds persistently to mouse motion.

**Architecture:** Extend feedback rendering with a bounded per-example substep count, keeping the existing two-texture ping-pong design. Store encoded velocity, pressure memory, and pigment in RGBA; update them through a temporally relaxed stable-fluid fragment shader, then render the state through vertically biased domain warping and Oklab palette interpolation.

**Tech Stack:** TypeScript 5, WebGL2 / GLSL ES 3.0, Vite, Vitest, Playwright

---

## File Structure

- Create `src/core/feedback.ts`: pure sanitization and frame/substep timing calculations.
- Modify `src/core/ShaderExample.ts`: expose optional `feedbackSubsteps`.
- Modify `src/core/WebGL2Renderer.ts`: execute the existing feedback shader multiple times per displayed frame.
- Create `src/examples/07-glacial-flow/index.ts`: simulation shader, image shader, metadata, and controls.
- Create `tests/unit/feedback.test.ts`: timing and clamp coverage.
- Create `tests/unit/example-glacial-flow.test.ts`: example contract and shader-hook coverage.
- Modify `tests/e2e/smoke.spec.ts`: registry, render, time evolution, and interaction smoke coverage.

### Task 1: Feedback Timing Contract

**Files:**
- Create: `src/core/feedback.ts`
- Modify: `src/core/ShaderExample.ts:49`
- Test: `tests/unit/feedback.test.ts`

- [ ] **Step 1: Write the failing timing tests**

```ts
import { describe, expect, it } from 'vitest';
import { getFeedbackTiming } from '../../src/core/feedback';

describe('getFeedbackTiming', () => {
  it('defaults to one substep and preserves a normal delta', () => {
    expect(getFeedbackTiming(1 / 60, undefined)).toEqual({
      substeps: 1,
      substepDelta: 1 / 60,
    });
  });

  it('floors and clamps requested substeps to 1..4', () => {
    expect(getFeedbackTiming(0.02, -4).substeps).toBe(1);
    expect(getFeedbackTiming(0.02, 3.9).substeps).toBe(3);
    expect(getFeedbackTiming(0.02, 99).substeps).toBe(4);
    expect(getFeedbackTiming(0.02, Number.NaN).substeps).toBe(1);
  });

  it('clamps long frame deltas before dividing them', () => {
    expect(getFeedbackTiming(1, 2)).toEqual({
      substeps: 2,
      substepDelta: 1 / 60,
    });
  });

  it('turns invalid deltas into zero', () => {
    expect(getFeedbackTiming(-1, 3).substepDelta).toBe(0);
    expect(getFeedbackTiming(Number.NaN, 3).substepDelta).toBe(0);
  });
});
```

- [ ] **Step 2: Run the test and verify the missing-module failure**

Run: `npm test -- tests/unit/feedback.test.ts`

Expected: FAIL because `src/core/feedback.ts` does not exist.

- [ ] **Step 3: Add the pure timing implementation**

```ts
export interface FeedbackTiming {
  substeps: number;
  substepDelta: number;
}

export function getFeedbackTiming(
  frameDelta: number,
  requestedSubsteps: number | undefined,
): FeedbackTiming {
  const requested = Number.isFinite(requestedSubsteps)
    ? Math.floor(requestedSubsteps!)
    : 1;
  const substeps = Math.min(4, Math.max(1, requested));
  const safeDelta = Number.isFinite(frameDelta) && frameDelta > 0
    ? Math.min(frameDelta, 1 / 30)
    : 0;
  return { substeps, substepDelta: safeDelta / substeps };
}
```

Add to `ShaderExample`:

```ts
  /** Number of ping-pong simulation draws per displayed frame. WebGL2 clamps to 1..4. */
  feedbackSubsteps?: number;
```

- [ ] **Step 4: Run focused and full unit tests**

Run: `npm test -- tests/unit/feedback.test.ts`

Expected: 4 passing tests.

Run: `npm test`

Expected: all tests pass.

- [ ] **Step 5: Commit the timing contract**

```bash
git add src/core/feedback.ts src/core/ShaderExample.ts tests/unit/feedback.test.ts
git commit -m "feat(renderer): define feedback substep timing"
```

### Task 2: WebGL2 Feedback Substeps

**Files:**
- Modify: `src/core/WebGL2Renderer.ts:1,22-35,49-69,161-199,289-306`
- Test: `tests/unit/feedback.test.ts`

- [ ] **Step 1: Add a renderer-oriented timing assertion**

Append:

```ts
it('gives three equal simulation deltas for the glacial default', () => {
  const timing = getFeedbackTiming(1 / 60, 3);
  expect(timing.substeps).toBe(3);
  expect(timing.substepDelta).toBeCloseTo(1 / 180);
});
```

- [ ] **Step 2: Run the focused test**

Run: `npm test -- tests/unit/feedback.test.ts`

Expected: PASS; this locks the value the renderer must consume.

- [ ] **Step 3: Integrate timing into the renderer**

Import:

```ts
import { getFeedbackTiming } from './feedback';
```

Add/reset renderer state:

```ts
private feedbackSubsteps: number | undefined = 1;
```

In `compile`:

```ts
this.feedbackSubsteps = example.feedbackSubsteps;
```

Replace the one-draw feedback block with:

```ts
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
this.bindChannels(this.imageProgram, 1);
gl.drawArrays(gl.TRIANGLES, 0, 3);
```

In `disposePasses` reset:

```ts
this.feedbackSubsteps = 1;
```

- [ ] **Step 4: Run unit tests and production build**

Run: `npm test`

Expected: all tests pass.

Run: `npm run build`

Expected: TypeScript and Vite build complete successfully.

- [ ] **Step 5: Commit renderer support**

```bash
git add src/core/WebGL2Renderer.ts tests/unit/feedback.test.ts
git commit -m "feat(renderer): run bounded feedback substeps"
```

### Task 3: Glacial Flow Contract

**Files:**
- Create: `tests/unit/example-glacial-flow.test.ts`
- Create: `src/examples/07-glacial-flow/index.ts`

- [ ] **Step 1: Write the failing example contract**

```ts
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
```

- [ ] **Step 2: Run the test and verify the missing-example failure**

Run: `npm test -- tests/unit/example-glacial-flow.test.ts`

Expected: FAIL because `src/examples/07-glacial-flow/index.ts` does not exist.

- [ ] **Step 3: Add metadata and controls around the two shaders**

Use this exact object:

```ts
const example: ShaderExample = {
  id: '07-glacial-flow',
  title: 'Glacial Flow',
  description: 'Slow interactive fluid color fields stretched into deep-blue glacial silk through domain warping.',
  supports: ['webgl2'],
  feedbackSubsteps: 3,
  passes: [
    { id: 'sim', label: 'Fluid Simulation' },
    { id: 'image', label: 'Domain Warp Composite' },
  ],
  uniforms: [
    { name: 'uSpeed', type: 'float', default: 0.55, min: 0, max: 1.5, step: 0.01, label: 'Speed' },
    { name: 'uFlowScale', type: 'float', default: 3.2, min: 1, max: 8, step: 0.1, label: 'Flow Scale' },
    { name: 'uWarpStrength', type: 'float', default: 0.72, min: 0, max: 1.5, step: 0.01, label: 'Warp Strength' },
    { name: 'uVorticity', type: 'float', default: 0.62, min: 0, max: 2, step: 0.01, label: 'Vorticity' },
    { name: 'uMouseForce', type: 'float', default: 1.0, min: 0, max: 3, step: 0.05, label: 'Mouse Force' },
    { name: 'uColorDeep', type: 'color', default: [0.015, 0.035, 0.22], label: 'Deep Blue' },
    { name: 'uColorIce', type: 'color', default: [0.48, 0.88, 1.0], label: 'Ice Cyan' },
    { name: 'uColorViolet', type: 'color', default: [0.58, 0.38, 0.95], label: 'Violet' },
  ],
  sources: { webgl2: { buffer: bufferGLSL, fragment: fragmentGLSL } },
};
```

- [ ] **Step 4: Implement the complete simulation shader**

The shader must define and use these concrete equations:

```glsl
vec2 decodeVelocity(vec4 state) { return (state.rg * 2.0 - 1.0) * 1.5; }
float decodePressure(vec4 state) { return (state.b * 2.0 - 1.0) * 2.0; }
vec4 encodeState(vec2 velocity, float pressure, float pigment) {
  velocity = clamp(velocity, vec2(-1.5), vec2(1.5));
  pressure = clamp(pressure, -2.0, 2.0);
  return vec4(velocity / 1.5 * 0.5 + 0.5, pressure * 0.25 + 0.5, clamp(pigment, 0.0, 1.0));
}
```

Use a deterministic hash, smooth value noise, four-octave FBM, and a
finite-difference curl-noise function. Initialize when `iFrame < 1.5` with
vertically stretched FBM pigment and low-energy curl velocity. For later
substeps:

```glsl
float dt = clamp(iTimeDelta * uSpeed, 0.0, 1.0 / 60.0);
vec2 backUv = clamp(uv - velocity * dt * 0.16, texel, 1.0 - texel);
vec4 advected = texture(iPrevious, backUv);
```

Sample left/right/down/up state, compute divergence, one Jacobi pressure update,
the old pressure gradient, curl, viscosity, autonomous anisotropic curl force,
edge damping, and capsule-distance mouse force. Apply:

```glsl
velocity *= exp(-0.55 * dt);
pigment *= exp(-0.018 * dt);
```

Add a weak FBM-based pigment source so extended sessions do not converge to a
uniform field. Output only through `encodeState`.

- [ ] **Step 5: Implement the complete image shader**

Define smooth value noise and five-octave FBM independently in the image shader.
The named `domainWarp` function must perform two nested warps with vertically
stretched coordinates:

```glsl
vec3 domainWarp(vec2 p, float t) {
  vec2 q = vec2(
    fbm(p + vec2(0.0, t * 0.07)),
    fbm(p + vec2(5.2, -t * 0.05))
  );
  vec2 r = vec2(
    fbm(p + 2.1 * q + vec2(1.7, t * 0.03)),
    fbm(p + 2.1 * q + vec2(8.3, -t * 0.04))
  );
  return vec3(q, fbm(p + 2.8 * r));
}
```

Implement standard linear-sRGB/Oklab conversions named
`linearSrgbToOklab` and `oklabToLinearSrgb`. Decode the feedback state, offset
the warped coordinate by velocity and pressure, derive broad body, narrow ridge,
pearl highlight, and violet accent weights, interpolate the three configured
colors in Oklab, add only smooth gradient sheen, and output opaque clamped RGB.
Do not use hash-threshold dots or point masks.

- [ ] **Step 6: Run focused tests and build**

Run: `npm test -- tests/unit/example-glacial-flow.test.ts`

Expected: 4 passing tests.

Run: `npm run build`

Expected: build succeeds and the registry glob includes the new example.

- [ ] **Step 7: Commit the example**

```bash
git add src/examples/07-glacial-flow/index.ts tests/unit/example-glacial-flow.test.ts
git commit -m "feat(example): add interactive glacial fluid flow"
```

### Task 4: Browser Smoke and Interaction Coverage

**Files:**
- Modify: `tests/e2e/smoke.spec.ts:3-8,46-59,63-82`

- [ ] **Step 1: Add the new selector expectation and pixel signature helper**

Append `07-glacial-flow` to `EXAMPLES`. Add:

```ts
async function canvasSignature(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#main-canvas')!;
    const gl = canvas.getContext('webgl2')!;
    const coords = [[0.2, 0.2], [0.5, 0.3], [0.75, 0.5], [0.35, 0.75], [0.8, 0.8]];
    const pixel = new Uint8Array(4);
    const result: number[] = [];
    for (const [x, y] of coords) {
      gl.readPixels(
        Math.floor(canvas.width * x!), Math.floor(canvas.height * y!),
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel,
      );
      result.push(pixel[0]!, pixel[1]!, pixel[2]!);
    }
    return result;
  });
}
```

- [ ] **Step 2: Add evolution and mouse smoke tests**

```ts
test('07-glacial-flow evolves and responds to mouse motion', async ({ page }) => {
  await selectExample(page, '07-glacial-flow');
  const before = await canvasSignature(page);
  await page.waitForTimeout(500);
  const evolved = await canvasSignature(page);
  expect(evolved).not.toEqual(before);

  const box = await page.locator('#main-canvas').boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.65);
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.35, { steps: 16 });
  }
  await page.waitForTimeout(250);
  const interacted = await canvasSignature(page);
  expect(interacted).not.toEqual(evolved);
  await expect(page.locator('#error-console.visible')).not.toBeVisible();
});
```

- [ ] **Step 3: Run the focused E2E test**

Run: `npm run test:e2e -- --grep "07-glacial-flow"`

Expected: the new compile/render and interaction tests pass.

- [ ] **Step 4: Commit E2E coverage**

```bash
git add tests/e2e/smoke.spec.ts
git commit -m "test(example): cover glacial flow rendering"
```

### Task 5: Visual Tuning and Full Verification

**Files:**
- Modify if required: `src/examples/07-glacial-flow/index.ts`

- [ ] **Step 1: Run all automated verification**

Run: `npm test`

Expected: all unit tests pass.

Run: `npm run build`

Expected: production build succeeds.

Run: `npm run test:e2e`

Expected: all Playwright tests pass.

- [ ] **Step 2: Inspect in the browser**

Run: `npm run dev -- --host 127.0.0.1`

Open the local URL, select `07-glacial-flow`, and verify:

- the initial canvas is already composed;
- navy/cobalt regions dominate;
- cyan filaments are long and mostly vertical;
- violet remains sparse;
- no point-like particles or sparkle masks appear;
- autonomous movement is slow and non-looping;
- mouse strokes visibly bend and mix the field;
- the error console stays hidden.

- [ ] **Step 3: Tune only declared defaults or bounded constants**

If visual inspection misses a criterion, adjust only the eight uniform defaults,
noise anisotropy, ridge thresholds, bounded force coefficients, or damping
constants. Do not add textures, passes, particles, or new controls.

- [ ] **Step 4: Re-run verification after tuning**

Run: `npm test && npm run build && npm run test:e2e`

Expected: every command exits successfully.

- [ ] **Step 5: Commit final tuning if files changed**

```bash
git add src/examples/07-glacial-flow/index.ts
git commit -m "fix(example): tune glacial flow composition"
```
