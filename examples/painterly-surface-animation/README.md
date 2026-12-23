# Painterly surface animation

An original, asset-free Helios composition inspired by [Aaron Porter's painterly material demonstration (December 22, 2026)](https://x.com/Aaron_porter/status/2135457312735453210). The source explains a layered brush treatment on 3D geometry; this example implements the idea independently, using Canvas 2D to orthographically project a convex mesh. It is intentionally a technique reference rather than a replacement for a general 3D material renderer.

## What to look for

The clay form receives material colors, then broad strokes, smaller fill marks, contrasting dabs and tiny pale accents. Paint is authored once in triangle-local surface coordinates: three on-surface anchors, independent radii, a swept envelope with irregular edges, elongated bristle ribbons and translucent pressure. Stroke tilt biases illumination as the sun changes. The camera moves independently over the full study; the same marks move with the mesh instead of sliding over it.

The sample uses a 20-face convex mesh and a cap of 55 strokes per face (1,100 total). Back-facing triangles are culled, and each visible triangle clips its own marks. No texture is regenerated or randomized per frame. The orthographic projection, convex-only visibility and artistic light approximation keep this example small; for a perspective/concave scene, transfer the same layers to mesh UVs, geometry decals, or a material shader with depth testing and mipmapped textures.

## Run

From this directory:

```sh
npx -y @helios-project/cli@latest still composition.html --at 0,3,7,9.5 --width 960 --height 540 --no-gpu
npx -y @helios-project/cli@latest verify composition.html --duration 10 --width 960 --height 540 --no-gpu
npx -y @helios-project/cli@latest render composition.html --duration 10 --fps 24 --width 960 --height 540 --mode canvas --no-gpu -o pigment.mp4
node verify.mjs
```

The local browser regression needs the repository's Playwright dependency and a compatible Chromium (set `HELIOS_TEST_CHROMIUM` to use an existing browser executable). It checks scene size, valid anchors, different visible stages, repeatable seek order, fresh browser material identity and a deliberately generous 125ms local CPU render/readback p95 ceiling at 960×540. This is a bounded offline example, not a real-time target for an arbitrary world.

For production, budget stroke count and brush texture resolution per material, bake or batch static layers, use asset-local seeds, preserve silhouettes and depth, and compare matched frame crops at wide and close range. Inspect movement at oblique angles for grain swimming, temporal aliasing or popping, and set a measured per-scene performance budget before multiplying the effect across a world.
