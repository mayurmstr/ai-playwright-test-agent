# Architecture

```
CLI (src/cli.js)
 └─ loader.js           read JSON / text suites, filter by tag and name
 └─ testRunner.js       one browser, N workers, one isolated context per test
     └─ stepRunner.js   resolve → execute → heal → cache, for every step
         ├─ ruleParser.js     plain English → action (offline)
         ├─ locator.js        target → stable Playwright locator
         ├─ snapshot.js       compact view of the page's elements
         ├─ claude.js         Claude resolver / healer (structured output)
         ├─ actions.js        Playwright implementation of each action
         └─ cache.js          persistent step cache
 └─ report/             HTML dashboard, JUnit XML, results.json
```

## Step lifecycle

1. **Cache lookup.** The key is a hash of the test name, the raw step text (with
   `{{VARIABLES}}` left unresolved) and the current page path. A hit gives the
   action and the locator directly.
2. **Rule parser.** `parseStep` lifts quoted strings into placeholders and runs
   an ordered list of patterns, producing an action such as
   `{ type: 'fill', target: { query: 'Username', kind: 'field' }, value: '{{USER}}' }`.
3. **Target resolution.** For actions with a target, `resolveQuery` tries
   candidate strategies in stability order and polls until the page settles or
   the timeout passes (see below).
4. **Claude.** Used when the parser returns `null` or no strategy finds the
   target. Claude receives the step, URL, title and the snapshot, and returns a
   structured action plus an element ref.
5. **Execution.** Variables are bound and the action runs through Playwright's
   auto-waiting APIs and web-first assertions (`expect(locator).toHaveText`...).
6. **Healing.** See below.
7. **Cache write.** On success, the action and final locator are stored. On
   failure, a cached entry is dropped so the next run resolves the step afresh.

## Locator resolution

`candidateSpecs(query, kind)` produces, in order:

| # | Strategy | Example |
|---|---|---|
| 1 | test id | `[data-test="login-button"]`, also `data-testid`, `data-qa` |
| 2 | role + exact name | `getByRole('button', { name: 'Login', exact: true })` (roles filtered by kind) |
| 3 | label / placeholder (exact) | `getByLabel('Email address')` |
| 4 | exact text | `getByText('Products', { exact: true })` |
| 5 | the same, non-exact | `getByRole('button', { name: 'Login' })` |
| 6 | fuzzy snapshot match | token overlap across name, test id, id, name attribute, placeholder and label |

Quoted CSS or XPath selectors skip this list and are used as written.

A candidate is accepted only if it matches **exactly one visible element**.
Ambiguous matches are remembered and used (first match) only as a last resort.
"Must be absent" checks (`is not visible`, `wait ... to disappear`, `If ... is
visible`) use exact strategies only, so a similar-looking neighbour can never
make them pass or fail by accident.

When Claude chooses an element, `specForElement` converts it into the most
stable unique locator available: test id → role + name → label → placeholder →
id (skipped when it looks auto-generated) → `name` attribute → text.

## The page snapshot

`takeSnapshot` runs in the page and collects interactive elements (links,
buttons, inputs, selects, ARIA roles, test ids, headings, labels) plus leaf
elements that carry text. Each one gets a ref and a one-line description:

```
e7 textbox "Username" testid="username" id="user-name" nameAttr="user-name" placeholder="Username"
e9 button "Login" testid="login-button" id="login-button"
e31 combobox testid="product-sort-container" options=["Name (A to Z)","Name (Z to A)",...]
```

This is what Claude sees: compact, deterministic and free of styling noise. It
is capped at 250 elements.

## Self-healing

A target action that fails is healed only when the **element is missing**: the
locator matches nothing, or matches several elements without an index. Healing
then:

1. re-runs strategy and fuzzy resolution against the current page, and if that
   finds nothing new,
2. asks Claude to re-target the step from a fresh snapshot, including the broken
   locator and the error.

The action is retried once with the new locator. The result is recorded as
`healed` (with the old locator) in the console, the reports and the cache.

If the element exists and the action still fails, for example an assertion on
the wrong text or a disabled button, the failure is real and is reported as it
is. Cached locators get a short existence check (up to 2 seconds) before the
action, so stale entries heal quickly instead of waiting out the full timeout.

## Claude integration

`src/llm/claude.js` makes single-shot requests with **structured outputs**
(`output_config.format` with a JSON schema), so every response is valid JSON
for the action schema, and validates it again with Zod.

- Model: `claude-opus-5-5` by default (`CLAUDE_MODEL` / `--model`)
- Effort: `low` by default (`CLAUDE_EFFORT`). Mapping a step is a small task.
- The system prompt is marked for prompt caching, so repeated calls in a run
  reuse it.
- Server-side refusal fallbacks are enabled (`fallbacks: "default"`), and a
  refusal is surfaced as a clear step error.
- Token usage and estimated cost are tracked per run.

## Concurrency and isolation

`runPool` runs tests with at most `--workers` in flight. All tests share one
browser process, and each gets its own `BrowserContext`, so cookies, storage and
tabs never leak between tests. Tracing is recorded for every test and saved only
when the test fails.
