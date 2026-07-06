import type { ShaderExample } from '../../core/ShaderExample';

const bufferGLSL = `#version 300 es
precision highp float;

uniform vec2 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrame;
uniform vec4 iMouse;
uniform vec2 iMousePrev;
uniform sampler2D iPrevious;

uniform float uSpeed;
uniform float uFlowScale;
uniform float uVorticity;
uniform float uMouseForce;

out vec4 fragColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    value += amplitude * vnoise(p);
    p = turn * p * 2.03 + vec2(5.7, 3.1);
    amplitude *= 0.5;
  }
  return value;
}

vec2 curlNoise(vec2 p, float t) {
  float e = 0.025;
  vec2 drift = vec2(t * 0.071, -t * 0.053);
  float x0 = vnoise(p - vec2(e, 0.0) + drift);
  float x1 = vnoise(p + vec2(e, 0.0) + drift);
  float y0 = vnoise(p - vec2(0.0, e) + drift);
  float y1 = vnoise(p + vec2(0.0, e) + drift);
  vec2 gradient = vec2(x1 - x0, y1 - y0) / (2.0 * e);
  return vec2(gradient.y, -gradient.x);
}

vec2 decodeVelocity(vec4 state) {
  return (state.rg * 2.0 - 1.0) * 1.5;
}

float decodePressure(vec4 state) {
  return (state.b * 2.0 - 1.0) * 2.0;
}

vec4 encodeState(vec2 velocity, float pressure, float pigment) {
  velocity = clamp(velocity, vec2(-1.5), vec2(1.5));
  pressure = clamp(pressure, -2.0, 2.0);
  return vec4(
    velocity / 1.5 * 0.5 + 0.5,
    pressure * 0.25 + 0.5,
    clamp(pigment, 0.0, 1.0)
  );
}

float segmentDistance(vec2 p, vec2 a, vec2 b, out float along) {
  vec2 ab = b - a;
  along = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
  return length(p - (a + ab * along));
}

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  vec2 texel = 1.0 / iResolution;
  float aspect = iResolution.x / iResolution.y;
  vec2 flowP = vec2((uv.x - 0.5) * aspect, (uv.y - 0.5) * 0.34) * uFlowScale;

  if (iFrame < 1.5) {
    float broad = fbm(flowP * 0.72 + vec2(2.1, 7.4));
    float fine = fbm(flowP * 1.9 + vec2(9.2, 1.7));
    float pigment = clamp(broad * 0.82 + fine * 0.28 - 0.08, 0.0, 1.0);
    vec2 velocity = curlNoise(flowP * 0.62, 0.0) * 0.055;
    fragColor = encodeState(velocity, 0.0, pigment);
    return;
  }

  vec4 centerState = texture(iPrevious, uv);
  vec2 velocity = decodeVelocity(centerState);
  float dt = clamp(iTimeDelta * uSpeed, 0.0, 1.0 / 60.0);
  vec2 backUv = clamp(uv - velocity * dt * 0.16, texel, 1.0 - texel);
  vec4 advected = texture(iPrevious, backUv);
  velocity = decodeVelocity(advected);
  float pigment = advected.a;

  vec4 stateL = texture(iPrevious, uv - vec2(texel.x, 0.0));
  vec4 stateR = texture(iPrevious, uv + vec2(texel.x, 0.0));
  vec4 stateD = texture(iPrevious, uv - vec2(0.0, texel.y));
  vec4 stateU = texture(iPrevious, uv + vec2(0.0, texel.y));
  vec2 velL = decodeVelocity(stateL);
  vec2 velR = decodeVelocity(stateR);
  vec2 velD = decodeVelocity(stateD);
  vec2 velU = decodeVelocity(stateU);

  vec2 neighborAverage = (velL + velR + velD + velU) * 0.25;
  velocity += (neighborAverage - velocity) * (0.055 + dt * 0.8);

  float divergence = ((velR.x - velL.x) + (velU.y - velD.y)) * 0.5;
  float pressureL = decodePressure(stateL);
  float pressureR = decodePressure(stateR);
  float pressureD = decodePressure(stateD);
  float pressureU = decodePressure(stateU);
  float pressure = (pressureL + pressureR + pressureD + pressureU - divergence * 0.38) * 0.25;
  vec2 pressureGradient = vec2(pressureR - pressureL, pressureU - pressureD) * 0.5;
  velocity -= pressureGradient * 0.18;

  float curl = ((velR.y - velL.y) - (velU.x - velD.x)) * 0.5;
  vec2 curlGradient = vec2(length(velR) - length(velL), length(velU) - length(velD));
  vec2 curlNormal = curlGradient / max(length(curlGradient), 1e-4);
  vec2 vorticityForce = vec2(curlNormal.y, -curlNormal.x) * curl;
  velocity += vorticityForce * uVorticity * dt * 2.2;

  vec2 autonomous = curlNoise(flowP * 0.58, iTime * uSpeed);
  autonomous.y *= 0.42;
  velocity += autonomous * dt * 0.26;

  vec2 mouseDelta = iMouse.xy - iMousePrev;
  float mouseMoved = length(mouseDelta);
  if (mouseMoved > 0.5) {
    float along;
    float distancePx = segmentDistance(gl_FragCoord.xy, iMousePrev, iMouse.xy, along);
    float radius = 54.0;
    float brush = smoothstep(radius, radius * 0.12, distancePx);
    vec2 direction = mouseDelta / max(mouseMoved, 1e-4);
    vec2 tangent = vec2(-direction.y, direction.x);
    float side = dot(gl_FragCoord.xy - mix(iMousePrev, iMouse.xy, along), tangent);
    float roll = clamp(side / radius, -1.0, 1.0);
    float cappedMotion = min(mouseMoved / 36.0, 1.0);
    velocity += (direction + tangent * roll * 0.48) * brush * cappedMotion * uMouseForce * 0.52;
    float injected = 0.2 + 0.75 * vnoise(vec2(iTime * 0.31, along * 4.0));
    pigment = mix(pigment, injected, brush * 0.16);
  }

  float replenisher = vnoise(flowP * 0.83 + vec2(iTime * 0.011, -iTime * 0.007));
  float source = smoothstep(0.72, 0.92, replenisher);
  pigment = max(pigment, source * 0.78);

  float edgeDistance = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  float edge = smoothstep(0.0, 0.075, edgeDistance);
  velocity *= mix(0.72, 1.0, edge);
  velocity += (0.5 - uv) * (1.0 - edge) * dt * 0.55;

  velocity *= exp(-0.55 * dt);
  pigment *= exp(-0.018 * dt);
  fragColor = encodeState(velocity, pressure, pigment);
}`;

const fragmentGLSL = `#version 300 es
precision highp float;

uniform vec2 iResolution;
uniform float iTime;
uniform sampler2D iBuffer;

uniform float uSpeed;
uniform float uFlowScale;
uniform float uWarpStrength;
uniform vec3 uColorDeep;
uniform vec3 uColorIce;
uniform vec3 uColorViolet;

out vec4 fragColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  mat2 turn = mat2(0.82, -0.57, 0.57, 0.82);
  for (int i = 0; i < 4; i++) {
    value += amplitude * vnoise(p);
    p = turn * p * 2.01 + vec2(4.7, 8.3);
    amplitude *= 0.5;
  }
  return value;
}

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

vec3 linearSrgbToOklab(vec3 c) {
  vec3 lms = mat3(
    0.4122214708, 0.2119034982, 0.0883024619,
    0.5363325363, 0.6806995451, 0.2817188376,
    0.0514459929, 0.1073969566, 0.6299787005
  ) * max(c, vec3(0.0));
  vec3 root = pow(max(lms, vec3(0.0)), vec3(1.0 / 3.0));
  return mat3(
    0.2104542553, 1.9779984951, 0.0259040371,
    0.7936177850, -2.4285922050, 0.7827717662,
    -0.0040720468, 0.4505937099, -0.8086757660
  ) * root;
}

vec3 oklabToLinearSrgb(vec3 lab) {
  vec3 root = mat3(
    1.0, 1.0, 1.0,
    0.3963377774, -0.1055613458, -0.0894841775,
    0.2158037573, -0.0638541728, -1.2914855480
  ) * lab;
  vec3 lms = root * root * root;
  return mat3(
    4.0767416621, -1.2684380046, -0.0041960863,
    -3.3077115913, 2.6097574011, -0.7034186147,
    0.2309699292, -0.3413193965, 1.7076147010
  ) * lms;
}

vec3 mixOklab(vec3 a, vec3 b, float t) {
  return oklabToLinearSrgb(mix(
    linearSrgbToOklab(a),
    linearSrgbToOklab(b),
    clamp(t, 0.0, 1.0)
  ));
}

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  float aspect = iResolution.x / iResolution.y;
  vec4 state = texture(iBuffer, uv);
  vec2 velocity = (state.rg * 2.0 - 1.0) * 1.5;
  float pressure = (state.b * 2.0 - 1.0) * 2.0;
  float pigment = state.a;

  vec2 p = vec2((uv.x - 0.5) * aspect, (uv.y - 0.5) * 0.34) * uFlowScale;
  p += velocity * vec2(0.18, 0.09);
  vec3 warp = domainWarp(p, iTime * uSpeed);
  vec2 warpedP = p
    + (warp.xy - 0.5) * uWarpStrength
    + velocity * 0.24
    + vec2(pressure * 0.045, 0.0);

  float broad = warp.x;
  float silk = mix(warp.y, warp.z, 0.65);
  float fine = fbm(warpedP * vec2(2.35, 0.95) + warp.xy * 1.35);
  float body = clamp(pigment * 0.72 + broad * 0.46 - 0.12, 0.0, 1.0);
  float ridge = smoothstep(0.16, 0.018, abs(silk - 0.52));
  float pearl = smoothstep(0.075, 0.012, abs(fine - 0.56)) * ridge;
  float violet = smoothstep(0.48, 0.76, broad + (warp.z - 0.5) * 0.55 + pressure * 0.035);
  float violetBand = smoothstep(0.085, 0.018, abs(warp.x - 0.57));
  violet = max(violet, violetBand * smoothstep(0.42, 0.7, warp.y) * 0.78);
  violet *= 0.3 + 0.7 * smoothstep(0.46, 0.72, warp.y);

  vec3 color = mixOklab(uColorDeep, uColorIce, body * 0.48 + ridge * 0.46);
  color = mixOklab(color, uColorViolet, violet * 0.74);
  color += uColorIce * pearl * 0.25;
  color += uColorIce * ridge * (0.025 + length(velocity) * 0.025);

  vec2 vignetteUv = uv * 2.0 - 1.0;
  color *= 1.0 - dot(vignetteUv, vignetteUv) * 0.09;
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const example: ShaderExample = {
  id: '07-glacial-flow',
  title: 'Glacial Flow',
  description:
    'Slow interactive fluid color fields stretched into deep-blue glacial silk through domain warping.',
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
  sources: {
    webgl2: {
      buffer: bufferGLSL,
      fragment: fragmentGLSL,
    },
  },
};

export default example;
