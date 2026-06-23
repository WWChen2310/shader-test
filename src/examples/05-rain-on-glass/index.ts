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
        vec2 jit = vec2(hash21(cid + 11.0), hash21(cid + 23.0)) - 0.5;
        vec2 center = (cid + 0.5 + jit * 0.7) * grid;
        float radius = mix(rMin, rMax, hash21(cid + 41.0));
        vec2 d = frag - center;
        d.y *= mix(0.78, 1.28, hash21(cid + 59.0)); // slight oval per drop
        float blob = smoothstep(radius, radius * 0.2, length(d));
        result = max(result, blob * (0.6 + 0.4 * hash21(cid + 7.0)));
      }
    }
  }
  return result;
}

// A large drop deposited as a brief IMPULSE once per cell cycle, then left free for
// the sim to slide it down (unlike dropLayer, which re-pins drops every frame).
float dropImpulse(vec2 frag, float grid, float period, float rMin, float rMax, float density) {
  vec2 cellId = floor(frag / grid);
  float result = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cid = cellId + vec2(float(i), float(j));
      float cyc = iTime / period + hash21(cid + 2.3);
      float fire = step(fract(cyc), 0.05); // brief deposit window
      if (fire > 0.5 && hash21(cid + floor(cyc) * 17.0) < density) {
        vec2 jit = vec2(hash21(cid + 11.0), hash21(cid + 23.0)) - 0.5;
        vec2 center = (cid + 0.5 + jit * 0.6) * grid;
        float radius = mix(rMin, rMax, hash21(cid + 41.0));
        vec2 d = frag - center;
        d.y *= mix(0.8, 1.25, hash21(cid + 59.0));
        result = max(result, smoothstep(radius, radius * 0.2, length(d)));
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

  vec4 prev = texture(iPrevious, uv);
  float water = prev.r;
  float vel = prev.g;
  float clear = prev.b; // "wet memory": where a drop/trail has wetted the glass clear

  // Smooth condensation — a thin haze that fills gradually UP TO a low ceiling, so it
  // never saturates the glass (that is what kept everything running before).
  float aspect = iResolution.x / iResolution.y;
  float fog = vnoise(vec2(uv.x * aspect, uv.y) * 5.0 + iTime * 0.03);
  float fogCeil = 0.30 * (0.6 + 0.4 * fog);
  if (water < fogCeil) {
    water = min(fogCeil, water + uFogRate * 0.6 * iTimeDelta);
  }

  // Static condensation beads — kept thin (below the run threshold) so they stay put.
  float beads = dropLayer(gl_FragCoord.xy, 16.0, 0.8, 1.6, 4.5, uDropRate * 0.40) * 0.55;
  water = max(water, beads);

  // Occasional large drops dropped as impulses — these are heavy enough to run.
  float runner = dropImpulse(gl_FragCoord.xy, 64.0, 6.0, 6.0, 13.0, uDropRate * 0.9);
  water = max(water, runner);

  // --- Running dynamics: big drops slide, leave trails, and absorb what they pass ---
  // Thick drops overcome surface tension and accelerate; fog and small beads stay put.
  float pinned = smoothstep(0.6, 1.0, water);
  vel += uGravity * 0.35 * pinned;        // gravity accelerates big drops
  vel *= 0.90;                             // drag
  vel = clamp(vel, 0.0, 3.5) * step(0.001, pinned);

  // Semi-Lagrangian advection: water flows down from vel pixels above.
  vec4 srcAbove = texture(iPrevious, uv + vec2(0.0, vel) * texel);
  // The arriving drop OR a thinned residual of what was here (the wetted trail).
  float advected = max(srcAbove.r, water * uTrail);
  float motion = smoothstep(0.05, 0.4, vel);
  water = mix(water, advected, motion);
  // Absorbed drops are pulled along at the moving drop's speed (merge + accelerate).
  vel = mix(vel, max(vel, srcAbove.g), motion);

  // Gentle horizontal coalescence: only fills the gap *between* two touching drops.
  float nL = texture(iPrevious, uv - vec2(texel.x, 0.0)).r;
  float nR = texture(iPrevious, uv + vec2(texel.x, 0.0)).r;
  water = max(water, min(nL, nR) * 0.96);

  // Wet memory: real water (drop/trail) keeps the glass clear; fog does not. Slow re-fog.
  float wetMark = smoothstep(0.33, 0.55, water);
  clear = max(clear * 0.99, wetMark);

  // Evaporation so wiped areas slowly re-fog.
  water *= (1.0 - 0.04 * iTimeDelta);
  vel *= 0.97;

  // Mouse wipe — only when the cursor actually moved this frame (passing, not resting).
  float moved = length(iMouse.xy - iMousePrev);
  if (moved > 0.5) {
    float d = segDist(gl_FragCoord.xy, iMousePrev, iMouse.xy);
    float wipe = smoothstep(uWipeRadius, uWipeRadius * 0.4, d);
    water *= (1.0 - wipe);
    vel *= (1.0 - wipe);
    clear *= (1.0 - wipe);
  }

  water = clamp(water, 0.0, 1.5);
  clear = clamp(clear, 0.0, 1.0);
  fragColor = vec4(water, vel, clear, 1.0);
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
  float wet = texture(iBuffer, uv).b; // wet-trail memory written by the sim
  float hL = texture(iBuffer, uv - vec2(texel.x, 0.0)).r;
  float hR = texture(iBuffer, uv + vec2(texel.x, 0.0)).r;
  float hD = texture(iBuffer, uv - vec2(0.0, texel.y)).r;
  float hU = texture(iBuffer, uv + vec2(0.0, texel.y)).r;

  vec2 grad = vec2(hR - hL, hU - hD);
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
    { name: 'uTrail', type: 'float', default: 0.5, min: 0, max: 0.85, step: 0.01, label: 'Trail Persistence' },
  ],
  textures: [
    { channel: 0, url: '/src/examples/05-rain-on-glass/background.jpg', label: 'Landscape' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL, buffer: bufferGLSL },
  },
};

export default example;
