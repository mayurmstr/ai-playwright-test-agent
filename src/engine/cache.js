/**
 * Step cache: remembers how each step was resolved (action + locator spec) so
 * later runs skip both the parser's probing and any model call. Entries are
 * keyed by suite, test, step text and page path, and are dropped when the
 * cached locator stops working (the healer then writes a fresh entry).
 */
import fs from 'node:fs';
import path from 'node:path';
import { sha1, slug } from '../util/hash.js';

export class StepCache {
  constructor({ dir = '.qa-cache', enabled = true } = {}) {
    this.dir = dir;
    this.enabled = enabled;
    this.files = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  #file(suite) {
    const file = path.join(this.dir, `${slug(suite)}.json`);
    if (!this.files.has(file)) {
      let data = {};
      try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new cache */ }
      this.files.set(file, data);
    }
    return file;
  }

  static key(test, step, url) {
    let pagePath = '';
    try { pagePath = new URL(url).pathname; } catch { /* about:blank */ }
    return sha1(`${test}\u0000${step}\u0000${pagePath}`);
  }

  get(suite, key) {
    if (!this.enabled) return null;
    const entry = this.files.get(this.#file(suite))[key];
    entry ? this.hits++ : this.misses++;
    return entry || null;
  }

  set(suite, key, entry) {
    if (!this.enabled) return;
    this.files.get(this.#file(suite))[key] = { ...entry, updatedAt: new Date().toISOString() };
  }

  delete(suite, key) {
    if (!this.enabled) return;
    delete this.files.get(this.#file(suite))[key];
  }

  save() {
    if (!this.enabled) return;
    fs.mkdirSync(this.dir, { recursive: true });
    for (const [file, data] of this.files) fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  }

  clear() {
    fs.rmSync(this.dir, { recursive: true, force: true });
    this.files.clear();
  }
}
