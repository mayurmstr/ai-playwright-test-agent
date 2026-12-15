# Extending

## Add a phrase to the rule parser

Rules live in `src/parser/ruleParser.js` as `[regex, builder]` pairs and are
tried in order. Quoted strings are already replaced by `§0`, `§1`... so a rule
only describes the sentence shape:

```js
// "Scroll to "Footer""
[/^scroll(?: down)? to(?: the)? (§\d+)$/i,
  (m, q) => ({ type: 'scroll_to', target: target(q(m[1])) })],
```

Put specific rules above general ones, add the phrasing to
`test/ruleParser.test.js`, and run `npm test`.

## Add an action

1. Implement it in `src/engine/actions.js` (`executeAction` switch).
2. If it needs an element, add it to `NEEDS_TARGET`; if the element may be
   absent, add it to `TARGET_OPTIONAL`.
3. Add it to `SUPPORTED_ACTIONS` in the parser. The Claude schema is generated
   from that list, so Claude can use it right away; describe it in the system
   prompt in `src/llm/claude.js`. If the action needs fields the schema does not
   model (like `method` or `path`), add it to `RULE_ONLY_ACTIONS` instead so
   Claude never produces it.
4. Add a parser rule and tests.
5. If a failure should carry data into the report, throw an error with a
   `record` property; it is merged into the step result.

## Add a reporter

Reporters are plain functions over the run object (`results` with per-step
records). Add a module in `src/report/` and write its output from
`writeReports` in `src/report/index.js`.

## Use a different model

Pass `--model` or set `CLAUDE_MODEL`, and add its price to `PRICING` in
`src/llm/claude.js` for accurate cost estimates.

## Tests

```bash
npm test
```

- `test/ruleParser.test.js`, `locator.test.js`, `variables.test.js`,
  `loader.test.js`, `report.test.js`, `recordSteps.test.js`, `cli.test.js`:
  pure unit tests
- `test/claude.test.js`: the Claude resolver with a mocked client (request
  shape, schema validation, refusals, usage accounting)
- `test/engine.test.js`: the engine against a local HTML fixture
  (`test/fixtures/app.html`) with a scripted fake Claude, covering strategy and
  fuzzy resolution, AI resolution, healing, and the rule that failing
  assertions are never healed
- `test/visual.test.js`: pixel diff and the baseline lifecycle (create, match,
  mismatch with diff images, threshold, update)
- `test/api.test.js`: API steps against a local HTTP server, including cookies
  shared with the page
- `test/a11y.test.js`: axe-core checks against local fixtures
- `test/recorder.test.js`: a headless recording session, replayed through the
  engine

None of the tests need network access or an API key.
