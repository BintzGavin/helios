import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { cellSize, checkClipFrame, pixelDifference, planShots, readShotFile, uncoveredSpans } from '../shots.js';

let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-shots-')); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const table = (content: unknown) => {
  const file = path.join(dir, 'shots.json');
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
};
const read = (content: unknown) => () => readShotFile(table(content));

describe('readShotFile', () => {
  it('reads an object or a bare array, and resolves references next to the table', () => {
    fs.writeFileSync(path.join(dir, 'front.png'), 'x');
    expect(readShotFile(table({ fps: 24, maxFrameMs: 120, shots: [{ name: 'a', start: 0, end: 2, at: 1, reference: 'front.png', maxReferenceDifference: 3 }] }))).toEqual({
      fps: 24, maxFrameMs: 120,
      shots: [{ name: 'a', start: 0, end: 2, at: 1, reference: path.join(dir, 'front.png'), maxReferenceDifference: 3 }],
    });
    expect(readShotFile(table([{ name: 'a', start: 0, end: 2 }]))).toEqual({ shots: [{ name: 'a', start: 0, end: 2 }] });
  });

  it('names what is wrong with a table', () => {
    expect(() => readShotFile(path.join(dir, 'nope.json'))).toThrow(/Could not read .*nope\.json: no such file/);
    expect(read('{')).toThrow(/not valid JSON/);
    expect(read({ shots: [] })).toThrow(/holds no shots/);
    expect(read([{ start: 0, end: 1 }])).toThrow(/shot 1 needs a "name"/);
    expect(read([{ name: 'a', start: 0 }])).toThrow(/"a" needs "start" and "end"/);
    expect(read([{ name: 'a', start: 0, end: '2' }])).toThrow(/"end" must be a number, 0 or more \(got "2"\)/);
    expect(read([{ name: 'a', start: 2, end: 2 }])).toThrow(/ends \(2s\) before it starts/);
    expect(read([{ name: 'a', start: 0, end: 2, at: 2 }])).toThrow(/"at" \(2s\) is outside the shot/);
    expect(read([{ name: 'a', start: 0, end: 1 }, { name: 'a', start: 1, end: 2 }])).toThrow(/"a" is listed twice/);
    expect(read([{ name: 'b', start: 1, end: 2 }, { name: 'a', start: 0, end: 1 }])).toThrow(/list shots in order/);
    expect(read([{ name: 'a', start: 0, end: 1, reference: 'gone.png' }])).toThrow(/reference gone\.png does not exist/);
    expect(read([{ name: 'a', start: 0, end: 1, maxReferenceDifference: 2 }])).toThrow(/but no "reference"/);
    expect(read({ fps: 0, shots: [{ name: 'a', start: 0, end: 1 }] })).toThrow(/"fps" must be a number above 0/);
  });
});

describe('planShots', () => {
  it('gives each frame to one shot, with the end exclusive', () => {
    const [a, b] = planShots([{ name: 'a', start: 0, end: 1.5 }, { name: 'b', start: 1.5, end: 3 }], 24);
    expect([a.first, a.last, b.first, b.last]).toEqual([0, 35, 36, 71]);
    expect(a.frames).toEqual([0, 17, 35]);
  });

  it('is not thrown off by float error or times between frames', () => {
    // 0.1 * 30 = 3.0000000000000004, 0.7 * 30 = 21, 0.29 * 100 = 28.999999999999996
    expect(planShots([{ name: 'a', start: 0.1, end: 0.7 }], 30)[0]).toMatchObject({ first: 3, last: 20 });
    expect(planShots([{ name: 'a', start: 0, end: 1, at: 0.29 }], 100)[0].hero).toBe(29);
    expect(planShots([{ name: 'a', start: 0.11, end: 0.15 }], 30)[0]).toMatchObject({ first: 4, last: 4, frames: [4] });
  });

  it('rejects a shot that holds no frame', () => {
    expect(() => planShots([{ name: 'blip', start: 0.11, end: 0.12 }], 30)).toThrow('"blip" is shorter than one frame at 30 fps');
  });
});

it('uncoveredSpans finds gaps and an unlisted tail, but not overlaps or float dust', () => {
  const shots = [{ name: 'a', start: 0, end: 2 }, { name: 'b', start: 1.5, end: 3.0000001 }, { name: 'c', start: 4, end: 5 }];
  expect(uncoveredSpans(shots, 5.01, 30)).toEqual([[3.0000001, 4]]);
  expect(uncoveredSpans(shots, 7, 30)).toEqual([[3.0000001, 4], [5, 7]]);
});

it('cellSize keeps the shape and never enlarges', () => {
  expect(cellSize(1920, 1080)).toEqual({ width: 384, height: 216 });
  expect(cellSize(1080, 1920)).toEqual({ width: 216, height: 384 });
  expect(cellSize(160, 90)).toEqual({ width: 160, height: 90 });
});

describe('checkClipFrame', () => {
  const W = 200, H = 100;
  const check = (page: Buffer, clip: Map<number, Buffer>) => checkClipFrame(10, page, clip, { width: W, height: H });
  /** A grey box on black, softened by `noise` levels the way an encoder does. */
  const box = (x: number, noise = 0, level = 200) => {
    const px = Buffer.alloc(W * H * 3);
    for (let y = 0; y < H; y++) for (let c = 0; c < W; c++) {
      const v = (y >= 40 && y < 60 && c >= x && c < x + 20 ? level : 10) + ((c * 7 + y * 13) % 2 ? noise : -noise);
      px.fill(v, (y * W + c) * 3, (y * W + c) * 3 + 3);
    }
    return px;
  };
  const clip = (...xs: number[]) => new Map(xs.map((x, i) => [9 + i, box(x, 3)] as [number, Buffer]));

  it('accepts encoding noise, moving or held', () => {
    expect(check(box(52), clip(50, 52, 54))).toMatchObject({ verdict: 'match', changed: 0 });
    expect(check(box(50), clip(50, 50, 50)).verdict).toBe('match');
  });

  it('spots a clip that is one frame late or early', () => {
    expect(check(box(50), clip(48, 49, 50))).toMatchObject({ verdict: 'offset', offset: 1 });
    expect(check(box(50), clip(50, 51, 52))).toMatchObject({ verdict: 'offset', offset: -1 });
  });

  it('spots other content, and a frame the clip does not have', () => {
    expect(check(box(50), clip(120, 122, 124)).verdict).toBe('different');
    expect(check(box(50), new Map([[9, box(50)]]))).toEqual({ frame: 10, verdict: 'missing' });
  });

  it('spots a change of light too small to change any one pixel clearly', () => {
    const dimmer = Buffer.from(box(50, 3).map((v) => Math.round(v * 0.86)));
    const result = check(box(50), new Map([[9, dimmer], [10, dimmer], [11, dimmer]]));
    expect(result).toMatchObject({ verdict: 'different', changed: 0 });
    expect(result.shift).toBeGreaterThan(6);
  });

  it('does not call a held shot offset when its colour is wrong', () => {
    const wrong = box(50, 3, 120);
    expect(check(box(50), new Map([[9, wrong], [10, wrong], [11, wrong]])).verdict).toBe('different');
  });
});

it('pixelDifference reports the squared error and counts clearly different pixels', () => {
  const a = Buffer.from([0, 0, 0, 0, 0, 0]);
  expect(pixelDifference(a, Buffer.from([0, 32, 0, 0, 33, 0]), { width: 2, height: 1 })).toEqual({ error: (32 * 32 + 33 * 33) / 6, changed: 50, shift: 32.5 });
});
