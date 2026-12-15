/**
 * Accessibility checks with axe-core against local fixtures (axe ships inside
 * the package, so no network is needed).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { evaluateViolations, describeViolations, failingImpacts } from '../src/engine/a11y.js';
import { engine, here } from './support.js';

const url = (name) => pathToFileURL(path.join(here, 'fixtures', name)).href;
const v = (id, impact, nodes = 1) => ({ id, impact, nodes: Array.from({ length: nodes }, () => ({})) });

test('impact levels: all, serious (serious + critical), critical', () => {
  assert.deepEqual(failingImpacts('critical'), ['critical']);
  assert.deepEqual(failingImpacts('serious'), ['serious', 'critical']);
  assert.equal(failingImpacts('all').length, 4);
  const violations = [v('region', 'moderate'), v('color-contrast', 'serious', 3), v('image-alt', 'critical')];
  assert.equal(evaluateViolations(violations, 'all').failing.length, 3);
  const serious = evaluateViolations(violations, 'serious');
  assert.deepEqual(serious.failing.map((x) => x.id), ['color-contrast', 'image-alt']);
  assert.deepEqual(serious.ignored.map((x) => x.id), ['region']);
  assert.deepEqual(evaluateViolations(violations, 'critical').failing.map((x) => x.id), ['image-alt']);
  assert.equal(describeViolations(violations.slice(1)), 'color-contrast (serious, 3 nodes), image-alt (critical, 1 node)');
});

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

test('a clean page passes the strict check', async () => {
  const { run } = await engine(browser, { timeout: 10000 });
  await run(`Navigate to "${url('a11y-clean.html')}"`);
  const r = await run('Verify the page has no accessibility violations');
  assert.equal(r.type, 'assert_a11y');
  assert.equal(r.a11y.failing, 0);
});

test('violations fail with rule ids and counts; full details are kept for the report', async () => {
  const { page, run } = await engine(browser, { timeout: 10000 });
  await run(`Navigate to "${url('app.html')}"`);
  await page.evaluate(() => {
    const img = document.createElement('img');
    img.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    img.id = 'no-alt';
    document.body.appendChild(img);
  });
  const error = await run('Verify the page has no accessibility violations').catch((e) => e);
  assert.match(error.message, /accessibility violation\(s\): .*image-alt \(critical, 1 node\)/);
  const { a11y } = error.record;
  const imageAlt = a11y.violations.find((x) => x.id === 'image-alt');
  assert.ok(imageAlt.helpUrl.startsWith('https://'));
  assert.deepEqual(imageAlt.nodes[0].target, ['#no-alt']);

  // Excluding the offending element removes that violation.
  const excluded = await run('Verify the page has no critical accessibility violations excluding "#no-alt"').catch((e) => e);
  const remaining = excluded.a11y ?? excluded.record?.a11y;
  assert.ok(!remaining.violations.some((x) => x.id === 'image-alt'));
});

test('the serious-only check ignores moderate issues and notes them', async () => {
  const { page, run } = await engine(browser, { timeout: 10000 });
  await run(`Navigate to "${url('a11y-clean.html')}"`);
  // Content outside any landmark is a moderate "region" violation.
  await page.evaluate(() => { const p = document.createElement('p'); p.textContent = 'stray'; document.body.appendChild(p); });
  await assert.rejects(run('Verify the page has no accessibility violations'), /region \(moderate/);
  const r = await run('Verify the page has no serious accessibility violations');
  assert.equal(r.a11y.failing, 0);
  assert.ok(r.a11y.ignored >= 1);
  assert.match(r.note, /lower-impact ignored: .*region/);
});
