import * as THREE from "three";
import { ShaderFlareTextureEffect } from "../flare-texture-factory";
import type { FlareEffectDefinition, FlareParameter } from "../flare-texture-factory";
import { NOISE_GLSL } from "../shader-chunks";

export interface WideStarParams {
  color: string;
  seed: number;
  spikes: number;
  intensity: number;
}

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uSeed;
uniform float uSpikes;
uniform float uIntensity;
uniform vec3 uColor;

#define TAU 6.28318530718
#define PI 3.14159265359
${NOISE_GLSL}

float angDiff(float a, float b) {
  return abs(mod(a - b + PI, TAU) - PI);
}

float radialField(vec2 p, float r, float a, float seed) {
  vec2 warp = vec2(fbm(p * 3.0 + seed), fbm(p * 3.0 + seed + 11.0));
  float n1 = fbm(vec2(r * 6.0, a * 8.0) + warp * 1.5 + seed * 13.0);
  float n2 = fbm(vec2(r * 6.0, (a - TAU) * 8.0) + warp * 1.5 + seed * 13.0);
  return mix(n1, n2, a / TAU + 0.5);
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  int lobes = int(floor(clamp(uSpikes, 3.0, 8.0) + 0.5));
  int dominant = int(hash1(uSeed + 77.0) * float(lobes));
  float total = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= lobes) break;
    total += 0.4 + hash1(uSeed + float(i) * 3.3);
  }
  float acc = hash1(uSeed + 51.0) * TAU;
  float field = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= lobes) break;
    float fi = float(i);
    acc += ((0.4 + hash1(uSeed + fi * 3.3)) / total) * TAU;
    float len = i == dominant ? 0.96 : mix(0.5, 0.82, hash1(uSeed + fi + 7.0));
    float width = mix(0.08, 0.16, hash1(uSeed + fi + 13.0));
    float spike = smoothstep(width * mix(2.1, 0.7, r / len), width * 0.22, angDiff(a, acc))
      * smoothstep(len, len * 0.1, r);
    field = max(field, spike * mix(0.7, 0.92, hash1(uSeed + fi + 29.0)));
  }
  field = max(field, smoothstep(0.18, 0.02, r));
  float noise = radialField(p, r, a, uSeed);
  field *= smoothstep(0.42, 0.56, field + (noise - 0.5) * 0.42);
  field = clamp(field * smoothstep(1.0, 0.8, r) * uIntensity, 0.0, 1.0);
  gl_FragColor = vec4(uColor * field, field);
}
`;

/** Wide outer-cone starburst generator. */
export class WideStarEffect extends ShaderFlareTextureEffect<WideStarParams> {
  readonly id = "wide-star";
  readonly name = "Wide Star";
  readonly params: WideStarParams = { color: "#ff5a12", seed: 1, spikes: 6, intensity: 1 };
  readonly controls: readonly FlareParameter[] = [
    { key: "color", label: "color", kind: "color" },
    { key: "seed", label: "seed", kind: "number", min: 1, max: 999, step: 1 },
    { key: "spikes", label: "spikes", kind: "number", min: 3, max: 8, step: 1 },
    { key: "intensity", label: "intensity", kind: "number", min: 0, max: 2, step: 0.05 },
  ];

  constructor() {
    super(FRAG, {
      uSeed: { value: 1 }, uSpikes: { value: 6 }, uIntensity: { value: 1 }, uColor: { value: new THREE.Color(0xffffff) },
    });
  }

  protected syncUniforms(): void {
    this.material.uniforms.uSeed.value = this.params.seed;
    this.material.uniforms.uSpikes.value = this.params.spikes;
    this.material.uniforms.uIntensity.value = this.params.intensity;
    this.material.uniforms.uColor.value.set(this.params.color);
  }
}

export const WIDE_STAR_EFFECT: FlareEffectDefinition = {
  id: "wide-star",
  name: "Wide Star",
  create: () => new WideStarEffect(),
};
