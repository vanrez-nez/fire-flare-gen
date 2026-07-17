import * as THREE from "three";
import type { FlareTextureEffect } from "./flare-texture-factory";

/**
 * A retained preview grid for every texture effect registered with the
 * factory. Adding a new generator never evicts earlier test textures.
 */
export class FlareCatalogView {
  visible = false;

  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly cards: THREE.Group[] = [];

  constructor(effects: readonly FlareTextureEffect[]) {
    this.setEffects(effects);
  }

  setEffects(effects: readonly FlareTextureEffect[]): void {
    this.clearCards();
    if (effects.length === 0) return;

    const columns = Math.ceil(Math.sqrt(effects.length));
    const rows = Math.ceil(effects.length / columns);
    const padding = 0.06;
    const cellWidth = 2 / columns;
    const cellHeight = 2 / rows;
    const size = Math.min(cellWidth, cellHeight) - padding;

    effects.forEach((effect, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const card = new THREE.Group();
      card.position.set(
        -1 + cellWidth * (column + 0.5),
        1 - cellHeight * (row + 0.5),
        0,
      );

      const background = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({ color: 0x0d0d11, toneMapped: false }),
      );
      background.position.z = -0.01;
      const flare = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({
          map: effect.texture,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      card.add(background, flare);
      this.cards.push(card);
      this.scene.add(card);
    });
  }

  render(renderer: THREE.WebGLRenderer, width: number, height: number): void {
    if (!this.visible || this.cards.length === 0) return;
    const size = Math.min(440, Math.floor(Math.min(width, height) * 0.55));
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.setViewport(10, 10, size, size);
    renderer.setScissor(10, 10, size, size);
    renderer.setScissorTest(true);
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.autoClear = oldAutoClear;
  }

  dispose(): void {
    this.clearCards();
  }

  private clearCards(): void {
    for (const card of this.cards) {
      card.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        (object.material as THREE.Material).dispose();
      });
      this.scene.remove(card);
    }
    this.cards.length = 0;
  }
}
