// The two switches of the shared Pro check for this app. BOTH SHIP EMPTY.
// While either is empty the app behaves exactly as it did before the check existed: it asks no server about Pro,
// and the reviewer code and Play Billing work as they always have.
// The owner fills them in when this app is switched over (see docs/reviews/duet-2026-12/PRO-CHECK-PROGRESS.md):
//   PRO_CHECK_PUBLIC_KEY  the public key printed by projects/pro-check/tools/keygen.mjs (not a secret)
//   PRO_CHECK_URL         the full address of the check, ending in /v1/pro/check
export const PRO_CHECK_PUBLIC_KEY = '';
export const PRO_CHECK_URL = '';
export const PRO_CHECK_APP = 'followup';
export const PRO_CHECK_STORAGE_KEY = 'fub.procheck.v1';
