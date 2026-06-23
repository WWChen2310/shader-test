import type { ShaderExample } from '../../core/ShaderExample';

const fragmentGLSL = `#version 300 es
precision highp float;

uniform float iTime;
uniform vec2 iResolution;
uniform float uFov;
uniform float uSphereScale;

out vec4 fragColor;

float sdSphere(vec3 p, float r) { return length(p) - r; }

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float scene(vec3 p) {
  float t = iTime * 0.5;
  vec3 sp = p - vec3(sin(t) * 0.8, abs(sin(t * 0.7)) * 0.6, 0.0);
  float sphere = sdSphere(sp, 0.35 * uSphereScale);
  float floor = sdBox(p - vec3(0.0, -0.8, 0.0), vec3(3.0, 0.05, 3.0));
  return min(sphere, floor);
}

vec3 calcNormal(vec3 p) {
  const float h = 0.001;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * scene(p + k.xyy * h) +
    k.yyx * scene(p + k.yyx * h) +
    k.yxy * scene(p + k.yxy * h) +
    k.xxx * scene(p + k.xxx * h)
  );
}

void main() {
  vec2 uv = (gl_FragCoord.xy - iResolution * 0.5) / iResolution.y;

  vec3 ro = vec3(0.0, 0.3, 3.0);
  vec3 rd = normalize(vec3(uv * uFov, -1.0));

  float t = 0.002;
  float hit = -1.0;
  for (int i = 0; i < 128; i++) {
    float d = scene(ro + rd * t);
    if (d < 0.001) { hit = t; break; }
    t += d;
    if (t > 30.0) break;
  }

  vec3 col = vec3(0.05, 0.08, 0.12);
  if (hit > 0.0) {
    vec3 pos = ro + rd * hit;
    vec3 n = calcNormal(pos);
    vec3 light = normalize(vec3(1.5, 2.0, 1.0));
    float diff = max(dot(n, light), 0.0);
    float amb  = 0.08;
    float spec = pow(max(dot(reflect(-light, n), -rd), 0.0), 32.0);

    bool isSphere = sdSphere(pos - vec3(sin(iTime*0.5)*0.8, abs(sin(iTime*0.35))*0.6, 0.0), 0.35 * uSphereScale) < 0.01;
    vec3 albedo = isSphere ? vec3(0.7, 0.3, 0.2) : vec3(0.55, 0.55, 0.6);
    col = albedo * (diff + amb) + vec3(0.9) * spec * 0.4;
  }

  col = pow(col, vec3(0.4545));
  fragColor = vec4(col, 1.0);
}`;

const renderWGSL = `
struct Uniforms {
  iTime: f32, iTimeDelta: f32, iFrame: f32, _p0: f32,
  iResX: f32, iResY: f32, _p1: f32, _p2: f32,
  iMouse: vec4f,
  uFov: vec4f,
  uSphereScale: vec4f,
}
@group(0) @binding(0) var<uniform> u: Uniforms;

fn sdSphere(p: vec3f, r: f32) -> f32 { return length(p) - r; }

fn sdBox(p: vec3f, b: vec3f) -> f32 {
  let q = abs(p) - b;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

fn scene(p: vec3f) -> f32 {
  let t = u.iTime * 0.5;
  let sp = p - vec3f(sin(t) * 0.8, abs(sin(t * 0.7)) * 0.6, 0.0);
  let sphere = sdSphere(sp, 0.35 * u.uSphereScale.x);
  let floor = sdBox(p - vec3f(0.0, -0.8, 0.0), vec3f(3.0, 0.05, 3.0));
  return min(sphere, floor);
}

fn calcNormal(p: vec3f) -> vec3f {
  let h = 0.001;
  let k = vec2f(1.0, -1.0);
  return normalize(
    k.xyy * scene(p + k.xyy * h) +
    k.yyx * scene(p + k.yyx * h) +
    k.yxy * scene(p + k.yxy * h) +
    k.xxx * scene(p + k.xxx * h)
  );
}

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3));
  return vec4f(pos[vi], 0.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = (pos.xy - vec2f(u.iResX, u.iResY) * 0.5) / u.iResY;

  let ro = vec3f(0.0, 0.3, 3.0);
  let rd = normalize(vec3f(uv * u.uFov.x, -1.0));

  var t = 0.002;
  var hit = -1.0;
  for (var i = 0; i < 128; i++) {
    let d = scene(ro + rd * t);
    if (d < 0.001) { hit = t; break; }
    t += d;
    if (t > 30.0) { break; }
  }

  var col = vec3f(0.05, 0.08, 0.12);
  if (hit > 0.0) {
    let p = ro + rd * hit;
    let n = calcNormal(p);
    let light = normalize(vec3f(1.5, 2.0, 1.0));
    let diff = max(dot(n, light), 0.0);
    let amb  = 0.08;
    let spec = pow(max(dot(reflect(-light, n), -rd), 0.0), 32.0);

    let sphereCenter = vec3f(sin(u.iTime * 0.5) * 0.8, abs(sin(u.iTime * 0.35)) * 0.6, 0.0);
    let isSphere = sdSphere(p - sphereCenter, 0.35 * u.uSphereScale.x) < 0.01;
    let albedo = select(vec3f(0.55, 0.55, 0.6), vec3f(0.7, 0.3, 0.2), isSphere);
    col = albedo * (diff + amb) + vec3f(0.9) * spec * 0.4;
  }

  col = pow(col, vec3f(0.4545));
  return vec4f(col, 1.0);
}`;

const example: ShaderExample = {
  id: '02-raymarch-sdf',
  title: 'Raymarch SDF',
  description: 'Sphere + floor scene rendered via raymarching signed distance functions.',
  supports: ['webgl2', 'webgpu'],
  passes: [{ id: 'main' }],
  uniforms: [
    { name: 'uFov', type: 'float', default: 1.5, min: 0.5, max: 3.0, step: 0.05, label: 'Field of View' },
    { name: 'uSphereScale', type: 'float', default: 1.0, min: 0.1, max: 3.0, step: 0.05, label: 'Sphere Scale' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL },
    webgpu: { render: renderWGSL },
  },
};

export default example;
