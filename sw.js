// Cache-first shell: installed phones only pick up a new release when this name changes. BUMP ON EVERY DEPLOY.
const CACHE_NAME = 'followup-buddy-v29'; // v29 = 2026-12-21 D18: a version is saved offline only when every file matches its fingerprint (SHA256 below), the Pro card names only real Pro features, the unused morning summary switch is gone, Delete all data offers to delete the cloud copy first, a Do not contact mark on a lead (lib/store.js setDoNotContact), the install fetches every file fresh (cache: 'reload'), the suite passes in the published copy; v28 = 2026-12-18 after a saved list could not be read, Restore and Start empty keep this phone's Pro, and a lead shared in meanwhile is offered once the choice is made (lib/store.js ownSettingsAfterLoadFailure, app.js openSharedDraft); v27 = 2026-12-18 Today says so when cloud sync has failed 3 times in a row over an hour or more, until a sync works again (lib/cloud.js cloudAfterSync, syncWarningDue); v26 = 2026-12-18 every save that could not be written says so on screen, with its own line when the phone has no room left; the app still opens when the save at start fails (lib/store.js onSaveFailed, isStorageFull); v25 = 2026-12-18 a saved list that cannot be read is never saved over: the app shows a message with three choices instead of an empty list (lib/store.js loadFailure, app.js renderLoadFailedScreen); v24 = 2026-12-18 app.js loads again: a comma was missing in its import list from lib/cloud.js, so the page stayed blank (tests/app-loads.test.mjs); v23 =2026-12-18 the shared Pro check is built in but switched off (lib/pro-check.js, lib/pro-check-config.js with an empty key, lib/pro-gate.js); v22 = 2026-12-15 Delete cloud copy only forgets the vault after the server confirmed the delete (lib/cloud.js deleteVaultConfirmed); v21 = 2026-12-15 CSV export keeps cells that start with = + - @ as text, not formulas (lib/store.js csvCell); v20 = 2026-12-15 a failed Google Play call no longer switches Pro off for a subscriber (lib/billing.js activeProPlan, subscriptionPatch); v19 = 2026-12-15 a share-in is answered from the cached shell, so the shared text is not sent to the web host or kept as a cache entry (sw.js isShareNavigation); v18 = 2026-12-15 asks the browser to keep the saved list (lib/store.js requestPersistentStorage), Add Lead says so when a save failed; v17 = 2026-12-15 a saved list that cannot be read is copied to a second key before anything is saved, bad rows are skipped (lib/store.js loadState, migrate); v16 = 2026-12-15 Restore JSON backup asks before replacing the list and keeps this phone's cloud sync (lib/store.js importBackupJson); v15 = 2026-12-15 cloud upload cap 1.99 MB, uploads can carry a proof of purchase (lib/cloud.js SEND_PROOF, off); v14 = 2026-12-15 cloud sync always merges the cloud copy before uploading (lib/cloud.js syncVault); v12 = 2026-12-09 iPhone Add to Home Screen hint (ios-hint.js); v11 = 2026-11-30 Play purchases confirmed through our server (lib/play-ack.js); v10 = 2026-11-26 anonymous Pulse counts (pulse.js); v9 = rating card, feedback link, what's new line (lib/nudges.js, lib/version.js)

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './privacy.html',
  './styles.css',
  './app.js',
  './pulse.js',
  './ios-hint.js',
  './manifest.webmanifest',
  './i18n/en.json',
  './i18n/hi.json',
  './i18n/hinglish.json',
  './lib/i18n.js',
  './lib/billing.js',
  './lib/play-ack.js',
  './lib/reviewer.js',
  './lib/pro-check.js',
  './lib/pro-check-config.js',
  './lib/pro-gate.js',
  './lib/format.js',
  './lib/phone.js',
  './lib/seed.js',
  './lib/store.js',
  './lib/categorize.js',
  './lib/channels.js',
  './lib/notify.js',
  './lib/pipeline.js',
  './lib/stats.js',
  './lib/templates.js',
  './lib/share-target.js',
  './lib/snooze.js',
  './lib/festivals.js',
  './lib/catalogue.js',
  './lib/photos.js',
  './lib/cloud.js',
  './lib/merge.js',
  './lib/nudges.js',
  './lib/version.js',
  './fonts/fonts.css',
  './fonts/JetBrainsMono-400-latin.woff2',
  './fonts/JetBrainsMono-400-latin-ext.woff2',
  './fonts/JetBrainsMono-500-latin.woff2',
  './fonts/JetBrainsMono-500-latin-ext.woff2',
  './fonts/PlusJakartaSans-400-latin.woff2',
  './fonts/PlusJakartaSans-400-latin-ext.woff2',
  './fonts/PlusJakartaSans-500-latin.woff2',
  './fonts/PlusJakartaSans-500-latin-ext.woff2',
  './fonts/PlusJakartaSans-600-latin.woff2',
  './fonts/PlusJakartaSans-600-latin-ext.woff2',
  './fonts/PlusJakartaSans-700-latin.woff2',
  './fonts/PlusJakartaSans-700-latin-ext.woff2',
  './fonts/PlusJakartaSans-800-latin.woff2',
  './fonts/PlusJakartaSans-800-latin-ext.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

// Written by tests/stamp-sw.mjs. Run `node tests/stamp-sw.mjs` after any change to the app's files.
const SHA256 = {
  './': 'd957179851584783bea60687b5019620f4788b38e94d5b0a27a6059ebb22a11d',
  './index.html': 'd957179851584783bea60687b5019620f4788b38e94d5b0a27a6059ebb22a11d',
  './privacy.html': '3fe17dc058093a504193b6f38c15c41b79e8af9b269713951887d0e7c550319a',
  './styles.css': '0a17863603ac09bf29b5ff7fa942f9c50788deb5518484348dc061893072aa28',
  './app.js': '76de30d23e01b6a6075aa3636a68999cd27d44fa625bbcec7b14b28aea189eee',
  './pulse.js': '375c0ddab0c8baf30042822cf7f0205bf67bc4a0055ed51dcc0f3ecf933a98db',
  './ios-hint.js': '592498f323dc43b593927504cf613b802f9eee28e294443c725db93607188127',
  './manifest.webmanifest': '385da2245d16809a6f7f1a866c4f71bc857a85096b89f98d4b728935f1be8abb',
  './i18n/en.json': 'e1698ff35bd5de329e8f0e1ba7ed8f1a994484a2cf1311a707b2e777080ec7b8',
  './i18n/hi.json': '9d52482973f8d762b6b250000ba58ec49386fff9a3130f1b4e765febf62cf981',
  './i18n/hinglish.json': '9c07574e514989db8713d7d87826612eb27ef018f0bd401c19f0cad428d30d5f',
  './lib/i18n.js': '3bf62da61d23a181d2bb9e8b3ad46c581f7a3167c3d7a2bf036df57f9f05bf8f',
  './lib/billing.js': '8703e316b5de6a2d97014a8d9ccbec5948235968d3874c76694fab7bccdd2c50',
  './lib/play-ack.js': '0468a5399f519efa100c69398af8787ad8b665dc8e8763fe7df1895982769af0',
  './lib/reviewer.js': '452443b2cbd46eafd2dfc2494126ae0620e83d94b02cfd77d3573024812ee6ff',
  './lib/pro-check.js': 'e09fccce8665717d5d3ace668002266a195053fe0439140b70aca0415b47c973',
  './lib/pro-check-config.js': 'e84f2cb8d00763f74d528e7d529e65f67fbf2e0aa480fafaeacd3bff08785522',
  './lib/pro-gate.js': '1c07c39b0c6073982aad3d724ae0d7391dfc7e9a9b86bd223ef84dd777c450a4',
  './lib/format.js': '47366c90d40e9361488ab64c00f48e9f7e4caabb6886aefb1c9854d6d114b623',
  './lib/phone.js': 'e9278fcae10874bf2cc2eb7c7843b1b066a3bb92c9f2a7f5b26d80db2d949194',
  './lib/seed.js': 'b91cb9675e6070ce17bb1b4586e4fd56e6027d23f452cbe72ea83a32aa6c1d59',
  './lib/store.js': '2a444c7a873acf281b639b466cb18e353d495dd77ae4abe4c10a4bdad5f1f107',
  './lib/categorize.js': 'a686352e539461ec7df02db6bb197c1ee13cd7b67a4069a8c94689d2a960ebed',
  './lib/channels.js': '8eb11f57c9bbac33caa59d9111f4a77d2ddd1c93b35a290cd440af30dbc31e0e',
  './lib/notify.js': 'dc4d2fa27e1062c56399d72ec30d34fd4c577f8184021ed8ddebbbe2ea101ec3',
  './lib/pipeline.js': 'd0ecbc2f7ca0e30460d6dbdeae8b339a29eb70a5302136be83815c683a455eb5',
  './lib/stats.js': '4f4dbf1ae2ba49ae47d8bdf126810a85e53bf63df10293cc46445e7c2c4af906',
  './lib/templates.js': '6eb0c0e5955aceb4e8b5f15f2fed70f7d9612a6732d07fca95eccda7c87c2fdb',
  './lib/share-target.js': '1208618dd96d238208c658da521d8b8d8ea1af4ad2bba3c83d911738a21f4244',
  './lib/snooze.js': 'd6a5d772d5ccbf8590b534abaad24f73d04ad7c37e675bd6ec4293bbd8c45463',
  './lib/festivals.js': '22444e7ef84afb62399614683d3137c0b0649b263994d2621857b84c2825ba42',
  './lib/catalogue.js': 'be7a57c1ef4d1c67e5f500c79ae764b6827a908746b67775435e94f516ccc1c5',
  './lib/photos.js': '15d11f5d9d13b809121f880c05ea64005fcb64eb1b0f1774a97e4e7729e177dc',
  './lib/cloud.js': '8786bd2891ce2c3c80897bf79aa7d5f76cad03e6f7970c128564db52b6a25f9e',
  './lib/merge.js': '2b669f82fe140b83e0599bc757a990cc49e7ee1e3d425aeeca92772aee6a8e88',
  './lib/nudges.js': '63e41fa5fbb165d3bfefb7bf8ead2b2800e80e9e9332f44fb7a1d7572f1cc197',
  './lib/version.js': 'a207af797e52506e01e4728b24c11a92c751d0fece874198da8a2bdc055cb214',
  './fonts/fonts.css': 'b6a1fa9a9280d66884e2abdf8322a7f9889a5ed58a58fe3159780f868668abaf',
  './fonts/JetBrainsMono-400-latin.woff2': '83c005d49d8a6a50474c73a5a36ac0468076e9c4a29da7bdb14995d80560a5be',
  './fonts/JetBrainsMono-400-latin-ext.woff2': 'db5ff4db83e580426280e9337a58dc57d3a83784a1b03ad80914651594441d52',
  './fonts/JetBrainsMono-500-latin.woff2': '83c005d49d8a6a50474c73a5a36ac0468076e9c4a29da7bdb14995d80560a5be',
  './fonts/JetBrainsMono-500-latin-ext.woff2': 'db5ff4db83e580426280e9337a58dc57d3a83784a1b03ad80914651594441d52',
  './fonts/PlusJakartaSans-400-latin.woff2': '153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79',
  './fonts/PlusJakartaSans-400-latin-ext.woff2': '38e3b8fd8045048eb311d90170a4429ed2c8f405852dc3d91b5af8452758703f',
  './fonts/PlusJakartaSans-500-latin.woff2': '153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79',
  './fonts/PlusJakartaSans-500-latin-ext.woff2': '38e3b8fd8045048eb311d90170a4429ed2c8f405852dc3d91b5af8452758703f',
  './fonts/PlusJakartaSans-600-latin.woff2': '153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79',
  './fonts/PlusJakartaSans-600-latin-ext.woff2': '38e3b8fd8045048eb311d90170a4429ed2c8f405852dc3d91b5af8452758703f',
  './fonts/PlusJakartaSans-700-latin.woff2': '153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79',
  './fonts/PlusJakartaSans-700-latin-ext.woff2': '38e3b8fd8045048eb311d90170a4429ed2c8f405852dc3d91b5af8452758703f',
  './fonts/PlusJakartaSans-800-latin.woff2': '153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79',
  './fonts/PlusJakartaSans-800-latin-ext.woff2': '38e3b8fd8045048eb311d90170a4429ed2c8f405852dc3d91b5af8452758703f',
  './icons/icon-192.png': 'e7150550a642f108f581fbd9b9a4cf5f0200d972a28c9369efe7a797d32a7503',
  './icons/icon-512.png': 'feb2d1bfa8855e30a3ced801461aecd18f9ece04f3b6af54202b085aa2f1d584',
  './icons/icon-maskable-512.png': 'cc74e7a6d5793060a53050d078c9929df5c8c67b0f892789b88368fea84d59e0'
};

// While a deploy spreads, the host can still answer with old files (seen on another app, 2026-12-21), and an old
// file next to a new app.js leaves the page blank. So every file is checked before any is saved, and nothing else
// is ever saved: this store holds one complete, matching version, or does not exist.
const RETRY_AFTER_MS = [2000, 5000, 10000, 20000, 30000];

async function isThisBuild(res, sha256) {
  if (!res || !res.ok || res.redirected) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') === sha256;
}

async function saveThisBuild() {
  const checked = new Map();
  let left = PRECACHE_ASSETS;
  for (let round = 0; ; round += 1) {
    await Promise.all(left.map(async (url) => {
      try {
        // cache: 'reload' = straight from the host: GitHub Pages lets the browser keep files for 10 minutes.
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (await isThisBuild(res, SHA256[url])) checked.set(url, res);
      } catch { /* asked again in the next round */ }
    }));
    left = left.filter((url) => !checked.has(url));
    if (left.length === 0) break;
    // Not installed: the version in use stays, and the browser tries again on a later visit.
    if (round >= RETRY_AFTER_MS.length) throw new Error(`not this build yet: ${left.join(', ')}`);
    await new Promise((r) => { setTimeout(r, RETRY_AFTER_MS[round]); });
  }
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([...checked].map(([url, res]) => cache.put(url, res)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(saveThisBuild().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Daily digest via Periodic Background Sync (installed Chromium/TWA only). The SW cannot read
// localStorage, so app.js writes a tiny counts snapshot into the 'fub-digest' cache on every change.
const DIGEST_CACHE = 'fub-digest';
const DIGEST_URL = '/__fub_digest.json';
const DIGEST_TEXT = {
  en: { title: (n) => (n === 1 ? '1 lead to follow up today ☀️' : `${n} leads to follow up today ☀️`), overdue: (n) => `${n} overdue`, more: (n) => `+${n} more` },
  hi: { title: (n) => `आज ${n} लीड्स को फ़ॉलो-अप करना है ☀️`, overdue: (n) => `${n} बकाया`, more: (n) => `+${n} और` },
  hinglish: { title: (n) => `Aaj ${n} leads ko follow-up karna hai ☀️`, overdue: (n) => `${n} overdue`, more: (n) => `+${n} aur` }
};

async function showDigestNotification() {
  const cache = await caches.open(DIGEST_CACHE);
  const res = await cache.match(DIGEST_URL);
  if (!res) return;
  const snap = await res.json();
  const total = Number(snap.todayCount || 0) + Number(snap.overdueCount || 0);
  if (total === 0) return;
  const L = DIGEST_TEXT[snap.lang] || DIGEST_TEXT.en;
  const names = Array.isArray(snap.names) ? snap.names : [];
  const extra = total > names.length && names.length > 0 ? ` ${L.more(total - names.length)}` : '';
  const parts = [];
  if (names.length) parts.push(`${names.join(' · ')}${extra}`);
  if (Number(snap.overdueCount) > 0) parts.push(`⚠ ${L.overdue(Number(snap.overdueCount))}`);
  await self.registration.showNotification(L.title(total), {
    body: parts.join(' · '),
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: 'daily-digest',
    renotify: true,
    data: { url: './' }
  });
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag !== 'daily-digest') return;
  // Only speak during the day: quiet hours (default 21:00–09:00) are enforced by the snapshot's
  // `quiet` field, mirrored from Settings.
  event.waitUntil(
    (async () => {
      const hour = new Date().getHours();
      const cache = await caches.open(DIGEST_CACHE);
      const res = await cache.match(DIGEST_URL);
      const snap = res ? await res.json() : null;
      const q = (snap && snap.quiet) || { start: 21, end: 9 };
      const quiet = q.start < q.end ? hour >= q.start && hour < q.end : hour >= q.start || hour < q.end;
      if (quiet) return;
      await showDigestNotification();
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) return c.focus();
      }
      return self.clients.openWindow('./');
    })
  );
});

const saved = (request) => caches.match(request, { cacheName: CACHE_NAME });

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const shell = new URL('./', self.location.href);
  if (url.origin !== shell.origin) return;
  if (request.mode === 'navigate' && url.pathname === shell.pathname) {
    // The app page, whatever follows the "?", is answered with the saved page. Web Share Target: Android opens
    // ./?title=...&text=...&url=... with the shared name and number in the address; the page reads them from its own
    // address, so they are never sent to the web host and never stored.
    event.respondWith(saved('./').then((page) => page || fetch('./')));
    return;
  }
  event.respondWith(saved(request).then((hit) => hit || fetch(request)));
});
