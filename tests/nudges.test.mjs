import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  rateNudgeDue,
  followUpStats,
  isSampleLeadId,
  whatsNewDue,
  firstRunSettingsPatch,
  RATE_SNOOZE_DAYS,
  WHATS_NEW_BUILD
} from '../lib/nudges.js';
import { APP_VERSION, APP_BUILD, feedbackMailto } from '../lib/version.js';
import { buildSeedDataset } from '../lib/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DAY = 86400000;
const now = new Date('2026-11-26T12:00:00Z');
const ago = (d) => now.getTime() - d * DAY;
const sent = (leadId, at) => ({ id: `evt_${leadId}_${at}`, leadId, kind: 'contacted', at, text: 'Sent WhatsApp follow-up' });
const state = (events, nudges) => ({ events, settings: { nudges } });
const real = [10, 9, 6, 3, 1].map((d, i) => sent(`lead_mf${i}_abc123`, ago(d)));

test('rating card: never outside the Play app', () => {
  assert.equal(rateNudgeDue(state(real), now, { inPlayApp: false }), false);
  assert.equal(rateNudgeDue(state(real), now), false);
});

test('rating card: after 5 real follow-ups, first one 7+ days ago, inside the Play app', () => {
  assert.equal(rateNudgeDue(state(real), now, { inPlayApp: true }), true);
});

test('rating card: not before 5 follow-ups or before 7 days', () => {
  assert.equal(rateNudgeDue(state(real.slice(0, 4)), now, { inPlayApp: true }), false);
  const fresh = [6, 5, 4, 2, 1].map((d, i) => sent(`lead_x${i}_abc123`, ago(d)));
  assert.equal(rateNudgeDue(state(fresh), now, { inPlayApp: true }), false);
});

test('rating card: notes, replies and sample leads never count', () => {
  const seed = buildSeedDataset(ago(30));
  assert.ok(seed.events.some((e) => e.kind === 'contacted'), 'seed has contacted events');
  assert.ok(seed.leads.every((l) => isSampleLeadId(l.id)), 'every seed lead id is recognised as a sample');
  assert.deepEqual(followUpStats({ events: seed.events }), { done: 0, firstAt: null });
  const notes = real.map((e) => ({ ...e, kind: 'note' }));
  assert.equal(rateNudgeDue(state([...seed.events, ...notes]), now, { inPlayApp: true }), false);
  assert.equal(isSampleLeadId('lead_mf0_abc123'), false);
});

test('rating card: "Later" snoozes 30 days, "Rate" ends it', () => {
  const snoozedAt = new Date(now.getTime() - (RATE_SNOOZE_DAYS - 1) * DAY).toISOString();
  assert.equal(rateNudgeDue(state(real, { rateSnoozedAt: snoozedAt }), now, { inPlayApp: true }), false);
  const longAgo = new Date(now.getTime() - (RATE_SNOOZE_DAYS + 1) * DAY).toISOString();
  assert.equal(rateNudgeDue(state(real, { rateSnoozedAt: longAgo }), now, { inPlayApp: true }), true);
  assert.equal(rateNudgeDue(state(real, { rate: 'done' }), now, { inPlayApp: true }), false);
});

test("what's new: shown once to existing sellers, never on the first run", () => {
  assert.equal(whatsNewDue({ hasOnboarded: true }), true);
  assert.equal(whatsNewDue({ hasOnboarded: true, whatsNewSeen: WHATS_NEW_BUILD - 1 }), true);
  assert.equal(whatsNewDue({ hasOnboarded: true, whatsNewSeen: WHATS_NEW_BUILD }), false);
  assert.equal(whatsNewDue({ hasOnboarded: false }), false);
  // first run: the patch marks this build as seen, so finishing onboarding does not show it
  const patch = firstRunSettingsPatch({ hasOnboarded: false });
  assert.deepEqual(patch, { whatsNewSeen: WHATS_NEW_BUILD });
  assert.equal(whatsNewDue({ hasOnboarded: true, ...patch }), false);
  assert.equal(firstRunSettingsPatch({ hasOnboarded: true }), null);
});

test('version: build matches sw.js cache name, version matches the Settings footer', () => {
  const sw = fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8');
  assert.match(sw, new RegExp(`CACHE_NAME = 'followup-buddy-v${APP_BUILD}'`));
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../i18n/en.json'), 'utf8'));
  assert.ok(en.settings_footer.includes(`v${APP_VERSION}`));
  assert.ok(WHATS_NEW_BUILD <= APP_BUILD);
});

test('feedback: mailto with "Kal Pakka feedback <version>" subject', () => {
  const url = feedbackMailto();
  assert.equal(url, `mailto:sakredfamily@gmail.com?subject=${encodeURIComponent(`Kal Pakka feedback ${APP_VERSION} (build ${APP_BUILD})`)}`);
});
