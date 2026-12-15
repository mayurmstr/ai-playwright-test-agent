/**
 * Locator specs and resolution.
 *
 * A "spec" is a small JSON description of how to find an element
 * ({ strategy: 'role', role: 'button', value: 'Login', exact: true }).
 * Specs are what gets cached, so they must be stable across runs: test ids,
 * roles and labels are preferred over text and structural CSS.
 */

const KIND_ROLES = {
  button: ['button', 'link', 'menuitem', 'tab'],
  link: ['link', 'button'],
  tab: ['tab', 'button', 'link'],
  checkbox: ['checkbox', 'switch', 'radio'],
  select: ['combobox', 'listbox'],
  field: ['textbox', 'searchbox', 'spinbutton', 'combobox'],
  heading: ['heading'],
  any: null,
};

const looksLikeSelector = (q) => /^(css=|xpath=|\/\/|\.\/|#[A-Za-z_][\w-]*$|#[\w-]+[\s.#[>:]|\.[A-Za-z_][\w-]*(?:$|[\s.#[>:])|\[[\w-]+)/.test(q) || /^[a-z]+[.#[][^\s]*$/i.test(q) && /[[.#]/.test(q);

export function toLocator(page, spec) {
  let loc;
  switch (spec.strategy) {
    case 'role': loc = page.getByRole(spec.role, { name: spec.value, exact: spec.exact ?? true }); break;
    case 'label': loc = page.getByLabel(spec.value, { exact: spec.exact ?? true }); break;
    case 'placeholder': loc = page.getByPlaceholder(spec.value, { exact: spec.exact ?? true }); break;
    case 'text': loc = page.getByText(spec.value, { exact: spec.exact ?? true }); break;
    case 'testid': loc = page.locator(`[data-test="${spec.value}"],[data-testid="${spec.value}"],[data-qa="${spec.value}"]`); break;
    case 'xpath': loc = page.locator(`xpath=${spec.value.replace(/^xpath=/, '')}`); break;
    case 'css': default: loc = page.locator(spec.value.replace(/^css=/, ''));
  }
  if (spec.nth != null) loc = loc.nth(spec.nth);
  return loc;
}

export function describeSpec(spec) {
  if (!spec) return '—';
  const exact = spec.exact === false ? '~' : '';
  const nth = spec.nth != null ? ` [${spec.nth}]` : '';
  switch (spec.strategy) {
    case 'role': return `role=${spec.role}[name${exact}="${spec.value}"]${nth}`;
    case 'testid': return `testid=${spec.value}${nth}`;
    default: return `${spec.strategy}${exact}=${spec.value}${nth}`;
  }
}

/** Visible-match count, with a short timeout so probing many candidates stays fast. */
async function visibleCount(page, spec) {
  try {
    const loc = toLocator(page, spec);
    const n = await loc.count();
    if (n === 0) return 0;
    let visible = 0;
    for (let i = 0; i < Math.min(n, 20); i++) if (await loc.nth(i).isVisible()) visible++;
    return visible;
  } catch {
    return 0;
  }
}

/** Candidate specs for a plain-language query, most stable first. */
export function candidateSpecs(query, kind = 'any') {
  if (looksLikeSelector(query)) {
    return [{ strategy: /^(xpath=|\/\/|\.\/)/.test(query) ? 'xpath' : 'css', value: query }];
  }
  const roles = KIND_ROLES[kind] || ['button', 'link', 'heading', 'tab', 'menuitem', 'checkbox'];
  const specs = [{ strategy: 'testid', value: query }];
  for (const role of roles) specs.push({ strategy: 'role', role, value: query, exact: true });
  if (kind === 'field' || kind === 'select' || kind === 'checkbox' || kind === 'any') {
    specs.push({ strategy: 'label', value: query, exact: true }, { strategy: 'placeholder', value: query, exact: true });
  }
  specs.push({ strategy: 'text', value: query, exact: true });
  for (const role of roles) specs.push({ strategy: 'role', role, value: query, exact: false });
  if (kind === 'field' || kind === 'select' || kind === 'any') {
    specs.push({ strategy: 'label', value: query, exact: false }, { strategy: 'placeholder', value: query, exact: false });
  }
  specs.push({ strategy: 'text', value: query, exact: false });
  return specs;
}

const tokens = (s) => String(s || '').toLowerCase().replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Fuzzy score (0..1) of how well a snapshot element matches a query, using
 * name, test id, id, name attribute, placeholder and label. Used when no exact
 * strategy matched, e.g. "sort dropdown" -> <select data-test="product-sort-container">.
 */
export function scoreElement(query, el, kind = 'any') {
  const q = tokens(query);
  if (!q.length) return 0;
  const fields = [el.name, el.testid, el.id, el.nameAttr, el.placeholder, el.label, el.text];
  let best = 0;
  for (const f of fields) {
    const t = tokens(f);
    if (!t.length) continue;
    const hits = q.filter((w) => t.some((x) => x === w || (w.length > 3 && (x.startsWith(w) || w.startsWith(x))))).length;
    const score = hits / q.length - Math.max(0, t.length - q.length) * 0.02;
    best = Math.max(best, score);
  }
  const roles = KIND_ROLES[kind];
  if (roles && !roles.includes(el.role) && !(kind === 'select' && el.tag === 'select')) best *= 0.5;
  if (!el.visible) best *= 0.6;
  return Math.max(0, Math.min(1, best));
}

/**
 * Most stable unique spec for a snapshot element. Tries test id, role+name,
 * label, placeholder, id, then exact text; returns the first that matches
 * exactly one visible element (or the first match, flagged as ambiguous).
 */
export async function specForElement(page, el) {
  const options = [];
  if (el.testid) options.push({ strategy: 'testid', value: el.testid });
  if (el.role && el.name) options.push({ strategy: 'role', role: el.role, value: el.name, exact: true });
  if (el.label) options.push({ strategy: 'label', value: el.label, exact: true });
  if (el.placeholder) options.push({ strategy: 'placeholder', value: el.placeholder, exact: true });
  if (el.id && !/\d{3,}|[a-f0-9]{8}/i.test(el.id)) options.push({ strategy: 'css', value: `#${el.id}` });
  if (el.nameAttr) options.push({ strategy: 'css', value: `${el.tag}[name="${el.nameAttr}"]` });
  if (el.text) options.push({ strategy: 'text', value: el.text, exact: true });

  let fallback = null;
  for (const spec of options) {
    const n = await visibleCount(page, spec);
    if (n === 1) return { spec, unique: true };
    if (n > 1 && !fallback) fallback = { spec: { ...spec, nth: 0 }, unique: false };
  }
  // Hidden form controls (e.g. styled checkboxes) are still addressable.
  if (!fallback && options[0]) return { spec: options[0], unique: false };
  return fallback;
}

/**
 * Resolves a rule-parsed target ({query, kind}) to a spec, trying exact
 * strategies first and fuzzy snapshot matching second.
 */
export async function resolveQuery(page, target, { snapshot, allowMultiple = false, fuzzy = true } = {}) {
  const tried = [];
  let ambiguous = null;
  for (const spec of candidateSpecs(target.query, target.kind)) {
    const n = await visibleCount(page, spec);
    tried.push(`${describeSpec(spec)} → ${n}`);
    if (n === 1 || (allowMultiple && n > 1)) return { spec, method: 'strategy', tried };
    if (n > 1 && !ambiguous) ambiguous = spec;
  }
  if (snapshot && fuzzy) {
    const ranked = snapshot
      .map((el) => ({ el, score: scoreElement(target.query, el, target.kind) }))
      .filter((r) => r.score >= 0.6)
      .sort((a, b) => b.score - a.score);
    for (const { el, score } of ranked.slice(0, 5)) {
      const found = await specForElement(page, el);
      if (found) return { spec: found.spec, method: `fuzzy(${score.toFixed(2)})`, tried };
    }
  }
  if (ambiguous && fuzzy) return { spec: { ...ambiguous, nth: 0 }, method: 'ambiguous-first', tried };
  if (ambiguous) return { spec: ambiguous, method: 'strategy', tried };
  return { spec: null, method: 'none', tried };
}

export { looksLikeSelector, KIND_ROLES };
