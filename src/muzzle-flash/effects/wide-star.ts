import * as THREE from "three";
import { ShaderFlareTextureEffect } from "../flare-texture-factory";
import type { FlareEffectDefinition, FlareParameter } from "../flare-texture-factory";
import { NOISE_GLSL } from "../shader-chunks";

export interface StarParams {
  color: string;
  seed: number;
  starCount: 3 | 4 | 5;
  variation: number;
  intensity: number;
}

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uSeed;
uniform float uPeakCount;
uniform float uVariation;
uniform float uIntensity;
uniform vec3 uColor;

#define TAU 6.28318530718
${NOISE_GLSL}

float taperedPeak(
  vec2 p,
  vec2 direction,
  float length,
  float widthScale,
  float energy,
  float seed,
  out float hotCore
) {
  vec2 perpendicular = vec2(-direction.y, direction.x);
  float along = dot(p, direction);
  float rawAcross = dot(p, perpendicular);
  float progress = clamp(along / length, 0.0, 1.0);

  // Drive the noise along the peak direction. This pulls the edge into flame
  // tongues instead of merely roughening a geometric triangle.
  float flow = fbm(vec2(along * 10.0 - seed * 4.7, rawAcross * 17.0 + seed * 8.3));
  float flicker = fbm(vec2(along * 31.0 - seed * 12.1, rawAcross * 37.0 + seed * 3.9));
  float across = abs(rawAcross + (flow - 0.5) * mix(0.11, 0.008, progress)
    + (flicker - 0.5) * mix(0.038, 0.003, progress));

  // A broad root narrows to a broken, noisy flame tip.
  float coarse = fbm(p * 5.0 + vec2(seed * 3.1, seed * 7.7));
  float detail = fbm(p * 19.0 + vec2(seed * 13.7, seed * 5.3));
  float halfWidth = mix(0.25, 0.009, pow(progress, 0.72));
  halfWidth *= (0.72 + coarse * 0.62) * widthScale;
  float raggedLength = length * mix(0.74, 1.02, flow);
  float forward = smoothstep(-0.08, 0.04, along)
    * (1.0 - smoothstep(raggedLength * 0.84, raggedLength + 0.025, along));
  float body = (1.0 - smoothstep(halfWidth, halfWidth * 1.55, across)) * forward;
  body *= (smoothstep(0.18, 0.86, detail) * 0.82 + 0.18) * energy;

  float innerWidth = halfWidth * (0.25 + 0.15 * coarse);
  hotCore = (1.0 - smoothstep(innerWidth, innerWidth * 2.0, across))
    * forward * (0.66 + detail * 0.54) * energy;
  return body;
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  int peaks = int(floor(clamp(uPeakCount, 3.0, 5.0) + 0.5));
  float field = 0.0;
  float innerField = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= peaks) break;
    float fi = float(i);
    float spacing = TAU / float(peaks);
    float angleJitter = (hash1(uSeed + fi * 17.31 + 2.7) - 0.5)
      * spacing * 0.52 * uVariation;
    // Four points begin diagonally, then each generation breaks that symmetry.
    float angle = 0.78539816339 + fi * spacing + angleJitter;
    vec2 direction = vec2(cos(angle), sin(angle));
    float randomLength = mix(0.56, 1.04, hash1(uSeed + fi * 9.17));
    float length = 0.90 * mix(1.0, randomLength, uVariation);
    float randomWidth = mix(0.58, 1.48, hash1(uSeed + fi * 5.83 + 31.0));
    float widthScale = mix(1.0, randomWidth, uVariation);
    float randomEnergy = mix(0.55, 1.18, hash1(uSeed + fi * 13.47 + 71.0));
    float energy = mix(1.0, randomEnergy, uVariation);
    float peakCore = 0.0;
    field = max(field, taperedPeak(
      p,
      direction,
      length,
      widthScale,
      energy,
      uSeed + fi * 2.71,
      peakCore
    ));
    innerField = max(innerField, peakCore);
  }

  float centreNoise = fbm(p * 12.0 + uSeed * 5.0);
  float core = 1.0 - smoothstep(0.18, 0.48, r + (centreNoise - 0.5) * 0.10);
  float halo = 1.0 - smoothstep(0.16, 0.42, r + (centreNoise - 0.5) * 0.16);
  float flame = max(field, core);
  float edgeEmbers = fbm(p * 30.0 + uSeed * 17.0);
  // Keep the perimeter light and transparent. Energy builds aggressively at
  // the core, where additive blending should carry the flash.
  float alpha = clamp(
    field * (0.18 + edgeEmbers * 0.36)
      + core * 0.70
      + innerField * 0.24
      + halo * 0.035,
    0.0,
    1.0
  );

  vec3 ember = uColor * (0.08 + field * 0.40);
  vec3 fire = mix(ember, vec3(1.0, 0.18, 0.008), smoothstep(0.14, 0.56, flame));
  float hot = clamp(core * 0.96 + innerField * 0.68, 0.0, 1.0);
  fire = mix(fire, vec3(2.4, 1.15, 0.32), hot);
  // Match Flame 1's alpha-weighted output: weak ember pixels fall away while
  // the white-hot middle retains enough energy for additive bloom.
  gl_FragColor = vec4(fire * alpha * uIntensity, alpha);
}
`;

/** Configurable outer-cone starburst generator. */
export class WideStarEffect extends ShaderFlareTextureEffect<StarParams> {
  readonly id = "wide-star";
  readonly name = "Wide Star";
  readonly params: StarParams = { color: "#ff5a12", seed: 1, starCount: 4, variation: 0.75, intensity: 1 };
  readonly controls: readonly FlareParameter[] = [
    { key: "color", label: "color", kind: "color" },
    { key: "seed", label: "generation seed", kind: "number", min: 1, max: 999, step: 1 },
    { key: "starCount", label: "star points", kind: "number", options: { "3 Star": 3, "4 Star": 4, "5 Star": 5 } },
    { key: "variation", label: "point variation", kind: "number", min: 0, max: 1, step: 0.01 },
    { key: "intensity", label: "intensity", kind: "number", min: 0, max: 2, step: 0.05 },
  ];

  constructor() {
    super(FRAG, {
      uSeed: { value: 1 }, uPeakCount: { value: 4 }, uVariation: { value: 0.75 },
      uIntensity: { value: 1 }, uColor: { value: new THREE.Color(0xffffff) },
    });
  }

  protected syncUniforms(): void {
    this.material.uniforms.uSeed.value = this.params.seed;
    this.material.uniforms.uPeakCount.value = this.params.starCount;
    this.material.uniforms.uVariation.value = this.params.variation;
    this.material.uniforms.uIntensity.value = this.params.intensity;
    this.material.uniforms.uColor.value.set(this.params.color);
  }
}

export const WIDE_STAR_EFFECT: FlareEffectDefinition = {
  id: "wide-star",
  name: "Wide Star",
  create: () => new WideStarEffect(),
};
