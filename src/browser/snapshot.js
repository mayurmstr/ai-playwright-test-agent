/**
 * Compact, model-friendly snapshot of the elements a test can act on.
 *
 * Runs inside the page and returns one descriptor per interesting element:
 * its role, accessible name, test id and a few attributes. Descriptors feed
 * both the fuzzy matcher (offline) and Claude (when a step needs the model).
 */
export async function takeSnapshot(page, { limit = 250 } = {}) {
  const elements = await page.evaluate((max) => {
    const IMPLICIT_ROLE = {
      A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', H1: 'heading', H2: 'heading',
      H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading', IMG: 'img', NAV: 'navigation', LI: 'listitem',
      OPTION: 'option', SUMMARY: 'button', LABEL: 'label', DIALOG: 'dialog', TABLE: 'table',
    };
    const INPUT_ROLE = {
      checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', image: 'button',
      range: 'slider', number: 'spinbutton', search: 'searchbox', email: 'textbox', text: 'textbox',
      password: 'textbox', tel: 'textbox', url: 'textbox',
    };
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) !== 0;
    };
    const roleOf = (el) => el.getAttribute('role')
      || (el.tagName === 'INPUT' ? INPUT_ROLE[(el.type || 'text').toLowerCase()] || 'textbox' : IMPLICIT_ROLE[el.tagName])
      || null;
    const labelText = (el) => {
      if (el.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) return clean(lbl.innerText);
      }
      const wrap = el.closest('label');
      return wrap ? clean(wrap.innerText) : '';
    };
    const nameOf = (el) => {
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const t = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
        if (clean(t)) return clean(t);
      }
      return clean(el.getAttribute('aria-label'))
        || labelText(el)
        || clean(el.getAttribute('alt'))
        || (['BUTTON', 'A', 'SUMMARY', 'OPTION'].includes(el.tagName) || /^h\d$/i.test(el.tagName) ? clean(el.innerText) : '')
        || (el.tagName === 'INPUT' && /submit|button|reset/.test(el.type) ? clean(el.value) : '')
        || clean(el.getAttribute('title'))
        || clean(el.getAttribute('placeholder'));
    };
    const ownText = (el) => clean([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));

    const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role],[onclick],[contenteditable=""],[contenteditable=true],[tabindex]:not([tabindex="-1"]),[data-test],[data-testid],[data-qa],h1,h2,h3,h4,h5,h6,label';
    const seen = new Set();
    const picked = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) { seen.add(el); picked.push(el); }
    // Leaf elements carrying visible text (messages, prices, badges...)
    for (const el of document.body.querySelectorAll('*')) {
      if (!seen.has(el) && el.children.length === 0 && ownText(el)) { seen.add(el); picked.push(el); }
    }

    const out = [];
    for (const el of picked) {
      if (out.length >= max) break;
      const visible = isVisible(el);
      if (!visible && !['INPUT', 'SELECT'].includes(el.tagName)) continue;
      const d = {
        tag: el.tagName.toLowerCase(),
        role: roleOf(el),
        name: nameOf(el),
        text: clean(el.innerText || el.value || ''),
        testid: el.getAttribute('data-test') || el.getAttribute('data-testid') || el.getAttribute('data-qa') || null,
        id: el.id || null,
        nameAttr: el.getAttribute('name'),
        placeholder: el.getAttribute('placeholder'),
        type: el.getAttribute('type'),
        href: el.getAttribute('href'),
        label: labelText(el) || null,
        visible,
        disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
        checked: typeof el.checked === 'boolean' ? el.checked : undefined,
      };
      if (el.tagName === 'SELECT') d.options = [...el.options].map((o) => clean(o.text)).slice(0, 15);
      out.push(d);
    }
    return out;
  }, limit);

  return elements.map((el, i) => ({ ref: `e${i + 1}`, ...el }));
}

/** One line per element, the format Claude sees. */
export function formatSnapshot(elements) {
  return elements.map((e) => {
    const parts = [e.ref, e.role || e.tag];
    if (e.name) parts.push(JSON.stringify(e.name));
    if (e.text && e.text !== e.name) parts.push(`text=${JSON.stringify(e.text.slice(0, 60))}`);
    for (const key of ['testid', 'id', 'nameAttr', 'placeholder', 'type', 'label']) {
      if (e[key] && e[key] !== e.name) parts.push(`${key}=${JSON.stringify(e[key])}`);
    }
    if (e.options) parts.push(`options=${JSON.stringify(e.options)}`);
    if (e.disabled) parts.push('disabled');
    if (e.checked !== undefined) parts.push(e.checked ? 'checked' : 'unchecked');
    if (!e.visible) parts.push('hidden');
    return parts.join(' ');
  }).join('\n');
}
