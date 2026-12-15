import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadSuites } from './engine/loader.js';
import { runSuites } from './engine/testRunner.js';
import { StepCache } from './engine/cache.js';
import { ClaudeResolver } from './llm/claude.js';
import { parseStep } from './parser/ruleParser.js';
import { writeReports } from './report/index.js';
import { log, paint, setLogLevel } from './util/logger.js';
import { DEFAULT_VISUAL_THRESHOLD } from './engine/visual.js';

const HELP = `
qa-agent – plain-English browser tests on Playwright, with Claude for the hard parts

Usage
  qa-agent run <file-or-dir>... [options] Run test suites
  qa-agent plan <file-or-dir>...          Show how each step will be resolved (no browser)
  qa-agent record <url> [options]         Record clicks and typing as a test suite
  qa-agent cache clear                    Delete the step cache

Options
  --workers, -w <n>        Tests run in parallel (default 2)
  --retries, -r <n>        Retry failed tests n times (default 0)
  --tag, -t <tag>          Only tests with this tag (repeatable)
  --exclude-tag, -x <tag>  Skip tests with this tag (repeatable)
  --grep, -g <text>        Only tests whose name contains text
  --browser, -b <name>     chromium | firefox | webkit (default chromium)
  --headed                 Show the browser
  --timeout <ms>           Per-action timeout (default 10000)
  --screenshots <mode>     failure | all | off (default failure)
  --report-dir <dir>       Where reports go (default reports)
  --no-ai                  Never call Claude (rule parser + cache only)
  --no-cache               Ignore and do not write the step cache
  --model <id>             Claude model (default claude-opus-5-5)
  --update-snapshots, -u   Overwrite visual baselines instead of comparing
  --visual-threshold <p>   Allowed differing pixels in percent (default 0.1)
  --verbose, -v            Show every step and resolution detail

Record options
  --out, -o <file>         Where to write the suite (default recording.json)
  --name, -n <name>        Test name (default "Recorded test")
`;

export async function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      workers: { type: 'string', short: 'w', default: '2' },
      retries: { type: 'string', short: 'r', default: '0' },
      tag: { type: 'string', short: 't', multiple: true, default: [] },
      'exclude-tag': { type: 'string', short: 'x', multiple: true, default: [] },
      grep: { type: 'string', short: 'g' },
      browser: { type: 'string', short: 'b', default: 'chromium' },
      headed: { type: 'boolean', default: false },
      timeout: { type: 'string', default: '10000' },
      screenshots: { type: 'string', default: 'failure' },
      'report-dir': { type: 'string', default: 'reports' },
      'no-ai': { type: 'boolean', default: false },
      'no-cache': { type: 'boolean', default: false },
      model: { type: 'string' },
      'update-snapshots': { type: 'boolean', short: 'u', default: false },
      'visual-threshold': { type: 'string' },
      out: { type: 'string', short: 'o', default: 'recording.json' },
      name: { type: 'string', short: 'n', default: 'Recorded test' },
      verbose: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, target, ...moreTargets] = positionals;
  if (values.help || !command) { console.log(HELP); return 0; }
  if (values.verbose) setLogLevel('debug');

  if (command === 'cache' && target === 'clear') {
    new StepCache().clear();
    log.info('Step cache cleared.');
    return 0;
  }
  if (!target) { console.log(HELP); return 1; }
  if (command === 'record') return record(target, values);
  const filters = { tags: values.tag, excludeTags: values['exclude-tag'], grep: values.grep };
  const suites = [target, ...moreTargets].flatMap((t) => loadSuites(t, filters));
  if (!suites.length) { log.warn('No tests matched.'); return 1; }

  if (command === 'plan') return plan(suites);
  if (command !== 'run') { console.log(HELP); return 1; }

  const useAi = !values['no-ai'] && ClaudeResolver.isConfigured();
  const resolver = useAi ? new ClaudeResolver({ model: values.model }) : null;
  if (!useAi) log.info(paint('dim', 'Claude: off – running with the rule parser and cache only.'));
  else log.info(paint('dim', `Claude: ${resolver.model} (effort ${resolver.effort}) for unrecognised steps and healing.`));

  const cache = new StepCache({ enabled: !values['no-cache'] });
  const run = await runSuites(suites, {
    browser: values.browser,
    headed: values.headed,
    workers: Number(values.workers),
    retries: Number(values.retries),
    timeout: Number(values.timeout),
    screenshots: values.screenshots,
    reportDir: values['report-dir'],
    cache,
    resolver,
    updateSnapshots: values['update-snapshots'],
    visualThreshold: parseVisualThreshold(values['visual-threshold']),
  });
  const summary = writeReports(run, values['report-dir'], { resolver, cache });

  const { tests, steps, ai } = summary;
  log.info(`\n${paint(tests.failed ? 'red' : 'green', `${tests.passed}/${tests.total} passed`)}${tests.flaky ? paint('yellow', ` · ${tests.flaky} flaky`) : ''} in ${(summary.durationMs / 1000).toFixed(1)}s`);
  log.info(paint('dim', `Steps: ${steps.total} · rule ${steps.bySource.rule} · cache ${steps.bySource.cache} · AI ${steps.bySource.ai} · healed ${steps.healed}`));
  if (ai) log.info(paint('dim', `Claude: ${ai.calls} call(s), ${ai.inputTokens} in / ${ai.outputTokens} out tokens, ≈ $${ai.estimatedCostUsd.toFixed(4)}`));
  log.info(paint('dim', `Report: ${values['report-dir']}/index.html · JUnit: ${values['report-dir']}/junit.xml`));
  return tests.failed ? 1 : 0;
}

/** "0.5" or "0.5%" means half a percent of pixels; returns a fraction. */
export function parseVisualThreshold(text) {
  if (text == null || text === '') return DEFAULT_VISUAL_THRESHOLD;
  const n = Number(String(text).trim().replace(/%$/, ''));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`--visual-threshold must be a percentage between 0 and 100, got "${text}"`);
  return n / 100;
}

async function record(url, values) {
  const { startRecorder } = await import('./record/recorder.js');
  const target = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
  const interrupted = new Promise((resolve) => process.once('SIGINT', () => resolve('interrupted')));
  const session = await startRecorder({ url: target, browser: values.browser, name: values.name });
  log.info(`Recording on ${target}. Use the browser, then close it or press Ctrl+C to save.`);
  const reason = await Promise.race([session.done, interrupted]);
  const suite = await session.stop();
  const file = path.resolve(values.out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(suite, null, 2)}\n`);
  const steps = suite.tests[0].steps;
  const rel = path.relative(process.cwd(), file);
  const shown = rel && !rel.startsWith('..') ? rel : file;
  log.info(`\n${paint('green', `Saved ${steps.length} step(s)`)} to ${shown} (${reason}).`);
  for (const step of steps) log.info(paint('dim', `  ${step}`));
  if (suite.variables) log.warn(`Recorded password values are stored under "variables" (${Object.keys(suite.variables).join(', ')}). Move them to environment variables before committing.`);
  log.info(paint('dim', `Replay with: qa-agent run ${shown}`));
  return 0;
}

/** One-line summary of what a parsed action will do, for `plan`. */
function planDetail(action) {
  const t = action.target ? `→ "${action.target.query}" (${action.target.kind})` : '';
  switch (action.type) {
    case 'api_request': return `${action.method} ${action.value}${action.body ? ' + body' : ''}`;
    case 'assert_response_json': return `${action.path} ${action.match} ${action.expected}`;
    case 'store_response_json': return `${action.path} → {{${action.variable}}}`;
    case 'assert_screenshot': return `baseline "${action.value}"${t ? ` ${t}` : ' (page)'}`;
    case 'assert_a11y': return `axe: ${action.value === 'all' ? 'any' : `${action.value}+`} impact${action.exclude ? `, excluding ${action.exclude}` : ''}`;
    default: return t || (action.value ?? action.expected ?? '');
  }
}

function plan(suites) {
  let ai = 0;
  let total = 0;
  for (const suite of suites) {
    log.info(paint('cyan', `\n${suite.suite}`) + paint('dim', `  (${suite.file})`));
    for (const test of suite.tests) {
      log.info(`  ${test.name}${test.tags.length ? paint('dim', `  [${test.tags.join(', ')}]`) : ''}`);
      for (const step of [...(suite.beforeEach || []), ...test.steps]) {
        total++;
        const action = parseStep(step);
        if (!action) ai++;
        const how = action
          ? `${paint('green', action.type.padEnd(22))} ${paint('dim', planDetail(action))}`
          : `${paint('magenta', 'Claude'.padEnd(22))} ${paint('dim', 'resolved at run time from the page snapshot')}`;
        log.info(`    ${how}  ${paint('dim', '·')} ${step}`);
      }
    }
  }
  log.info(`\n${total} step(s): ${total - ai} handled by the rule parser, ${ai} need Claude.`);
  return 0;
}
