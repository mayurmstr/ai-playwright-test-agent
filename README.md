# AI Playwright Test Agent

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

![HTML report](docs/images/report.png)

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

## Project layout

```
bin/qa-agent.js          CLI entry point
src/
  cli.js                 argument parsing, run and plan commands
  parser/ruleParser.js   deterministic natural-language step parser
  browser/snapshot.js    compact accessibility snapshot of the page
  browser/locator.js     locator strategies, ranking, fuzzy matching
  llm/claude.js          Claude resolver and healer (structured output)
  engine/stepRunner.js   cache → rules → Claude, execution, self-healing
  engine/testRunner.js   browser lifecycle, workers, retries, traces
  engine/actions.js      Playwright implementation of every action
  engine/cache.js        persistent step cache
  engine/loader.js       JSON and plain-text suite loading
  report/                HTML dashboard, JUnit XML, JSON summary
examples/saucedemo/      sample suites against a public demo store
test/                    unit and integration tests (node:test)
docs/                    documentation
```

## Requirements

Node.js 20 or newer. Claude access is optional: without it, the rule parser and
cache handle every step written in the supported phrasings.

## License

MIT
