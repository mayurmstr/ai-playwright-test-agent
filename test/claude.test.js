import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeResolver } from '../src/llm/claude.js';

function resolverReturning(response) {
  const r = new ClaudeResolver({ model: 'claude-opus-5-5', effort: 'low' });
  r.requests = [];
  r.client = { beta: { messages: { create: async (req) => { r.requests.push(req); return response; } } } };
  return r;
}

const ok = (payload) => ({
  stop_reason: 'end_turn',
  usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 800 },
  content: [{ type: 'text', text: JSON.stringify(payload) }],
});

test('resolveStep sends a structured-output request with fallbacks and parses the action', async () => {
  const r = resolverReturning(ok({ action: 'click', ref: 'e3', value: null, expected: null, match: null, variable: null, confidence: 0.9, reasoning: 'button' }));
  const result = await r.resolveStep({ step: 'Press sign in', url: 'http://x', title: 'X', snapshotText: 'e3 button "Sign in"' });
  assert.equal(result.action, 'click');
  assert.equal(result.ref, 'e3');
  const req = r.requests[0];
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(req.output_config.format.type, 'json_schema');
  const actions = req.output_config.format.schema.properties.action.enum;
  assert.ok(actions.includes('click') && !actions.includes('conditional'));
  assert.ok(!actions.includes('api_request') && !actions.includes('assert_screenshot') && !actions.includes('assert_a11y'), 'rule-only actions are not offered to Claude');
  assert.equal(req.output_config.effort, 'low');
  assert.equal(r.usage.calls, 1);
  assert.equal(r.usage.inputTokens, 1000);
  assert.ok(r.estimatedCostUsd > 0);
});

test('a refusal becomes a clear error instead of a bad action', async () => {
  const r = resolverReturning({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, usage: {}, content: [] });
  await assert.rejects(r.resolveStep({ step: 's', url: 'u', title: 't', snapshotText: '' }), /declined.*cyber/);
});

test('invalid model output is rejected by schema validation', async () => {
  const r = resolverReturning(ok({ action: 'teleport', ref: null }));
  await assert.rejects(r.resolveStep({ step: 's', url: 'u', title: 't', snapshotText: '' }), /invalid action/);
});
