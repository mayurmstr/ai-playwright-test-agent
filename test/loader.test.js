import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSuites } from '../src/engine/loader.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-agent-'));
fs.writeFileSync(path.join(tmp, 'a.json'), JSON.stringify({
  suite: 'A', tags: ['web'],
  tests: [
    { name: 'one', tags: ['smoke'], steps: ['Go to "https://x.test"'] },
    { name: 'two', steps: ['Go to "https://x.test"'] },
    { name: 'skipped', skip: true, steps: ['x'] },
  ],
}));
fs.writeFileSync(path.join(tmp, 'b.txt'), 'Test: text test\nTags: smoke, ui\n# comment\nGo to "https://x.test"\nVerify "Hi" is visible\n');

test('loads JSON and text suites, inheriting suite tags and dropping skipped tests', () => {
  const suites = loadSuites(tmp);
  assert.deepEqual(suites.map((s) => s.suite), ['A', 'text test']);
  assert.deepEqual(suites[0].tests.map((t) => t.name), ['one', 'two']);
  assert.deepEqual(suites[0].tests[0].tags, ['web', 'smoke']);
  assert.deepEqual(suites[1].tests[0].steps, ['Go to "https://x.test"', 'Verify "Hi" is visible']);
});

test('filters by tag, excluded tag and name', () => {
  assert.equal(loadSuites(tmp, { tags: ['smoke'] }).flatMap((s) => s.tests).length, 2);
  assert.equal(loadSuites(tmp, { excludeTags: ['smoke'] }).flatMap((s) => s.tests).length, 1);
  assert.equal(loadSuites(tmp, { grep: 'TWO' }).flatMap((s) => s.tests).length, 1);
});

test('rejects malformed suites with a clear message', () => {
  const bad = path.join(tmp, 'bad', 'c.json');
  fs.mkdirSync(path.dirname(bad));
  fs.writeFileSync(bad, JSON.stringify({ tests: [{ steps: [] }] }));
  assert.throws(() => loadSuites(bad), /missing "name"[\s\S]*non-empty "steps"/);
});
