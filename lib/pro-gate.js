// FollowUp's glue for the shared Pro check (lib/pro-check.js). Pure: no DOM.
//
// The check never GIVES Pro here. Play Billing still sets `settings.isPro` exactly as before, and the reviewer
// code still sets `settings.reviewerAccess`. All the check may do is set `settings.proHold`, which holds the
// subscription's Pro back, and only for a correctly signed "no" ('off') or a confirmed answer that ran out more
// than 14 days ago ('paused'). No answer changes nothing. While PRO_CHECK_PUBLIC_KEY is empty nothing here asks
// a server or stores anything.
import { createProCheck, holdsBack } from './pro-check.js';
import { PRO_CHECK_PUBLIC_KEY, PRO_CHECK_URL, PRO_CHECK_APP, PRO_CHECK_STORAGE_KEY } from './pro-check-config.js';

const heldAs = (settings) => (settings && (settings.proHold === 'off' || settings.proHold === 'paused') ? settings.proHold : '');

/** The settings patch that makes `proHold` follow a verdict, or null when nothing changes. */
export function proHoldPatch(settings, verdict) {
  const want = holdsBack(verdict) ? verdict : '';
  return want === heldAs(settings) ? null : { proHold: want };
}

/** True when this build has the shared check switched on (both constants filled in). */
export function proCheckSwitchedOn(deps = {}) {
  return Boolean((deps.publicKey ?? PRO_CHECK_PUBLIC_KEY) && (deps.url ?? PRO_CHECK_URL));
}

/**
 * Call when the app starts, each time it comes back to the front, and (with force) right after a purchase or a
 * restore. `proof` is billing's ownedProProof() result ({ sku, token }) or null. `onChange(patch, verdict)` is
 * called only when `proHold` has to change. Resolves to { verdict, asked, fresh }; verdict 'grace' means "show
 * the quiet line". Never throws, never calls a server while the check is switched off.
 * `midScreen: true` is for the call right after a purchase or a restore, while a screen is in use: it asks the
 * server at once and may give Pro back, but it never starts holding Pro back (that waits for the next start).
 */
export async function proCheckOnFront({ proof = null, force = false, midScreen = false, getSettings, onChange = null, deps = {} } = {}) {
  const follow = (verdict) => {
    const patch = proHoldPatch(getSettings ? getSettings() : null, verdict);
    if (!patch || (midScreen && patch.proHold)) return;
    if (onChange) onChange(patch, verdict);
  };
  try {
    const check = createProCheck({
      app: PRO_CHECK_APP,
      publicKey: deps.publicKey ?? PRO_CHECK_PUBLIC_KEY,
      url: deps.url ?? PRO_CHECK_URL,
      storageKey: PRO_CHECK_STORAGE_KEY,
      storage: deps.storage,
      fetchImpl: deps.fetchImpl,
      now: deps.now
    });
    if (!check.enabled) {
      follow('as-is'); // a hold left by a build that had the check on is let go; nothing else happens
      return { verdict: 'as-is', asked: false, fresh: null };
    }
    // FollowUp's Pro rests on a Play subscription. With no token to show right now, only a stored Play yes counts.
    const claim = { kind: 'play', proof: proof && proof.token ? { sku: String(proof.sku || ''), token: String(proof.token) } : null };
    return await check.onFront(claim, { force: force || midScreen, apply: follow });
  } catch {
    return { verdict: 'as-is', asked: false, fresh: null };
  }
}
