// The app asks the browser to keep its data, and says so when a lead could not be saved
// (review 2026-12, followup B3). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as store from '../lib/store.js';

test('storage: requestPersistentStorage asks the browser once and never throws', async () => {
  const { requestPersistentStorage } = store;
  assert.equal(typeof requestPersistentStorage, 'function');

  let asked = 0;
  const granting = { storage: { persisted: async () => false, persist: async () => { asked += 1; return true; } } };
  assert.equal(await requestPersistentStorage(granting), true);
  assert.equal(asked, 1);

  const already = { storage: { persisted: async () => true, persist: async () => { asked += 1; return true; } } };
  assert.equal(await requestPersistentStorage(already), true);
  assert.equal(asked, 1, 'not asked again when the data is already kept');

  assert.equal(await requestPersistentStorage({ storage: { persist: async () => false } }), false);
  assert.equal(await requestPersistentStorage({ storage: { persist: async () => { throw new Error('blocked'); } } }), false);
  assert.equal(await requestPersistentStorage({}), false);
  assert.equal(await requestPersistentStorage(null), false);
});

test('storage: a full storage makes createLead throw an error that is not a Pro limit', () => {
  const full = { getItem: () => null, setItem: () => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } };
  assert.throws(
    () => store.createLead(store.createInitialState(1000), { name: 'Asha Example', handle: '+62 812 0000 0000' }, full, 2000),
    (err) => err.name === 'QuotaExceededError' && err.code === undefined
  );
});

test('storage: Add Lead asks the browser to keep the data and shows a message when the save failed', () => {
  const app = fs.readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  const start = app.indexOf("root.querySelector('#form-add-lead')");
  const handler = app.slice(start, app.indexOf("for (const plan of ['monthly', 'yearly'])", start));
  assert.ok(start > 0 && handler.length > 0);
  assert.match(handler, /appState = createLead\([\s\S]*?\}\);\s*requestPersistentStorage\(\);/);
  assert.match(handler, /PRO_PRIORITY_LIMIT'\)\) \{[\s\S]*?\} else \{\s*showSnack\(t\(lang, 'snack_save_failed'\)\);/);
  for (const lang of ['en', 'hi', 'hinglish']) {
    const dict = JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../i18n/${lang}.json`, import.meta.url)), 'utf8'));
    assert.ok(typeof dict.snack_save_failed === 'string' && dict.snack_save_failed.length > 10, lang);
  }
});
