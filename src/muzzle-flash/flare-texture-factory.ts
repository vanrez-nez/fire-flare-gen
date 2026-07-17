import * as THREE from "three";

export type FlareTextureResolution = 64 | 128 | 256 | 512;
export type FlareParameterKind = "number" | "color" | "boolean";
export type FlareAnimationMode = "sequence" | "random" | "rotate";
export type FlareParameterValues = Record<string, string | number | boolean>;
export type FlareFrameState = Record<string, string | number | boolean>;

/** Authored frame state plus its runtime inclusion flag. */
export interface FlareFrameLayerState {
  state: FlareFrameState;
  enabled: boolean;
}

/** Declarative UI metadata shared by global effect and per-frame controls. */
export interface FlareParameter {
  key: string;
  label: string;
  kind: FlareParameterKind;
  min?: number;
  max?: number;
  step?: number;
  /** Optional named choices for a number/string/boolean parameter. */
  options?: Record<string, string | number | boolean>;
}

export interface FlareTextureEffect<P extends object = object> {
  readonly id: string;
  readonly name: string;
  readonly texture: THREE.Texture;
  readonly params: P;
  readonly controls: readonly FlareParameter[];
  readonly resolution: FlareTextureResolution;
  bake(renderer: THREE.WebGLRenderer, resolution: FlareTextureResolution): void;
  dispose(): void;
}

/** Optional frame-specific behavior declared by an effect, not by the UI. */
export interface FlareFrameSchema {
  readonly mode: Exclude<FlareAnimationMode, "rotate">;
  readonly controls: readonly FlareParameter[];
  createState(effect: FlareTextureEffect): FlareFrameState;
  /** Optional authored starting sequence; absent schemas begin with one state. */
  createInitialStates?(effect: FlareTextureEffect): FlareFrameState[];
  /** Optional starting layers including disabled-but-editable authored frames. */
  createInitialFrames?(effect: FlareTextureEffect): FlareFrameLayerState[];
  apply(effect: FlareTextureEffect, state: FlareFrameState): void;
  /** Optional non-texture output for the runtime frame engine. */
  resolvePresentation?(state: FlareFrameState): FlareFramePresentation | undefined;
}

/** Generic geometry data an effect frame can hand to its runtime presenter. */
export interface FlareFramePresentation {
  cone?: {
    angle?: number;
    length?: number;
  };
}

/** The generic factory contract every selectable flare shader implements. */
export interface FlareEffectDefinition {
  readonly id: string;
  readonly name: string;
  create(): FlareTextureEffect;
  readonly frameSchema?: FlareFrameSchema;
}

export interface FlareFrameSample {
  texture: THREE.Texture;
  spin: number;
  selection: FlareFrameSelection;
}

/** A resolved runtime frame that can be replayed after a rebake without advancing. */
export interface FlareFrameSelection {
  effectId: string;
  /** Baked frame index, or -1 when the effect uses its base texture. */
  bakedFrameIndex: number;
  /** Local index within the current shot. */
  shotFrame: number;
  spin: number;
  presentation?: FlareFramePresentation;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Shared render-target ownership for a single procedural flare effect. */
export abstract class ShaderFlareTextureEffect<P extends object> implements FlareTextureEffect<P> {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly params: P;
  abstract readonly controls: readonly FlareParameter[];
  readonly texture: THREE.Texture;
  resolution: FlareTextureResolution = 256;

  protected readonly material: THREE.ShaderMaterial;
  private readonly target = this.makeTarget(this.resolution);
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();

  protected constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
    this.texture = this.target.texture;
    this.material = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(
      new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3,
    ));
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  bake(renderer: THREE.WebGLRenderer, resolution: FlareTextureResolution): void {
    if (resolution !== this.resolution) {
      this.resolution = resolution;
      this.target.setSize(resolution, resolution);
    }
    this.syncUniforms();
    const previousTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previousTarget);
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }

  protected abstract syncUniforms(): void;

  private makeTarget(resolution: FlareTextureResolution): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(resolution, resolution, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: true,
      depthBuffer: false,
      stencilBuffer: false,
    });
  }
}

type SlotState = {
  effect: FlareTextureEffect;
  frameLayers: FlareFrameLayerState[];
  /** Enabled authored states aligned one-to-one with frameEffects. */
  activeFrames: FlareFrameState[];
  frameEffects: FlareTextureEffect[];
  /** Next sequence layer to consume; retained independently for every effect. */
  sequenceCursor: number;
};

/**
 * An independent Outer/Inner effect selection. It keeps state per effect id,
 * so a tab can restore a previous selection without sharing its tuning.
 */
export class FlareEffectSlot {
  private readonly states = new Map<string, SlotState>();
  private activeId: string;
  private phase = 0;

  constructor(private readonly factory: FlareTextureFactory, initialId: string) {
    this.activeId = initialId;
    this.getState(initialId);
  }

  get definition(): FlareEffectDefinition {
    return this.factory.getDefinition(this.activeId);
  }

  get effect(): FlareTextureEffect {
    return this.getState(this.activeId).effect;
  }

  get frames(): FlareFrameState[] {
    return this.getState(this.activeId).frameLayers.map((frame) => frame.state);
  }

  get frameLayers(): FlareFrameLayerState[] {
    return this.getState(this.activeId).frameLayers;
  }

  get supportsFrames(): boolean {
    return this.definition.frameSchema !== undefined;
  }

  select(id: string): void {
    this.factory.getDefinition(id);
    this.activeId = id;
  }

  setFrames(frames: FlareFrameState[]): void {
    const state = this.getState(this.activeId);
    state.frameLayers = frames.map((frame) => ({ state: frame, enabled: true }));
  }

  setFrameLayers(frames: FlareFrameLayerState[]): void {
    const state = this.getState(this.activeId);
    state.frameLayers = frames;
  }

  bake(renderer: THREE.WebGLRenderer, resolution: FlareTextureResolution): void {
    for (const state of this.states.values()) this.bakeState(state, renderer, resolution);
  }

  beginShot(seed: number): void {
    this.phase = fract(seed * 0.754877666) * Math.PI * 2;
  }

  /**
   * Resolve and consume the next frame for the active effect. Only the render
   * engine calls this, so a shot that never reaches rendering consumes nothing.
   */
  sampleNext(frameIndex: number, framesPerShot: number, shotSeed: number): FlareFrameSample {
    const state = this.getState(this.activeId);
    const schema = this.definition.frameSchema;
    // `phase` is seeded once per shot. Keep the result in the selection so a
    // locked frame or a post-bake replay keeps the orientation it was shown.
    const spin = this.phase + (frameIndex / Math.max(framesPerShot, 1)) * Math.PI * 2;
    if (!schema || state.frameEffects.length === 0) {
      return {
        texture: state.effect.texture,
        spin,
        selection: {
          effectId: this.activeId,
          bakedFrameIndex: -1,
          shotFrame: frameIndex,
          spin,
        },
      };
    }

    const index = schema.mode === "sequence"
      ? this.consumeSequenceFrame(state)
      : Math.floor(fract(shotSeed * 12.9898 + frameIndex * 78.233) * state.frameEffects.length);
    const presentation = schema.resolvePresentation?.(state.activeFrames[index]);
    return {
      texture: state.frameEffects[index].texture,
      spin,
      selection: {
        effectId: this.activeId,
        bakedFrameIndex: index,
        shotFrame: frameIndex,
        spin,
        presentation,
      },
    };
  }

  /** Rebind a previously displayed frame after textures are rebaked. */
  replay(selection: FlareFrameSelection): FlareFrameSample {
    const state = this.getState(selection.effectId);
    const count = state.frameEffects.length;
    const index = selection.bakedFrameIndex >= 0 && count > 0
      ? selection.bakedFrameIndex % count
      : -1;
    return {
      texture: index >= 0 ? state.frameEffects[index].texture : state.effect.texture,
      spin: selection.spin,
      selection: { ...selection, bakedFrameIndex: index },
    };
  }

  get catalogEffects(): readonly FlareTextureEffect[] {
    return Array.from(this.states.values()).flatMap((state) => [state.effect, ...state.frameEffects]);
  }

  dispose(): void {
    for (const state of this.states.values()) this.disposeState(state);
    this.states.clear();
  }

  private getState(id: string): SlotState {
    const existing = this.states.get(id);
    if (existing) return existing;
    const definition = this.factory.getDefinition(id);
    const effect = definition.create();
    const schema = definition.frameSchema;
    const frameLayers = schema
      ? schema.createInitialFrames?.(effect)
        ?? (schema.createInitialStates?.(effect) ?? [schema.createState(effect)])
          .map((state) => ({ state, enabled: true }))
      : [];
    const state = { effect, frameLayers, activeFrames: [], frameEffects: [], sequenceCursor: 0 };
    this.states.set(id, state);
    return state;
  }

  private bakeState(state: SlotState, renderer: THREE.WebGLRenderer, resolution: FlareTextureResolution): void {
    state.effect.bake(renderer, resolution);
    for (const frameEffect of state.frameEffects) frameEffect.dispose();
    state.frameEffects.length = 0;

    const definition = this.factory.getDefinition(state.effect.id);
    const schema = definition.frameSchema;
    if (!schema) return;
    state.activeFrames.length = 0;
    for (const { state: frame, enabled } of state.frameLayers) {
      if (!enabled) continue;
      const frameEffect = definition.create();
      Object.assign(frameEffect.params, state.effect.params);
      schema.apply(frameEffect, frame);
      frameEffect.bake(renderer, resolution);
      state.activeFrames.push(frame);
      state.frameEffects.push(frameEffect);
    }
    state.sequenceCursor = normalizeCursor(state.sequenceCursor, state.frameEffects.length);
  }

  private consumeSequenceFrame(state: SlotState): number {
    const index = normalizeCursor(state.sequenceCursor, state.frameEffects.length);
    state.sequenceCursor = (index + 1) % state.frameEffects.length;
    return index;
  }

  private disposeState(state: SlotState): void {
    state.effect.dispose();
    for (const frameEffect of state.frameEffects) frameEffect.dispose();
  }
}

/** Registry of generic effect definitions and creator of independent slots. */
export class FlareTextureFactory {
  private readonly definitions = new Map<string, FlareEffectDefinition>();
  lastBakeMs = 0;

  constructor(definitions: readonly FlareEffectDefinition[]) {
    for (const definition of definitions) {
      if (this.definitions.has(definition.id)) throw new Error(`Duplicate flare effect "${definition.id}".`);
      this.definitions.set(definition.id, definition);
    }
  }

  get availableEffects(): readonly FlareEffectDefinition[] {
    return Array.from(this.definitions.values());
  }

  getDefinition(id: string): FlareEffectDefinition {
    const definition = this.definitions.get(id);
    if (!definition) throw new Error(`Unknown flare effect "${id}".`);
    return definition;
  }

  createSlot(initialId: string): FlareEffectSlot {
    return new FlareEffectSlot(this, initialId);
  }
}

function fract(value: number): number {
  return value - Math.floor(value);
}

function normalizeCursor(cursor: number, count: number): number {
  return count > 0 ? ((cursor % count) + count) % count : 0;
}
