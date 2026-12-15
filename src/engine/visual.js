/**
 * Visual regression: compares a screenshot of the page (or one element) with a
 * stored baseline PNG using a pixel diff.
 *
 * Baselines live next to the suite in __screenshots__/<name>-<browser>-<platform>.png.
 * The browser and OS are part of the name because font rendering and
 * anti-aliasing differ between them: a baseline taken on macOS will never match
 * Linux CI pixel for pixel, so each platform keeps its own.
 *
 * The first run for a name writes the baseline and passes ("baseline created").
 * `--update-snapshots` overwrites baselines instead of comparing. A comparison
 * fails when more than `threshold` (a fraction, default 0.001 = 0.1%) of the
 * pixels differ; the actual, expected and diff images are copied into the
 * report so the HTML dashboard can show them side by side.
 */
import fs from 'node:fs';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { slug } from '../util/hash.js';

export const DEFAULT_VISUAL_THRESHOLD = 0.001;

/** File-system-safe baseline name that still reads like what the user wrote. */
export function baselineName(name, { browser = 'chromium', platform = process.platform } = {}) {
  const safe = String(name).trim().replace(/\.png$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'screenshot';
  return `${safe}-${browser}-${platform}.png`;
}

/**
 * Pixel-diffs two PNG buffers. Images of different sizes are compared on a
 * canvas of the larger size, so the size change itself shows up as diff pixels.
 * `colorThreshold` is pixelmatch's per-pixel colour tolerance (0..1).
 */
export function comparePngs(expectedBuf, actualBuf, { colorThreshold = 0.1 } = {}) {
  const expected = PNG.sync.read(expectedBuf);
  const actual = PNG.sync.read(actualBuf);
  const width = Math.max(expected.width, actual.width);
  const height = Math.max(expected.height, actual.height);
  const pad = (img) => {
    if (img.width === width && img.height === height) return img.data;
    const out = new PNG({ width, height });
    out.data.fill(0);
    PNG.bitblt(img, out, 0, 0, img.width, img.height, 0, 0);
    return out.data;
  };
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(pad(expected), pad(actual), diff.data, width, height, { threshold: colorThreshold });
  return {
    diffPixels,
    totalPixels: width * height,
    ratio: diffPixels / (width * height),
    sizeMismatch: expected.width !== actual.width || expected.height !== actual.height
      ? { expected: `${expected.width}x${expected.height}`, actual: `${actual.width}x${actual.height}` }
      : null,
    diffPng: PNG.sync.write(diff),
  };
}

/**
 * Runs one visual assertion. `locator` is null for a full-viewport check.
 * Returns a step outcome ({ visual, note }); throws with `error.record.visual`
 * set when the images differ so the report can still show them.
 */
export async function assertScreenshot(page, locator, name, ctx) {
  const v = ctx.visual || {};
  const file = baselineName(name, { browser: v.browser });
  const baselineDir = path.join(ctx.baseDir || '.', '__screenshots__');
  const baselinePath = path.join(baselineDir, file);
  const options = { animations: 'disabled', caret: 'hide', timeout: ctx.timeout };
  const actualBuf = locator ? await locator.first().screenshot(options) : await page.screenshot(options);

  const reportFile = (kind) => path.join('screenshots', `${ctx.testId || 'test'}-visual-${slug(name)}-${kind}.png`);
  const save = (kind, buf) => {
    const rel = reportFile(kind);
    if (ctx.reportDir) fs.writeFileSync(path.join(ctx.reportDir, rel), buf);
    return rel;
  };

  const exists = fs.existsSync(baselinePath);
  if (!exists || v.update) {
    fs.mkdirSync(baselineDir, { recursive: true });
    fs.writeFileSync(baselinePath, actualBuf);
    const status = exists ? 'baseline updated' : 'baseline created';
    return { note: `${status}: ${path.relative(process.cwd(), baselinePath)}`, visual: { status, baseline: baselinePath, actual: save('actual', actualBuf) } };
  }

  const threshold = v.threshold ?? DEFAULT_VISUAL_THRESHOLD;
  const result = comparePngs(fs.readFileSync(baselinePath), actualBuf);
  const pct = (n) => `${(n * 100).toFixed(3)}%`;
  const visual = {
    status: 'compared', baseline: baselinePath, diffPixels: result.diffPixels, ratio: result.ratio, threshold,
    actual: save('actual', actualBuf),
  };
  if (result.ratio <= threshold && !result.sizeMismatch) {
    return { note: `matches baseline (${pct(result.ratio)} of pixels differ, limit ${pct(threshold)})`, visual };
  }
  visual.status = 'mismatch';
  visual.expected = save('expected', fs.readFileSync(baselinePath));
  visual.diff = save('diff', result.diffPng);
  const size = result.sizeMismatch ? ` Size changed from ${result.sizeMismatch.expected} to ${result.sizeMismatch.actual}.` : '';
  const error = new Error(`Screenshot "${name}" differs from its baseline: ${result.diffPixels} pixels (${pct(result.ratio)}) differ, limit ${pct(threshold)}.${size}\nBaseline: ${baselinePath}\nRun with --update-snapshots to accept the new look.`);
  error.record = { visual };
  throw error;
}
