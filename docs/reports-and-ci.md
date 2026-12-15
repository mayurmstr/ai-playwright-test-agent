# Reports and CI

Every run writes to `--report-dir` (default `reports/`):

| File | Contents |
|---|---|
| `index.html` | Self-contained dashboard: totals, pass rate, filters, per-step resolution (rule / cache / AI / healed), locators, errors, screenshots |
| `junit.xml` | JUnit XML for CI test views (GitHub Actions, Jenkins, GitLab, Azure DevOps) |
| `results.json` | Full machine-readable results and the summary |
| `screenshots/` | Failure screenshots, plus every step with `--screenshots all` and any `Take a screenshot` step |
| `traces/` | A Playwright trace for each failed test |

Open a trace with:

```bash
npx playwright show-trace reports/traces/<test>.zip
```

The trace has a timeline, DOM snapshots before and after each action, network
calls and console output, which is usually enough to diagnose a failure without
re-running it.

## GitHub Actions

`.github/workflows/ci.yml` in this repository:

1. runs the unit and integration tests (`npm test`),
2. runs the example suites offline (`--no-ai --exclude-tag ai`),
3. runs the AI example suite only when an `ANTHROPIC_API_KEY` secret is set,
4. uploads the reports as a build artifact.

To run your own suites in CI, add a job like this:

```yaml
- run: npm ci && npx playwright install --with-deps chromium
- run: node bin/qa-agent.js run tests/e2e --workers 4 --retries 1
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
    BASE_URL: https://staging.example.com
- uses: actions/upload-artifact@v4
  if: always()
  with: { name: e2e-report, path: reports }
```

## Jenkins and others

Run the same command and publish `reports/junit.xml` with the JUnit plugin and
`reports/index.html` with the HTML Publisher plugin.
