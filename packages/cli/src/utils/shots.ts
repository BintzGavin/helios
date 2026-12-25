import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { readMediaInfo } from './video-info.js';

/** One row of a shot table. Times are in seconds; end is exclusive. */
export interface Shot {
  name: string;
  start: number;
  end: number;
  /** The moment that stands for the shot (default: its middle frame). */
  at?: number;
  /** An image to match at that moment, as an absolute path. */
  reference?: string;
  /** Fail when more than this percentage of pixels clearly differs from the reference. */
  maxReferenceDifference?: number;
}

export interface ShotTable {
  shots: Shot[];
  fps?: number;
  /** Render budget: the most milliseconds one frame of any shot may take to draw and capture. */
  maxFrameMs?: number;
}

/** A shot resolved to frame numbers. */
export interface PlannedShot extends Shot {
  first: number;
  last: number;
  hero: number;
  /** The first, hero and last frames, without repeats. */
  frames: number[];
}

export interface PixelDifference {
  /** Mean squared channel error, in levels². Encoding noise stays small; anything that moved does not. */
  error: number;
  /** Percentage of pixels where any channel is off by more than CHANGED_LEVEL. */
  changed: number;
  /** The largest change in any block's average color, in levels: a shift in light or grade. */
  shift: number;
}

export type ClipVerdict = 'match' | 'offset' | 'different' | 'missing';

export interface ClipFrameCheck {
  frame: number;
  verdict: ClipVerdict;
  /** With "offset": the clip shows this frame that many frames late (+1) or early (-1). */
  offset?: number;
  changed?: number;
  shift?: number;
}

export interface ShotResult {
  name: string;
  start: number;
  end: number;
  hero: number;
  frames: number;
  /** Median time to draw and capture one of the shot's sampled frames. */
  frameMs: number;
  reference?: { file: string; changed: number; shift: number; max?: number };
  clip?: ClipFrameCheck[];
}

export interface ShotCheck {
  ok: boolean;
  fps: number;
  shots: ShotResult[];
  /** Every shot's frames × its frameMs: one worker, without encoding. */
  estimatedRenderSeconds: number;
  /** Spans that no shot in the table covers, so nothing here looked at them. */
  uncovered: [number, number][];
  problems: string[];
  message: string;
}

type Size = { width: number; height: number };

/** Three full-size captures per shot, twice over, are held in memory. */
const MAX_SHOTS = 40;
/** Long side of the frames that are compared and shown on the sheet. */
const CELL_SIZE = 384;
/** Averaging down to CELL_SIZE leaves lossy encoding well under this many levels. */
const CHANGED_LEVEL = 32;
/** Percentage of clearly different pixels a clip frame may have and still match its page. */
const MAX_CLIP_CHANGED = 0.1;
/** Encoding noise averages out over a block this wide; a change of light or grade does not. */
const BLOCK_SIZE = 24;
/** Correct clips shift a block by 3 to 4 levels, even at CRF 34. */
const MAX_CLIP_SHIFT = 6;
/** A neighbouring frame must fit this much better before the clip counts as offset. */
const OFFSET_RATIO = 0.6;
/**
 * ...and by at least this much error, so a held shot's encoding noise never does. A small shape
 * drifting one pixel a frame differs from its neighbour by about 2; held frames by about 0.1.
 */
const OFFSET_MARGIN = 1;

const seconds = (t: number) => `${Number(t.toFixed(3))}s`;
const percent = (n: number) => `${Number(n.toFixed(2))}%`;

function numberField(row: any, key: string, where: string, min: number): number | undefined {
  const value = row[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new Error(`${where}: "${key}" must be a number${min === 0 ? ', 0 or more' : ' above 0'} (got ${JSON.stringify(value)})`);
  }
  return value;
}

/** Reads a shot table: an array of shots, or { fps?, maxFrameMs?, shots: [...] }. */
export function readShotFile(file: string): ShotTable {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err: any) {
    throw new Error(`Could not read ${file}: ${err.code === 'ENOENT' ? 'no such file' : err.message}`);
  }
  let data: any;
  try {
    data = JSON.parse(text);
  } catch (err: any) {
    throw new Error(`${file} is not valid JSON: ${err.message}`);
  }
  const rows = Array.isArray(data) ? data : data?.shots;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`${file} holds no shots: expected { "shots": [{ "name", "start", "end" }, …] }`);
  }
  if (rows.length > MAX_SHOTS) throw new Error(`${file} holds ${rows.length} shots; a table holds up to ${MAX_SHOTS}`);

  const names = new Set<string>();
  const shots = rows.map((row: any, i: number): Shot => {
    const name = row?.name;
    if (typeof name !== 'string' || !name.trim()) throw new Error(`${file}: shot ${i + 1} needs a "name"`);
    const where = `${file}: shot "${name}"`;
    if (names.has(name)) throw new Error(`${where} is listed twice`);
    names.add(name);
    const start = numberField(row, 'start', where, 0);
    const end = numberField(row, 'end', where, 0);
    if (start === undefined || end === undefined) throw new Error(`${where} needs "start" and "end", in seconds`);
    if (end <= start) throw new Error(`${where} ends (${seconds(end)}) before it starts (${seconds(start)})`);
    const at = numberField(row, 'at', where, 0);
    if (at !== undefined && (at < start || at >= end)) {
      throw new Error(`${where}: "at" (${seconds(at)}) is outside the shot (${seconds(start)} to ${seconds(end)})`);
    }
    const max = numberField(row, 'maxReferenceDifference', where, 0);
    if (row.reference !== undefined && typeof row.reference !== 'string') throw new Error(`${where}: "reference" must be a file path`);
    if (max !== undefined && row.reference === undefined) throw new Error(`${where} has "maxReferenceDifference" but no "reference"`);
    const reference = row.reference === undefined ? undefined : path.resolve(path.dirname(file), row.reference);
    if (reference && !fs.existsSync(reference)) throw new Error(`${where}: reference ${row.reference} does not exist`);
    return {
      name, start, end,
      ...(at !== undefined ? { at } : {}),
      ...(reference ? { reference } : {}),
      ...(max !== undefined ? { maxReferenceDifference: max } : {}),
    };
  });
  shots.forEach((shot, i) => {
    if (i > 0 && shot.start < shots[i - 1].start) {
      throw new Error(`${file}: shot "${shot.name}" starts before "${shots[i - 1].name}": list shots in order`);
    }
  });

  const table = Array.isArray(data) ? {} : data;
  const fps = numberField(table, 'fps', file, Number.MIN_VALUE);
  const maxFrameMs = numberField(table, 'maxFrameMs', file, Number.MIN_VALUE);
  return { shots, ...(fps !== undefined ? { fps } : {}), ...(maxFrameMs !== undefined ? { maxFrameMs } : {}) };
}

/** Resolves each shot to the frame numbers a render at this rate gives it. */
export function planShots(shots: Shot[], fps: number): PlannedShot[] {
  // The first frame at or after t. The slack absorbs float error: 0.1 * 30 is just over 3.
  const frameFrom = (t: number) => Math.max(0, Math.ceil(t * fps - 1e-6));
  return shots.map((shot) => {
    const first = frameFrom(shot.start);
    const last = frameFrom(shot.end) - 1;
    if (last < first) throw new Error(`Shot "${shot.name}" is shorter than one frame at ${fps} fps`);
    const hero = shot.at === undefined
      ? Math.floor((first + last) / 2)
      : Math.min(last, Math.max(first, Math.floor(shot.at * fps + 1e-6)));
    return { ...shot, first, last, hero, frames: [...new Set([first, hero, last])] };
  });
}

/** The spans between 0 and end that no shot covers, ignoring anything under half a frame. */
export function uncoveredSpans(shots: Shot[], end: number, fps: number): [number, number][] {
  const spans: [number, number][] = [];
  let covered = 0;
  for (const shot of [...shots, { start: end, end }]) {
    if (shot.start - covered > 0.5 / fps) spans.push([covered, shot.start]);
    covered = Math.max(covered, shot.end);
  }
  return spans;
}

/** The size frames are compared and shown at: the page's shape, CELL_SIZE on its long side. */
export function cellSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, CELL_SIZE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function pixelDifference(a: Buffer, b: Buffer, size: Size): PixelDifference {
  let squares = 0;
  let changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    const r = Math.abs(a[i] - b[i]);
    const g = Math.abs(a[i + 1] - b[i + 1]);
    const bl = Math.abs(a[i + 2] - b[i + 2]);
    squares += r * r + g * g + bl * bl;
    if (r > CHANGED_LEVEL || g > CHANGED_LEVEL || bl > CHANGED_LEVEL) changed++;
  }
  return { error: squares / a.length, changed: (changed / (a.length / 3)) * 100, shift: largestShift(a, b, size) };
}

function largestShift(a: Buffer, b: Buffer, { width, height }: Size): number {
  const columns = Math.max(1, Math.round(width / BLOCK_SIZE));
  const rows = Math.max(1, Math.round(height / BLOCK_SIZE));
  const sums = new Float64Array(columns * rows * 3);
  const counts = new Uint32Array(columns * rows);
  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor((y * rows) / height) * columns;
    for (let x = 0; x < width; x++, i += 3) {
      const block = row + Math.floor((x * columns) / width);
      counts[block]++;
      for (let c = 0; c < 3; c++) sums[block * 3 + c] += a[i + c] - b[i + c];
    }
  }
  return sums.reduce((most, sum, i) => Math.max(most, Math.abs(sum) / counts[Math.floor(i / 3)]), 0);
}

/**
 * Checks one page frame against the clip. The clip's neighbouring frames are the control: when
 * one of them fits the page clearly better, the clip is a frame off, which a difference
 * threshold alone would miss in slow motion.
 */
export function checkClipFrame(frame: number, page: Buffer, clip: Map<number, Buffer>, size: Size): ClipFrameCheck {
  const same = clip.get(frame);
  if (!same) return { frame, verdict: 'missing' };
  const { error, changed, shift } = pixelDifference(page, same, size);
  for (const offset of [1, -1]) {
    const neighbour = clip.get(frame + offset);
    if (!neighbour) continue;
    const other = pixelDifference(page, neighbour, size).error;
    if (other < error * OFFSET_RATIO && error - other > OFFSET_MARGIN) return { frame, verdict: 'offset', offset, changed, shift };
  }
  return { frame, verdict: changed > MAX_CLIP_CHANGED || shift > MAX_CLIP_SHIFT ? 'different' : 'match', changed, shift };
}

function describeFault(check: ClipFrameCheck): string {
  if (check.verdict === 'missing') return 'is missing';
  if (check.verdict === 'offset') return `is one frame ${check.offset! > 0 ? 'late' : 'early'}`;
  return check.changed! > MAX_CLIP_CHANGED
    ? `differs in ${percent(check.changed!)} of pixels`
    : `is off by up to ${Math.round(check.shift!)} levels in color or brightness`;
}

/** Runs ffmpeg, feeding it input if given, and returns its stdout. */
function runFfmpeg(args: string[], input?: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg.path, ['-v', 'error', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let errors = '';
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.on('error', reject);
    child.stdin.on('error', () => { /* ffmpeg quit early; its exit code says why */ });
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(errors.trim() || `ffmpeg exited with ${code}`))));
    child.stdin.end(input);
  });
}

/**
 * H.264 keeps color at half resolution, which smears saturated edges. Every image goes through
 * the same loss before it is compared, so that a correct clip differs by almost nothing.
 */
const HALVE_COLOR = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
const FROM_BT709 = 'in_color_matrix=bt709:in_range=tv:flags=area';
const RAW = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];

/** A captured PNG as RGB pixels at the comparison size. */
export async function shrinkPng(png: Buffer, size: Size): Promise<Buffer> {
  return runFfmpeg(['-f', 'png_pipe', '-i', 'pipe:0', '-vf', `${HALVE_COLOR},scale=${size.width}:${size.height}:${FROM_BT709}`, ...RAW], png);
}

/** A reference image as RGB pixels, letterboxed to the comparison size. */
export async function readReference(file: string, size: Size): Promise<Buffer> {
  const fit = `${HALVE_COLOR},scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease:${FROM_BT709},format=rgb24,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`;
  const pixels = await runFfmpeg(['-i', file, '-frames:v', '1', '-vf', fit, ...RAW]);
  if (pixels.length !== size.width * size.height * 3) throw new Error(`Could not read the reference image ${file}`);
  return pixels;
}

/** Decodes the given frames of a video, and the ones either side, as RGB pixels. */
export async function readClipFrames(file: string, stream: number, frames: number[], size: Size): Promise<Map<number, Buffer>> {
  const wanted = [...new Set(frames.flatMap((n) => [n - 1, n, n + 1]))].filter((n) => n >= 0).sort((a, b) => a - b);
  const select = wanted.map((n) => `eq(n,${n})`).join('+');
  const pixels = await runFfmpeg([
    '-i', file, '-map', `0:v:${stream}`,
    '-vsync', '0',
    '-vf', `select='${select}',format=yuv420p,scale=${size.width}:${size.height}:flags=area`,
    '-frames:v', String(wanted.length),
    ...RAW,
  ]);
  // Frames come out in order, so a short clip is only missing the last of them.
  const bytes = size.width * size.height * 3;
  return new Map(wanted.slice(0, Math.floor(pixels.length / bytes)).map((n, i) => [n, pixels.subarray(i * bytes, (i + 1) * bytes)]));
}

export async function readClipInfo(file: string): Promise<Size & { fps: number; stream: number; duration: number | null }> {
  const { video, duration } = await readMediaInfo(file, ffmpeg.path);
  if (!video || !video.fps || !video.width || !video.height) throw new Error(`${file} has no video stream Helios can read`);
  return { width: video.width, height: video.height, fps: video.fps, stream: video.index, duration };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface ShotCheckInput {
  table: ShotTable;
  planned: PlannedShot[];
  fps: number;
  page: Size;
  /** Full-size PNG captures by frame number. */
  captures: Map<number, Buffer>;
  /** Milliseconds each capture of a frame took. */
  timings: Map<number, number[]>;
  clip?: string;
  /** Where to write the comparison sheet. */
  sheet?: string;
}

/** Checks sampled page frames against the table's references and budget, and a rendered clip. */
export async function checkShots(input: ShotCheckInput): Promise<ShotCheck> {
  const { table, planned, fps, page } = input;
  const size = cellSize(page.width, page.height);
  const problems: string[] = [];

  const pixels = new Map<number, Buffer>();
  for (const [frame, png] of input.captures) pixels.set(frame, await shrinkPng(png, size));

  let clip: Map<number, Buffer> | undefined;
  let end = Math.max(...planned.map((shot) => shot.end));
  if (input.clip) {
    const info = await readClipInfo(input.clip);
    if (Math.abs(info.fps - fps) > 0.01) problems.push(`The clip runs at ${info.fps} fps, but the shot table is for ${fps} fps.`);
    if (info.width !== page.width || info.height !== page.height) {
      problems.push(`The clip is ${info.width}x${info.height}, but the page was drawn at ${page.width}x${page.height}.`);
    }
    if (info.duration !== null) end = Math.max(end, info.duration);
    clip = await readClipFrames(input.clip, info.stream, planned.flatMap((shot) => shot.frames), size);
  }

  const rows: SheetRow[] = [];
  const shots: ShotResult[] = [];
  for (const shot of planned) {
    const frameMs = Math.round(median(shot.frames.flatMap((n) => input.timings.get(n) ?? [])) * 10) / 10;
    const result: ShotResult = { name: shot.name, start: shot.start, end: shot.end, hero: shot.hero, frames: shot.last - shot.first + 1, frameMs };
    if (table.maxFrameMs !== undefined && frameMs > table.maxFrameMs) {
      problems.push(`"${shot.name}" takes ${frameMs} ms a frame, over the ${table.maxFrameMs} ms budget.`);
    }

    let reference: Buffer | undefined;
    if (shot.reference) {
      reference = await readReference(shot.reference, size);
      const { changed, shift } = pixelDifference(pixels.get(shot.hero)!, reference, size);
      const max = shot.maxReferenceDifference;
      result.reference = { file: shot.reference, changed, shift, ...(max !== undefined ? { max } : {}) };
      if (max !== undefined && changed > max) {
        problems.push(`"${shot.name}" differs from its reference in ${percent(changed)} of pixels at ${seconds(shot.hero / fps)}; it allows ${percent(max)}.`);
      }
    }

    let shown = shot.hero;
    if (clip) {
      const checks = shot.frames.map((n) => checkClipFrame(n, pixels.get(n)!, clip!, size));
      result.clip = checks;
      const bad = checks.filter((check) => check.verdict !== 'match');
      if (bad.length > 0) {
          problems.push(`"${shot.name}" is not what the page draws: in the clip, ${bad.map((check) => `frame ${check.frame} ${describeFault(check)}`).join(', ')}.`);
        // Show the evidence, unless the usual frame already is.
        if (!bad.some((check) => check.frame === shot.hero)) shown = bad[0].frame;
      }
    }
    shots.push(result);
    rows.push({ shot, result, frame: shown, page: pixels.get(shown)!, reference, clip: clip?.get(shown) });
  }

  const uncovered = uncoveredSpans(planned, end, fps);
  const estimatedRenderSeconds = Math.round(shots.reduce((sum, shot) => sum + shot.frames * shot.frameMs, 0) / 100) / 10;
  if (input.sheet) fs.writeFileSync(input.sheet, await drawShotSheet(rows, size, fps, clip !== undefined));

  const facts = [
    `${shots.length} shot${shots.length === 1 ? '' : 's'}, ${input.captures.size} frames checked`,
    `slowest shot ${Math.max(...shots.map((shot) => shot.frameMs))} ms a frame`,
    `about ${estimatedRenderSeconds}s to draw every frame on one worker`,
  ].join('; ');
  const gaps = uncovered.length > 0
    ? `\nNo shot covers ${uncovered.map(([a, b]) => `${seconds(a)} to ${seconds(b)}`).join(', ')}, so nothing there was checked.`
    : '';
  const ok = problems.length === 0;
  const message = ok
    ? `${facts}.${clip ? ' The clip matches the page at every one.' : ''}${gaps}`
    : `Shot problems (${facts}):\n${problems.map((problem) => `- ${problem}`).join('\n')}${gaps}`;
  return { ok, fps, shots, estimatedRenderSeconds, uncovered, problems, message };
}

interface SheetRow {
  shot: PlannedShot;
  result: ShotResult;
  frame: number;
  page: Buffer;
  reference?: Buffer;
  clip?: Buffer;
}

/** One row per shot: the reference (when any shot has one), the page, the clip, and their difference. */
async function drawShotSheet(rows: SheetRow[], size: Size, fps: number, hasClip: boolean): Promise<Buffer> {
  // Loaded here so commands that draw no sheet don't pay for the native module.
  const { createCanvas } = await import('@napi-rs/canvas');
  const hasReference = rows.some((row) => row.reference);
  const columns = [...(hasReference ? ['reference'] : []), 'page', ...(hasClip ? ['clip', 'page vs clip ×4'] : [])];
  const gap = 8;
  const label = 24;
  const canvas = createCanvas(columns.length * (size.width + gap) + gap, rows.length * (size.height + label + gap) + label + gap);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#16161a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'middle';

  const x = (column: number) => gap + column * (size.width + gap);
  const put = (pixels: Buffer, column: number, y: number) => {
    const image = ctx.createImageData(size.width, size.height);
    for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
      image.data[j] = pixels[i];
      image.data[j + 1] = pixels[i + 1];
      image.data[j + 2] = pixels[i + 2];
      image.data[j + 3] = 255;
    }
    ctx.putImageData(image, x(column), y);
  };

  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  columns.forEach((name, i) => ctx.fillText(name, x(i), gap + label / 2));

  rows.forEach((row, r) => {
    const top = gap + label + r * (size.height + label + gap);
    const check = row.result.clip?.find((c) => c.frame === row.frame);
    const failed = check !== undefined && check.verdict !== 'match';
    const { reference } = row.result;
    const facts = [
      `${row.shot.name}`,
      `${seconds(row.shot.start)}–${seconds(row.shot.end)}`,
      `frame ${row.frame} (${seconds(row.frame / fps)})`,
      ...(check ? [failed ? `CLIP ${describeFault(check).toUpperCase()}` : 'clip matches page'] : []),
      ...(reference ? [`page differs from reference in ${percent(reference.changed)} of pixels`] : []),
      `${row.result.frameMs} ms to draw`,
    ].join(' · ');
    ctx.fillStyle = failed ? '#ff6b6b' : '#d8d8e0';
    ctx.fillText(facts, gap, top + label / 2, canvas.width - 2 * gap);

    const y = top + label;
    let column = 0;
    if (hasReference) {
      if (row.reference) put(row.reference, column, y);
      // A failing row can show another frame than the one its reference is for.
      const note = !row.reference ? 'no reference' : row.frame !== row.shot.hero ? `reference is for frame ${row.shot.hero}` : '';
      if (note) {
        ctx.fillStyle = '#16161a';
        ctx.fillRect(x(column), y, ctx.measureText(note).width + 16, label);
        ctx.fillStyle = '#d8d8e0';
        ctx.fillText(note, x(column) + 8, y + label / 2);
      }
      column++;
    }
    put(row.page, column++, y);
    if (hasClip && row.clip) {
      put(row.clip, column++, y);
      put(Buffer.from(row.page.map((v, i) => Math.min(255, Math.abs(v - row.clip![i]) * 4))), column, y);
    }
  });
  return canvas.toBuffer('image/png');
}
