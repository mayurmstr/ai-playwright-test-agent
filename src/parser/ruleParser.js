/**
 * Deterministic natural-language step parser.
 *
 * Handles the common phrasings of browser test steps without any model call, so
 * a well-written suite runs fast, free and fully offline. Anything it does not
 * recognise returns null and is handed to the Claude resolver instead.
 *
 * Quoted strings are lifted out first and replaced with placeholders (§0, §1...)
 * so the patterns never have to reason about punctuation inside user values.
 * Inside double quotes, \" is an escaped quote, so a JSON request body can be
 * written inline: with body "{\"title\":\"x\"}".
 */

const KIND_WORDS = {
  button: 'button', btn: 'button', link: 'link', tab: 'tab', icon: 'any', menu: 'any', item: 'any',
  element: 'any', field: 'field', input: 'field', box: 'field', textbox: 'field', textarea: 'field',
  checkbox: 'checkbox', dropdown: 'select', select: 'select', list: 'select', heading: 'heading',
  title: 'any', label: 'any', text: 'any', message: 'any', option: 'any',
};
const KIND = `(?:\\s+(${Object.keys(KIND_WORDS).join('|')}))?`;
const ASSERT = String.raw`^(?:verify|assert|expect|ensure|confirm|check that|validate)(?:\s+that)?\s+`;

/** Splits "1. Click ..." / "- Click ..." prefixes and lifts quoted strings. */
export function tokenize(step) {
  const quotes = [];
  const text = String(step)
    .trim()
    .replace(/^(?:\d+[.)]|[-*•])\s*/, '')
    .replace(/[.;]\s*$/, '')
    .replace(/"((?:[^"\\]|\\.)*)"|“([^”]*)”|'([^']*)'/g, (_m, a, b, c) => {
      quotes.push(a != null ? a.replace(/\\"/g, '"') : b ?? c);
      return `§${quotes.length - 1}`;
    })
    .replace(/\s+/g, ' ');
  return { text, quotes };
}

const target = (query, kindWord) => ({ query, kind: KIND_WORDS[kindWord?.toLowerCase()] || 'any' });
/** A token that may be quoted (§n) or a bare word. */
const unquote = (token, q) => (token.startsWith('§') ? q(token) : token);

/**
 * Each rule: [regex, builder(match, q)] where q(i) restores a quoted string.
 * Order matters: more specific phrasings come first.
 */
const RULES = [
  // ---- conditional: if "X" is visible, <step> ---------------------------------
  [/^if (?:the )?(§\d+)(?:\s+\w+)? (?:is|are) (visible|displayed|present|not visible|hidden|absent)(?:,|:| then)\s*(.+)$/i,
    (m, q, restore) => {
      const then = parseStep(restore(m[3]));
      if (!then) return null;
      return {
        type: 'conditional',
        condition: { state: /not|hidden|absent/i.test(m[2]) ? 'hidden' : 'visible', target: target(q(m[1])) },
        then,
      };
    }],

  // ---- API requests (no browser element; uses the context's request API) -------
  [/^(?:send|make|perform|do)(?: an?)? (GET|POST|PUT|PATCH|DELETE|HEAD) request (?:to|for) (§\d+|\S+)(?: with(?: json| JSON)? body (§\d+))?$/i,
    (m, q) => ({ type: 'api_request', method: m[1].toUpperCase(), value: unquote(m[2], q), body: m[3] ? q(m[3]) : null })],
  [/^(?:set|use)(?: the)? request header (§\d+) (?:to|as) (§\d+)$/i,
    (m, q) => ({ type: 'api_header', variable: q(m[1]), value: q(m[2]) })],
  [new RegExp(`${ASSERT}(?:the )?(?:response )?status(?: code)? (?:is|equals|was) (\\d{3})$`, 'i'),
    (m) => ({ type: 'assert_response_status', expected: m[1] })],
  [new RegExp(`${ASSERT}(?:the )?response(?: body)? (contains|includes|is|equals) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_response_body', expected: q(m[2]), match: /contain|include/i.test(m[1]) ? 'contains' : 'equals' })],
  [new RegExp(`${ASSERT}(?:the )?response json (§\\d+) (is|equals|contains|includes) (§\\d+|\\S+)$`, 'i'),
    (m, q) => ({ type: 'assert_response_json', path: q(m[1]), expected: unquote(m[3], q), match: /contain|include/i.test(m[2]) ? 'contains' : 'equals' })],
  [/^(?:store|save|remember|capture)(?: the)? response json (§\d+) (?:as|in|into) (?:variable )?(§\d+|[A-Za-z_][A-Za-z0-9_]*)$/i,
    (m, q) => ({ type: 'store_response_json', path: q(m[1]), variable: unquote(m[2], q) })],

  // ---- visual regression -----------------------------------------------------
  [new RegExp(`${ASSERT}(?:the )?(?:whole |full )?page (?:matches|looks like) (?:the )?(?:screenshot|baseline|snapshot) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_screenshot', value: q(m[1]), target: null })],
  [new RegExp(`${ASSERT}(?:the )?(§\\d+)${KIND} (?:matches|looks like) (?:the )?(?:screenshot|baseline|snapshot) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_screenshot', value: q(m[3]), target: target(q(m[1]), m[2]) })],

  // ---- accessibility -----------------------------------------------------------
  [new RegExp(`${ASSERT}(?:the )?page has no (?:(serious|critical) )?(?:accessibility|a11y) (?:violations|issues|errors)(?: (?:excluding|except|ignoring) (§\\d+))?$`, 'i'),
    (m, q) => ({ type: 'assert_a11y', value: m[1] ? m[1].toLowerCase() : 'all', exclude: m[2] ? q(m[2]) : null })],

  // ---- navigation --------------------------------------------------------------
  [/^(?:go back|navigate back)$/i, () => ({ type: 'back' })],
  [/^(?:reload|refresh)(?: the)?(?: page)?$/i, () => ({ type: 'reload' })],
  [/^(?:navigate|go|open|visit|browse)(?: to)?(?: the)?(?: url| page| site)? (§\d+|\S+)$/i,
    (m, q) => ({ type: 'navigate', value: m[1].startsWith('§') ? q(m[1]) : m[1] })],

  // ---- waits ------------------------------------------------------------------
  [/^wait(?: for)? (\d+(?:\.\d+)?) ?(ms|milliseconds?|s|secs?|seconds?)$/i,
    (m) => ({ type: 'wait', value: String(/^ms|milli/i.test(m[2]) ? Number(m[1]) : Number(m[1]) * 1000) })],
  [new RegExp(`^wait (?:for|until) (?:the )?(§\\d+)${KIND}(?: (?:to be|is|to))? ?(visible|hidden|appear|appears|disappear|disappears|gone)?$`, 'i'),
    (m, q) => ({ type: 'wait_for', target: target(q(m[1]), m[2]), value: /hidden|disappear|gone/i.test(m[3] || '') ? 'hidden' : 'visible' })],

  // ---- assertions -------------------------------------------------------------
  [new RegExp(`${ASSERT}(?:the )?(?:page )?url (?:contains|includes|has) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_url', expected: q(m[1]), match: 'contains' })],
  [new RegExp(`${ASSERT}(?:the )?(?:page )?url (?:is|equals) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_url', expected: q(m[1]), match: 'equals' })],
  [new RegExp(`${ASSERT}(?:the )?(?:page )?title (is|equals|contains|includes) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_title', expected: q(m[2]), match: /contain|include/i.test(m[1]) ? 'contains' : 'equals' })],
  [new RegExp(`${ASSERT}(?:there (?:are|is) )?(\\d+) (§\\d+)(?:\\s+\\w+)?(?: (?:are|is))?(?: (?:visible|displayed|shown|present|listed|found))?$`, 'i'),
    (m, q) => ({ type: 'assert_count', target: target(q(m[2])), expected: m[1] })],
  [new RegExp(`${ASSERT}(?:the )?(§\\d+)${KIND} (?:has value|value is|has the value) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_value', target: target(q(m[1]), m[2]), expected: q(m[3]) })],
  [new RegExp(`${ASSERT}(?:the )?(§\\d+)${KIND} (?:text )?(?:is|equals|reads|has exact text) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_text', target: target(q(m[1]), m[2]), expected: q(m[3]), match: 'equals' })],
  [new RegExp(`${ASSERT}(?:the )?(§\\d+)${KIND} (?:contains|includes|has text|shows|displays|has the text)(?: text)? (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_text', target: target(q(m[1]), m[2]), expected: q(m[3]), match: 'contains' })],
  [new RegExp(`${ASSERT}(?:the )?(?:text )?(§\\d+)${KIND} (?:is|are) (?:not (?:visible|displayed|shown|present)|hidden|absent|gone)$`, 'i'),
    (m, q) => ({ type: 'assert_hidden', target: target(q(m[1]), m[2]) })],
  [new RegExp(`${ASSERT}(?:the )?(?:text )?(§\\d+)${KIND} (?:is|are) (?:visible|displayed|shown|present|on (?:the )?page)$`, 'i'),
    (m, q) => ({ type: 'assert_visible', target: target(q(m[1]), m[2]) })],
  [new RegExp(`${ASSERT}(?:the )?(§\\d+)${KIND} (?:is|are) (enabled|disabled|checked|unchecked)$`, 'i'),
    (m, q) => ({ type: 'assert_state', target: target(q(m[1]), m[2]), expected: m[3].toLowerCase() })],
  [new RegExp(`${ASSERT}(?:the )?(?:page )?(?:shows|contains|displays) (?:the )?(?:text )?(§\\d+)$`, 'i'),
    (m, q) => ({ type: 'assert_visible', target: target(q(m[1])) })],

  // ---- data capture -------------------------------------------------------------
  [new RegExp(`^(?:store|save|remember|capture)(?: the)? (?:text|value) (?:of|from) (?:the )?(§\\d+)${KIND} (?:as|in|into) (?:variable )?(§\\d+|[A-Za-z_][A-Za-z0-9_]*)$`, 'i'),
    (m, q) => ({ type: 'store_text', target: target(q(m[1]), m[2]), variable: m[3].startsWith('§') ? q(m[3]) : m[3] })],
  [/^take(?: a)?(?: full[- ]page)? screenshot(?: (?:named|as|called) (§\d+))?$/i,
    (m, q) => ({ type: 'screenshot', value: m[1] ? q(m[1]) : null })],

  // ---- form input ---------------------------------------------------------------
  [new RegExp(`^(?:fill|type|enter|input|write)(?: in)? (§\\d+) (?:in|into|on|to)(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: 'fill', target: target(q(m[2]), m[3] || 'field'), value: q(m[1]) })],
  [new RegExp(`^(?:fill|set|populate)(?: in)?(?: the)? (§\\d+)${KIND} (?:with|to|as) (§\\d+)$`, 'i'),
    (m, q) => ({ type: 'fill', target: target(q(m[1]), m[2] || 'field'), value: q(m[3]) })],
  [new RegExp(`^(?:clear)(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: 'fill', target: target(q(m[1]), m[2] || 'field'), value: '' })],
  [new RegExp(`^(?:select|choose|pick) (§\\d+) (?:from|in|on)(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: 'select', target: target(q(m[2]), 'select'), value: q(m[1]) })],
  [new RegExp(`^(check|tick|uncheck|untick)(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: /^un/i.test(m[1]) ? 'uncheck' : 'check', target: target(q(m[2]), 'checkbox') })],
  [/^(?:upload|attach) (?:file )?(§\d+) (?:to|into|in)(?: the)? (§\d+)(?:\s+\w+)?$/i,
    (m, q) => ({ type: 'upload', target: target(q(m[2]), 'field'), value: q(m[1]) })],

  // ---- pointer --------------------------------------------------------------
  [new RegExp(`^(?:double[- ]?click|dblclick)(?: on)?(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: 'dblclick', target: target(q(m[1]), m[2]) })],
  [/^(?:click|tap|press|hit)(?: on)?(?: the)? (button|link|tab) (?:labeled |labelled |named |called |with text )?(§\d+)$/i,
    (m, q) => ({ type: 'click', target: target(q(m[2]), m[1]) })],
  [new RegExp(`^(?:click|tap)(?: on)?(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: 'click', target: target(q(m[1]), m[2]) })],
  [/^(?:press|hit)(?: on)?(?: the)? (§\d+) (button|link|tab)$/i,
    (m, q) => ({ type: 'click', target: target(q(m[1]), m[2]) })],
  [new RegExp(`^(?:hover|mouse over|move the mouse over)(?: over| on)?(?: the)? (§\\d+)${KIND}$`, 'i'),
    (m, q) => ({ type: 'hover', target: target(q(m[1]), m[2]) })],

  // ---- keyboard -----------------------------------------------------------------
  [/^press(?: the)? (§\d+|[A-Za-z0-9+]+)(?: key)?(?: (?:in|on)(?: the)? (§\d+)(?:\s+\w+)?)?$/i,
    (m, q) => ({ type: 'press', value: m[1].startsWith('§') ? q(m[1]) : m[1], target: m[2] ? target(q(m[2]), 'field') : null })],
];

/** Parses one natural-language step into an action, or returns null. */
export function parseStep(step) {
  const { text, quotes } = tokenize(step);
  const q = (token) => quotes[Number(token.slice(1))];
  const restore = (fragment) => fragment.replace(/§(\d+)/g, (_m, i) => `"${quotes[Number(i)]}"`);
  for (const [regex, build] of RULES) {
    const match = text.match(regex);
    if (match) {
      const action = build(match, q, restore);
      if (action) return { ...action, source: 'rule' };
    }
  }
  return null;
}

/**
 * Actions only the rule parser produces. They carry fields (HTTP method, body,
 * JSON path, baseline name) that the Claude schema does not model, and their
 * phrasings are precise enough that a model adds nothing, so they are kept out
 * of the Claude action enum.
 */
export const RULE_ONLY_ACTIONS = [
  'api_request', 'api_header', 'assert_response_status', 'assert_response_body', 'assert_response_json',
  'store_response_json', 'assert_screenshot', 'assert_a11y',
];

export const SUPPORTED_ACTIONS = [
  'navigate', 'back', 'reload', 'click', 'dblclick', 'fill', 'select', 'check', 'uncheck', 'hover', 'press',
  'upload', 'wait', 'wait_for', 'assert_visible', 'assert_hidden', 'assert_text', 'assert_value', 'assert_url',
  'assert_title', 'assert_count', 'assert_state', 'store_text', 'screenshot', 'conditional',
  ...RULE_ONLY_ACTIONS,
];
