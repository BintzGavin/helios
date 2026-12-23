import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--disable-gpu'],
  ...(process.env.HELIOS_TEST_CHROMIUM ? { executablePath: process.env.HELIOS_TEST_CHROMIUM } : {}),
});
const url = new URL('./composition.html', import.meta.url).href;
const hash = value => createHash('sha256').update(value).digest('hex');
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const info = await page.evaluate(() => {
    const p = window.pigmentStudy;
    return { faceCount: p.faceCount, strokeCount: p.strokeCount, maxStrokesPerFace: p.maxStrokesPerFace,
      anchorsValid: p.anchorsValid, signature: p.materialSignature() };
  });
  assert.equal(info.faceCount, 20);
  assert.equal(info.strokeCount, 1100);
  assert.equal(info.maxStrokesPerFace, 55);
  assert.equal(info.anchorsValid, true);
  // Exercise a deliberately non-chronological range crossing every paint pass.
  const times = [0, 1.25, 3, 5.25, 7, 9.5];
  const frame = async t => hash(await page.evaluate(t => {
    window.renderAt(t);
    return document.querySelector('canvas').toDataURL();
  }, t));
  const baseline = new Map();
  for (const t of times) baseline.set(t, await frame(t));
  assert.equal(new Set(baseline.values()).size, times.length, 'Each stage must visibly advance');
  for (const t of [9.5, 0, 7, 1.25, 9.5, 5.25, 3, 0]) {
    assert.equal(await frame(t), baseline.get(t), `Frame at ${t}s depends on seek order`);
  }
  assert.equal(await page.evaluate(() => window.pigmentStudy.materialSignature()), info.signature,
    'Camera, lighting, and stage changes must not regenerate pigment');
  await page.reload();
  assert.equal(await page.evaluate(() => window.pigmentStudy.materialSignature()), info.signature,
    'A fresh renderer must author identical pigment');
  assert.equal(await frame(7), baseline.get(7));
  // A deliberately generous local CPU ceiling, not an exported guarantee.
  // Render/draw + 1px readback forces queued drawing to complete at each seek.
  const measurements = await page.evaluate(() => {
    const ctx = document.querySelector('canvas').getContext('2d');
    const samples = [];
    for (let i = 0; i < 30; i++) {
      const t = 7 + 3*i/29, start = performance.now();
      window.renderAt(t);
      ctx.getImageData(560, 265, 1, 1);
      samples.push(performance.now()-start);
    }
    return samples.sort((a,b)=>a-b);
  });
  const p95 = measurements[Math.ceil(measurements.length*.95)-1];
  assert.ok(p95 < 125, `CPU frame budget exceeded: ${p95.toFixed(1)}ms`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({
    faces: info.faceCount, strokes: info.strokeCount, maxStrokesPerFace: info.maxStrokesPerFace,
    anchorsValid: info.anchorsValid, repeatSeeks: 8, freshRendererMatch: true,
    measuredCPUFrameP95Ms: Math.round(p95*10)/10, cpuBudgetMs: 125,
    stageHashes: Object.fromEntries(baseline),
  }, null, 2));
} finally {
  await browser.close();
}
