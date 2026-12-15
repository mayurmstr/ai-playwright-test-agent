/**
 * Turns recorded browser events into plain-English steps.
 *
 * Kept free of Playwright so it can be unit-tested with plain event objects.
 * The recorder (recorder.js) only captures facts about what the user did and
 * which element they did it to; every decision about how a step should read
 * lives here:
 *
 *  - the target is the most human-readable stable handle for the element:
 *    test id > label > accessible name > placeholder > text > CSS fallback
 *  - keystrokes into one field collapse into a single Fill step
 *  - clicks that only focus a field, or that the browser synthesises (label
 *    clicks, the implicit submit after Enter), are dropped
 *  - navigations caused by a click or Enter are dropped; only navigations the
 *    user typed themselves become Navigate steps
 *  - password values are replaced by {{PASSWORD}} variables
 *  - the suite ends with "Verify the URL contains ..." for the final page
 *
 * Every generated step uses a phrasing the rule parser understands, so a
 * recording replays with no model calls.
 *
 * Event shapes (all carry `ts`, ms since epoch):
 *   { type: 'navigation', url }
 *   { type: 'click', target, detail }        detail 0 = keyboard / synthetic click
 *   { type: 'input', target, value }         fired per keystroke with the full value
 *   { type: 'select', target, value, label } <select> change; label = option text
 *   { type: 'check', target, checked }       checkbox / radio change
 *   { type: 'press', target, key }           Enter in a text input
 * `target` is an element description: { tag, type, role, testid, id, nameAttr,
 * label, ariaLabel, text, placeholder, title, alt, value }.
 */

/** A user action followed by a navigation within this window caused it. */
export const CAUSED_NAVIGATION_MS = 3000;
const MAX_TEXT = 60;

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const usable = (s) => {
  const t = clean(s);
  return t && t.length <= MAX_TEXT ? t : '';
};

const TEXT_INPUT_TYPES = new Set(['', 'text', 'email', 'password', 'search', 'tel', 'url', 'number', 'date', 'datetime-local', 'month', 'time', 'week']);
const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image']);

export function isTextField(t = {}) {
  const tag = (t.tag || '').toLowerCase();
  if (tag === 'textarea') return true;
  if (t.role === 'textbox' || t.role === 'searchbox' || t.role === 'spinbutton') return true;
  return tag === 'input' && TEXT_INPUT_TYPES.has((t.type || '').toLowerCase());
}

const isFormControl = (t = {}) => {
  const tag = (t.tag || '').toLowerCase();
  if (tag === 'select' || tag === 'option' || tag === 'textarea') return true;
  return tag === 'input' && !BUTTON_INPUT_TYPES.has((t.type || '').toLowerCase());
};

/** Kind word the parser understands, from the element's tag and role. */
export function kindOf(t = {}) {
  const tag = (t.tag || '').toLowerCase();
  const type = (t.type || '').toLowerCase();
  if (tag === 'select' || t.role === 'combobox' || t.role === 'listbox') return 'dropdown';
  if (type === 'checkbox' || t.role === 'checkbox' || t.role === 'switch') return 'checkbox';
  if (type === 'radio' || t.role === 'radio') return 'radio';
  if (isTextField(t)) return 'field';
  if (tag === 'button' || t.role === 'button' || (tag === 'input' && BUTTON_INPUT_TYPES.has(type))) return 'button';
  if (tag === 'a' || t.role === 'link') return 'link';
  return 'element';
}

/** Accessible name as a user would read it: aria-label, then visible text or value. */
function accessibleName(t, kind) {
  if (usable(t.ariaLabel)) return usable(t.ariaLabel);
  if (kind === 'button') return usable(t.text) || usable(t.value) || usable(t.title) || usable(t.alt);
  if (kind === 'link') return usable(t.text) || usable(t.title) || usable(t.alt);
  if (t.tag === 'img') return usable(t.alt);
  return '';
}

/**
 * Best target for an element: { query, by }, where `by` records which handle
 * was used (testid | label | name | placeholder | text | css).
 */
export function chooseTarget(t = {}) {
  const kind = kindOf(t);
  if (usable(t.testid)) return { query: usable(t.testid), by: 'testid', kind };
  if (usable(t.label)) return { query: usable(t.label), by: 'label', kind };
  const name = accessibleName(t, kind);
  if (name) return { query: name, by: 'name', kind };
  if (usable(t.placeholder)) return { query: usable(t.placeholder), by: 'placeholder', kind };
  if (usable(t.text)) return { query: usable(t.text), by: 'text', kind };
  const tag = (t.tag || '*').toLowerCase();
  if (t.id && /^[A-Za-z_][\w-]*$/.test(t.id)) return { query: `#${t.id}`, by: 'css', kind };
  if (t.nameAttr) return { query: `${tag}[name="${t.nameAttr}"]`, by: 'css', kind };
  return { query: tag, by: 'css', kind };
}

/** Quotes a value so the parser's tokenizer reads it back unchanged. */
export function quote(value) {
  const s = String(value);
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes("'")) return `'${s}'`;
  return `"${s.replace(/"/g, '\\"')}"`;
}

const sameTarget = (a = {}, b = {}) => JSON.stringify(chooseTarget(a)) === JSON.stringify(chooseTarget(b)) && a.id === b.id && a.nameAttr === b.nameAttr;

function targetPhrase(t) {
  const { query, by, kind } = chooseTarget(t);
  // Test ids and selectors are exact handles; a kind word adds nothing.
  if (by === 'testid' || by === 'css') return { text: quote(query), kind };
  const word = kind === 'dropdown' ? 'dropdown' : kind === 'field' ? 'field' : kind === 'button' ? 'button' : kind === 'link' ? 'link' : kind === 'checkbox' ? 'checkbox' : '';
  return { text: word ? `the ${quote(query)} ${word}` : quote(query), kind };
}

function clickStep(t) {
  const { text } = targetPhrase(t);
  return `Click ${text}`;
}

/** Text after "Verify the URL contains": the path when there is one, else the host. */
export function urlFragment(url) {
  try {
    const u = new URL(url);
    if (u.pathname && u.pathname !== '/') return `${u.pathname}${u.search}`;
    return u.host || url;
  } catch {
    return url;
  }
}

/**
 * Collapses raw events into step-level events: merges keystrokes, drops
 * noise, and marks navigations that a preceding action caused.
 */
export function normalizeEvents(events) {
  const out = [];
  let lastAction = null;
  for (const e of [...events].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))) {
    if (e.type === 'navigation') {
      const prev = out.filter((x) => x.type === 'navigation').at(-1);
      const caused = lastAction && (e.ts ?? 0) - (lastAction.ts ?? 0) <= CAUSED_NAVIGATION_MS;
      const same = prev && prev.url === e.url;
      if (!caused && !same) out.push({ ...e });
      continue;
    }
    if (e.type === 'click') {
      if (isFormControl(e.target) || e.target?.labelFor) continue;
      const prev = out.at(-1);
      if (e.detail === 0 && prev?.type === 'press' && (e.ts ?? 0) - (prev.ts ?? 0) <= 500) continue;
    }
    if (e.type === 'input') {
      const prev = out.at(-1);
      if (prev?.type === 'input' && sameTarget(prev.target, e.target)) {
        prev.value = e.value;
        prev.ts = e.ts;
        lastAction = prev;
        continue;
      }
    }
    if (e.type === 'check') {
      // Radios fire no change on the one being unselected; only record selection.
      if (kindOf(e.target) === 'radio' && !e.checked) continue;
    }
    const copy = { ...e };
    out.push(copy);
    lastAction = copy;
  }
  return out;
}

/**
 * Builds steps (and variables for secrets) from recorded events.
 * Returns { steps, variables }.
 */
export function eventsToSteps(events, { startUrl } = {}) {
  const normalized = normalizeEvents(events);
  const steps = [];
  const variables = {};
  const secretNames = new Map();

  const secretFor = (target, value) => {
    const key = JSON.stringify(chooseTarget(target));
    if (!secretNames.has(key)) {
      const name = secretNames.size ? `PASSWORD_${secretNames.size + 1}` : 'PASSWORD';
      secretNames.set(key, name);
    }
    const name = secretNames.get(key);
    variables[name] = value;
    return `{{${name}}}`;
  };

  if (startUrl) steps.push(`Navigate to ${quote(startUrl)}`);
  // The recorder's own page.goto(startUrl) (possibly redirected) is the first navigation.
  let skipStartNavigation = Boolean(startUrl);
  for (const e of normalized) {
    if (e.type !== 'navigation') skipStartNavigation = false;
    switch (e.type) {
      case 'navigation':
        if (skipStartNavigation) { skipStartNavigation = false; break; }
        if (!e.url || e.url === 'about:blank') break;
        steps.push(`Navigate to ${quote(e.url)}`);
        break;
      case 'click':
        steps.push(clickStep(e.target));
        break;
      case 'input': {
        const { text } = targetPhrase({ ...e.target, ...(isTextField(e.target) ? {} : { tag: 'input', type: 'text' }) });
        const secret = (e.target?.type || '').toLowerCase() === 'password';
        const value = secret ? secretFor(e.target, e.value) : e.value;
        if (value === '') {
          steps.push(`Clear ${text.startsWith('the ') ? text : `the ${text} field`}`);
        } else {
          steps.push(`Fill ${quote(value)} into ${text.startsWith('the ') ? text : `the ${text} field`}`);
        }
        break;
      }
      case 'select': {
        const { text } = targetPhrase(e.target);
        steps.push(`Select ${quote(e.label || e.value)} from ${text.startsWith('the ') ? text : `the ${text} dropdown`}`);
        break;
      }
      case 'check': {
        const { query, by, kind } = chooseTarget(e.target);
        const verb = e.checked ? 'Check' : 'Uncheck';
        if (by === 'testid' || by === 'css' || kind === 'radio') steps.push(`${verb} ${quote(query)}`);
        else steps.push(`${verb} the ${quote(query)} checkbox`);
        break;
      }
      case 'press': {
        const key = e.key || 'Enter';
        if (e.target && isTextField(e.target)) {
          const { text } = targetPhrase(e.target);
          steps.push(`Press ${quote(key)} in ${text.startsWith('the ') ? text : `the ${text} field`}`);
        } else {
          steps.push(`Press ${quote(key)}`);
        }
        break;
      }
      default:
        break;
    }
  }
  const navigations = events.filter((e) => e.type === 'navigation').sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  const finalUrl = navigations.at(-1)?.url || startUrl;
  if (finalUrl && finalUrl !== 'about:blank') steps.push(`Verify the URL contains ${quote(urlFragment(finalUrl))}`);
  return { steps, variables };
}

/** A complete JSON suite for the recording, ready for `qa-agent run`. */
export function buildSuite({ name = 'Recorded test', suite, url, events }) {
  const { steps, variables } = eventsToSteps(events, { startUrl: url });
  const out = { suite: suite || name };
  if (Object.keys(variables).length) out.variables = variables;
  out.tests = [{ name, tags: ['recorded'], steps }];
  return out;
}
