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
