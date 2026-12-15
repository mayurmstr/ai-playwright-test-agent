const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

/** JUnit XML, understood by GitHub Actions, Jenkins, GitLab and most CI tools. */
export function toJUnit(run) {
  const bySuite = new Map();
  for (const t of run.results) {
    if (!bySuite.has(t.suite)) bySuite.set(t.suite, []);
    bySuite.get(t.suite).push(t);
  }
  const suites = [...bySuite].map(([name, tests]) => {
    const failures = tests.filter((t) => t.status === 'failed').length;
    const time = tests.reduce((a, t) => a + t.durationMs, 0) / 1000;
    const cases = tests.map((t) => {
      const failed = t.steps.find((s) => s.status === 'failed');
      const body = failed ? `\n      <failure message="${esc(failed.error?.split('\n')[0])}">${esc(`Step ${failed.index}: ${failed.text}\n${failed.error}`)}</failure>\n    ` : '';
      return `    <testcase classname="${esc(name)}" name="${esc(t.name)}" time="${(t.durationMs / 1000).toFixed(3)}">${body}</testcase>`;
    }).join('\n');
    return `  <testsuite name="${esc(name)}" tests="${tests.length}" failures="${failures}" errors="0" skipped="0" time="${time.toFixed(3)}">\n${cases}\n  </testsuite>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites}\n</testsuites>\n`;
}
