// Pure ES module for Kal Pakka localStorage persistence ('fub.v1'),
// lead/event/tag CRUD, trg_event_touch behavior, free tier limits, and JSON/CSV export (no DOM).

import { DEFAULT_LANG, normalizeLang } from './i18n.js';
import { DAY_MS } from './format.js';
import { buildSeedDataset, SEED_TAGS } from './seed.js';
import { deriveStage, stageAfterOutcome, isValidStage } from './pipeline.js';
import { PRO_CHECK_PUBLIC_KEY, PRO_CHECK_URL } from './pro-check-config.js';

export const STORAGE_KEY = 'fub.v1';
export const CURRENT_SCHEMA_VERSION = 2;
export const FREE_ACTIVE_LEAD_LIMIT = 50;
export const FREE_TAG_LIMIT = 5;
export const FREE_PRIORITY_LIMIT = 3;

const VALID_SOURCES = ['whatsapp', 'instagram', 'other'];
const VALID_STATUSES = ['new', 'active', 'converted', 'not_interested', 'lost'];
const VALID_EVENT_KINDS = ['note', 'contacted', 'replied', 'status_change', 'follow_up_set'];

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createInitialState(nowMs = Date.now()) {
  const ts = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    leads: [],
    events: [],
    catalogue: [],
    tags: SEED_TAGS.slice(0, 5).map((name, i) => ({ id: `tag_${i + 1}`, name })),
    settings: {
      sellerName: '',
      sellerHandle: '',
      language: DEFAULT_LANG,
      defaultFollowUpDays: 2,
      followUpDelayOptions: [1, 2, 7, 30],
      reminderEnabled: true,
      reminderHour: 9,
      morningSummary: true,
      quietHours: { start: 21, end: 9 },
      templates: [],
      tagTemplates: {},
      deviceName: '',
      cloud: { vaultId: null, salt: null, keyB64: null, autoSync: false, lastSyncAt: 0 },
      isPro: false,
      proHold: '',
      reviewerAccess: false,
      hasOnboarded: false,
      density: 'comfy',
      theme: 'light',
      lastOpenedAt: ts
    }
  };
}

function normalizeLead(l) {
  if (!l || typeof l !== 'object') {
    throw new Error('Invalid lead entry');
  }
  const source = VALID_SOURCES.includes(l.source) ? l.source : 'whatsapp';
  const status = VALID_STATUSES.includes(l.status) ? l.status : 'active';
  const createdAt = Number(l.createdAt ?? l.created_at ?? Date.now());
  const nextFollowUpAt =
    l.nextFollowUpAt !== undefined && l.nextFollowUpAt !== null
      ? Number(l.nextFollowUpAt)
      : l.next_follow_up_at !== undefined && l.next_follow_up_at !== null
        ? Number(l.next_follow_up_at)
        : null;
  const lastContactedAt =
    l.lastContactedAt !== undefined && l.lastContactedAt !== null
      ? Number(l.lastContactedAt)
      : l.last_contacted_at !== undefined && l.last_contacted_at !== null
        ? Number(l.last_contacted_at)
        : createdAt;

  const out = {
    id: String(l.id || makeId('lead')),
    name: String(l.name || '').trim() || 'New lead',
    handle: String(l.handle || '').trim(),
    source,
    interest: String(l.interest || '').trim(),
    status,
    priority: Boolean(l.priority),
    tags: Array.isArray(l.tags)
      ? Array.from(new Set(l.tags.map((t) => String(t).trim()).filter(Boolean)))
      : [],
    createdAt,
    nextFollowUpAt: status === 'active' || status === 'new' ? nextFollowUpAt : null,
    lastContactedAt,
    updatedAt: Number.isFinite(Number(l.updatedAt)) ? Number(l.updatedAt) : Math.max(createdAt, lastContactedAt)
  };
  if (isValidStage(l.stage)) {
    out.stage = l.stage;
  }
  if (l.archived) {
    out.archived = true;
  }
  if (l.convertedAt !== undefined && l.convertedAt !== null) {
    out.convertedAt = Number(l.convertedAt);
  }
  if (l.convertedValue !== undefined && l.convertedValue !== null && Number.isFinite(Number(l.convertedValue))) {
    out.convertedValue = Math.round(Number(l.convertedValue));
  }
  if (l.doNotContact === true) {
    out.doNotContact = true;
  }
  return out;
}

// "Do not contact" (followup C4). The mark is the lead's `doNotContact: true`, and it is also written as a
// history entry whose id starts with dnc1_ (marked) or dnc0_ (mark removed). The live build (23) drops fields it
// does not know from a lead, but keeps history entries as they are and passes them on through cloud sync and
// backup files. So the newest such entry decides, and a phone on the old build cannot remove the mark.
const DNC_ON = 'dnc1_';
const DNC_OFF = 'dnc0_';

function doNotContactMarks(events) {
  const marks = new Map();
  for (const e of events) {
    const on = e.id.startsWith(DNC_ON) ? true : e.id.startsWith(DNC_OFF) ? false : null;
    if (on === null) continue;
    const cur = marks.get(e.leadId);
    if (!cur || e.at > cur.at || (e.at === cur.at && e.id > cur.id)) marks.set(e.leadId, { on, at: e.at, id: e.id });
  }
  return marks;
}

function withDoNotContact(lead, marks) {
  const mark = marks.get(lead.id);
  const on = mark ? mark.on : lead.doNotContact === true;
  if (on === (lead.doNotContact === true)) return lead;
  const { doNotContact, ...rest } = lead;
  return on ? { ...rest, doNotContact: true } : rest;
}

function normalizeEvent(e) {
  if (!e || typeof e !== 'object') {
    throw new Error('Invalid event entry');
  }
  const kind = VALID_EVENT_KINDS.includes(e.kind) ? e.kind : 'note';
  const out = {
    id: String(e.id || makeId('evt')),
    leadId: String(e.leadId ?? e.lead_id ?? ''),
    at: Number(e.at ?? e.when ?? Date.now()),
    kind,
    text: String(e.text ?? e.what ?? '').trim()
  };
  if (e.by) out.by = String(e.by).trim().slice(0, 40);
  return out;
}

function normalizeQuietHours(q) {
  const start = Number.isInteger(Number(q?.start)) ? ((Number(q.start) % 24) + 24) % 24 : 21;
  const end = Number.isInteger(Number(q?.end)) ? ((Number(q.end) % 24) + 24) % 24 : 9;
  return { start, end };
}

function normalizeTemplates(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x) => x && typeof x === 'object' && String(x.text || '').trim())
    .slice(0, 3)
    .map((x, i) => ({
      id: String(x.id || makeId('tpl')),
      name: String(x.name || '').trim() || `Template ${i + 1}`,
      text: String(x.text).trim().slice(0, 300)
    }));
}

function normalizeCloud(c) {
  const src = c && typeof c === 'object' ? c : {};
  return {
    vaultId: /^[0-9a-f]{32}$/.test(String(src.vaultId || '')) ? String(src.vaultId) : null,
    salt: src.salt ? String(src.salt) : null,
    keyB64: src.keyB64 ? String(src.keyB64) : null,
    autoSync: Boolean(src.autoSync),
    lastSyncAt: Number.isFinite(Number(src.lastSyncAt)) ? Number(src.lastSyncAt) : 0,
    // Only while sync is failing: failed syncs in a row and when the first of them was (lib/cloud.js cloudAfterSync).
    ...(Number(src.syncFails) >= 1
      ? { syncFails: Math.floor(Number(src.syncFails)), syncFailSince: Number(src.syncFailSince) > 0 ? Number(src.syncFailSince) : 0 }
      : {})
  };
}

function normalizeTagTemplates(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const out = {};
  for (const k of Object.keys(map)) {
    if (map[k]) out[String(k)] = String(map[k]);
  }
  return out;
}

export function migrate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid state data: must be an object');
  }
  const base = createInitialState();
  const sIn = data.settings && typeof data.settings === 'object' ? data.settings : {};

  // A row that is not an object is skipped, so one bad row cannot make the whole list unreadable.
  const isRow = (x) => Boolean(x) && typeof x === 'object';
  const events = Array.isArray(data.events) ? data.events.filter(isRow).map(normalizeEvent) : [];
  const marks = doNotContactMarks(events);
  const leads = Array.isArray(data.leads)
    ? data.leads.filter(isRow).map(normalizeLead).map((l) => withDoNotContact({ ...l, stage: deriveStage(l, events) }, marks))
    : [];

  // Rebuild tags from data.tags + any lead.tags (matches README §8 restore rule)
  const tagMap = new Map();
  if (Array.isArray(data.tags)) {
    for (const tg of data.tags) {
      const name = typeof tg === 'string' ? tg.trim() : String(tg?.name || '').trim();
      if (name && !tagMap.has(name)) {
        tagMap.set(name, {
          id: typeof tg === 'object' && tg?.id ? String(tg.id) : makeId('tag'),
          name,
          ...(typeof tg === 'object' && tg?.color ? { color: String(tg.color) } : {})
        });
      }
    }
  }
  for (const l of leads) {
    for (const tName of l.tags) {
      if (tName && !tagMap.has(tName)) {
        tagMap.set(tName, { id: makeId('tag'), name: tName });
      }
    }
  }
  const tags = tagMap.size > 0 ? Array.from(tagMap.values()) : base.tags;

  const catalogue = Array.isArray(data.catalogue)
    ? data.catalogue
        .filter((p) => p && typeof p === 'object' && String(p.name || '').trim())
        .slice(0, 10)
        .map((p) => {
          const price = Math.round(Number(p.price));
          return {
            id: String(p.id || makeId('prd')),
            name: String(p.name).trim().slice(0, 60),
            price: Number.isFinite(price) && price >= 0 ? price : 0,
            photoId: p.photoId ? String(p.photoId) : null,
            updatedAt: Number.isFinite(Number(p.updatedAt)) ? Number(p.updatedAt) : Date.now()
          };
        })
    : [];

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    leads,
    events,
    catalogue,
    tags,
    settings: {
      ...base.settings,
      ...sIn,
      language: normalizeLang(sIn.language || base.settings.language),
      defaultFollowUpDays: Number(sIn.defaultFollowUpDays) > 0 ? Math.round(Number(sIn.defaultFollowUpDays)) : 2,
      followUpDelayOptions: Array.isArray(sIn.followUpDelayOptions) ? sIn.followUpDelayOptions : [1, 2, 7, 30],
      reminderEnabled: sIn.reminderEnabled !== undefined ? Boolean(sIn.reminderEnabled) : true,
      reminderHour: Number.isFinite(Number(sIn.reminderHour)) ? Number(sIn.reminderHour) : 9,
      // No switch and nothing reads it since D18; kept so old saved lists and backups load unchanged.
      morningSummary: sIn.morningSummary !== undefined ? Boolean(sIn.morningSummary) : true,
      quietHours: normalizeQuietHours(sIn.quietHours),
      templates: normalizeTemplates(sIn.templates),
      tagTemplates: normalizeTagTemplates(sIn.tagTemplates),
      deviceName: String(sIn.deviceName || '').trim().slice(0, 40),
      cloud: normalizeCloud(sIn.cloud),
      isPro: Boolean(sIn.isPro),
      proHold: sIn.proHold === 'off' || sIn.proHold === 'paused' ? sIn.proHold : '',
      reviewerAccess: Boolean(sIn.reviewerAccess),
      hasOnboarded: Boolean(sIn.hasOnboarded),
      density: sIn.density === 'compact' ? 'compact' : 'comfy',
      theme: ['light', 'dark', 'system'].includes(sIn.theme) ? sIn.theme : 'light',
      lastOpenedAt: Number(sIn.lastOpenedAt || base.settings.lastOpenedAt)
    }
  };
}

// Storages whose saved text the last loadState could not read, with that text. While a storage is listed
// here saveState writes nothing to it, so an empty list can never replace the saved one (followup B2).
const unreadable = new WeakMap();
const RESCUE_PREFIX = `${STORAGE_KEY}.broken-`;

/** `{ raw }`, the saved text the last loadState could not read from this storage, or null when it went well. */
export function loadFailure(storage = globalThis.localStorage) {
  return storage && unreadable.has(storage) ? { raw: unreadable.get(storage) } : null;
}

// Let saves through again after a failed load, on the seller's own choice (restore a backup, start empty), and only
// once the unreadable text is kept under a second key (copied now if it is not). False when no copy can be kept.
function releaseUnreadable(storage) {
  if (!storage || !unreadable.has(storage)) return true;
  const raw = unreadable.get(storage);
  let kept = false;
  for (let i = 0; i < Number(storage.length || 0) && typeof storage.key === 'function'; i += 1) {
    const k = storage.key(i);
    if (k && k.startsWith(RESCUE_PREFIX) && storage.getItem(k) === raw) kept = true;
  }
  try {
    if (!kept) storage.setItem(`${RESCUE_PREFIX}${new Date().toISOString()}`, raw);
  } catch {
    return false;
  }
  unreadable.delete(storage);
  heldSettings.delete(storage);
  return true;
}

// While saves are held back after a failed load: the settings of the newest state the app tried to save. That is
// what the app holds in memory, and Google Play may have confirmed Pro there since the app started.
const heldSettings = new WeakMap();

// The settings block of a saved text that could not be read as a whole, or null. The block is often still intact
// when the damage is in the list of leads.
function settingsFromUnreadable(raw) {
  const text = String(raw || '');
  try {
    const whole = JSON.parse(text);
    if (whole && typeof whole === 'object' && whole.settings && typeof whole.settings === 'object') return whole.settings;
  } catch {
    /* not readable as a whole: look for the block by itself */
  }
  const found = [...text.matchAll(/"settings"\s*:\s*\{/g)].pop(); // the app writes settings last
  if (!found) return null;
  const start = found.index + found[0].length - 1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const block = JSON.parse(text.slice(start, i + 1));
          return block && typeof block === 'object' && !Array.isArray(block) ? block : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// After a failed load, what is still known of this phone's own settings that never come from a backup file: Pro
// and its plan, the Pro check's hold, the reviewer unlock and cloud sync. From what the app holds in memory
// (heldSettings) and from the settings block of the unreadable text, when that block can still be read.
function ownSettingsAfterLoadFailure(storage) {
  const raw = unreadable.get(storage);
  const held = heldSettings.get(storage);
  const live = held && held.raw === raw ? held.settings : null;
  let saved = null;
  try {
    const block = settingsFromUnreadable(raw);
    if (block) saved = migrate({ settings: block }).settings;
  } catch {
    saved = null;
  }
  const pro = live && live.isPro ? live : saved && saved.isPro ? saved : null;
  const cloud = [live, saved].map((x) => x && x.cloud).find((c) => c && c.vaultId && c.keyB64);
  return {
    isPro: Boolean(pro),
    proPlan: pro ? pro.proPlan ?? null : null,
    proHold: (live && live.proHold) || (saved && saved.proHold) || '',
    reviewerAccess: Boolean((live && live.reviewerAccess) || (saved && saved.reviewerAccess)),
    cloud: cloud || createInitialState().settings.cloud
  };
}

/**
 * The seller chose to start over after a failed load. Null, and nothing changes, when no copy of the old text can
 * be kept. The list starts empty; Pro, its hold and the reviewer unlock are this phone's own and stay. Cloud sync
 * does not stay: the next sync would bring the cloud copy's leads back into a list the seller asked to be empty.
 */
export function startEmptyAfterLoadFailure(storage = globalThis.localStorage) {
  if (!loadFailure(storage)) return null;
  const own = ownSettingsAfterLoadFailure(storage);
  if (!releaseUnreadable(storage)) return null;
  const fresh = createInitialState();
  fresh.settings.isPro = own.isPro;
  if (own.isPro) fresh.settings.proPlan = own.proPlan;
  fresh.settings.proHold = own.proHold;
  fresh.settings.reviewerAccess = own.reviewerAccess;
  return saveState(fresh, storage);
}

export function loadState(storage = globalThis.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return createInitialState();
  }
  unreadable.delete(storage);
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) {
    return createInitialState();
  }
  try {
    return migrate(JSON.parse(raw));
  } catch {
    // The app saves right after loading. Keep the text that could not be read under a second key first
    // (one copy a day, the first one wins), and hold every save back until the seller has decided.
    try {
      const rescueKey = `${RESCUE_PREFIX}${new Date().toISOString().slice(0, 10)}`;
      if (storage.getItem(rescueKey) === null) storage.setItem(rescueKey, raw);
    } catch {
      /* storage full or read-only: nothing more can be kept */
    }
    unreadable.set(storage, raw);
    const fresh = createInitialState();
    const lang = /"language"\s*:\s*"(hi|hinglish)"/.exec(raw); // so the message can be shown in the seller's language
    if (lang) fresh.settings.language = lang[1];
    return fresh;
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  const migrated = migrate(state);
  if (storage && unreadable.has(storage)) {
    // The saved text could not be read: never write over it. Remember the settings, for a restore from that screen.
    heldSettings.set(storage, { raw: unreadable.get(storage), settings: migrated.settings });
    return migrated;
  }
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(migrated));
    } catch (err) {
      // Not saved (for example no room left). Tell the app, then fail for the caller as before, so nothing looks saved.
      try {
        if (saveFailedListener) saveFailedListener(err);
      } catch {
        /* a broken listener must not hide the real error */
      }
      throw err;
    }
  }
  return migrated;
}

let saveFailedListener = null;
/** One listener that is told about every save that could not be written (followup B3). Null switches it off.
 *  Returns the listener it replaced, so a caller can put it back. */
export function onSaveFailed(fn) {
  const previous = saveFailedListener;
  saveFailedListener = typeof fn === 'function' ? fn : null;
  return previous;
}

/** True when a save failed because the phone has no room left for this app's data (browsers name it differently). */
export function isStorageFull(err) {
  return Boolean(err) && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
}

export function updateSettings(state, patch, storage = globalThis.localStorage) {
  const current = migrate(state);
  const next = migrate({
    ...current,
    settings: {
      ...current.settings,
      ...(patch || {})
    }
  });
  return saveState(next, storage);
}

/**
 * Ask the browser to keep this site's data, so it is not cleared automatically when the phone runs low
 * on space. It cannot stop the seller from clearing it by hand. Never throws; true when the data is kept.
 */
export async function requestPersistentStorage(nav = globalThis.navigator) {
  try {
    if (!nav || !nav.storage || typeof nav.storage.persist !== 'function') return false;
    if (typeof nav.storage.persisted === 'function' && (await nav.storage.persisted())) return true;
    return Boolean(await nav.storage.persist());
  } catch {
    return false;
  }
}

/**
 * The one "is this user Pro?" check; every Pro gate goes through it.
 * `isPro` is the Play subscription entitlement (set and cleared by billing);
 * `reviewerAccess` is the device-local reviewer unlock (lib/reviewer.js), which billing never touches.
 * `proHold` ('' | 'off' | 'paused') is set only by the shared Pro check (lib/pro-gate.js), and only for a
 * correctly signed "no" or a confirmed answer that ran out more than 14 days ago. It holds the subscription's
 * Pro back without changing `isPro` or anything the user made, and never touches reviewer access.
 * It is always '' while PRO_CHECK_PUBLIC_KEY is empty.
 */
export function hasPro(settings) {
  return Boolean(settings && ((settings.isPro && !settings.proHold) || settings.reviewerAccess));
}

export function getActiveLeadCount(state) {
  const current = migrate(state);
  return current.leads.filter((l) => l.status === 'active').length;
}

export function canAddActiveLead(state) {
  const current = migrate(state);
  if (hasPro(current.settings)) return true;
  return getActiveLeadCount(current) < FREE_ACTIVE_LEAD_LIMIT;
}

export function getPriorityLeadCount(state) {
  const current = migrate(state);
  return current.leads.filter((l) => l.status === 'active' && l.priority).length;
}

export function canAddTag(state) {
  const current = migrate(state);
  if (hasPro(current.settings)) return true;
  return current.tags.length < FREE_TAG_LIMIT;
}

export function addTag(state, tagName, storage = globalThis.localStorage) {
  const current = migrate(state);
  const cleanName = String(tagName || '').trim();
  if (!cleanName) {
    throw new Error('Tag name cannot be empty');
  }
  if (current.tags.some((t) => t.name.toLowerCase() === cleanName.toLowerCase())) {
    return current;
  }
  if (!canAddTag(current)) {
    const err = new Error(`Free plan supports up to ${FREE_TAG_LIMIT} active tags. Upgrade to Pro.`);
    err.code = 'PRO_TAG_LIMIT';
    throw err;
  }
  const next = migrate({
    ...current,
    tags: [...current.tags, { id: makeId('tag'), name: cleanName }]
  });
  return saveState(next, storage);
}

/**
 * Create a new lead with initial 'Lead added' event.
 * Enforces 50 active leads free cap and 3 priority leads free cap unless `hasPro(settings)` is true.
 */
export function createLead(state, input, storage = globalThis.localStorage, nowMs = Date.now()) {
  const current = migrate(state);
  if (!canAddActiveLead(current)) {
    const err = new Error(`Free plan limit of ${FREE_ACTIVE_LEAD_LIMIT} active leads reached. Upgrade to Kal Pakka Pro.`);
    err.code = 'PRO_LIMIT_REACHED';
    throw err;
  }

  const wantsPriority = Boolean(input?.priority);
  if (wantsPriority && !hasPro(current.settings) && getPriorityLeadCount(current) >= FREE_PRIORITY_LIMIT) {
    const err = new Error(`Free plan supports up to ${FREE_PRIORITY_LIMIT} priority leads. Upgrade to Pro.`);
    err.code = 'PRO_PRIORITY_LIMIT';
    throw err;
  }

  const now = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  const followUpDays = Number.isFinite(Number(input?.followUpDays))
    ? Number(input.followUpDays)
    : current.settings.defaultFollowUpDays;
  const nextFollowUpAt =
    input?.nextFollowUpAt !== undefined
      ? Number(input.nextFollowUpAt)
      : now + followUpDays * DAY_MS;

  const lead = normalizeLead({
    id: input?.id || makeId('lead'),
    name: String(input?.name || '').trim() || 'New lead',
    handle: String(input?.handle || '').trim(),
    source: input?.source || 'whatsapp',
    interest: String(input?.interest || '').trim(),
    status: 'active',
    priority: wantsPriority,
    tags: Array.isArray(input?.tags) ? input.tags : [],
    createdAt: now,
    nextFollowUpAt,
    lastContactedAt: now
  });

  const initialEvent = normalizeEvent({
    id: makeId('evt'),
    leadId: lead.id,
    at: now,
    kind: 'note',
    text: 'Lead added'
  });

  const next = migrate({
    ...current,
    leads: [lead, ...current.leads],
    events: [initialEvent, ...current.events]
  });
  return saveState(next, storage);
}

/**
 * Append a history event and mirror SQLite trigger `trg_event_touch`
 * (updates `lead.lastContactedAt` when `kind` is `'contacted'` or `'note'`).
 * Supports both `logLeadEvent(state, { leadId, kind, text, at }, storage)`
 * and `logLeadEvent(state, leadId, kind, text, storage, at)`.
 */
export function logLeadEvent(state, arg1, arg2, arg3, arg4, arg5) {
  const current = migrate(state);
  let leadId, kind, text, at, storage;
  let by = current.settings.deviceName || undefined;
  if (arg1 && typeof arg1 === 'object') {
    leadId = arg1.leadId;
    kind = arg1.kind || 'note';
    text = arg1.text || '';
    at = arg1.at !== undefined ? arg1.at : Date.now();
    if (arg1.by) by = arg1.by;
    storage = arg2 !== undefined ? arg2 : globalThis.localStorage;
  } else {
    leadId = arg1;
    kind = arg2 || 'note';
    text = arg3 || '';
    storage = arg4 !== undefined ? arg4 : globalThis.localStorage;
    at = arg5 !== undefined ? arg5 : Date.now();
  }
  const ts = at instanceof Date ? at.getTime() : Number(at);
  const evt = normalizeEvent({
    id: makeId('evt'),
    leadId,
    at: ts,
    kind,
    text,
    by
  });

  const shouldTouch = kind === 'contacted' || kind === 'note' || kind === 'replied';
  const movesStage = kind === 'contacted' || kind === 'replied';
  const nextLeads = current.leads.map((l) => {
    if (l.id !== leadId) return l;
    const stage = movesStage ? stageAfterOutcome(l.stage, kind) : l.stage;
    return shouldTouch ? { ...l, stage, lastContactedAt: ts, updatedAt: ts } : { ...l, stage, updatedAt: ts };
  });

  return saveState(
    {
      ...current,
      leads: nextLeads,
      events: [evt, ...current.events]
    },
    storage
  );
}

/**
 * Update a lead's terminal or active status (`converted`, `not_interested`, `lost`, `active`)
 * and write a `status_change` history event.
 */
export function setLeadStatus(state, leadId, status, meta = {}, storage = globalThis.localStorage, nowMs = Date.now()) {
  const current = migrate(state);
  const ts = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  const isTerminal = ['converted', 'not_interested', 'lost'].includes(status);
  const convVal =
    typeof meta === 'number'
      ? meta
      : meta && meta.convertedValue !== undefined && meta.convertedValue !== null && meta.convertedValue !== ''
        ? Number(meta.convertedValue)
        : null;

  const nextLeads = current.leads.map((l) => {
    if (l.id !== leadId) return l;
    const outcome = status === 'converted' ? 'ordered' : status === 'active' ? 'reopen' : status;
    const updated = {
      ...l,
      status,
      stage: stageAfterOutcome(l.stage, outcome),
      updatedAt: ts,
      nextFollowUpAt: isTerminal ? null : l.nextFollowUpAt
    };
    if (status === 'converted') {
      updated.convertedAt = ts;
      if (convVal !== null && Number.isFinite(convVal) && convVal > 0) {
        updated.convertedValue = Math.round(convVal);
      }
    }
    return updated;
  });

  const labelMap = {
    converted: convVal ? `Marked as Converted (₹${Math.round(convVal)})` : 'Marked as Converted',
    not_interested: 'Marked as Not interested',
    lost: 'Marked as Lost',
    active: 'Reopened as Active'
  };

  const evt = normalizeEvent({
    id: makeId('evt'),
    leadId,
    at: ts,
    kind: 'status_change',
    text: labelMap[status] || `Status changed to ${status}`,
    by: current.settings.deviceName || undefined
  });

  return saveState(
    {
      ...current,
      leads: nextLeads,
      events: [evt, ...current.events]
    },
    storage
  );
}

export const updateLeadStatus = setLeadStatus;

/**
 * Archive or unarchive a lead.
 */
export function archiveLead(state, leadId, archived = true, storage = globalThis.localStorage) {
  const current = migrate(state);
  const nextLeads = current.leads.map((l) =>
    l.id === leadId ? { ...l, archived: Boolean(archived), updatedAt: Date.now() } : l
  );
  return saveState({ ...current, leads: nextLeads }, storage);
}

/**
 * Reschedule a lead's `nextFollowUpAt` (accepts either a relative day count <= 365 or an epoch timestamp)
 * and record a `follow_up_set` event.
 */
export function rescheduleFollowUp(state, leadId, nextFollowUpAtOrDays, storage = globalThis.localStorage, nowMs = Date.now()) {
  const current = migrate(state);
  const ts = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  const rawNum = nextFollowUpAtOrDays instanceof Date ? nextFollowUpAtOrDays.getTime() : Number(nextFollowUpAtOrDays);
  const targetMs = rawNum <= 365 ? ts + rawNum * DAY_MS : rawNum;

  const nextLeads = current.leads.map((l) => {
    if (l.id !== leadId) return l;
    return {
      ...l,
      status: 'active',
      nextFollowUpAt: targetMs,
      updatedAt: ts
    };
  });

  const dStr = new Date(targetMs).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const evt = normalizeEvent({
    id: makeId('evt'),
    leadId,
    at: ts,
    kind: 'follow_up_set',
    text: `Follow-up rescheduled to ${dStr}`,
    by: current.settings.deviceName || undefined
  });

  return saveState(
    {
      ...current,
      leads: nextLeads,
      events: [evt, ...current.events]
    },
    storage
  );
}

/** True when the seller marked this lead "Do not contact". */
export function isDoNotContact(lead) {
  return Boolean(lead && lead.doNotContact === true);
}

/**
 * Mark a lead "Do not contact" (`on` true) or remove the mark. Writes the lead's field and a history entry
 * (see doNotContactMarks), and counts as a change of the lead, so it syncs.
 */
export function setDoNotContact(state, leadId, on, storage = globalThis.localStorage, nowMs = Date.now()) {
  const current = migrate(state);
  const ts = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  if (!current.leads.some((l) => l.id === leadId)) return current;
  const nextLeads = current.leads.map((l) => {
    if (l.id !== leadId) return l;
    const { doNotContact, ...rest } = l;
    return on ? { ...rest, doNotContact: true, updatedAt: ts } : { ...rest, updatedAt: ts };
  });
  const evt = normalizeEvent({
    id: makeId(on ? 'dnc1' : 'dnc0'),
    leadId,
    // The newest entry decides, so this one must come after the lead's last mark even when this phone's
    // clock is behind the phone that set it.
    at: Math.max(ts, (doNotContactMarks(current.events).get(leadId)?.at ?? -Infinity) + 1),
    kind: 'status_change',
    text: on ? 'Marked as Do not contact' : 'Do not contact mark removed',
    by: current.settings.deviceName || undefined
  });
  return saveState({ ...current, leads: nextLeads, events: [evt, ...current.events] }, storage);
}

export function getLeadEvents(state, leadId) {
  const current = migrate(state);
  return current.events
    .filter((e) => e.leadId === leadId)
    .slice()
    .sort((a, b) => b.at - a.at)
    .map((e) => ({
      ...e,
      createdAt: e.at,
      body: e.text
    }));
}

export function seedSampleLeads(state, storage = globalThis.localStorage, anchorNowMs = Date.now()) {
  const current = migrate(state);
  const { leads, events, tags } = buildSeedDataset(anchorNowMs);
  const next = migrate({
    ...current,
    leads,
    events,
    tags,
    settings: {
      ...current.settings,
      hasOnboarded: true
    }
  });
  return saveState(next, storage);
}

/**
 * Wipe everything from storage and return a fresh initial state (onboarding shows again).
 */
export function clearAllData(storage = globalThis.localStorage) {
  if (storage && typeof storage.removeItem === 'function') {
    unreadable.delete(storage);
    storage.removeItem(STORAGE_KEY);
    // "Delete all data" also removes the rescue copies loadState keeps of a list it could not read.
    for (let i = Number(storage.length || 0) - 1; i >= 0 && typeof storage.key === 'function'; i -= 1) {
      const k = storage.key(i);
      if (k && k.startsWith(`${STORAGE_KEY}.broken-`)) storage.removeItem(k);
    }
  }
  return createInitialState();
}

/**
 * Backup payload: full state minus the on-device cloud key, the reviewer unlock and the Pro check's hold
 * (none of them leaves this phone in a file/vault).
 */
export function backupPayload(state) {
  const clean = migrate(state);
  const { cloud, reviewerAccess, proHold, ...settings } = clean.settings;
  return { ...clean, settings: { ...settings, cloud: { vaultId: cloud.vaultId, salt: cloud.salt, keyB64: null, autoSync: false, lastSyncAt: 0 } } };
}

export function exportBackupJson(state) {
  return JSON.stringify(backupPayload(state), null, 2);
}

/**
 * Restore a backup file over this phone's list. `confirmReplace(have, incoming)` is asked first when this
 * phone already holds leads (the two lead counts); when it returns false nothing changes and null is returned.
 * `opts.proCheckOn` (default: whether this build has the shared Pro check switched on) decides what happens to
 * Pro: with the check on, a backup file cannot carry Pro in and the phone keeps its own; with it off, as before.
 */
export function importBackupJson(jsonString, storage = globalThis.localStorage, confirmReplace = null, opts = {}) {
  if (typeof jsonString !== 'string' || !jsonString.trim()) {
    throw new Error('Backup content must be a non-empty JSON string');
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid JSON in backup file');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Backup root must be a JSON object');
  }
  if (!Array.isArray(parsed.leads)) {
    throw new Error('Backup missing required leads array');
  }
  const migrated = migrate(parsed);
  const loaded = loadState(storage);
  // After a failed load `loaded` is an empty list with default settings, which would switch Pro and cloud sync off
  // on this phone. Its own settings are then taken from what is still known of them.
  const own = loadFailure(storage) ? ownSettingsAfterLoadFailure(storage) : null;
  const current = own ? { ...loaded, settings: { ...loaded.settings, ...own } } : loaded;
  if (confirmReplace && current.leads.length > 0 && !confirmReplace(current.leads.length, migrated.leads.length)) return null;
  // The reviewer unlock is per device: never taken from a backup file, and a restore keeps this device's own.
  migrated.settings.reviewerAccess = current.settings.reviewerAccess;
  // Cloud sync is per device too. The file carries a vault code but no key, so taking it would stop sync without a word.
  migrated.settings.cloud = current.settings.cloud;
  // The Pro check's hold is per device as well: never taken from a file.
  migrated.settings.proHold = current.settings.proHold;
  // With the shared Pro check switched on, Pro is per device too: a file cannot carry it in (or take it away).
  const proCheckOn = opts.proCheckOn === undefined ? Boolean(PRO_CHECK_PUBLIC_KEY && PRO_CHECK_URL) : Boolean(opts.proCheckOn);
  // After a failed load, a phone that is known to be Pro also stays Pro when the file says otherwise.
  if (proCheckOn || (own && own.isPro)) {
    migrated.settings.isPro = current.settings.isPro;
    migrated.settings.proPlan = current.settings.proPlan ?? null;
  }
  // After a failed load the file may only replace the unreadable text once a copy of that text is kept.
  if (!releaseUnreadable(storage)) throw Object.assign(new Error('No copy of the unreadable list could be kept'), { code: 'COPY_NOT_KEPT' });
  return saveState(migrated, storage);
}

/**
 * One quoted CSV cell. A cell that starts with = + - @, tab or carriage return would be run as a formula
 * by Excel or Google Sheets, so it gets a leading single quote and stays text. A plain phone number
 * (+62 812 ..., only digits, spaces, brackets, dots and dashes after the plus) cannot hold a formula and is left as it is.
 */
function csvCell(value) {
  const s = String(value);
  const risky = /^[=+\-@\t\r]/.test(s) && !/^\+[\d\s().-]+$/.test(s);
  return `"${(risky ? `'${s}` : s).replace(/"/g, '""')}"`;
}

export function exportLeadsCsv(state) {
  const current = migrate(state);
  if (!hasPro(current.settings)) {
    const err = new Error('CSV export requires Kal Pakka Pro');
    err.code = 'PRO_REQUIRED';
    throw err;
  }
  const header = ['Name', 'Handle', 'Source', 'Status', 'Priority', 'Interest', 'Tags', 'ConvertedValue', 'DoNotContact'];
  const rows = [header.join(',')];
  for (const l of current.leads) {
    rows.push(
      [
        csvCell(l.name),
        csvCell(l.handle),
        l.source,
        l.status,
        l.priority ? '1' : '0',
        csvCell(l.interest),
        csvCell(l.tags.join(';')),
        l.convertedValue ?? '',
        l.doNotContact ? '1' : '0'
      ].join(',')
    );
  }
  return rows.join('\n');
}
