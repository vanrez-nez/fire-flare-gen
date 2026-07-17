import "./style.css";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Pane } from "tweakpane";
import type { ContainerApi } from "@tweakpane/core";
import { Flame, Sparkles } from "lucide";
import { RangeScene, GUN_LAYER } from "./scene/range";
import { DEBUG_LAYER, MuzzleFlashSystem, FX_LAYER } from "./muzzle-flash/system";
import type { FlareEffectSlot, FlareFrameState, FlareParameter, FlareTextureResolution } from "./muzzle-flash/flare-texture-factory";
import { FlareCatalogView } from "./muzzle-flash/flare-catalog";
import { createLayers, LayersPluginBundle } from "./tweak-pane/layers";
import type { LayersController } from "./tweak-pane/layers";
import { VerticalTabsPluginBundle } from "./tweak-pane/vertical-tabs-blade";
import type { VerticalTabsApi } from "./tweak-pane/vertical-tabs-blade";
import {
  StatsBladeApi,
  StatsPanePluginBundle,
} from "./tweak-pane/stats-blade";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing #app root element");
const canvas = app.querySelector<HTMLCanvasElement>(".scene");
const paneHost = app.querySelector<HTMLDivElement>(".pane-host");
if (!canvas || !paneHost) throw new Error("Missing app elements");

const params = {
  framesPerShot: 2,
  bloomStrength: 0.85,
  bloomRadius: 0.4,
  bloomThreshold: 1.0,
  textureResolution: 512 as FlareTextureResolution,
  showCatalog: false,
  coneWideAngle: 58,
  coneWideLength: 0.09,
  coneWideLightDecay: 4,
  coneWideViewEdgeFade: 1,
  coneInnerAngle: 22,
  coneInnerLength: 0.38,
  coneInnerLightDecay: 2,
  coneInnerViewEdgeFade: 1,
  debugWireframe: false,
  lockFrame: false,
  lockedFrame: 1,
};

// --- Renderer / cameras -------------------------------------------------------

// The barrel starts at the origin and extends back toward this close inspector
// camera. A short near plane keeps the simple receiver visible behind it.
const camera = new THREE.PerspectiveCamera(55, 1, 0.02, 120);
camera.layers.enable(FX_LAYER);
camera.layers.enable(GUN_LAYER);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const cameraDirection = new THREE.Vector3();

function printCameraPose(): void {
  camera.getWorldDirection(cameraDirection);
  console.info("[camera pose]", {
    position: camera.position.toArray(),
    target: controls.target.toArray(),
    direction: cameraDirection.toArray(),
  });
}

controls.addEventListener("end", printCameraPose);

const range = new RangeScene();
const sceneCenter = new THREE.Vector3();
const coneDirection = new THREE.Vector3(0, 0, -1);
const sceneAxes = new THREE.AxesHelper(0.5);
sceneAxes.traverse((object) => object.layers.set(DEBUG_LAYER));
range.scene.add(sceneAxes);

function resetCamera(): void {
  // Close inspection framing: preserve the diagonal axis orientation while
  // filling the view with the centered cone tips and their helper.
  camera.position.set(-0.02736241358190407, 0.04918415349359571, 0.23422981616522462);
  controls.target.copy(sceneCenter);
  controls.update();
  printCameraPose();
}

// --- Muzzle flash system ------------------------------------------------------

const flashSystem = new MuzzleFlashSystem(range.scene, renderer, params.textureResolution);
console.info(`[muzzle-flash] flare catalog baked in ${flashSystem.lastBakeMs.toFixed(2)} ms`);

const flareCatalog = new FlareCatalogView(flashSystem.catalogEffects);

function rebakeFlares(): void {
  flashSystem.rebake(renderer, params.textureResolution);
  flareCatalog.setEffects(flashSystem.catalogEffects);
  console.info(`[muzzle-flash] flare catalog re-baked in ${flashSystem.lastBakeMs.toFixed(2)} ms`);
}

// --- Post: bloom is non-negotiable — the flash reads flat without it ----------

const drawSize = new THREE.Vector2();
renderer.getDrawingBufferSize(drawSize);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(range.scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(drawSize.x, drawSize.y),
  params.bloomStrength,
  params.bloomRadius,
  params.bloomThreshold,
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// --- Fire control -------------------------------------------------------------

// No timer.connect(document): tying the clock to the Page Visibility API
// freezes the whole effect system when the page is embedded/hidden.
const timer = new THREE.Timer();

function firePlayer(time: number): void {
  flashSystem.fire({ muzzle: sceneCenter, direction: coneDirection, time });
}

window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat) {
    e.preventDefault();
    firePlayer(timer.getElapsed());
  }
});

// --- Pane ----------------------------------------------------------------------

const pane = new Pane({ container: paneHost, title: "Muzzle Flash" });
pane.registerPlugin(StatsPanePluginBundle);
pane.registerPlugin(VerticalTabsPluginBundle);
pane.registerPlugin(LayersPluginBundle);
const stats = pane.addBlade({ view: "stats" }) as StatsBladeApi;
stats.setRenderer(renderer.capabilities.isWebGL2 ? "WebGL2" : "WebGL");

/** Build any declared effect or frame control schema without shader-specific UI. */
function addParameters(
  folder: ContainerApi,
  values: Record<string, string | number | boolean>,
  controls: readonly FlareParameter[],
  onChange: () => void,
): void {
  for (const control of controls) {
    if (control.kind === "color") {
      folder.addBinding(values, control.key, { label: control.label, view: "color" }).on("change", onChange);
    } else if (control.kind === "number") {
      folder.addBinding(values, control.key, {
        label: control.label, min: control.min, max: control.max, step: control.step, options: control.options,
      }).on("change", onChange);
    } else {
      folder.addBinding(values, control.key, { label: control.label }).on("change", onChange);
    }
  }
}

type TabPage = VerticalTabsApi["pages"][number];

function addSlotPage(page: TabPage, kind: "wide" | "inner", slot: FlareEffectSlot): void {
  let pageControls: Array<{ dispose(): void }> = [];
  let layers: LayersController | null = null;
  const selector = { effect: slot.definition.id };
  const options = Object.fromEntries(flashSystem.textureFactory.availableEffects.map((effect) => [effect.name, effect.id]));

  const rebuild = (): void => {
    layers?.dispose();
    for (const control of pageControls) control.dispose();
    pageControls = [];
    selector.effect = slot.definition.id;
    const startIndex = page.children.length;
    page.addBinding(selector, "effect", { label: "effect", options }).on("change", () => {
      slot.select(selector.effect);
      rebuild();
      rebakeFlares();
    });

    if (kind === "wide") {
      page.addBinding(params, "coneWideAngle", { min: 5, max: 120, step: 1, label: "angle" })
        .on("change", () => flashSystem.cones.setShape("wide", params.coneWideAngle, params.coneWideLength));
      page.addBinding(params, "coneWideLength", { min: 0.02, max: 1, step: 0.01, label: "length (m)" })
        .on("change", () => flashSystem.cones.setShape("wide", params.coneWideAngle, params.coneWideLength));
      page.addBinding(params, "coneWideLightDecay", { min: 0.25, max: 16, step: 0.05, label: "light decay" })
        .on("change", () => flashSystem.cones.setLightDecay("wide", params.coneWideLightDecay));
      page.addBinding(params, "coneWideViewEdgeFade", { min: 0, max: 1, step: 0.01, label: "view edge fade" })
        .on("change", () => flashSystem.cones.setViewEdgeFade("wide", params.coneWideViewEdgeFade));
    } else {
      page.addBinding(params, "coneInnerAngle", { min: 5, max: 120, step: 1, label: "angle" })
        .on("change", () => flashSystem.cones.setShape("inner", params.coneInnerAngle, params.coneInnerLength));
      page.addBinding(params, "coneInnerLength", { min: 0.02, max: 1, step: 0.01, label: "length (m)" })
        .on("change", () => flashSystem.cones.setShape("inner", params.coneInnerAngle, params.coneInnerLength));
      page.addBinding(params, "coneInnerLightDecay", { min: 0.25, max: 16, step: 0.05, label: "light decay" })
        .on("change", () => flashSystem.cones.setLightDecay("inner", params.coneInnerLightDecay));
      page.addBinding(params, "coneInnerViewEdgeFade", { min: 0, max: 1, step: 0.01, label: "view edge fade" })
        .on("change", () => flashSystem.cones.setViewEdgeFade("inner", params.coneInnerViewEdgeFade));
    }

    const effectFolder = page.addFolder({ title: "Shader Configuration" });
    addParameters(
      effectFolder,
      slot.effect.params as Record<string, string | number | boolean>,
      slot.effect.controls,
      rebakeFlares,
    );

    const schema = slot.definition.frameSchema;
    if (!schema) {
      pageControls = page.children.slice(startIndex);
      return;
    }
    const controlsEnd = page.children.length;
    pageControls = page.children.slice(startIndex, controlsEnd);
    const syncFrames = (): void => {
      if (!layers) return;
      slot.setFrameLayers(layers.getLayers().map((layer) => ({
        state: layer.state as FlareFrameState,
        enabled: layer.visible,
      })));
      rebakeFlares();
    };
    layers = createLayers(page, {
      title: "Frames",
      addLabel: "Add Frame",
      types: [{
        name: "Frame",
        createState: () => schema.createState(slot.effect),
        build: (folder, layer) => addParameters(
          folder,
          layer.state as Record<string, string | number | boolean>,
          schema.controls,
          syncFrames,
        ),
      }],
      initialLayers: slot.frameLayers.map((frame, index) => ({
        type: "Frame",
        id: `frame-${index}`,
        name: `Frame ${index + 1}`,
        state: frame.state,
        visible: frame.enabled,
      })),
      onAdd: syncFrames,
      onRemove: syncFrames,
      onReorder: syncFrames,
      onVisibility: syncFrames,
    });
  };
  rebuild();
}

const fFire = pane.addFolder({ title: "Fire (Space)" });
fFire.addButton({ title: "Fire!" }).on("click", () => firePlayer(timer.getElapsed()));
fFire.addButton({ title: "Reset Camera" }).on("click", resetCamera);
fFire.addBinding(params, "framesPerShot", { min: 1, max: 16, step: 1, label: "frames per shot" })
  .on("change", () => {
    flashSystem.setFramesPerShot(params.framesPerShot);
    params.lockedFrame = Math.min(params.lockedFrame, params.framesPerShot);
    if (params.lockFrame) flashSystem.setLockedFrame(params.lockedFrame - 1);
    pane.refresh();
  });
fFire.addBinding(params, "lockFrame", { label: "lock frame" }).on("change", () => {
  flashSystem.setLockedFrame(params.lockFrame ? params.lockedFrame - 1 : -1);
});
fFire.addBinding(params, "lockedFrame", { min: 1, max: 16, step: 1, label: "locked frame" }).on("change", () => {
  if (params.lockFrame) flashSystem.setLockedFrame(params.lockedFrame - 1);
});
fFire.addBinding(params, "debugWireframe", { label: "debug wireframe" }).on("change", () => {
  flashSystem.cones.setDebugWireframe(params.debugWireframe);
});

const tabs = pane.addBlade({
  view: "verticalTabs",
  minHeight: "30rem",
  pages: [
    { title: "Outer", tooltip: "Outer cone", icon: Sparkles },
    { title: "Inner", tooltip: "Inner cone", icon: Flame },
  ],
}) as unknown as VerticalTabsApi;
const [outerPage, innerPage] = tabs.pages as [TabPage, TabPage];
addSlotPage(outerPage, "wide", flashSystem.outerSlot);
addSlotPage(innerPage, "inner", flashSystem.innerSlot);

const fBloom = pane.addFolder({ title: "Bloom", expanded: false });
fBloom.addBinding(params, "bloomStrength", { min: 0, max: 2 })
  .on("change", () => { bloomPass.strength = params.bloomStrength; });
fBloom.addBinding(params, "bloomRadius", { min: 0, max: 1 })
  .on("change", () => { bloomPass.radius = params.bloomRadius; });
fBloom.addBinding(params, "bloomThreshold", { min: 0, max: 2 })
  .on("change", () => { bloomPass.threshold = params.bloomThreshold; });

const fBake = pane.addFolder({ title: "Flare Textures", expanded: false });
fBake.addBinding(params, "textureResolution", {
  label: "resolution",
  options: { "64 px": 64, "128 px": 128, "256 px": 256, "512 px": 512 },
}).on("change", rebakeFlares);
fBake.addButton({ title: "Re-bake" }).on("click", rebakeFlares);
fBake.addBinding(params, "showCatalog", { label: "show catalog" })
  .on("change", () => { flareCatalog.visible = params.showCatalog; });

// --- Main loop ------------------------------------------------------------------

function resize(): void {
  const { clientWidth, clientHeight } = canvas!;
  renderer.setSize(clientWidth, clientHeight, false);
  composer.setSize(clientWidth, clientHeight);
  const aspect = clientWidth / Math.max(clientHeight, 1);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}

/** Render untouched Three.js helper lines after bloom, using the debug layer only. */
function renderDebugLayer(): void {
  const previousLayerMask = camera.layers.mask;
  const oldAutoClear = renderer.autoClear;
  const background = range.scene.background;
  camera.layers.set(DEBUG_LAYER);
  renderer.autoClear = false;
  // A scene background clears the color buffer even with autoClear disabled;
  // suppress it for this overlay so it cannot erase the composed flash.
  range.scene.background = null;
  renderer.clearDepth();
  renderer.render(range.scene, camera);
  range.scene.background = background;
  renderer.autoClear = oldAutoClear;
  camera.layers.mask = previousLayerMask;
}

function animate(timestamp?: number): void {
  stats.begin();
  timer.update(timestamp);
  const dt = timer.getDelta();
  const now = timer.getElapsed();

  range.update(dt);
  controls.update();

  // The inspection rig's shared cone tip is always the scene origin.
  if (params.debugWireframe) {
    flashSystem.cones.preview(sceneCenter, coneDirection);
  }

  flashSystem.update(now);

  composer.render();
  renderDebugLayer();
  flareCatalog.render(renderer, canvas!.clientWidth, canvas!.clientHeight);

  stats.end();
  requestAnimationFrame(animate);
}

window.addEventListener("resize", resize);
resize();
resetCamera();
animate();

window.addEventListener("pagehide", () => {
  flareCatalog.dispose();
  flashSystem.dispose();
}, { once: true });

// Console/automation handle for driving the demo.
Object.assign(window, {
  __demo: {
    params,
    pane,
    camera,
    controls,
    flashSystem,
    flareCatalog,
    range,
    renderer,
    composer,
    bloomPass,
    firePlayer: () => firePlayer(timer.getElapsed()),
    printCameraPose,
  },
});
