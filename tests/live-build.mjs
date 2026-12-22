// The LIVE build's own code, for the upgrade tests (D18): the lib/ (and worker/src/) files of sakred-os commit
// 42a6495d, which is what followup.sakredstudio.ca serves today as build 23 (the public repo SakredStudio/followup,
// commit 150d3794, holds the same lib files; only app.js got one comma, and sw.js / lib/version.js the build number).
// The files are read with `git show` at test time into a temporary folder. Where that commit cannot be read
// (the published copy, which has its own history, a copy with no git, or a shallow clone without it), `liveCode`
// returns { skip: reason } and the tests that need it are skipped, never failed. Not a test file itself.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LIVE_COMMIT = '42a6495d2fb19a72d86fd84d0a3e20f079c2c92f';
const HERE = path.dirname(fileURLToPath(import.meta.url));

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
}

let cached = null;

/** { dir, lib(name), worker(name) } with the live files, or { skip } with the reason they cannot be read. */
export function liveCode() {
  if (cached) return cached;
  try {
    const top = git(['rev-parse', '--show-toplevel'], HERE).trim();
    git(['cat-file', '-e', `${LIVE_COMMIT}^{commit}`], top);
    const files = git(['ls-tree', '-r', '--name-only', LIVE_COMMIT, 'projects/followup-buddy/app/lib', 'projects/followup-buddy/worker/src'], top)
      .split(/\r?\n/)
      .filter(Boolean);
    if (!files.some((f) => f.endsWith('/lib/store.js'))) throw new Error('no lib/store.js at the live commit');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fub-live-'));
    process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true })); // leave no temporary folder behind
    for (const f of files) {
      const rel = f.replace('projects/followup-buddy/', '');
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), git(['show', `${LIVE_COMMIT}:${f}`], top));
    }
    const url = (rel) => pathToFileURL(path.join(dir, rel)).href;
    cached = { dir, lib: (name) => import(url(`app/lib/${name}`)), worker: (name) => import(url(`worker/src/${name}`)) };
  } catch (err) {
    cached = { skip: `the live build (sakred-os ${LIVE_COMMIT.slice(0, 8)}) cannot be read here: ${err && err.message ? err.message.split('\n')[0] : err}` };
  }
  return cached;
}
