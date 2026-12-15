# AI Playwright Test Agent

[![CI](https://github.com/mayurmstr/ai-playwright-test-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/mayurmstr/ai-playwright-test-agent/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![A plain-English saucedemo test running step by step](https://raw.githubusercontent.com/mayurmstr/ai-playwright-test-agent/main/docs/images/demo.gif)

Write browser tests in plain English. The agent turns each step into a real
[Playwright](https://playwright.dev) action, finds a stable locator for it, heals
locators when the UI changes, and only calls Claude for the steps that need it.

```json
{
  "suite": "Checkout",
  "tests": [{
    "name": "Buy the most expensive item",
    "steps": [
      "Navigate to https://www.saucedemo.com",
      "Fill \"standard_user\" into the \"Username\" field",
      "Fill \"{{PASSWORD}}\" into the \"Password\" field",
      "Click the \"Login\" button",
      "Open the product page of the most expensive item",
      "Put this product into the shopping cart",
      "Click \"shopping-cart-link\"",
      "Store the text of \"inventory-item-price\" as PRICE",
      "Click the \"Checkout\" button",
      "Verify the URL contains \"checkout-step-one\""
    ]
  }]
}
```

Lines like *"Open the product page of the most expensive item"* are resolved by
Claude from a snapshot of the page; the rest run through the built-in parser
with no model call.

The same plain-English style covers more than clicks:

```text
Verify the page matches the screenshot "home"                 # visual regression
Verify the "header" element matches the screenshot "header"
Send POST request to "{{API}}/posts" with body '{"title":"x"}'  # API testing
Verify the response JSON "id" is "101"
Verify the page has no serious accessibility violations       # axe-core
```

**Live report:** <https://mayurmstr.github.io/ai-playwright-test-agent/>, the
example suites run on every push to `main`.

![HTML report](https://raw.githubusercontent.com/mayurmstr/ai-playwright-test-agent/main/docs/images/report.png)

## Why it is different

| | |
|---|---|
| **Hybrid resolution** | A deterministic phrase parser handles common steps (click, fill, select, assertions, waits, conditionals...) with no model call. Claude is used only for phrasings the parser does not know. |
| **Grounded AI** | Claude never writes selectors. It picks an element *ref* from a compact accessibility snapshot of the page, and the engine converts that element into a stable, verified locator. |
| **Stable locators** | Every target is resolved by ranked strategies: test id → role + name → label → placeholder → id → text, then fuzzy matching. A locator is kept only if it matches exactly one visible element. |
| **Safe self-healing** | When an element disappears or moves, the engine re-targets it (fuzzy matching, then Claude) and records the heal. It never "heals" an assertion that failed on an element that exists, so real bugs still fail. |
| **Step cache** | Resolved steps are cached per test and page, so a stable suite re-runs with zero model calls and no locator probing. |
| **Built for CI** | Parallel workers with isolated browser contexts, retries with flaky detection, JUnit XML, a self-contained HTML dashboard, screenshots, and Playwright traces for every failure. |
| **Cost aware** | Every run reports how each step was resolved (rule, cache, AI, healed), token usage and the estimated Claude cost. |
| **Record mode** | `qa-agent record <url>` turns your clicks and typing into a suite of plain-English steps that replay with no model calls. |
| **Visual, API and a11y** | Pixel-diff screenshot baselines, HTTP request steps that share cookies with the page, and axe-core accessibility checks, all as plain-English steps. |

## Quick start

```bash
git clone https://github.com/mayurmstr/ai-playwright-test-agent.git
cd ai-playwright-test-agent
npm install
npx playwright install chromium

# Offline: rule parser + cache only, no API key needed
node bin/qa-agent.js run examples/saucedemo --no-ai --exclude-tag ai

# See how each step will be resolved, without opening a browser
node bin/qa-agent.js plan examples/saucedemo
```

To enable Claude for free-form steps and healing, sign in with `ant auth login`
or set `ANTHROPIC_API_KEY` (copy `.env.example` to `.env`), then:

```bash
node bin/qa-agent.js run examples/saucedemo --workers 4 --retries 1
open reports/index.html
```

## Record a test

```bash
node bin/qa-agent.js record https://www.saucedemo.com --out tests/login.json --name "Log in"
```

A browser opens. Click, type, pick options and press Enter as a user would,
then close the browser (or press Ctrl+C). The suite is written with the
phrasings the rule parser understands:

```json
"steps": [
  "Navigate to \"https://www.saucedemo.com\"",
  "Fill \"standard_user\" into the \"username\" field",
  "Fill \"{{PASSWORD}}\" into the \"password\" field",
  "Press \"Enter\" in the \"password\" field",
  "Click \"add-to-cart-sauce-labs-backpack\"",
  "Verify the URL contains \"/inventory.html\""
]
```

Targets are the most readable stable handle for each element (test id, then
label, accessible name, placeholder, text), keystrokes are merged into one
Fill step, and password values become `{{PASSWORD}}` variables.

## Visual, API and accessibility steps

```bash
node bin/qa-agent.js run examples/visual-a11y --no-ai     # first run creates baselines
node bin/qa-agent.js run examples/visual-a11y --no-ai -u  # accept an intended UI change
node bin/qa-agent.js run examples/api --no-ai
```

- **Visual regression.** Baselines live next to the suite in
  `__screenshots__/<name>-<browser>-<platform>.png`. The first run creates them;
  later runs fail when more than `--visual-threshold` percent of pixels differ
  (default 0.1), and the report shows expected, actual and diff images.
- **API.** `Send GET|POST|PUT|PATCH|DELETE request to "..."`, then assert on the
  status, the body or a JSON dot path, and store values for later steps.
  Requests use the browser context, so they carry the page's cookies.
- **Accessibility.** axe-core checks for all violations, or only serious and
  critical ones. Rule ids and node counts appear in the failure; full details
  go into `results.json` and the report.

## Docker

```bash
docker build -t qa-agent .
docker run --rm --ipc=host -v "$PWD/tests:/work/tests" -v "$PWD/reports:/work/reports" \
  qa-agent run tests --no-ai
```

The image is based on `mcr.microsoft.com/playwright` (browsers and fonts
included). See [Reports and CI](docs/reports-and-ci.md#docker).

## How a step is resolved

```mermaid
flowchart LR
    S[Plain-English step] --> C{Step cache?}
    C -- hit --> X[Execute]
    C -- miss --> P{Rule parser}
    P -- matched --> L[Rank locator strategies<br/>+ fuzzy match]
    P -- unknown --> AI[Claude picks action + element ref<br/>from page snapshot]
    L -- not found --> AI
    L --> X
    AI --> V[Convert ref to stable locator] --> X
    X -- element missing --> H[Heal: re-target, retry once] --> X
    X -- passed --> W[Write cache]
```

## Documentation

- [Writing tests](docs/writing-tests.md): file formats and the full step-syntax reference
- [Architecture](docs/architecture.md): how resolution, locators, healing and the cache work
- [Configuration](docs/configuration.md): CLI options, environment variables, Claude model and cost
- [Reports and CI](docs/reports-and-ci.md): HTML/JUnit/JSON output, traces, GitHub Actions
- [Extending](docs/extending.md): add phrases, actions or reporters, and run the test suite
- [Contributing](CONTRIBUTING.md): development setup and pull request checklist

## Project layout

```
bin/qa-agent.js          CLI entry point
src/
  cli.js                 argument parsing, run, plan and record commands
  parser/ruleParser.js   deterministic natural-language step parser
  browser/snapshot.js    compact accessibility snapshot of the page
  browser/locator.js     locator strategies, ranking, fuzzy matching
  llm/claude.js          Claude resolver and healer (structured output)
  engine/stepRunner.js   cache → rules → Claude, execution, self-healing
  engine/testRunner.js   browser lifecycle, workers, retries, traces
  engine/actions.js      Playwright implementation of every action
  engine/visual.js       screenshot baselines and pixel diff (pixelmatch)
  engine/api.js          HTTP request steps on the context's request API
  engine/a11y.js         axe-core accessibility checks
  record/recorder.js     record mode: browser listener and event capture
  record/steps.js        recorded events → plain-English steps (pure)
  engine/cache.js        persistent step cache
  engine/loader.js       JSON and plain-text suite loading
  report/                HTML dashboard, JUnit XML, JSON summary
examples/saucedemo/      sample UI suites against a public demo store
examples/api/            API suite against jsonplaceholder.typicode.com
examples/visual-a11y/    visual regression and accessibility suites (+ baselines)
scripts/                 demo GIF generator
Dockerfile               container image on the official Playwright base
test/                    unit and integration tests (node:test)
docs/                    documentation
```

## Requirements

Node.js 20 or newer (CI runs on 22). Claude access is optional: without it, the rule parser and
cache handle every step written in the supported phrasings.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
