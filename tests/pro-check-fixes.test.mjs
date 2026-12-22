// Claude's review fixes (2026-12-18) to the shared client module lib/pro-check.js. Each test failed before its fix.
// Every key is made in memory; the "server" is a function. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProCheck, proofMark, standing } from '../lib/pro-check.js';

const DAY = 86400;
const NOW = 1797552000;
const KEY = 'pro-check-test';
const PROOF = { sku: 'fub_pro_monthly', token: 'made-up-purchase-token-0000000000000000' };
const CLAIM = { kind: 'play', proof: PROOF };

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
async function makeSigner() {
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const sign = async (payload) => {
    const signed = JSON.stringify(payload);
    const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url');
    return { signed, sig };
  };
  const answer = async (pro, at, trustUntil = null) => sign({ v: 1, app: 'followup', kind: 'play', mark: await proofMark('followup', 'play', PROOF), pro, paidUntil: null, trustUntil: pro ? trustUntil : null, reason: pro ? 'active' : 'refunded', at });
  return { publicKey, sign, answer };
}
const checker = (s, storage, now, fetchImpl) => createProCheck({ app: 'followup', publicKey: s.publicKey, url: 'https://pro-check.example.invalid/v1/pro/check', storageKey: KEY, storage, fetchImpl: fetchImpl || (async () => { throw new Error('offline'); }), now: () => now.t });

// ---------- B1: a stored signed "no" ages out after 3 days ----------
test('B1 never lock out: a stored signed no holds Pro back for 3 days, then it is "as-is" until a fresh answer comes', async () => {
  const s = await makeSigner();
  const storage = memoryStorage();
  storage.setItem(KEY, JSON.stringify({ ...(await s.answer(false, NOW)), askedAt: NOW }));
  const now = { t: NOW + DAY };
  const c = checker(s, storage, now);
  assert.equal((await c.current(CLAIM)).verdict, 'off');
  now.t = NOW + 3 * DAY;
  assert.equal((await c.current(CLAIM)).verdict, 'off');
  now.t = NOW + 3 * DAY + 1;
  assert.equal((await c.current(CLAIM)).verdict, 'as-is');
  now.t = NOW + 300 * DAY;
  assert.equal((await c.current(CLAIM)).verdict, 'as-is');
  assert.equal(standing({ pro: false, at: NOW }, NOW + 4 * DAY), 'as-is');
  assert.equal(standing({ pro: false, at: NOW }, NOW + DAY), 'off');
});

test('B1 never lock out: a device clock that was ahead when the no came in does not make the no last longer', async () => {
  const s = await makeSigner();
  const storage = memoryStorage();
  // The phone's clock was 20 days ahead of the server when the no was stored.
  storage.setItem(KEY, JSON.stringify({ ...(await s.answer(false, NOW)), askedAt: NOW + 20 * DAY }));
  const now = { t: NOW + 24 * DAY };
  assert.equal((await checker(s, storage, now).current(CLAIM)).verdict, 'as-is');
  // A clock that went back past the moment the no was stored: the no changes nothing either.
  storage.setItem(KEY, JSON.stringify({ ...(await s.answer(false, NOW)), askedAt: NOW + DAY }));
  now.t = NOW + 12 * 3600;
  assert.equal((await checker(s, storage, now).current(CLAIM)).verdict, 'as-is');
});

// ---------- B2: the clock allowance is capped, and an older answer never replaces a newer one ----------
test('B2 clock: the allowance for a device clock ahead of the server is at most 2 days', async () => {
  const s = await makeSigner();
  const storage = memoryStorage();
  // A signed yes trusted to NOW+13 days, stored with an askedAt 30 days past its own time (edited, or a wild clock).
  storage.setItem(KEY, JSON.stringify({ ...(await s.answer(true, NOW, NOW + 13 * DAY)), askedAt: NOW + 30 * DAY }));
  const now = { t: NOW + 50 * DAY };
  // Uncapped, the 30-day allowance would still read "grace". Capped at 2 days, the trust ran out long ago.
  assert.equal((await checker(s, storage, now).current(CLAIM)).verdict, 'paused');
  // Inside 2 days the allowance still holds: ahead 2 days, trust NOW+13d plus 14 days of grace.
  storage.setItem(KEY, JSON.stringify({ ...(await s.answer(true, NOW, NOW + 13 * DAY)), askedAt: NOW + 2 * DAY }));
  now.t = NOW + 29 * DAY;
  assert.equal((await checker(s, storage, now).current(CLAIM)).verdict, 'grace');
});

test('B2 replay: a fresh answer signed earlier than the stored one is not taken', async () => {
  const s = await makeSigner();
  const storage = memoryStorage();
  const newerNo = { ...(await s.answer(false, NOW + 5 * DAY)), askedAt: NOW + 5 * DAY };
  storage.setItem(KEY, JSON.stringify(newerNo));
  const oldYes = await s.answer(true, NOW, NOW + 30 * DAY); // a yes from before the refund, played back
  const now = { t: NOW + 5 * DAY + 600 };
  const c = checker(s, storage, now, async () => Response.json({ pro: true, ...oldYes }));
  const r = await c.refresh(CLAIM, { force: true });
  assert.equal(r.asked, true);
  assert.equal(r.payload, null, 'treated as no answer');
  assert.equal(JSON.parse(storage.getItem(KEY)).signed, newerNo.signed, 'the newer stored answer is kept');
  // A newer answer is taken as usual.
  const newerYes = await s.answer(true, NOW + 5 * DAY + 600, NOW + 40 * DAY);
  const c2 = checker(s, storage, now, async () => Response.json({ pro: true, ...newerYes }));
  assert.equal((await c2.refresh(CLAIM, { force: true })).payload.pro, true);
  assert.equal(JSON.parse(storage.getItem(KEY)).signed, newerYes.signed);
});
