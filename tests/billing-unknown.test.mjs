// A subscriber keeps Pro when Google Play fails to answer; Pro is only cleared on a real "no subscription"
// (review 2026-12, followup B5). Fake billing service, made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeProPlan, hasProPurchase, subscriptionPatch, PRO_SKUS } from '../lib/billing.js';

function fakeWindow(listPurchases) {
  const svc = { getDetails: async (ids) => ids.map((itemId) => ({ itemId, price: { currency: 'INR', value: '1.00' } })), listPurchases };
  return { getDigitalGoodsService: async () => svc, PaymentRequest: class {} };
}

const SUBSCRIBER = { isPro: true, proPlan: 'yearly' };

test('billing: when listPurchases throws, the answer is "could not ask" and Pro stays on', async () => {
  const win = fakeWindow(async () => { throw new Error('Play did not answer'); });
  const plan = await activeProPlan(win);
  assert.equal(plan, undefined);
  assert.equal(subscriptionPatch(SUBSCRIBER, plan), null, 'nothing is changed for a subscriber');
  assert.equal(subscriptionPatch({ isPro: false }, plan), null, 'and nothing is granted to a free user');
  assert.equal(await hasProPurchase(win), false);
});

test('billing: when listPurchases returns something that is not a list, Pro stays on', async () => {
  const plan = await activeProPlan(fakeWindow(async () => null));
  assert.equal(plan, undefined);
  assert.equal(subscriptionPatch(SUBSCRIBER, plan), null);
});

test('billing: a real "no subscription" still clears Pro, and an active one still grants it', async () => {
  const none = await activeProPlan(fakeWindow(async () => []));
  assert.equal(none, null);
  assert.deepEqual(subscriptionPatch(SUBSCRIBER, none), { isPro: false, proPlan: null });

  const monthly = await activeProPlan(fakeWindow(async () => [{ itemId: PRO_SKUS.monthly, purchaseToken: 'made-up-token' }]));
  assert.equal(monthly, 'monthly');
  assert.deepEqual(subscriptionPatch({ isPro: false }, monthly), { isPro: true, proPlan: 'monthly' });
  assert.equal(subscriptionPatch(SUBSCRIBER, 'yearly'), null);
});
