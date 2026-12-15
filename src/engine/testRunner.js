/**
 * Runs suites: one browser per run, one isolated context per test, tests in
 * parallel (workers), retries, per-step screenshots and a Playwright trace for
 * every failed test.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { runPool } from './pool.js';
import { StepRunner } from './stepRunner.js';
import { interpolate, maskSecrets } from '../util/variables.js';
import { slug } from '../util/hash.js';
import { log, paint } from '../util/logger.js';

const BROWSERS = { chromium, firefox, webkit };
const ICON = { passed: paint('green', '✔'), failed: paint('red', '✘'), skipped: paint('yellow', '–') };
const SOURCE_TAG = { rule: 'rule', cache: 'cache', ai: paint('magenta', 'AI') };

export async function runSuites(suites, options) {
  const {
    browser: browserName = 'chromium', headed = false, workers = 2, retries = 0, reportDir = 'reports',
    screenshots = 'failure', timeout = 10000, cache, resolver, updateSnapshots = false, visualThreshold,
  } = options;
  fs.mkdirSync(path.join(reportDir, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(reportDir, 'traces'), { recursive: true });

  const browser = await BROWSERS[browserName].launch({ headless: !headed });
  const stepRunner = new StepRunner({ cache, resolver, timeout, log });
  const startedAt = new Date();

  const jobs = suites.flatMap((suite) => suite.tests.map((test) => ({ suite, test })));
  log.info(`Running ${jobs.length} test(s) from ${suites.length} suite(s) on ${browserName} with ${Math.min(workers, jobs.length)} worker(s)\n`);

  const results = await runPool(jobs, workers, async ({ suite, test }) => {
    let result;
    for (let attempt = 0; attempt <= retries; attempt++) {
      result = await runTest(browser, stepRunner, suite, test, {
        reportDir, screenshots, timeout, attempt,
        visual: { browser: browserName, update: updateSnapshots, threshold: visualThreshold },
      });
      if (result.status === 'passed') break;
    }
    const retried = result.attempt > 0 ? paint('yellow', ` (attempt ${result.attempt + 1})`) : '';
    log.info(`${ICON[result.status]} ${suite.suite} › ${test.name} ${paint('dim', `${result.durationMs}ms`)}${retried}`);
    for (const s of result.steps) {
      if (s.status === 'passed' && !s.healed && log.level !== 'debug') continue;
      const extra = s.healed ? paint('yellow', ` healed from ${s.healedFrom}`) : '';
      log.info(`    ${ICON[s.status] || ' '} ${s.text} ${paint('dim', `[${SOURCE_TAG[s.source] || s.source || ''}${s.locator && s.locator !== '—' ? ` ${s.locator}` : ''}]`)}${extra}`);
      if (s.error) log.info(paint('red', `      ${s.error.split('\n')[0]}`));
    }
    return result;
  });

  await browser.close();
  cache.save();
  return { startedAt, finishedAt: new Date(), browser: browserName, results };
}

async function runTest(browser, stepRunner, suite, test, { reportDir, screenshots, timeout, attempt, visual }) {
  const vars = Object.fromEntries(Object.entries(suite.variables || {}).map(([k, v]) => [k, interpolate(String(v), process.env)]));
  const store = {};
  const scopes = [store, vars, process.env];
  const baseUrl = suite.baseUrl ? interpolate(suite.baseUrl, ...scopes) : null;
  const id = `${slug(suite.suite)}--${slug(test.name)}${attempt ? `--retry${attempt}` : ''}`;

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: baseUrl || undefined, acceptDownloads: true });
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
  const page = await context.newPage();

  let shotIndex = 0;
  const screenshot = async (name) => {
    const file = path.join('screenshots', `${id}-${String(++shotIndex).padStart(2, '0')}-${slug(name)}.png`);
    await page.screenshot({ path: path.join(reportDir, file), fullPage: false }).catch(() => {});
    return file;
  };

  const ctx = {
    suite: suite.suite, test: test.name, vars, store, scopes,
    exec: {
      timeout, navigationTimeout: 30000, baseUrl, baseDir: suite.baseDir, store, screenshot,
      reportDir, testId: id, visual, api: { headers: {}, last: null },
    },
  };

  const allSteps = [...(suite.beforeEach || []).map((s) => ({ text: s, setup: true })), ...test.steps.map((s) => ({ text: s }))];
  const steps = [];
  const started = Date.now();
  let failed = false;

  for (const [i, step] of allSteps.entries()) {
    const display = maskSecrets(interpolate(step.text, ...scopes), [vars, process.env]);
    if (failed) { steps.push({ index: i + 1, text: display, setup: step.setup, status: 'skipped' }); continue; }
    const t0 = Date.now();
    try {
      const r = await stepRunner.run(page, ctx, step.text);
      const record = { index: i + 1, text: display, setup: step.setup, status: r.skipped ? 'skipped' : 'passed', durationMs: Date.now() - t0, ...r };
      // API-only tests never open a page; a blank screenshot would only add noise.
      if (screenshots === 'all' && page.url() !== 'about:blank') record.screenshot = await screenshot(`step-${i + 1}`);
      steps.push(record);
    } catch (error) {
      failed = true;
      steps.push({
        index: i + 1, text: display, setup: step.setup, status: 'failed', durationMs: Date.now() - t0,
        ...(error.step || {}), ...(error.record || {}), error: maskSecrets(error.message, [vars, process.env]), details: error.details,
        screenshot: screenshots !== 'off' ? await screenshot(`failed-step-${i + 1}`) : undefined,
      });
    }
  }

  let trace = null;
  if (failed) {
    trace = path.join('traces', `${id}.zip`);
    await context.tracing.stop({ path: path.join(reportDir, trace) });
  } else {
    await context.tracing.stop();
  }
  await context.close();

  return {
    suite: suite.suite, file: suite.file, name: test.name, tags: test.tags, attempt,
    status: failed ? 'failed' : 'passed', durationMs: Date.now() - started, steps, trace,
    variables: Object.keys(store).length ? maskSecrets(JSON.stringify(store), [vars, process.env]) : undefined,
  };
}
