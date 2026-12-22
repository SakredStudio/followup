// D18 1e (review followup C5): the notes say what the code does. app/README.md and the comment in lib/cloud.js
// said the backup server is off and not deployed, and gave an old cache number; store/README.md gave the old
// github.io addresses, an old place for the app-links file and "collects nothing". The Deploy steps named
// `git subtree push`, which the public repo refuses. Files are read with \r\n or \n.
// The published copy holds the app folder only: there the store/README.md part is skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CLOUD_URL } from '../lib/cloud.js';

const read = (rel) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

test('1e: app/README.md says the backup server is on, gives no old cache number, and deploys with commit-tree', () => {
  const readme = read('../README.md');
  const sw = read('../sw.js');
  assert.ok(CLOUD_URL, 'the backup server address is set in lib/cloud.js');
  assert.doesNotMatch(readme, /Not deployed/i);
  assert.doesNotMatch(readme, /`CLOUD_URL` in `lib\/cloud\.js` is `''`/);
  const live = /CACHE_NAME = '(followup-buddy-v\d+)'/.exec(sw)[1];
  for (const m of readme.matchAll(/followup-buddy-v\d+/g)) assert.equal(m[0], live, 'any cache name in the README is the one in sw.js');
  const deploy = readme.slice(readme.indexOf('## Deploy'));
  const commands = [...deploy.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]).join('\n');
  assert.doesNotMatch(commands, /git subtree push/, 'the public repo refuses a subtree push');
  assert.match(commands, /git commit-tree/);
  assert.doesNotMatch(commands, /&&/, 'PowerShell 5.1 has no &&');
  assert.match(deploy, /Node 22/);
});

test('1e: the comment at the top of lib/cloud.js says the server is deployed', () => {
  const head = read('../lib/cloud.js').split('export const CLOUD_URL')[0];
  assert.match(head, /deployed/i);
  assert.doesNotMatch(head, /CLOUD_URL '' = not configured → the UI shows/);
});

const STORE_README = fileURLToPath(new URL('../../store/README.md', import.meta.url));
test('1e: store/README.md gives today\'s addresses and points to data-safety.md for the form', (t) => {
  if (!fs.existsSync(STORE_README)) return t.skip('store/README.md is not in the published copy');
  const text = fs.readFileSync(STORE_README, 'utf8').replace(/\r\n/g, '\n');
  assert.doesNotMatch(text, /sakredstudio\.github\.io\/followup/);
  assert.match(text, /https:\/\/followup\.sakredstudio\.ca\/privacy\.html/);
  assert.doesNotMatch(text, /k-pop-fiesta/);
  assert.match(text, /app\/\.well-known\/assetlinks\.json/);
  assert.doesNotMatch(text, /collects nothing/i, 'data-safety.md has the answers; the checklist must not restate an old one');
  assert.match(text, /fub_pro_monthly/);
});

const RUNBOOK = fileURLToPath(new URL('../../RUNBOOK.md', import.meta.url));
test('release: RUNBOOK.md publishes with commit-tree, in PowerShell 5.1 form', (t) => {
  if (!fs.existsSync(RUNBOOK)) return t.skip('RUNBOOK.md is not in the published copy');
  const text = fs.readFileSync(RUNBOOK, 'utf8').replace(/\r\n/g, '\n');
  const commands = [...text.matchAll(/```powershell\n([\s\S]*?)```/g)].map((m) => m[1]).join('\n');
  assert.doesNotMatch(commands, /git subtree push/, 'the public repo refuses a subtree push');
  assert.match(commands, /git commit-tree \$tree -p \$parent/);
  assert.match(commands, /git push https:\/\/github\.com\/SakredStudio\/followup\.git "\$\{commit\}:refs\/heads\/main"/);
  assert.doesNotMatch(commands, /&&/, 'PowerShell 5.1 has no &&');
  assert.doesNotMatch(text, /subtree push (from|in) 3a|same subtree push/);
});
