// While a deploy spreads (seen on Green List, 2026-12-21), the host can still answer with old files. An old
// lib/store.js next to a new app.js leaves the page blank, and the offline helper kept that mix until the next
// release. Now every file is checked against its fingerprint in sw.js. sw.js runs here with stand-ins; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { listOf, servedBytes, stamped } from './stamp-sw.mjs';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SW = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
const NAME = /CACHE_NAME = '([^']+)'/.exec(SW)[1];
const ORIGIN = 'https://app.example.com';
const ASSETS = listOf(SW);
const keyOf = (r) => { const u = new URL(typeof r === 'string' ? r : r.url, `${ORIGIN}/sw.js`); return u.pathname + u.search; };
const answer = (body, status = 200) => { const r = new Response(body, { status }); Object.defineProperty(r, 'type', { value: 'basic' }); return r; };
const host = (k) => (ASSETS.includes(`.${k}`) ? answer(servedBytes(`.${k}`)) : answer('not found', 404));
const STORE = '/lib/store.js';

function worker(network, boxes = new Map()) {
  const on = {}; const state = { waited: 0, skipped: false };
  class Req { constructor(url, init = {}) { this.url = new URL(url, `${ORIGIN}/sw.js`).href; this.cache = init.cache; } }
  const cacheOf = (n) => {
    if (!boxes.has(n)) boxes.set(n, new Map());
    const put = async (r, res) => { boxes.get(n).set(keyOf(r), res); };
    return { put, addAll: async (l) => { for (const r of l) { const res = await network(keyOf(r)); if (!res.ok) throw new TypeError('bad'); await put(r, res); } } };
  };
  vm.runInNewContext(SW, {
    URL, Response, Uint8Array, Request: Req, crypto: webcrypto,
    setTimeout: (fn, ms) => { state.waited += ms; queueMicrotask(fn); },
    self: { location: { href: `${ORIGIN}/sw.js` }, addEventListener: (t, f) => { on[t] = f; }, skipWaiting: async () => { state.skipped = true; }, clients: { claim() {} } },
    caches: {
      open: async (n) => cacheOf(n), keys: async () => [...boxes.keys()], delete: async (n) => boxes.delete(n),
      match: async (r, o = {}) => { for (const [n, m] of boxes) if ((!o.cacheName || o.cacheName === n) && m.has(keyOf(r))) return m.get(keyOf(r)).clone(); return undefined; }
    },
    fetch: async (r) => network(keyOf(r))
  });
  return {
    boxes, state,
    async install() { let p; on.install({ waitUntil: (x) => { p = x; } }); await p; },
    async get(k, mode = 'cors') {
      let a; on.fetch({ request: { method: 'GET', url: ORIGIN + k, mode }, respondWith: (p) => { a = p; } });
      const text = await (await a).text(); await new Promise((r) => setImmediate(r)); return text;
    }
  };
}

test('the fingerprints in sw.js fit the files (if not: node tests/stamp-sw.mjs)', () => {
  assert.equal(stamped(SW), SW, 'run: node tests/stamp-sw.mjs');
});

test('every script the app imports is on the list, so nothing depends on being saved while browsing', () => {
  for (const a of ASSETS.filter((x) => x.endsWith('.js'))) {
    for (const m of servedBytes(a).toString('utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+\.js)['"]/g)) {
      const rel = `./${path.posix.join(path.posix.dirname(a.slice(2)), m[1])}`;
      assert.ok(ASSETS.includes(rel), `${a} imports ${rel}`);
    }
  }
});

test('a clean install saves the whole app, byte for byte', async () => {
  const w = worker(host); await w.install();
  const saved = w.boxes.get(NAME);
  assert.equal(saved.size, ASSETS.length);
  for (const [k, r] of saved) assert.deepEqual(Buffer.from(await r.clone().arrayBuffer()), servedBytes(`.${k}`), k);
  assert.equal(w.state.skipped, true);
});

test('an old file is asked for again, and only the right one is saved', async () => {
  let n = 0;
  const w = worker((k) => (k === STORE && ++n < 3 ? answer('export const OLD = 1;') : host(k))); await w.install();
  assert.equal(n, 3);
  assert.equal(await w.boxes.get(NAME).get(STORE).text(), servedBytes('./lib/store.js').toString('utf8'));
});

test('files that stay old stop the install and leave the version in use alone', async () => {
  const w = worker((k) => (k === STORE ? answer('export const OLD = 1;') : host(k)), new Map([['followup-buddy-v23', new Map([['/', answer('in use')]])]]));
  await assert.rejects(w.install());
  assert.deepEqual([...w.boxes.keys()], ['followup-buddy-v23']);
  assert.equal(w.state.skipped, false);
  assert.ok(w.state.waited >= 60000 && w.state.waited <= 180000, String(w.state.waited));
});

test('nothing is saved while browsing, and offline opens one matching version from any start address', async () => {
  const w = worker(host); await w.install();
  const next = worker(() => answer('from the next version'), w.boxes);
  assert.equal(await next.get('/lib/next.js'), 'from the next version');
  const off = worker(() => { throw new TypeError('offline'); }, w.boxes);
  const page = servedBytes('./').toString('utf8');
  assert.equal(await off.get('/', 'navigate'), page);
  assert.equal(await off.get('/?utm_source=x', 'navigate'), page);
  assert.equal(await off.get(STORE), servedBytes('./lib/store.js').toString('utf8'));
  assert.equal(w.boxes.get(NAME).size, ASSETS.length);
});

test('a script is never taken from another version', async () => {
  const w = worker(host, new Map([['followup-buddy-v23', new Map([[STORE, answer('old')]])]]));
  assert.equal(await w.get(STORE), servedBytes('./lib/store.js').toString('utf8'));
});
