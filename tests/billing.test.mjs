import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlayBillingAvailable, getProPrices, activeProPlan, hasProPurchase, buyPro, acknowledgeOwned, PRO_SKUS, PRO_PRICE_FALLBACK, PLAY_PACKAGE } from '../lib/billing.js';

function fakeServer(answer = { ok: true }) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: answer.ok, json: async () => answer }; };
  return { calls, fetchImpl };
}
function memStorage() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; }

function fakeWindow({ purchases = [], showResult = 'ok' } = {}) {
  const completed = [];
  const prices = { [PRO_SKUS.monthly]: '149.00', [PRO_SKUS.yearly]: '999.00' };
  const svc = {
    getDetails: async (ids) => ids.map((itemId) => ({ itemId, price: { currency: 'INR', value: prices[itemId] } })),
    listPurchases: async () => purchases
  };
  class PaymentRequest {
    constructor(methods) { this.sku = methods[0].data.sku; }
    async show() {
      if (showResult === 'abort') { const e = new Error('user closed'); e.name = 'AbortError'; throw e; }
      return { details: { purchaseToken: 'tok_' + this.sku }, complete: async (r) => { completed.push(r); } };
    }
  }
  return { win: { getDigitalGoodsService: async () => svc, PaymentRequest }, completed };
}

test('billing: unavailable outside the Play TWA (no window / no bridge)', async () => {
  assert.equal(await isPlayBillingAvailable(null), false);
  assert.equal(await isPlayBillingAvailable({}), false);
  assert.deepEqual(await getProPrices({}), PRO_PRICE_FALLBACK);
  assert.equal(await activeProPlan({}), null);
  assert.equal(await hasProPurchase({}), false);
  await assert.rejects(buyPro('monthly', {}), (e) => e.code === 'unavailable');
  await assert.rejects(buyPro('weekly', {}), (e) => e.code === 'bad_plan');
});

test('billing: both plan prices from Play; yearly subscription restores; buy acknowledges', async () => {
  const { win, completed } = fakeWindow({ purchases: [{ itemId: PRO_SKUS.yearly, purchaseToken: 'x' }] });
  assert.equal(await isPlayBillingAvailable(win), true);
  assert.deepEqual(await getProPrices(win), { monthly: '₹149', yearly: '₹999' });
  assert.equal(await activeProPlan(win), 'yearly');
  assert.equal(await hasProPurchase(win), true);
  const server = fakeServer();
  assert.equal(await buyPro('monthly', win, { fetchImpl: server.fetchImpl, storage: memStorage() }), true);
  assert.deepEqual(completed, ['success']);
  assert.deepEqual(server.calls[0].body, { pkg: PLAY_PACKAGE, sku: PRO_SKUS.monthly, token: 'tok_' + PRO_SKUS.monthly });
});

test('billing: owned subscriptions are confirmed once, with their own plan id', async () => {
  const { win } = fakeWindow({ purchases: [{ itemId: PRO_SKUS.yearly, purchaseToken: 'tokY' }] });
  const storage = memStorage();
  const server = fakeServer();
  assert.equal(await acknowledgeOwned(win, { fetchImpl: server.fetchImpl, storage }), 1);
  assert.deepEqual(server.calls[0].body, { pkg: PLAY_PACKAGE, sku: PRO_SKUS.yearly, token: 'tokY' });
  assert.equal(await acknowledgeOwned(win, { fetchImpl: server.fetchImpl, storage }), 0);
  assert.equal(server.calls.length, 1);
});

test('billing: user cancel surfaces as code "cancelled"', async () => {
  const { win } = fakeWindow({ showResult: 'abort' });
  await assert.rejects(buyPro('yearly', win), (e) => e.code === 'cancelled');
});

// Review fix (2026-12-18): a Restore purchase clears the shared Pro check's hold, as a new purchase does.
// Otherwise a restored payer stays held when syncProCheck is already busy (it returns at once then).
test('restore purchase clears proHold in the same patch that gives Pro, like the buy path', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const start = src.indexOf("root.querySelector('#btn-restore-pro')");
  assert.ok(start > 0);
  const handler = src.slice(start, src.indexOf('syncProCheck(', start));
  assert.match(handler, /updateSettings\(appState, \{ isPro: true, proPlan: plan, proHold: '' \}\)/);
  const buy = src.slice(src.indexOf('await buyPro(plan)'));
  assert.match(buy.slice(0, 400), /updateSettings\(appState, \{ isPro: true, proPlan: plan, proHold: '' \}\)/);
});
