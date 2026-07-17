import * as THREE from "three";
import { ShaderFlareTextureEffect } from "../flare-texture-factory";
import type { FlareEffectDefinition, FlareFrameSchema, FlareParameter } from "../flare-texture-factory";

export interface Flame1Params {
  color: string;
  time: number;
  intensity: number;
  cropWidth: number;
  cropHeight: number;
  tipFadeStart: number;
  tipNoise: number;
}

// The rightmost (strength-six) final flame from the supplied IQ tutorial.
const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uIntensity;
uniform float uCropWidth;
uniform float uCropHeight;
uniform float uTipFadeStart;
uniform float uTipNoise;
uniform vec3 uColor;

vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float noise(vec2 p) {
  const float K1 = 0.366025404;
  const float K2 = 0.211324865;
  vec2 i = floor(p + (p.x + p.y) * K1);
  vec2 a = p - i + (i.x + i.y) * K2;
  vec2 o = a.x > a.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 b = a - o + K2;
  vec2 c = a - 1.0 + 2.0 * K2;
  vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
  vec3 n = h * h * h * h * vec3(dot(a, hash(i)), dot(b, hash(i + o)), dot(c, hash(i + 1.0)));
  return dot(n, vec3(70.0));
}
float fbm(vec2 uv) {
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  float f = 0.5 * noise(uv); uv = m * uv;
  f += 0.25 * noise(uv); uv = m * uv;
  f += 0.125 * noise(uv); uv = m * uv;
  f += 0.0625 * noise(uv);
  return 0.5 + 0.5 * f;
}
void main() {
  const float strength = 6.0;
  // The tutorial's final stage uses only the lower centre of its source
  // canvas. Crop its procedural domain before rendering so the output map's
  // pixels cover the flame, instead of preserving empty source space.
  vec2 uv = vec2(
    0.5 + (vUv.x - 0.5) * uCropWidth,
    vUv.y * uCropHeight
  );
  // Keep the tutorial's q.y *= 2.0 step: omitting it clips the flame body.
  vec2 q = vec2(uv.x - 0.5, uv.y * 2.0 - 0.25);
  float flow = max(3.0, 1.25 * strength) * uTime;
  float n = fbm(strength * q - vec2(0.0, flow));
  float c = 1.0 - 16.0 * pow(max(0.0, length(q * vec2(1.8 + q.y * 1.5, 0.75)) - n * max(0.0, q.y + 0.25)), 1.2);
  float c1 = clamp(n * c * (1.5 - pow(2.5 * uv.y, 4.0)), 0.0, 1.0);
  vec3 flame = vec3(1.5 * c1, 1.5 * c1 * c1 * c1, pow(c1, 6.0));
  float alpha = clamp(c * (1.0 - pow(uv.y, 3.0)), 0.0, 1.0);
  // Erode the top before the tutorial field reaches its hard clamp. The
  // displaced threshold breaks the silhouette into noisy flame tongues.
  float tipField = fbm(vec2(vUv.x * 9.0, vUv.y * 7.0 + uTime * 0.35));
  float noisyHeight = vUv.y + (tipField - 0.5) * uTipNoise;
  float tipMask = 1.0 - smoothstep(uTipFadeStart, 1.0, noisyHeight);
  flame *= tipMask;
  alpha *= tipMask;
  flame *= alpha * uIntensity;
  gl_FragColor = vec4(flame * uColor, alpha);
}
`;

/** Inner-cone tutorial flame effect. */
export class Flame1Effect extends ShaderFlareTextureEffect<Flame1Params> {
  readonly id = "flame-1";
  readonly name = "Flame 1";
  readonly params: Flame1Params = {
    color: "#ffffff", time: 0, intensity: 1, cropWidth: 0.55, cropHeight: 0.5,
    tipFadeStart: 0.62, tipNoise: 0.5,
  };
  readonly controls: readonly FlareParameter[] = [
    { key: "cropWidth", label: "source width", kind: "number", min: 0.2, max: 1, step: 0.01 },
    { key: "cropHeight", label: "source height", kind: "number", min: 0.2, max: 1, step: 0.01 },
    { key: "tipFadeStart", label: "tip fade start", kind: "number", min: 0.3, max: 0.95, step: 0.01 },
    { key: "tipNoise", label: "tip noise", kind: "number", min: 0, max: 0.5, step: 0.01 },
  ];

  constructor() {
    super(FRAG, {
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uCropWidth: { value: 0.55 },
      uCropHeight: { value: 0.5 },
      uTipFadeStart: { value: 0.62 },
      uTipNoise: { value: 0.5 },
      uColor: { value: new THREE.Color(0xffffff) },
    });
  }

  protected syncUniforms(): void {
    this.material.uniforms.uTime.value = this.params.time;
    this.material.uniforms.uIntensity.value = this.params.intensity;
    this.material.uniforms.uCropWidth.value = this.params.cropWidth;
    this.material.uniforms.uCropHeight.value = this.params.cropHeight;
    this.material.uniforms.uTipFadeStart.value = this.params.tipFadeStart;
    this.material.uniforms.uTipNoise.value = this.params.tipNoise;
    this.material.uniforms.uColor.value.set(this.params.color);
  }
}

const FLAME_1_FRAME_SCHEMA: FlareFrameSchema = {
  mode: "sequence",
  controls: [
    { key: "time", label: "flow time", kind: "number", min: 0, max: 4, step: 0.01 },
    { key: "color", label: "color", kind: "color" },
    { key: "intensity", label: "intensity", kind: "number", min: 0, max: 2, step: 0.05 },
    { key: "angle", label: "cone angle", kind: "number", min: 5, max: 120, step: 1 },
    { key: "length", label: "cone length (m)", kind: "number", min: 0.02, max: 1, step: 0.01 },
  ],
  createState: (effect) => {
    const params = effect.params as Flame1Params;
    return { time: params.time, color: params.color, intensity: params.intensity, angle: 22, length: 0.38 };
  },
  createInitialFrames: (effect) => {
    const base = FLAME_1_FRAME_SCHEMA.createState(effect);
    return [
      { state: { ...base, time: 0, color: "#ffffff", intensity: 1, angle: 11, length: 1 }, enabled: true },
      { state: { ...base, time: 0.25, color: "#ffffff", intensity: 1, angle: 5, length: 0.82 }, enabled: true },
      { state: { ...base, time: 0.5, color: "#ffffff", intensity: 1, angle: 22, length: 0.38 }, enabled: false },
      { state: { ...base, time: 0.75, color: "#ff3600", intensity: 1, angle: 22, length: 0.38 }, enabled: false },
    ];
  },
  apply: (effect, frame) => {
    const params = effect.params as Flame1Params;
    if (typeof frame.time === "number") params.time = frame.time;
    if (typeof frame.color === "string") params.color = frame.color;
    if (typeof frame.intensity === "number") params.intensity = frame.intensity;
  },
  resolvePresentation: (frame) => ({
    cone: {
      angle: typeof frame.angle === "number" ? frame.angle : undefined,
      length: typeof frame.length === "number" ? frame.length : undefined,
    },
  }),
};

export const FLAME_1_EFFECT: FlareEffectDefinition = {
  id: "flame-1",
  name: "Flame 1",
  create: () => new Flame1Effect(),
  frameSchema: FLAME_1_FRAME_SCHEMA,
};
