// Encrypted cloud backup + multi-device (v3, Pro). Pure where possible; WebCrypto only.
// - key = PBKDF2(passphrase, salt, 200k, SHA-256) → AES-GCM-256
// - the server only ever sees {salt, iv, data} base64 + updatedAt; the vaultId (16 random
//   bytes, hex) is the only identifier. No account, no email, no analytics.
// - CLOUD_URL is the address of the followup-vault Worker in ../worker/, deployed since 2026-10-25 (worker/wrangler.toml).
//   An empty CLOUD_URL would mean not configured: the UI then shows "Not available yet" and nothing is sent.

export const CLOUD_URL = 'https://followup-vault.mihir86-mp.workers.dev';
export const PBKDF2_ITERATIONS = 200000;
export const VAULT_ID_BYTES = 16;
export const MAX_BLOB_BYTES = 1990000; // same cap as the worker (D1 cannot store a row over 2,000,000 bytes)
export const AUTO_SYNC_DEBOUNCE_MS = 30 * 1000;
// The backup server can ask for a proof of purchase with each upload (worker var REQUIRE_PROOF).
// OFF for now: the privacy page must first say that the purchase token goes to the backup server.
// Switch it on in the same release as REQUIRE_PROOF = "1" in worker/wrangler.toml.
export const SEND_PROOF = false;

function subtle() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error('WebCrypto unavailable');
  return c.subtle;
}

export function randomBytes(n) {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function base64ToBytes(b64) {
  const s = atob(String(b64 || ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function isCloudConfigured(url = CLOUD_URL) {
  return typeof url === 'string' && /^https:\/\//.test(url);
}

export function newVaultId() {
  return bytesToHex(randomBytes(VAULT_ID_BYTES));
}

export function isValidVaultId(id) {
  return /^[0-9a-f]{32}$/.test(String(id || '').trim().toLowerCase());
}

/** Human-friendly vault code (groups of 4) ↔ raw id. */
export function formatVaultCode(id) {
  return String(id || '').toLowerCase().replace(/[^0-9a-f]/g, '').replace(/(.{4})(?=.)/g, '$1-');
}
export function parseVaultCode(code) {
  const id = String(code || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return isValidVaultId(id) ? id : null;
}

/** Derive the AES-GCM key from a passphrase + salt (Uint8Array). */
export async function deriveKey(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  const enc = new TextEncoder();
  const base = await subtle().importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function exportKeyB64(key) {
  return bytesToBase64(new Uint8Array(await subtle().exportKey('raw', key)));
}

export async function importKeyB64(b64) {
  return subtle().importKey('raw', base64ToBytes(b64), { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

/**
 * Encrypt any JSON value. Returns { salt, iv, data } (base64) + updatedAt.
 * Pass either a passphrase (salt generated / reused) or a CryptoKey with its salt.
 */
export async function encryptJson(value, { passphrase, key, salt, updatedAt = Date.now() } = {}) {
  const saltBytes = salt instanceof Uint8Array ? salt : salt ? base64ToBytes(salt) : randomBytes(16);
  const k = key || (await deriveKey(passphrase, saltBytes));
  const iv = randomBytes(12);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, k, plain));
  return { salt: bytesToBase64(saltBytes), iv: bytesToBase64(iv), data: bytesToBase64(cipher), updatedAt: Number(updatedAt) };
}

/** Decrypt a payload with a passphrase or CryptoKey. Throws on a wrong passphrase / tampering. */
export async function decryptJson(payload, { passphrase, key } = {}) {
  if (!payload || !payload.salt || !payload.iv || !payload.data) throw new Error('Malformed vault payload');
  const saltBytes = base64ToBytes(payload.salt);
  const k = key || (await deriveKey(passphrase, saltBytes));
  let plain;
  try {
    plain = await subtle().decrypt({ name: 'AES-GCM', iv: base64ToBytes(payload.iv) }, k, base64ToBytes(payload.data));
  } catch {
    const err = new Error('Wrong passphrase or corrupted vault');
    err.code = 'DECRYPT_FAILED';
    throw err;
  }
  return JSON.parse(new TextDecoder().decode(plain));
}

export function vaultUrl(vaultId, base = CLOUD_URL) {
  return `${base.replace(/\/$/, '')}/v1/vault/${vaultId}`;
}

/** PUT the encrypted payload. `fetchFn` injectable for tests. */
export async function pushVault(vaultId, payload, { base = CLOUD_URL, fetchFn = globalThis.fetch } = {}) {
  if (!isCloudConfigured(base)) {
    const err = new Error('Cloud backup not configured');
    err.code = 'CLOUD_UNCONFIGURED';
    throw err;
  }
  const body = JSON.stringify(payload);
  if (body.length > MAX_BLOB_BYTES) {
    const err = new Error('Backup too large (2 MB cap)');
    err.code = 'TOO_LARGE';
    throw err;
  }
  const res = await fetchFn(vaultUrl(vaultId, base), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
  if (!res.ok) {
    const err = new Error(`Cloud PUT failed (${res.status})`);
    err.code = res.status === 429 ? 'RATE_LIMITED' : res.status === 409 ? 'CONFLICT' : res.status === 413 ? 'TOO_LARGE' : res.status === 403 ? 'PROOF_REQUIRED' : 'PUT_FAILED';
    throw err;
  }
  return res.json().catch(() => ({ ok: true }));
}

/** GET the encrypted payload, or null when the vault does not exist. */
export async function pullVault(vaultId, { base = CLOUD_URL, fetchFn = globalThis.fetch } = {}) {
  if (!isCloudConfigured(base)) {
    const err = new Error('Cloud backup not configured');
    err.code = 'CLOUD_UNCONFIGURED';
    throw err;
  }
  const res = await fetchFn(vaultUrl(vaultId, base), { method: 'GET' });
  if (res.status === 404) return null;
  if (!res.ok) {
    const err = new Error(`Cloud GET failed (${res.status})`);
    err.code = 'GET_FAILED';
    throw err;
  }
  return res.json();
}

export async function deleteVault(vaultId, { base = CLOUD_URL, fetchFn = globalThis.fetch } = {}) {
  if (!isCloudConfigured(base)) return false;
  const res = await fetchFn(vaultUrl(vaultId, base), { method: 'DELETE' });
  return res.ok;
}

/**
 * "Delete cloud copy": true only when the server confirmed the delete. A failed request (offline, rate
 * limit, server error) is false and never throws, so the caller keeps the vault code and can try again.
 */
export async function deleteVaultConfirmed(vaultId, opts) {
  try {
    return (await deleteVault(vaultId, opts)) === true;
  } catch {
    return false;
  }
}

// Today says that cloud backup is not working once sync has failed this many times in a row, over at least
// this long (the app tries again every 30 s while it is open, so a few minutes without signal must not count).
export const SYNC_FAIL_WARN_AFTER = 3;
export const SYNC_FAIL_WARN_MIN_MS = 60 * 60 * 1000;

/** The phone's cloud settings after one sync: a success removes the count of failures, a failure adds one. */
export function cloudAfterSync(cloud, ok, now = Date.now()) {
  const { syncFails, syncFailSince, ...rest } = cloud;
  if (ok) return { ...rest, lastSyncAt: now };
  const fails = (Number(cloud.syncFails) || 0) + 1;
  return { ...cloud, syncFails: fails, syncFailSince: fails > 1 && cloud.syncFailSince ? cloud.syncFailSince : now };
}

/** True when background sync keeps failing and Today should say so (followup B8). */
export function syncWarningDue(cloud, now = Date.now()) {
  if (!cloud || !cloud.vaultId || !cloud.autoSync) return false;
  return cloud.syncFails >= SYNC_FAIL_WARN_AFTER && cloud.syncFailSince > 0 && now - cloud.syncFailSince >= SYNC_FAIL_WARN_MIN_MS;
}

/**
 * Conflict rule: newer updatedAt wins. Returns 'local' | 'remote' | 'same'.
 * The UI asks for a confirm before overwriting local data with a newer remote.
 */
export function resolveConflict(localUpdatedAt, remoteUpdatedAt) {
  const l = Number(localUpdatedAt) || 0;
  const r = Number(remoteUpdatedAt) || 0;
  if (r > l) return 'remote';
  if (l > r) return 'local';
  return 'same';
}

/** Latest change in a state (max of lead/event/catalogue updatedAt / at). */
export function stateUpdatedAt(state) {
  let m = 0;
  for (const l of state?.leads || []) m = Math.max(m, Number(l.updatedAt) || 0, Number(l.createdAt) || 0);
  for (const e of state?.events || []) m = Math.max(m, Number(e.at) || 0);
  for (const p of state?.catalogue || []) m = Math.max(m, Number(p.updatedAt) || 0);
  return m;
}

/**
 * Build the upload for `state` after it was merged with the cloud copy `remote` (null when the
 * vault was empty). `base` is the iv of that cloud copy ('' when there was none): the server refuses
 * the upload (409) when it now holds a different copy, so an upload can never replace leads this
 * phone has not merged yet. The stamp never goes below the cloud copy's stamp.
 * `proof` is the proof of purchase ({ sku, token } from lib/billing.js ownedProProof); the server
 * refuses an upload without one and does not keep it.
 */
export async function buildPush(state, remote, { key, salt, proof = null, now = Date.now() } = {}) {
  const updatedAt = Math.max(stateUpdatedAt(state), Number(remote?.updatedAt) || 0) || now;
  const payload = await encryptJson(state, { key, salt, updatedAt });
  return { ...payload, base: remote ? String(remote.iv || '') : '', ...(proof ? { proof } : {}) };
}

/**
 * One full sync: pull, ALWAYS merge the cloud copy into this phone when one exists, then push.
 * (Before, the merge was skipped when the cloud copy's stamp looked older than this phone's last
 * sync time, and the push then replaced the cloud copy without the other phone's new leads.)
 * If the server answers 409 (another phone uploaded in between), pull, merge and push once more.
 *   getState()            the backup payload to upload (called after the merge)
 *   mergeRemote(state)    merge the decrypted cloud copy into this phone; a throw stops the sync
 *   confirmMerge(state)   optional; return false to stop without merging and without pushing
 * Returns 'synced' or 'cancelled'.
 */
export async function syncVault({ vaultId, key, salt, proof = null, getState, mergeRemote, confirmMerge = null, base = CLOUD_URL, fetchFn = globalThis.fetch } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const remote = await pullVault(vaultId, { base, fetchFn });
    if (remote) {
      const remoteState = await decryptJson(remote, { key });
      if (confirmMerge && !(await confirmMerge(remoteState))) return 'cancelled';
      await mergeRemote(remoteState);
    }
    try {
      await pushVault(vaultId, await buildPush(getState(), remote, { key, salt, proof }), { base, fetchFn });
      return 'synced';
    } catch (err) {
      if (!err || err.code !== 'CONFLICT' || attempt >= 1) throw err;
    }
  }
}
