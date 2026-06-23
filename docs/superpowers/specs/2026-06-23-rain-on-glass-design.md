# Design Spec — `05-rain-on-glass` (Rain on Glass / 雨窗水珠)

Date: 2026-06-23
Status: Approved (design), pending implementation plan

## 摘要 (Summary)

A new shader example simulating **water droplets on a glass window seen from inside during rain**.
The glass carries a layer of **fogged condensation** (background blurred, cooled, slightly brightened);
**sharp refractive droplets** sit on top and lens the landscape behind; heavier droplets **run downward
leaving trails**. Fog and trails **persistently accumulate** over time. Moving the mouse acts like a
**finger wiping the glass** — it clears (de-fogs) along the path, and **the cleared trail persists**
before slowly re-fogging.

This requires genuine per-frame state, so the example introduces a **generic, optional ping-pong
feedback buffer** into `WebGL2Renderer` (Shadertoy "Buffer A + Image" model). The capability is
backward-compatible: existing single-pass examples (01–03) are unaffected.

Scope: **WebGL2 only** (matches `03-post-edge-detect`). WebGPU is explicitly out of scope.

## Goals

- Believable rainy-window look: fogged frosted glass + sharp lensing droplets + runny streaks.
- Refraction: droplets and trails refract a real landscape background photo.
- Persistent accumulation: fog and water build up frame over frame.
- Persistent mouse wipe: dragging the mouse clears the glass; cleared streaks stay cleared, then
  slowly re-fog.
- Stay within the project's declarative `ShaderExample` model; keep core changes minimal and generic.

## Non-Goals

- WebGPU implementation of this example.
- Physically rigorous fluid dynamics — a believable cellular height-field model is sufficient.
- Multi-buffer (>1 feedback target) generality. One ping-pong buffer is enough.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│ Per frame (when example declares sources.webgl2.buffer)      │
│                                                              │
│  ┌── SIM PASS (fragment = buffer) ──► write FBO (RGBA16F) ─┐ │
│  │   reads: iPrevious (last state), iMouse, iMousePrev,    │ │
│  │          iTime, iResolution, user uniforms              │ │
│  └─────────────────────────────────────────────────────────┘ │
│                          │ swap                               │
│  ┌── IMAGE PASS (fragment) ──► canvas ─────────────────────┐ │
│  │   reads: iBuffer (current state), iChannel0 (background),│ │
│  │          built-ins + user uniforms                       │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

## Core Engine Changes (generic, backward-compatible)

### 1. `ShaderExample.ts`
- Extend the WebGL2 source shape to allow an optional simulation pass:
  ```ts
  sources: {
    webgl2?: Pick<ShaderSources, 'vertex' | 'fragment' | 'buffer'>;
    webgpu?: Pick<ShaderSources, 'render' | 'compute'>;
  };
  ```
- Add `buffer?: string` to `ShaderSources` (WebGL2 simulation fragment, GLSL ES 3.0).

### 2. `WebGL2Renderer.ts`
- `compile()`: if `sources.webgl2.buffer` is present, build **two** programs (`sim` + `image`);
  otherwise keep the existing single-program path unchanged.
- Feedback resources (only when `buffer` present):
  - Two color textures + two FBOs (ping-pong). Internal format **RGBA16F** via
    `gl.getExtension('EXT_color_buffer_float')`. If the extension is missing, fall back to
    **RGBA8** (`UNSIGNED_BYTE`, clamped 0..1). Filtering `LINEAR`, wrap `CLAMP_TO_EDGE`.
  - Lazily (re)allocate + clear both targets in `render()` when `state.resolution` differs from the
    currently allocated size (handles canvas resize). On first allocation both buffers are cleared to 0.
- `render()` when feedback is active:
  1. Bind write FBO, viewport = resolution, `useProgram(sim)`.
  2. Set built-in uniforms (incl. `iMousePrev`), user uniforms, and bind read texture to sampler
     `iPrevious`. Draw full-screen triangle.
  3. Bind default framebuffer (canvas), `useProgram(image)`.
  4. Set built-ins + user uniforms; bind the just-written texture to sampler `iBuffer`; bind
     `iChannelN` textures (background → `iChannel0`). Draw full-screen triangle.
  5. Swap read/write.
- Reserved sampler names: `iPrevious` (sim reads previous state), `iBuffer` (image reads current
  state), `iChannel0..n` (input textures, unchanged convention).
- User uniforms and built-ins must be applied to **both** programs. Generalize the existing
  `setUniform` loop (which already iterates `this.passes`) so the uniform cache and per-frame uniform
  application cover both programs.
- `dispose()` / `disposePasses()`: also delete the feedback FBOs and textures.

### 3. `Renderer.ts` + `inputs/builtins.ts` (mouse-prev for gap-free wipe)
- `FrameState` gains `mousePrev: [number, number]` (pixel coords, y-up). Additive field — does not
  break `WebGPURenderer` (structural typing; WGSL layout unchanged).
- `builtins.ts`: track the previous frame's sampled mouse position; `tick()` returns it as
  `mousePrev`, then stores current mouse xy as the next frame's previous.
- `WebGL2Renderer.render()` sets a new `iMousePrev` (vec2) built-in uniform. `WebGPURenderer` is left
  unchanged (does not consume `mousePrev`).

## Example: `src/examples/05-rain-on-glass/index.ts`

Declarative module exporting a `ShaderExample`:
- `id: '05-rain-on-glass'`, `title: 'Rain on Glass'`, `supports: ['webgl2']`.
- `textures: [{ channel: 0, url: '/src/examples/05-rain-on-glass/background.jpg', label: 'Landscape' }]`.
- `sources.webgl2.buffer` = simulation fragment; `sources.webgl2.fragment` = image/composite fragment.
- `uniforms` (auto-generate UI sliders via `buildControls`):
  | name           | type  | default | min  | max  | meaning                          |
  |----------------|-------|---------|------|------|----------------------------------|
  | `uFogRate`     | float | 0.15    | 0    | 1    | condensation / fog build-up rate |
  | `uDropRate`    | float | 0.5     | 0    | 1    | new droplet spawn frequency      |
  | `uRefraction`  | float | 0.12    | 0    | 0.4  | droplet lens strength            |
  | `uWipeRadius`  | float | 40.0    | 5    | 120  | mouse squeegee radius (px)       |
  | `uFogBlur`     | float | 4.0     | 0    | 8    | max fog blur (mip LOD)           |
  | `uGravity`     | float | 0.5     | 0    | 1    | trail run speed                  |

### Simulation pass (water state, RGBA16F)
State encoding: `R = water mass / wetness`, `G = downward momentum`. Per-frame rules:
- **Condensation**: hash-noise driven slow global addition scaled by `uFogRate` → fog accumulates.
- **Gravity advection**: where water mass exceeds a threshold, advect from slightly above
  (`uv + vec2(0, +eps)`) scaled by `uGravity`, leaving a thinner trail; neighbor sampling lets
  droplets merge.
- **Spawn**: `hash(cell, time)` seeds new droplets at rate `uDropRate`.
- **Wipe**: distance from the `iMousePrev → iMouse` segment < `uWipeRadius` ⇒ water mass = 0.
- **Evaporation**: water mass decays slightly each frame so wiped/cleared areas slowly re-fog.

### Image pass (refraction + composite)
- Normal from finite differences of `iBuffer.r`.
- **Refraction**: offset background UV by the surface gradient → sample `iChannel0` (droplet lensing).
- **Fog via mip LOD**: foggy areas sample high `textureLod` (blurred, desaturated, brightened =
  frosted glass); droplets and wiped areas sample LOD 0 (sharp). LOD blends on local clarity.
- **Wet sheen**: fresnel/specular highlight on droplet surfaces.
- **Mood**: slight desaturation, cool tint, vignette; final gamma.

## Background Asset

- Download one **CC0 / Unsplash-license** landscape photo, downscale to ~1280×720 JPEG, commit to
  `src/examples/05-rain-on-glass/background.jpg`.
- Add `src/examples/05-rain-on-glass/README.md` recording the source URL and license/attribution.
- Local asset → offline-safe and deterministic for e2e tests (mirrors `03`'s local `noise.png`).

## Testing

- **Unit** (`tests/unit/`): the new example loads via the registry; uniform defaults fall within
  their `[min, max]`; `supports` is `['webgl2']`.
- **E2E** (`tests/e2e/smoke.spec.ts`, Playwright real browser): select `05-rain-on-glass`, assert the
  canvas renders with no shader-error console, dispatch a `mousemove` over the canvas, assert it keeps
  rendering. Renderer/GL logic is covered here since jsdom has no WebGL2.

## Files Touched

- **New**: `src/examples/05-rain-on-glass/index.ts`, `.../background.jpg`, `.../README.md`
- **Modified (core, small + backward-compatible)**: `src/core/ShaderExample.ts`,
  `src/core/WebGL2Renderer.ts`, `src/core/Renderer.ts`, `src/inputs/builtins.ts`
- **Tests**: `tests/unit/registry.test.ts` (or a new unit test), `tests/e2e/smoke.spec.ts`

## Risks / Mitigations

- `EXT_color_buffer_float` unavailable → RGBA8 fallback (state values fit 0..1).
- Fast mouse flicks leaving gaps → segment-based wipe via `iMousePrev` keeps the trail continuous.
- Resize mid-run → renderer reallocates + clears ping-pong buffers on resolution change.
- Background image licensing → use CC0/Unsplash-license only, record attribution in example README.
```
