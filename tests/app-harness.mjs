// A very small stand-in for the browser: enough to start app.js in Node, read what it puts on the screen
// and press its buttons. No network: fetch only answers the app's own i18n files from disk, every other
// address goes to the test's own `onFetch` (default: the call fails). Timers do not run by themselves;
// a test runs them with runTimers(). Not a test file itself (node --test does not pick it up).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    key(i) { return [...map.keys()][i] ?? null; },
    get length() { return map.size; }
  };
}

export function readDict(lang) {
  return JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../i18n/${lang}.json`, import.meta.url)), 'utf8'));
}

/** Install the stand-in globals. Call once per test file, before importing ../app.js. */
export function installBrowser() {
  const env = { confirmAnswer: true, confirms: [], downloads: [], timers: [], onFetch: null, fetched: [] };
  let elements = new Map();
  const root = {
    html: '',
    get innerHTML() { return this.html; },
    set innerHTML(v) { this.html = String(v); elements = new Map(); },
    setAttribute() {},
    // Only the simple selectors app.js uses: `.cls`, `[attr]` and `.cls[attr]`. Each element can be fired
    // with env.fireAll(selector, attr, value). Its getAttribute reads what the screen wrote in its tag.
    querySelectorAll(sel) {
      const m = /^(?:\.([\w-]+))?(?:\[([\w-]+)\])?$/.exec(sel);
      if (!m || (!m[1] && !m[2])) return [];
      const out = [];
      for (const tag of this.html.matchAll(/<[a-z][\w-]*((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g)) {
        const attrs = {};
        for (const a of tag[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] ?? '';
        if (m[1] && !String(attrs.class || '').split(/\s+/).includes(m[1])) continue;
        if (m[2] && !(m[2] in attrs)) continue;
        const key = `${sel}#${out.length}`;
        if (!elements.has(key)) {
          const handlers = {};
          elements.set(key, { handlers, attrs, value: attrs.value ?? '', addEventListener(type, fn) { handlers[type] = fn; }, getAttribute: (n) => (n in attrs ? attrs[n] : null), setAttribute() {}, focus() {} });
        }
        out.push(elements.get(key));
      }
      return out;
    },
    querySelector(sel) {
      const m = /^#([\w-]+)$/.exec(sel);
      if (!m || !this.html.includes(`id="${m[1]}"`)) return null;
      if (!elements.has(m[1])) {
        const handlers = {};
        elements.set(m[1], { handlers, value: '', addEventListener(type, fn) { handlers[type] = fn; }, getAttribute() { return null; }, setAttribute() {}, focus() {} });
      }
      return elements.get(m[1]);
    }
  };
  env.root = root;
  env.html = () => root.html;
  /** Fire the handler the app bound on the element with this id (as a click, change or submit). */
  env.fire = async (id, type = 'click', event = {}) => {
    const el = root.querySelector(`#${id}`);
    if (!el || !el.handlers[type]) throw new Error(`nothing is bound for ${type} on #${id}`);
    return el.handlers[type]({ preventDefault() {}, target: el, ...event });
  };
  /** Fire the handler on the element matched by `selector` (`.cls`, `[attr]`, `.cls[attr]`) whose `attr` is `value`. */
  env.fireAll = async (selector, attr, value, type = 'click', event = {}) => {
    const el = root.querySelectorAll(selector).find((x) => x.getAttribute(attr) === value);
    if (!el || !el.handlers[type]) throw new Error(`nothing is bound for ${type} on ${selector} with ${attr}="${value}"`);
    return el.handlers[type]({ preventDefault() {}, target: el, ...event });
  };
  /**
   * Run the timers the app has set, up to `maxMs` of delay (longer ones, like the 9 AM reminder, stay).
   * `rounds` 1 runs only the timers that are waiting now, not the ones they set in turn.
   */
  env.runTimers = async (maxMs = 10000, rounds = 20) => {
    for (let round = 0; round < rounds; round += 1) {
      const due = env.timers.filter((tm) => tm.ms <= maxMs);
      if (due.length === 0) return;
      env.timers = env.timers.filter((tm) => tm.ms > maxMs);
      for (const tm of due) await tm.fn(); // a timer may set another one: the next round runs it
    }
  };

  globalThis.setTimeout = (fn, ms = 0) => { const tm = { fn, ms }; env.timers.push(tm); return tm; };
  globalThis.clearTimeout = (tm) => { env.timers = env.timers.filter((x) => x !== tm); };
  globalThis.fetch = async (url, init) => {
    const m = /^\.\/i18n\/(en|hi|hinglish)\.json$/.exec(String(url));
    if (m) return { ok: true, status: 200, json: async () => readDict(m[1]) };
    env.fetched.push(String(url).replace(/[0-9a-f]{32}/, '<vault id>'));
    if (env.onFetch) return env.onFetch(String(url), init);
    throw new TypeError('no network in tests');
  };
  URL.createObjectURL = (blob) => { env.lastBlob = blob; return 'blob:test'; };
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    referrer: '',
    visibilityState: 'visible',
    documentElement: { setAttribute() {}, removeAttribute() {} },
    body: { appendChild() {}, removeChild() {} },
    getElementById: (id) => (id === 'app' ? root : null),
    querySelector: (sel) => root.querySelector(sel),
    addEventListener() {},
    createElement: () => ({ click() { env.downloads.push({ name: this.download, blob: env.lastBlob }); } })
  };
  globalThis.window = {
    location: { search: '', pathname: '/' },
    history: { replaceState() {} },
    addEventListener() {},
    confirm: (text) => { env.confirms.push(text); return env.confirmAnswer; }
  };
  env.useStorage = (storage) => Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return env;
}
