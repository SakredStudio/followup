// D18 release check b: from the LIVE build (23) to this one. Data is made with the live build's own code (read with
// `git show` from sakred-os 42a6495d, see live-build.mjs), then opened with the new code and compared value by
// value: the saved list on the phone, a backup file, and a list synced through one vault by an old phone and a new
// phone (both versions' store, merge and cloud code, against the new and the live vault Worker with a fake
// database). The way back is checked too: what the new build saves still opens in the live build.
// Skipped, never failed, where the live commit cannot be read. Made-up data only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as store from '../lib/store.js';
import * as merge from '../lib/merge.js';
import * as cloud from '../lib/cloud.js';
import { memoryStorage } from './app-harness.mjs';
import { liveCode } from './live-build.mjs';

const live = liveCode();
const SKIP = live.skip || false;
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 2, 9, 0); // made-up days
const KEY = store.STORAGE_KEY;
const VAULT = '0123456789abcdef0123456789abcdef';
const BASE = 'https://vault.example.test';
const SALT_B64 = cloud.bytesToBase64(new Uint8Array(16).fill(5));

async function liveModules() {
  const [S, M, C, Tp, Cat] = await Promise.all(['store.js', 'merge.js', 'cloud.js', 'templates.js', 'catalogue.js'].map((f) => live.lib(f)));
  return { S, M, C, Tp, Cat };
}

/** A full list made only with the live build's own functions, saved in its own storage. */
function liveList(L, mem) {
  const { S, Tp, Cat } = L;
  let s = S.createInitialState(T0);
  s.settings = {
    ...s.settings,
    hasOnboarded: true,
    language: 'hi',
    sellerName: 'Made Up Seller',
    isPro: true,
    proPlan: 'yearly',
    reminderHour: 10,
    quietHours: { start: 22, end: 8 },
    morningSummary: false,
    density: 'compact',
    theme: 'dark',
    deviceName: 'Phone A',
    cloud: { vaultId: VAULT, salt: SALT_B64, keyB64: 'bWFkZS11cC1rZXk=', autoSync: true, lastSyncAt: T0 + DAY }
  };
  s = S.saveState(s, mem);
  s = S.addTag(s, 'cakes', mem);
  s = S.createLead(s, { name: 'Asha Example', handle: '+91 90000 00001', source: 'whatsapp', interest: 'red velvet 1kg', tags: ['cakes'], priority: true }, mem, T0 + 1000);
  s = S.createLead(s, { name: 'Neha Example', handle: '@neha.example', source: 'instagram', interest: 'kurti', tags: ['vip'] }, mem, T0 + 2000);
  s = S.createLead(s, { name: 'Ravi Example', handle: '+91 90000 00003', interest: 'tiffin plan' }, mem, T0 + 3000);
  s = S.createLead(s, { name: 'Old Example', handle: '+91 90000 00004', interest: 'saree' }, mem, T0 + 4000);
  const id = (n) => s.leads.find((l) => l.name.startsWith(n)).id;
  s = S.logLeadEvent(s, id('Asha'), 'contacted', 'Sent WhatsApp follow-up', mem, T0 + DAY);
  s = S.logLeadEvent(s, id('Asha'), 'replied', 'Asked for price', mem, T0 + DAY + 60000);
  s = S.setLeadStatus(s, id('Neha'), 'converted', { convertedValue: 1499 }, mem, T0 + 2 * DAY);
  s = S.setLeadStatus(s, id('Old'), 'lost', {}, mem, T0 + 2 * DAY);
  s = S.archiveLead(s, id('Old'), true, mem);
  s = S.rescheduleFollowUp(s, id('Ravi'), 7, mem, T0 + 3 * DAY);
  s = Tp.saveTemplate(s, { name: 'Cake', text: 'Hi {firstName}, your {interest} is ready. {seller}' }, mem);
  s = Tp.assignTagTemplate(s, 'cakes', s.settings.templates[0].id, mem);
  s = Cat.addProduct(s, { name: 'Gift box', price: 499, photoId: 'photo_made_up' }, mem, T0 + 4 * DAY);
  return s;
}

/** The new build's view of a live value: the same, plus the new settings field proHold (always '' here). */
const asNew = (state) => ({ ...state, settings: { ...state.settings, proHold: '' } });
const withoutNewFields = (state) => {
  const { proHold, ...settings } = state.settings;
  return { ...state, settings };
};

test('upgrade: the live build\'s saved list opens in the new build with every value unchanged', { skip: SKIP }, async () => {
  const L = await liveModules();
  const mem = memoryStorage();
  liveList(L, mem);
  const raw = mem.getItem(KEY);
  const before = L.S.loadState(memoryStorage({ [KEY]: raw })); // how the live build reads it
  const after = store.loadState(memoryStorage({ [KEY]: raw }));
  assert.equal(store.loadFailure(memoryStorage({ [KEY]: raw })), null);
  assert.equal(after.leads.length, 4);
  assert.deepEqual(after, asNew(before), 'value by value');
  assert.equal(after.settings.isPro, true, 'the buyer keeps Pro');
  assert.equal(store.hasPro(after.settings), true);
  assert.equal(after.settings.cloud.keyB64, 'bWFkZS11cC1rZXk=', 'cloud sync stays connected');
  assert.equal(after.settings.morningSummary, false, 'the hidden setting is kept');
  for (const l of after.leads) assert.equal(l.doNotContact, undefined, 'no lead gets a mark it did not have');
  // Saved again by the new build, the text holds the same values.
  const mem2 = memoryStorage({ [KEY]: raw });
  store.saveState(store.loadState(mem2), mem2);
  assert.deepEqual(JSON.parse(mem2.getItem(KEY)), asNew(before));
});

test('upgrade, the way back: what the new build saves still opens in the live build, unchanged', { skip: SKIP }, async () => {
  const L = await liveModules();
  const mem = memoryStorage();
  liveList(L, mem);
  const before = L.S.loadState(memoryStorage({ [KEY]: mem.getItem(KEY) }));
  let s = store.loadState(mem);
  s = store.saveState(s, mem);
  const back = L.S.loadState(memoryStorage({ [KEY]: mem.getItem(KEY) }));
  assert.deepEqual(withoutNewFields(back), before);
  // A lead marked Do not contact on the new build: the live build opens the list, without the mark.
  s = store.setDoNotContact(s, s.leads[0].id, true, mem, T0 + 9 * DAY);
  const back2 = L.S.loadState(memoryStorage({ [KEY]: mem.getItem(KEY) }));
  assert.equal(back2.leads.length, 4);
  assert.equal(back2.leads.find((l) => l.id === s.leads[0].id).doNotContact, undefined);
});

test('upgrade: a backup file made by the live build restores in the new build with every value unchanged', { skip: SKIP }, async () => {
  const L = await liveModules();
  const s = liveList(L, memoryStorage());
  const file = L.S.exportBackupJson(s);
  const byLive = L.S.importBackupJson(file, memoryStorage());
  const byNew = store.importBackupJson(file, memoryStorage());
  assert.deepEqual(byNew, asNew(byLive), 'value by value');
  assert.equal(byNew.leads.length, 4);
  // And a file made by the new build restores in the live build (a second phone not yet updated).
  const newFile = store.exportBackupJson(store.loadState(memoryStorage({ [KEY]: JSON.stringify(s) })));
  const onOld = L.S.importBackupJson(newFile, memoryStorage());
  assert.deepEqual(withoutNewFields(onOld), byLive);
});

// ---- one vault, an old phone and a new phone ----
const WORKER_NEW = fileURLToPath(new URL('../../worker/src/index.js', import.meta.url));

function fakeD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('rate_limits')) return { count: 1 };
              if (!sql.startsWith('SELECT')) return null;
              const r = rows.get(args[0]);
              return r ? { blob: r.blob, updated_at: r.updated_at, iv: JSON.parse(r.blob).iv } : null;
            },
            async run() {
              if (sql.startsWith('INSERT')) rows.set(args[0], { blob: args[1], updated_at: args[2], size: args[3] });
              if (sql.startsWith('DELETE')) rows.delete(args[0]);
              return { success: true };
            }
          };
        }
      };
    }
  };
}

function vaultServer(handleRequest) {
  const env = { DB: fakeD1(), RATE_LIMIT_PER_MIN: '100000', REQUIRE_PROOF: '0' }; // as worker/wrangler.toml
  const buckets = new Map();
  return {
    env,
    async fetchFn(url, init = {}) {
      if (!String(url).startsWith(`${BASE}/v1/vault/`)) throw new Error(`unexpected address ${url}`);
      return handleRequest(new Request(url, { ...init, headers: { ...(init.headers || {}), 'CF-Connecting-IP': '192.0.2.7' } }), env, { store: buckets });
    }
  };
}

/** A phone on one build: its own storage and the sync the app runs (app.js cloudSync / applyRemoteState). */
async function phoneOn(build, server, name) {
  const { S, M, C } = build;
  const mem = memoryStorage();
  const key = await C.deriveKey('made-up passphrase', C.base64ToBytes(SALT_B64), 1000);
  const p = {
    name,
    mem,
    state: S.saveState({ ...S.createInitialState(T0), settings: { ...S.createInitialState(T0).settings, hasOnboarded: true, isPro: true, deviceName: name } }, mem),
    sync() {
      return C.syncVault({
        vaultId: VAULT,
        key,
        salt: SALT_B64,
        base: BASE,
        fetchFn: (url, init) => server.fetchFn(url, init),
        getState: () => S.backupPayload(p.state),
        mergeRemote: (remote) => { p.state = S.saveState(M.mergeStates(p.state, S.migrate(remote)), mem); }
      });
    },
    lead: (n) => p.state.leads.find((l) => l.name === n)
  };
  return p;
}

for (const which of ['new', 'live']) {
  test(`upgrade: an old phone and a new phone share one vault (${which} Worker): nothing is lost, values agree, the mark stays`, { skip: SKIP || (!existsSync(WORKER_NEW) && 'worker source not present (deploy mirror)') }, async () => {
    const L = await liveModules();
    const handler = which === 'new' ? (await import(pathToFileURL(WORKER_NEW).href)).handleRequest : (await live.worker('index.js')).handleRequest;
    const server = vaultServer(handler);
    const NEW = { S: store, M: merge, C: cloud };
    const oldP = await phoneOn(L, server, 'Old phone');
    const newP = await phoneOn(NEW, server, 'New phone');

    // The old phone has the list and makes the vault; the new phone joins it.
    oldP.state = L.S.createLead(oldP.state, { name: 'Asha Example', handle: '+91 90000 00001', interest: 'cake' }, oldP.mem, T0 + 1000);
    oldP.state = L.S.createLead(oldP.state, { name: 'Ravi Example', handle: '+91 90000 00002', interest: 'tiffin' }, oldP.mem, T0 + 2000);
    assert.equal(await oldP.sync(), 'synced');
    assert.equal(await newP.sync(), 'synced');
    assert.deepEqual(newP.state.leads.map((l) => l.name).sort(), ['Asha Example', 'Ravi Example']);

    // Both work on the list; the new phone marks Asha "Do not contact".
    newP.state = store.createLead(newP.state, { name: 'Neha Example', handle: '@neha.example', source: 'instagram', interest: 'kurti' }, newP.mem, T0 + DAY);
    newP.state = store.setDoNotContact(newP.state, newP.lead('Asha Example').id, true, newP.mem, T0 + DAY + 1000);
    oldP.state = L.S.setLeadStatus(oldP.state, oldP.lead('Ravi Example').id, 'converted', { convertedValue: 900 }, oldP.mem, T0 + DAY + 2000);
    assert.equal(await newP.sync(), 'synced');
    assert.equal(await oldP.sync(), 'synced');
    // The old phone then contacts Asha (it does not know the mark) and syncs again.
    oldP.state = L.S.logLeadEvent(oldP.state, oldP.lead('Asha Example').id, 'contacted', 'Sent WhatsApp follow-up', oldP.mem, T0 + 2 * DAY);
    assert.equal(await oldP.sync(), 'synced');
    assert.equal(await newP.sync(), 'synced');
    assert.equal(await oldP.sync(), 'synced');

    // Nothing lost, and both phones hold the same values (the old one without the field it does not know).
    const names = ['Asha Example', 'Neha Example', 'Ravi Example'];
    assert.deepEqual(oldP.state.leads.map((l) => l.name).sort(), names);
    assert.deepEqual(newP.state.leads.map((l) => l.name).sort(), names);
    const { doNotContact, ...ashaNew } = newP.lead('Asha Example');
    assert.equal(doNotContact, true, 'the mark stays on the new phone');
    assert.deepEqual(ashaNew, oldP.lead('Asha Example'), 'Asha: same values on both phones');
    assert.equal(newP.lead('Asha Example').lastContactedAt, T0 + 2 * DAY, "the old phone's contact arrived");
    assert.deepEqual(newP.lead('Ravi Example'), oldP.lead('Ravi Example'));
    assert.deepEqual(newP.lead('Neha Example'), oldP.lead('Neha Example'));
    assert.equal(newP.lead('Ravi Example').convertedValue, 900);
    const evIds = (p) => p.state.events.map((e) => e.id).sort();
    assert.deepEqual(evIds(newP), evIds(oldP), 'the same history on both phones');
    assert.equal(newP.state.settings.isPro, true, 'Pro stays on each phone');
    assert.equal(oldP.state.settings.isPro, true);
    assert.equal(newP.state.settings.deviceName, 'New phone', 'each phone keeps its own settings');
    // A third phone, on the new build, that joins from the cloud copy alone, sees the mark.
    const third = await phoneOn(NEW, server, 'Third phone');
    assert.equal(await third.sync(), 'synced');
    assert.equal(third.lead('Asha Example').doNotContact, true);
  });
}
