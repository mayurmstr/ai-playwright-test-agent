/**
 * API steps: HTTP requests without touching the page.
 *
 * Requests go through the browser context's APIRequestContext
 * (page.context().request), so they share cookies with the page: a test can log
 * in through the UI and then call the API as that user, or seed data over the
 * API and check it in the UI. The last response is kept per test in
 * ctx.api.last for the assertion and store steps that follow.
 */
import { expect } from 'playwright/test';

/** Reads a dot path such as "data.items.0.id" or "items[0].id" from a value. */
export function readJsonPath(value, jsonPath) {
  const parts = String(jsonPath).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let current = value;
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || !(part in current)) return { found: false };
    current = current[part];
  }
  return { found: true, value: current };
}

/** String form used to compare JSON values with expected text from a step. */
export const jsonText = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

const short = (text, n = 300) => (text.length > n ? `${text.slice(0, n)}…` : text);

function lastResponse(ctx) {
  const last = ctx.api?.last;
  if (!last) throw new Error('No API response yet: send a request first, e.g. Send GET request to "https://..."');
  return last;
}

function responseJson(last) {
  if (last.json === undefined) throw new Error(`The response is not JSON: ${short(last.body, 200)}`);
  return last.json;
}

export async function sendRequest(page, action, ctx) {
  const url = /^https?:\/\//i.test(action.value) || !ctx.baseUrl ? action.value : new URL(action.value, ctx.baseUrl).toString();
  const headers = { ...(ctx.api?.headers || {}) };
  const options = { method: action.method, headers, timeout: ctx.navigationTimeout, failOnStatusCode: false };
  if (action.body != null) {
    let parsed = null;
    try { parsed = JSON.parse(action.body); } catch { /* plain text body */ }
    if (parsed !== null && typeof parsed === 'object') {
      options.data = parsed;
    } else {
      options.data = action.body;
    }
  }
  const t0 = Date.now();
  const response = await page.context().request.fetch(url, options);
  const body = await response.text();
  let json;
  try { json = JSON.parse(body); } catch { json = undefined; }
  ctx.api = ctx.api || { headers: {} };
  ctx.api.last = { method: action.method, url, status: response.status(), headers: response.headers(), body, json };
  const ms = Date.now() - t0;
  return {
    note: `${action.method} ${url} → ${response.status()} (${ms}ms)`,
    api: { method: action.method, url, status: response.status(), durationMs: ms, body: short(body, 2000) },
  };
}

export function setHeader(action, ctx) {
  ctx.api = ctx.api || { headers: {} };
  ctx.api.headers[action.variable] = action.value;
  return { note: `header ${action.variable} set for later requests` };
}

export function assertStatus(action, ctx) {
  const last = lastResponse(ctx);
  if (String(last.status) !== String(action.expected)) {
    throw new Error(`Expected response status ${action.expected}, got ${last.status} from ${last.method} ${last.url}\nBody: ${short(last.body)}`);
  }
  return { note: `${last.method} ${last.url} → ${last.status}` };
}

export function assertBody(action, ctx) {
  const last = lastResponse(ctx);
  if (action.match === 'equals') expect(last.body, 'response body').toBe(action.expected);
  else if (!last.body.includes(action.expected)) {
    throw new Error(`Expected the response body to contain "${action.expected}"\nBody: ${short(last.body)}`);
  }
}

export function assertJson(action, ctx) {
  const { found, value } = readJsonPath(responseJson(lastResponse(ctx)), action.path);
  if (!found) throw new Error(`Response JSON has no "${action.path}"`);
  const actual = jsonText(value);
  const ok = action.match === 'contains' ? actual.includes(action.expected) : actual === action.expected;
  if (!ok) throw new Error(`Expected response JSON "${action.path}" ${action.match === 'contains' ? 'to contain' : 'to be'} "${action.expected}", got "${short(actual)}"`);
  return { note: `${action.path} = ${short(actual, 80)}` };
}

export function storeJson(action, ctx) {
  const { found, value } = readJsonPath(responseJson(lastResponse(ctx)), action.path);
  if (!found) throw new Error(`Response JSON has no "${action.path}"`);
  const text = jsonText(value);
  ctx.store[action.variable] = text;
  return { stored: { [action.variable]: text } };
}
