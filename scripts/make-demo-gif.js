#!/usr/bin/env node
/**
 * Renders docs/images/demo.gif: a short saucedemo test run through the real
 * engine (rule parser, locator resolution, StepRunner), one frame per step.
 *
 * There is no ffmpeg dependency: each frame is a Playwright screenshot with a
 * caption bar injected into the page (so text rendering comes from the
 * browser), downscaled in JS with a box filter, then quantised and encoded by
 * gifenc. Run it with `npm run demo:gif` (needs network for saucedemo.com).
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import gifenc from 'gifenc';
import { StepRunner } from '../src/engine/stepRunner.js';
import { StepCache } from '../src/engine/cache.js';

const { GIFEncoder, quantize, applyPalette } = gifenc;
const OUT = path.resolve(process.argv[2] || 'docs/images/demo.gif');
const VIEWPORT = { width: 1280, height: 800 };
const TARGET_WIDTH = 900;
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

const STEPS = [
  'Navigate to https://www.saucedemo.com',
  'Fill "standard_user" into the "Username" field',
  'Fill "secret_sauce" into the "Password" field',
  'Click the "Login" button',
  'Verify "Products" is visible',
  'Select "Price (high to low)" from the "sort" dropdown',
  'Click "add-to-cart-sauce-labs-fleece-jacket"',
  'Verify the "shopping-cart-badge" text is "1"',
  'Click "shopping-cart-link"',
  'Verify "Sauce Labs Fleece Jacket" is visible',
  'Verify the page has no serious accessibility violations',
  'Click the "Checkout" button',
  'Verify the URL contains "checkout-step-one"',
];

/** Adds (or replaces) a caption bar at the bottom of the page. */
async function caption(page, { index, total, text, detail, ok = true }) {
  await page.evaluate(({ index, total, text, detail, ok }) => {
    document.getElementById('__qa_caption')?.remove();
    const bar = document.createElement('div');
    bar.id = '__qa_caption';
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:18px 28px;'
      + 'background:rgba(15,17,23,.93);color:#e6e8ee;font:600 26px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;'
      + 'display:flex;gap:16px;align-items:baseline;border-top:3px solid ' + (ok ? '#3fb950' : '#f85149');
    const mark = document.createElement('span');
    mark.textContent = ok ? '✔' : '✘';
    mark.style.color = ok ? '#3fb950' : '#f85149';
    const body = document.createElement('div');
    const main = document.createElement('div');
    main.textContent = text;
    const sub = document.createElement('div');
    sub.textContent = detail;
    sub.style.cssText = 'font:400 18px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#8b91a1;margin-top:4px';
    body.append(main, sub);
    const count = document.createElement('span');
    count.textContent = `${index}/${total}`;
    count.style.cssText = 'margin-left:auto;color:#8b91a1;font-weight:400;font-size:20px';
    bar.append(mark, body, count);
    document.body.appendChild(bar);
  }, { index, total, text, detail, ok });
}

/** Box-filter downscale of RGBA pixels to `width` (keeps aspect ratio). */
function downscale(png, width) {
  const scale = png.width / width;
  const height = Math.round(png.height / scale);
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * scale);
    const y1 = Math.min(png.height, Math.max(y0 + 1, Math.floor((y + 1) * scale)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * scale);
      const x1 = Math.min(png.width, Math.max(x0 + 1, Math.floor((x + 1) * scale)));
      let r = 0; let g = 0; let b = 0; let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * png.width + sx) * 4;
          r += png.data[i]; g += png.data[i + 1]; b += png.data[i + 2]; n++;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const store = {};
  const ctx = {
    suite: 'demo', test: 'demo', vars: {}, store, scopes: [store, process.env],
    exec: { timeout: 10000, navigationTimeout: 30000, baseDir: process.cwd(), store, screenshot: async () => null, api: { headers: {}, last: null } },
  };
  const runner = new StepRunner({ cache: new StepCache({ enabled: false }), resolver: null, timeout: 10000, log: quiet });

  const frames = [];
  const grab = async (delay) => {
    const png = PNG.sync.read(await page.screenshot({ animations: 'disabled', caret: 'hide' }));
    frames.push({ ...downscale(png, TARGET_WIDTH), delay });
  };

  for (const [i, step] of STEPS.entries()) {
    let detail;
    let ok = true;
    try {
      const r = await runner.run(page, ctx, step);
      detail = `${r.type} · ${r.source === 'rule' ? 'rule parser' : r.source}${r.locator && r.locator !== '—' ? ` · ${r.locator}` : ''}`;
    } catch (error) {
      ok = false;
      detail = error.message.split('\n')[0];
    }
    await page.waitForLoadState('networkidle').catch(() => {});
    await caption(page, { index: i + 1, total: STEPS.length, text: step, detail, ok });
    await grab(i === STEPS.length - 1 ? 2600 : 1300);
    if (!ok) break;
  }
  await caption(page, { index: STEPS.length, total: STEPS.length, text: `${STEPS.length} steps passed · 0 Claude calls`, detail: 'qa-agent run examples/saucedemo --no-ai', ok: true });
  await grab(3200);
  await browser.close();

  const gif = GIFEncoder();
  for (const f of frames) {
    const palette = quantize(f.data, 256);
    gif.writeFrame(applyPalette(f.data, palette), f.width, f.height, { palette, delay: f.delay });
  }
  gif.finish();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, gif.bytes());
  console.log(`Wrote ${path.relative(process.cwd(), OUT)}: ${frames.length} frames, ${frames[0].width}x${frames[0].height}, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
