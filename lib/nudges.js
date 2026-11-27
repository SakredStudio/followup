// Kal Pakka: the one rating card and the one "what's new" line (product polish 2026-11-26).
// Rating card copied from Chanda / Bonrapi (chanda-collector/app/lib/nudges.js, kilat/app/lib/nudges.js):
//   inside the Play-installed app only, after the seller has sent real follow-ups over a week,
//   show one plain card with a "Rate on Google Play" link. Never a "do you like it?" question first,
//   never a reward for rating (Play policy). "Later" hides it for 30 days; rating hides it for good.
// Sample leads (lib/seed.js ids lead_1 .. lead_14) never count. Pure functions; `now` is injectable.

export const RATE_MIN_FOLLOWUPS = 5;
export const RATE_MIN_DAYS = 7;
export const RATE_SNOOZE_DAYS = 30;

// The web build this "what's new" line was written for. Bump it (and the text in
// i18n whats_new_text) only when there is a new user-visible change to announce;
// a deploy that only bumps the cache does not show the line again.
export const WHATS_NEW_BUILD = 9;

const DAY_MS = 24 * 3600 * 1000;

/** Sample leads from lib/seed.js use plain ids lead_1 .. lead_14; real ones are lead_<time>_<rand>. */
export function isSampleLeadId(id) {
  return /^lead_\d+$/.test(String(id || ''));
}

/** Whole days from a timestamp (ms number or ISO string) to `now` (null when unparseable). */
export function daysSince(at, now = new Date()) {
  const t = typeof at === 'number' ? at : Date.parse(String(at || ''));
  if (!Number.isFinite(t)) return null;
  return Math.floor((now.getTime() - t) / DAY_MS);
}

/** Real (non-sample) follow-ups sent ('contacted' events), and when the first one was sent (ms). */
export function followUpStats(state) {
  let done = 0;
  let firstAt = null;
  for (const e of Array.isArray(state?.events) ? state.events : []) {
    if (!e || e.kind !== 'contacted' || isSampleLeadId(e.leadId)) continue;
    const at = Number(e.at);
    if (!Number.isFinite(at)) continue;
    done += 1;
    if (firstAt === null || at < firstAt) firstAt = at;
  }
  return { done, firstAt };
}

export function rateNudgeDue(state, now = new Date(), { inPlayApp = false } = {}) {
  if (!inPlayApp) return false;
  const n = state?.settings?.nudges || {};
  if (n.rate === 'done') return false;
  const snoozed = daysSince(n.rateSnoozedAt, now);
  if (snoozed !== null && snoozed < RATE_SNOOZE_DAYS) return false;
  const { done, firstAt } = followUpStats(state);
  if (done < RATE_MIN_FOLLOWUPS) return false;
  const used = daysSince(firstAt, now);
  return used !== null && used >= RATE_MIN_DAYS;
}

/**
 * Show the "what's new" line? Only to sellers who were already using the app (onboarded) and have
 * not dismissed this build's line. New users get whatsNewSeen set on their first run (see
 * firstRunSettingsPatch), so they never see it.
 */
export function whatsNewDue(settings, build = WHATS_NEW_BUILD) {
  if (!settings || !settings.hasOnboarded) return false;
  const seen = Number(settings.whatsNewSeen);
  return !(Number.isFinite(seen) && seen >= build);
}

/** Settings patch for a first run (not onboarded when the app opened): nothing is "new" yet. */
export function firstRunSettingsPatch(settings, build = WHATS_NEW_BUILD) {
  if (settings && settings.hasOnboarded) return null;
  return { whatsNewSeen: build };
}
