// The backup server must refuse uploads with no proof of purchase, keep its write limits in the
// database (so they survive a restart) and cap the upload size (review finding "followup A3").
// The worker runs here against a real SQLite database built from worker/schema.sql plus every file in
// worker/migrations, so the SQL itself is tested. Made-up data only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as cloud from '../lib/cloud.js';
import * as billing from '../lib/billing.js';

// The worker lives outside app/ (monorepo only); the deploy mirror ships app/ alone, so skip there.
const WORKER_DIR = fileURLToPath(new URL('../../worker/', import.meta.url));
const WORKER_URL = pathToFileURL(path.join(WORKER_DIR, 'src/index.js')).href;
const worker = fs.existsSync(path.join(WORKER_DIR, 'src/index.js')) ? await import(WORKER_URL) : null;
let sqlite = null;
try {
  sqlite = await import('node:sqlite');
} catch {
  sqlite = null;
}
const SKIP = !worker ? 'worker source not present (deploy mirror)' : !sqlite ? 'node:sqlite is not available in this Node version' : false;

const BASE = 'https://vault.example.workers.dev';
const ID = (n) => String(n).padStart(32, '0');
const PROOF = { sku: 'fub_pro_yearly', token: 'made-up-purchase-token-0123456789' };
const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const HOUR = 3600000;
const DAY = 86400000;
const payload = (updatedAt = 100, extra = { proof: PROOF }) => ({ salt: 'c2FsdA==', iv: 'aXY=', data: 'ZGF0YQ==', updatedAt, ...extra });

/** D1 look-alike on a real SQLite file in memory: schema.sql, then every migration in order. */
function sqliteD1() {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(WORKER_DIR, 'schema.sql'), 'utf8'));
  const dir = path.join(WORKER_DIR, 'migrations');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const log = [];
  return {
    db,
    log, // one entry per statement the worker ran
    prepare(sql) {
      return {
        bind(...args) {
          const st = db.prepare(sql);
          return {
            async first() {
              log.push(sql);
              return st.get(...args) ?? null;
            },
            async run() {
              log.push(sql);
              st.run(...args);
              return { success: true };
            }
          };
        }
      };
    }
  };
}

/** One request to the worker. A fresh memory store each time = the worker's memory was just wiped. */
function makeServer(envExtra = {}, handler = worker && worker.handleRequest) {
  const DB = sqliteD1();
  const s = {
    DB,
    env: { DB, ...envExtra },
    now: T0,
    call(method, id, body, { ip = '192.0.2.10', headers = {}, handle = handler } = {}) {
      const init = { method, headers: { 'CF-Connecting-IP': ip, ...headers } };
      if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
      return handle(new Request(`${BASE}/v1/vault/${id}`, init), s.env, { now: s.now, store: new Map() });
    },
    count: (table) => DB.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
  };
  return s;
}

test('vault: an upload with no proof of purchase is refused and costs no database call', { skip: SKIP }, async () => {
  const s = makeServer();
  const none = await s.call('PUT', ID(1), payload(100, {}));
  assert.equal(none.status, 403);
  assert.equal((await none.json()).error, 'proof_required');
  for (const bad of [{ sku: 'some_other_product', token: PROOF.token }, { sku: PROOF.sku, token: 'short' }, { sku: PROOF.sku, token: `${PROOF.token} with spaces` }, { sku: PROOF.sku }, 'yes']) {
    assert.equal((await s.call('PUT', ID(1), payload(100, { proof: bad }))).status, 403);
  }
  assert.equal(s.count('vaults'), 0);
  assert.equal(s.DB.log.length, 0, 'refused before any database call');

  // With a proof the upload is stored, and the proof itself is not kept anywhere.
  const ok = await s.call('PUT', ID(1), payload(100));
  assert.equal(ok.status, 200);
  const stored = s.DB.db.prepare('SELECT blob FROM vaults WHERE id = ?').get(ID(1)).blob;
  assert.deepEqual(Object.keys(JSON.parse(stored)).sort(), ['data', 'iv', 'salt', 'updatedAt']);
  assert.ok(!JSON.stringify(s.DB.db.prepare('SELECT * FROM vaults').all()).includes(PROOF.token));
  assert.ok(!JSON.stringify(s.DB.db.prepare('SELECT * FROM rate_limits').all()).includes(PROOF.token));

  // Reading and deleting your own backup never needs a proof (for example after the subscription ended).
  const got = await s.call('GET', ID(1));
  assert.equal(got.status, 200);
  assert.equal((await got.json()).data, 'ZGF0YQ==');
  assert.equal((await s.call('DELETE', ID(1))).status, 200);
  assert.equal(s.count('vaults'), 0);
});

test('vault: REQUIRE_PROOF "0" switches the proof check off; it is on when nothing is set', { skip: SKIP }, async () => {
  assert.equal((await makeServer().call('PUT', ID(1), payload(100, {}))).status, 403);
  assert.equal((await makeServer({ REQUIRE_PROOF: '1' }).call('PUT', ID(1), payload(100, {}))).status, 403);
  assert.equal((await makeServer({ REQUIRE_PROOF: '0' }).call('PUT', ID(1), payload(100, {}))).status, 200);
});

test('vault: the write limit is kept in the database and survives a worker restart', { skip: SKIP }, async () => {
  const s = makeServer({ WRITES_PER_HOUR: '3' });
  for (let i = 1; i <= 3; i += 1) assert.equal((await s.call('PUT', ID(1), payload(100 + i))).status, 200, `upload ${i}`);
  // "Restart": load the worker file again, so everything it kept in memory is gone. Same database.
  const restarted = await import(`${WORKER_URL}?restarted=1`);
  const refused = await s.call('PUT', ID(1), payload(200), { handle: restarted.handleRequest });
  assert.equal(refused.status, 429);
  assert.equal((await refused.json()).error, 'rate_limited');
  assert.equal(refused.headers.get('Retry-After'), '3600', 'seconds left in this hour');
  assert.equal((await s.call('DELETE', ID(1), undefined, { handle: restarted.handleRequest })).status, 429, 'deletes are writes too');
  assert.equal(s.DB.db.prepare('SELECT count FROM rate_limits').get().count, 3, 'a refused request writes nothing');
  assert.equal(s.count('vaults'), 1);
  // Reading is not a write; another address has its own count; the next hour starts again.
  assert.equal((await s.call('GET', ID(1))).status, 200);
  assert.equal((await s.call('PUT', ID(1), payload(201), { ip: '192.0.2.99' })).status, 200);
  s.now = T0 + HOUR;
  assert.equal((await s.call('PUT', ID(1), payload(202))).status, 200);
  // The table holds a one-way mark of the address, not the address.
  assert.ok(!JSON.stringify(s.DB.db.prepare('SELECT * FROM rate_limits').all()).includes('192.0.2'));
});

test('vault: one address can create only a few new vaults a day; existing vaults keep working', { skip: SKIP }, async () => {
  const s = makeServer({ NEW_VAULTS_PER_DAY: '2' });
  assert.equal((await s.call('PUT', ID(1), payload())).status, 200);
  assert.equal((await s.call('PUT', ID(2), payload())).status, 200);
  const third = await s.call('PUT', ID(3), payload());
  assert.equal(third.status, 429);
  assert.equal(s.count('vaults'), 2);
  assert.equal((await s.call('PUT', ID(1), payload(101))).status, 200, 'an existing vault still accepts uploads');
  assert.equal((await s.call('PUT', ID(3), payload(), { ip: '198.51.100.7' })).status, 200, 'another address');
  s.now = T0 + DAY;
  assert.equal((await s.call('PUT', ID(4), payload())).status, 200, 'the next day');
});

test('vault: IPv6 callers are counted by their /64 network', { skip: SKIP }, async () => {
  assert.equal(worker.addressKey('192.0.2.10'), '192.0.2.10');
  assert.equal(worker.addressKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(worker.addressKey('2001:0db8:0001:0002::1'), '2001:db8:1:2::/64');
  assert.equal(worker.addressKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(worker.addressKey('::1'), '0:0:0:0::/64');
  assert.equal(worker.addressKey('::ffff:192.0.2.10'), '192.0.2.10');
  const s = makeServer({ WRITES_PER_HOUR: '2' });
  assert.equal((await s.call('PUT', ID(1), payload(1), { ip: '2001:db8:1:2::1' })).status, 200);
  assert.equal((await s.call('PUT', ID(1), payload(2), { ip: '2001:db8:1:2::2' })).status, 200);
  assert.equal((await s.call('PUT', ID(1), payload(3), { ip: '2001:db8:1:2:ffff::3' })).status, 429, 'same /64');
  assert.equal((await s.call('PUT', ID(1), payload(3), { ip: '2001:db8:1:3::1' })).status, 200, 'another /64');
});

test('vault: database calls per request stay low', { skip: SKIP }, async () => {
  const s = makeServer({ WRITES_PER_HOUR: '3' });
  const cost = async (fn) => {
    s.DB.log.length = 0;
    await fn();
    return s.DB.log.map((sql) => sql.split(' ')[0] + (sql.includes('rate_limits') ? ' rate_limits' : ' vaults'));
  };
  assert.deepEqual(await cost(() => s.call('PUT', ID(1), payload(1))), ['INSERT rate_limits', 'SELECT vaults', 'INSERT rate_limits', 'DELETE rate_limits', 'INSERT vaults'], 'new vault: 3 rows written, old address marks removed');
  assert.deepEqual(await cost(() => s.call('PUT', ID(1), payload(2))), ['INSERT rate_limits', 'SELECT vaults', 'INSERT vaults'], 'later uploads: 2 rows written');
  assert.deepEqual(await cost(() => s.call('GET', ID(1))), ['SELECT vaults'], 'reading: no write');
  assert.deepEqual(await cost(() => s.call('PUT', ID(1), payload(3))), ['INSERT rate_limits', 'SELECT vaults', 'INSERT vaults']);
  assert.deepEqual(await cost(() => s.call('PUT', ID(1), payload(4))), ['INSERT rate_limits'], 'over the limit: one statement, nothing written');
  assert.deepEqual(await cost(() => s.call('PUT', ID(1), payload(5, {}))), [], 'no proof: no database call');
});

test('vault: upload size is capped by the declared length and by the real length', { skip: SKIP }, async () => {
  const s = makeServer();
  const MAX = 1990000;
  assert.equal(cloud.MAX_BLOB_BYTES, MAX, 'the app uses the same cap as the worker');
  const bodyOf = (len) => {
    const empty = JSON.stringify(payload(100, { proof: PROOF, data: '' }));
    return JSON.stringify(payload(100, { proof: PROOF, data: 'A'.repeat(len - empty.length) }));
  };
  // Declared length over the cap: refused before the body is read.
  let pulled = 0;
  const stream = new ReadableStream({
    pull(c) {
      pulled += 1;
      c.enqueue(new TextEncoder().encode('x'.repeat(1000)));
    }
  });
  const declared = await worker.handleRequest(
    new Request(`${BASE}/v1/vault/${ID(1)}`, { method: 'PUT', headers: { 'Content-Length': String(MAX + 1), 'CF-Connecting-IP': '192.0.2.10' }, body: stream, duplex: 'half' }),
    s.env,
    { now: T0, store: new Map() }
  );
  assert.equal(declared.status, 413);
  assert.equal((await declared.json()).max, MAX);
  assert.ok(pulled <= 1, 'the body was not read');
  // No declared length (or a wrong one): the real length decides, and reading stops at the cap.
  const over = await s.call('PUT', ID(1), bodyOf(MAX + 1));
  assert.equal(over.status, 413);
  const lying = await s.call('PUT', ID(1), bodyOf(MAX + 1), { headers: { 'Content-Length': '10' } });
  assert.equal(lying.status, 413);
  let endless = 0;
  const never = new ReadableStream({
    pull(c) {
      endless += 1;
      c.enqueue(new Uint8Array(65536));
    }
  });
  const flood = await worker.handleRequest(new Request(`${BASE}/v1/vault/${ID(1)}`, { method: 'PUT', headers: { 'CF-Connecting-IP': '192.0.2.10' }, body: never, duplex: 'half' }), s.env, { now: T0, store: new Map() });
  assert.equal(flood.status, 413);
  assert.ok(endless * 65536 < MAX + 4 * 65536, 'stopped reading right after the cap');
  assert.equal(s.DB.log.length, 0, 'too-large uploads cost no database call');
  // Exactly at the cap is accepted, and the stored row is under D1's 2,000,000-byte row limit.
  const atCap = await s.call('PUT', ID(1), bodyOf(MAX));
  assert.equal(atCap.status, 200);
  assert.ok(s.DB.db.prepare('SELECT size FROM vaults WHERE id = ?').get(ID(1)).size < 2000000 - 1000);
});

test('vault: the proof check slot. With the PLAY_ACK binding only a confirmed purchase may upload', { skip: SKIP }, async () => {
  const calls = [];
  let answer = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  const PLAY_ACK = {
    fetch: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return answer();
    }
  };
  const s = makeServer({ PLAY_ACK });
  assert.equal((await s.call('PUT', ID(1), payload(1))).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/v1/play/ack');
  assert.deepEqual(calls[0].body, { pkg: 'com.sakredstudio.followupbuddy', sku: PROOF.sku, token: PROOF.token });
  // A yes is remembered for six hours (in memory), so the route is not asked on every upload.
  assert.equal((await s.call('PUT', ID(1), payload(2))).status, 200);
  assert.equal(calls.length, 1);
  s.now = T0 + 7 * HOUR;
  assert.equal((await s.call('PUT', ID(1), payload(3))).status, 200);
  assert.equal(calls.length, 2);
  // A no refuses the upload; a route that is down refuses with "try again", never accepts.
  const other = { sku: 'fub_pro_monthly', token: 'another-made-up-purchase-token-000' };
  answer = () => new Response(JSON.stringify({ ok: false }), { status: 200 });
  const no = await s.call('PUT', ID(1), payload(4, { proof: other }));
  assert.equal(no.status, 403);
  assert.equal((await no.json()).error, 'proof_invalid');
  answer = () => new Response('oops', { status: 500 });
  assert.equal((await s.call('PUT', ID(1), payload(5, { proof: other }))).status, 503);
  answer = () => {
    throw new Error('made-up network failure');
  };
  assert.equal((await s.call('PUT', ID(1), payload(6, { proof: other }))).status, 503);
  assert.equal(JSON.parse(s.DB.db.prepare('SELECT blob FROM vaults WHERE id = ?').get(ID(1)).blob).updatedAt, 3, 'nothing stored after the refusals');
  // Without the binding (today's setup) a well-shaped proof passes: it is not checked with Google.
  assert.equal(await worker.verifyProof(other, {}), 'ok');
});

test('vault: the migration can be applied twice and schema.sql still works with it', { skip: SKIP }, () => {
  const { db } = sqliteD1();
  const dir = path.join(WORKER_DIR, 'migrations');
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name), ['rate_limits', 'vaults']);
});

// ---- the app side (runs in the deploy mirror too) ----

test('app: the proof of purchase is the active Pro subscription from Play, or nothing', async () => {
  const win = (purchases) => ({ getDigitalGoodsService: async () => ({ listPurchases: async () => purchases }) });
  assert.deepEqual(await billing.ownedProProof(win([{ itemId: 'something_else', purchaseToken: 'made-up-other-token' }, { itemId: 'fub_pro_monthly', purchaseToken: 'made-up-token-monthly' }])), {
    sku: 'fub_pro_monthly',
    token: 'made-up-token-monthly'
  });
  assert.equal(await billing.ownedProProof(win([])), null, 'no subscription');
  assert.equal(await billing.ownedProProof(win('not a list')), null);
  assert.equal(await billing.ownedProProof({}), null, 'not in the Play app');
  assert.equal(await billing.ownedProProof({ getDigitalGoodsService: async () => ({ listPurchases: async () => { throw new Error('made-up failure'); } }) }), null);
});

test('app: uploads carry the proof; refusals for "no proof" and "too large" are told apart', async () => {
  const key = await cloud.deriveKey('made-up passphrase', new Uint8Array(16), 1000);
  const withProof = await cloud.buildPush({ leads: [] }, null, { key, salt: new Uint8Array(16), proof: PROOF });
  assert.deepEqual(withProof.proof, PROOF);
  const without = await cloud.buildPush({ leads: [] }, null, { key, salt: new Uint8Array(16) });
  assert.equal('proof' in without, false);

  // syncVault hands the proof to the upload.
  const sent = [];
  const fetchFn = async (url, init = {}) => {
    if ((init.method || 'GET') === 'GET') return new Response('{}', { status: 404 });
    sent.push(JSON.parse(init.body));
    return new Response('{"ok":true}', { status: 200 });
  };
  await cloud.syncVault({ vaultId: ID(1), key, salt: cloud.bytesToBase64(new Uint8Array(16)), proof: PROOF, getState: () => ({ leads: [] }), mergeRemote: () => {}, base: BASE, fetchFn });
  assert.deepEqual(sent[0].proof, PROOF);

  const answer = (status) => ({ base: BASE, fetchFn: async () => new Response('{}', { status }) });
  await assert.rejects(cloud.pushVault(ID(1), withProof, answer(403)), (e) => e.code === 'PROOF_REQUIRED');
  await assert.rejects(cloud.pushVault(ID(1), withProof, answer(413)), (e) => e.code === 'TOO_LARGE');
  await assert.rejects(cloud.pushVault(ID(1), withProof, answer(429)), (e) => e.code === 'RATE_LIMITED');
  await assert.rejects(cloud.pushVault(ID(1), { ...withProof, data: 'A'.repeat(1990001) }, answer(200)), (e) => e.code === 'TOO_LARGE');
});

test('app: app.js sends the proof with every upload once SEND_PROOF is on; the switch is off for now', () => {
  const app = fs.readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  assert.match(app, /const proof = SEND_PROOF \? await ownedProProof\(\) : null;[^\n]*\n\s*await pushVault\(/, 'cloudPush (new vault, restore)');
  assert.match(app, /await syncVault\(\{[^}]*proof: SEND_PROOF \? await ownedProProof\(\) : null/, 'cloudSync');
  // Off until the privacy page says the purchase token goes to the backup server.
  assert.equal(cloud.SEND_PROOF, false);
  // The worker folder is not in the deploy mirror (app/ alone), so its settings file is only read where it exists.
  if (worker) {
    const toml = fs.readFileSync(fileURLToPath(new URL('../../worker/wrangler.toml', import.meta.url)), 'utf8');
    assert.match(toml, /^REQUIRE_PROOF = "0"$/m);
  }
});

test('address mark: a secret salt changes the mark, so a known address cannot be looked up without it', async () => {
  const { mark } = await import('../../worker/src/index.js').catch(() => ({}));
  if (!mark) return; // the published app-only copy has no worker folder
  const plain = await mark('203.0.113.7');
  assert.equal(plain, await mark('203.0.113.7', ''), 'no salt keeps the old mark');
  const salted = await mark('203.0.113.7', 'example-salt');
  assert.notEqual(salted, plain);
  assert.equal(salted, await mark('203.0.113.7', 'example-salt'), 'same salt, same mark');
  assert.match(salted, /^[0-9a-f]{32}$/);
});
