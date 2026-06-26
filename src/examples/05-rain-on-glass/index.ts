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
uniform float uTrail;
uniform float uWander;
uniform float uWind;

out vec4 fragColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// smooth value noise — for fog, avoids per-pixel graininess
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// distance from point p to segment a-b
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

// One layer of round droplets on a jittered grid. Each cell may host a drop with a
// randomized centre, radius and slight oval shape, giving size/shape variety.
float dropLayer(vec2 frag, float grid, float tScale, float rMin, float rMax, float density) {
  vec2 cellId = floor(frag / grid);
  float result = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cid = cellId + vec2(float(i), float(j));
      float bucket = floor(iTime * tScale);
      if (hash21(cid * 1.7 + bucket * 37.0) < density) {
        // re-randomize position/size/shape every bucket so beads don't sit on a fixed grid
        vec2 jit = vec2(hash21(cid + bucket * 3.0 + 11.0), hash21(cid + bucket * 5.0 + 23.0)) - 0.5;
        vec2 center = (cid + 0.5 + jit * 0.8) * grid;
        float radius = mix(rMin, rMax, hash21(cid + bucket * 2.0 + 41.0));
        vec2 d = frag - center;
        d.y *= mix(0.78, 1.28, hash21(cid + bucket * 4.0 + 59.0)); // slight oval per drop
        float blob = smoothstep(radius, radius * 0.2, length(d));
        result = max(result, blob * (0.6 + 0.4 * hash21(cid + bucket + 7.0)));
      }
    }
  }
  return result;
}

// A large drop deposited as a brief IMPULSE once per cell cycle, then left free for the sim
// to slide it down. Also returns (via the phase out-param) a per-drop random value used to
// seed an independent wander, so a drop's curve does not depend on its screen position.
float dropImpulse(vec2 frag, float grid, float period, float rMin, float rMax, float density, out float phase) {
  vec2 cellId = floor(frag / grid);
  float result = 0.0;
  phase = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cid = cellId + vec2(float(i), float(j));
      float cyc = iTime / period + hash21(cid + 2.3);
      float cycle = floor(cyc);
      float fire = step(fract(cyc), 0.006); // ~1 frame: deposit one drop, then let it translate
      if (fire > 0.5 && hash21(cid + cycle * 17.0) < density) {
        // re-randomize position/size/shape every cycle so a cell never drops in the same spot
        vec2 jit = vec2(hash21(cid + cycle * 9.0 + 11.0), hash21(cid + cycle * 13.0 + 23.0)) - 0.5;
        vec2 center = (cid + 0.5 + jit * 0.9) * grid;
        float radius = mix(rMin, rMax, hash21(cid + cycle * 3.0 + 41.0));
        vec2 d = frag - center;
        d.y *= mix(0.8, 1.25, hash21(cid + cycle * 7.0 + 59.0));
        // smooth dome (no flat plateau) so the drop is round and full, refracting as one clean lens
        float s = smoothstep(radius, 0.0, length(d));
        if (s > result) { result = s; phase = hash21(cid + cycle * 5.0 + 71.0); }
      }
    }
  }
  return result;
}

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  vec2 texel = 1.0 / iResolution;

  // Start dry.
  if (iFrame < 1.5) { fragColor = vec4(0.0); return; }

  // Channels: R = background (fog + static beads), G = running drops, B = wet-memory trail,
  // A = each running drop's private wander phase (so its curve is independent of position).
  vec4 prev = texture(iPrevious, uv);
  float bg = prev.r;
  float run = prev.g;
  float clear = prev.b;

  // --- Per-drop wander + global wind. The drop arriving from above carries its own phase in
  // A; its sideways drift is an organic 1D noise of (that phase, time), so EACH drop wanders
  // on its own — the curve no longer depends on where the drop sits on screen. uWind adds a
  // constant left/right bias to the whole flow. ---
  float fall = 1.0 + uGravity * 2.0;
  float incomingPhase = texture(iPrevious, uv + vec2(0.0, fall) * texel).a;
  float wander = vnoise(vec2(incomingPhase * 37.0, iTime * 0.4)) - 0.5;
  // Keep the per-frame sideways step small (<= ~0.8px) so the wide drop stays under the
  // straight-up phase lookup and translates coherently instead of dissipating.
  float drift = clamp(uWind * 0.4 + wander * 1.0 * uWander, -0.4, 0.4);

  // --- Translate running drops downward as a RIGID body, carrying their phase (A) along. Each
  // pixel takes the drop that sat 'fall' px above it, so the WHOLE drop shifts down and the rows
  // it leaves behind empty out: the drop keeps its size and the ORIGINAL position is cleared. ---
  float arriving = 0.0, arrivingA = 0.0;
  for (int k = 1; k <= 4; k++) {
    vec2 sga = texture(iPrevious, uv + vec2(drift * float(k), float(k)) * texel).ga;
    float v = sga.x * step(abs(fall - float(k)), 0.7);
    if (v > arriving) { arriving = v; arrivingA = sga.y; }
  }
  run = arriving;
  float runA = arrivingA;

  // --- Surface tension: fill ONLY concave seams (lap > 0) between merged drops, leaving the
  // convex domes untouched, so two drops that meet round out into one full, smooth drop. ---
  float gL = texture(iPrevious, uv - vec2(texel.x, 0.0)).g;
  float gR = texture(iPrevious, uv + vec2(texel.x, 0.0)).g;
  float gU = texture(iPrevious, uv + vec2(0.0, texel.y)).g;
  float gD = texture(iPrevious, uv - vec2(0.0, texel.y)).g;
  float lap = (gL + gR + gU + gD) - 4.0 * prev.g;
  run += max(lap, 0.0) * 0.3 * smoothstep(0.15, 0.6, prev.g);

  // --- Spawn new running drops as round domes (brief impulse), each with its own wander phase. ---
  float spawnPhase;
  float runner = dropImpulse(gl_FragCoord.xy, 60.0, 2.5, 8.0, 13.0, uDropRate * 1.3, spawnPhase);
  if (runner > run) { runA = spawnPhase; }
  run = max(run, runner);
  run *= (1.0 - 0.015 * iTimeDelta); // very slow loss so stray/stopped drops finally clear
  if (run < 0.05) run = 0.0;         // kill faint residue so it doesn't carry phase around
  runA *= step(0.1, run);            // phase exists ONLY on real drops, so drift stays uniform
                                     // elsewhere (a screen-wide phase field was shearing the
                                     // height into horizontal terraces)

  // --- Background condensation: a thin fog haze (capped) plus static beads of varied size. ---
  float aspect = iResolution.x / iResolution.y;
  float fog = vnoise(vec2(uv.x * aspect, uv.y) * 5.0 + iTime * 0.03);
  float fogCeil = 0.30 * (0.6 + 0.4 * fog);
  if (bg < fogCeil) bg = min(fogCeil, bg + uFogRate * 0.6 * iTimeDelta);
  float beadsA = dropLayer(gl_FragCoord.xy, 12.0, 0.8, 1.1, 3.2, uDropRate * 0.45) * 0.5;
  float beadsB = dropLayer(gl_FragCoord.xy, 24.0, 0.6, 3.0, 6.0, uDropRate * 0.32) * 0.55;
  float beadsC = dropLayer(gl_FragCoord.xy, 40.0, 0.4, 5.0, 9.0, uDropRate * 0.22) * 0.58;
  bg = max(bg, max(beadsA, max(beadsB, beadsC)));
  bg *= (1.0 - 0.05 * iTimeDelta); // old bead positions fade as beads re-randomize

  // --- Trail: a running drop sweeps the glass clear over its FULL width (beads live in the
  // background channel, so they never count); persists per uTrail, then slowly re-fogs. ---
  float wetMark = smoothstep(0.15, 0.45, run);
  clear = max(clear * mix(0.95, 0.997, uTrail), wetMark);

  // --- Mouse wipe — only when the cursor actually moved this frame (passing, not resting). ---
  float moved = length(iMouse.xy - iMousePrev);
  if (moved > 0.5) {
    float d = segDist(gl_FragCoord.xy, iMousePrev, iMouse.xy);
    float wipe = smoothstep(uWipeRadius, uWipeRadius * 0.4, d);
    bg *= (1.0 - wipe);
    run *= (1.0 - wipe);
    clear *= (1.0 - wipe);
  }

  bg = clamp(bg, 0.0, 1.2);
  run = clamp(run, 0.0, 1.5);
  clear = clamp(clear, 0.0, 1.0);
  fragColor = vec4(bg, run, clear, clamp(runA, 0.0, 1.0));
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

// Surface height = max(background fog/beads, running drop). Runners live in .g.
float bufH(vec2 p) {
  vec2 b = texture(iBuffer, p).rg;
  return max(b.x, b.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  vec2 texel = 1.0 / iResolution;

  float hC = bufH(uv);
  float wet = texture(iBuffer, uv).b; // wet-trail memory written by the sim
  // Sample the gradient over a 2px stencil so a drop interior refracts as a clean, even lens
  // rather than picking up single-pixel bumps.
  float hL = bufH(uv - vec2(2.0 * texel.x, 0.0));
  float hR = bufH(uv + vec2(2.0 * texel.x, 0.0));
  float hD = bufH(uv - vec2(0.0, 2.0 * texel.y));
  float hU = bufH(uv + vec2(0.0, 2.0 * texel.y));

  vec2 grad = vec2(hR - hL, hU - hD) * 0.5;
  vec3 nrm = normalize(vec3(-grad * 4.0, 1.0));
  float slope = length(grad);

  // Clear glass = droplet edges (refraction), wiped/dry glass, OR a wet trail.
  // Flat condensation fog (no drop, not wetted) stays blurry.
  float droplet = smoothstep(0.02, 0.25, slope);
  float clarity = clamp(droplet + wet * 0.85 + (1.0 - smoothstep(0.0, 0.15, hC)), 0.0, 1.0);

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

  // Wet running trail (wetted glass away from drop bodies) reads as a crisper, slightly
  // higher-contrast streak against the surrounding flat fog, so the path is clearly drawn.
  float trail = clamp(wet * (1.0 - droplet), 0.0, 1.0);
  col = mix(col, (col - 0.5) * 1.15 + 0.5, trail * 0.6);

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
    { name: 'uTrail', type: 'float', default: 0.65, min: 0, max: 0.9, step: 0.01, label: 'Trail Persistence' },
    { name: 'uWander', type: 'float', default: 1.0, min: 0, max: 2.5, step: 0.05, label: 'Trail Wander' },
    { name: 'uWind', type: 'float', default: 0.3, min: -1, max: 1, step: 0.05, label: 'Wind' },
  ],
  textures: [
    { channel: 0, url: '/src/examples/05-rain-on-glass/background.jpg', label: 'Landscape' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL, buffer: bufferGLSL },
  },
};

export default example;
