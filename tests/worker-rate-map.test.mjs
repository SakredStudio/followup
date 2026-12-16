// The backup server's in-memory per-address counter does not grow for ever: finished one-minute
// windows are dropped once the map is large (review 2026-12, followup B10). Made-up addresses only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
// The worker lives outside app/ (monorepo only); the deploy mirror ships app/ alone, so skip there.
const WORKER_PATH = fileURLToPath(new URL('../../worker/src/index.js', import.meta.url));
const { rateLimited } = existsSync(WORKER_PATH) ? await import(pathToFileURL(WORKER_PATH).href) : {};
const SKIP = !rateLimited && 'worker source not present (deploy mirror)';

const MINUTE = 60000;

test('worker: finished windows are dropped when the map has grown large', { skip: SKIP }, () => {
  const store = new Map();
  for (let i = 0; i < 5000; i += 1) assert.equal(rateLimited(`198.51.100.${i}`, 30, 1000, store), false);
  assert.equal(store.size, 5000);
  // Two minutes later every one of those windows is over: the next new caller clears them out.
  assert.equal(rateLimited('203.0.113.7', 30, 1000 + 2 * MINUTE, store), false);
  assert.equal(store.size, 1);
});

test('worker: the map stays bounded even when every address is inside its minute', { skip: SKIP }, () => {
  const store = new Map();
  for (let i = 0; i < 12000; i += 1) assert.equal(rateLimited(`198.51.100.${i}`, 30, 1000, store), false);
  assert.ok(store.size <= 5000, `bounded (${store.size})`);
});

test('worker: addresses still inside their minute keep their count through a clean-up', { skip: SKIP }, () => {
  const store = new Map();
  const later = 1000 + 2 * MINUTE;
  for (let i = 0; i < 4990; i += 1) store.set(`old-${i}`, { count: 1, windowStart: 1000 });
  for (let i = 0; i < 30; i += 1) assert.equal(rateLimited('203.0.113.9', 30, later, store), false);
  for (let i = 0; i < 20; i += 1) rateLimited(`192.0.2.${i}`, 30, later, store); // pushes the map past the mark
  assert.ok(store.size < 100, `old entries dropped (${store.size})`);
  assert.equal(rateLimited('203.0.113.9', 30, later + 1000, store), true, 'the busy address is still limited');
  assert.equal(rateLimited('203.0.113.9', 30, later + MINUTE, store), false, 'and free again after its minute');
});
