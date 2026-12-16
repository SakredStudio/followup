// Cloud sync between two phones must be a real merge: no lead may be lost when the phones
// sync in either order (review finding "followup A2"). Made-up leads only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as cloud from '../lib/cloud.js';
import * as merge from '../lib/merge.js';
import { createInitialState, createLead, setLeadStatus, rescheduleFollowUp, backupPayload, saveState, migrate } from '../lib/store.js';

// The worker lives outside app/ (monorepo only); the deploy mirror ships app/ alone, so skip there.
const WORKER_PATH = fileURLToPath(new URL('../../worker/src/index.js', import.meta.url));
const worker = existsSync(WORKER_PATH) ? await import(pathToFileURL(WORKER_PATH).href) : null;
const NO_WORKER = !worker && 'worker source not present (deploy mirror)';

const BASE = 'https://vault.example.workers.dev';
const VAULT = '0123456789abcdef0123456789abcdef';
const SALT = cloud.bytesToBase64(new Uint8Array(16).fill(7));
const KEY = await cloud.deriveKey('made-up passphrase', cloud.base64ToBytes(SALT), 1000);
const PROOF = { sku: 'fub_pro_yearly', token: 'made-up-purchase-token-0123456789' }; // uploads need a proof of purchase
const T = (hh, mm) => Date.UTC(2026, 11, 1, hh, mm); // a made-up day; times in the tests read like a clock

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

/** A server that keeps the OLD worker rule only (refuse when the stored stamp is newer). */
function oldRuleServer() {
  const rows = new Map();
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return {
    name: 'server with the old stamp rule',
    puts: 0,
    async fetchFn(url, init = {}) {
      const id = String(url).split('/').pop();
      if ((init.method || 'GET') === 'GET') return rows.has(id) ? new Response(rows.get(id).blob, { status: 200 }) : json({ error: 'not_found' }, 404);
      this.puts += 1;
      const p = JSON.parse(init.body);
      if (rows.has(id) && rows.get(id).updatedAt > Number(p.updatedAt)) return json({ error: 'conflict' }, 409);
      rows.set(id, { blob: JSON.stringify({ salt: p.salt, iv: p.iv, data: p.data, updatedAt: Number(p.updatedAt) }), updatedAt: Number(p.updatedAt) });
      return json({ ok: true }, 200);
    }
  };
}

// Fake D1 for the real worker handler: prepare(sql).bind(...).first()/run()
function fakeD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('rate_limits')) return { count: 1 }; // write limits (D1) are tested in vault-guard.test.mjs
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

/** The real worker handler in front of a fake database. */
function realWorker() {
  const env = { DB: fakeD1(), RATE_LIMIT_PER_MIN: '100000' };
  const store = new Map();
  return {
    name: 'real worker handler',
    puts: 0,
    async fetchFn(url, init = {}) {
      if (init.method === 'PUT') this.puts += 1;
      return worker.handleRequest(new Request(url, { ...init, headers: { ...(init.headers || {}), 'CF-Connecting-IP': '192.0.2.1' } }), env, { store });
    }
  };
}

const servers = [oldRuleServer, ...(worker ? [realWorker] : [])];

/** One phone: its own storage, its own list, and the same sync function the app calls. */
function phone() {
  const storage = mem();
  const p = {
    state: createInitialState(T(8, 0)),
    add(name, at) {
      p.state = createLead(p.state, { name, handle: '+62 812 0000 0000', interest: 'made-up order' }, storage, at);
      return p.state.leads.find((l) => l.name === name).id;
    },
    names: () => p.state.leads.map((l) => l.name).sort(),
    sync(server, extra = {}) {
      return cloud.syncVault({
        vaultId: VAULT,
        key: KEY,
        salt: SALT,
        proof: PROOF,
        base: BASE,
        fetchFn: (url, init) => server.fetchFn(url, init),
        getState: () => backupPayload(p.state),
        mergeRemote: (remoteState) => {
          p.state = saveState(merge.mergeStates(p.state, migrate(remoteState)), storage);
        },
        ...extra
      });
    }
  };
  return p;
}

async function cloudCopy(server) {
  const remote = await cloud.pullVault(VAULT, { base: BASE, fetchFn: (url, init) => server.fetchFn(url, init) });
  return remote ? cloud.decryptJson(remote, { key: KEY }) : null;
}
const cloudNames = async (server) => ((await cloudCopy(server))?.leads || []).map((l) => l.name).sort();

for (const makeServer of servers) {
  const label = makeServer().name;

  test(`sync (${label}): A then B then A, every lead is on both phones and in the cloud`, async () => {
    const server = makeServer();
    const A = phone();
    const B = phone();
    A.add('Lead from A', T(9, 0));
    B.add('Lead from B', T(9, 30));
    assert.equal(await A.sync(server), 'synced');
    assert.equal(await B.sync(server), 'synced');
    assert.equal(await A.sync(server), 'synced');
    const all = ['Lead from A', 'Lead from B'];
    assert.deepEqual(A.names(), all);
    assert.deepEqual(B.names(), all);
    assert.deepEqual(await cloudNames(server), all);
  });

  test(`sync (${label}): B then A then B, every lead is on both phones and in the cloud`, async () => {
    const server = makeServer();
    const A = phone();
    const B = phone();
    A.add('Lead from A', T(9, 0));
    B.add('Lead from B', T(9, 30));
    assert.equal(await B.sync(server), 'synced');
    assert.equal(await A.sync(server), 'synced');
    assert.equal(await B.sync(server), 'synced');
    const all = ['Lead from A', 'Lead from B'];
    assert.deepEqual(A.names(), all);
    assert.deepEqual(B.names(), all);
    assert.deepEqual(await cloudNames(server), all);
  });

  test(`sync (${label}): a lead added before the other phone's sync but uploaded after it is not skipped`, async () => {
    // The review's timeline. B adds a lead at 10:00 with no signal. A syncs at 10:05, B at 10:10.
    const server = makeServer();
    const A = phone();
    const B = phone();
    A.add('Early lead on A', T(9, 0));
    B.add('Offline lead on B', T(10, 0));
    await A.sync(server); // 10:05
    await B.sync(server); // 10:10
    // 10:15: A has changed nothing. The sync must work and bring B's lead to A.
    assert.equal(await A.sync(server), 'synced');
    assert.deepEqual(A.names(), ['Early lead on A', 'Offline lead on B']);
    // 10:20: A adds a lead and syncs. The cloud copy must still hold B's lead.
    A.add('Later lead on A', T(10, 20));
    await A.sync(server);
    const all = ['Early lead on A', 'Later lead on A', 'Offline lead on B'];
    assert.deepEqual(await cloudNames(server), all);
    await B.sync(server);
    assert.deepEqual(A.names(), all);
    assert.deepEqual(B.names(), all);
    assert.deepEqual(await cloudNames(server), all);
  });

  test(`sync (${label}): the same lead edited on both phones, the newest edit wins on both, in either order`, async () => {
    for (const order of ['A first', 'B first']) {
      const server = makeServer();
      const A = phone();
      const B = phone();
      const id = A.add('Shared lead', T(9, 0));
      await A.sync(server);
      await B.sync(server);
      assert.deepEqual(B.names(), ['Shared lead']);
      A.state = setLeadStatus(A.state, id, 'lost', {}, mem(), T(11, 0)); // older edit
      B.state = rescheduleFollowUp(B.state, id, 3, mem(), T(11, 30)); // newer edit
      A.add('New on A', T(11, 40));
      B.add('New on B', T(11, 45));
      const [first, second] = order === 'A first' ? [A, B] : [B, A];
      await first.sync(server);
      await second.sync(server);
      await first.sync(server);
      for (const copy of [A.state, B.state, await cloudCopy(server)]) {
        const lead = copy.leads.find((l) => l.id === id);
        assert.equal(lead.updatedAt, T(11, 30), `${order}: newest edit kept`);
        assert.equal(lead.status, 'active', `${order}: the older "lost" edit did not win`);
        assert.deepEqual(copy.leads.map((l) => l.name).sort(), ['New on A', 'New on B', 'Shared lead']);
        // both phones' history entries for the lead are kept
        assert.ok(copy.events.some((e) => e.leadId === id && e.at === T(11, 0)));
        assert.ok(copy.events.some((e) => e.leadId === id && e.at === T(11, 30)));
      }
    }
  });

  test(`sync (${label}): Cancel on the merge question uploads nothing`, async () => {
    const server = makeServer();
    const A = phone();
    const B = phone();
    A.add('Lead from A', T(9, 0));
    B.add('Lead from B', T(9, 30));
    await B.sync(server);
    const putsBefore = server.puts;
    assert.equal(await A.sync(server, { confirmMerge: () => false }), 'cancelled');
    assert.equal(server.puts, putsBefore, 'no upload after Cancel');
    assert.deepEqual(A.names(), ['Lead from A']);
    assert.deepEqual(await cloudNames(server), ['Lead from B']);
  });

  test(`sync (${label}): a cloud copy that cannot be read is not replaced`, async () => {
    const server = makeServer();
    const A = phone();
    const B = phone();
    A.add('Lead from A', T(9, 0));
    B.add('Lead from B', T(9, 30));
    await B.sync(server);
    const putsBefore = server.puts;
    await assert.rejects(A.sync(server, { mergeRemote: () => { throw new Error('made-up read failure'); } }));
    assert.equal(server.puts, putsBefore);
    assert.deepEqual(await cloudNames(server), ['Lead from B']);
  });
}

test('sync worker: another phone uploads between my pull and my push, nothing is lost', { skip: NO_WORKER }, async () => {
  const server = realWorker();
  const A = phone();
  const B = phone();
  A.add('Early lead on A', T(9, 0));
  await A.sync(server);
  await B.sync(server);
  B.add('Lead from B', T(10, 0));
  A.add('Lead from A', T(10, 5)); // newer stamp than B's lead: the old stamp rule would let A's upload through
  // A pulls, then B completes a whole sync, then A's upload arrives.
  let raced = false;
  const racing = {
    fetchFn: async (url, init = {}) => {
      if (init.method === 'PUT' && !raced) {
        raced = true;
        await B.sync(server);
      }
      return server.fetchFn(url, init);
    }
  };
  assert.equal(await A.sync(racing), 'synced');
  const all = ['Early lead on A', 'Lead from A', 'Lead from B'];
  assert.deepEqual(await cloudNames(server), all, 'the cloud copy still holds the lead B uploaded in between');
  assert.deepEqual(A.names(), all);
  await B.sync(server);
  assert.deepEqual(B.names(), all);
});

test('sync worker: an upload based on an older cloud copy is refused; old app versions (no base) still work', { skip: NO_WORKER }, async () => {
  const server = realWorker();
  const put = (payload) => server.fetchFn(`${BASE}/v1/vault/${VAULT}`, { method: 'PUT', body: JSON.stringify({ ...payload, proof: PROOF }) });
  const first = await cloud.encryptJson({ n: 1 }, { key: KEY, salt: SALT, updatedAt: 100 });
  assert.equal((await put({ ...first, base: '' })).status, 200, 'new vault');
  const second = await cloud.encryptJson({ n: 2 }, { key: KEY, salt: SALT, updatedAt: 200 });
  assert.equal((await put({ ...second, base: first.iv })).status, 200, 'based on the stored copy');
  const stale = await cloud.encryptJson({ n: 3 }, { key: KEY, salt: SALT, updatedAt: 300 });
  const refused = await put({ ...stale, base: first.iv });
  assert.equal(refused.status, 409, 'based on a copy that was replaced since');
  assert.equal((await refused.json()).error, 'conflict');
  assert.equal((await put({ ...stale, base: '' })).status, 409, 'the app saw no cloud copy but one exists');
  assert.deepEqual(await cloudCopy(server), { n: 2 });
  // An app version from before this fix sends no base: the old rule applies unchanged.
  assert.equal((await put(stale)).status, 200);
  const older = await cloud.encryptJson({ n: 0 }, { key: KEY, salt: SALT, updatedAt: 50 });
  assert.equal((await put(older)).status, 409);
});

test('sync: the upload names the cloud copy it was merged from and never carries an older stamp', async () => {
  const remote = await cloud.encryptJson({ leads: [] }, { key: KEY, salt: SALT, updatedAt: 500 });
  const state = { leads: [{ id: 'l1', updatedAt: 400, createdAt: 400 }], events: [] };
  const merged = await cloud.buildPush(state, remote, { key: KEY, salt: SALT });
  assert.equal(merged.base, remote.iv);
  assert.equal(merged.updatedAt, 500);
  const fresh = await cloud.buildPush(state, null, { key: KEY, salt: SALT });
  assert.equal(fresh.base, '');
  assert.equal(fresh.updatedAt, 400);
});

test('sync: remoteHasNews is true only when the cloud copy holds a lead or history entry this phone lacks', () => {
  const lead = (id, updatedAt) => ({ id, name: id, createdAt: 1, lastContactedAt: 1, updatedAt });
  const local = { leads: [lead('a', 10)], events: [{ id: 'e1', leadId: 'a', at: 5 }] };
  assert.equal(merge.remoteHasNews(local, { leads: [lead('a', 10)], events: [{ id: 'e1', leadId: 'a', at: 5 }] }), false);
  assert.equal(merge.remoteHasNews(local, { leads: [lead('a', 9)], events: [] }), false, 'older edit is not news');
  assert.equal(merge.remoteHasNews(local, { leads: [lead('a', 11)], events: [] }), true, 'newer edit');
  assert.equal(merge.remoteHasNews(local, { leads: [lead('a', 10), lead('b', 1)], events: [] }), true, 'new lead');
  assert.equal(merge.remoteHasNews(local, { leads: [], events: [{ id: 'e2', leadId: 'a', at: 6 }] }), true, 'new history entry');
  assert.equal(merge.remoteHasNews(local, null), false);
});

test('sync: app.js runs its cloud sync through syncVault (no last-sync-time shortcut)', () => {
  const app = fs.readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  assert.match(app, /await syncVault\(\{/);
  assert.doesNotMatch(app, /resolveConflict\(cloud\.lastSyncAt/);
});
