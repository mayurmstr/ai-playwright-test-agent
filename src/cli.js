import 'dotenv/config';
import { parseArgs } from 'node:util';
import { loadSuites } from './engine/loader.js';
import { runSuites } from './engine/testRunner.js';
import { StepCache } from './engine/cache.js';
import { ClaudeResolver } from './llm/claude.js';
import { parseStep } from './parser/ruleParser.js';
import { writeReports } from './report/index.js';
import { log, paint, setLogLevel } from './util/logger.js';

const HELP = `
qa-agent – plain-English browser tests on Playwright, with Claude for the hard parts

Usage
  qa-agent run <file-or-dir> [options]    Run test suites
  qa-agent plan <file-or-dir>             Show how each step will be resolved (no browser)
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
  --verbose, -v            Show every step and resolution detail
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
      verbose: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, target] = positionals;
  if (values.help || !command) { console.log(HELP); return 0; }
  if (values.verbose) setLogLevel('debug');

  if (command === 'cache' && target === 'clear') {
    new StepCache().clear();
    log.info('Step cache cleared.');
    return 0;
  }
  if (!target) { console.log(HELP); return 1; }
  const suites = loadSuites(target, { tags: values.tag, excludeTags: values['exclude-tag'], grep: values.grep });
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
  });
  const summary = writeReports(run, values['report-dir'], { resolver, cache });

  const { tests, steps, ai } = summary;
  log.info(`\n${paint(tests.failed ? 'red' : 'green', `${tests.passed}/${tests.total} passed`)}${tests.flaky ? paint('yellow', ` · ${tests.flaky} flaky`) : ''} in ${(summary.durationMs / 1000).toFixed(1)}s`);
  log.info(paint('dim', `Steps: ${steps.total} · rule ${steps.bySource.rule} · cache ${steps.bySource.cache} · AI ${steps.bySource.ai} · healed ${steps.healed}`));
  if (ai) log.info(paint('dim', `Claude: ${ai.calls} call(s), ${ai.inputTokens} in / ${ai.outputTokens} out tokens, ≈ $${ai.estimatedCostUsd.toFixed(4)}`));
  log.info(paint('dim', `Report: ${values['report-dir']}/index.html · JUnit: ${values['report-dir']}/junit.xml`));
  return tests.failed ? 1 : 0;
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
          ? paint('green', action.type.padEnd(14)) + paint('dim', action.target ? `→ "${action.target.query}" (${action.target.kind})` : action.value ?? action.expected ?? '')
          : paint('magenta', 'Claude'.padEnd(14)) + paint('dim', 'resolved at run time from the page snapshot');
        log.info(`    ${how}  ${paint('dim', '·')} ${step}`);
      }
    }
  }
  log.info(`\n${total} step(s): ${total - ai} handled by the rule parser, ${ai} need Claude.`);
  return 0;
}
