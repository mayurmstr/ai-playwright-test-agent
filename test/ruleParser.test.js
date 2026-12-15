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
  // API
  ['Send GET request to "{{API}}/posts/1"', { type: 'api_request', method: 'GET', value: '{{API}}/posts/1', body: null }],
  ['Send a POST request to "https://x.test/posts" with body "{\\"title\\":\\"x\\"}"', { type: 'api_request', method: 'POST', value: 'https://x.test/posts', body: '{"title":"x"}' }],
  [`Send PUT request to "/items/1" with JSON body '{"a":1}'`, { type: 'api_request', method: 'PUT', value: '/items/1', body: '{"a":1}' }],
  ['Make a DELETE request to /items/1', { type: 'api_request', method: 'DELETE', value: '/items/1' }],
  ['Set request header "Authorization" to "Bearer {{TOKEN}}"', { type: 'api_header', variable: 'Authorization', value: 'Bearer {{TOKEN}}' }],
  ['Verify the response status is 200', { type: 'assert_response_status', expected: '200' }],
  ['Assert the status code is 404', { type: 'assert_response_status', expected: '404' }],
  ['Verify the response body contains "title"', { type: 'assert_response_body', expected: 'title', match: 'contains' }],
  ['Verify the response JSON "userId" is "1"', { type: 'assert_response_json', path: 'userId', expected: '1', match: 'equals' }],
  ['Verify the response JSON "user.name" contains "Leanne"', { type: 'assert_response_json', path: 'user.name', expected: 'Leanne', match: 'contains' }],
  ['Verify the response JSON "id" is 101', { type: 'assert_response_json', path: 'id', expected: '101' }],
  ['Store the response JSON "id" as POST_ID', { type: 'store_response_json', path: 'id', variable: 'POST_ID' }],
  // visual
  ['Verify the page matches the screenshot "home"', { type: 'assert_screenshot', value: 'home', target: null }],
  ['Verify the "header" element matches the screenshot "header"', { type: 'assert_screenshot', value: 'header', target: { query: 'header', kind: 'any' } }],
  ['Expect the "Login" button to look like the baseline "login"', null],
  // accessibility
  ['Verify the page has no accessibility violations', { type: 'assert_a11y', value: 'all', exclude: null }],
  ['Verify the page has no serious accessibility violations', { type: 'assert_a11y', value: 'serious' }],
  ['Check that the page has no critical a11y issues excluding "#ads"', { type: 'assert_a11y', value: 'critical', exclude: '#ads' }],
];

for (const [step, expected] of cases) {
  if (expected === null) {
    test(`leaves to Claude: ${step}`, () => assert.equal(parseStep(step), null));
    continue;
  }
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

test('tokenize unescapes \\" inside double quotes, so JSON bodies can be inline', () => {
  const { text, quotes } = tokenize('Send POST request to "/p" with body "{\\"a\\":\\"b c\\"}"');
  assert.equal(text, 'Send POST request to §0 with body §1');
  assert.deepEqual(quotes, ['/p', '{"a":"b c"}']);
});

test('API, visual and accessibility actions stay out of the Claude action enum', async () => {
  const { SUPPORTED_ACTIONS, RULE_ONLY_ACTIONS } = await import('../src/parser/ruleParser.js');
  for (const a of RULE_ONLY_ACTIONS) assert.ok(SUPPORTED_ACTIONS.includes(a));
  assert.ok(RULE_ONLY_ACTIONS.includes('api_request') && RULE_ONLY_ACTIONS.includes('assert_screenshot') && RULE_ONLY_ACTIONS.includes('assert_a11y'));
});
