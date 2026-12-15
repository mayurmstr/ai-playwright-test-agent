/**
 * Record mode step generation, tested with plain event objects (no browser).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsToSteps, buildSuite, chooseTarget, normalizeEvents, quote, urlFragment, kindOf } from '../src/record/steps.js';
import { parseStep, tokenize } from '../src/parser/ruleParser.js';

const el = (fields) => ({ tag: 'div', type: '', role: '', testid: '', id: '', nameAttr: '', label: '', ariaLabel: '', placeholder: '', title: '', alt: '', value: '', text: '', ...fields });
const username = el({ tag: 'input', type: 'text', testid: 'username', id: 'user-name', placeholder: 'Username' });
const password = el({ tag: 'input', type: 'password', testid: 'password', id: 'password', placeholder: 'Password' });
const loginBtn = el({ tag: 'input', type: 'submit', testid: 'login-button', value: 'Login' });

/** A saucedemo-style session: typed login, Enter, sort, add to cart, open cart. */
function session() {
  let ts = 1000;
  const at = (e, gap = 50) => ({ ...e, ts: (ts += gap) });
  const typed = (target, text) => [...text].map((_c, i) => at({ type: 'input', target, value: text.slice(0, i + 1) }, 30));
  return [
    at({ type: 'navigation', url: 'https://www.saucedemo.com/' }),
    at({ type: 'click', target: username, detail: 1 }, 2000),
    ...typed(username, 'standard_user'),
    at({ type: 'click', target: password, detail: 1 }),
    ...typed(password, 'secret_sauce'),
    at({ type: 'press', target: password, key: 'Enter' }),
    at({ type: 'click', target: loginBtn, detail: 0 }, 5),
    at({ type: 'navigation', url: 'https://www.saucedemo.com/inventory.html' }, 300),
    at({ type: 'select', target: el({ tag: 'select', testid: 'product-sort-container' }), value: 'lohi', label: 'Price (low to high)' }, 4000),
    at({ type: 'click', target: el({ tag: 'button', testid: 'add-to-cart-sauce-labs-onesie', text: 'Add to cart' }), detail: 1 }, 4000),
    at({ type: 'click', target: el({ tag: 'a', testid: 'shopping-cart-link' }), detail: 1 }, 4000),
    at({ type: 'navigation', url: 'https://www.saucedemo.com/cart.html' }, 200),
  ];
}

test('a recorded session becomes readable steps with merged typing', () => {
  const { steps, variables } = eventsToSteps(session(), { startUrl: 'https://www.saucedemo.com' });
  assert.deepEqual(steps, [
    'Navigate to "https://www.saucedemo.com"',
    'Fill "standard_user" into the "username" field',
    'Fill "{{PASSWORD}}" into the "password" field',
    'Press "Enter" in the "password" field',
    'Select "Price (low to high)" from the "product-sort-container" dropdown',
    'Click "add-to-cart-sauce-labs-onesie"',
    'Click "shopping-cart-link"',
    'Verify the URL contains "/cart.html"',
  ]);
  assert.deepEqual(variables, { PASSWORD: 'secret_sauce' });
});

test('every generated step parses with the rule parser into the intended action', () => {
  const extra = [
    { type: 'navigation', url: 'https://example.test/', ts: 1 },
    { type: 'check', target: el({ tag: 'input', type: 'checkbox', label: 'Remember me' }), checked: true, ts: 5000 },
    { type: 'check', target: el({ tag: 'input', type: 'checkbox', label: 'Newsletter' }), checked: false, ts: 9000 },
    { type: 'check', target: el({ tag: 'input', type: 'radio', label: 'Express' }), checked: true, ts: 13000 },
    { type: 'click', target: el({ tag: 'button', text: 'Save changes' }), detail: 1, ts: 17000 },
    { type: 'click', target: el({ tag: 'a', text: 'Pricing' }), detail: 1, ts: 21000 },
    { type: 'click', target: el({ tag: 'span', text: 'Say "hi"' }), detail: 1, ts: 25000 },
    { type: 'input', target: el({ tag: 'textarea', label: 'Notes' }), value: 'He said "it\'s fine"', ts: 29000 },
    { type: 'input', target: el({ tag: 'input', type: 'search', placeholder: 'Search…' }), value: '', ts: 33000 },
    { type: 'select', target: el({ tag: 'select', label: 'Country' }), value: 'de', label: 'Germany', ts: 37000 },
    { type: 'navigation', url: 'https://example.test/other?x=1', ts: 60000 },
  ];
  const all = [...eventsToSteps(session(), { startUrl: 'https://www.saucedemo.com' }).steps, ...eventsToSteps(extra).steps];
  const expectedTypes = ['navigate', 'fill', 'fill', 'press', 'select', 'click', 'click', 'assert_url',
    'navigate', 'check', 'uncheck', 'check', 'click', 'click', 'click', 'fill', 'fill', 'select', 'navigate', 'assert_url'];
  assert.equal(all.length, expectedTypes.length, all.join('\n'));
  all.forEach((step, i) => {
    const action = parseStep(step);
    assert.ok(action, `parser understands: ${step}`);
    assert.equal(action.type, expectedTypes[i], step);
  });
  assert.equal(parseStep(all[14]).target.query, 'Say "hi"');
  assert.equal(parseStep(all[15]).value, 'He said "it\'s fine"');
  assert.equal(parseStep(all[16]).value, '');
  assert.equal(parseStep(all[10]).target.query, 'Newsletter');
  assert.equal(parseStep(all.at(-1)).expected, '/other?x=1');
});

test('target choice: test id > label > accessible name > placeholder > text > css', () => {
  assert.deepEqual(chooseTarget(el({ tag: 'input', testid: 'email', label: 'Email', placeholder: 'you@x' })), { query: 'email', by: 'testid', kind: 'field' });
  assert.equal(chooseTarget(el({ tag: 'input', label: 'Email', placeholder: 'you@x', ariaLabel: 'E-mail' })).by, 'label');
  assert.deepEqual(chooseTarget(el({ tag: 'button', ariaLabel: 'Close dialog', text: '×' })), { query: 'Close dialog', by: 'name', kind: 'button' });
  assert.equal(chooseTarget(el({ tag: 'input', type: 'submit', value: 'Send' })).query, 'Send');
  assert.equal(chooseTarget(el({ tag: 'input', placeholder: 'Search' })).by, 'placeholder');
  assert.deepEqual(chooseTarget(el({ tag: 'span', text: 'Products' })), { query: 'Products', by: 'text', kind: 'element' });
  assert.equal(chooseTarget(el({ tag: 'div', id: 'main-menu', text: 'x'.repeat(100) })).query, '#main-menu');
  assert.equal(chooseTarget(el({ tag: 'input', nameAttr: 'q' })).query, 'input[name="q"]');
});

test('noise is dropped: focus clicks, label clicks, implicit submit clicks, caused navigations', () => {
  const field = el({ tag: 'input', label: 'Name' });
  const events = normalizeEvents([
    { type: 'click', target: field, detail: 1, ts: 1 },
    { type: 'click', target: el({ tag: 'label', text: 'Remember me', labelFor: true }), detail: 1, ts: 2 },
    { type: 'input', target: field, value: 'A', ts: 3 },
    { type: 'input', target: field, value: 'Ad', ts: 4 },
    { type: 'press', target: field, key: 'Enter', ts: 5 },
    { type: 'click', target: el({ tag: 'button', text: 'Go' }), detail: 0, ts: 6 },
    { type: 'navigation', url: 'https://x.test/next', ts: 500 },
    { type: 'click', target: el({ tag: 'button', text: 'Go' }), detail: 0, ts: 9000 },
    { type: 'navigation', url: 'https://x.test/typed-by-user', ts: 20000 },
  ]);
  assert.deepEqual(events.map((e) => e.type), ['input', 'press', 'click', 'navigation']);
  assert.equal(events[0].value, 'Ad');
  assert.equal(events[3].url, 'https://x.test/typed-by-user');
});

test('separate password fields get separate variables; same field reuses one', () => {
  const p1 = el({ tag: 'input', type: 'password', label: 'Password' });
  const p2 = el({ tag: 'input', type: 'password', label: 'Confirm password' });
  const { steps, variables } = eventsToSteps([
    { type: 'input', target: p1, value: 'a', ts: 1 },
    { type: 'input', target: p2, value: 'b', ts: 2 },
    { type: 'click', target: el({ tag: 'button', text: 'Show' }), detail: 1, ts: 3 },
    { type: 'input', target: p1, value: 'c', ts: 4 },
  ]);
  assert.deepEqual(variables, { PASSWORD: 'c', PASSWORD_2: 'b' });
  assert.ok(steps[0].includes('{{PASSWORD}}') && steps[1].includes('{{PASSWORD_2}}') && steps[3].includes('{{PASSWORD}}'));
});

test('quote() round-trips through the tokenizer', () => {
  for (const value of ['plain', 'say "hi"', "it's", `both "x" and 'y'`]) {
    assert.deepEqual(tokenize(`Click ${quote(value)}`).quotes, [value]);
  }
});

test('helpers: urlFragment and kindOf', () => {
  assert.equal(urlFragment('https://a.test/'), 'a.test');
  assert.equal(urlFragment('https://a.test/p/q?x=1#h'), '/p/q?x=1');
  assert.equal(kindOf(el({ tag: 'select' })), 'dropdown');
  assert.equal(kindOf(el({ tag: 'div', role: 'button' })), 'button');
  assert.equal(kindOf(el({ tag: 'input', type: 'checkbox' })), 'checkbox');
});

test('buildSuite produces a runnable JSON suite', () => {
  const suite = buildSuite({ name: 'Login', url: 'https://www.saucedemo.com', events: session() });
  assert.equal(suite.suite, 'Login');
  assert.equal(suite.tests[0].name, 'Login');
  assert.deepEqual(suite.tests[0].tags, ['recorded']);
  assert.equal(suite.variables.PASSWORD, 'secret_sauce');
  assert.equal(suite.tests[0].steps.at(-1), 'Verify the URL contains "/cart.html"');
});
