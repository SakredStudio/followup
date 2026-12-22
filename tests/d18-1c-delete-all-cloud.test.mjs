// D18 1c (review followup B8, the rest): "Delete all data" says when this phone has a cloud copy and offers to
// delete that first. When deleting the cloud copy fails, it says so and deletes nothing until the seller chooses
// again. Made-up data only; no network: the stand-in browser answers the vault calls itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cloud from '../lib/cloud.js';
import * as store from '../lib/store.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { STORAGE_KEY, createInitialState, createLead, saveState } = store;
const VAULT = { vaultId: 'cd'.repeat(16), salt: 'c2FsdHNhbHRzYWx0c2FsdA==', autoSync: true, lastSyncAt: 1 };
const en = readDict('en');
const NEW_KEYS = ['clear_cloud_body', 'clear_cloud_both', 'clear_cloud_phone_only', 'clear_cloud_phone_only_note', 'clear_cloud_failed'];

const env = installBrowser();
const app = await import('../app.js');

async function phone({ withVault = true } = {}) {
  const mem = memoryStorage();
  const init = createInitialState(1000);
  init.settings.hasOnboarded = true;
  if (withVault) {
    const key = await cloud.deriveKey('made-up passphrase', cloud.base64ToBytes(VAULT.salt));
    init.settings.cloud = { ...VAULT, keyB64: await cloud.exportKeyB64(key) };
  }
  let s = saveState(init, mem);
  s = createLead(s, { name: 'Asha Example', handle: '+91 90000 00001' }, mem, 5000);
  createLead(s, { name: 'Ravi Example', handle: '+91 90000 00002' }, mem, 6000);
  return mem;
}
const saved = (mem) => JSON.parse(mem.getItem(STORAGE_KEY) || 'null');

async function openClear(mem) {
  env.useStorage(mem);
  env.fetched.length = 0;
  env.confirms.length = 0;
  env.timers.length = 0;
  await app.initApp();
  await env.fireAll('[data-tab]', 'data-tab', 'settings');
  await env.fire('setting-row-clear');
}

test('1c: the new sentences exist in all three languages', () => {
  for (const lang of ['en', 'hi', 'hinglish']) {
    const d = readDict(lang);
    for (const k of NEW_KEYS) assert.ok(typeof d[k] === 'string' && d[k].length > 10, `${lang} ${k}`);
  }
});

test('1c: with a cloud copy, Delete all data says so and offers to delete it first; a failed delete deletes nothing', async () => {
  const mem = await phone();
  env.onFetch = async () => { throw new TypeError('Failed to fetch'); }; // offline
  await openClear(mem);
  assert.ok(env.html().includes(en.clear_cloud_body), 'the sheet says there is a cloud copy');
  assert.ok(env.html().includes(en.clear_cloud_both) && env.html().includes(en.clear_cloud_phone_only));
  assert.equal(env.confirms.length, 0, 'no other question first');
  assert.equal(saved(mem).leads.length, 2, 'nothing deleted by opening it');

  await env.fire('btn-clear-cloud-and-phone');
  assert.deepEqual(env.fetched, [`${cloud.CLOUD_URL}/v1/vault/<vault id>`], 'one call: the delete');
  assert.equal(saved(mem).leads.length, 2, 'the list is still on the phone');
  assert.equal(saved(mem).settings.cloud.vaultId, VAULT.vaultId, 'the vault code is kept, so the cloud copy can still be deleted');
  assert.ok(env.html().includes(en.clear_cloud_failed), 'it says the cloud copy was not deleted and nothing was');
  assert.ok(env.html().includes('id="btn-clear-cloud-and-phone"'), 'the choice is still on screen');

  // The server answers 500: same, nothing deleted.
  env.onFetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'server_error' }) });
  await env.fire('btn-clear-cloud-and-phone');
  assert.equal(saved(mem).leads.length, 2);

  // The seller chooses again and the server deletes it: now the phone is wiped too.
  const methods = [];
  env.onFetch = async (url, init) => { methods.push(init && init.method); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  await env.fire('btn-clear-cloud-and-phone');
  assert.deepEqual(methods, ['DELETE']);
  assert.equal(saved(mem), null, 'the saved list is gone');
  assert.match(env.html(), /data-screen="onboarding"/);
});

test('1c: "this phone only" deletes the phone and leaves the cloud copy; no call is made', async () => {
  const mem = await phone();
  env.onFetch = null;
  await openClear(mem);
  assert.ok(env.html().includes(en.clear_cloud_phone_only_note), 'it says what is needed to get the cloud copy back');
  await env.fire('btn-clear-phone-only');
  assert.equal(saved(mem), null);
  assert.deepEqual(env.fetched, [], 'nothing sent');
  assert.match(env.html(), /data-screen="onboarding"/);
});

test('1c: Cancel deletes nothing', async () => {
  const mem = await phone();
  env.onFetch = null;
  await openClear(mem);
  await env.fire('btn-clear-cancel');
  assert.equal(saved(mem).leads.length, 2);
  assert.doesNotMatch(env.html(), /btn-clear-cloud-and-phone/);
  assert.deepEqual(env.fetched, []);
});

test('1c: a background sync waiting to run does not upload the list again after the cloud copy was deleted', async () => {
  const mem = await phone();
  const calls = [];
  env.onFetch = async (url, init) => { calls.push(init && init.method); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  await openClear(mem);
  assert.ok(env.timers.some((tm) => tm.ms === cloud.AUTO_SYNC_DEBOUNCE_MS), 'an auto-sync is waiting');
  await env.fire('btn-clear-cloud-and-phone');
  await env.runTimers(cloud.AUTO_SYNC_DEBOUNCE_MS);
  assert.deepEqual(calls, ['DELETE'], 'no upload after the delete');
});

test('1c: without a cloud copy, Delete all data asks as before', async () => {
  const mem = await phone({ withVault: false });
  env.onFetch = null;
  env.confirmAnswer = false;
  await openClear(mem);
  assert.deepEqual(env.confirms, [en.clear_data_confirm]);
  assert.equal(saved(mem).leads.length, 2, 'No: nothing deleted');
  env.confirmAnswer = true;
  await env.fire('setting-row-clear');
  assert.equal(saved(mem), null);
  assert.deepEqual(env.fetched, []);
});
