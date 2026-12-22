// D18 1b: the "Morning summary" switch in Settings saved a value that nothing reads, so it is gone from the
// screen. The saved value stays in the data: an old backup or saved list that holds it loads with it unchanged.
// Made-up data only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../lib/store.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { STORAGE_KEY, createInitialState, saveState, loadState, importBackupJson, exportBackupJson, migrate } = store;

const env = installBrowser();
const app = await import('../app.js');

test('1b: Settings shows no morning summary switch', async () => {
  const mem = memoryStorage();
  const s = createInitialState(1000);
  s.settings.hasOnboarded = true;
  saveState(s, mem);
  env.useStorage(mem);
  await app.initApp();
  await env.fireAll('[data-tab]', 'data-tab', 'settings');
  assert.match(env.html(), /data-screen="settings"/);
  assert.doesNotMatch(env.html(), /btn-toggle-morning/);
  for (const lang of ['en', 'hi', 'hinglish']) {
    const d = readDict(lang);
    if (d.settings_morning_summary) assert.ok(!env.html().includes(d.settings_morning_summary), lang);
  }
});

test('1b: a saved morningSummary value (on or off) loads, saves and backs up unchanged', () => {
  for (const value of [false, true]) {
    const mem = memoryStorage();
    const old = createInitialState(1000);
    old.settings.hasOnboarded = true;
    old.settings.morningSummary = value;
    mem.setItem(STORAGE_KEY, JSON.stringify(old));
    const loaded = loadState(mem);
    assert.equal(loaded.settings.morningSummary, value);
    const file = exportBackupJson(loaded);
    assert.equal(JSON.parse(file).settings.morningSummary, value);
    const restored = importBackupJson(file, memoryStorage());
    assert.equal(restored.settings.morningSummary, value);
  }
  assert.equal(migrate({ leads: [], settings: {} }).settings.morningSummary, true, 'a list without it still gets the old default');
});
