// "Delete cloud copy" only forgets the vault on this phone after the server confirmed the delete
// (review 2026-12, followup B8). Fake fetch, made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as cloud from '../lib/cloud.js';

const VAULT = '0123456789abcdef0123456789abcdef';
const BASE = 'https://vault.example.com';

test('cloud delete: true only when the server said yes; a failed request is false and never throws', async () => {
  const { deleteVaultConfirmed } = cloud;
  assert.equal(typeof deleteVaultConfirmed, 'function');
  const calls = [];
  const ok = async (url, init) => { calls.push([url, init.method]); return { ok: true, status: 200 }; };
  assert.equal(await deleteVaultConfirmed(VAULT, { base: BASE, fetchFn: ok }), true);
  assert.deepEqual(calls, [[`${BASE}/v1/vault/${VAULT}`, 'DELETE']]);

  const offline = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal(await deleteVaultConfirmed(VAULT, { base: BASE, fetchFn: offline }), false);
  const limited = async () => ({ ok: false, status: 429 });
  assert.equal(await deleteVaultConfirmed(VAULT, { base: BASE, fetchFn: limited }), false);
  const down = async () => ({ ok: false, status: 500 });
  assert.equal(await deleteVaultConfirmed(VAULT, { base: BASE, fetchFn: down }), false);
});

test('cloud delete: app.js keeps the vault code and says so when the delete failed', () => {
  const app = fs.readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  const start = app.indexOf("root.querySelector('#btn-cloud-delete')");
  const handler = app.slice(start, app.indexOf('// Message templates (Pro)', start));
  assert.ok(start > 0 && handler.length > 0);
  // the failure branch comes first and returns before the vault is forgotten
  assert.match(handler, /if \(!\(await deleteVaultConfirmed\(appState\.settings\.cloud\.vaultId\)\)\) \{[\s\S]*?showSnack\(t\(lang, 'snack_cloud_delete_failed'\)\);\s*return renderApp\(\);\s*\}\s*appState = updateSettings\(appState, \{ cloud: \{ vaultId: null/);
  assert.doesNotMatch(handler, /catch \{\s*\/\* ignore \*\/\s*\}/);
  for (const lang of ['en', 'hi', 'hinglish']) {
    const dict = JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../i18n/${lang}.json`, import.meta.url)), 'utf8'));
    assert.ok(typeof dict.snack_cloud_delete_failed === 'string' && dict.snack_cloud_delete_failed.length > 10, lang);
  }
});
