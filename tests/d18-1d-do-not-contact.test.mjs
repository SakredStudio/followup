// D18 1d (review followup C4, one part): a "Do not contact" mark on a lead. Today and Reactivate leave such a
// lead out, and the send buttons ask first. The mark is saved, exported, restored and synced like the other
// fields, and a phone still on the live build (build 23) that syncs with a new one cannot remove it: the mark
// is also written as a history entry, which the live build keeps and passes on unchanged.
// Made-up data only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../lib/store.js';
import { mergeStates } from '../lib/merge.js';
import { categorize } from '../lib/categorize.js';
import { coldLeads, activeFestivalWindow } from '../lib/festivals.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';
import { liveCode } from './live-build.mjs';

const { STORAGE_KEY, createInitialState, createLead, saveState, loadState, migrate, backupPayload, exportBackupJson, importBackupJson, exportLeadsCsv } = store;
const DAY = 24 * 60 * 60 * 1000;
const NEW_KEYS = ['chip_dnc', 'dnc_mark', 'dnc_unmark', 'dnc_mark_sub', 'dnc_send_confirm', 'snack_dnc_on', 'snack_dnc_off'];

function twoLeads(mem, now = Date.now(), { pro = false } = {}) {
  const init = createInitialState(now - 90 * DAY);
  init.settings.hasOnboarded = true;
  init.settings.isPro = pro;
  let s = saveState(init, mem);
  s = createLead(s, { name: 'Asha Example', handle: '+91 90000 00001', interest: 'cake' }, mem, now - 60 * DAY);
  s = createLead(s, { name: 'Ravi Example', handle: '+91 90000 00002', interest: 'saree' }, mem, now - 60 * DAY);
  return { s, asha: s.leads.find((l) => l.name.startsWith('Asha')), ravi: s.leads.find((l) => l.name.startsWith('Ravi')) };
}

test('1d: the new sentences exist in all three languages', () => {
  for (const lang of ['en', 'hi', 'hinglish']) {
    const d = readDict(lang);
    for (const k of NEW_KEYS) assert.ok(typeof d[k] === 'string' && d[k].length > 3, `${lang} ${k}`);
    assert.match(d.dnc_send_confirm, /\{name\}/, `${lang}: the lead's name is in the question`);
  }
});

test('1d: setDoNotContact marks and unmarks a lead, with a history entry each time', () => {
  assert.equal(typeof store.setDoNotContact, 'function', 'store.setDoNotContact is missing');
  const mem = memoryStorage();
  const { s, asha } = twoLeads(mem, 10 * DAY * 100);
  const marked = store.setDoNotContact(s, asha.id, true, mem, 1000 * DAY);
  const lead = marked.leads.find((l) => l.id === asha.id);
  assert.equal(lead.doNotContact, true);
  assert.equal(lead.updatedAt, 1000 * DAY, 'the lead counts as changed, so it syncs');
  assert.equal(marked.leads.find((l) => l.name.startsWith('Ravi')).doNotContact, undefined, 'only that lead');
  const ev = marked.events.find((e) => e.leadId === asha.id && e.id.startsWith('dnc1_'));
  assert.ok(ev, 'a history entry is written');
  assert.equal(ev.kind, 'status_change', 'a kind the live build knows');
  assert.equal(loadState(mem).leads.find((l) => l.id === asha.id).doNotContact, true, 'saved on the phone');

  const unmarked = store.setDoNotContact(marked, asha.id, false, mem, 1001 * DAY);
  assert.equal(unmarked.leads.find((l) => l.id === asha.id).doNotContact, undefined);
  assert.ok(unmarked.events.some((e) => e.leadId === asha.id && e.id.startsWith('dnc0_')));
  assert.equal(loadState(mem).leads.find((l) => l.id === asha.id).doNotContact, undefined);
});

test('1d: Today and Reactivate leave a marked lead out', () => {
  const now = new Date(2027, 0, 15, 12).getTime(); // inside the wedding season window
  assert.ok(activeFestivalWindow(now));
  const mem = memoryStorage();
  let { s, asha, ravi } = twoLeads(mem, now);
  s = store.rescheduleFollowUp(s, asha.id, now - 2 * DAY, mem, now - 40 * DAY); // overdue, and quiet 40 days
  s = store.rescheduleFollowUp(s, ravi.id, now - 2 * DAY, mem, now - 40 * DAY);
  assert.deepEqual(categorize(s.leads, now).overdue.map((l) => l.name).sort(), ['Asha Example', 'Ravi Example']);
  assert.equal(coldLeads(s.leads, now).length, 2);
  s = store.setDoNotContact(s, asha.id, true, mem, now - 35 * DAY);
  assert.deepEqual(categorize(s.leads, now).overdue.map((l) => l.name), ['Ravi Example'], 'Today');
  assert.deepEqual(coldLeads(s.leads, now).map((l) => l.name), ['Ravi Example'], 'Reactivate');
});

test('1d: the mark is exported, restored and in the CSV', () => {
  const mem = memoryStorage();
  let { s, asha } = twoLeads(mem, 500 * DAY, { pro: true });
  s = store.setDoNotContact(s, asha.id, true, mem, 501 * DAY);
  const file = exportBackupJson(s);
  assert.equal(JSON.parse(file).leads.find((l) => l.id === asha.id).doNotContact, true);
  const other = memoryStorage();
  const restored = importBackupJson(file, other);
  assert.equal(restored.leads.find((l) => l.id === asha.id).doNotContact, true);
  assert.equal(loadState(other).leads.find((l) => l.id === asha.id).doNotContact, true);
  const csv = exportLeadsCsv(s).replace(/\r\n/g, '\n').split('\n');
  assert.equal(csv[0].split(',').pop(), 'DoNotContact');
  const row = csv.find((r) => r.startsWith('"Asha Example"'));
  assert.equal(row.split(',').pop(), '1');
  assert.equal(csv.find((r) => r.startsWith('"Ravi Example"')).split(',').pop(), '0');
});

test('1d: a lead file without the mark (the live format) loads unchanged, with no mark', () => {
  const live = {
    schemaVersion: 2,
    leads: [{ id: 'lead_a', name: 'Asha Example', handle: '+91 90000 00001', source: 'whatsapp', interest: 'cake', status: 'active', priority: false, tags: [], createdAt: 1000, nextFollowUpAt: 5000, lastContactedAt: 1000, updatedAt: 1000, stage: 'new' }],
    events: [{ id: 'evt_1', leadId: 'lead_a', at: 1000, kind: 'note', text: 'Lead created' }],
    tags: [],
    settings: { hasOnboarded: true }
  };
  const lead = migrate(live).leads[0];
  assert.equal(lead.doNotContact, undefined);
  assert.deepEqual(
    Object.fromEntries(Object.entries(lead).filter(([k]) => k !== 'stage')),
    Object.fromEntries(Object.entries(live.leads[0]).filter(([k]) => k !== 'stage'))
  );
});

test('1d: two new phones: the mark syncs both ways, and removing it syncs too', () => {
  const memA = memoryStorage();
  const { s: a0, asha } = twoLeads(memA, 300 * DAY);
  const memB = memoryStorage();
  let b = saveState(migrate(backupPayload(a0)), memB); // phone B joined the vault with the same list
  const a1 = store.setDoNotContact(a0, asha.id, true, memA, 301 * DAY);
  b = saveState(mergeStates(b, migrate(backupPayload(a1))), memB);
  assert.equal(b.leads.find((l) => l.id === asha.id).doNotContact, true, 'B got the mark');
  b = store.setDoNotContact(b, asha.id, false, memB, 302 * DAY);
  const a2 = saveState(mergeStates(a1, migrate(backupPayload(b))), memA);
  assert.equal(a2.leads.find((l) => l.id === asha.id).doNotContact, undefined, 'A got the removal');
});

test('1d: a phone on the live build that syncs and then edits the lead cannot remove the mark', async (t) => {
  const live = liveCode();
  if (live.skip) return t.skip(live.skip);
  const oldStore = await live.lib('store.js');
  const oldMerge = await live.lib('merge.js');
  const memNew = memoryStorage();
  const { s: n0, asha } = twoLeads(memNew, 400 * DAY);
  const n1 = store.setDoNotContact(n0, asha.id, true, memNew, 401 * DAY);
  let vault = JSON.parse(JSON.stringify(backupPayload(n1))); // what the new phone uploads (decrypted)

  // The old phone pulls, merges with its own code, then contacts the lead and reschedules it, and uploads.
  const memOld = memoryStorage();
  let o = oldStore.saveState(oldStore.createInitialState(400 * DAY), memOld);
  o = oldStore.saveState(oldMerge.mergeStates(o, oldStore.migrate(vault)), memOld);
  assert.equal(o.leads.find((l) => l.id === asha.id).doNotContact, undefined, 'the live build drops the field, as expected');
  o = oldStore.logLeadEvent(o, asha.id, 'contacted', 'Sent WhatsApp follow-up', memOld, 402 * DAY);
  o = oldStore.rescheduleFollowUp(o, asha.id, 3, memOld, 402 * DAY + 1000);
  vault = JSON.parse(JSON.stringify(oldStore.backupPayload(o)));
  assert.ok(vault.events.some((e) => e.id.startsWith('dnc1_') && e.leadId === asha.id), 'the live build keeps and passes on the history entry');

  // The new phone syncs again: the old phone's edit of the lead is newer, and the mark stays.
  const n2 = saveState(mergeStates(n1, migrate(vault)), memNew);
  const lead = n2.leads.find((l) => l.id === asha.id);
  assert.equal(lead.lastContactedAt, 402 * DAY, "the old phone's edit arrived");
  assert.equal(lead.doNotContact, true, 'the mark is still there');
  assert.equal(loadState(memNew).leads.find((l) => l.id === asha.id).doNotContact, true);
  // A third phone on the new build that joins from that cloud copy alone sees the mark too.
  assert.equal(migrate(vault).leads.find((l) => l.id === asha.id).doNotContact, true);
  // A backup file made on the old phone, restored on a new phone, keeps it as well.
  assert.equal(importBackupJson(oldStore.exportBackupJson(o), memoryStorage()).leads.find((l) => l.id === asha.id).doNotContact, true);
});

// ---- the app itself: the button on the lead, Today, and the send buttons ----
const env = installBrowser();
const app = await import('../app.js');
const en = readDict('en');

test('1d: on screen: mark a lead, Today leaves it out, and WhatsApp, Instagram, Copy and the product card ask first', async () => {
  const opened = [];
  globalThis.window.open = (url) => { opened.push(url); };
  const mem = memoryStorage();
  const now = Date.now();
  let { s, asha, ravi } = twoLeads(mem, now);
  s = store.rescheduleFollowUp(s, asha.id, now - 2 * DAY, mem, now - 3 * DAY);
  s = store.rescheduleFollowUp(s, ravi.id, now - 2 * DAY, mem, now - 3 * DAY);
  s = createLead(s, { name: 'Neha Example', handle: '@neha.example', source: 'instagram', interest: 'kurti' }, mem, now - 3 * DAY);
  const neha = s.leads.find((l) => l.name.startsWith('Neha'));
  env.useStorage(mem);
  env.confirms.length = 0;
  await app.initApp();
  assert.ok(env.html().includes('Asha Example') && env.html().includes('Ravi Example'), 'both on Today first');

  // Open Asha and mark her.
  await env.fireAll('.lead[data-lead-id]', 'data-lead-id', asha.id);
  assert.match(env.html(), /data-screen="detail"/);
  assert.ok(env.html().includes(en.dnc_mark) && env.html().includes(en.dnc_mark_sub));
  await env.fire('btn-detail-dnc');
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads.find((l) => l.id === asha.id).doNotContact, true, 'saved');
  assert.ok(env.html().includes(en.chip_dnc), 'the lead shows the mark');
  assert.ok(env.html().includes(en.dnc_unmark), 'and the button now removes it');

  // WhatsApp asks first; No opens nothing and writes nothing.
  env.confirmAnswer = false;
  const before = JSON.parse(mem.getItem(STORAGE_KEY)).events.length;
  await env.fire('btn-qa-whatsapp');
  assert.deepEqual(env.confirms, [en.dnc_send_confirm.replace('{name}', 'Asha Example')]);
  assert.deepEqual(opened, []);
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).events.length, before, 'nothing logged as contacted');
  await env.fire('btn-qa-copy');
  await env.fire('btn-send-product-card');
  assert.equal(env.confirms.length, 3, 'Copy and the product card ask too');
  assert.doesNotMatch(env.html(), /btn-close-product-picker/, 'No: the product list does not open');
  // Yes opens WhatsApp as before.
  env.confirmAnswer = true;
  await env.fire('btn-qa-whatsapp');
  assert.equal(opened.length, 1);
  assert.match(opened[0], /^https:\/\/wa\.me\//);

  // Back on Today, Asha is left out; Ravi is still there.
  await env.fireAll('[data-tab]', 'data-tab', 'today');
  assert.match(env.html(), /data-screen="today"/);
  assert.ok(!env.html().includes('Asha Example'), 'Asha is not on Today');
  assert.ok(env.html().includes('Ravi Example'));

  // A lead without the mark is not asked about.
  env.confirms.length = 0;
  await env.fireAll('.lead[data-lead-id]', 'data-lead-id', ravi.id);
  await env.fire('btn-qa-whatsapp');
  assert.deepEqual(env.confirms, []);
  assert.equal(opened.length, 2);

  // Instagram asks too (a marked Instagram lead).
  store.setDoNotContact(loadState(mem), neha.id, true, mem);
  await app.initApp();
  await env.fireAll('[data-tab]', 'data-tab', 'all');
  await env.fireAll('.lead[data-lead-id]', 'data-lead-id', neha.id);
  env.confirmAnswer = false;
  await env.fire('btn-qa-instagram');
  assert.deepEqual(env.confirms, [en.dnc_send_confirm.replace('{name}', 'Neha Example')]);
  assert.equal(opened.length, 2);
  env.confirmAnswer = true;

  // Removing the mark puts Asha back on Today.
  await app.initApp();
  await env.fireAll('[data-tab]', 'data-tab', 'all');
  await env.fireAll('.lead[data-lead-id]', 'data-lead-id', asha.id);
  await env.fire('btn-detail-dnc');
  assert.equal(JSON.parse(mem.getItem(STORAGE_KEY)).leads.find((l) => l.id === asha.id).doNotContact, undefined);
  await env.fireAll('[data-tab]', 'data-tab', 'today');
  assert.ok(env.html().includes('Asha Example'));
});

test('1d (review): a phone whose clock is behind can still remove the mark another phone set', () => {
  const mem = memoryStorage();
  const { s, asha } = twoLeads(mem, 1000 * DAY);
  const marked = store.setDoNotContact(s, asha.id, true, mem, 1000 * DAY + 10 * 60 * 1000); // phone A, 10 minutes ahead
  const removed = store.setDoNotContact(marked, asha.id, false, mem, 1000 * DAY); // phone B, its clock behind
  assert.equal(removed.leads.find((l) => l.id === asha.id).doNotContact, undefined, 'the mark is off');
  assert.equal(migrate(loadState(mem)).leads.find((l) => l.id === asha.id).doNotContact, undefined, 'and stays off after a reload');
});
