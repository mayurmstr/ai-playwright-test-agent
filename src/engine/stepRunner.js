/**
 * Resolves and executes one plain-English step.
 *
 * Resolution order (cheapest first):
 *   1. step cache          - known action + locator from an earlier run
 *   2. rule parser         - deterministic phrase matching, then locator probing
 *   3. Claude              - for phrasings the parser does not know, or targets
 *                            it cannot find
 *
 * Self-healing: if a target action fails *because its element is missing or
 * ambiguous*, the engine re-snapshots the page, re-targets the element (fuzzy
 * matching, then Claude) and retries once. Failures where the element exists
 * (e.g. wrong text in an assertion) are real failures and are never healed.
 */
import { parseStep } from '../parser/ruleParser.js';
import { interpolate } from '../util/variables.js';
import { takeSnapshot, formatSnapshot } from '../browser/snapshot.js';
import { toLocator, resolveQuery, specForElement, describeSpec } from '../browser/locator.js';
import { executeAction, NEEDS_TARGET, TARGET_OPTIONAL } from './actions.js';
import { StepCache } from './cache.js';

export class StepError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.details = details;
  }
}

/** Interpolates every string field of an action (values may use {{VARS}}). */
function bindVariables(action, scopes) {
  const out = { ...action };
  for (const key of ['value', 'expected', 'variable', 'body', 'path', 'exclude']) if (out[key] != null) out[key] = interpolate(out[key], ...scopes);
  if (out.target) out.target = { ...out.target, query: interpolate(out.target.query, ...scopes) };
  return out;
}

function fromModel(result) {
  return {
    type: result.action,
    value: result.value,
    expected: result.expected,
    match: result.match ?? (result.action === 'assert_url' || result.action === 'assert_text' ? 'contains' : 'equals'),
    variable: result.variable,
    source: 'ai',
  };
}

export class StepRunner {
  constructor({ cache, resolver, timeout = 10000, navigationTimeout = 30000, log }) {
    this.cache = cache;
    this.resolver = resolver; // ClaudeResolver or null (offline mode)
    this.timeout = timeout;
    this.navigationTimeout = navigationTimeout;
    this.log = log;
  }

  /** Locator for a spec, plus whether the failure of an action on it means "element missing". */
  async #elementMissing(page, spec) {
    if (!spec) return true;
    try {
      const count = await toLocator(page, spec).count();
      return count === 0 || (spec.nth == null && count > 1);
    } catch {
      return true;
    }
  }

  async #targetWithModel(page, ctx, stepText, actionType, failedLocator, error) {
    if (!this.resolver) return null;
    const snapshot = await takeSnapshot(page);
    const result = failedLocator
      ? await this.resolver.healTarget({ step: stepText, action: actionType, failedLocator, error, url: page.url(), snapshotText: formatSnapshot(snapshot) })
      : await this.resolver.resolveStep({ step: stepText, url: page.url(), title: await page.title(), snapshotText: formatSnapshot(snapshot), variables: Object.keys(ctx.vars) });
    const el = result.ref && snapshot.find((e) => e.ref === result.ref);
    if (!el) return null;
    const found = await specForElement(page, el);
    return found ? { spec: found.spec, reasoning: result.reasoning, confidence: result.confidence } : null;
  }

  /** Finds a spec for an action's target using the rule-parsed query. */
  /**
   * Polls until the target appears or the action timeout elapses, so steps
   * right after a navigation or an animation do not fail on timing.
   * "Must be absent" checks resolve once, with exact strategies only.
   */
  async #resolveTarget(page, action, { poll = true } = {}) {
    const absence = action.type === 'assert_hidden' || (action.type === 'wait_for' && action.value === 'hidden');
    const options = { allowMultiple: action.type === 'assert_count' || absence, fuzzy: !absence };
    const deadline = Date.now() + (poll && !absence ? this.timeout : 0);
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    for (;;) {
      const snapshot = options.fuzzy ? await takeSnapshot(page) : null;
      const found = await resolveQuery(page, action.target, { ...options, snapshot });
      if (found.spec || Date.now() >= deadline) return found;
      await page.waitForTimeout(300);
    }
  }

  /**
   * Plans a step: returns { action, spec, source, method } without executing.
   * `action` keeps {{VARIABLES}} unresolved so it can be cached.
   */
  async #plan(page, ctx, rawStep, cacheKey) {
    const cached = this.cache.get(ctx.suite, cacheKey);
    if (cached) return { action: cached.action, spec: cached.spec, source: 'cache', method: cached.method };

    const parsed = parseStep(rawStep);
    if (parsed) {
      if (parsed.type === 'conditional' || !(NEEDS_TARGET.has(parsed.type) || TARGET_OPTIONAL.has(parsed.type)) || !parsed.target) {
        return { action: parsed, spec: null, source: 'rule', method: 'parser' };
      }
      const bound = bindVariables(parsed, ctx.scopes);
      const resolved = await this.#resolveTarget(page, bound);
      if (resolved.spec) return { action: parsed, spec: resolved.spec, source: 'rule', method: resolved.method };
      if (TARGET_OPTIONAL.has(parsed.type)) return { action: parsed, spec: null, source: 'rule', method: 'absent' };
      const ai = await this.#targetWithModel(page, ctx, rawStep, parsed.type);
      if (ai) return { action: parsed, spec: ai.spec, source: 'ai', method: 'model-target', reasoning: ai.reasoning };
      const err = new StepError(`Could not find "${bound.target.query}" on the page within ${this.timeout}ms`, { tried: resolved.tried });
      err.step = { source: 'rule', type: parsed.type, locator: '—' };
      throw err;
    }

    if (!this.resolver) {
      throw new StepError('Step not understood by the built-in parser and no Claude credentials are configured (set ANTHROPIC_API_KEY or run `ant auth login`).');
    }
    const snapshot = await takeSnapshot(page);
    const result = await this.resolver.resolveStep({
      step: rawStep, url: page.url(), title: await page.title(), snapshotText: formatSnapshot(snapshot), variables: Object.keys(ctx.vars),
    });
    const action = fromModel(result);
    let spec = null;
    if (result.ref) {
      const el = snapshot.find((e) => e.ref === result.ref);
      if (!el) throw new StepError(`Claude chose unknown element ${result.ref}`);
      spec = (await specForElement(page, el))?.spec ?? null;
    }
    if (NEEDS_TARGET.has(action.type) && !spec) throw new StepError(`Claude could not find the element for: ${rawStep}`, { reasoning: result.reasoning });
    return { action, spec, source: 'ai', method: 'model', reasoning: result.reasoning };
  }

  async #executeWithHealing(page, ctx, rawStep, plan) {
    const action = bindVariables(plan.action, ctx.scopes);
    const run = (spec) => executeAction(page, action, spec ? toLocator(page, spec) : null, ctx.exec);
    try {
      // Cached locators get a short existence check so a stale one heals in
      // ~2s instead of waiting out the full action timeout.
      if (plan.source === 'cache' && plan.spec && NEEDS_TARGET.has(action.type)) {
        await toLocator(page, plan.spec).first().waitFor({ state: 'attached', timeout: Math.min(2000, this.timeout) });
      }
      return { outcome: await run(plan.spec), spec: plan.spec, healed: false };
    } catch (error) {
      const healable = plan.spec && (NEEDS_TARGET.has(action.type) || TARGET_OPTIONAL.has(action.type)) && (await this.#elementMissing(page, plan.spec));
      if (!healable) throw error;
      this.log.debug(`    healing ${describeSpec(plan.spec)}: element missing`);

      let healedSpec = null;
      if (action.target) {
        const again = await this.#resolveTarget(page, action, { poll: false });
        if (again.spec && JSON.stringify(again.spec) !== JSON.stringify(plan.spec)) healedSpec = again.spec;
      }
      if (!healedSpec) {
        const ai = await this.#targetWithModel(page, ctx, rawStep, action.type, describeSpec(plan.spec), error.message);
        healedSpec = ai?.spec ?? null;
      }
      if (!healedSpec) throw error;
      return { outcome: await run(healedSpec), spec: healedSpec, healed: true, healedFrom: describeSpec(plan.spec) };
    }
  }

  /** Runs one step. Returns a result record; throws StepError/Error on failure. */
  async run(page, ctx, rawStep) {
    const cacheKey = StepCache.key(ctx.test, rawStep, page.url());
    const plan = await this.#plan(page, ctx, rawStep, cacheKey);

    if (plan.action.type === 'conditional') {
      const cond = bindVariables(plan.action.condition, ctx.scopes);
      const found = await resolveQuery(page, cond.target, { fuzzy: false, allowMultiple: true });
      const visible = Boolean(found.spec) && (await toLocator(page, found.spec).first().isVisible().catch(() => false));
      const met = cond.state === 'visible' ? visible : !visible;
      if (!met) return { source: 'rule', type: 'conditional', skipped: true, locator: describeSpec(found.spec), note: `condition not met (${cond.state})` };
      const innerText = rawStep.replace(/^.*?(?:,|:| then)\s*/i, '');
      const inner = await this.run(page, ctx, innerText);
      return { ...inner, type: `if → ${inner.type}`, note: 'condition met' };
    }

    try {
      const exec = await this.#executeWithHealing(page, ctx, rawStep, plan);
      if (exec.healed || plan.source !== 'cache') {
        this.cache.set(ctx.suite, cacheKey, { action: plan.action, spec: exec.spec, method: exec.healed ? 'healed' : plan.method });
      }
      return {
        source: plan.source,
        type: plan.action.type,
        method: plan.method,
        locator: describeSpec(exec.spec),
        healed: exec.healed,
        healedFrom: exec.healedFrom,
        reasoning: plan.reasoning,
        ...(exec.outcome || {}),
      };
    } catch (error) {
      if (plan.source === 'cache') this.cache.delete(ctx.suite, cacheKey);
      error.step = { source: plan.source, type: plan.action.type, locator: describeSpec(plan.spec) };
      throw error;
    }
  }
}
