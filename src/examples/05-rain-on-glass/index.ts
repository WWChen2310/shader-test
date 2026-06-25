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

// A large drop deposited as a brief IMPULSE once per cell cycle, then left free for
// the sim to slide it down (unlike dropLayer, which re-pins drops every frame).
float dropImpulse(vec2 frag, float grid, float period, float rMin, float rMax, float density) {
  vec2 cellId = floor(frag / grid);
  float result = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cid = cellId + vec2(float(i), float(j));
      float cyc = iTime / period + hash21(cid + 2.3);
      float cycle = floor(cyc);
      float fire = step(fract(cyc), 0.05); // brief deposit window
      if (fire > 0.5 && hash21(cid + cycle * 17.0) < density) {
        // re-randomize position/size/shape every cycle so a cell never drops in the same spot
        vec2 jit = vec2(hash21(cid + cycle * 9.0 + 11.0), hash21(cid + cycle * 13.0 + 23.0)) - 0.5;
        vec2 center = (cid + 0.5 + jit * 0.9) * grid;
        float radius = mix(rMin, rMax, hash21(cid + cycle * 3.0 + 41.0));
        vec2 d = frag - center;
        d.y *= mix(0.8, 1.25, hash21(cid + cycle * 7.0 + 59.0));
        // flat-topped profile: the drop body (and thus its trail) is full width, not a tiny core
        result = max(result, smoothstep(radius, radius * 0.6, length(d)));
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
  float clear = prev.b; // "wet memory": where a drop/trail has wetted the glass clear

  // Smooth condensation — a thin haze that fills gradually UP TO a low ceiling, so it
  // never saturates the glass (that is what kept everything running before).
  float aspect = iResolution.x / iResolution.y;
  float fog = vnoise(vec2(uv.x * aspect, uv.y) * 5.0 + iTime * 0.03);
  float fogCeil = 0.30 * (0.6 + 0.4 * fog);
  if (water < fogCeil) {
    water = min(fogCeil, water + uFogRate * 0.6 * iTimeDelta);
  }

  // Condensation across a CONTINUOUS range of sizes (no harsh gap to the runners):
  // overlapping layers of tiny + small + medium beads, all kept below the run threshold.
  float beadsA = dropLayer(gl_FragCoord.xy, 12.0, 0.8, 1.1, 3.2, uDropRate * 0.45) * 0.5;
  float beadsB = dropLayer(gl_FragCoord.xy, 24.0, 0.6, 3.0, 6.0, uDropRate * 0.32) * 0.55;
  float beadsC = dropLayer(gl_FragCoord.xy, 40.0, 0.4, 5.0, 9.0, uDropRate * 0.22) * 0.58;
  water = max(water, max(beadsA, max(beadsB, beadsC)));

  // Occasional larger drops as impulses — sized to overlap the beads, heavy enough to run.
  float runner = dropImpulse(gl_FragCoord.xy, 70.0, 4.0, 8.0, 13.0, uDropRate * 1.1);
  water = max(water, runner);

  // --- Running dynamics: drops slide down, leave a wandering wet trail, merge on contact ---
  // Wander: a smooth drift field plus a sideways pull toward nearby water below (a drop
  // about to be merged) tilt the fall direction, so trails curve instead of running straight.
  float meander = vnoise(vec2(gl_FragCoord.x * 0.008, gl_FragCoord.y * 0.006 + iTime * 0.05)) - 0.5;
  float wBL = texture(iPrevious, uv + vec2(-6.0, -3.0) * texel).r;
  float wBR = texture(iPrevious, uv + vec2( 6.0, -3.0) * texel).r;
  float drift = clamp((meander * 1.3 - (wBR - wBL) * 2.0) * uWander, -0.6, 0.6);

  // ADVECT (translate) running water downward. A source k px above (along the drift) lands
  // on THIS pixel when its thickness-scaled fall distance ≈ k. Thicker / merged drops fall a
  // little faster. Fall is kept small (<=~2 px) so the moving drop draws a gap-free path.
  float arriving = 0.0;
  for (int k = 1; k <= 3; k++) {
    float sr = texture(iPrevious, uv + vec2(drift * float(k), float(k)) * texel).r;
    float srRun = smoothstep(0.7, 0.95, sr);
    float fall = 1.0 + srRun * (0.4 + uGravity * 1.6);
    float land = step(abs(fall - float(k)), 0.7) * srRun;
    arriving = max(arriving, sr * land);
  }
  // A running drop loses a little of itself as it goes, so it gradually SHRINKS, drops below
  // the run threshold and finally stops or evaporates — its water is not duplicated downward.
  arriving *= 0.996;

  // Water that was running here last frame has MOVED ON, so vacate it back toward the fog
  // level (its path is remembered in the wet channel below). Fog, beads and freshly-spawned
  // drops (which were NOT running last frame) are left untouched so drops can establish.
  float wasRun = smoothstep(0.7, 0.95, prev.r);
  float vacated = mix(water, min(water, fogCeil), wasRun);
  water = max(vacated, arriving);

  // Coalescence + surface tension: fill the gap between two touching drops, AND relax the
  // surface inside drops toward the local average so two merged drops settle into ONE smooth
  // dome with clean, even refraction. Beads (below the threshold) are left crisp and untouched.
  float nL = texture(iPrevious, uv - vec2(texel.x, 0.0)).r;
  float nR = texture(iPrevious, uv + vec2(texel.x, 0.0)).r;
  float nU = texture(iPrevious, uv + vec2(0.0, texel.y)).r;
  float nD = texture(iPrevious, uv - vec2(0.0, texel.y)).r;
  water = max(water, min(nL, nR) * 0.95);
  float lap = (nL + nR + nU + nD) - 4.0 * prev.r;
  water += lap * 0.16 * smoothstep(0.72, 0.95, prev.r);

  // Wet memory IS the trail: every pixel a drop occupies (now or last frame) is marked wet
  // and stays optically clear; it decays slowly so the trail fades over a few seconds. The
  // image pass renders this as a clear streak through the fog along the drop's curved path.
  // Trail = the drop's full body width (runner body > 0.6; beads stay below, so only
  // running drops leave trails), captured into the persistent wet channel.
  float wetMark = smoothstep(0.6, 0.85, max(water, prev.r));
  clear = max(clear * mix(0.95, 0.997, uTrail), wetMark); // uTrail = how long trails persist

  // Evaporation so wiped areas slowly re-fog.
  water *= (1.0 - 0.05 * iTimeDelta);

  // Mouse wipe — only when the cursor actually moved this frame (passing, not resting).
  float moved = length(iMouse.xy - iMousePrev);
  if (moved > 0.5) {
    float d = segDist(gl_FragCoord.xy, iMousePrev, iMouse.xy);
    float wipe = smoothstep(uWipeRadius, uWipeRadius * 0.4, d);
    water *= (1.0 - wipe);
    clear *= (1.0 - wipe);
  }

  water = clamp(water, 0.0, 1.5);
  clear = clamp(clear, 0.0, 1.0);
  fragColor = vec4(water, 0.0, clear, 1.0);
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
  // Sample the gradient over a 2px stencil so a drop interior refracts as a clean, even lens
  // rather than picking up single-pixel bumps.
  float hL = texture(iBuffer, uv - vec2(2.0 * texel.x, 0.0)).r;
  float hR = texture(iBuffer, uv + vec2(2.0 * texel.x, 0.0)).r;
  float hD = texture(iBuffer, uv - vec2(0.0, 2.0 * texel.y)).r;
  float hU = texture(iBuffer, uv + vec2(0.0, 2.0 * texel.y)).r;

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
    { name: 'uWander', type: 'float', default: 1.3, min: 0, max: 2.5, step: 0.05, label: 'Trail Wander' },
  ],
  textures: [
    { channel: 0, url: '/src/examples/05-rain-on-glass/background.jpg', label: 'Landscape' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL, buffer: bufferGLSL },
  },
};

export default example;
