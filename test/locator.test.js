import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateSpecs, scoreElement, describeSpec, looksLikeSelector } from '../src/browser/locator.js';

test('raw selectors are passed through untouched', () => {
  assert.deepEqual(candidateSpecs('[data-test=item]'), [{ strategy: 'css', value: '[data-test=item]' }]);
  assert.equal(candidateSpecs('//div[@id="x"]')[0].strategy, 'xpath');
  assert.ok(looksLikeSelector('#login'));
  assert.ok(!looksLikeSelector('Login'));
});

test('candidate order prefers test ids and exact roles over fuzzy text', () => {
  const specs = candidateSpecs('Login', 'button');
  assert.equal(specs[0].strategy, 'testid');
  assert.deepEqual(specs[1], { strategy: 'role', role: 'button', value: 'Login', exact: true });
  assert.equal(specs.at(-1).strategy, 'text');
  assert.equal(specs.at(-1).exact, false);
});

test('fuzzy scoring matches a query to test ids and names', () => {
  const select = { tag: 'select', role: 'combobox', testid: 'product-sort-container', visible: true };
  const link = { tag: 'a', role: 'link', name: 'About', visible: true };
  assert.ok(scoreElement('sort', select, 'select') >= 0.6);
  assert.ok(scoreElement('sort', link, 'select') < 0.6);
});

test('describeSpec renders readable locators', () => {
  assert.equal(describeSpec({ strategy: 'role', role: 'button', value: 'Save', exact: true }), 'role=button[name="Save"]');
  assert.equal(describeSpec({ strategy: 'text', value: 'Hi', exact: false, nth: 0 }), 'text~=Hi [0]');
  assert.equal(describeSpec(null), '—');
});
