# Reference-guided cel character study

An independent technique example inspired by the [original Japanese creator's demonstration](https://x.com/gamemangaanime/status/2135703201211146331): face and three-view normal maps from visual references, measured proportions into a code-authored mesh, and two flat shading values. The author reports using Opus 5.6 High and Nano Banana 3; those steps, timings and usage are not benchmarks for Helios.

The character here, **Morning Cartographer**, is an original procedural bust, not the subject of the post. The demo does not invoke a generative model, infer a mesh from a photograph or ship generated reference artwork. Its starting point is a small hand-authored proportion sheet in source, and a synthetic normal texture stands in for a registered reference-derived tangent-space map. The actual normal texture is decoded from the 8-bit RGB values shown in the inset.

## Reuse the technique

1. Produce an authorized front/side/back turnaround and face close-up with a consistent scale, pose, landmarks and lighting. If a reference model generates normal maps, treat those maps as draft surface orientation evidence; they can contain impossible, inconsistent or light-baked details. Align landmarks across views and record actual dimensions, tolerance and which dimensions are estimated. For this example the head is authored around a 1.40 × 1.79 × 1.23 envelope, eye spacing .57, ear spacing 1.40 and shoulders 1.64 world units.
2. Model silhouette, depth, nose, eye sockets, ears, overlapping hair forms and joints independently of the normal map. Compare true orthographic front, side and back projections with the references at equal scale. For a full figure repeat the checks for shoulders, elbows, hips, knees and limb length. Inspect close views and three-quarter motion; do not claim fidelity solely from a front pose.
3. Register the map to mesh UVs, validate handedness and green-channel convention, decode as linear data, normalize, and inspect seams. A view-space normal map needs conversion/reprojection and multiview reconciliation before it can be used as a tangent-space material. The example's RGB rows increase in V; flip a conventional top-origin map if needed. The source includes a small reusable decode/sample pattern. Do not displace geometry, bake lighting into normals or change the silhouette to make a reference match.
4. Use a light-direction dot product with a fixed threshold and precisely two material values. This example interpolates local normals, constructs a tangent frame, samples the registered map, and shades in camera space. It keeps geometry and map identity fixed. Render geometry-only and mapped modes at matching camera/light poses; then turn camera independently, relight independently, and verify the surface result follows the geometry.

The two panels share exactly the same orthographic mesh, depth test and camera. The left uses geometric normals; the right adds the map only on the face. A geometric silhouette outline is derived from the coverage mask rather than the normal texture. This is an instructional CPU software rasterizer, not a general-purpose renderer: 9,146 vertices, 16,368 triangles, 360×360 per pane, 128×64 map and a deliberately modest forward-facing bust. It has no animation rig, skinning, shadows, multilayer transparency, texture mipmaps or arbitrary image-to-geometry reconstruction. Nearest raster coverage can alias; a hard cel threshold can flicker under movement. For a real production character, use depth-tested geometry, proper UV/tangent generation, mipmaps, anti-aliasing, and rig/animation validation with the target rendering framework. Inspect silhouettes and normal shading separately.

## Run

From this directory:

```sh
npx -y @helios-project/cli@latest still composition.html --at 0,2,4,6 --width 960 --height 540 --no-gpu
npx -y @helios-project/cli@latest verify composition.html --duration 8 --width 960 --height 540 --no-gpu
npx -y @helios-project/cli@latest render composition.html --duration 8 --fps 24 --width 960 --height 540 --mode canvas --no-gpu -o cartographer.mp4
node verify.mjs
```

The browser regression needs the repo Playwright dependency with a supporting Chromium; set `HELIOS_TEST_CHROMIUM` to an existing browser executable if needed. It checks actual raster coverage, material and depth identity, exact two-tone shading per material, a flat-normal negative control, independent relight/view changes, out-of-order deterministic seeks and a fresh browser. The local 300ms p95 CPU render/readback budget is a generous offline-example smoke check, not a guarantee for complex real-time scenes.
