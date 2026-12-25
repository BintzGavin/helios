/**
 * `helios verify --shots --clip` end to end: a real page rendered to a real H.264 file, then
 * checked against files that are wrong in the ways clips go wrong. Needs a built renderer
 * (npm run build -w packages/renderer).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { Command } from 'commander';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { registerFrameCommands } from '../frames.js';
import { registerRenderCommand } from '../render.js';

const W = 640, H = 360, FPS = 24;

/** A drifting disc, a hard cut to a held red title, then a slow drift of one pixel a frame. */
const PAGE = `<!doctype html><html><head><style>html,body{margin:0;overflow:hidden}</style></head><body>
<canvas id="c" width="${W}" height="${H}"></canvas><script>
  const g = document.getElementById('c').getContext('2d', { willReadFrequently: true });
  window.renderAt = (t) => {
    g.fillStyle = t < 1 ? '#10243f' : t < 2 ? '#ece3d0' : '#20301f';
    g.fillRect(0, 0, ${W}, ${H});
    g.fillStyle = t < 1 ? '#f5b700' : '#d81e05';
    if (t >= 1 && t < 2) { g.font = '800 72px sans-serif'; g.fillText('HOLD', 200, 200); return; }
    g.beginPath(); g.arc(t < 1 ? 100 + t * 400 : 200 + (t - 2) * ${FPS}, 180, 50, 0, 7); g.fill();
  };
</script></body></html>`;

const SHOTS = { fps: FPS, shots: [{ name: 'fast', start: 0, end: 1 }, { name: 'held', start: 1, end: 2 }, { name: 'slow', start: 2, end: 3 }] };

describe('helios verify --shots --clip with a real render', { timeout: 120_000 }, () => {
  let dir: string;
  let exitCode: number | undefined;
  let stdout = '';
  const file = (name: string) => path.join(dir, name);
  const encode = (...args: string[]) => {
    const { status, stderr } = spawnSync(ffmpeg.path, ['-v', 'error', '-y', '-i', file('clip.mp4'), ...args]);
    expect(stderr.toString()).toBe('');
    expect(status).toBe(0);
  };

  beforeEach(() => {
    exitCode = undefined;
    stdout = '';
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { exitCode ??= code; }) as any);
    vi.spyOn(process.stderr, 'write').mockImplementation((() => true) as any);
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: any) => { stdout += String(chunk); return true; }) as any);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-verify-shots-'));
    fs.writeFileSync(file('page.html'), PAGE);
    fs.writeFileSync(file('shots.json'), JSON.stringify(SHOTS));
    const program = new Command();
    registerRenderCommand(program);
    await program.parseAsync(['node', 'helios', 'render', file('page.html'), '-o', file('clip.mp4'), '--duration', '3', '--fps', String(FPS), '--width', String(W), '--height', String(H)]);
  }, 120_000);
  afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  async function verify(clip: string, ...extra: string[]) {
    const program = new Command();
    registerFrameCommands(program);
    await program.parseAsync(['node', 'helios', 'verify', file('page.html'), '--shots', file('shots.json'), '--clip', file(clip), '--width', String(W), '--height', String(H), '--json', ...extra]);
    return JSON.parse(stdout.slice(stdout.indexOf('{\n')));
  }
  const verdicts = (result: any) => Object.fromEntries(result.shots.shots.map((s: any) => [s.name, s.clip.map((c: any) => c.verdict)]));

  it('passes the render, and writes a sheet with a row per shot', async () => {
    const result = await verify('clip.mp4', '--sheet', file('sheet.png'));
    expect(result.shots.problems).toEqual([]);
    expect(verdicts(result)).toEqual({ fast: ['match', 'match', 'match'], held: ['match', 'match', 'match'], slow: ['match', 'match', 'match'] });
    expect(result.shots.uncovered).toEqual([]);
    expect(exitCode).toBeUndefined();
    const png = fs.readFileSync(file('sheet.png'));
    // Page, clip and difference across; three shots down.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([3 * 392 + 8, 3 * 248 + 32]);
  });

  it('catches a clip that is one frame late, even at a pixel a frame', async () => {
    encode('-vf', 'tpad=start=1:start_mode=clone', '-frames:v', '72', file('late.mp4'));
    const result = await verify('late.mp4');
    expect(exitCode).toBe(1);
    // The clip has no frame after its last, so nothing shows that one is late: it just differs.
    expect(verdicts(result).slow.slice(1)).toEqual(['offset', 'different']);
    expect(result.shots.shots[2].clip[1].offset).toBe(1);
    expect(result.shots.problems.join()).toContain('is one frame late');
  });

  it('catches a stale shot, wrong colour and a clip that stops early', async () => {
    encode('-vf', "drawbox=x=300:y=140:w=40:h=40:color=blue:t=fill:enable='between(n,24,47)'", '-t', '2.5', file('bad.mp4'));
    const result = await verify('bad.mp4');
    expect(exitCode).toBe(1);
    expect(verdicts(result)).toEqual({ fast: ['match', 'match', 'match'], held: ['different', 'different', 'different'], slow: ['match', 'match', 'missing'] });
  });

  it('catches a clip with a different grade, and accepts a more compressed one', async () => {
    encode('-vf', 'eq=brightness=-0.06', file('dark.mp4'));
    encode('-crf', '28', file('small-file.mp4'));
    expect(verdicts(await verify('dark.mp4')).held).toEqual(['different', 'different', 'different']);
    exitCode = undefined;
    stdout = '';
    expect((await verify('small-file.mp4')).shots.problems).toEqual([]);
    expect(exitCode).toBeUndefined();
  });

  it('reports a clip of another size or frame rate', async () => {
    encode('-vf', 'scale=320:180', '-r', '12', file('small.mp4'));
    const { shots } = await verify('small.mp4');
    expect(shots.problems[0]).toBe('The clip runs at 12 fps, but the shot table is for 24 fps.');
    expect(shots.problems[1]).toBe('The clip is 320x180, but the page was drawn at 640x360.');
  });
});
