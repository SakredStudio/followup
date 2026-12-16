// "Restore JSON backup" asks before it replaces a list that is not empty, and never drops this phone's
// cloud sync settings (review 2026-12, followup B1). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInitialState, saveState, loadState, createLead, updateSettings, exportBackupJson, importBackupJson } from '../lib/store.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); }
  };
}

function phoneWithLeads(count, storage) {
  let state = saveState(createInitialState(1000), storage);
  for (let i = 0; i < count; i += 1) state = createLead(state, { name: `Lead ${i + 1}`, handle: '+62 812 0000 0000' }, storage, 2000 + i);
  return state;
}

test('restore: asks with both lead counts before replacing; a "no" changes nothing', () => {
  const oldPhone = createMemoryStorage();
  const oldFile = exportBackupJson(phoneWithLeads(2, oldPhone));

  const phone = createMemoryStorage();
  phoneWithLeads(5, phone);
  const before = phone.getItem('fub.v1');

  const asked = [];
  const refused = importBackupJson(oldFile, phone, (have, incoming) => { asked.push([have, incoming]); return false; });
  assert.deepEqual(asked, [[5, 2]]);
  assert.equal(refused, null);
  assert.equal(phone.getItem('fub.v1'), before, 'storage untouched after a "no"');
  assert.equal(loadState(phone).leads.length, 5);

  const accepted = importBackupJson(oldFile, phone, () => true);
  assert.equal(accepted.leads.length, 2);
  assert.equal(loadState(phone).leads.length, 2);
});

test('restore: an empty phone is not asked, and a bad file still throws before any question', () => {
  const file = exportBackupJson(phoneWithLeads(3, createMemoryStorage()));
  const fresh = createMemoryStorage();
  let asked = 0;
  const restored = importBackupJson(file, fresh, () => { asked += 1; return false; });
  assert.equal(restored.leads.length, 3);
  assert.equal(asked, 0);
  assert.throws(() => importBackupJson('{"nope":1}', fresh, () => { asked += 1; return true; }));
  assert.equal(asked, 0);
});

test('restore: this phone keeps its own cloud sync settings (the file carries no key)', () => {
  const cloud = { vaultId: '0123456789abcdef0123456789abcdef', salt: 'c2FsdA==', keyB64: 'a2V5a2V5a2V5', autoSync: true, lastSyncAt: 5000 };
  const phone = createMemoryStorage();
  let state = updateSettings(phoneWithLeads(4, phone), { cloud }, phone);
  const file = exportBackupJson(state);
  assert.equal(JSON.parse(file).settings.cloud.keyB64, null, 'the key never goes into the file');

  state = importBackupJson(file, phone);
  assert.deepEqual(state.settings.cloud, cloud);
  assert.deepEqual(loadState(phone).settings.cloud, cloud);

  // A file from a phone that was syncing does not half-connect a phone that has no vault.
  const other = importBackupJson(file, createMemoryStorage());
  assert.deepEqual(other.settings.cloud, { vaultId: null, salt: null, keyB64: null, autoSync: false, lastSyncAt: 0 });
});

test('restore: app.js asks through importBackupJson and has the question in all three languages', () => {
  const app = fs.readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  assert.match(app, /importBackupJson\(text, globalThis\.localStorage, \(have, incoming\) => window\.confirm\(t\(lang, 'restore_confirm', \{ have, incoming \}\)\)\)/);
  for (const lang of ['en', 'hi', 'hinglish']) {
    const dict = JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../i18n/${lang}.json`, import.meta.url)), 'utf8'));
    assert.ok(dict.restore_confirm.includes('{have}') && dict.restore_confirm.includes('{incoming}'), lang);
  }
});
