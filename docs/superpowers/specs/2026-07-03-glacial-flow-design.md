# Glacial Flow Example Design

Date: 2026-07-03

## Summary

Add a new WebGL2 example, `07-glacial-flow`, that combines a persistent
two-dimensional fluid field with procedural domain warping. Its visual target is
the supplied reference image: deep navy and cobalt bodies stretched into slow,
mostly vertical ribbons, with narrow ice-cyan, pearl-white, and lavender
accents.

The example contains no particles, droplets, image textures, or sparkle layer.
All visible detail comes from evolving color concentration, velocity, pressure,
and warped procedural fields. The piece evolves autonomously, while mouse
movement locally pushes and mixes the flow.

The existing `06-rainy-window` design reserves the `06` prefix, so this example
uses `07` even though `06` is not implemented yet.

## Skill Assessment

The newly installed `compute-shader-unity` skill contributes useful principles:

- keep GPU state double-buffered;
- divide large frame deltas into bounded substeps;
- make damping frame-rate independent;
- prefer continuous layered noise over visibly mechanical sine animation;
- preserve perceptual color quality instead of mixing into gray RGB midpoints;
- treat performance as a design constraint.

Its Unity APIs, `GraphicsBuffer` lifecycle, VFX Graph integration, SPH particle
pipeline, and Unity-specific profiling instructions do not apply to this Vite
and WebGL2 project. SPH is specifically rejected because the requested work is a
continuous color field without particles.

## Goals

- Create `src/examples/07-glacial-flow/index.ts`.
- Produce an immediately recognizable deep-blue glacial-silk composition.
- Use real feedback state so flow and mouse mixing persist over time.
- Use domain warping to turn the simulated field into long, layered ribbons.
- Keep motion slow, continuous, and organic.
- Let cursor movement push fluid and inject a small amount of color.
- Preserve existing examples and their rendering behavior.
- Keep the default workload suitable for interactive WebGL2 rendering.

## Non-Goals

- Do not implement particle-based SPH.
- Do not add decorative particles, stars, bubbles, droplets, or grain.
- Do not build a general multi-target Navier-Stokes render graph.
- Do not run a 10–20 iteration pressure solver every displayed frame.
- Do not add WebGPU support in this iteration.
- Do not use an external background image or generated bitmap asset.
- Do not attempt scientifically exact fluid dynamics.

## User Experience

The selector lists `07-glacial-flow — Glacial Flow`. On load, the canvas is
already filled with the composition rather than beginning as an empty buffer.
Wide navy and cobalt regions move slowly beneath slender cyan and lavender
ribbons. The motion is primarily vertical but never mechanically straight.

The work evolves without input. Moving the cursor across the canvas creates a
soft capsule-shaped impulse along the cursor path. Nearby flow bends around the
stroke, color is carried into its wake, and the disturbance persists after the
cursor stops. A stationary cursor does not continuously inject energy.

## Architecture

The example uses the existing WebGL2 feedback structure:

1. A simulation fragment shader reads `iPrevious` and writes the next state.
2. The renderer ping-pongs between two feedback textures.
3. An image fragment shader reads the latest state through `iBuffer`.
4. The image shader performs domain warping and palette rendering.

One small renderer extension adds controlled simulation substeps without
introducing a new render graph.

### `ShaderExample` Extension

Add an optional example-level property:

```ts
feedbackSubsteps?: number;
```

The WebGL2 renderer defaults this value to `1` and clamps it to the inclusive
range `1..4`. Existing feedback examples therefore continue to execute once per
displayed frame.

For each displayed frame, the renderer:

1. clamps the frame delta to at most `1 / 30` second;
2. divides that value by the substep count;
3. uploads the divided delta to the simulation program;
4. runs the simulation program `feedbackSubsteps` times, swapping the read and
   write textures after every draw;
5. restores the full frame delta for ordinary program state if needed;
6. renders the image pass from the most recently written texture.

`07-glacial-flow` declares `feedbackSubsteps: 3`. The loop reuses the existing
two feedback textures, framebuffers, and shader program.

## Simulation State

The feedback texture stores:

- `R`: signed horizontal velocity encoded around `0.5`;
- `G`: signed vertical velocity encoded around `0.5`;
- `B`: signed pressure memory encoded around `0.5`;
- `A`: pigment concentration in `0..1`.

Encoding signed values around `0.5` lets the state work with the existing
`RGBA16F` path and remain functional, though less precise, under the `RGBA8`
fallback. Every output channel is clamped to a finite representable range before
encoding.

## Simulation Substep

Each substep performs a temporally relaxed, visually oriented stable-fluid
update:

1. Decode center and neighboring velocity, pressure, and pigment samples.
2. Backtrace through the velocity field and semi-Lagrangian-advect velocity and
   pigment.
3. Apply a small five-tap viscosity/diffusion term.
4. Estimate local velocity divergence.
5. perform one Jacobi-style pressure relaxation update using pressure memory.
6. Subtract the previous relaxed pressure gradient from velocity.
7. Estimate local curl and apply bounded vorticity confinement.
8. Add a low-frequency anisotropic curl-noise force for autonomous motion.
9. Apply mouse impulse and pigment injection when the cursor moved.
10. Apply soft edge damping and a weak inward force near canvas boundaries.
11. Apply exponential velocity and pigment damping using the substep delta.
12. Clamp, encode, and output the new state.

Three temporal relaxation steps per displayed frame improve pressure response
and stability without the cost or renderer complexity of a full pressure
projection pipeline.

### Initialization and Autonomous Evolution

During the first displayed frame, the simulation writes a deterministic seeded
state:

- low-frequency, vertically stretched FBM initializes broad pigment regions;
- a weaker warped field creates narrow accent bands;
- curl noise initializes a low-energy velocity field;
- pressure begins neutral.

After initialization, multi-octave value or gradient noise drives the field.
Pure sine waves are not used as the primary motion source. Noise coordinates
advance at different non-harmonic rates so the flow does not visibly loop.

Slow procedural pigment sources replenish selected regions to prevent the
composition from diffusing into a uniform color during long sessions.

### Mouse Interaction

The shader measures movement from `iMousePrev` to `iMouse`. If movement is below
a small pixel threshold, it applies no interaction.

For a moving cursor:

- the segment between the two positions forms a capsule brush;
- the segment direction supplies the primary impulse;
- a perpendicular component rolls fluid around the stroke rather than simply
  translating it;
- a smooth radial falloff avoids hard circular edges;
- a small, noise-modulated amount of pigment is injected into the wake;
- impulse magnitude is bounded so a fast pointer jump cannot destabilize the
  field.

## Domain-Warped Rendering

The image pass aspect-corrects UV coordinates and samples the decoded state. It
builds two levels of domain warping:

1. a broad warp driven by low-frequency FBM and the local velocity field;
2. a finer secondary warp sampled from the already warped coordinate and biased
   by pigment and pressure.

The vertical axis is deliberately stretched relative to the horizontal axis.
This produces long glacial ribbons instead of round marble eddies.

The final color weights combine:

- pigment concentration for the broad cobalt body;
- warped-field ridges for ice-cyan and pearl-white filaments;
- pressure and fine-warp contrast for sparse lavender accents;
- local gradients for gentle luminous edges.

There is no point-noise threshold, sparkle mask, or particle overlay.

Color mixing converts the three configurable sRGB palette colors into Oklab,
interpolates there, and converts back to linear RGB for output. This keeps cyan
and violet transitions luminous rather than muddy.

## Controls

Expose a compact set of controls:

- `uSpeed`: simulation and procedural evolution rate;
- `uFlowScale`: spatial scale of the broad field;
- `uWarpStrength`: domain-warp displacement;
- `uVorticity`: curl confinement strength;
- `uMouseForce`: cursor impulse strength;
- `uColorDeep`: navy/cobalt base color;
- `uColorIce`: ice-cyan/pearl highlight color;
- `uColorViolet`: lavender accent color.

Defaults must produce the reference-inspired look immediately. Every numeric
default must lie within its declared range. The substep count is fixed by the
example rather than exposed in the GUI.

## Error Handling and Fallbacks

- Invalid or absent `feedbackSubsteps` behaves as `1`.
- Values above `4` or below `1` are clamped.
- The simulation clamps frame delta before division so returning to a background
  tab cannot create a large integration jump.
- Velocity, pressure, forces, and encoded state are range-limited in shader code
  to prevent runaway feedback and NaN propagation.
- `RGBA16F` remains preferred through the renderer's existing
  `EXT_color_buffer_float` check.
- The existing `RGBA8` fallback remains supported because signed values are
  encoded in normalized channels.
- Failure to compile is reported through the existing shader error console.

## Testing

Use test-driven development for implementation.

### Unit Tests

Add tests that verify:

- the new example id is `07-glacial-flow`;
- it supports WebGL2 only;
- it declares simulation and image shader sources;
- it declares `feedbackSubsteps: 3`;
- it does not bind image textures;
- numeric uniform defaults are within their min/max ranges;
- required feedback and interaction hooks are present, including `iPrevious`,
  `iBuffer`, `iMouse`, and `iMousePrev`;
- no particle or sparkle pass is declared;
- feedback substep sanitization defaults and clamps correctly.

### E2E Tests

Update the example list and verify:

- the example appears in the selector;
- it compiles without an error console;
- it renders non-black pixels;
- a small grid of sampled pixels contains meaningful color variation;
- samples taken at separated times are not identical;
- a mouse drag completes without errors and changes the sampled image.

Time-variation and interaction assertions should compare a small pixel grid or
aggregate signature rather than a single center pixel.

### Manual Visual Verification

Run the app in the in-app browser and confirm:

- the initial frame is already composed;
- wide dark-blue bodies and long vertical cyan ribbons dominate;
- lavender remains an accent rather than taking over;
- motion is slow and continuous with no obvious sine loop;
- mouse strokes bend and mix the existing field;
- no sparkles, particles, or point-like noise are visible;
- the flow remains stable during an extended run;
- controls remain responsive at default substeps.

## Performance

The default frame consists of three full-screen simulation draws and one image
draw. Shader noise octave counts and neighbor samples must be bounded and
constant. The implementation should avoid dynamic loops and avoid performing
domain-warp rendering work in the simulation pass.

The practical target is smooth interaction on a mid-range desktop GPU at the
app's normal canvas size. If tuning is required, reduce noise octaves before
reducing substeps because the substeps provide numerical stability.

## Acceptance Criteria

The work is complete when:

- `07-glacial-flow` loads from the registry and runs in WebGL2;
- existing examples behave unchanged;
- automated tests and the production build pass;
- the simulation remains stable across normal frame-rate variation;
- autonomous and mouse-driven motion both persist through feedback;
- the visual result reads as deep-blue glacial silk with cyan and lavender
  ribbons;
- the output contains color-field detail only, with no particle layer.
