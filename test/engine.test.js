/**
 * Engine integration tests against a local HTML fixture (no network, no API key).
 * Claude is replaced by a scripted fake so the AI resolution and healing paths
 * are exercised deterministically.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { StepRunner } from '../src/engine/stepRunner.js';
import { StepCache } from '../src/engine/cache.js';
import { takeSnapshot } from '../src/browser/snapshot.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = pathToFileURL(path.join(here, 'fixtures', 'app.html')).href;
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function setup(resolver = null) {
  const page = await (await browser.newContext()).newPage();
  const store = {};
  const ctx = {
    suite: 'fixture', test: `t-${Math.random()}`, vars: {}, store, scopes: [store, {}],
    exec: { timeout: 3000, navigationTimeout: 5000, baseDir: here, store, screenshot: async () => 'x.png' },
  };
  const runner = new StepRunner({ cache: new StepCache({ enabled: false }), resolver, timeout: 3000, log: quiet });
  await runner.run(page, ctx, `Navigate to "${APP}"`);
  return { page, ctx, runner };
}

test('rule-parsed steps resolve labels, roles, test ids and fuzzy matches', async () => {
  const { page, ctx, runner } = await setup();
  const fill = await runner.run(page, ctx, 'Fill "ada@example.com" into the "Email address" field');
  assert.equal(fill.locator, 'role=textbox[name="Email address"]');
  await runner.run(page, ctx, 'Check "Remember me"');
  await runner.run(page, ctx, 'Check that "Remember me" is checked');
  const sel = await runner.run(page, ctx, 'Select "Pro" from the "plan" dropdown');
  assert.match(sel.locator, /plan-picker/);
  await runner.run(page, ctx, 'Click the "Sign in" button');
  await runner.run(page, ctx, 'Verify "Welcome, ada@example.com" is visible');
  await runner.run(page, ctx, 'Verify there are 3 ".row" items');
  await runner.run(page, ctx, 'Store the text of "total" as TOTAL');
  assert.equal(ctx.store.TOTAL, '$42.00');
  await runner.run(page, ctx, 'Verify the "total" text is "{{TOTAL}}"');
  await runner.run(page, ctx, 'Verify "Nothing like this" is not visible');
});

test('a failing assertion on an existing element is reported, never healed', async () => {
  const { page, ctx, runner } = await setup();
  await assert.rejects(runner.run(page, ctx, 'Verify the "total" text is "$1.00"'), /toHaveText/);
});

test('unknown phrasing is resolved by Claude, which picks an element ref', async () => {
  const fake = {
    async resolveStep({ snapshotText }) {
      const ref = snapshotText.split('\n').find((l) => l.includes('"Sign in"') && l.includes('button')).split(' ')[0];
      return { action: 'click', ref, value: null, expected: null, match: null, variable: null, confidence: 0.9, reasoning: 'submit button' };
    },
  };
  const { page, ctx, runner } = await setup(fake);
  const r = await runner.run(page, ctx, 'Submit the sign-in form using its main button');
  assert.equal(r.source, 'ai');
  assert.equal(r.locator, 'testid=sign-in');
  assert.ok(await page.locator('#welcome').isVisible());
});

test('a cached locator that no longer matches is healed and the cache updated', async () => {
  const cache = new StepCache({ enabled: true, dir: path.join(here, '.tmp-cache') });
  cache.clear();
  const { page, ctx } = await setup();
  const runner = new StepRunner({ cache, resolver: null, timeout: 3000, log: quiet });
  // First run caches the "Next" button by its test id; clicking renames it.
  await runner.run(page, ctx, 'Click "Next"');
  // Simulate a release where the test id changed; the step text is the same.
  const key = StepCache.key(ctx.test, 'Click "Next"', page.url());
  cache.set('fixture', key, { action: { type: 'click', target: { query: 'Continue', kind: 'any' }, source: 'rule' }, spec: { strategy: 'testid', value: 'next-step' } });
  const r = await runner.run(page, ctx, 'Click "Next"');
  assert.equal(r.source, 'cache');
  assert.equal(r.healed, true);
  assert.equal(r.healedFrom, 'testid=next-step');
  cache.clear();
});

test('snapshot exposes roles, names and test ids for the model', async () => {
  const { page } = await setup();
  const snap = await takeSnapshot(page);
  const btn = snap.find((e) => e.testid === 'sign-in');
  assert.equal(btn.role, 'button');
  assert.equal(btn.name, 'Sign in');
  const email = snap.find((e) => e.id === 'user');
  assert.equal(email.name, 'Email address');
});
