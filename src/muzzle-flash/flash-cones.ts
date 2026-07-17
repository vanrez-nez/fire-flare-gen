import * as THREE from "three";

export interface ConeShape {
  /** Full opening angle in degrees. */
  angle: number;
  /** Distance from the muzzle tip to the cone's open end, in metres. */
  length: number;
  /** Softened inverse-square attenuation coefficient from tip to rim. */
  lightDecay: number;
  /** Camera-facing silhouette softness from 0 (off) to 1. */
  viewEdgeFade: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const CONE_RADIAL_SEGMENTS = 32;
const CONE_HEIGHT_SEGMENTS = 1;

/**
 * Two short-lived, muzzle-oriented cones used to evaluate a geometric flash
 * silhouette alongside the baked billboard. The wide cone supplies the broad
 * blast read; the inner one supplies the hot forward core.
 */
export class FlashCones {
  readonly group = new THREE.Group();
  readonly wide: ConeShape = { angle: 58, length: 0.09, lightDecay: 4, viewEdgeFade: 1 };
  readonly inner: ConeShape = { angle: 22, length: 0.38, lightDecay: 2, viewEdgeFade: 1 };

  // Color is baked into each RGBA map; material color stays neutral.
  private readonly wideDecayUniform: THREE.IUniform<number> = { value: this.wide.lightDecay };
  private readonly innerDecayUniform: THREE.IUniform<number> = { value: this.inner.lightDecay };
  private readonly wideViewEdgeUniform: THREE.IUniform<number> = { value: this.wide.viewEdgeFade };
  private readonly innerViewEdgeUniform: THREE.IUniform<number> = { value: this.inner.viewEdgeFade };
  private readonly wideMaterial = this.makeMaterial(
    0xffffff, 0.38, this.wideDecayUniform, this.wideViewEdgeUniform,
  );
  private readonly innerMaterial = this.makeMaterial(
    0xffffff, 0.72, this.innerDecayUniform, this.innerViewEdgeUniform,
  );
  private readonly wideMesh = new THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>();
  private readonly innerMesh = new THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>();
  private readonly wideWireframeMaterial = new THREE.LineBasicMaterial({ color: 0x54ff7c });
  private readonly innerWireframeMaterial = new THREE.LineBasicMaterial({ color: 0xffe45c });
  private readonly wideWireframe = new THREE.LineSegments(new THREE.BufferGeometry(), this.wideWireframeMaterial);
  private readonly innerWireframe = new THREE.LineSegments(new THREE.BufferGeometry(), this.innerWireframeMaterial);
  private readonly direction = new THREE.Vector3();
  private readonly inverseDirection = new THREE.Vector3();
  private readonly anchor = new THREE.Vector3();
  private wideSpin = 0;
  private innerSpin = 0;
  private spawnedAt = -Infinity;
  private debugWireframe = false;
  private enabled = true;

  constructor(fxLayer: number, debugLayer: number) {
    this.wideMesh.material = this.wideMaterial;
    this.innerMesh.material = this.innerMaterial;
    this.wideMesh.renderOrder = 9;
    this.innerMesh.renderOrder = 9;
    this.wideWireframe.renderOrder = 10;
    this.innerWireframe.renderOrder = 10;
    this.wideMesh.layers.set(fxLayer);
    this.innerMesh.layers.set(fxLayer);
    this.wideWireframe.layers.set(debugLayer);
    this.innerWireframe.layers.set(debugLayer);
    this.wideWireframe.visible = false;
    this.innerWireframe.visible = false;
    this.group.add(this.wideMesh, this.innerMesh, this.wideWireframe, this.innerWireframe);
    this.group.visible = false;
    this.rebuild("wide");
    this.rebuild("inner");
  }

  setShape(kind: "wide" | "inner", angle: number, length: number): void {
    const shape = this[kind];
    const nextAngle = THREE.MathUtils.clamp(angle, 1, 170);
    const nextLength = Math.max(length, 0.001);
    if (shape.angle === nextAngle && shape.length === nextLength) return;
    shape.angle = nextAngle;
    shape.length = nextLength;
    this.rebuild(kind);
  }

  /** Set normalized tip-to-rim light attenuation without rebaking textures. */
  setLightDecay(kind: "wide" | "inner", coefficient: number): void {
    const value = THREE.MathUtils.clamp(coefficient, 0.25, 16);
    this[kind].lightDecay = value;
    (kind === "wide" ? this.wideDecayUniform : this.innerDecayUniform).value = value;
  }

  /** Fade grazing-angle cone silhouettes without changing baked texture alpha. */
  setViewEdgeFade(kind: "wide" | "inner", amount: number): void {
    const value = THREE.MathUtils.clamp(amount, 0, 1);
    this[kind].viewEdgeFade = value;
    (kind === "wide" ? this.wideViewEdgeUniform : this.innerViewEdgeUniform).value = value;
  }

  /** Assign the colored RGBA bake for each cone shell. */
  setTextures(wideTexture: THREE.Texture, innerTexture: THREE.Texture): void {
    if (this.wideMaterial.map !== wideTexture) {
      this.wideMaterial.map = wideTexture;
      this.wideMaterial.needsUpdate = true;
    }
    if (this.innerMaterial.map !== innerTexture) {
      this.innerMaterial.map = innerTexture;
      this.innerMaterial.needsUpdate = true;
    }
  }

  /** Select the two frame textures and their local-axis rotations. */
  setFrame(wideTexture: THREE.Texture, innerTexture: THREE.Texture, wideSpin: number, innerSpin: number): void {
    this.setTextures(wideTexture, innerTexture);
    this.wideSpin = wideSpin;
    this.innerSpin = innerSpin;
    if (Number.isFinite(this.spawnedAt)) {
      this.place(this.wideMesh, this.wide.length, this.anchor, this.wideSpin);
      this.place(this.innerMesh, this.inner.length, this.anchor, this.innerSpin);
      this.place(this.wideWireframe, this.wide.length, this.anchor, this.wideSpin);
      this.place(this.innerWireframe, this.inner.length, this.anchor, this.innerSpin);
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.group.visible = false;
  }

  /**
   * Debug is intentionally persistent: a 50 ms flash is too brief to judge
   * shape tuning when the trigger is not being held down.
   */
  setDebugWireframe(enabled: boolean): void {
    this.debugWireframe = enabled;
    this.wideWireframe.visible = enabled;
    this.innerWireframe.visible = enabled;
    if (enabled) this.group.visible = this.enabled;
  }

  trigger(time: number, anchor: THREE.Vector3, firingDirection: THREE.Vector3): void {
    this.spawnedAt = time;
    this.preview(anchor, firingDirection);
    this.group.visible = this.enabled;
  }

  /** Position a persistent debug view without creating a billboard flash. */
  preview(anchor: THREE.Vector3, firingDirection: THREE.Vector3): void {
    this.anchor.copy(anchor);
    this.direction.copy(firingDirection).normalize();
    this.place(this.wideMesh, this.wide.length, this.anchor, this.wideSpin);
    this.place(this.innerMesh, this.inner.length, this.anchor, this.innerSpin);
    this.place(this.wideWireframe, this.wide.length, this.anchor, this.wideSpin);
    this.place(this.innerWireframe, this.inner.length, this.anchor, this.innerSpin);
  }

  update(time: number, life: number, holdFrame = false): void {
    if (!this.enabled) {
      this.group.visible = false;
      return;
    }
    const t = (time - this.spawnedAt) / life;
    const alive = holdFrame || (t >= 0 && t < 1);
    if (!alive) {
      this.group.visible = this.debugWireframe;
      return;
    }

    this.group.visible = true;
    // Frame playback has no alpha envelope: every frame holds constant opacity.
    this.wideMaterial.opacity = 0.38;
    this.innerMaterial.opacity = 0.72;
  }

  dispose(): void {
    this.wideMesh.geometry.dispose();
    this.innerMesh.geometry.dispose();
    this.wideWireframe.geometry.dispose();
    this.innerWireframe.geometry.dispose();
    this.wideMaterial.dispose();
    this.innerMaterial.dispose();
    this.wideWireframeMaterial.dispose();
    this.innerWireframeMaterial.dispose();
  }

  private makeMaterial(
    color: THREE.ColorRepresentation,
    opacity: number,
    decayUniform: THREE.IUniform<number>,
    viewEdgeUniform: THREE.IUniform<number>,
  ): THREE.MeshBasicMaterial {
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      alphaTest: 0.01,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      // The centred inspection cones intersect the range floor at their tip.
      // Flashes are overlays, so they must not be clipped by that geometry.
      depthTest: false,
      side: THREE.DoubleSide,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uConeLightDecay = decayUniform;
      shader.uniforms.uConeViewEdgeFade = viewEdgeUniform;
      shader.vertexShader = /* glsl */ `
varying vec3 vConeViewNormal;
varying vec3 vConeViewPosition;
${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace(
        "#include <project_vertex>",
        /* glsl */ `
#include <project_vertex>
vConeViewNormal = normalize(normalMatrix * normal);
vConeViewPosition = mvPosition.xyz;
`,
      );
      shader.fragmentShader = /* glsl */ `
uniform float uConeLightDecay;
uniform float uConeViewEdgeFade;
varying vec3 vConeViewNormal;
varying vec3 vConeViewPosition;
${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        /* glsl */ `
#ifdef USE_MAP
  float coneDistance = clamp(length((vMapUv - vec2(0.5)) * 2.0), 0.0, 1.0);
  float coneEdgeEnergy = 1.0 / (1.0 + uConeLightDecay);
  float coneRawEnergy = 1.0 / (1.0 + uConeLightDecay * coneDistance * coneDistance);
  float coneFalloff = clamp(
    (coneRawEnergy - coneEdgeEnergy) / max(1.0 - coneEdgeEnergy, 0.00001),
    0.0,
    1.0
  );
  float coneFacing = abs(dot(
    normalize(vConeViewNormal),
    normalize(-vConeViewPosition)
  ));
  float coneViewFade = uConeViewEdgeFade > 0.0001
    ? smoothstep(0.0, uConeViewEdgeFade * 0.25, coneFacing)
    : 1.0;
  outgoingLight *= coneFalloff * coneViewFade;
#endif
#include <opaque_fragment>
`,
      );
    };
    material.customProgramCacheKey = () => "normalized-cone-light-decay-view-fade-v2";
    return material;
  }

  private rebuild(kind: "wide" | "inner"): void {
    const shape = this[kind];
    const mesh = kind === "wide" ? this.wideMesh : this.innerMesh;
    const wireframe = kind === "wide" ? this.wideWireframe : this.innerWireframe;
    const radius = Math.tan(THREE.MathUtils.degToRad(shape.angle * 0.5)) * shape.length;
    const nextGeometry = new THREE.ConeGeometry(
      radius,
      shape.length,
      CONE_RADIAL_SEGMENTS,
      CONE_HEIGHT_SEGMENTS,
      true,
    );
    this.mapUvsFromConeTip(nextGeometry, radius);
    const oldGeometry = mesh.geometry;
    const oldWireframeGeometry = wireframe.geometry;
    mesh.geometry = nextGeometry;
    wireframe.geometry = new THREE.WireframeGeometry(nextGeometry);
    oldGeometry?.dispose();
    oldWireframeGeometry.dispose();
  }

  /**
   * Project the map from the cone tip onto its open rim. ConeGeometry's
   * default UVs wrap horizontally around the shell, which splits a centered
   * starburst into radial strips. This puts every duplicate apex vertex at
   * texture centre and fans the texture continuously out to the rim.
   */
  private mapUvsFromConeTip(geometry: THREE.ConeGeometry, radius: number): void {
    const positions = geometry.getAttribute("position");
    const uvs = geometry.getAttribute("uv");
    const inverseDiameter = 1 / (radius * 2);
    for (let index = 0; index < positions.count; index++) {
      uvs.setXY(
        index,
        0.5 + positions.getX(index) * inverseDiameter,
        0.5 + positions.getZ(index) * inverseDiameter,
      );
    }
    uvs.needsUpdate = true;
  }

  private place(mesh: THREE.Object3D, length: number, anchor: THREE.Vector3, spin: number): void {
    // ConeGeometry's apex is +Y and its open base is -Y. Map +Y opposite the
    // firing axis, then move the centre forward so the apex lands at muzzle.
    mesh.quaternion.setFromUnitVectors(UP, this.inverseDirection.copy(this.direction).negate());
    // Rotate in cone-local Y after aiming, preserving the muzzle axis while
    // advancing the baked texture around the shell.
    mesh.rotateY(spin);
    mesh.position.copy(anchor).addScaledVector(this.direction, length * 0.5);
  }
}
