import type { ShaderExample } from '../../core/ShaderExample';

const fragmentGLSL = `#version 300 es
precision highp float;

uniform float iTime;
uniform vec2 iResolution;
uniform float uSpeed;
uniform float uScale;
uniform vec3 uColorA;
uniform vec3 uColorB;

out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution * uScale;
  float t = iTime * uSpeed;

  float v1 = sin(uv.x * 10.0 + t);
  float v2 = sin(uv.y * 10.0 + t * 0.7);
  float v3 = sin((uv.x + uv.y) * 8.0 + t * 1.3);
  float v4 = sin(length(uv - vec2(uScale * 0.5)) * 12.0 - t);

  float v = (v1 + v2 + v3 + v4) * 0.25 * 0.5 + 0.5;

  vec3 col = mix(uColorA, uColorB, v);
  fragColor = vec4(col, 1.0);
}`;

const renderWGSL = `
struct Uniforms {
  iTime: f32, iTimeDelta: f32, iFrame: f32, _p0: f32,
  iResX: f32, iResY: f32, _p1: f32, _p2: f32,
  iMouse: vec4f,
  uSpeed: vec4f,
  uScale: vec4f,
  uColorA: vec4f,
  uColorB: vec4f,
}
@group(0) @binding(0) var<uniform> u: Uniforms;

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3));
  return vec4f(pos[vi], 0.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / vec2f(u.iResX, u.iResY) * u.uScale.x;
  let t = u.iTime * u.uSpeed.x;

  let v1 = sin(uv.x * 10.0 + t);
  let v2 = sin(uv.y * 10.0 + t * 0.7);
  let v3 = sin((uv.x + uv.y) * 8.0 + t * 1.3);
  let v4 = sin(length(uv - vec2f(u.uScale.x * 0.5)) * 12.0 - t);

  let v = (v1 + v2 + v3 + v4) * 0.25 * 0.5 + 0.5;
  let col = mix(u.uColorA.xyz, u.uColorB.xyz, v);
  return vec4f(col, 1.0);
}`;

const example: ShaderExample = {
  id: '01-procedural-plasma',
  title: 'Procedural Plasma',
  description: 'Animated noise plasma using sinusoidal interference patterns.',
  supports: ['webgl2', 'webgpu'],
  passes: [{ id: 'main' }],
  uniforms: [
    { name: 'uSpeed', type: 'float', default: 1.0, min: 0, max: 5, step: 0.1, label: 'Speed' },
    { name: 'uScale', type: 'float', default: 2.0, min: 0.5, max: 8, step: 0.1, label: 'Scale' },
    { name: 'uColorA', type: 'color', default: [0.1, 0.3, 0.9], label: 'Color A' },
    { name: 'uColorB', type: 'color', default: [0.9, 0.2, 0.5], label: 'Color B' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL },
    webgpu: { render: renderWGSL },
  },
};

export default example;
