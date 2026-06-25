# Rainy Window Example Design

Date: 2026-06-25

## Summary

Add a new `06-rainy-window` example that creates the feeling of looking outdoors through a rain-covered glass window from inside a room. The example will be WebGL2-only and will not modify or reuse the implementation of `05-rain-on-glass`.

The effect will use a WebGL2 feedback buffer as a water heightfield/state texture. A simulation pass will accumulate rain, move water downward along gravity-biased but irregular paths, merge nearby droplets, and handle mouse wiping. A render pass will use the simulated water field to refract a landscape background photo, add droplet highlights, and composite the rainy glass look.

## Goals

- Create a new numbered example, `06-rainy-window`, under `src/examples/06-rainy-window`.
- Use a landscape background photo as the outdoor scene.
- Make droplets and wet streaks refract the background content.
- Continuously accumulate new droplets and wet trails on the glass.
- Let heavier droplets slide downward while absorbing smaller droplets along the way.
- Avoid perfectly vertical motion: sliding paths should wander due to glass micro-slope, local water mass, and absorbed droplets.
- Let mouse movement wipe water away while also squeezing water to the sides of the cursor path.
- Keep the existing `05-rain-on-glass` files untouched.

## Non-Goals

- Do not add WebGPU support for this example.
- Do not change the renderer API unless implementation reveals a hard blocker.
- Do not implement a CPU-side particle simulation.
- Do not attempt physically exact fluid dynamics; the goal is a convincing shader approximation.

## User Experience

The example appears in the existing example selector as `06-rainy-window`. It uses the existing canvas, mouse tracker, and lil-gui controls.

The first impression should be a blurred outdoor landscape viewed through a rainy pane of glass. Small droplets appear across the pane. Some remain stuck, some merge into thicker regions, and heavier droplets begin sliding. As they slide, they pull wet trails behind them, absorb smaller droplets, and drift left or right rather than falling straight down.

Mouse movement behaves like a finger or cloth passing over wet glass:

- The center of the brush path loses water and becomes clearer.
- Water near the sides of the brush path is displaced into raised wet rims.
- Fast strokes produce longer, thinner wiped paths with more visible side buildup.
- Slow strokes feel more like pressing water aside.
- Squeezed water can later merge into new droplets and resume sliding.

## Architecture

The example will use the existing WebGL2 feedback flow:

1. `buffer` shader reads `iPrevious` and writes the next water-state texture.
2. `fragment` shader reads `iBuffer` and `iChannel0` to render the final image.
3. The renderer automatically provides built-ins such as `iTime`, `iTimeDelta`, `iFrame`, `iResolution`, `iMouse`, and `iMousePrev`.

No shared renderer changes are planned. The implementation will remain scoped to the new example and its tests unless a small test-only registry expectation needs updating.

## Water State Texture

The feedback buffer stores per-pixel water state in RGBA:

- `R`: water thickness. This drives droplet size, refraction strength, highlights, and sliding threshold.
- `G`: wet-trail memory. This decays slowly and gives old water paths a weaker refractive sheen.
- `B`: lateral flow bias. This records accumulated sideways drift so falling water can curve and react to prior merges.
- `A`: activity or velocity. This marks water that is moving, newly disturbed, or heavy enough to keep sliding.

This state is an approximation rather than a droplet list. It allows merging, trailing, wiping, and refraction to happen entirely in shader code inside the existing framework.

## Simulation Pass

Each frame, the simulation shader will:

1. Sample neighboring state from `iPrevious`.
2. Add new droplets using stable procedural noise seeded by `iFrame`, `iTime`, and screen-space cell IDs.
3. Move water downward using a gravity-biased advection step.
4. Add side drift from low-frequency glass noise and the `B` lateral bias channel.
5. Let thicker water pull in nearby smaller droplets by sampling neighboring water and biasing transport toward heavier downhill regions.
6. Increase `G` wet-trail memory where water has passed.
7. Decay thin water and old trails so the window does not saturate permanently.
8. Apply mouse wiping and side displacement using the segment from `iMousePrev` to `iMouse`.

The falling behavior should feel like water finding a path over imperfect glass. A droplet that absorbs nearby droplets becomes thicker, moves faster, leaves a stronger trail, and can bend as newly absorbed mass changes the local lateral bias.

## Mouse Wiping And Squeezing

The shader will treat the mouse path as a capsule brush between the previous and current cursor positions.

Inside the brush center:

- Reduce water thickness.
- Reduce wet-trail memory.
- Reduce refraction intensity.

Along the brush sides:

- Add a fraction of the removed water back into two side bands.
- Increase activity so squeezed water can begin sliding.
- Update lateral bias away from the brush center, so displaced water visibly piles along the stroke edges.

This creates the requested "squeezed aside" feeling rather than simply erasing a circular area.

## Render Pass

The render shader will:

1. Sample the landscape photo from `iChannel0`.
2. Apply base background blur and subtle cool glass tint.
3. Estimate water normals from thickness gradients in `iBuffer`.
4. Offset background UVs with those normals to create droplet and streak refraction.
5. Add local magnification for thick droplets.
6. Add rim darkening and small highlights to make droplets feel rounded.
7. Add weaker refractive sheen for wet trails.
8. Keep wiped regions visually clearer than untouched rainy glass.

The visual style should prioritize realism: layered refraction, subtle highlights, varying droplet size, and non-uniform falling streaks.

## Controls

The example will expose a compact set of numeric controls:

- Rain rate
- Gravity
- Refraction strength
- Trail persistence
- Mouse wipe strength
- Droplet density

Defaults should produce a strong effect immediately without requiring user tuning. All numeric defaults must remain within declared min/max ranges.

## Background Image

The example will include a `background.jpg` in `src/examples/06-rainy-window`. The image should be a landscape/outdoor scene suitable for "looking through a rainy window." A permissive or generated source is acceptable as long as the asset can be committed with the project.

The background should have enough contrast and recognizable shapes for refraction to be visible after blur.

## Testing

Use TDD for the implementation. Add a new unit test before writing the production example.

The test should verify:

- The example id is `06-rainy-window`.
- The example supports only `webgl2`.
- The WebGL2 sources include both `buffer` and `fragment`.
- The example binds a background texture on channel `0`.
- Numeric uniform defaults are within their min/max ranges.
- The shader source includes required feedback and interaction hooks such as `iPrevious`, `iBuffer`, `iMousePrev`, and `iMouse`.

Update registry coverage only if needed to assert that `06-rainy-window` loads and sorts with the rest of the examples.

## Verification

After implementation:

1. Run `npm test`.
2. Run `npm run build`.
3. Start the Vite dev server.
4. Use Playwright or browser inspection to open the new example.
5. Confirm the canvas is non-empty, the background loads, water accumulates, droplets slide with non-straight paths, and mouse movement both clears the path and pushes water to the sides.

## Risks

- Feedback-buffer shader logic can become hard to tune. Keep controls minimal and defaults polished.
- A pure heightfield approximation may not perfectly preserve droplet volume. Prioritize believable motion over exact conservation.
- Excessive blur or refraction can hide the background. Tune the default background blur and refraction strength together.
- Mouse displacement may feel too subtle if side bands are not bright or thick enough. Make side buildup visible at default settings.

