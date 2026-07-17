# fire-flare-gen

Procedurally-authored, baked-runtime muzzle flash system for Three.js cone inspection.
Two colored RGBA flare textures are authored in GLSL and baked at load time,
then mapped onto the wide and inner muzzle-flash cones.

## Run

Requires Node ^20.19 or >= 22.12 (vite 8 / rolldown).

```sh
npm install
npm run dev
```

Controls: **Space** = fire, left-drag = orbit,
right-drag = pan, and wheel = zoom. `Reset Camera` restores the origin-centered
inspection view.
The Tweakpane exposes a per-shot frame count plus independent Outer and Inner
effect tabs, cone settings, bloom, and texture-bake parameters.
"show catalog" renders every retained texture effect in a comparison grid.

`npm run dev:proxy` (scripts/devsite.sh) serves the app through a stable
`*.localhost` hostname via Caddy, if installed.

## Architecture

```
FireEvent
  └─ MuzzleFlashSystem.fire(preset, ...)
       └─ FlashCones.trigger()
            ├─ outer effect slot: sequence, random, or rotate fallback
            └─ inner effect slot: sequence, random, or rotate fallback

Frame cache bake: each selected slot effect -> colored RGBA maps
                                              64^2 / 128^2 / 256^2 / 512^2 each
```

- `src/muzzle-flash/flare-texture-factory.ts` — generic effect definitions,
  independent Outer/Inner slots, frame schemas, texture cache ownership, and
  disposal.
- `src/muzzle-flash/effects/wide-star.ts` and
  `src/muzzle-flash/effects/flame-1.ts` — independent generator modules for
  the configurable 3/4/5-point star and the supplied tutorial's final inner-flame stage.
- `src/muzzle-flash/flare-catalog.ts` — retained corner comparison grid for
  every registered effect.
- `src/muzzle-flash/flash-cones.ts` — origin-tipped cone geometry with baked
  maps, additive blending, and separate green/yellow wireframe overlays.
- `src/scene/range.ts` — demo firing range with an enemy emitter at 40 m.

Each effect exposes its own global and optional per-frame Tweakpane schemas;
ordered sequences repeat when a shot has more frames than configured layers.
Sequence progress belongs to each runtime Outer/Inner effect slot, not to the
editor: the next shot resumes after the last rendered layer and wraps with
modulo when it reaches the end.
Flame 1 starts with four inner-cone layers at flow times `0`, `0.25`, `0.5`,
and `0.75`; each layer owns its color, intensity, cone angle, and cone length.
