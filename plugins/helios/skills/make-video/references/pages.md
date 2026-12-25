# Page patterns

The renderer calls `window.renderAt(t)` with `t` in seconds, awaits it if it returns a promise, and then captures the frame. `window.seek(t)` and `window.__render(t)` also work; `renderAt` wins if more than one is defined. Around that call, the renderer also:
- sets the page clock (`performance.now()`, `Date.now()`, `requestAnimationFrame` timestamps) to `t`;
- seeks every CSS/WAAPI animation to `t`.

## Scenes on a timeline

Keep a list of scenes with start and end times, and draw whichever ones are active. Each scene gets a local progress value from 0 to 1.

```js
const scenes = [
  { start: 0,  end: 4,  draw: title },
  { start: 3.5, end: 9, draw: chart },   // overlaps title for a crossfade
  { start: 8.5, end: 12, draw: outro },
];
window.renderAt = async (t) => {
  await ready;
  clear();
  for (const s of scenes) {
    if (t < s.start || t > s.end) continue;
    const local = (t - s.start) / (s.end - s.start);                  // 0→1 across the scene
    const fade = Math.min(1, (t - s.start) / 0.5, (s.end - t) / 0.5); // 0.5s fade in and out
    ctx.save(); ctx.globalAlpha = Math.max(0, fade); s.draw(local, t); ctx.restore();
  }
};
```

## Shot table

Write the shots down before animating, and check against the same file until the clip ships:

```json
{ "fps": 24, "maxFrameMs": 250, "shots": [
  { "name": "approach", "start": 0, "end": 2, "at": 1, "reference": "refs/approach.png", "maxReferenceDifference": 1 },
  { "name": "night", "start": 2, "end": 6 }
] }
```

```bash
npx -y @helios-project/cli@latest verify page.html --shots shots.json --sheet shots.png                  # before the render
npx -y @helios-project/cli@latest verify page.html --shots shots.json --clip video.mp4 --sheet shots.png  # after it
```

It checks the first, middle (or `at`) and last frame of each shot, and draws one row per shot: reference, page, clip, difference. Open the sheet. The numbers catch a wrong, stale or offset frame, not an ugly one.

For 3D that must match a model, keep the dimensions, lights and camera poses in one JSON file, render the references from it in Blender (or another tool), and build the three.js scene from the same file. See the [measured reference example](https://github.com/BintzGavin/helios/tree/main/examples/measured-reference-shots). Let the camera pass through each measured pose at the shot's `at` time, and set `maxReferenceDifference` just above what a correct match scores.

## DOM and CSS pages

Set styles from `t`. This is also the simplest way to use real HTML text, SVG and layout:

```js
const title = document.querySelector('#title');
window.renderAt = (t) => {
  const p = Math.min(1, t / 1.2);
  title.style.opacity = p;
  title.style.transform = `translateY(${(1 - p) * 40}px)`;
};
```

CSS `@keyframes`, the Web Animations API, and GSAP/motion timelines that are created at load also render correctly: the renderer seeks them to each frame's time. Render these pages in the default `dom` mode.

## Canvas, WebGL and three.js

- 2D canvas: draw everything inside `renderAt`, clearing first.
- WebGL/three.js: build the scene at load; in `renderAt`, set every animated property from `t`, then call `renderer.render(scene, camera)`. Don't rely on `clock.getDelta()`.
- A page that is only one full-frame canvas renders fastest with `--mode canvas`.

Frames that change depending on what rendered before them usually come from one of these:
- **Canvas readbacks.** After `getImageData`, or after drawing a WebGL canvas into a 2D canvas, Chrome can switch a canvas between GPU and CPU rasterisation, and antialiasing then depends on history. Create any canvas you read back with `getContext('2d', { willReadFrequently: true })`.
- **Leftover context state.** Reset it at the start of every frame: `ctx.reset()`, or `ctx.setTransform(1, 0, 0, 1, 0, 0)` plus `globalAlpha`, `filter` and `globalCompositeOperation`. Otherwise one frame's scale or alpha leaks into the next.
- **CSS `will-change`.** It makes Chrome reuse rasterisation from earlier frames. Remove it.
- **Caches filled on first use.** Decode images and fonts in `ready`, before any frame. A cache filled inside `renderAt` makes the first frame a worker draws different.

Keep footage and anything graded with it on one canvas, and type and UI on a second canvas above it, so text stays crisp and is never filtered with the picture.

## Surface-anchored painterly 3D (opt-in)

When the brief calls for painted scenery, use the surface itself as the canvas instead of applying a full-screen oil-paint filter. [Aaron Porter's original visual walkthrough](https://x.com/Aaron_porter/status/2135457312735453210) builds up a clay model with base pigment and overlapping brush marks. Adapt the technique to the subject; the following is one independent implementation pattern.

- Author strokes in a mesh's UV or object-space tangent plane, with three on-surface anchors and different brush radii at the anchors. Sweep the variable brush footprint along the path, clip to the surface and keep texture coordinates stable as the camera moves.
- Make the envelope uneven with seeded coarse noise and use finer noise elongated along the local stroke direction to suggest bristles. Vary pressure and translucency to preserve glimpses of the base pigment.
- Lay larger color masses first, fill with smaller strokes, then add restrained light/dark dabs and pale flecks along the grain. Give each stroke a facing/brush tilt direction and bias pigment brightness toward the light; do not overwrite depth, shadows, or the mesh silhouette.
- Generate the stroke data once from asset-local seeds. In `renderAt(t)` evaluate camera, lights and any reveal from time rather than incrementally painting new pixels. For production scenes, bake/mipmap or batch the stable layers, cap density per material and validate an appropriate frame-cost budget. Use matched stills and actual motion at shallow viewing angles to check for swimming or shimmer; seek backwards and reload with the same seed.

A self-contained [painterly surface example](https://github.com/BintzGavin/helios/tree/main/examples/painterly-surface-animation) demonstrates the pattern on a convex 3D stone with a CPU Canvas 2D orthographic projection, a changing directional light and deterministic stage reveals. For perspective or concave scenes use the same material principles with depth-tested geometry or mesh textures in a real 3D renderer.

## Reference-guided 3D cel shading (opt-in)

When a brief calls for a reference-matched 3D character with a two-tone illustrated look, split geometry evidence from shading evidence. An [independent workflow demonstration](https://x.com/gamemangaanime/status/2135703201211146331) reports using generated normal maps and measured turnarounds to guide a code-built mesh. Generated maps can suggest surface orientation, but they neither establish real geometry nor prove reconstruction accuracy. Helios renders the composition; it does not generate the reference or reconstruct the model.

- Align authorized front/side/back views and face landmarks. Record proportions and their uncertainty, make a genuinely 3D mesh, and compare equivalent orthographic views and silhouettes before evaluating shading. Check joints and rig deformation for an animated figure.
- Register the map to stable mesh UVs, validate the space and handedness of its normal directions, and convert view-space estimates into a coherent tangent-space texture when appropriate. Decode normals as linear data, normalize after sampling, use mipmaps where supported, and verify oblique/seam views.
- Choose two fixed material tones from a light-direction threshold. Evaluate model, camera and light transforms from `renderAt(t)`. With camera/geometry fixed, toggle the normal map and verify that only shading changes; with map/geometry fixed, relight, orbit and seek out of order. Inspect real motion for stepping, aliasing and temporal popping before delivery.

The [reference cel character example](https://github.com/BintzGavin/helios/tree/main/examples/reference-cel-character) independently demonstrates these separations on a small original, code-authored bust and synthetic tangent-space map; it is not a model generator or a general 3D engine. Its local CPU verifier checks exact silhouette/depth identity, two-tone materials, a flat-normal negative control and repeatable seeks.

## Text the checker can see

`helios verify page.html --cues lyrics.srt` checks that every cue is on screen at its time. DOM and SVG text is found automatically. Text drawn on a canvas is invisible to it, so declare what each frame draws:

```js
const say = (text, x, y) => { ctx.fillText(text, x, y); window.heliosDrawnText?.add(text); };
```

During a normal render `window.heliosDrawnText` is undefined and the call does nothing.

## Images and fonts

```js
const img = new Image(); img.src = 'photo.jpg';
const ready = Promise.all([img.decode(), document.fonts.load('800 120px Inter'), document.fonts.ready]);
window.renderAt = async (t) => { await ready; /* ... */ };
```

Put files next to the page and use relative paths. Helios serves the page's folder while it renders, so `fetch('data.csv')` works too.

## Vertical, square and other sizes

Make the canvas (or `body`) exactly the video size, and pass the same size to the CLI:

```bash
npx -y @helios-project/cli@latest render clip.html -o clip.mp4 --duration 10 --width 1080 --height 1920
```

## Seamless loops

Make the frame at `t = duration` equal to the frame at `t = 0`. Drive motion with `Math.sin(2 * Math.PI * t / duration)`, or with `(t / duration) % 1`.

## GIF

Render the MP4, then convert it with a two-pass palette. This requires ffmpeg:

```bash
ffmpeg -i loop.mp4 -vf "fps=20,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" loop.gif
```

## Previewing in a browser

Open the page and call `renderAt` from the console, or add a quick scrubber:

```html
<input id="scrub" type="range" min="0" max="12" step="0.01" style="position:fixed;bottom:8px;left:8px;width:50%">
<script>scrub.oninput = () => window.renderAt(+scrub.value);</script>
```

Remove the scrubber before rendering, or hide it: the default `dom` mode captures everything that is visible on the page.
