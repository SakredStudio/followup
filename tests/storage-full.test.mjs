// When the phone has no room left for the app's data, every save that fails says so on screen, in the
// seller's language, and nothing looks saved (review 2026-12, followup B3, the part the first fix left out:
// only Add Lead had a message). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as store from '../lib/store.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { STORAGE_KEY, createInitialState, createLead, saveState, updateSettings } = store;

function quotaError() {
  const e = new Error('The quota has been exceeded.');
  e.name = 'QuotaExceededError';
  return e;
}
/** A storage that holds what it has but takes no more writes to the app's own key. */
function fullStorage(initial = {}) {
  const mem = memoryStorage(initial);
  mem.setItem = (k) => { mem.refused = (mem.refused || 0) + 1; throw quotaError(); };
  return mem;
}
function savedListWithOneLead({ onboarded = true, language = 'en' } = {}) {
  const mem = memoryStorage();
  const init = createInitialState(1000);
  init.settings.hasOnboarded = onboarded;
  init.settings.language = language;
  createLead(saveState(init, mem), { name: 'Asha Example', handle: '+62 812 0000 0000' }, mem, Date.now());
  return mem.getItem(STORAGE_KEY);
}

test('storage full: isStorageFull knows the browsers\' names for "no room left" and nothing else', () => {
  assert.equal(typeof store.isStorageFull, 'function', 'store.isStorageFull is missing');
  assert.equal(store.isStorageFull(quotaError()), true);
  assert.equal(store.isStorageFull({ name: 'NS_ERROR_DOM_QUOTA_REACHED', code: 1014 }), true); // Firefox
  assert.equal(store.isStorageFull({ name: 'Error', code: 22 }), true); // older WebKit
  assert.equal(store.isStorageFull(new Error('Lead name is required')), false);
  assert.equal(store.isStorageFull({ code: 'PRO_LIMIT_REACHED' }), false);
  assert.equal(store.isStorageFull(null), false);
});

test('storage full: every failed save is reported to the listener, and still fails for the caller', () => {
  assert.equal(typeof store.onSaveFailed, 'function', 'store.onSaveFailed is missing');
  const seen = [];
  const appListener = store.onSaveFailed((err) => seen.push(err));   // put back below: the app registered one at import
  try {
    const before = savedListWithOneLead();
    const full = fullStorage({ [STORAGE_KEY]: before });
    const state = store.loadState(full);
    assert.throws(() => updateSettings(state, { theme: 'dark' }, full), (e) => e.name === 'QuotaExceededError');
    assert.throws(() => store.archiveLead(state, state.leads[0].id, true, full), (e) => e.name === 'QuotaExceededError');
    assert.equal(seen.length, 2);
    assert.ok(seen.every((e) => store.isStorageFull(e)));
    assert.equal(full.getItem(STORAGE_KEY), before, 'the saved list is as it was');

    // A save that works reports nothing; a listener that throws cannot hide the real error.
    updateSettings(state, { theme: 'dark' }, memoryStorage());
    assert.equal(seen.length, 2);
    store.onSaveFailed(() => { throw new Error('listener broke'); });
    assert.throws(() => updateSettings(state, { theme: 'dark' }, full), (e) => e.name === 'QuotaExceededError');
  } finally {
    store.onSaveFailed(appListener);
  }
});

// ---- the app itself, started in a stand-in browser ----
const env = installBrowser();
const app = await import('../app.js');
const snackText = () => (/<div class="snack">([^<]*)<\/div>/.exec(env.html()) || [])[1] || '';

test('storage full: the app still opens and shows the list, and says the save at start failed', async () => {
  const before = savedListWithOneLead({ language: 'hi' });
  const full = fullStorage({ [STORAGE_KEY]: before });
  env.useStorage(full);
  await app.initApp(); // used to stop here: the save at start threw and nothing was shown
  assert.match(env.html(), /data-screen="today"/);
  assert.ok(env.html().includes('Asha Example'));
  await env.runTimers(0);
  assert.equal(snackText(), readDict('hi').snack_storage_full);
  assert.equal(full.getItem(STORAGE_KEY), before);
});

test('storage full: a save from a button that had no message (finish the intro) now says so and does not move on', async () => {
  const full = fullStorage();
  env.useStorage(full);
  await app.initApp();
  await env.runTimers(10000); // the start message comes and goes
  assert.match(env.html(), /data-screen="onboarding"/);
  assert.equal(snackText(), '');

  await env.fire('btn-onb-skip');
  const refusedBefore = full.refused;
  await assert.rejects(async () => env.fire('btn-onb-finish'), (e) => e.name === 'QuotaExceededError');
  assert.equal(full.refused, refusedBefore + 1, 'the button tried to save once');
  await env.runTimers(0);
  assert.equal(snackText(), readDict('en').snack_storage_full);
  assert.match(env.html(), /data-screen="onboarding"/, 'the intro is not marked as done');
  assert.equal(full.getItem(STORAGE_KEY), null);

  // The message stays for a few seconds, longer than an ordinary one.
  const snackTimer = env.timers.find((tm) => tm.ms >= 5000 && tm.ms <= 10000);
  assert.ok(snackTimer, 'a timer of 5 to 10 seconds takes the message away');
});

test('storage full: Add Lead keeps the sheet open and shows the "storage is full" line, not a lead that was not saved', async () => {
  const before = savedListWithOneLead();
  const full = fullStorage({ [STORAGE_KEY]: before });
  env.useStorage(full);
  await app.initApp();
  await env.runTimers(10000);
  await env.fire('btn-fab-add');
  env.root.querySelector('#lead-name-input').value = 'Bina Example';
  env.root.querySelector('#lead-handle-input').value = '+62 812 0000 0001';
  await env.fire('form-add-lead', 'submit');
  await env.runTimers(0);
  assert.equal(snackText(), readDict('en').snack_storage_full);
  assert.match(env.html(), /id="form-add-lead"/, 'the sheet is still open');
  assert.equal(JSON.parse(full.getItem(STORAGE_KEY)).leads.length, 1);
  await env.runTimers(10000);
  await env.fire('btn-close-add-sheet').catch(() => {});
});

test('storage full: a save that fails for another reason gets the general "not saved" line', async () => {
  const before = savedListWithOneLead({ onboarded: false });
  const broken = memoryStorage({ [STORAGE_KEY]: before });
  broken.setItem = () => { throw new Error('storage is switched off'); };
  env.useStorage(broken);
  await app.initApp();
  await env.runTimers(0);
  assert.equal(snackText(), readDict('en').snack_save_failed);
});

test('storage full: a product photo that does not fit gets the same line; all three languages have it', () => {
  const src = fs.readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  const start = src.indexOf("root.querySelector('#prd-photo-in')");
  const handler = src.slice(start, src.indexOf("root.querySelector('#form-product')", start));
  assert.ok(start > 0 && handler.length > 0);
  assert.match(handler, /catch \(err\) \{\s*showSnack\(t\(lang, isStorageFull\(err\) \? 'snack_storage_full' : 'snack_photo_failed'\)/);
  for (const lang of ['en', 'hi', 'hinglish']) {
    const dict = readDict(lang);
    assert.ok(typeof dict.snack_storage_full === 'string' && dict.snack_storage_full.length > 20, lang);
    assert.notEqual(dict.snack_storage_full, dict.snack_save_failed, lang);
  }
});
