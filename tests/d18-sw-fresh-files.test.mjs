// D18 release check: a new service worker must not store an old file. GitHub Pages lets the browser keep its files
// for 10 minutes (Cache-Control max-age=600), so an install that fetched through the browser's HTTP cache could put
// an old lib/store.js next to a new app.js. The new app.js imports names the old file does not have, and the page
// would stay blank. So every file of the new cache is fetched with cache: 'reload' (straight from the host).
// sw.js runs here in a sandbox with a fake cache; no network. Read with \r\n or \n.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const SW_SOURCE = fs.readFileSync(fileURLToPath(new URL('../sw.js', import.meta.url)), 'utf8');

test('sw: install fetches every precached file fresh from the host, never from the browser cache', async () => {
  const listeners = {};
  const asked = [];
  const names = [...SW_SOURCE.replace(/\r\n/g, '\n').matchAll(/^\s+'(\.\/[^']*)',?$/gm)].map((m) => m[1]);
  class FakeRequest {
    constructor(url, init = {}) { this.url = String(url); this.cache = init.cache || 'default'; }
  }
  const sandbox = {
    URL,
    Uint8Array,
    Request: FakeRequest,
    crypto: { subtle: { digest: async () => new ArrayBuffer(32) } }, // no file fits: this test looks at the asking only
    setTimeout: (fn) => queueMicrotask(fn),
    self: { addEventListener: (type, fn) => { listeners[type] = fn; }, location: { href: 'https://app.example.com/sw.js' }, skipWaiting() {}, clients: {} },
    caches: { open: async () => { throw new Error('nothing may be saved here'); }, keys: async () => [] },
    fetch: async (req) => { asked.push(req); return new Response('x'); }
  };
  vm.runInNewContext(SW_SOURCE, sandbox);
  let done;
  listeners.install({ waitUntil: (p) => { done = p; } });
  await assert.rejects(done, /not this build yet/);
  const added = asked.slice(0, names.length);
  assert.ok(names.length > 20 && names.includes('./app.js') && names.includes('./lib/store.js'));
  assert.equal(added.length, names.length, 'every listed file');
  for (const req of asked) {
    assert.ok(req instanceof FakeRequest, `${typeof req === 'string' ? req : req.url} is fetched as a Request`);
    assert.equal(req.cache, 'reload', `${req.url} skips the browser cache`);
  }
  assert.deepEqual(added.map((r) => r.url), names);
});
