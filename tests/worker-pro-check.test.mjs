// D11-4: the vault Worker's verifyProof slot, filled from the shared Pro check. Fake check only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { existsSync } from 'node:fs';
import { proofMark } from '../lib/pro-check.js';

// The Worker lives outside app/ (monorepo only); the published copy ships app/ alone, so skip there (D18).
const WORKER_URL = new URL('../../worker/src/index.js', import.meta.url);
const { verifyProof } = existsSync(WORKER_URL) ? await import(WORKER_URL.href) : {};
const SKIP = !verifyProof && 'worker source not present (deploy mirror)';

const PROOF = { sku: 'fub_pro_monthly', token: 'made-up-purchase-token-0000000000000000' };
async function setUp() {
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const sign = async (payload) => {
    const signed = JSON.stringify(payload);
    return { signed, sig: Buffer.from(await webcrypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url') };
  };
  const svc = { calls: [], answer: null };
  svc.fetch = async (url, init) => {
    const req = JSON.parse(init.body);
    svc.calls.push({ url: String(url), req });
    return typeof svc.answer === 'function' ? svc.answer(req) : svc.answer;
  };
  const payload = async (req, pro, over = {}) => ({ v: 1, app: req.app, kind: req.kind, mark: await proofMark(req.app, req.kind, req.proof), pro, paidUntil: null, trustUntil: pro ? 1900000000 : null, reason: pro ? 'active' : 'expired', at: 1797552000, ...over });
  return { publicKey, sign, svc, payload };
}

test('D11-4 golden rule (vault Worker): with no PRO_CHECK_PUBLIC_KEY the proof check is exactly as before', { skip: SKIP }, async () => {
  const { svc } = await setUp();
  assert.equal(await verifyProof(PROOF, {}, 1, new Map()), 'ok', 'no check configured: shape only, as today');
  assert.equal(await verifyProof(PROOF, { PRO_CHECK: svc }, 1, new Map()), 'ok', 'a binding without the public key changes nothing');
  assert.equal(await verifyProof(PROOF, { PRO_CHECK: svc, PRO_CHECK_PUBLIC_KEY: '' }, 1, new Map()), 'ok');
  assert.equal(svc.calls.length, 0);
});

test('D11-4 vault Worker: a signed yes passes and is remembered; a signed no is refused', { skip: SKIP }, async () => {
  const { publicKey, sign, svc, payload } = await setUp();
  const env = { PRO_CHECK: svc, PRO_CHECK_PUBLIC_KEY: publicKey };
  svc.answer = async (req) => Response.json(await sign(await payload(req, true)));
  const cache = new Map();
  assert.equal(await verifyProof(PROOF, env, 1000, cache), 'ok');
  assert.deepEqual(svc.calls[0].req, { app: 'followup', kind: 'play', proof: PROOF });
  assert.match(svc.calls[0].url, /\/v1\/pro\/check$/);
  assert.equal(await verifyProof(PROOF, env, 2000, cache), 'ok');
  assert.equal(svc.calls.length, 1, 'a yes is remembered for six hours');
  svc.answer = async (req) => Response.json(await sign(await payload(req, false)));
  assert.equal(await verifyProof(PROOF, env, 1000, new Map()), 'no');
});

test('D11-4 never a no (vault Worker): no answer, a bad signature or an answer for another purchase is "unknown"', { skip: SKIP }, async () => {
  const { publicKey, sign, svc, payload } = await setUp();
  const other = await setUp();
  const env = { PRO_CHECK: svc, PRO_CHECK_PUBLIC_KEY: publicKey };
  for (const answer of [
    async () => { throw new Error('down'); },
    async () => new Response('{}', { status: 503 }),
    async () => Response.json({ pro: null, reason: 'google_unreachable' }),
    async () => Response.json({ pro: false, reason: 'made_up' }),
    async (req) => Response.json(await other.sign(await payload(req, false))),
    async (req) => Response.json(await sign(await payload(req, false, { mark: 'another-purchase' }))),
    async (req) => Response.json(await sign(await payload(req, false, { app: 'hearthcamp' }))),
    async (req) => Response.json({ ...(await sign(await payload(req, false))), sig: 'AAAA' }),
  ]) {
    svc.answer = answer;
    assert.equal(await verifyProof(PROOF, env, 1000, new Map()), 'unknown');
  }
});

test('D11-4 vault Worker: the check can also be reached by address (PRO_CHECK_URL) when there is no binding', { skip: SKIP }, async () => {
  const { publicKey, sign, svc, payload } = await setUp();
  svc.answer = async (req) => Response.json(await sign(await payload(req, true)));
  const env = { PRO_CHECK_URL: 'https://pro-check.example.invalid/v1/pro/check', PRO_CHECK_PUBLIC_KEY: publicKey };
  assert.equal(await verifyProof(PROOF, env, 1000, new Map(), svc.fetch), 'ok');
  assert.equal(svc.calls[0].url, 'https://pro-check.example.invalid/v1/pro/check');
});
