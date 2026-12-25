---
title: "CLI API"
description: "API Reference for @helios-project/cli"
---

# CLI API

The `@helios-project/cli` package provides the command-line interface for managing Helios projects, installing components, and rendering compositions.

## Commands

### `helios init`

Initializes a new Helios project by creating a `helios.config.json` file.

```bash
helios init [options]
```

**Options**:
- `-y, --yes`: Skip prompts and use default configuration.
- `--framework <framework>`: Specify the framework (react, vue, svelte, vanilla, solid).

**Behavior**:
Prompts the user for:
1. Components directory (default: `src/components`)
2. Library directory (default: `src/lib`)

Generates `helios.config.json` in the current working directory.

### `helios add`

Adds a component from the Helios registry to your project.

```bash
helios add <component> [options]
```

**Arguments**:
- `<component>`: The name of the component to install (e.g., `Timer`, `ProgressBar`).

**Options**:
- `--no-install`: Skip automatic dependency installation.

**Behavior**:
1. Looks up the component in the built-in registry.
2. Downloads/Copies the component source code to your configured `components` directory.
3. Installs any necessary dependencies (unless `--no-install` is used).

**Built-in components**:

| Component | Type | What it does |
|---|---|---|
| `use-video-frame` | React | Hook that re-renders on every frame. |
| `timer` | React | Shows the time as MM:SS:FF. |
| `progress-bar` | React | Shows playback progress. |
| `watermark` | React | Text or image logo overlay. |
| `shaders` | Vanilla | Renders [Shaders](/examples/shaders) WebGPU effects on Helios time. |
| `beat-clock` | Vanilla | Beats, bars, kick pulses, hits and loudness at any time, from `helios analyze` output. See [Beat Clock](/examples/beat-clock). |
| `cursor` | Vanilla | A scripted mouse pointer whose clicks land on the times you give. See [Scripted Cursor](/examples/cursor). |

Vanilla components work in any project, with or without a framework.

### `helios update`

Updates a component to the latest version from the registry.

```bash
helios update <component>
```

### `helios remove`

Removes a component from the project configuration.

```bash
helios remove <component>
```

### `helios list`

Lists installed components in the project.

```bash
helios list
```

### `helios components`

Lists all available components in the registry.

```bash
helios components
```

**Output**:
Displays a list of component names and types available for installation via `helios add`.

### `helios render`

Renders a composition to a video file using `@helios-project/renderer`.

```bash
helios render <input> [options]
```

**Arguments**:
- `<input>`: Path or URL to the composition entry point (e.g., `src/index.html` or `http://localhost:3000`).

**Options**:
- `-o, --output <path>`: Output file path (default: `output.mp4`).
- `--duration <seconds>`: Duration in seconds; fractions are fine (e.g. `12.5`). Defaults to the composition's `window.helios` duration. A page without one needs this flag.
- `--fps <number>`: Frames per second (default: the composition's, else `30`).
- `--width <number>`: Viewport width (default: the composition's, else `1920`).
- `--height <number>`: Viewport height (default: the composition's, else `1080`).
- `--audio <file>`: Audio file to use as the soundtrack.
- `--quality <number>`: CRF quality (0-51). Lower is better quality.
- `--preset <name>`: The x264 encoder preset. `ultrafast` (default) renders fastest but makes the largest files. `medium` or `slow` make much smaller files of the same quality and take longer to encode. Use one of those for a final delivery.
- `--mode <mode>`: `dom` screenshots the page and works for any page; `canvas` captures the first `<canvas>` and is faster (default: `dom`).
- `--gpu` / `--no-gpu`: Enable or disable GPU acceleration in the browser (for WebGL).
- `--no-headless`: Run in a visible browser window (useful for debugging).

**Color**: frames are converted to Y'CbCr with the BT.709 matrix in limited range, and the stream is tagged BT.709, so players show the page's colors instead of guessing (an untagged video often looks washed out). GIF, PNG and other RGB outputs are left as they are.

**Local pages are served over http**: `helios render page.html`, and likewise `still`, `sheet` and `verify`, serves the page from `127.0.0.1` for the length of the command. The server's root is the current directory, or the page's own folder if the page is outside it. So the page can `fetch()` data files that sit next to it, and media elements get byte-range requests. `--no-serve` loads the page from `file://` instead.

**Pages that draw their own frames**: a page that defines `window.renderAt(t)` (or `window.seek(t)`, or `window.__render(t)`) is called once per frame with the time `t` in seconds, and the frame is captured when it returns. If it returns a promise, the frame is captured after the promise resolves. The page needs no Helios import:

```bash
helios render page.html -o video.mp4 --duration 15 --audio song.mp3
```

### `helios still`

Renders frames of a composition as PNGs without encoding a video. Use it to check your work while you build it.

```bash
helios still <input> --at <seconds>[,<seconds>...] [options]
```

**Options**:
- `--at <seconds>`: Time or times to capture, comma-separated (e.g. `0.5,3,7.25`).
- `-o, --output <path>`: The output file for one time, or a directory for several (default: `still-<t>s.png`).
- `--width`, `--height`: Viewport size (default: the composition's, else `1920`×`1080`).
- `--crop <x,y,w,h>`: Cut each frame to this region, in pixels.
- `--gpu` / `--no-gpu`, `--no-headless`: As for `render`.

### `helios sheet`

Renders a labelled contact sheet of frames as a single PNG.

```bash
helios sheet <input> [--at <times> | --every <seconds> | --strip <start:end>] [options]
```

**Options**:
- `--at <seconds>`: Exact times, comma-separated.
- `--every <seconds>`: One frame every N seconds across the duration.
- `--strip <start:end>`: Every frame in a range, at `--fps` (default: the composition's, else `30`).
- `--duration <seconds>`: The duration used by `--every` and by the default sheet (default: the composition's). With no frame selection, the sheet shows 12 frames spread across the duration.
- `--cols <n>`, `--cell-width <px>`: Grid layout (default: up to 4 columns of 480px).
- `--crop <x,y,w,h>`: Show only this region of each frame.
- `-o, --output <path>`: Output PNG (default: `sheet.png`).

### `helios verify`

Checks that every frame depends only on its time. Rendering in chunks (distributed rendering), seeking and `helios still` all rely on that. The command renders sample frames in order, and then in reverse on a fresh page. The reverse pass starts cold at the last frame, like a render chunk does. If any frame comes out different, the page keeps state between frames (a counter, `x += speed`, randomness drawn per frame, timers), and the command exits 1, naming the frames that differ.

```bash
helios verify page.html --duration 12
```

With `--cues`, it also checks timed text: every lyric word or caption in the file must be on screen during its time. Each cue is sampled just after it starts, in the middle and just before it ends, all in one page session. A cue passes when each of its words shows in at least one of those frames, so a line revealed word by word passes. Matching ignores case, punctuation and accents.

```bash
helios verify page.html --duration 182 --cues lyrics.srt
# 6 sampled frames are identical rendered in order and in reverse: each frame depends only on t.
# 417/417 cues on screen at their time.
```

Text counts as on screen in two cases:
- It is DOM or SVG text that is rendered (not `display: none`, `visibility: hidden` or opacity 0) and at least 10% opaque, counting its ancestors' opacity and its colour's alpha. At least half of it must also lie inside the frame and inside any container whose overflow clips it.
- The page declared it drawn for that frame with `window.heliosDrawnText?.add(text)`. Canvas pages use this. The check sets `window.heliosDrawnText` to a new `Set` before each frame. During a normal render it is undefined, so the call does nothing.

The check confirms that each word is present at its time. It doesn't check that the word is easy to read: use `helios sheet` for that.

With `--shots`, it samples the first, middle and last frame of every shot in a shot table instead of `--samples` evenly spaced frames. It can compare a frame with a reference image, hold each shot to a render budget, and check that a rendered clip shows what the page draws:

```bash
helios verify page.html --shots shots.json                                   # before a long render
helios render page.html -o out.mp4 --duration 6 --fps 24
helios verify page.html --shots shots.json --clip out.mp4 --sheet shots.png   # then check the file
```

```json
{
  "fps": 24,
  "maxFrameMs": 250,
  "shots": [
    { "name": "approach", "start": 0, "end": 2, "at": 1, "reference": "refs/approach.png", "maxReferenceDifference": 1 },
    { "name": "night", "start": 2, "end": 6 }
  ]
}
```

- **Shots**: `name`, `start` and `end` in seconds, listed in order. `end` is exclusive, so a shot that ends at 2 and one that starts at 2 share no frame. Shots may overlap (a crossfade). `at` picks the moment that stands for the shot instead of its middle frame. A table holds up to 40 shots. Spans that no shot covers are reported, not failed.
- **Reference**: an image path, relative to the table. The page's `at` frame is compared with it, and the share of clearly different pixels is reported. It fails only past the shot's `maxReferenceDifference`, a percentage. A pixel clearly differs when a channel is off by more than 32 of 255 levels, so a slight difference in light doesn't count: `--json` reports it as `shift`, the largest change in any area's average color. An image of another shape is letterboxed.
- **Budget**: `maxFrameMs` fails any shot whose sampled frames take longer than that to draw and capture (the median). The time depends on the machine, so leave headroom. The report also estimates the time to draw every frame on one worker.
- **Clip** (`--clip`): the same frames, decoded from the video. Each is compared with the page and with the clip's neighbouring frames, so a clip that is one frame late or early fails even when the two frames look alike. (Where almost nothing moves, it can still pass.) A changed grade, missing frames, and a different size or frame rate, fail too.
- **Sheet** (`--sheet`): one PNG with a row per shot: reference, page, clip, and their difference ×4. A failing row is red and shows a failing frame.

Only the sampled frames are checked, at up to 384 px on the long side. A small fault, or one between samples, can pass. Check the rendered file itself: a copy recompressed hard (around CRF 34) can fail on compression damage alone.

**Options**:
- `--duration <seconds>`: The span to sample (default: the composition's).
- `--samples <n>`: The number of frames to compare (default: `6`).
- `--cues <file>`: Timed text that must be on screen at its time. Accepts an `.srt` file, a `.vtt` file, or a `.json` file holding an array of `{ "text", "start", "end" }` in seconds. The JSON can also be an object whose `cues` or `words` array holds those, and `w`, `t0` and `t1` work as aliases.
- `--shots <file>`: A shot table, as above. It can't be combined with `--crop`.
- `--clip <video>`, `--sheet <png>`: With `--shots`, as above.
- `--json`: Print one JSON object, `{ ok, purity: { ok, samples, differing, noisy, message }, shots?: { ok, fps, shots: [{ name, start, end, hero, frames, frameMs, reference?, clip? }], estimatedRenderSeconds, uncovered, problems, message }, cues?: { ok, total, shown, missing: [{ text, start, end, seen }], message } }`. It exits 1 when `ok` is false. Argument and page errors go to stderr as `Verify failed: <reason>`, with no JSON.
- `--width`, `--height`, `--crop`, `--gpu`/`--no-gpu`: As for `still`.

### `helios check`

Checks a rendered video file before you deliver it. It prints one line per check and exits 1 when a check fails or the file can't be read.

```bash
helios check out.mp4 [--json]
```

- **Video and audio**: the codec, size, frame rate, pixel format, and the audio stream (or none).
- **Color**: the matrix, primaries, transfer and range tags. An untagged Y'CbCr video is a warning: players guess, and often show it washed out.
- **Length**: the frames actually decoded against the file's duration × frame rate. A mismatch (dropped or repeated frames, or audio that runs past the picture) is a warning.
- **Flashes** (WCAG 2.3.1): more than 3 flashes, or more than 3 saturated red flashes, in any one second fails. A flash is a pair of opposing changes in relative luminance of at least 10% where the darker state is below 0.8. It counts when the area flashing together covers at least a quarter of a 10° visual field, taken as a window one third of the frame's width and height.

**Options**:
- `--json`: Print exactly one JSON object (`ok`, `file`, `video`, `audio`, `flash`, `problems`, `warnings`) for a pass or a fail. When the file can't be read, nothing goes to stdout and `Check failed: <reason>` goes to stderr.

### `helios analyze`

Analyzes a song into a beat map, so a video can cut and move on the music. It decodes the audio with ffmpeg and calls no model.

```bash
helios analyze song.mp3
# Wrote song.beats.json: 131.6 BPM (129.2–133.9), 412 beats, 103 bars, 14 hits, 5 sections
```

**Options**:
- `-o, --output <path>`: The output file (default: `<audio name>.beats.json` next to the audio).
- `--fps <n>`: Frames per second of the loudness envelopes (default: `30`).
- `--tempo-range <min:max>`: The BPM range to search (default: `70:180`). If the beats come out at half or double time, narrow it, e.g. `--tempo-range 120:180`.
- `--beats-per-bar <n>`: Beats in a bar (default: `4`).

**The file** (all times in seconds of audio time):
- `beats`: every beat. Songs drift (one went from 131.5 to 133.9 BPM), so the beats follow a local tempo, fitted on 20 s windows every 5 s, and each one is moved to the drum onset within 30 ms of it. A beat with no drum onset that close (an intro, a break, a half-time bar) is placed evenly between the snapped beats either side, or extrapolated from the nearest ones at the start and end of the song. Don't rebuild them from `bpm`: one fixed BPM ends up more than a beat off.
- `tempo`: the tempo every 5 s. `bpm` is its median.
- `downbeats`: the beats that start bars; bar k starts at `downbeats[k]`. `downbeatMethod` says how beat 1 was chosen: `harmony` (where the chords change) or `kick` (where the kick hits hardest).
- `hits`: the big moments (drops, impacts), each `{ t, score }` with a score from 0.22 to 1, on a downbeat when one is near. A hit is a jump in loudness (the mix, the drums or the bass). Where a riser lands, the kick and sub band and the riser's own climb count too, because the riser makes the build as loud as the drop. Nothing on a riser's or swell's rising edge is a hit.
- `risers`: `{ t0, t1 }` climbs of at least 1 s, above the bass or above 4 kHz, that land on a hit (`t1` is the hit). `t0` is where the climb rises above the rest of the mix, which can be later than where the riser starts.
- `sections`: `{ t0, t1, energy }` spans where the track changes, on bar lines. They come from a heuristic over loudness, harmony and whether the drums play, and they carry no names. A hit on a bar line starts a section, and so do the drums starting or stopping for two whole bars, as long as sections stay at least 4 bars long (2 for the first and last).
- `onsets`: kick (30–150 Hz), snare (150 Hz–5 kHz) and hat (6–16 kHz) onsets. A snare or hat at the same moment as a kick counts as the kick. Clicks (typing or UI ticks, whose energy is gone within about 8 ms) are not drum onsets.
- `envelope`: `level`, `low`, `mid` and `high` loudness, one value per frame at `fps`, each from 0 (48 dB below the loudest moment) to 1.

### `helios merge`

Merges multiple video files into a single output file without re-encoding.

```bash
helios merge <output> [inputs...]
```

**Arguments**:
- `<output>`: Path to the output video file (e.g., `final.mp4`).
- `[inputs...]`: List of input video files to merge (e.g., `part1.mp4 part2.mp4`).

### `helios studio`

Launches the Helios Studio development server.

```bash
helios studio [options]
```

**Behavior**:
Starts a local development server for visual editing of your compositions.
