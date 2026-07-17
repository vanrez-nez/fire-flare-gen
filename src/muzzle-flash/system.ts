import * as THREE from "three";
import { FLAME_1_EFFECT } from "./effects/flame-1";
import { WIDE_STAR_EFFECT } from "./effects/wide-star";
import { FlashCones } from "./flash-cones";
import { FlareTextureFactory } from "./flare-texture-factory";
import type { FlareTextureEffect, FlareTextureResolution } from "./flare-texture-factory";

export const FX_LAYER = 1;
/** Helpers and debug outlines render after bloom on their own scene layer. */
export const DEBUG_LAYER = 3;

export interface FireOptions {
  muzzle: THREE.Vector3;
  direction: THREE.Vector3;
  time: number;
}

/** Drives independent Outer/Inner effect slots through a shot frame timeline. */
export class MuzzleFlashSystem {
  readonly textureFactory = new FlareTextureFactory([WIDE_STAR_EFFECT, FLAME_1_EFFECT]);
  readonly outerSlot = this.textureFactory.createSlot(WIDE_STAR_EFFECT.id);
  readonly innerSlot = this.textureFactory.createSlot(FLAME_1_EFFECT.id);
  readonly cones: FlashCones;

  flashLife = 0.05;
  framesPerShot = 4;
  /** Zero-based frame index pinned for every shot, or -1 for normal playback. */
  lockedFrame = -1;
  lastBakeMs = 0;

  private shotStart = -Infinity;
  private shotSeed = 0;
  private displayedFrame = -1;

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
    this.displayedFrame = -1;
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
    this.applyFrame(this.getFrame(0));
  }

  /** Pin a zero-based frame and hold it visibly after a shot, or pass -1 to resume playback. */
  setLockedFrame(frame: number): void {
    this.lockedFrame = frame;
    if (Number.isFinite(this.shotStart)) this.displayedFrame = -1;
  }

  update(time: number): void {
    const relative = (time - this.shotStart) / this.flashLife;
    const holdingFrame = this.lockedFrame >= 0 && Number.isFinite(this.shotStart);
    if ((relative >= 0 && relative < 1) || holdingFrame) {
      const frame = this.getFrame(Math.min(this.framesPerShot - 1, Math.floor(relative * this.framesPerShot)));
      if (frame !== this.displayedFrame) this.applyFrame(frame);
    }
    this.cones.update(time, this.flashLife, holdingFrame);
  }

  dispose(): void {
    this.scene.remove(this.cones.group);
    this.cones.dispose();
    this.outerSlot.dispose();
    this.innerSlot.dispose();
  }

  private applyFrame(frame: number): void {
    this.displayedFrame = frame;
    const outer = this.outerSlot.sample(frame, this.framesPerShot, this.shotSeed + 0.13);
    const inner = this.innerSlot.sample(frame, this.framesPerShot, this.shotSeed + 0.67);
    this.cones.setFrame(outer.texture, inner.texture, outer.spin, inner.spin);
  }

  private getFrame(animatedFrame: number): number {
    return this.lockedFrame >= 0
      ? Math.min(this.framesPerShot - 1, this.lockedFrame)
      : animatedFrame;
  }
}
