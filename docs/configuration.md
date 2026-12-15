# Configuration

## CLI

```
qa-agent run <file-or-dir>... [options]
qa-agent plan <file-or-dir>...
qa-agent record <url> [--out file.json] [--name "Test name"]
qa-agent cache clear
```

`run` and `plan` accept several files or directories:
`qa-agent run examples/saucedemo examples/api`.

| Option | Default | Description |
|---|---|---|
| `-w, --workers <n>` | `2` | Tests run in parallel |
| `-r, --retries <n>` | `0` | Re-run a failed test up to n times; a test that passes on retry is reported as flaky |
| `-t, --tag <tag>` | | Only tests with this tag (repeatable) |
| `-x, --exclude-tag <tag>` | | Skip tests with this tag (repeatable) |
| `-g, --grep <text>` | | Only tests whose name contains the text |
| `-b, --browser <name>` | `chromium` | `chromium`, `firefox` or `webkit` (install with `npx playwright install <name>`) |
| `--headed` | off | Show the browser window |
| `--timeout <ms>` | `10000` | Per-action and per-assertion timeout |
| `--screenshots <mode>` | `failure` | `failure`, `all` (after every step) or `off` |
| `--report-dir <dir>` | `reports` | Output directory |
| `--no-ai` | off | Never call Claude |
| `--no-cache` | off | Neither read nor write the step cache |
| `--model <id>` | `claude-opus-5-5` | Claude model |
| `-u, --update-snapshots` | off | Overwrite visual baselines with the current screenshots instead of comparing |
| `--visual-threshold <p>` | `0.1` | Percentage of pixels allowed to differ before a visual step fails (`0.5` or `0.5%`; `0` = exact) |
| `-v, --verbose` | off | Print every step with its resolution |

### `record`

| Option | Default | Description |
|---|---|---|
| `-o, --out <file>` | `recording.json` | Where the suite is written |
| `-n, --name <name>` | `Recorded test` | Test (and suite) name |
| `-b, --browser <name>` | `chromium` | Browser to record in |

A URL without a scheme gets `https://`.

The exit code is `0` when all tests pass, `1` when any test fails and `2` on a
configuration or runtime error, so it can gate a CI job.

## Environment

Values are read from the environment and from a `.env` file in the working
directory (see `.env.example`).

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API key. Alternatively run `ant auth login` once; the SDK picks up the stored profile. |
| `CLAUDE_MODEL` | Model id, default `claude-opus-5-5` |
| `CLAUDE_EFFORT` | `low` (default), `medium`, `high`, `xhigh` or `max` |
| `QA_LOG_LEVEL` | `debug`, `info` (default), `warn`, `error`, `silent` |
| `NO_COLOR` | Disable coloured output |
| anything else | Available to tests as `{{NAME}}` |

## Claude usage and cost

Claude is called only for:

- steps the rule parser does not recognise (first run only, then cached), and
- targets that cannot be found, and healing.

A typical run of a stable suite therefore makes **zero** calls. The console and
`results.json` report the number of calls, tokens and an estimated cost from the
model's list price. Use `qa-agent plan` to see in advance which steps will need
Claude, and `--no-ai` to forbid calls entirely (for example on forks without
secrets).

## The step cache

Stored in `.qa-cache/<suite>.json` (git-ignored by default). You can commit it
to share resolutions across machines and CI. Run `qa-agent cache clear` after
large UI changes, or pass `--no-cache` for a run that resolves everything
afresh.
