import { acknowledgeWithServer, acknowledgeOwnedPurchases, rememberAcknowledged } from './play-ack.js';

// Google Play Billing for Kal Pakka Pro, via the Digital Goods API + Payment Request.
// Only works inside the Play-installed TWA (androidbrowserhelper billing bridge); everywhere else
// every function reports "unavailable" and the app sells nothing (Play policy: no external paywall).
// Pro is an auto-renewing subscription with two plans (monthly / yearly); the entitlement is restored from
// listPurchases(), which lists only active (non-expired) subscriptions. complete('success') does NOT acknowledge
// the subscription: lib/play-ack.js does that through our server route (else Google refunds it after 3 days).

export const PLAY_BILLING_METHOD = 'https://play.google.com/billing';
export const PRO_SKUS = {
  monthly: 'fub_pro_monthly',
  yearly: 'fub_pro_yearly'
};
export const PRO_PRICE_FALLBACK = { monthly: '₹149', yearly: '₹999' };
export const PLAY_PACKAGE = 'com.sakredstudio.followupbuddy';
const ACK_KEY = 'fub.ackDone';

export class PurchaseError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function getWindow(w) {
  return w !== undefined ? w : typeof window !== 'undefined' ? window : null;
}

const serviceCache = new WeakMap();

async function service(w) {
  const win = getWindow(w);
  if (!win || typeof win.getDigitalGoodsService !== 'function') return null;
  if (serviceCache.has(win)) return serviceCache.get(win);
  let svc = null;
  try {
    svc = await win.getDigitalGoodsService(PLAY_BILLING_METHOD);
  } catch {
    svc = null;
  }
  if (svc) serviceCache.set(win, svc); // a miss is asked again next time
  return svc || null;
}

const canSell = new WeakSet();

/** True only when this build can really sell: Payment Request exists, the Play billing bridge answers AND Play
 *  returns at least one of our plans (a service object alone is not proof). A yes is remembered; a no is asked again. */
export async function isPlayBillingAvailable(w) {
  const win = getWindow(w);
  if (!win || typeof win.PaymentRequest !== 'function') return false;
  if (canSell.has(win)) return true;
  const svc = await service(w);
  if (!svc) return false;
  try {
    const skus = Object.values(PRO_SKUS);
    const details = await svc.getDetails(skus);
    const ok = Array.isArray(details) && details.some((x) => x && skus.includes(x.itemId));
    if (ok) canSell.add(win);
    return ok;
  } catch {
    return false;
  }
}

/** Confirm with Google every Pro subscription this account owns that this phone has not confirmed yet. */
export async function acknowledgeOwned(w, opts = {}) {
  return acknowledgeOwnedPurchases(await service(w), { ...opts, pkg: PLAY_PACKAGE, skus: Object.values(PRO_SKUS), storageKey: ACK_KEY });
}

/** Localised Play prices for both plans, or the fallbacks when unavailable. */
export async function getProPrices(w) {
  const svc = await service(w);
  if (!svc) return { ...PRO_PRICE_FALLBACK };
  try {
    const details = await svc.getDetails(Object.values(PRO_SKUS));
    const out = { ...PRO_PRICE_FALLBACK };
    for (const plan of Object.keys(PRO_SKUS)) {
      const d = Array.isArray(details) ? details.find((x) => x.itemId === PRO_SKUS[plan]) : null;
      if (d && d.price) out[plan] = formatPrice(d.price);
    }
    return out;
  } catch {
    return { ...PRO_PRICE_FALLBACK };
  }
}

export function formatPrice(price) {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: price.currency, maximumFractionDigits: 2 })
      .format(Number(price.value))
      .replace(/\.00$/, '');
  } catch {
    return `${price.currency} ${price.value}`;
  }
}

/**
 * Active Pro subscription on this Google account? Returns the plan name, null for a real "none", or
 * undefined when Play could not be asked (the call failed or gave no list). Only null may switch Pro off.
 */
export async function activeProPlan(w) {
  const svc = await service(w);
  if (!svc) return null;
  try {
    const list = await svc.listPurchases();
    if (!Array.isArray(list)) return undefined;
    for (const plan of Object.keys(PRO_SKUS)) {
      if (list.some((p) => p.itemId === PRO_SKUS[plan])) return plan;
    }
    return null;
  } catch {
    return undefined;
  }
}

/**
 * Proof of purchase for the backup server: the product id and Play purchase token of the active Pro
 * subscription, or null (not in the Play app, or no active subscription). Read from Play each time; never stored.
 */
export async function ownedProProof(w) {
  const svc = await service(w);
  if (!svc) return null;
  try {
    const list = await svc.listPurchases();
    const skus = Object.values(PRO_SKUS);
    const p = Array.isArray(list) ? list.find((x) => x && skus.includes(x.itemId) && x.purchaseToken) : null;
    return p ? { sku: p.itemId, token: String(p.purchaseToken) } : null;
  } catch {
    return null;
  }
}

/** Convenience boolean for callers that only need the entitlement. */
export async function hasProPurchase(w) {
  return Boolean(await activeProPlan(w));
}

/**
 * Settings patch that makes the stored subscription entitlement follow a listPurchases() result
 * (`plan` = 'monthly' | 'yearly' | null), or null when nothing changes. `plan` undefined means Play
 * could not be asked: nothing changes then, so one failed call cannot take Pro from a subscriber. It only ever carries
 * `isPro` / `proPlan`: the reviewer unlock (`settings.reviewerAccess`) is deliberately not part of it,
 * so "no active subscription" cannot switch reviewer access off.
 */
export function subscriptionPatch(settings, plan) {
  if (plan === undefined) return null;
  const isPro = plan !== null;
  if (isPro === Boolean(settings && settings.isPro)) return null;
  return { isPro, proPlan: isPro ? plan : null };
}

/** Subscribe to Pro inside the Play app. plan = 'monthly' | 'yearly'. */
export async function buyPro(plan, w, opts = {}) {
  const sku = PRO_SKUS[plan];
  if (!sku) throw new PurchaseError('bad_plan');
  const win = getWindow(w);
  if (!(await isPlayBillingAvailable(w))) throw new PurchaseError('unavailable');
  const request = new win.PaymentRequest(
    [{ supportedMethods: PLAY_BILLING_METHOD, data: { sku } }],
    // Play ignores this total and uses the Console price.
    { total: { label: sku, amount: { currency: 'INR', value: '0' } } }
  );
  let response;
  try {
    response = await request.show();
  } catch (e) {
    throw new PurchaseError(e && e.name === 'AbortError' ? 'cancelled' : 'show_failed', e && e.message);
  }
  const details = response.details || {};
  const token = details.purchaseToken || details.token;
  if (!token) {
    await response.complete('fail').catch(() => null);
    throw new PurchaseError('no_token');
  }
  // Confirm with Google through our server, then close the sheet. The buyer has paid, so Pro is granted either
  // way; an unconfirmed token is retried by acknowledgeOwned() on the next start.
  if (await acknowledgeWithServer(PLAY_PACKAGE, sku, token, opts)) rememberAcknowledged(ACK_KEY, [token], opts.storage);
  await response.complete('success');
  return true;
}

/** Deep link to Play's manage-subscriptions page for this app (Play policy: must be reachable). */
export const MANAGE_SUBSCRIPTIONS_URL =
  'https://play.google.com/store/account/subscriptions?package=com.sakredstudio.followupbuddy';
