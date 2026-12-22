// Sharing a contact into the app opens ./?title=...&text=...&url=... . The service worker answers that
// from the cached app shell: the shared text is not sent to the web host and is not kept as a cache
// entry (review 2026-12, followup B4). sw.js runs here in a sandbox with a fake cache and a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const SW_SOURCE = fs.readFileSync(fileURLToPath(new URL('../sw.js', import.meta.url)), 'utf8');
const ORIGIN = 'https://app.example.com';

function loadServiceWorker({ shellCached = true, online = true } = {}) {
  const listeners = {};
  const fetched = [];
  const stored = [];
  const shell = { status: 200, type: 'basic', body: 'app shell', clone() { return this; } };
  const fromHost = { status: 200, type: 'basic', body: 'from the web host', clone() { return this; } };
  const urlOf = (req) => new URL(typeof req === 'string' ? req : req.url, `${ORIGIN}/sw.js`).href;
  const sandbox = {
    URL,
    self: { addEventListener: (type, fn) => { listeners[type] = fn; }, location: { href: `${ORIGIN}/sw.js` }, skipWaiting() {}, clients: {} },
    caches: {
      match: async (req) => (shellCached && urlOf(req) === `${ORIGIN}/` ? shell : undefined),
      open: async () => ({ put: async (req) => { stored.push(urlOf(req)); }, addAll: async () => {} }),
      keys: async () => []
    },
    fetch: async (req) => {
      fetched.push(urlOf(req));
      if (!online) throw new TypeError('offline');
      return fromHost;
    }
  };
  vm.runInNewContext(SW_SOURCE, sandbox);
  async function navigate(url, mode = 'navigate') {
    let answer;
    listeners.fetch({ request: { method: 'GET', mode, url }, respondWith: (p) => { answer = p; } });
    const response = await answer;
    await new Promise((r) => setImmediate(r)); // let any cache.put finish
    return response;
  }
  return { navigate, fetched, stored, shell, fromHost };
}

const SHARED = `${ORIGIN}/?title=Asha%20Example&text=Phone%3A%20%2B62%20812%200000%200000&url=`;

test('sw: a share-in is answered from the cached shell; nothing is sent to the host or stored', async () => {
  const sw = loadServiceWorker();
  const res = await sw.navigate(SHARED);
  assert.equal(res, sw.shell);
  assert.deepEqual(sw.fetched, [], 'the shared name and number never go into a request');
  assert.deepEqual(sw.stored, [], 'and never become a cache key');
});

test('sw: a share-in works offline', async () => {
  const sw = loadServiceWorker({ online: false });
  assert.equal(await sw.navigate(SHARED), sw.shell);
});

test('sw: with no cached shell the plain app address is fetched, without the shared text', async () => {
  const sw = loadServiceWorker({ shellCached: false });
  const res = await sw.navigate(SHARED);
  assert.equal(res, sw.fromHost);
  assert.deepEqual(sw.fetched, [`${ORIGIN}/`]);
  assert.deepEqual(sw.stored, []);
});

test('sw: other requests are handled as before', async () => {
  const sw = loadServiceWorker();
  assert.equal(await sw.navigate(`${ORIGIN}/`), sw.shell); // plain start: from the cache
  assert.deepEqual(sw.fetched, []);
  assert.equal(await sw.navigate(`${ORIGIN}/lib/new-file.js`, 'cors'), sw.fromHost); // not cached yet: fetched, never stored
  assert.equal(await sw.navigate(`${ORIGIN}/privacy.html?text=hello`), sw.fromHost); // not the share address
  assert.deepEqual(sw.fetched, [`${ORIGIN}/lib/new-file.js`, `${ORIGIN}/privacy.html?text=hello`]);
  assert.deepEqual(sw.stored, [], 'only the checked install saves files (tests/sw-mixed-deploy.test.mjs)');
});
