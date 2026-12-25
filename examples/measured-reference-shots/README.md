# Measured reference shots

**Paper Lighthouse**: a six-second, three-shot three.js scene that is checked against reference images rather than eyeballed. The model, scene and references are original and made by the code here.

- `measurements.json` holds every dimension, colour, light and camera pose.
- `reference.py` builds the model in Blender from those numbers and renders `references/*.png`.
- `composition.html` builds it again in three.js from the same numbers. Each camera move passes through its measured pose at the shot's `at` time.
- `shots.json` is the shot table: timing, references, how far each may differ, and the render budget.

## Run

From the repository root, after `npm install` and `npm run build` (the page loads three.js from the root `node_modules`):

```bash
npx helios verify examples/measured-reference-shots/composition.html --shots examples/measured-reference-shots/shots.json --width 960 --height 540
npx helios render examples/measured-reference-shots/composition.html -o lighthouse.mp4 --duration 6 --fps 24 --width 960 --height 540
npx helios verify examples/measured-reference-shots/composition.html --shots examples/measured-reference-shots/shots.json --width 960 --height 540 --clip lighthouse.mp4 --sheet shots.png
```

To remake the references (Blender 5):

```bash
blender --background --factory-startup --python examples/measured-reference-shots/reference.py
```

To see a check fail, change a dimension in `measurements.json` without remaking the references, or edit the page after rendering the clip.
