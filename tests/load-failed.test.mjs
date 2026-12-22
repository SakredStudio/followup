// A saved list that cannot be read is never replaced by an empty one, and the app says so instead of
// showing "nothing here" (review 2026-12, followup B2, the part the first fix left out). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../lib/store.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { STORAGE_KEY, createInitialState, createLead, saveState, loadState, updateSettings, exportBackupJson, importBackupJson, clearAllData } = store;
const BROKEN = '{"schemaVersion":2,"settings":{"language":"hi"},"leads":[{"id":"lead_x1","name":"Asha Example"';
const rescueKeys = (mem) => [...mem.map.keys()].filter((k) => k.startsWith(`${STORAGE_KEY}.broken-`));

function backupFileWithOneLead() {
  const other = memoryStorage();
  return exportBackupJson(createLead(saveState(createInitialState(1000), other), { name: 'Bina Example', handle: '+62 812 0000 0001' }, other, 2000));
}

test('load failed: no save replaces the text that could not be read', () => {
  const mem = memoryStorage({ [STORAGE_KEY]: BROKEN });
  const loaded = loadState(mem);
  updateSettings(loaded, { lastOpenedAt: 3000 }, mem); // what the app does right after loading
  assert.equal(mem.getItem(STORAGE_KEY), BROKEN, 'the save at start replaced the saved text');
  createLead(loaded, { name: 'Bina Example', handle: '+62 812 0000 0001' }, mem, 4000);
  assert.equal(mem.getItem(STORAGE_KEY), BROKEN);
  assert.equal(store.loadFailure(mem).raw, BROKEN);
});

test('load failed: a healthy or empty storage is not held back', () => {
  const mem = memoryStorage();
  assert.equal(store.loadFailure(mem), null);
  const state = updateSettings(loadState(mem), { lastOpenedAt: 3000 }, mem);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).settings.lastOpenedAt, 3000);
  loadState(mem);
  assert.equal(store.loadFailure(mem), null);
  assert.equal(state.leads.length, 0);
});

test('load failed: the empty list keeps the language found in the unreadable text', () => {
  assert.equal(loadState(memoryStorage({ [STORAGE_KEY]: BROKEN })).settings.language, 'hi');
  assert.equal(loadState(memoryStorage({ [STORAGE_KEY]: 'not json' })).settings.language, 'en');
});

test('load failed: restoring a backup file replaces it, and the unreadable text stays under the second key', () => {
  const mem = memoryStorage({ [STORAGE_KEY]: BROKEN });
  loadState(mem);
  const restored = importBackupJson(backupFileWithOneLead(), mem);
  assert.equal(restored.leads.length, 1);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads[0].name, 'Bina Example');
  assert.deepEqual(rescueKeys(mem).map((k) => mem.getItem(k)), [BROKEN]);
  assert.equal(store.loadFailure(mem), null);
});

test('load failed: "start with an empty list" only goes through once a copy of the unreadable text is kept', () => {
  // 1. The copy was made at load: starting empty keeps it.
  const mem = memoryStorage({ [STORAGE_KEY]: BROKEN });
  loadState(mem);
  const fresh = store.startEmptyAfterLoadFailure(mem);
  assert.equal(fresh.leads.length, 0);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads.length, 0);
  assert.deepEqual(rescueKeys(mem).map((k) => mem.getItem(k)), [BROKEN]);
  assert.equal(store.loadFailure(mem), null);

  // 2. An older copy of another text holds today's key: this text gets its own copy first.
  const two = memoryStorage({ [STORAGE_KEY]: 'other broken text' });
  loadState(two);
  two.setItem(STORAGE_KEY, BROKEN);
  loadState(two);
  assert.ok(store.startEmptyAfterLoadFailure(two));
  assert.deepEqual(rescueKeys(two).map((k) => two.getItem(k)).sort(), [BROKEN, 'other broken text'].sort());

  // 3. No room for a copy: nothing changes, for "start empty" and for a restore.
  const full = memoryStorage({ [STORAGE_KEY]: BROKEN });
  const realSet = full.setItem.bind(full);
  full.setItem = (k, v) => {
    if (k !== STORAGE_KEY) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
    realSet(k, v);
  };
  loadState(full);
  assert.equal(store.startEmptyAfterLoadFailure(full), null);
  assert.throws(() => importBackupJson(backupFileWithOneLead(), full), (err) => err.code === 'COPY_NOT_KEPT');
  assert.equal(full.getItem(STORAGE_KEY), BROKEN);
  assert.equal(store.loadFailure(full).raw, BROKEN);

  // 4. Nothing failed to load: there is nothing to start over.
  assert.equal(store.startEmptyAfterLoadFailure(memoryStorage()), null);
});

test('load failed: "Delete all data" ends the hold', () => {
  const mem = memoryStorage({ [STORAGE_KEY]: BROKEN });
  loadState(mem);
  const fresh = clearAllData(mem);
  assert.equal(store.loadFailure(mem), null);
  updateSettings(fresh, { lastOpenedAt: 5000 }, mem);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).settings.lastOpenedAt, 5000);
});

// ---- the app itself, started in a stand-in browser ----
const env = installBrowser();
const app = await import('../app.js');
const hi = readDict('hi');
const en = readDict('en');

test('load failed: the app shows a message in the seller\'s language, not an empty list, and saves nothing', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: BROKEN });
  env.useStorage(mem);
  await app.initApp();
  await env.runTimers();

  assert.match(env.html(), /data-screen="load-failed"/);
  assert.ok(env.html().includes(hi.load_failed_title), 'the message is on the screen');
  assert.ok(!env.html().includes(hi.empty_today_title), 'no "nothing here" line');
  assert.doesNotMatch(env.html(), /data-screen="(onboarding|today)"/);
  assert.doesNotMatch(env.html(), /id="btn-fab-add"|id="form-add-lead"|class="fub-tabs"/, 'nothing to add or save with');
  assert.equal(mem.getItem(STORAGE_KEY), BROKEN, 'starting the app replaced the saved text');
  assert.deepEqual(env.fetched, [], 'nothing was sent anywhere');

  // "Save the data to a file" hands over the text exactly as it was stored.
  await env.fire('btn-load-failed-save');
  assert.equal(env.downloads.length, 1);
  assert.equal(await env.downloads[0].blob.text(), BROKEN);
  assert.equal(mem.getItem(STORAGE_KEY), BROKEN);
});

test('load failed: "start with an empty list" asks first; Cancel changes nothing, OK keeps the copy', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: BROKEN });
  env.useStorage(mem);
  await app.initApp();

  env.confirmAnswer = false;
  await env.fire('btn-load-failed-empty');
  assert.equal(env.confirms.at(-1), hi.load_failed_start_empty_confirm);
  assert.equal(mem.getItem(STORAGE_KEY), BROKEN);
  assert.match(env.html(), /data-screen="load-failed"/);

  env.confirmAnswer = true;
  await env.fire('btn-load-failed-empty');
  assert.match(env.html(), /data-screen="onboarding"/);
  const saved = JSON.parse(mem.getItem(STORAGE_KEY));
  assert.equal(saved.leads.length, 0);
  assert.equal(saved.settings.language, 'hi');
  assert.deepEqual(rescueKeys(mem).map((k) => mem.getItem(k)), [BROKEN]);
});

test('load failed: a backup file can be restored from the message screen', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  env.useStorage(mem);
  await app.initApp();
  assert.ok(env.html().includes(en.load_failed_title));

  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => 'not a backup' }] } });
  assert.match(env.html(), /data-screen="load-failed"/);
  assert.equal(mem.getItem(STORAGE_KEY), 'not json at all');

  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => backupFileWithOneLead() }] } });
  assert.doesNotMatch(env.html(), /data-screen="load-failed"/);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads[0].name, 'Bina Example');
  assert.deepEqual(rescueKeys(mem).map((k) => mem.getItem(k)), ['not json at all']);
});

test('load failed: a list that loads is shown as before', async () => {
  const mem = memoryStorage();
  createLead(saveState({ ...createInitialState(1000), settings: { ...createInitialState(1000).settings, hasOnboarded: true } }, mem), { name: 'Chitra Example', handle: '+62 812 0000 0002' }, mem, Date.now());
  env.useStorage(mem);
  await app.initApp();
  assert.match(env.html(), /data-screen="today"/);
  assert.ok(env.html().includes('Chitra Example'));
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads.length, 1);
});

test('load failed: the new lines exist in all three languages', () => {
  for (const lang of ['en', 'hi', 'hinglish']) {
    const dict = readDict(lang);
    for (const key of ['load_failed_title', 'load_failed_body', 'load_failed_save_file', 'load_failed_start_empty', 'load_failed_start_empty_confirm', 'load_failed_no_room']) {
      assert.ok(typeof dict[key] === 'string' && dict[key].length > 10, `${lang}.${key}`);
    }
  }
});
