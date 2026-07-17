// Hash / value-noise primitives shared by the colored flare bake shaders.
export const HASH_GLSL = /* glsl */ `
float hash1(float n) {
  return fract(sin(n * 127.1) * 43758.5453123);
}

float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash2(i);
  float b = hash2(i + vec2(1.0, 0.0));
  float c = hash2(i + vec2(0.0, 1.0));
  float d = hash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

// Full toolbox for the bake shader (hash/vnoise plus fbm).
export const NOISE_GLSL = /* glsl */ `
${HASH_GLSL}
float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = p * 2.13 + vec2(17.3, 9.1);
    amp *= 0.5;
  }
  return v;
}
`;
