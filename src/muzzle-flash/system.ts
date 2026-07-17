import * as THREE from "three";
import { FLAME_1_EFFECT } from "./effects/flame-1";
import { WIDE_STAR_EFFECT } from "./effects/wide-star";
import { FlashCones } from "./flash-cones";
import { FlareTextureFactory } from "./flare-texture-factory";
import type { FlareFrameSample, FlareFrameSelection, FlareTextureEffect, FlareTextureResolution } from "./flare-texture-factory";

export const FX_LAYER = 1;
/** Helpers and debug outlines render after bloom on their own scene layer. */
export const DEBUG_LAYER = 3;
const SHOT_DURATION = 0.05;

export interface FireOptions {
  muzzle: THREE.Vector3;
  direction: THREE.Vector3;
  time: number;
}

/** Drives independent Outer/Inner effect slots through a frame timeline. */
export class MuzzleFlashSystem {
  readonly textureFactory = new FlareTextureFactory([WIDE_STAR_EFFECT, FLAME_1_EFFECT]);
  readonly outerSlot = this.textureFactory.createSlot(WIDE_STAR_EFFECT.id);
  readonly innerSlot = this.textureFactory.createSlot(FLAME_1_EFFECT.id);
  readonly cones: FlashCones;

  framesPerShot = 4;
  /** Zero-based frame index pinned for every shot, or -1 for normal playback. */
  lockedFrame = -1;
  lastBakeMs = 0;

  private shotStart = -Infinity;
  private shotSeed = 0;
  private displayedFrame = -1;
  private outerSelection: FlareFrameSelection | null = null;
  private innerSelection: FlareFrameSelection | null = null;

  constructor(private readonly scene: THREE.Scene, renderer: THREE.WebGLRenderer, textureResolution: FlareTextureResolution) {
    this.cones = new FlashCones(FX_LAYER, DEBUG_LAYER);
    this.rebake(renderer, textureResolution);
    this.scene.add(this.cones.group);
  }

  rebake(renderer: THREE.WebGLRenderer, textureResolution: FlareTextureResolution): void {
    const start = performance.now();
    this.outerSlot.bake(renderer, textureResolution);
    this.innerSlot.bake(renderer, textureResolution);
    this.lastBakeMs = performance.now() - start;
    this.replayDisplayedFrame();
  }

  get catalogEffects(): readonly FlareTextureEffect[] {
    return [...this.outerSlot.catalogEffects, ...this.innerSlot.catalogEffects];
  }

  fire(opts: FireOptions): void {
    const time = opts.time - 0.008;
    this.shotStart = time;
    this.shotSeed = Math.random();
    this.displayedFrame = -1;
    this.outerSlot.beginShot(this.shotSeed + 0.17);
    this.innerSlot.beginShot(this.shotSeed + 0.71);
    this.cones.trigger(time, opts.muzzle, opts.direction);
    // Frame selection is deferred to update(), immediately before rendering.
    // Multiple fire requests in one browser tick therefore consume one frame.
  }

  /** Pin a zero-based frame and hold it visibly after a shot, or pass -1 to resume playback. */
  setLockedFrame(frame: number): void {
    this.lockedFrame = frame;
    if (Number.isFinite(this.shotStart)) this.displayedFrame = -1;
  }

  setFramesPerShot(count: number): void {
    this.framesPerShot = Math.max(1, Math.floor(count));
    this.lockedFrame = this.lockedFrame >= 0
      ? Math.min(this.lockedFrame, this.framesPerShot - 1)
      : -1;
  }

  update(time: number): void {
    const relative = (time - this.shotStart) / SHOT_DURATION;
    const holdingFrame = this.lockedFrame >= 0 && Number.isFinite(this.shotStart);
    if ((relative >= 0 && relative < 1) || holdingFrame) {
      const frame = this.getFrame(Math.min(this.framesPerShot - 1, Math.floor(relative * this.framesPerShot)));
      if (frame !== this.displayedFrame) this.applyFrame(frame);
    }
    this.cones.update(time, SHOT_DURATION, holdingFrame);
  }

  dispose(): void {
    this.scene.remove(this.cones.group);
    this.cones.dispose();
    this.outerSlot.dispose();
    this.innerSlot.dispose();
  }

  private applyFrame(frame: number): void {
    this.displayedFrame = frame;
    const outer = this.outerSlot.sampleNext(frame, this.framesPerShot, this.shotSeed + 0.13);
    const inner = this.innerSlot.sampleNext(frame, this.framesPerShot, this.shotSeed + 0.67);
    this.outerSelection = outer.selection;
    this.innerSelection = inner.selection;
    this.applyFramePresentation("wide", outer);
    this.applyFramePresentation("inner", inner);
    this.cones.setFrame(outer.texture, inner.texture, outer.spin, inner.spin);
  }

  private replayDisplayedFrame(): void {
    if (!this.outerSelection || !this.innerSelection) return;
    const outer = this.outerSlot.replay(this.outerSelection);
    const inner = this.innerSlot.replay(this.innerSelection);
    this.outerSelection = outer.selection;
    this.innerSelection = inner.selection;
    this.applyFramePresentation("wide", outer);
    this.applyFramePresentation("inner", inner);
    this.cones.setFrame(outer.texture, inner.texture, outer.spin, inner.spin);
  }

  private applyFramePresentation(kind: "wide" | "inner", sample: FlareFrameSample): void {
    const cone = sample.selection.presentation?.cone;
    if (!cone) return;
    const shape = this.cones[kind];
    this.cones.setShape(kind, cone.angle ?? shape.angle, cone.length ?? shape.length);
  }

  private getFrame(animatedFrame: number): number {
    return this.lockedFrame >= 0
      ? Math.min(this.framesPerShot - 1, this.lockedFrame)
      : animatedFrame;
  }
}
