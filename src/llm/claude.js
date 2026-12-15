/**
 * Claude-backed step resolver and healer.
 *
 * Two calls, both single-shot with structured JSON output:
 *  - resolveStep: plain-English step + page snapshot -> action + element ref
 *  - healTarget:  a known action whose locator broke -> new element ref
 *
 * The model only ever picks an element *ref* from the snapshot; the engine then
 * turns that element into a stable Playwright locator and verifies it. This
 * keeps the model from inventing selectors that do not exist on the page.
 */
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SUPPORTED_ACTIONS, RULE_ONLY_ACTIONS } from '../parser/ruleParser.js';

const LLM_ACTIONS = SUPPORTED_ACTIONS.filter((a) => a !== 'conditional' && !RULE_ONLY_ACTIONS.includes(a));
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });

const RESOLVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: LLM_ACTIONS },
    ref: nullable({ type: 'string' }),
    value: nullable({ type: 'string' }),
    expected: nullable({ type: 'string' }),
    match: nullable({ type: 'string', enum: ['contains', 'equals'] }),
    variable: nullable({ type: 'string' }),
    confidence: { type: 'number' },
    reasoning: { type: 'string' },
  },
  required: ['action', 'ref', 'value', 'expected', 'match', 'variable', 'confidence', 'reasoning'],
};

const HEAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ref: nullable({ type: 'string' }),
    confidence: { type: 'number' },
    reasoning: { type: 'string' },
  },
  required: ['ref', 'confidence', 'reasoning'],
};

const ResolveResult = z.object({
  action: z.enum(LLM_ACTIONS),
  ref: z.string().nullable(),
  value: z.string().nullable(),
  expected: z.string().nullable(),
  match: z.enum(['contains', 'equals']).nullable(),
  variable: z.string().nullable(),
  confidence: z.number(),
  reasoning: z.string(),
});
const HealResult = z.object({ ref: z.string().nullable(), confidence: z.number(), reasoning: z.string() });

const SYSTEM = `You translate one step of a browser test, written in plain English, into a single structured action.

You receive the step, the current URL and title, and a snapshot of the page: one element per line, starting with its ref (e1, e2, ...), then its role, accessible name and attributes.

Actions:
- navigate (value = URL), back, reload
- click, dblclick, hover, check, uncheck (ref = element)
- fill (ref = input, value = text), select (ref = select element, value = option label), upload (ref = file input, value = path)
- press (value = key such as Enter or Control+A; ref = element to focus, or null)
- wait (value = milliseconds), wait_for (ref = element, value = "visible" or "hidden")
- assert_visible, assert_hidden (ref = element; for assert_hidden ref may be null when the element is absent and expected = the text that must not appear)
- assert_text (ref, expected, match = contains|equals), assert_value (ref, expected), assert_state (ref, expected = enabled|disabled|checked|unchecked)
- assert_url, assert_title (expected, match), assert_count (ref = one of the repeated elements, expected = number)
- store_text (ref, variable = name to store under), screenshot (value = optional name)

Rules:
- Choose ref only from the snapshot. Never invent refs or selectors.
- Prefer the element whose role and name best match the wording; for typing, choose an input, not its label.
- Keep values exactly as written in the step, including {{VARIABLES}}.
- Set fields that do not apply to null. confidence is 0 to 1.`;

const PRICING = { // USD per million tokens (input, output)
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};

export class ClaudeResolver {
  constructor({ model = process.env.CLAUDE_MODEL || 'claude-opus-5-5', effort = process.env.CLAUDE_EFFORT || 'low' } = {}) {
    this.model = model;
    this.effort = effort;
    this.client = new Anthropic();
    this.usage = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
  }

  /** True when the SDK can find credentials (API key, auth token or `ant auth login`). */
  static isConfigured() {
    if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE) return true;
    // A profile stored by `ant auth login` is picked up by the SDK automatically.
    return fs.existsSync(path.join(os.homedir(), '.config', 'anthropic'));
  }

  get estimatedCostUsd() {
    const [inp, out] = PRICING[this.model] || PRICING['claude-opus-5-5'];
    return (this.usage.inputTokens * inp + this.usage.outputTokens * out) / 1e6;
  }

  async #call(userContent, schema, validator) {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: this.effort, format: { type: 'json_schema', schema } },
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: userContent }],
    });

    this.usage.calls += 1;
    this.usage.inputTokens += response.usage?.input_tokens ?? 0;
    this.usage.outputTokens += response.usage?.output_tokens ?? 0;
    this.usage.cacheReadTokens += response.usage?.cache_read_input_tokens ?? 0;

    if (response.stop_reason === 'refusal') {
      throw new Error(`Claude declined this step (${response.stop_details?.category ?? 'no category'})`);
    }
    if (response.stop_reason === 'max_tokens') throw new Error('Claude response was cut off (max_tokens)');
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const parsed = validator.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error(`Claude returned an invalid action: ${parsed.error.message}`);
    return parsed.data;
  }

  async resolveStep({ step, url, title, snapshotText, variables = [] }) {
    const content = [
      `Step: ${step}`,
      `URL: ${url}`,
      `Title: ${title}`,
      variables.length ? `Variables available: ${variables.join(', ')}` : '',
      `Page snapshot:\n${snapshotText}`,
    ].filter(Boolean).join('\n\n');
    return this.#call(content, RESOLVE_SCHEMA, ResolveResult);
  }

  async healTarget({ step, action, failedLocator, error, url, snapshotText }) {
    const content = [
      `Step: ${step}`,
      `Action: ${action}`,
      `This locator no longer works: ${failedLocator}`,
      `Error: ${String(error).slice(0, 300)}`,
      `URL: ${url}`,
      'Pick the element from the snapshot that this step refers to now (ref), or null if it is not on the page.',
      `Page snapshot:\n${snapshotText}`,
    ].join('\n\n');
    return this.#call(content, HEAL_SCHEMA, HealResult);
  }
}

export { RESOLVE_SCHEMA, HEAL_SCHEMA };
