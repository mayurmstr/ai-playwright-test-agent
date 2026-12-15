/**
 * Accessibility checks with axe-core (@axe-core/playwright).
 *
 * "no accessibility violations" fails on any violation; "no serious ..." only
 * on serious and critical ones, and "no critical ..." only on critical, so a
 * team can gate on the issues that block users while tracking the rest. The
 * failure message lists rule ids and node counts; the full violation objects
 * (help text, help URL, failing nodes) are returned for results.json.
 */
import { AxeBuilder } from '@axe-core/playwright';

const IMPACT_ORDER = ['minor', 'moderate', 'serious', 'critical'];

/** Impacts that fail the step for a given level ('all' | 'serious' | 'critical'). */
export function failingImpacts(level) {
  if (level === 'critical') return ['critical'];
  if (level === 'serious') return ['serious', 'critical'];
  return IMPACT_ORDER;
}

/** Compact, report-friendly form of axe violations. */
export function summarizeViolations(violations) {
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    helpUrl: v.helpUrl,
    nodes: v.nodes.map((n) => ({ target: n.target, html: n.html, failureSummary: n.failureSummary })),
  }));
}

/** "color-contrast (serious, 3 nodes), image-alt (critical, 1 node)" */
export function describeViolations(violations) {
  return violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length} node${v.nodes.length === 1 ? '' : 's'})`).join(', ');
}

export function evaluateViolations(violations, level = 'all') {
  const impacts = failingImpacts(level);
  const failing = violations.filter((v) => impacts.includes(v.impact ?? 'minor'));
  const ignored = violations.filter((v) => !failing.includes(v));
  return { failing, ignored };
}

export async function assertAccessible(page, action) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  let builder = new AxeBuilder({ page });
  if (action.exclude) builder = builder.exclude(action.exclude);
  const { violations } = await builder.analyze();
  const all = summarizeViolations(violations);
  const { failing, ignored } = evaluateViolations(all, action.value);
  const a11y = { level: action.value, violations: all, failing: failing.length, ignored: ignored.length };
  if (failing.length) {
    const scope = action.value === 'all' ? '' : `${action.value} `;
    const error = new Error(`${failing.length} ${scope}accessibility violation(s): ${describeViolations(failing)}`);
    error.record = { a11y };
    throw error;
  }
  return { a11y, note: ignored.length ? `no ${action.value === 'all' ? '' : `${action.value} `}violations; ${ignored.length} lower-impact ignored: ${describeViolations(ignored)}` : 'no violations' };
}
