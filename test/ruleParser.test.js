import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep, tokenize } from '../src/parser/ruleParser.js';

const cases = [
  ['1. Navigate to {{BASE_URL}}', { type: 'navigate', value: '{{BASE_URL}}' }],
  ['Go to "https://example.com/a"', { type: 'navigate', value: 'https://example.com/a' }],
  ['Fill "bob" into the "Username" field', { type: 'fill', value: 'bob', target: { query: 'Username', kind: 'field' } }],
  ['Set the "Password" field to "x"', { type: 'fill', value: 'x', target: { query: 'Password', kind: 'field' } }],
  ['Clear the "Search" box', { type: 'fill', value: '', target: { query: 'Search', kind: 'field' } }],
  ['Click the "Login" button', { type: 'click', target: { query: 'Login', kind: 'button' } }],
  ['Click on button labeled "Save"', { type: 'click', target: { query: 'Save', kind: 'button' } }],
  ['press the "Checkout" button', { type: 'click', target: { query: 'Checkout', kind: 'button' } }],
  ['Double-click "Row 1"', { type: 'dblclick', target: { query: 'Row 1', kind: 'any' } }],
  ['Hover over the "Menu" icon', { type: 'hover', target: { query: 'Menu', kind: 'any' } }],
  ['Press "Enter"', { type: 'press', value: 'Enter', target: null }],
  ['Press Tab', { type: 'press', value: 'Tab', target: null }],
  ['Select "Pro" from the "Plan" dropdown', { type: 'select', value: 'Pro', target: { query: 'Plan', kind: 'select' } }],
  ['Check "Remember me"', { type: 'check', target: { query: 'Remember me', kind: 'checkbox' } }],
  ['Uncheck the "Newsletter" checkbox', { type: 'uncheck', target: { query: 'Newsletter', kind: 'checkbox' } }],
  ['Wait 2 seconds', { type: 'wait', value: '2000' }],
  ['Wait 500ms', { type: 'wait', value: '500' }],
  ['Wait for "Spinner" to disappear', { type: 'wait_for', value: 'hidden' }],
  ['Verify "Products" is visible', { type: 'assert_visible', target: { query: 'Products', kind: 'any' } }],
  ['Verify "Error" is not visible', { type: 'assert_hidden' }],
  ['Verify that the URL contains "inventory"', { type: 'assert_url', expected: 'inventory', match: 'contains' }],
  ['Verify the page title is "Home"', { type: 'assert_title', expected: 'Home', match: 'equals' }],
  ['Assert there are 6 ".item" items', { type: 'assert_count', expected: '6' }],
  ['Verify the "badge" text is "2"', { type: 'assert_text', expected: '2', match: 'equals' }],
  ['Verify the "error" message contains "locked"', { type: 'assert_text', expected: 'locked', match: 'contains' }],
  ['Verify the "Email" field has value "a@b.c"', { type: 'assert_value', expected: 'a@b.c' }],
  ['Check that "Remember me" is checked', { type: 'assert_state', expected: 'checked' }],
  ['Verify the "Save" button is disabled', { type: 'assert_state', expected: 'disabled' }],
  ['Store the text of "Total" as TOTAL', { type: 'store_text', variable: 'TOTAL' }],
  ['Take a screenshot named "home"', { type: 'screenshot', value: 'home' }],
  ['Go back', { type: 'back' }],
  ['Reload the page', { type: 'reload' }],
];

for (const [step, expected] of cases) {
  test(`parses: ${step}`, () => {
    const action = parseStep(step);
    assert.ok(action, 'expected a parsed action');
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(action[key], value, key);
    assert.equal(action.source, 'rule');
  });
}

test('conditional steps nest a parsed action', () => {
  const action = parseStep('If "Accept cookies" is visible, click "Accept"');
  assert.equal(action.type, 'conditional');
  assert.equal(action.condition.state, 'visible');
  assert.equal(action.then.type, 'click');
  assert.equal(action.then.target.query, 'Accept');
});

test('"check X" is a checkbox action, "check that X" is an assertion', () => {
  assert.equal(parseStep('Check "Agree"').type, 'check');
  assert.equal(parseStep('Check that "Agree" is visible').type, 'assert_visible');
});

test('unrecognised phrasing returns null so Claude can take over', () => {
  assert.equal(parseStep('Open the product page of the most expensive item'), null);
  assert.equal(parseStep('Make sure the cart icon now shows one item'), null);
});

test('tokenize lifts quoted strings, including ones with apostrophes', () => {
  const { text, quotes } = tokenize(`2) Fill "O'Brien" into "Last name".`);
  assert.equal(text, 'Fill §0 into §1');
  assert.deepEqual(quotes, ["O'Brien", 'Last name']);
});
