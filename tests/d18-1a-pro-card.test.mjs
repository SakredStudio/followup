// D18 1a (review followup C1): the Pro card names only what Pro really adds, as the Play listing does
// (store/listing-en.md, "FREE AND PRO"), with no price in the text. Each feature it names is checked here to be
// locked for a free user and open for a Pro user. Made-up data only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as store from '../lib/store.js';
import { saveTemplate } from '../lib/templates.js';
import { installBrowser, memoryStorage, readDict } from './app-harness.mjs';

const { createInitialState, createLead, addTag, exportLeadsCsv, saveState, FREE_ACTIVE_LEAD_LIMIT, FREE_TAG_LIMIT } = store;
const LANGS = ['en', 'hi', 'hinglish'];
const KEYS = ['pro_card_settings_body', 'pro_card_today_body'];

function state({ pro = false, leads = 0 } = {}) {
  const mem = memoryStorage();
  const s = createInitialState(1000);
  s.settings.hasOnboarded = true;
  s.settings.isPro = pro;
  let cur = saveState(s, mem);
  for (let i = 0; i < leads; i += 1) cur = createLead(cur, { name: `Lead ${i}`, handle: `+91 90000 ${String(i).padStart(5, '0')}` }, mem, 2000 + i);
  return { mem, cur };
}

// The published copy holds the app folder only (no store folder): there the listing part is skipped.
const LISTING = fileURLToPath(new URL('../../store/listing-en.md', import.meta.url));

test('1a: the listing names these Pro features, so the card does too', () => {
  if (fs.existsSync(LISTING)) {
    const listing = fs.readFileSync(LISTING, 'utf8').replace(/\r\n/g, '\n');
    const pro = /Kal Pakka Pro[^:]*:([^\n]+)/.exec(listing)[1];
    for (const words of ['unlimited leads and tags', 'CSV export', 'message templates per tag', 'encrypted cloud backup', 'one assistant']) {
      assert.ok(pro.includes(words), `listing: ${words}`);
    }
  }
  const en = readDict('en');
  for (const k of KEYS) {
    const text = en[k].toLowerCase();
    for (const words of ['unlimited leads and tags', 'csv export', 'message templates per tag', 'encrypted cloud backup', 'one assistant']) {
      assert.ok(text.includes(words), `en ${k}: ${words}`);
    }
  }
});

test('1a: no card promises a feature that is free or does not exist, and none shows a price', () => {
  for (const lang of LANGS) {
    const d = readDict(lang);
    for (const k of KEYS) {
      const text = d[k];
      assert.ok(typeof text === 'string' && text.length > 30, `${lang} ${k}`);
      // "smart suggestions" and "morning summary" do not exist; JSON export is free; filters are not in the listing
      assert.doesNotMatch(text, /smart|suggest|morning|मॉर्निंग|सुझाव|स्मार्ट|JSON|filter|फ़िल्टर/i, `${lang} ${k}`);
      assert.doesNotMatch(text, /₹|Rs\.?\s|\b149\b|\b999\b|\/\s*(mo|month|yr|year)\b|महीना|साल/i, `${lang} ${k}: no price`);
      assert.match(text, /CSV/, `${lang} ${k}`);
    }
    assert.match(d.pro_card_today_body, /\{used\} \/ 50/, `${lang}: the count stays`);
  }
});

test('1a: every feature on the card is locked on the free plan and open on Pro', () => {
  // unlimited leads
  const free = state({ leads: FREE_ACTIVE_LEAD_LIMIT });
  assert.throws(() => createLead(free.cur, { name: 'One more' }, free.mem, 9000));
  const pro = state({ pro: true, leads: FREE_ACTIVE_LEAD_LIMIT });
  assert.equal(createLead(pro.cur, { name: 'One more' }, pro.mem, 9000).leads.length, FREE_ACTIVE_LEAD_LIMIT + 1);
  // unlimited tags
  const tagsFree = state();
  let cur = tagsFree.cur;
  for (let i = cur.tags.length; i < FREE_TAG_LIMIT; i += 1) cur = addTag(cur, `tag${i}`, tagsFree.mem);
  assert.throws(() => addTag(cur, 'tagX', tagsFree.mem));
  const tagsPro = state({ pro: true });
  cur = tagsPro.cur;
  for (let i = 0; i < FREE_TAG_LIMIT + 2; i += 1) cur = addTag(cur, `tag${i}`, tagsPro.mem);
  assert.ok(cur.tags.length > FREE_TAG_LIMIT);
  // CSV export
  assert.throws(() => exportLeadsCsv(state().cur), /Pro/);
  assert.match(exportLeadsCsv(state({ pro: true, leads: 1 }).cur), /^Name,/);
  // message templates per tag
  assert.throws(() => saveTemplate(state().cur, { name: 'Hi', text: 'Hello {name}' }, memoryStorage()));
  assert.equal(saveTemplate(state({ pro: true }).cur, { name: 'Hi', text: 'Hello {name}' }, memoryStorage()).settings.templates.length, 1);
});

// ---- the app itself: the card on screen, and the cloud backup and team rows ----
const env = installBrowser();
const app = await import('../app.js');

test('1a: the Pro card on screen lists the real features; cloud backup and the shared list open only on Pro', async () => {
  const en = readDict('en');
  const free = state();
  env.useStorage(free.mem);
  await app.initApp();
  await env.fireAll('[data-tab]', 'data-tab', 'settings');
  assert.match(env.html(), /data-screen="settings"/);
  assert.ok(env.html().includes(en.pro_card_settings_body), 'the Settings card shows the new text');
  await env.fire('setting-row-cloud');
  assert.ok(env.html().includes('id="btn-close-pro-sheet"'), 'free: cloud backup opens the Pro sheet');
  assert.doesNotMatch(env.html(), /data-screen="cloud"/);
  await env.fire('btn-close-pro-sheet');
  await env.fire('setting-row-team');
  assert.ok(env.html().includes('id="btn-close-pro-sheet"'), 'free: the shared list opens the Pro sheet');
  await env.fire('btn-close-pro-sheet');

  const pro = state({ pro: true });
  env.useStorage(pro.mem);
  await app.initApp();
  await env.fireAll('[data-tab]', 'data-tab', 'settings');
  await env.fire('setting-row-cloud');
  assert.match(env.html(), /data-screen="cloud"/, 'Pro: cloud backup opens');
  await env.fireAll('[data-tab]', 'data-tab', 'settings');
  await env.fire('setting-row-team');
  assert.match(env.html(), /data-screen="team"/, 'Pro: the shared list opens');
});
