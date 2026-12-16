// A saved list that cannot be read is never lost by the next save: bad rows are skipped, and text that
// cannot be read at all is copied to a second key first (review 2026-12, followup B2). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, createInitialState, createLead, saveState, loadState, updateSettings, clearAllData } from '../lib/store.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    key(i) { return [...map.keys()][i] ?? null; },
    get length() { return map.size; }
  };
}

test('load: one bad row does not empty the list (the good leads and notes are kept)', () => {
  const mem = createMemoryStorage();
  const state = createLead(saveState(createInitialState(1000), mem), { name: 'Asha Example', handle: '+62 812 0000 0000' }, mem, 2000);
  const raw = JSON.parse(mem.getItem(STORAGE_KEY));
  raw.leads.push(null, 'not a lead');
  raw.events.push(null, 7);
  mem.setItem(STORAGE_KEY, JSON.stringify(raw));

  const loaded = loadState(mem);
  assert.equal(loaded.leads.length, 1);
  assert.equal(loaded.leads[0].name, 'Asha Example');
  assert.equal(loaded.events.length, state.events.length);
  // what the app does next at start: a save. The lead is still there afterwards.
  updateSettings(loaded, { lastOpenedAt: 3000 }, mem);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads.length, 1);
});

test('load: text that cannot be read is copied to a second key before the empty list is saved over it', () => {
  const mem = createMemoryStorage();
  const broken = '{"schemaVersion":2,"leads":[{"id":"lead_1","name":"Asha Example"';
  mem.setItem(STORAGE_KEY, broken);

  const loaded = loadState(mem);
  assert.equal(loaded.leads.length, 0);
  const rescueKey = `${STORAGE_KEY}.broken-${new Date().toISOString().slice(0, 10)}`;
  assert.equal(mem.getItem(rescueKey), broken);

  updateSettings(loaded, { lastOpenedAt: 3000 }, mem); // the save that used to destroy the only copy
  assert.equal(mem.getItem(rescueKey), broken);

  // A second failed load on the same day does not replace the first copy.
  mem.setItem(STORAGE_KEY, 'other broken text');
  loadState(mem);
  assert.equal(mem.getItem(rescueKey), broken);
});

test('load: a full or read-only storage does not stop the app from starting', () => {
  const mem = createMemoryStorage();
  mem.map.set(STORAGE_KEY, 'not json');
  mem.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(loadState(mem).leads.length, 0);
});

test('load: a healthy list leaves no second key behind', () => {
  const mem = createMemoryStorage();
  saveState(createInitialState(1000), mem);
  loadState(mem);
  assert.deepEqual([...mem.map.keys()], [STORAGE_KEY]);
});

test('load: "Delete all data" removes the second key too, and nothing else', () => {
  const mem = createMemoryStorage();
  mem.setItem(STORAGE_KEY, 'not json');
  mem.setItem('other.app.key', 'stays');
  loadState(mem);
  assert.equal(mem.map.size, 3);
  clearAllData(mem);
  assert.deepEqual([...mem.map.keys()], ['other.app.key']);
});
