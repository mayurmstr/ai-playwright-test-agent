/**
 * Shared helpers for engine tests: a StepRunner with no cache and no Claude,
 * and a per-test ctx shaped like the one testRunner builds.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StepRunner } from '../src/engine/stepRunner.js';
import { StepCache } from '../src/engine/cache.js';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const quiet = { debug() {}, info() {}, warn() {}, error() {} };

export function tmpDir(prefix = 'qa-agent-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** New page + ctx + runner. `exec` overrides fields of ctx.exec. */
export async function engine(browser, { exec = {}, timeout = 3000 } = {}) {
  const page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
  const store = {};
  const ctx = {
    suite: 'fixture', test: `t-${Math.random()}`, vars: {}, store, scopes: [store, {}],
    exec: { timeout, navigationTimeout: 5000, baseDir: here, store, screenshot: async () => 'x.png', api: { headers: {}, last: null }, ...exec },
  };
  const runner = new StepRunner({ cache: new StepCache({ enabled: false }), resolver: null, timeout, log: quiet });
  return { page, ctx, runner, run: (step) => runner.run(page, ctx, step) };
}
