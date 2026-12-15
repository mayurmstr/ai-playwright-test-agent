/**
 * Executes a resolved action against a Playwright page.
 * `locator` is a Playwright Locator (or null for page-level actions).
 * API, visual and accessibility actions live in their own modules; this
 * switch only dispatches to them.
 */
import { expect } from 'playwright/test';
import path from 'node:path';
import { assertScreenshot } from './visual.js';
import { assertAccessible } from './a11y.js';
import * as api from './api.js';

export async function executeAction(page, action, locator, ctx) {
  const timeout = ctx.timeout;
  const v = action.value;
  switch (action.type) {
    case 'navigate': {
      const url = /^https?:\/\//i.test(v) || !ctx.baseUrl ? v : new URL(v, ctx.baseUrl).toString();
      await page.goto(url, { timeout: ctx.navigationTimeout });
      return;
    }
    case 'back': await page.goBack(); return;
    case 'reload': await page.reload(); return;
    case 'wait': await page.waitForTimeout(Number(v)); return;
    case 'click': await locator.click({ timeout }); return;
    case 'dblclick': await locator.dblclick({ timeout }); return;
    case 'hover': await locator.hover({ timeout }); return;
    case 'check': await locator.check({ timeout }); return;
    case 'uncheck': await locator.uncheck({ timeout }); return;
    case 'fill': await locator.fill(v ?? '', { timeout }); return;
    case 'upload': await locator.setInputFiles(path.resolve(ctx.baseDir, v), { timeout }); return;
    case 'select': {
      try {
        await locator.selectOption({ label: v }, { timeout });
      } catch {
        await locator.selectOption(v, { timeout });
      }
      return;
    }
    case 'press':
      if (locator) await locator.press(v, { timeout });
      else await page.keyboard.press(v);
      return;
    case 'wait_for':
      await locator.first().waitFor({ state: v === 'hidden' ? 'hidden' : 'visible', timeout });
      return;
    case 'assert_visible': await expect(locator.first()).toBeVisible({ timeout }); return;
    case 'assert_hidden':
      if (locator) await expect(locator.first()).toBeHidden({ timeout });
      else await expect(page.getByText(action.expected ?? action.target?.query ?? '', { exact: false }).first()).toBeHidden({ timeout });
      return;
    case 'assert_text':
      if (action.match === 'equals') await expect(locator.first()).toHaveText(action.expected, { timeout });
      else await expect(locator.first()).toContainText(action.expected, { timeout });
      return;
    case 'assert_value': await expect(locator.first()).toHaveValue(action.expected, { timeout }); return;
    case 'assert_count': await expect(locator).toHaveCount(Number(action.expected), { timeout }); return;
    case 'assert_state': {
      const s = action.expected;
      const l = locator.first();
      if (s === 'enabled') await expect(l).toBeEnabled({ timeout });
      else if (s === 'disabled') await expect(l).toBeDisabled({ timeout });
      else if (s === 'checked') await expect(l).toBeChecked({ timeout });
      else if (s === 'unchecked') await expect(l).not.toBeChecked({ timeout });
      return;
    }
    case 'assert_url': {
      const expected = action.expected;
      if (action.match === 'equals') await expect(page).toHaveURL(expected, { timeout });
      else await expect(page).toHaveURL(new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), { timeout });
      return;
    }
    case 'assert_title':
      if (action.match === 'contains') await expect(page).toHaveTitle(new RegExp(action.expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), { timeout });
      else await expect(page).toHaveTitle(action.expected, { timeout });
      return;
    case 'store_text': {
      const el = locator.first();
      await el.waitFor({ state: 'visible', timeout });
      const tag = await el.evaluate((n) => n.tagName);
      const text = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) ? await el.inputValue() : await el.innerText();
      ctx.store[action.variable] = text.trim();
      return { stored: { [action.variable]: text.trim() } };
    }
    case 'screenshot': {
      const file = await ctx.screenshot(v || 'manual');
      return { screenshot: file };
    }
    case 'assert_screenshot': return assertScreenshot(page, locator, v, ctx);
    case 'assert_a11y': return assertAccessible(page, action);
    case 'api_request': return api.sendRequest(page, action, ctx);
    case 'api_header': return api.setHeader(action, ctx);
    case 'assert_response_status': return api.assertStatus(action, ctx);
    case 'assert_response_body': return api.assertBody(action, ctx);
    case 'assert_response_json': return api.assertJson(action, ctx);
    case 'store_response_json': return api.storeJson(action, ctx);
    default:
      throw new Error(`Unsupported action "${action.type}"`);
  }
}

/** Actions that operate on an element and therefore need a locator. */
export const NEEDS_TARGET = new Set([
  'click', 'dblclick', 'hover', 'check', 'uncheck', 'fill', 'select', 'upload', 'wait_for', 'assert_visible',
  'assert_text', 'assert_value', 'assert_count', 'assert_state', 'store_text', 'assert_screenshot',
]);
/** Element actions where "no element" is an acceptable outcome. */
export const TARGET_OPTIONAL = new Set(['press', 'assert_hidden']);
