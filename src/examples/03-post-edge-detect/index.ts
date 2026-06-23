import type { ShaderExample } from '../../core/ShaderExample';

const fragmentGLSL = `#version 300 es
precision highp float;

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;
uniform float uEdgeStrength;
uniform vec3 uEdgeColor;
uniform vec3 uBgColor;

out vec4 fragColor;

vec4 sampleTex(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  return texture(iChannel0, uv);
}

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution;
  vec2 px = 1.0 / iResolution;

  vec4 s00 = sampleTex(uv + vec2(-px.x, -px.y));
  vec4 s10 = sampleTex(uv + vec2( 0.0,  -px.y));
  vec4 s20 = sampleTex(uv + vec2( px.x, -px.y));
  vec4 s01 = sampleTex(uv + vec2(-px.x,  0.0));
  vec4 s21 = sampleTex(uv + vec2( px.x,  0.0));
  vec4 s02 = sampleTex(uv + vec2(-px.x,  px.y));
  vec4 s12 = sampleTex(uv + vec2( 0.0,   px.y));
  vec4 s22 = sampleTex(uv + vec2( px.x,  px.y));

  vec4 gx = -s00 - 2.0*s01 - s02 + s20 + 2.0*s21 + s22;
  vec4 gy = -s00 - 2.0*s10 - s20 + s02 + 2.0*s12 + s22;
  float edge = length(sqrt(gx*gx + gy*gy).rgb) * uEdgeStrength;
  edge = clamp(edge, 0.0, 1.0);

  vec3 base = texture(iChannel0, uv).rgb;
  vec3 col = mix(base * uBgColor, uEdgeColor, edge);
  fragColor = vec4(col, 1.0);
}`;

const example: ShaderExample = {
  id: '03-post-edge-detect',
  title: 'Edge Detection',
  description: 'Sobel edge detection applied as a post-processing pass on a texture input.',
  supports: ['webgl2'],
  passes: [{ id: 'main' }],
  uniforms: [
    { name: 'uEdgeStrength', type: 'float', default: 3.0, min: 0, max: 10, step: 0.1, label: 'Edge Strength' },
    { name: 'uEdgeColor', type: 'color', default: [1.0, 0.9, 0.2], label: 'Edge Color' },
    { name: 'uBgColor', type: 'color', default: [0.15, 0.15, 0.2], label: 'BG Tint' },
  ],
  textures: [
    { channel: 0, url: '/src/examples/03-post-edge-detect/noise.png', label: 'Input Texture' },
  ],
  sources: {
    webgl2: { fragment: fragmentGLSL },
  },
};

export default example;
