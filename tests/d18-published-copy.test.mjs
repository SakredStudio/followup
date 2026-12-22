// D18 release check: the public repo SakredStudio/followup holds this app folder alone (no ../worker, no ../store),
// and its workflow publishes only when `node --test tests/*.test.mjs` passes there on Node 22. So the whole suite
// must pass in a copy of this folder by itself; a test that needs a file outside it must skip there.
// This test makes such a copy in a temporary folder and runs the suite in it (the run inside skips this file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const inside = process.env.FUB_PUBLISHED_COPY_RUN === '1';
const alreadyAlone = !fs.existsSync(path.join(APP, '..', 'worker'));

test('release: the suite passes in a copy of the app folder alone, as the public repo runs it', { skip: inside ? 'this is the run inside the copy' : alreadyAlone ? 'already running in a copy without ../worker' : false, timeout: 120000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fub-published-'));
  const copy = path.join(dir, 'app');
  fs.cpSync(APP, copy, { recursive: true, filter: (src) => !src.split(path.sep).includes('node_modules') && path.basename(src) !== '.git' });
  const files = fs.readdirSync(path.join(copy, 'tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join('tests', f));
  const { NODE_TEST_CONTEXT, ...env } = process.env; // a fresh test run in the copy, not a child of this one
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: copy, env: { ...env, FUB_PUBLISHED_COPY_RUN: '1' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.rmSync(dir, { recursive: true, force: true });
  const out = `${run.stdout}\n${run.stderr}`;
  const failed = [...out.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  assert.equal(run.status, 0, `tests that fail in the published copy: ${failed.join(' | ') || out.slice(-2000)}`);
  assert.match(out, /^# fail 0$/m);
});
