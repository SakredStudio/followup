// CSV export never carries a cell that a spreadsheet would run as a formula
// (review 2026-12, followup B7). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, createLead, updateSettings, saveState, exportLeadsCsv } from '../lib/store.js';

function createMemoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

function csvFor(leads) {
  const mem = createMemoryStorage();
  let state = updateSettings(saveState(createInitialState(1000), mem), { isPro: true }, mem);
  leads.forEach((lead, i) => { state = createLead(state, lead, mem, 2000 + i); });
  const rows = exportLeadsCsv(state).split('\n');
  return rows.slice(1).reverse(); // newest lead is first in the file; return them in the order given
}

test('csv: a cell that starts with = + - or @ is exported as text, not as a formula', () => {
  const rows = csvFor([
    { name: '=HYPERLINK("http://example.com","click")', handle: '@asha.example', source: 'instagram', interest: '-2+3 cakes', tags: ['+SUM(1)', 'vip'] },
    { name: '@SUM(1+1)', handle: '=1+1', interest: '+cmd' }
  ]);
  assert.equal(rows[0], `"'=HYPERLINK(""http://example.com"",""click"")","'@asha.example",instagram,active,0,"'-2+3 cakes","'+SUM(1);vip",,0`); // last column: DoNotContact (D18 1d)
  assert.equal(rows[1], `"'@SUM(1+1)","'=1+1",whatsapp,active,0,"'+cmd","",,0`);
  for (const row of rows) {
    for (const cell of row.split('","')) assert.doesNotMatch(cell.replace(/^"/, ''), /^[=+\-@\t\r]/);
  }
});

test('csv: ordinary cells and plain phone numbers are exported unchanged', () => {
  const rows = csvFor([
    { name: 'Asha Example', handle: '+62 812 0000 0000', interest: 'Red velvet 1kg - eggless', tags: ['cakes'] },
    { name: 'Budi "B" Example', handle: '+62-812-0000-0000', interest: 'a = b' }
  ]);
  assert.equal(rows[0], '"Asha Example","+62 812 0000 0000",whatsapp,active,0,"Red velvet 1kg - eggless","cakes",,0'); // last column: DoNotContact (D18 1d)
  assert.equal(rows[1], '"Budi ""B"" Example","+62-812-0000-0000",whatsapp,active,0,"a = b","",,0');
});
