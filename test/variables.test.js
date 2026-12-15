import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpolate, unresolvedVariables, maskSecrets } from '../src/util/variables.js';

test('interpolates from the first scope that defines the name', () => {
  assert.equal(interpolate('Hi {{ NAME }} {{X}}', { NAME: 'Ada' }, { NAME: 'Bob', X: 1 }), 'Hi Ada 1');
});

test('leaves unknown variables in place', () => {
  assert.equal(interpolate('{{MISSING}}', {}), '{{MISSING}}');
  assert.deepEqual(unresolvedVariables('a {{A}} b {{B}}'), ['A', 'B']);
});

test('masks values of secret-looking variables', () => {
  const out = maskSecrets('login with hunter22 as bob', [{ PASSWORD: 'hunter22', USER: 'bob' }]);
  assert.equal(out, 'login with •••••• as bob');
});
