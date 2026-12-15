# Contributing

Thanks for helping improve AI Playwright Test Agent. Bug reports, new step
phrasings, docs fixes and features are all welcome.

## Development setup

```bash
git clone https://github.com/mayurmstr/ai-playwright-test-agent.git
cd ai-playwright-test-agent
npm install
npx playwright install chromium
npm test
```

`npm test` needs no network and no API key. The example suites need network
access (they run against saucedemo.com and jsonplaceholder.typicode.com):

```bash
node bin/qa-agent.js run examples/saucedemo --no-ai -x ai -w 4
node bin/qa-agent.js run examples/api examples/visual-a11y --no-ai -x known-issues -w 4
```

## Where things live

See [docs/architecture.md](docs/architecture.md) for the full picture and
[docs/extending.md](docs/extending.md) for recipes: adding a phrase, an action
or a reporter.

## Guidelines

- **Plain JavaScript (ESM), no TypeScript, no build step.** Keep modules small
  and start each with a short comment that explains why it exists and the
  decisions it makes.
- **Every new phrasing or action needs tests** in `test/` (`node:test`). Parser
  phrasings go in `test/ruleParser.test.js`; behaviour that needs a browser goes
  against a local fixture in `test/fixtures/`, never a live site.
- **Tests stay offline.** No network, no API key. Use local fixtures, a local
  HTTP server (see `test/api.test.js`) or a scripted fake for Claude (see
  `test/engine.test.js`).
- **Never weaken self-healing safety.** A failing assertion on an element that
  exists must fail, not heal.
- **Docs move with code.** New steps go into the step reference in
  `docs/writing-tests.md`; new flags into `docs/configuration.md`.
- **Visual baselines** in `examples/visual-a11y/__screenshots__/` are per
  platform. Regenerate Linux baselines in the Playwright container, not on a
  laptop:

  ```bash
  docker build -t qa-agent .
  docker run --rm --ipc=host -v "$PWD/examples:/work/examples" qa-agent \
    run examples/visual-a11y --no-ai -x known-issues --update-snapshots
  ```

## Pull requests

1. Fork and create a branch from `main`.
2. Make the change with tests and docs.
3. Run `npm test` and the offline example suites.
4. Open a pull request and fill in the template. CI runs the same checks.

Keep pull requests focused: one feature or fix each is easier to review.

## Reporting bugs

Use the bug report template. The most useful things to include are the step
text, the `qa-agent` command, the console output with `--verbose`, and
`reports/results.json` or the trace for the failing test (remove anything
sensitive first).
