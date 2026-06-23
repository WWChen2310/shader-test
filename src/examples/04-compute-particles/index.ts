import type { ShaderExample } from '../../core/ShaderExample';

const computeWGSL = `
struct Particle { pos: vec2f, vel: vec2f }

struct Params {
  iTime: f32, iTimeDelta: f32, iFrame: f32, _p0: f32,
  iResX: f32, iResY: f32, _p1: f32, _p2: f32,
  iMouse: vec4f,
  uGravity: vec4f,
  uDamping: vec4f,
}

@group(0) @binding(0) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(1) var<uniform> p: Params;

@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&particles)) { return; }

  var part = particles[i];
  let dt = clamp(p.iTimeDelta, 0.0, 0.05);

  let target = p.iMouse.xy / vec2f(p.iResX, p.iResY) * 2.0 - 1.0;
  let dir = target - part.pos;
  let dist = max(length(dir), 0.05);
  part.vel += normalize(dir) * p.uGravity.x * dt / (dist * dist + 0.01);

  part.vel *= pow(p.uDamping.x, dt * 60.0);

  part.pos += part.vel * dt;

  if (part.pos.x < -1.1) { part.pos.x += 2.2; }
  if (part.pos.x >  1.1) { part.pos.x -= 2.2; }
  if (part.pos.y < -1.1) { part.pos.y += 2.2; }
  if (part.pos.y >  1.1) { part.pos.y -= 2.2; }

  particles[i] = part;
}`;

const renderWGSL = `
struct Particle { pos: vec2f, vel: vec2f }

struct Uniforms {
  iTime: f32, iTimeDelta: f32, iFrame: f32, _p0: f32,
  iResX: f32, iResY: f32, _p1: f32, _p2: f32,
  iMouse: vec4f,
  uGravity: vec4f,
  uDamping: vec4f,
}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

struct VertOut {
  @builtin(position) pos: vec4f,
  @location(0) speed: f32,
}

@vertex
fn vs_main(
  @builtin(vertex_index) vi: u32,
  @builtin(instance_index) ii: u32
) -> VertOut {
  let p = particles[ii];
  let aspect = u.iResX / u.iResY;
  let size = 0.007;

  var corners = array<vec2f, 6>(
    vec2f(-1,-1), vec2f(1,-1), vec2f(-1,1),
    vec2f(-1, 1), vec2f(1,-1), vec2f( 1,1)
  );
  let offset = corners[vi] * vec2f(size / aspect, size);

  var out: VertOut;
  out.pos = vec4f(p.pos + offset, 0.0, 1.0);
  out.speed = min(length(p.vel) * 60.0, 1.0);
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4f {
  let hot = vec3f(1.0, 0.6, 0.1);
  let cold = vec3f(0.1, 0.4, 1.0);
  let col = mix(cold, hot, in.speed);
  return vec4f(col, 0.85);
}`;

const example: ShaderExample = {
  id: '04-compute-particles',
  title: 'Compute Particles',
  description: 'GPU particle simulation with gravity toward the mouse cursor (WebGPU compute).',
  supports: ['webgpu'],
  passes: [
    { id: 'simulate', isCompute: true, computeWorkgroups: [16, 1, 1] },
    { id: 'render' },
  ],
  uniforms: [
    { name: 'uGravity', type: 'float', default: 0.15, min: 0, max: 1.0, step: 0.01, label: 'Gravity' },
    { name: 'uDamping', type: 'float', default: 0.97, min: 0.8, max: 1.0, step: 0.001, label: 'Damping' },
  ],
  sources: {
    webgpu: { compute: computeWGSL, render: renderWGSL },
  },
};

export default example;
