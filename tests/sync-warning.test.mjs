// When background cloud sync keeps failing, Today says so in one plain line, and the line goes away when a
// sync works again (review 2026-12, followup B8, the part the first fix left out). Made-up data only;
// no network: the stand-in browser answers the vault calls itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cloud from '../lib/cloud.js';
import * as store from '../lib/store.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { STORAGE_KEY, createInitialState, createLead, saveState, loadState, backupPayload } = store;
const HOUR = 60 * 60 * 1000;
const VAULT = { vaultId: 'ab'.repeat(16), salt: 'c2FsdHNhbHRzYWx0c2FsdA==', autoSync: true, lastSyncAt: 1 };

test('sync warning: failures in a row are counted from the first one, and a success clears them', () => {
  assert.equal(typeof cloud.cloudAfterSync, 'function', 'cloud.cloudAfterSync is missing');
  let c = cloud.cloudAfterSync(VAULT, false, 1000);
  assert.deepEqual([c.syncFails, c.syncFailSince, c.lastSyncAt], [1, 1000, 1]);
  c = cloud.cloudAfterSync(c, false, 5000);
  c = cloud.cloudAfterSync(c, false, 9000);
  assert.deepEqual([c.syncFails, c.syncFailSince, c.lastSyncAt], [3, 1000, 1], 'the time of the first failure is kept');
  c = cloud.cloudAfterSync(c, true, 12000);
  assert.deepEqual(c, { ...VAULT, lastSyncAt: 12000 }, 'the count is gone, the rest is as it was');
});

test('sync warning: due after 3 failures in a row that span an hour, with auto-sync on', () => {
  assert.equal(cloud.SYNC_FAIL_WARN_AFTER, 3);
  assert.equal(cloud.SYNC_FAIL_WARN_MIN_MS, HOUR);
  const failing = (syncFails, sinceAgo, extra = {}) => ({ ...VAULT, syncFails, syncFailSince: 100 * HOUR - sinceAgo, ...extra });
  const now = 100 * HOUR;
  assert.equal(cloud.syncWarningDue(failing(3, HOUR), now), true);
  assert.equal(cloud.syncWarningDue(failing(9, 30 * HOUR), now), true);
  assert.equal(cloud.syncWarningDue(failing(2, 30 * HOUR), now), false, 'two failures are not "keeps failing"');
  assert.equal(cloud.syncWarningDue(failing(8, 5 * 60 * 1000), now), false, 'a few minutes without signal is not a warning');
  assert.equal(cloud.syncWarningDue(failing(3, HOUR, { autoSync: false }), now), false, 'background sync is off');
  assert.equal(cloud.syncWarningDue(failing(3, HOUR, { vaultId: null }), now), false, 'no vault on this phone');
  assert.equal(cloud.syncWarningDue({ ...VAULT, syncFails: 5, syncFailSince: 0 }, now), false, 'no start time: not known to span an hour');
  assert.equal(cloud.syncWarningDue(failing(0, 0), now), false);
  assert.equal(cloud.syncWarningDue(VAULT, now), false);
  assert.equal(cloud.syncWarningDue(null, now), false);
});

test('sync warning: the count is kept on the phone between starts, and never leaves it in a backup', () => {
  const mem = memoryStorage();
  const state = saveState({ ...createInitialState(1000), settings: { ...createInitialState(1000).settings, cloud: { ...VAULT, keyB64: 'a2V5', syncFails: 4, syncFailSince: 7777 } } }, mem);
  assert.deepEqual([state.settings.cloud.syncFails, state.settings.cloud.syncFailSince], [4, 7777]);
  const again = loadState(mem).settings.cloud;
  assert.deepEqual([again.syncFails, again.syncFailSince], [4, 7777]);
  const sent = backupPayload(state).settings.cloud;
  assert.equal(sent.syncFails, undefined);
  assert.equal(sent.syncFailSince, undefined);
  // values that are not counts are read as "no failures"
  const odd = store.migrate({ ...state, settings: { ...state.settings, cloud: { ...VAULT, syncFails: 'many', syncFailSince: -5 } } }).settings.cloud;
  assert.deepEqual([odd.syncFails, odd.syncFailSince], [undefined, undefined]);
  const noTime = store.migrate({ ...state, settings: { ...state.settings, cloud: { ...VAULT, syncFails: 2.9, syncFailSince: 'then' } } }).settings.cloud;
  assert.deepEqual([noTime.syncFails, noTime.syncFailSince], [2, 0]);
});

// ---- the app itself, started in a stand-in browser ----
const env = installBrowser();
const app = await import('../app.js');
const en = readDict('en');

async function phoneWithVault(cloudExtra) {
  const key = await cloud.deriveKey('made-up passphrase', cloud.base64ToBytes(VAULT.salt));
  const mem = memoryStorage();
  const init = createInitialState(1000);
  init.settings.hasOnboarded = true;
  init.settings.cloud = { ...VAULT, keyB64: await cloud.exportKeyB64(key), ...cloudExtra };
  createLead(saveState(init, mem), { name: 'Asha Example', handle: '+62 812 0000 0000' }, mem, Date.now()); // one change not synced yet
  return mem;
}
const savedCloud = (mem) => JSON.parse(mem.getItem(STORAGE_KEY)).settings.cloud;

test('sync warning: Today shows the line once background sync has kept failing, and a sync that works takes it away', async () => {
  const twoHoursAgo = Date.now() - 2 * HOUR;
  const mem = await phoneWithVault({ syncFails: 2, syncFailSince: twoHoursAgo });
  env.useStorage(mem);
  env.onFetch = async () => { throw new TypeError('Failed to fetch'); }; // the phone is offline or the server is down
  await app.initApp();
  assert.match(env.html(), /data-screen="today"/);
  assert.ok(!env.html().includes(en.today_sync_warning), 'two failures: no line yet');

  await env.runTimers(cloud.AUTO_SYNC_DEBOUNCE_MS, 1); // the background sync runs once, and fails for the third time
  assert.deepEqual([savedCloud(mem).syncFails, savedCloud(mem).syncFailSince], [3, twoHoursAgo]);
  assert.ok(env.html().includes(en.today_sync_warning), 'the line is on Today');
  assert.doesNotMatch(en.today_sync_warning, /\{|Asha|\d{4}/, 'a fixed line: no name, number or code in it');
  assert.doesNotMatch(env.html(), /<div class="snack">/, 'a background failure does not pop up a message');
  assert.ok(env.fetched.length > 0 && env.fetched.every((u) => u.endsWith('/v1/vault/<vault id>')), 'only the vault was called');

  // Closed and opened again: the line is there from the start, the count was kept on the phone.
  await app.initApp();
  assert.ok(env.html().includes(en.today_sync_warning), 'the line is on Today after a restart');
  assert.match(env.html(), /id="today-sync-warning"[^>]*>\s*⚠ Cloud backup is not working\./);

  // The vault answers again: empty vault on GET, upload accepted.
  env.onFetch = async (url, init) => (init.method === 'GET'
    ? { ok: false, status: 404, json: async () => ({ error: 'not_found' }) }
    : { ok: true, status: 200, json: async () => ({ ok: true }) });
  await env.runTimers(cloud.AUTO_SYNC_DEBOUNCE_MS, 1); // the app tries again by itself 30 s later
  assert.deepEqual([savedCloud(mem).syncFails, savedCloud(mem).syncFailSince], [undefined, undefined], 'the count is gone');
  assert.ok(savedCloud(mem).lastSyncAt > twoHoursAgo);
  assert.ok(!env.html().includes(en.today_sync_warning), 'the line is gone after a sync that worked');
});

test('sync warning: a short run of failures (a few minutes without signal) shows nothing', async () => {
  const mem = await phoneWithVault({});
  env.useStorage(mem);
  env.onFetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'server_error' }) });
  await app.initApp();
  for (let i = 0; i < 4; i += 1) await env.runTimers(cloud.AUTO_SYNC_DEBOUNCE_MS, 1); // four tries, 30 s apart
  assert.equal(savedCloud(mem).syncFails, 4, 'the failures were counted');
  assert.ok(!env.html().includes(en.today_sync_warning));
});

test('sync warning: the line exists in all three languages', () => {
  for (const lang of ['en', 'hi', 'hinglish']) {
    const text = readDict(lang).today_sync_warning;
    assert.ok(typeof text === 'string' && text.length > 20, lang);
    assert.doesNotMatch(text, /\{/, `${lang}: nothing is filled in`);
  }
});
