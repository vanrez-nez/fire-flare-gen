import * as THREE from "three";

/** Renderer layer holding the world-space gun mesh. */
export const GUN_LAYER = 2;

/**
 * Dark firing range: floor, walls and crates, target dummies downrange, a
 * player gun proxy, a centred muzzle-preview prop, and an enemy emitter at
 * 40 m for the readability acceptance test.
 */
export class RangeScene {
  readonly scene = new THREE.Scene();
  readonly gun = new THREE.Group();
  readonly muzzle = new THREE.Object3D();
  readonly enemyMuzzle = new THREE.Object3D();

  /** Strafe/sway toggle — moves the gun to expose smear/linger artifacts. */
  sway = false;

  private gunLight!: THREE.PointLight;
  private readonly gunBasePos = new THREE.Vector3(0.35, 1.45, 3);
  // Conventional right-handed FPS viewmodel stance: held low-right, close
  // enough to read at a glance, and yawed inward so the barrel converges on
  // the screen centre rather than pointing parallel to the camera plane.
  private readonly fpBasePos = new THREE.Vector3(0.34, -0.31, -0.82);
  private readonly fpBaseRotation = new THREE.Euler(0.04, 0.18, -0.08, "YXZ");
  private firstPerson = false;
  private swayTime = 0;
  private readonly muzzleWorldQuaternion = new THREE.Quaternion();

  constructor() {
    this.scene.background = new THREE.Color(0x050507);

    // Cool range lighting. The gun shares the world camera and GUN_LAYER.
    const hemi = new THREE.HemisphereLight(0x8aa0b8, 0x18191d, 0.7);
    hemi.layers.enable(GUN_LAYER);
    this.scene.add(hemi);
    const moon = new THREE.DirectionalLight(0xaebed8, 0.6);
    moon.position.set(-4, 8, 2);
    moon.layers.enable(GUN_LAYER);
    this.scene.add(moon);

    const concrete = new THREE.MeshStandardMaterial({ color: 0x2e2e33, roughness: 0.9 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x3d3529, roughness: 0.85 });
    const targetMat = new THREE.MeshStandardMaterial({ color: 0x54423a, roughness: 0.8 });

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 60), concrete);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -1, -22);
    this.scene.add(floor);

    const wallGeo = new THREE.PlaneGeometry(60, 4.5);
    const left = new THREE.Mesh(wallGeo, concrete);
    left.rotation.y = Math.PI / 2;
    left.position.set(-4, 2.25, -22);
    this.scene.add(left);
    const right = new THREE.Mesh(wallGeo, concrete);
    right.rotation.y = -Math.PI / 2;
    right.position.set(4, 2.25, -22);
    this.scene.add(right);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.5), concrete);
    back.position.set(0, 2.25, -50);
    this.scene.add(back);

    // Crates near the muzzle for scale reference.
    const crates: Array<[number, number, number, number]> = [
      [-1.6, 0.4, 1.2, 0.8],
      [1.8, 0.3, 0.4, 0.6],
      [-2.2, 0.5, -2.5, 1.0],
      [2.4, 0.35, -4, 0.7],
      [0.9, 0.25, -1.8, 0.5],
    ];
    for (const [x, y, z, s] of crates) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.8 * 2, s), crateMat);
      crate.position.set(x, y, z);
      crate.rotation.y = x * 1.7;
      this.scene.add(crate);
    }

    // Target dummies downrange.
    for (const z of [-6, -12, -20, -30]) {
      const dummy = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 1.1, 4, 12), targetMat);
      dummy.position.set(((z * 7) % 3) - 1, 1.05, z);
      this.scene.add(dummy);
    }

    // Player gun proxy, kept in world space for the single-camera inspector.
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.5, metalness: 0.6 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.16, 0.55), gunMat);
    body.layers.set(GUN_LAYER);
    this.gun.add(body);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.4, 12), gunMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.05, -0.45);
    barrel.layers.set(GUN_LAYER);
    this.gun.add(barrel);
    this.muzzle.position.set(0, 0.05, -0.66);
    this.gun.add(this.muzzle);
    this.gun.position.copy(this.gunBasePos);
    this.scene.add(this.gun);

    // Small local fill light for the world-space gun.
    this.gunLight = new THREE.PointLight(0xaabbee, 0.6, 2.5, 2);
    this.gunLight.position.set(0, 0.2, 0.3);
    this.gunLight.layers.enable(GUN_LAYER);
    this.gunLight.visible = false;
    this.gun.add(this.gunLight);

    // Compact inspection prop. Its barrel's open end is exactly the world
    // origin, matching the cone-tip anchor used by the flare system. It is
    // intentionally just a receiver box and barrel: enough silhouette to
    // judge the muzzle flash without turning this into a weapon asset.
    const previewGun = new THREE.Group();
    previewGun.name = "Muzzle Preview Gun";
    const previewMat = new THREE.MeshStandardMaterial({
      color: 0x65717b,
      roughness: 0.52,
      metalness: 0.45,
      // Keep this in the transparent render list after the flare cones. At
      // full opacity it still reads as solid, but now the gun masks the flash
      // wherever the simple proxy overlaps it on screen.
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    // A deliberately minimal gun proxy: one box directly behind one barrel.
    // The barrel's front cap stays at the shared origin used by the flare.
    const barrelLength = 0.075;
    const receiverLength = 0.085;
    const receiverHeight = 0.028;
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.045, receiverHeight, receiverLength), previewMat);
    receiver.name = "Preview Receiver";
    receiver.position.set(0, 0, barrelLength + receiverLength * 0.5);
    receiver.renderOrder = 20;
    receiver.layers.set(GUN_LAYER);
    previewGun.add(receiver);

    const barrelGeometry = new THREE.CylinderGeometry(0.009, 0.009, barrelLength, 16);
    // Bake the orientation and offset into the geometry: its forward cap is
    // exactly z=0, so the muzzle cannot drift away from the flare origin.
    barrelGeometry.rotateX(Math.PI / 2);
    barrelGeometry.translate(0, 0, barrelLength * 0.5);
    const previewBarrel = new THREE.Mesh(barrelGeometry, previewMat);
    previewBarrel.name = "Preview Barrel";
    previewBarrel.renderOrder = 20;
    previewBarrel.layers.set(GUN_LAYER);
    previewGun.add(previewBarrel);
    this.scene.add(previewGun);

    // Enemy emitter at ~40 m: a dark silhouette whose muzzle flash is the
    // only tell (3P readability acceptance test).
    const enemy = new THREE.Group();
    const enemyBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.2, 4, 12), targetMat);
    enemyBody.position.y = 1.1;
    enemy.add(enemyBody);
    const enemyGun = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.5), gunMat);
    enemyGun.position.set(0.2, 1.35, 0.2);
    enemy.add(enemyGun);
    this.enemyMuzzle.position.set(0.2, 1.35, 0.5);
    enemy.add(this.enemyMuzzle);
    enemy.position.set(-1.5, 0, -37);
    this.scene.add(enemy);
  }

  /** Parent the gun to the camera in an FPS pose, or back to the world. */
  setFirstPerson(camera: THREE.PerspectiveCamera, enabled: boolean): void {
    this.firstPerson = enabled;
    if (enabled) {
      camera.add(this.gun);
      this.gun.position.copy(this.fpBasePos);
      this.gun.rotation.copy(this.fpBaseRotation);
      if (camera.parent !== this.scene) this.scene.add(camera);
    } else {
      this.scene.add(this.gun);
      this.gun.position.copy(this.gunBasePos);
      this.gun.rotation.set(0, 0, 0);
    }
    this.gunLight.visible = enabled;
  }

  update(dt: number): void {
    const basePos = this.firstPerson ? this.fpBasePos : this.gunBasePos;
    if (!this.sway) {
      this.gun.position.copy(basePos);
      if (this.firstPerson) this.gun.rotation.copy(this.fpBaseRotation);
      else this.gun.rotation.set(0, 0, 0);
      return;
    }

    if (this.sway) {
      this.swayTime += dt;
      if (this.firstPerson) {
        // View-model bob: subtle, in camera space.
        this.gun.position.x = basePos.x + Math.sin(this.swayTime * 3.1) * 0.012;
        this.gun.position.y = basePos.y + Math.abs(Math.sin(this.swayTime * 6.2)) * 0.015;
        this.gun.rotation.z = this.fpBaseRotation.z + Math.sin(this.swayTime * 2.4) * 0.01;
      } else {
        // Aggressive strafe + bob: the stress case for attachment smear.
        this.gun.position.x = basePos.x + Math.sin(this.swayTime * 2.2) * 0.9;
        this.gun.position.y = basePos.y + Math.sin(this.swayTime * 7) * 0.04;
        this.gun.rotation.y = Math.sin(this.swayTime * 1.3) * 0.12;
      }
    }
  }

  getMuzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzle.getWorldPosition(out);
  }

  /** Player barrel is modelled along local -Z. */
  getMuzzleWorldDirection(out: THREE.Vector3): THREE.Vector3 {
    this.muzzle.getWorldQuaternion(this.muzzleWorldQuaternion);
    return out.set(0, 0, -1).applyQuaternion(this.muzzleWorldQuaternion).normalize();
  }

  getEnemyMuzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.enemyMuzzle.getWorldPosition(out);
  }

  /** The downrange enemy is modelled facing local +Z, back toward the player. */
  getEnemyMuzzleWorldDirection(out: THREE.Vector3): THREE.Vector3 {
    this.enemyMuzzle.getWorldQuaternion(this.muzzleWorldQuaternion);
    return out.set(0, 0, 1).applyQuaternion(this.muzzleWorldQuaternion).normalize();
  }
}
