import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVisualThreshold } from '../src/cli.js';

test('--visual-threshold is a percentage of pixels, with or without %', () => {
  assert.equal(parseVisualThreshold(undefined), 0.001);
  assert.equal(parseVisualThreshold('0.5'), 0.005);
  assert.equal(parseVisualThreshold('2%'), 0.02);
  assert.equal(parseVisualThreshold('0'), 0);
  assert.throws(() => parseVisualThreshold('abc'), /percentage/);
  assert.throws(() => parseVisualThreshold('150'), /percentage/);
});
