/**
 * Record mode end to end: drive a headless recording session with Playwright
 * (its input is trusted, like a real user's), then replay the generated suite
 * through the engine to prove the steps work, not just parse.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { startRecorder } from '../src/record/recorder.js';
import { engine, here } from './support.js';

const START = pathToFileURL(path.join(here, 'fixtures', 'record-start.html')).href;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

test('records a session as parseable steps and the recording replays', async () => {
  const session = await startRecorder({ url: START, headless: true, name: 'Recorded sign in' });
  const { page } = session;
  await page.getByRole('link', { name: 'Go to the app' }).click();
  await page.waitForURL(/app\.html/);
  await page.getByLabel('Email address').pressSequentially('ada@example.com');
  await page.getByLabel('Password').pressSequentially('s3cret');
  await page.getByLabel('Password').press('Enter');
  await page.getByText('Remember me').click();
  await page.locator('[data-test=plan-picker]').selectOption({ label: 'Pro' });
  await page.getByRole('button', { name: 'Next' }).click();
  const suite = await session.stop();

  const steps = suite.tests[0].steps;
  assert.deepEqual(steps, [
    `Navigate to "${START}"`,
    'Click the "Go to the app" link',
    'Fill "ada@example.com" into the "Email address" field',
    'Fill "{{PASSWORD}}" into the "Password" field',
    'Press "Enter" in the "Password" field',
    'Check the "Remember me" checkbox',
    'Select "Pro" from the "plan-picker" dropdown',
    'Click "next-step"',
    `Verify the URL contains "${new URL(START.replace('record-start.html', 'app.html')).pathname}"`,
  ]);
  assert.deepEqual(suite.variables, { PASSWORD: 's3cret' });

  const { ctx, page: replayPage, run } = await engine(browser);
  ctx.scopes[1].PASSWORD = suite.variables.PASSWORD;
  for (const step of steps) await run(step);
  assert.equal(await replayPage.locator('#welcome').textContent(), 'Welcome, ada@example.com');
  assert.equal(await replayPage.locator('#remember').isChecked(), true);
});
