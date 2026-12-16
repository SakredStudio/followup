// Kal Pakka version shown to the seller and put in feedback e-mails (product polish 2026-11-26).
// APP_VERSION matches the "Kal Pakka v3.0" Settings footer; APP_BUILD matches the service worker
// cache name in sw.js (followup-buddy-v<APP_BUILD>). Bump APP_BUILD together with CACHE_NAME
// on every deploy (tests/nudges.test.mjs checks they agree).

export const APP_VERSION = '3.0';
export const APP_BUILD = 22;
export const VERSION_LABEL = `${APP_VERSION} (build ${APP_BUILD})`;
export const FEEDBACK_EMAIL = 'sakredfamily@gmail.com'; // same address as privacy.html

/** mailto: link for "Send feedback", subject "Kal Pakka feedback <version>". */
export function feedbackMailto(email = FEEDBACK_EMAIL, label = VERSION_LABEL) {
  return `mailto:${email}?subject=${encodeURIComponent(`Kal Pakka feedback ${label}`)}`;
}
