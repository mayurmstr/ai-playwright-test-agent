/**
 * Loads test suites from JSON (.json) or plain-text (.txt / .test) files.
 *
 * JSON suite:
 *   { "suite": "Checkout", "baseUrl": "{{BASE_URL}}", "variables": {...},
 *     "beforeEach": ["..."], "tests": [{ "name": "...", "tags": ["smoke"], "steps": ["..."] }] }
 *
 * Text suite (one test per file): lines are steps, "# comments" are ignored,
 * a first line "Test: <name>" names the test, "Tags: a, b" adds tags.
 */
import fs from 'node:fs';
import path from 'node:path';

const EXTENSIONS = new Set(['.json', '.txt', '.test']);

function listFiles(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return [target];
  return fs.readdirSync(target, { withFileTypes: true })
    .flatMap((d) => {
      const full = path.join(target, d.name);
      if (d.isDirectory()) return listFiles(full);
      return EXTENSIONS.has(path.extname(d.name)) ? [full] : [];
    })
    .sort();
}

function parseText(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  let name = path.basename(file, path.extname(file));
  let tags = [];
  const steps = [];
  for (const line of lines) {
    const meta = line.match(/^(test|tags)\s*:\s*(.+)$/i);
    if (meta && meta[1].toLowerCase() === 'test') name = meta[2];
    else if (meta) tags = meta[2].split(',').map((t) => t.trim()).filter(Boolean);
    else steps.push(line);
  }
  return { suite: name, tests: [{ name, tags, steps }] };
}

export function validateSuite(suite, file) {
  const errors = [];
  if (!Array.isArray(suite.tests) || !suite.tests.length) errors.push('"tests" must be a non-empty array');
  (suite.tests || []).forEach((t, i) => {
    if (!t.name) errors.push(`tests[${i}] is missing "name"`);
    if (!Array.isArray(t.steps) || !t.steps.length) errors.push(`tests[${i}] ("${t.name}") needs a non-empty "steps" array`);
  });
  if (suite.beforeEach && !Array.isArray(suite.beforeEach)) errors.push('"beforeEach" must be an array of steps');
  if (errors.length) throw new Error(`Invalid suite ${file}:\n  - ${errors.join('\n  - ')}`);
}

export function loadSuites(target, { tags = [], excludeTags = [], grep = null } = {}) {
  if (!fs.existsSync(target)) throw new Error(`No such file or directory: ${target}`);
  return listFiles(target).map((file) => {
    const raw = path.extname(file) === '.json' ? JSON.parse(fs.readFileSync(file, 'utf8')) : parseText(file);
    const suite = { suite: raw.suite || path.basename(file, path.extname(file)), ...raw, file, baseDir: path.dirname(file) };
    validateSuite(suite, file);
    suite.tests = suite.tests
      .map((t) => ({ ...t, tags: [...(suite.tags || []), ...(t.tags || [])] }))
      .filter((t) => !t.skip)
      .filter((t) => !tags.length || tags.some((tag) => t.tags.includes(tag)))
      .filter((t) => !excludeTags.some((tag) => t.tags.includes(tag)))
      .filter((t) => !grep || t.name.toLowerCase().includes(grep.toLowerCase()));
    return suite;
  }).filter((s) => s.tests.length);
}
