// D11-4: FollowUp and the shared Pro check. Every key is made in memory; the "server" is a function. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProCheck, proofMark, standing, holdsBack, GRACE_DAYS } from '../lib/pro-check.js';
import { PRO_CHECK_PUBLIC_KEY, PRO_CHECK_URL, PRO_CHECK_APP, PRO_CHECK_STORAGE_KEY } from '../lib/pro-check-config.js';
import { proHoldPatch, proCheckOnFront } from '../lib/pro-gate.js';
import { hasPro, migrate, createInitialState, backupPayload, exportBackupJson, importBackupJson, saveState, loadState } from '../lib/store.js';
import { mergeStates } from '../lib/merge.js';
import { REVIEWER_CODE_SHA256 } from '../lib/reviewer.js';

const DAY = 86400;
const NOW = 1797552000;
const URL_ = 'https://pro-check.example.invalid/v1/pro/check';
const PROOF = { sku: 'fub_pro_monthly', token: 'made-up-purchase-token-0000000000000000' };
const CLAIM = { kind: 'play', proof: PROOF };

function memoryStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  const s = { writes: 0, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { s.writes += 1; m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null };
  Object.defineProperty(s, 'length', { get: () => m.size });
  return s;
}
async function makeServer() {
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const sign = async (payload) => {
    const signed = JSON.stringify(payload);
    const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url');
    return { signed, sig };
  };
  // answer: what the server says. { pro, paidUntil, trustUntil } | 'down' | 'unsigned' | 503 | a function of the request body
  const server = { publicKey, sign, answer: null, calls: 0, at: NOW };
  server.fetch = async (url, init) => {
    server.calls += 1;
    const req = JSON.parse(init.body);
    const a = typeof server.answer === 'function' ? await server.answer(req) : server.answer;
    if (a === 'down') throw new Error('offline');
    if (typeof a === 'number') return new Response('{}', { status: a });
    if (a === 'unsigned') return Response.json({ pro: false, reason: 'made_up' });
    if (a && a.raw) return Response.json(a.raw);
    const payload = { v: 1, app: req.app, kind: req.kind, mark: await proofMark(req.app, req.kind, req.proof), pro: a.pro, paidUntil: a.paidUntil ?? null, trustUntil: a.pro ? a.trustUntil : null, reason: a.reason || (a.pro ? 'active' : 'expired'), at: server.at };
    return Response.json({ pro: payload.pro, paidUntil: payload.paidUntil, trustUntil: payload.trustUntil, reason: payload.reason, ...(await sign(payload)) });
  };
  return server;
}
const gate = (server, storage, now) => createProCheck({ app: PRO_CHECK_APP, publicKey: server.publicKey, url: URL_, storageKey: PRO_CHECK_STORAGE_KEY, storage, fetchImpl: server.fetch, now: () => now.t });
const SUBSCRIBER = { ...createInitialState().settings, isPro: true, proPlan: 'monthly' };

// ---------- the golden rule ----------
test('D11-4 golden rule: with PRO_CHECK_PUBLIC_KEY empty FollowUp asks no server, stores nothing and Pro is exactly as today', async () => {
  assert.equal(PRO_CHECK_PUBLIC_KEY, '', 'the public key ships empty');
  assert.equal(PRO_CHECK_URL, '', 'the address ships empty');
  let calls = 0;
  const storage = memoryStorage();
  const applied = [];
  // The app's own entry point with the shipped (empty) constants:
  const out = await proCheckOnFront({ proof: PROOF, getSettings: () => SUBSCRIBER, onChange: (patch, verdict) => applied.push([patch, verdict]), deps: { storage, fetchImpl: async () => { calls += 1; throw new Error('must not be called'); } } });
  assert.equal(out.verdict, 'as-is');
  assert.equal(calls, 0, 'no server call');
  assert.equal(storage.writes, 0, 'nothing stored');
  assert.deepEqual(applied, [], 'no settings change');
  // Even a stored signed "no" is not read while the key is empty.
  const server = await makeServer();
  const seeded = memoryStorage({ [PRO_CHECK_STORAGE_KEY]: JSON.stringify({ ...(await server.sign({ v: 1, app: 'followup', kind: 'play', mark: 'x', pro: false, paidUntil: null, trustUntil: null, reason: 'expired', at: NOW })), askedAt: NOW }) });
  const off = createProCheck({ app: PRO_CHECK_APP, publicKey: PRO_CHECK_PUBLIC_KEY, url: PRO_CHECK_URL, storageKey: PRO_CHECK_STORAGE_KEY, storage: seeded });
  assert.equal(off.enabled, false);
  assert.equal((await off.onFront(CLAIM, { force: true })).verdict, 'as-is');
  // Pro itself: a subscriber is Pro, a reviewer is Pro, a free user is not. The reviewer code hash is untouched.
  assert.equal(hasPro(SUBSCRIBER), true);
  assert.equal(hasPro({ isPro: false, reviewerAccess: true }), true);
  assert.equal(hasPro({ isPro: false, reviewerAccess: false }), false);
  assert.equal(REVIEWER_CODE_SHA256, 'fc4606d9dc20ae358d6c39d340ebdf24b20a159754a36f116ab3301199e05473');
  assert.equal(migrate({ settings: { isPro: true } }).settings.proHold, '', 'no hold exists unless the check sets one');
});

// ---------- with the key set ----------
test('D11-4 key set: a signed yes is kept, and the server is asked at most once a day', async () => {
  const server = await makeServer();
  const storage = memoryStorage();
  const now = { t: NOW };
  server.answer = { pro: true, paidUntil: NOW + 10 * DAY, trustUntil: NOW + 13 * DAY };
  const g = gate(server, storage, now);
  assert.equal((await g.onFront(CLAIM)).verdict, 'on');
  assert.equal(server.calls, 1);
  const kept = JSON.parse(storage.getItem(PRO_CHECK_STORAGE_KEY));
  assert.ok(kept.signed && kept.sig, 'the whole signed answer is kept');
  assert.ok(!storage.getItem(PRO_CHECK_STORAGE_KEY).includes(PROOF.token), 'the purchase token is not kept');
  now.t += 3600;
  assert.equal((await g.onFront(CLAIM)).verdict, 'on');
  assert.equal(server.calls, 1, 'not asked again within a day');
  now.t += DAY;
  await g.onFront(CLAIM);
  assert.equal(server.calls, 2);
  await g.onFront(CLAIM, { force: true });
  assert.equal(server.calls, 3, 'asked right after a purchase or a restore');
});

for (const [name, answer] of [
  ['the network is down', 'down'],
  ['the server answers 503', 503],
  ['the server answers 429', 429],
  ['the answer has no signature', 'unsigned'],
  ['the signature is wrong', async (req) => ({ raw: { signed: JSON.stringify({ v: 1, app: req.app, kind: req.kind, mark: await proofMark(req.app, req.kind, req.proof), pro: false, paidUntil: null, trustUntil: null, reason: 'expired', at: NOW }), sig: 'AAAA' } })],
  ['the answer is unsigned "pro: null"', () => ({ raw: { pro: null, reason: 'google_unreachable' } })],
]) {
  test(`D11-4 never a no: when ${name}, Pro is not touched`, async () => {
    const server = await makeServer();
    server.answer = answer;
    const storage = memoryStorage();
    const now = { t: NOW };
    const changes = [];
    const out = await proCheckOnFront({ proof: PROOF, getSettings: () => SUBSCRIBER, onChange: (p) => changes.push(p), deps: { publicKey: server.publicKey, url: URL_, storage, fetchImpl: server.fetch, now: () => now.t } });
    assert.equal(out.verdict, 'as-is');
    assert.deepEqual(changes, []);
    now.t += 400; // and again at the next start
    const again = await proCheckOnFront({ proof: PROOF, getSettings: () => SUBSCRIBER, onChange: (p) => changes.push(p), deps: { publicKey: server.publicKey, url: URL_, storage, fetchImpl: server.fetch, now: () => now.t } });
    assert.equal(again.verdict, 'as-is');
    assert.deepEqual(changes, []);
  });
}

test('D11-4 never a no: a "no" signed with another key, for another app or for another purchase is not believed', async () => {
  const server = await makeServer();
  const other = await makeServer();
  const now = { t: NOW };
  for (const answer of [
    async (req) => ({ raw: await other.sign({ v: 1, app: req.app, kind: req.kind, mark: await proofMark(req.app, req.kind, req.proof), pro: false, paidUntil: null, trustUntil: null, reason: 'expired', at: NOW }) }),
    async (req) => ({ raw: await server.sign({ v: 1, app: 'hearthcamp', kind: req.kind, mark: await proofMark('hearthcamp', req.kind, req.proof), pro: false, paidUntil: null, trustUntil: null, reason: 'expired', at: NOW }) }),
    async (req) => ({ raw: await server.sign({ v: 1, app: req.app, kind: req.kind, mark: await proofMark(req.app, req.kind, { token: 'someone-elses-token' }), pro: false, paidUntil: null, trustUntil: null, reason: 'expired', at: NOW }) }),
  ]) {
    server.answer = answer;
    const storage = memoryStorage();
    const g = gate(server, storage, now);
    await g.onFront(CLAIM, { force: true });
    assert.equal((await g.current(CLAIM)).verdict, 'as-is');
  }
});

test('D11-4 key set: a signed no is only stored now, and holds Pro back from the next start; nothing is deleted', async () => {
  const server = await makeServer();
  server.answer = { pro: false, paidUntil: NOW - DAY, reason: 'expired' };
  const storage = memoryStorage();
  const now = { t: NOW };
  let state = migrate({ leads: [{ id: 'l1', name: 'Made-up Lead', status: 'new' }], settings: { ...SUBSCRIBER } });
  const leadsBefore = JSON.stringify(state.leads);
  const run = () => proCheckOnFront({ proof: PROOF, getSettings: () => state.settings, onChange: (patch) => { state = { ...state, settings: { ...state.settings, ...patch } }; }, deps: { publicKey: server.publicKey, url: URL_, storage, fetchImpl: server.fetch, now: () => now.t } });
  const first = await run();
  assert.equal(first.verdict, 'as-is', 'the screen in use is not changed');
  assert.equal(hasPro(state.settings), true);
  now.t += 60;
  const second = await run(); // the next start, or the next return to the front
  assert.equal(second.verdict, 'off');
  assert.equal(state.settings.proHold, 'off');
  assert.equal(hasPro(state.settings), false);
  assert.equal(state.settings.isPro, true, 'the Play entitlement itself is left as Play reported it');
  assert.equal(JSON.stringify(state.leads), leadsBefore, 'nothing the user made is touched');
  // Reviewer access is never held back by the purchase check.
  assert.equal(hasPro({ ...state.settings, reviewerAccess: true }), true);
  // The subscription is paid again (same token): the next answer is yes and Pro is back at once.
  server.answer = { pro: true, paidUntil: now.t + 30 * DAY, trustUntil: now.t + 33 * DAY };
  now.t += 400;
  const third = await run();
  assert.equal(third.verdict, 'on');
  assert.equal(state.settings.proHold, '');
  assert.equal(hasPro(state.settings), true);
});

test('D11-4 key set: trust that ran out gives 14 days of grace with one quiet line, then a pause, and Pro returns at the first good check', async () => {
  const server = await makeServer();
  const storage = memoryStorage();
  const now = { t: NOW };
  server.answer = { pro: true, paidUntil: NOW + 2 * DAY, trustUntil: NOW + 5 * DAY };
  const g = gate(server, storage, now);
  await g.onFront(CLAIM);
  server.answer = 'down';
  now.t = NOW + 5 * DAY;
  assert.equal((await g.onFront(CLAIM)).verdict, 'on');
  now.t = NOW + 5 * DAY + 1;
  assert.equal((await g.onFront(CLAIM)).verdict, 'grace');
  now.t = NOW + (5 + GRACE_DAYS) * DAY;
  assert.equal((await g.onFront(CLAIM)).verdict, 'grace');
  assert.equal(holdsBack('grace'), false);
  now.t = NOW + (5 + GRACE_DAYS) * DAY + 1;
  assert.equal((await g.onFront(CLAIM)).verdict, 'paused');
  assert.equal(holdsBack('paused'), true);
  assert.deepEqual(proHoldPatch({ isPro: true, proHold: '' }, 'paused'), { proHold: 'paused' });
  // Back online: the first good answer gives Pro back at once, in the same start.
  server.answer = { pro: true, paidUntil: now.t + 30 * DAY, trustUntil: now.t + 33 * DAY };
  now.t += 600;
  const seen = [];
  const back = await g.onFront(CLAIM, { apply: (v) => seen.push(v) });
  assert.deepEqual(seen, ['paused', 'on']);
  assert.equal(back.verdict, 'on');
  assert.equal(standing({ pro: true, trustUntil: 10 }, 10), 'on');
});

test('D11-4 never lock out: a device clock that is years ahead does not pause a buyer who can reach the server', async () => {
  const server = await makeServer();
  const storage = memoryStorage();
  const now = { t: NOW + 800 * DAY }; // the phone thinks it is two years later
  server.answer = { pro: true, paidUntil: NOW + 10 * DAY, trustUntil: NOW + 13 * DAY };
  const g = gate(server, storage, now);
  assert.equal((await g.onFront(CLAIM)).verdict, 'on');
  now.t += 3600;
  // Review fix B2: the clock allowance is capped at 2 days (askedAt is not signed), so at the next start the stored
  // answer alone reads as run out; the check asks again and the reachable server's yes ends the start on 'on'.
  const next = await g.onFront(CLAIM);
  assert.equal(next.verdict, 'on', 'on again at the next start');
  assert.equal(next.asked, true);
});

test('D11-4 key set: with no proof to show right now, the stored answer still counts and no server is asked', async () => {
  const server = await makeServer();
  const storage = memoryStorage();
  const now = { t: NOW };
  server.answer = { pro: true, paidUntil: NOW + 10 * DAY, trustUntil: NOW + 13 * DAY };
  const g = gate(server, storage, now);
  await g.onFront(CLAIM);
  now.t += 2 * DAY;
  const out = await g.onFront({ kind: 'play', proof: null });
  assert.equal(out.verdict, 'on');
  assert.equal((await g.current({ kind: 'code', proof: null })).verdict, 'as-is', 'a Play answer says nothing about a code');
  assert.equal(server.calls, 1);
  // A new purchase (another token) is not judged by the old purchase's answer.
  assert.equal((await g.current({ kind: 'play', proof: { sku: 'fub_pro_yearly', token: 'a-new-made-up-token-11111111111111' } })).verdict, 'as-is');
});

test('D11-4 never lock out: a stored signed no counts only for the purchase the app can show; a new purchase clears the hold', async () => {
  const server = await makeServer();
  server.answer = { pro: false, reason: 'refunded' };
  const storage = memoryStorage();
  const now = { t: NOW };
  const g = gate(server, storage, now);
  await g.onFront(CLAIM);
  assert.equal((await g.current(CLAIM)).verdict, 'off');
  assert.equal((await g.current({ kind: 'play', proof: null })).verdict, 'as-is', 'billing could not be asked: the old no changes nothing');
  assert.equal((await g.current(null)).verdict, 'as-is');
  // Right after a purchase or a restore (a screen is in use) the check may give back, never start a hold.
  let settings = { ...SUBSCRIBER, proHold: '' };
  const deps = { publicKey: server.publicKey, url: URL_, storage, fetchImpl: server.fetch, now: () => now.t };
  await proCheckOnFront({ proof: PROOF, midScreen: true, getSettings: () => settings, onChange: (p) => { settings = { ...settings, ...p }; }, deps });
  assert.equal(settings.proHold, '', 'no hold starts while a screen is in use');
  settings = { ...settings, proHold: 'off' };
  server.answer = { pro: true, paidUntil: NOW + 30 * DAY, trustUntil: NOW + 33 * DAY };
  const calls = server.calls;
  await proCheckOnFront({ proof: PROOF, midScreen: true, getSettings: () => settings, onChange: (p) => { settings = { ...settings, ...p }; }, deps });
  assert.equal(server.calls, calls + 1, 'asked at once after a purchase or a restore');
  assert.equal(settings.proHold, '');
});

test('D11-4 hold: proHoldPatch only changes what differs, and a hold never travels in a backup', () => {
  assert.equal(proHoldPatch({ proHold: '' }, 'as-is'), null);
  assert.equal(proHoldPatch({ proHold: '' }, 'on'), null);
  assert.equal(proHoldPatch({ proHold: '' }, 'grace'), null);
  assert.deepEqual(proHoldPatch({ proHold: '' }, 'off'), { proHold: 'off' });
  assert.deepEqual(proHoldPatch({ proHold: 'off' }, 'on'), { proHold: '' });
  assert.deepEqual(proHoldPatch({ proHold: 'paused' }, 'as-is'), { proHold: '' });
  const held = migrate({ settings: { ...SUBSCRIBER, proHold: 'off' } });
  assert.equal('proHold' in backupPayload(held).settings, false);
  assert.equal(migrate({ settings: { proHold: 'nonsense' } }).settings.proHold, '');
  assert.equal(mergeStates(migrate({ settings: { proHold: '' } }), migrate({ settings: { isPro: true, proHold: 'off' } })).settings.proHold, '');
});

// ---------- a backup must not carry Pro in ----------
test('D11-4 backup: with the check switched on, restoring a backup file does not carry Pro in, and does not take Pro away', () => {
  const file = exportBackupJson(migrate({ leads: [{ id: 'l1', name: 'Made-up Lead', status: 'new' }], settings: { ...SUBSCRIBER } }));
  const edited = JSON.stringify({ ...JSON.parse(file), settings: { ...JSON.parse(file).settings, isPro: true, proPlan: 'yearly', proHold: 'off' } });
  // A free phone restores a file that says "Pro": it stays free, and gets the leads.
  const free = memoryStorage();
  saveState(createInitialState(), free);
  const a = importBackupJson(edited, free, null, { proCheckOn: true });
  assert.equal(a.settings.isPro, false);
  assert.equal(hasPro(a.settings), false);
  assert.equal(a.leads.length, 1);
  assert.equal(hasPro(loadState(free).settings), false);
  // A subscriber's phone restores a file that says "free": it stays Pro.
  const sub = memoryStorage();
  saveState(migrate({ settings: { ...SUBSCRIBER } }), sub);
  const freeFile = JSON.stringify({ ...JSON.parse(file), settings: { ...JSON.parse(file).settings, isPro: false, proPlan: null } });
  const b = importBackupJson(freeFile, sub, null, { proCheckOn: true });
  assert.equal(b.settings.isPro, true);
  assert.equal(b.settings.proPlan, 'monthly');
  assert.equal(b.settings.proHold, '');
});

test('D11-4 golden rule (backup): with PRO_CHECK_PUBLIC_KEY empty a restore treats Pro exactly as before', () => {
  const file = exportBackupJson(migrate({ leads: [{ id: 'l1', name: 'Made-up Lead', status: 'new' }], settings: { ...SUBSCRIBER } }));
  const phone = memoryStorage();
  saveState(createInitialState(), phone);
  const out = importBackupJson(file, phone); // the shipped constants decide: both are empty
  assert.equal(out.settings.isPro, true, 'as before the check existed');
  assert.equal(out.settings.proHold, '');
});

test('D11-4 a build with the check switched off lets go of a hold left by a build that had it on', async () => {
  let settings = { ...SUBSCRIBER, proHold: 'paused' };
  const out = await proCheckOnFront({ proof: PROOF, getSettings: () => settings, onChange: (patch) => { settings = { ...settings, ...patch }; }, deps: { storage: memoryStorage() } });
  assert.equal(out.verdict, 'as-is');
  assert.equal(settings.proHold, '');
  assert.equal(hasPro(settings), true);
});

// The Worker lives outside app/ (monorepo only); the published copy ships app/ alone, so skip there (D18).
const WORKER_COPY = new URL('../../worker/src/pro-check.js', import.meta.url);
const { existsSync } = await import('node:fs');
test('D11-4 the Worker and the app carry the same copy of the shared module', { skip: !existsSync(WORKER_COPY) && 'worker source not present (deploy mirror)' }, async () => {
  const { readFile } = await import('node:fs/promises');
  const a = await readFile(new URL('../lib/pro-check.js', import.meta.url), 'utf8');
  const b = await readFile(new URL('../../worker/src/pro-check.js', import.meta.url), 'utf8');
  assert.equal(a, b);
});

test('D11-4 offline: the three new files are in the service worker\'s list, so the app still opens with no network', async () => {
  const { readFile } = await import('node:fs/promises');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of ['pro-check.js', 'pro-check-config.js', 'pro-gate.js']) assert.ok(sw.includes(`'./lib/${f}'`), `lib/${f} is precached by sw.js`);
});

test('D11-4 shared module: a typed code is asked at once; a yes is kept, a no is not kept, no answer is "none"', async () => {
  const server = await makeServer();
  const storage = memoryStorage();
  const now = { t: NOW };
  const g = createProCheck({ app: 'hearthcamp', publicKey: server.publicKey, url: URL_, storageKey: 'k', storage, fetchImpl: server.fetch, now: () => now.t });
  const claim = { kind: 'code', proof: { code: 'made-up-code-1', id: 'install-id-0000000000000000' } };
  server.answer = 'down';
  assert.equal((await g.redeem(claim)).result, 'none');
  server.answer = { pro: false, reason: 'code_off' };
  assert.equal((await g.redeem(claim)).result, 'no');
  assert.equal(storage.getItem('k'), null, 'a refused code leaves nothing behind');
  server.answer = { pro: true, trustUntil: NOW + 7 * DAY };
  assert.equal((await g.redeem(claim)).result, 'yes');
  assert.equal((await g.current(claim)).verdict, 'on');
  assert.ok(!storage.getItem('k').includes('MADE-UP-CODE-1') && !storage.getItem('k').includes('made-up-code-1'), 'the code itself is not in the stored answer');
  const off = createProCheck({ app: 'hearthcamp', publicKey: '', url: '', storageKey: 'k', storage: memoryStorage(), fetchImpl: async () => { throw new Error('must not be called'); } });
  assert.equal((await off.redeem(claim)).result, 'none');
});

test('D11-4 golden rule (start-up): with the check switched off the app does not even ask Play for a proof', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('async function syncProCheck'));
  const line = body.split('\n').find((l) => l.includes('ownedProProof('));
  assert.ok(line && line.includes('proCheckSwitchedOn() ?'), 'the proof is only read from Play when the check is switched on');
  assert.ok(/import \{[^}]*proCheckSwitchedOn[^}]*\} from '\.\/lib\/pro-gate\.js'/.test(src));
});
