// app.js must load: one syntax error, or one name imported from a lib file that does not export it,
// and the phone shows a blank page. No other test runs app.js, they only read its text. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('app: app.js loads (it parses, and every name it imports exists)', async () => {
  // Outside a browser the file only defines things: it starts the app on DOMContentLoaded, which Node does not have.
  const app = await import('../app.js');
  assert.equal(typeof app.initApp, 'function');
  assert.equal(typeof app.renderApp, 'function');
});
