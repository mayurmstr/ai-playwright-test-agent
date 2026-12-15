export function summarize(run, { resolver, cache } = {}) {
  const tests = run.results;
  const steps = tests.flatMap((t) => t.steps);
  const count = (arr, fn) => arr.filter(fn).length;
  return {
    tests: { total: tests.length, passed: count(tests, (t) => t.status === 'passed'), failed: count(tests, (t) => t.status === 'failed'), flaky: count(tests, (t) => t.status === 'passed' && t.attempt > 0) },
    steps: {
      total: steps.length,
      bySource: { rule: count(steps, (s) => s.source === 'rule'), cache: count(steps, (s) => s.source === 'cache'), ai: count(steps, (s) => s.source === 'ai') },
      healed: count(steps, (s) => s.healed),
    },
    durationMs: run.finishedAt - run.startedAt,
    ai: resolver ? { model: resolver.model, ...resolver.usage, estimatedCostUsd: Number(resolver.estimatedCostUsd.toFixed(4)) } : null,
    cache: cache ? { hits: cache.hits, misses: cache.misses } : null,
  };
}
