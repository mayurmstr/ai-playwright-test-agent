/**
 * Visual regression: pixel diff unit tests plus the full baseline lifecycle
 * (create, match, mismatch with diff images, update) against a local fixture.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { comparePngs, baselineName } from '../src/engine/visual.js';
import { engine, here, tmpDir } from './support.js';

const APP = pathToFileURL(path.join(here, 'fixtures', 'app.html')).href;

function png(width, height, paint) {
  const img = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const [r, g, b] = paint(x, y);
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(img);
}

test('comparePngs counts differing pixels and reports size changes', () => {
  const white = png(10, 10, () => [255, 255, 255]);
  const oneBlack = png(10, 10, (x, y) => (x === 0 && y === 0 ? [0, 0, 0] : [255, 255, 255]));
  assert.equal(comparePngs(white, white).diffPixels, 0);
  const r = comparePngs(white, oneBlack);
  assert.equal(r.diffPixels, 1);
  assert.equal(r.ratio, 0.01);
  assert.equal(r.sizeMismatch, null);
  assert.ok(PNG.sync.read(r.diffPng).width === 10);
  const bigger = comparePngs(white, png(12, 10, () => [255, 255, 255]));
  assert.deepEqual(bigger.sizeMismatch, { expected: '10x10', actual: '12x10' });
  assert.ok(bigger.diffPixels > 0, 'the padded area counts as different');
});

test('baseline names are file-safe and include browser and platform', () => {
  assert.equal(baselineName('home page', { browser: 'chromium', platform: 'linux' }), 'home-page-chromium-linux.png');
  assert.equal(baselineName('../x/y.png', { browser: 'webkit', platform: 'darwin' }), 'x-y-webkit-darwin.png');
});

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

test('baseline lifecycle: create, match, mismatch with diff images, update', async () => {
  const suiteDir = tmpDir('qa-visual-suite-');
  const reportDir = tmpDir('qa-visual-report-');
  fs.mkdirSync(path.join(reportDir, 'screenshots'));
  const exec = { baseDir: suiteDir, reportDir, testId: 'vis', visual: { browser: 'chromium', threshold: 0.001 } };
  const { page, ctx, run } = await engine(browser, { exec });
  await run(`Navigate to "${APP}"`);

  const created = await run('Verify the page matches the screenshot "app"');
  assert.equal(created.visual.status, 'baseline created');
  const baseline = path.join(suiteDir, '__screenshots__', baselineName('app', { browser: 'chromium' }));
  assert.ok(fs.existsSync(baseline));

  const element = await run('Verify the "total" element matches the screenshot "total"');
  assert.equal(element.visual.status, 'baseline created');
  assert.equal(element.locator, 'testid=total');

  const same = await run('Verify the page matches the screenshot "app"');
  assert.equal(same.visual.status, 'compared');
  assert.equal(same.visual.diffPixels, 0);

  await page.evaluate(() => { document.querySelector('h1').style.background = 'red'; });
  const error = await run('Verify the page matches the screenshot "app"').catch((e) => e);
  assert.match(error.message, /differs from its baseline/);
  assert.equal(error.record.visual.status, 'mismatch');
  for (const kind of ['expected', 'actual', 'diff']) {
    assert.ok(fs.existsSync(path.join(reportDir, error.record.visual[kind])), `${kind} image written to the report`);
  }

  // A looser threshold accepts the same change.
  ctx.exec.visual = { ...ctx.exec.visual, threshold: 0.5 };
  assert.equal((await run('Verify the page matches the screenshot "app"')).visual.status, 'compared');

  // --update-snapshots rewrites the baseline, after which strict comparison passes.
  ctx.exec.visual = { ...ctx.exec.visual, threshold: 0.001, update: true };
  assert.equal((await run('Verify the page matches the screenshot "app"')).visual.status, 'baseline updated');
  ctx.exec.visual = { ...ctx.exec.visual, update: false };
  assert.equal((await run('Verify the page matches the screenshot "app"')).visual.diffPixels, 0);
  fs.rmSync(suiteDir, { recursive: true, force: true });
  fs.rmSync(reportDir, { recursive: true, force: true });
});
