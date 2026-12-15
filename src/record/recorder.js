/**
 * Record mode: opens a browser, captures what the user does and hands the
 * events to steps.js, which writes them as plain-English steps.
 *
 * Capture works by injecting a small listener script into every page
 * (context.addInitScript) that reports through a binding
 * (context.exposeBinding). It runs in the capture phase so pages that stop
 * propagation still get recorded. The script only describes elements (tag,
 * test id, label, accessible name, placeholder, text...); choosing the step
 * wording happens in Node, where it can be unit-tested.
 *
 * Main-frame navigations are observed from Node (framenavigated), because a
 * page script cannot see the navigation that replaces it.
 */
import { chromium, firefox, webkit } from 'playwright';
import { buildSuite } from './steps.js';

const BROWSERS = { chromium, firefox, webkit };
const BINDING = '__qaAgentRecord';

/** Runs in the page. Must be self-contained (it is serialised). */
function pageScript(binding) {
  if (window.__qaAgentRecorderInstalled) return;
  window.__qaAgentRecorderInstalled = true;
  const send = (event) => { try { window[binding](event); } catch { /* page closing */ } };
  const text = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();

  function labelOf(el) {
    const ids = el.getAttribute('aria-labelledby');
    if (ids) {
      const t = ids.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(text).join(' ').trim();
      if (t) return t;
    }
    if (el.labels && el.labels.length) {
      const label = el.labels[0];
      const clone = label.cloneNode(true);
      clone.querySelectorAll('input,select,textarea').forEach((n) => n.remove());
      const t = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) return t;
    }
    return '';
  }

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    const isField = ['input', 'select', 'textarea'].includes(tag);
    return {
      tag,
      type: el.getAttribute('type') || (tag === 'input' ? 'text' : ''),
      role: el.getAttribute('role') || '',
      testid: el.getAttribute('data-test') || el.getAttribute('data-testid') || el.getAttribute('data-qa') || '',
      id: el.id || '',
      nameAttr: el.getAttribute('name') || '',
      label: isField ? labelOf(el) : '',
      ariaLabel: el.getAttribute('aria-label') || '',
      placeholder: el.getAttribute('placeholder') || '',
      title: el.getAttribute('title') || '',
      alt: el.getAttribute('alt') || '',
      value: tag === 'input' && ['button', 'submit', 'reset'].includes((el.type || '').toLowerCase()) ? el.value : '',
      text: isField ? '' : text(el).slice(0, 200),
      labelFor: tag === 'label' && el.control ? true : undefined,
    };
  }

  const CLICKABLE = 'button,a[href],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],input[type=submit],input[type=button],input[type=reset],input[type=image],summary,label,[data-test],[data-testid],[data-qa],[onclick]';
  const targetOf = (event) => {
    const el = event.composedPath ? event.composedPath()[0] : event.target;
    return el && el.nodeType === 1 ? el : el?.parentElement;
  };

  document.addEventListener('click', (event) => {
    const raw = targetOf(event);
    if (!raw) return;
    const el = raw.closest(CLICKABLE) || raw;
    send({ type: 'click', target: describe(el), detail: event.detail });
  }, true);

  document.addEventListener('input', (event) => {
    const el = targetOf(event);
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    if (tag === 'select' || el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') return;
    if (tag === 'input' || tag === 'textarea') send({ type: 'input', target: describe(el), value: el.value });
    else if (el.isContentEditable) send({ type: 'input', target: { ...describe(el), role: 'textbox' }, value: el.innerText });
  }, true);

  document.addEventListener('change', (event) => {
    const el = targetOf(event);
    if (!el) return;
    if (el.tagName.toLowerCase() === 'select') {
      const option = el.selectedOptions && el.selectedOptions[0];
      send({ type: 'select', target: describe(el), value: el.value, label: option ? option.text.trim() : el.value });
    } else if (el.type === 'checkbox' || el.type === 'radio') {
      send({ type: 'check', target: describe(el), checked: el.checked });
    }
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const el = targetOf(event);
    if (!el || el.tagName.toLowerCase() !== 'input') return;
    send({ type: 'press', target: describe(el), key: 'Enter' });
  }, true);
}

/**
 * Starts a recording session. Returns { page, browser, events, done, stop }:
 * `done` resolves when the user closes the page or browser; `stop()` closes
 * the browser and returns the generated suite.
 */
export async function startRecorder({ url, browser: browserName = 'chromium', headless = false, name, viewport = { width: 1280, height: 800 } }) {
  // Ctrl+C is ours: it must save the recording, not just kill the browser.
  const browser = await BROWSERS[browserName].launch({ headless, handleSIGINT: false, handleSIGTERM: false });
  const context = await browser.newContext({ viewport });
  const events = [];
  await context.exposeBinding(BINDING, (_source, event) => { events.push({ ...event, ts: Date.now() }); });
  await context.addInitScript(pageScript, BINDING);
  const page = await context.newPage();
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) events.push({ type: 'navigation', url: frame.url(), ts: Date.now() });
  });

  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  page.on('close', () => resolveDone('page closed'));
  browser.on('disconnected', () => resolveDone('browser closed'));

  if (url) {
    try {
      await page.goto(url);
    } catch (error) {
      // Closing the window or Ctrl+C while the first page loads still saves.
      if (!browser.isConnected() || page.isClosed()) resolveDone('closed while loading');
      else throw error;
    }
  }

  let stopped = null;
  const stop = async () => {
    if (!stopped) {
      stopped = (async () => {
        // Let in-flight binding calls land before closing.
        await new Promise((r) => setTimeout(r, 100));
        await browser.close().catch(() => {});
        return buildSuite({ name, url, events });
      })();
    }
    return stopped;
  };
  return { page, browser, context, events, done, stop };
}
