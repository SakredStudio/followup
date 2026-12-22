// D14 A5. When the saved list cannot be read and the seller restores a backup (or starts empty) from that screen:
//  1. this phone's own Pro, Pro-check hold, reviewer unlock and cloud sync settings stay, as in a normal Restore;
//     before, they came from a fresh empty state, so a Pro phone showed non-Pro until Pro was checked again;
//  2. a lead shared into the app while that screen is up waits, and is offered once the seller has chosen.
// Made-up data only; no file is read here apart from the app's own modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../lib/store.js';
import { PRO_SKUS } from '../lib/billing.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { STORAGE_KEY, FREE_ACTIVE_LEAD_LIMIT, createInitialState, createLead, saveState, loadState, updateSettings, exportBackupJson, importBackupJson, startEmptyAfterLoadFailure, loadFailure } = store;
const NO_CLOUD = { vaultId: null, salt: null, keyB64: null, autoSync: false, lastSyncAt: 0 };
const CLOUD = { vaultId: '0123456789abcdef0123456789abcdef', salt: 'c2FsdA==', keyB64: 'a2V5a2V5a2V5', autoSync: true, lastSyncAt: 5000 };
const CUT_OFF = '{"schemaVersion":2,"leads":[{"id":"lead_x1","name":"Asha Example"'; // the text ends in the middle of the list

/** A backup file from another phone: `leads` leads, onboarded, with the given settings on top. */
function backupFile({ leads = 1, settings = {} } = {}) {
  const other = memoryStorage();
  let state = saveState(createInitialState(1000), other);
  state = updateSettings(state, { hasOnboarded: true, ...settings }, other);
  for (let i = 0; i < leads; i += 1) state = createLead(state, { name: `Bina Example ${i + 1}`, handle: '+62 812 0000 0001' }, other, 2000 + i);
  return exportBackupJson(state);
}

/** A saved text whose list of leads is damaged but whose settings block is whole, as the app writes it (settings last). */
function damagedListWithSettings(settings) {
  const good = JSON.stringify(saveState({ ...createInitialState(1000), settings: { ...createInitialState(1000).settings, ...settings } }, memoryStorage()));
  const damaged = good.replace('"leads":[]', '"leads":[{"id":"lead_x1","name":"Asha {Example","note":"a \\" quote and a } brace"');
  assert.notEqual(damaged, good);
  assert.throws(() => JSON.parse(damaged));
  return damaged;
}

// ---- lib/store.js ----

test('A5: Pro that Google Play confirmed after the failed load survives a restore from that screen', () => {
  for (const proCheckOn of [true, false]) {
    const mem = memoryStorage({ [STORAGE_KEY]: CUT_OFF });
    let state = loadState(mem);
    assert.ok(loadFailure(mem));
    state = updateSettings(state, { isPro: true, proPlan: 'yearly' }, mem); // what the app does when Play answers at start
    assert.equal(mem.getItem(STORAGE_KEY), CUT_OFF, 'still nothing is saved over the unreadable text');

    const restored = importBackupJson(backupFile({ settings: { isPro: false } }), mem, null, { proCheckOn });
    assert.equal(restored.leads.length, 1);
    assert.equal(restored.settings.isPro, true, `proCheckOn ${proCheckOn}: the Pro phone became non-Pro`);
    assert.equal(restored.settings.proPlan, 'yearly');
    assert.equal(loadState(mem).settings.isPro, true, 'and it is saved that way');
    assert.equal(loadFailure(mem), null);
  }
});

test('A5: settings that can still be read in the damaged text stay on this phone after a restore', () => {
  const raw = damagedListWithSettings({ cloud: CLOUD, isPro: true, proPlan: 'monthly', reviewerAccess: true, hasOnboarded: true });
  const mem = memoryStorage({ [STORAGE_KEY]: raw });
  const loaded = loadState(mem);
  assert.ok(loadFailure(mem));
  updateSettings(loaded, { lastOpenedAt: 3000 }, mem); // the save at start, held back

  const restored = importBackupJson(backupFile({ leads: 2, settings: { isPro: false } }), mem, null, { proCheckOn: true });
  assert.equal(restored.leads.length, 2);
  assert.deepEqual(restored.settings.cloud, CLOUD, 'cloud sync was switched off by the restore');
  assert.equal(restored.settings.isPro, true);
  assert.equal(restored.settings.proPlan, 'monthly');
  assert.equal(restored.settings.reviewerAccess, true);
  assert.deepEqual(loadState(mem).settings.cloud, CLOUD);
});

test('A5: the Pro check\'s hold found in the damaged text stays too', () => {
  const mem = memoryStorage({ [STORAGE_KEY]: damagedListWithSettings({ isPro: true, proPlan: 'yearly', proHold: 'paused' }) });
  loadState(mem);
  const restored = importBackupJson(backupFile(), mem, null, { proCheckOn: true });
  assert.equal(restored.settings.proHold, 'paused');
  assert.equal(restored.settings.isPro, true);
});

test('A5: when nothing is known of this phone\'s Pro, a restore after a failed load works as before', () => {
  // Check off: Pro comes from the file. Check on: a file cannot carry Pro in.
  const fromFile = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  loadState(fromFile);
  assert.equal(importBackupJson(backupFile({ settings: { isPro: true, proPlan: 'yearly' } }), fromFile, null, { proCheckOn: false }).settings.isPro, true);

  const checked = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  loadState(checked);
  const restored = importBackupJson(backupFile({ settings: { isPro: true, proPlan: 'yearly' } }), checked, null, { proCheckOn: true });
  assert.equal(restored.settings.isPro, false);
  assert.deepEqual(restored.settings.cloud, NO_CLOUD);
  assert.equal(restored.settings.reviewerAccess, false);
});

test('A5: a settings block that is itself damaged, or text that only looks like one, gives nothing', () => {
  for (const raw of [
    '{"leads":[],"settings":{"isPro":true,"cloud":{"vaultId":"0123', // cut off inside the block
    '{"leads":[{"note":"\\"settings\\":{\\"isPro\\":true}"', // the words are inside a lead's note
    '{"leads":[,"settings":[true]}',
    '{"leads":[,"settings":{"isPro":tru}}'
  ]) {
    const mem = memoryStorage({ [STORAGE_KEY]: raw });
    loadState(mem);
    assert.ok(loadFailure(mem), raw);
    const restored = importBackupJson(backupFile(), mem, null, { proCheckOn: true });
    assert.equal(restored.settings.isPro, false, raw);
    assert.deepEqual(restored.settings.cloud, NO_CLOUD, raw);
  }
});

test('A5: a restore on a phone whose list loads is unchanged (Pro from the file while the check is off)', () => {
  const mem = memoryStorage();
  updateSettings(saveState(createInitialState(1000), mem), { isPro: true, proPlan: 'yearly' }, mem);
  assert.equal(importBackupJson(backupFile({ settings: { isPro: false } }), mem, null, { proCheckOn: false }).settings.isPro, false);
  const kept = memoryStorage();
  updateSettings(saveState(createInitialState(1000), kept), { isPro: true, proPlan: 'yearly' }, kept);
  assert.equal(importBackupJson(backupFile({ settings: { isPro: false } }), kept, null, { proCheckOn: true }).settings.isPro, true);
});

test('A5: "start with an empty list" keeps this phone\'s Pro, and leaves cloud sync off', () => {
  const mem = memoryStorage({ [STORAGE_KEY]: damagedListWithSettings({ cloud: CLOUD, reviewerAccess: true }) });
  const loaded = loadState(mem);
  updateSettings(loaded, { isPro: true, proPlan: 'monthly' }, mem); // Play answered at start
  const fresh = startEmptyAfterLoadFailure(mem);
  assert.equal(fresh.leads.length, 0);
  assert.equal(fresh.settings.isPro, true, 'the Pro phone became non-Pro');
  assert.equal(fresh.settings.proPlan, 'monthly');
  assert.equal(fresh.settings.reviewerAccess, true);
  assert.deepEqual(fresh.settings.cloud, NO_CLOUD);
  assert.equal(loadState(mem).settings.isPro, true);

  // A phone that is not Pro gets nothing.
  const plain = memoryStorage({ [STORAGE_KEY]: CUT_OFF });
  loadState(plain);
  const empty = startEmptyAfterLoadFailure(plain);
  assert.equal(empty.settings.isPro, false);
  assert.equal(empty.settings.reviewerAccess, false);
});

test('A5: what was held for one unreadable text is not used for another, or after the hold has ended', () => {
  const mem = memoryStorage({ [STORAGE_KEY]: CUT_OFF });
  updateSettings(loadState(mem), { isPro: true, proPlan: 'yearly' }, mem);
  // The stored text changes (another tab, another failure): the held settings belong to the old one.
  mem.setItem(STORAGE_KEY, 'other broken text');
  loadState(mem);
  assert.equal(importBackupJson(backupFile(), mem, null, { proCheckOn: true }).settings.isPro, false);

  // And once a choice has been made, a later failure starts from nothing.
  const again = memoryStorage({ [STORAGE_KEY]: CUT_OFF });
  updateSettings(loadState(again), { isPro: true, proPlan: 'yearly' }, again);
  assert.ok(startEmptyAfterLoadFailure(again));
  again.setItem(STORAGE_KEY, CUT_OFF);
  loadState(again);
  assert.equal(importBackupJson(backupFile(), again, null, { proCheckOn: true }).settings.isPro, false);
});

// ---- the app itself, started in a stand-in browser ----
const env = installBrowser();
const app = await import('../app.js');
const en = readDict('en');
const SHARE = '?title=Dewi%20Example&text=%2B91%2098765%2043210';
const failScreen = () => /data-screen="load-failed"/.test(env.html());

async function startWithShare(mem, search = SHARE) {
  env.useStorage(mem);
  window.location.search = search;
  try {
    await app.initApp();
  } finally {
    window.location.search = '';
  }
}

test('A5: Play confirms Pro while the load-failed screen is up; after Restore the app is still Pro', async () => {
  const svc = {
    getDetails: async (ids) => ids.map((itemId) => ({ itemId, price: { currency: 'INR', value: '1.00' } })),
    listPurchases: async () => [{ itemId: PRO_SKUS.yearly, purchaseToken: 'made-up-token' }]
  };
  window.getDigitalGoodsService = async () => svc;
  window.PaymentRequest = class {};
  try {
    const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
    env.useStorage(mem);
    await app.initApp();
    assert.ok(failScreen());
    assert.equal(mem.getItem(STORAGE_KEY), 'not json at all');

    await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => backupFile({ settings: { isPro: false } }) }] } });
    assert.ok(!failScreen());
    const saved = JSON.parse(mem.getItem(STORAGE_KEY));
    assert.equal(saved.leads.length, 1);
    assert.equal(saved.settings.isPro, true, 'the Pro phone shows non-Pro after the restore');
    assert.equal(saved.settings.proPlan, 'yearly');
  } finally {
    delete window.getDigitalGoodsService;
    delete window.PaymentRequest;
  }
});

test('A5: a lead shared in while the load-failed screen is up waits there, with no "filled in" line yet', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  await startWithShare(mem);
  assert.ok(failScreen());
  assert.ok(!env.html().includes(en.snack_share_prefilled), 'the message says the details were filled in, but there is no form');
  assert.doesNotMatch(env.html(), /id="form-add-lead"/);
  assert.equal(mem.getItem(STORAGE_KEY), 'not json at all');
});

test('A5: after Restore the shared lead is offered in the Add sheet, filled in', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  await startWithShare(mem);
  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => backupFile({ leads: 2 }) }] } });
  assert.match(env.html(), /data-screen="today"/);
  assert.match(env.html(), /id="form-add-lead"/);
  assert.ok(env.html().includes('Dewi Example'), 'the shared name is in the form');
  assert.ok(env.html().includes('+919876543210'), 'the shared number is in the form');
  assert.ok(env.html().includes(en.snack_share_prefilled));
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads.length, 2, 'the restored list is saved; the shared lead waits for Save');
  await env.fire('btn-close-add-sheet');
});

test('A5: after Restore of a list at the free limit, the shared lead gets the Pro sheet, not a form that cannot save', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  await startWithShare(mem);
  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => backupFile({ leads: FREE_ACTIVE_LEAD_LIMIT }) }] } });
  assert.match(env.html(), /data-screen="today"/);
  assert.doesNotMatch(env.html(), /id="form-add-lead"/);
  assert.match(env.html(), /id="btn-close-pro-sheet"/);
  await env.fire('btn-close-pro-sheet');
});

test('A5: after "start with an empty list" the shared lead is offered too, and the intro is not shown again', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  await startWithShare(mem);
  env.confirmAnswer = true;
  await env.fire('btn-load-failed-empty');
  assert.match(env.html(), /data-screen="today"/);
  assert.match(env.html(), /id="form-add-lead"/);
  assert.ok(env.html().includes('Dewi Example'));
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).settings.hasOnboarded, true, 'the next start would show the intro again');
  await env.fire('btn-close-add-sheet');

  // The next start, without a share: the list screen, no form.
  env.useStorage(mem);
  await app.initApp();
  assert.match(env.html(), /data-screen="today"/);
  assert.doesNotMatch(env.html(), /id="form-add-lead"/);
});

test('A5: a restore that fails keeps the shared lead waiting; a start without a share offers nothing', async () => {
  const mem = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  await startWithShare(mem);
  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => 'not a backup' }] } });
  assert.ok(failScreen());
  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => backupFile() }] } });
  assert.match(env.html(), /id="form-add-lead"/);
  assert.ok(env.html().includes('Dewi Example'));
  await env.fire('btn-close-add-sheet'); // the app keeps its screen between starts in this stand-in browser

  const plain = memoryStorage({ [STORAGE_KEY]: 'not json at all' });
  env.useStorage(plain);
  await app.initApp();
  await env.fire('input-import-json', 'change', { target: { files: [{ text: async () => backupFile() }] } });
  assert.match(env.html(), /data-screen="today"/);
  assert.doesNotMatch(env.html(), /id="form-add-lead"/);
});
