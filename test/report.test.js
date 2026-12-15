import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toJUnit } from '../src/report/junit.js';
import { toHtml } from '../src/report/html.js';
import { summarize } from '../src/report/summary.js';

const run = {
  startedAt: new Date(0), finishedAt: new Date(1500), browser: 'chromium',
  results: [
    { suite: 'S', name: 'ok', tags: [], attempt: 0, status: 'passed', durationMs: 500, steps: [{ index: 1, text: 'a', status: 'passed', source: 'rule' }] },
    { suite: 'S', name: 'bad <x>', tags: ['smoke'], attempt: 1, status: 'failed', durationMs: 900,
      steps: [{ index: 1, text: 'b', status: 'passed', source: 'ai', healed: true }, { index: 2, text: 'c & d', status: 'failed', source: 'cache', error: 'boom "x"' }] },
  ],
};

test('summary counts tests, sources and healed steps', () => {
  const s = summarize(run);
  assert.deepEqual(s.tests, { total: 2, passed: 1, failed: 1, flaky: 0 });
  assert.deepEqual(s.steps.bySource, { rule: 1, cache: 1, ai: 1 });
  assert.equal(s.steps.healed, 1);
});

test('JUnit output escapes XML and reports the failing step', () => {
  const xml = toJUnit(run);
  assert.match(xml, /tests="2" failures="1"/);
  assert.match(xml, /name="bad &lt;x&gt;"/);
  assert.match(xml, /Step 2: c &amp; d/);
});

test('HTML report escapes content and is self-contained', () => {
  const html = toHtml(run, summarize(run));
  assert.ok(html.includes('bad &lt;x&gt;'));
  assert.ok(!/<link|<script src/.test(html));
});
