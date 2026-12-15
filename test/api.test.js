/**
 * API steps against a local HTTP server (no network): requests, headers,
 * assertions, dot paths, stored values, and cookies shared with the page.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { readJsonPath, jsonText } from '../src/engine/api.js';
import { engine } from './support.js';

test('readJsonPath follows dots, numeric segments and [n] indexes', () => {
  const data = { user: { name: 'Ada', tags: ['a', 'b'] }, items: [{ id: 7 }], zero: 0 };
  assert.deepEqual(readJsonPath(data, 'user.name'), { found: true, value: 'Ada' });
  assert.deepEqual(readJsonPath(data, 'items.0.id'), { found: true, value: 7 });
  assert.deepEqual(readJsonPath(data, 'items[0].id'), { found: true, value: 7 });
  assert.deepEqual(readJsonPath(data, 'user.tags.length'), { found: true, value: 2 });
  assert.deepEqual(readJsonPath(data, 'zero'), { found: true, value: 0 });
  assert.equal(readJsonPath(data, 'user.missing').found, false);
  assert.equal(readJsonPath(data, 'zero.x').found, false);
  assert.equal(jsonText({ a: 1 }), '{"a":1}');
  assert.equal(jsonText(1), '1');
});

let server;
let base;
let browser;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = (status, data, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(data));
      };
      if (req.url === '/login') {
        res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'session=abc123; Path=/' });
        return res.end('<h1>Logged in</h1>');
      }
      if (req.url === '/me') return json(req.headers.cookie?.includes('session=abc123') ? 200 : 401, { cookie: req.headers.cookie ?? null });
      if (req.url === '/echo') {
        return json(201, { method: req.method, contentType: req.headers['content-type'] ?? null, client: req.headers['x-client'] ?? null, body: body ? JSON.parse(body) : null, id: 101 });
      }
      if (req.url === '/text') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('plain hello'); }
      if (req.url === '/posts/1') return json(200, { id: 1, userId: 1, title: 'hello world', author: { name: 'Ada' }, tags: ['x', 'y'] });
      return json(404, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await new Promise((r) => server.close(r));
});

test('GET, status, body, JSON paths and stored values', async () => {
  const { ctx, run } = await engine(browser);
  ctx.scopes[1].API = base;
  const r = await run('Send GET request to "{{API}}/posts/1"');
  assert.equal(r.type, 'api_request');
  assert.equal(r.api.status, 200);
  assert.match(r.note, /GET http:\/\/127\.0\.0\.1:\d+\/posts\/1 → 200/);
  await run('Verify the response status is 200');
  await run('Verify the response body contains "hello world"');
  await run('Verify the response JSON "userId" is "1"');
  await run('Verify the response JSON "userId" is 1');
  await run('Verify the response JSON "author.name" is "Ada"');
  await run('Verify the response JSON "tags" is \'["x","y"]\'');
  await run('Verify the response JSON "title" contains "world"');
  await run('Store the response JSON "author.name" as AUTHOR');
  assert.equal(ctx.store.AUTHOR, 'Ada');
  await run('Verify the response JSON "author.name" is "{{AUTHOR}}"');

  await assert.rejects(run('Verify the response status is 201'), /Expected response status 201, got 200/);
  await assert.rejects(run('Verify the response JSON "userId" is "2"'), /to be "2", got "1"/);
  await assert.rejects(run('Verify the response JSON "nope" is "1"'), /has no "nope"/);
  await assert.rejects(run('Verify the response body contains "absent"'), /to contain "absent"/);
});

test('POST with an inline JSON body and a custom header', async () => {
  const { ctx, run } = await engine(browser);
  await run('Set request header "X-Client" to "qa-agent"');
  await run(`Send POST request to "${base}/echo" with body "{\\"title\\":\\"x\\",\\"n\\":2}"`);
  await run('Verify the response status is 201');
  await run('Verify the response JSON "method" is "POST"');
  await run('Verify the response JSON "client" is "qa-agent"');
  await run('Verify the response JSON "body.title" is "x"');
  await run('Verify the response JSON "contentType" contains "application/json"');
  await run('Store the response JSON "id" as POST_ID');
  assert.equal(ctx.store.POST_ID, '101');
});

test('relative URLs use the suite baseUrl; non-JSON bodies fail JSON steps clearly', async () => {
  const { run } = await engine(browser, { exec: { baseUrl: base } });
  await run('Send GET request to "/text"');
  await run('Verify the response body is "plain hello"');
  await assert.rejects(run('Verify the response JSON "a" is "1"'), /not JSON/);
  await run('Send DELETE request to "/missing"');
  await run('Verify the response status is 404');
});

test('assertions before any request explain what is missing', async () => {
  const { run } = await engine(browser);
  await assert.rejects(run('Verify the response status is 200'), /No API response yet/);
});

test('requests share cookies with the page (log in through the UI, call the API)', async () => {
  const { run } = await engine(browser);
  await run(`Send GET request to "${base}/me"`);
  await run('Verify the response status is 401');
  await run(`Navigate to "${base}/login"`);
  await run(`Send GET request to "${base}/me"`);
  await run('Verify the response status is 200');
  await run('Verify the response JSON "cookie" contains "session=abc123"');
});
