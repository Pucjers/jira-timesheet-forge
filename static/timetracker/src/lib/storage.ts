// Browser localStorage persistence for preferences, the last-used settings and
// saved views. Per browser and per user; needs no Forge scope. Every access is
// wrapped so a blocked or full storage never breaks the app.
import { isValidIsoDate } from './dates';
import type { Dimension, Preferences, SavedView, SavedViewSettings } from '../types';

export const DEFAULT_PREFERENCES: Preferences = {
  durationFormat: 'hm',
  targetHoursPerDay: 8,
  showEmptyPeople: true,
  hideWeekends: false,
};

const PREFIX = 'timeReport.v1';

/** Keys are namespaced by accountId so people sharing a browser do not share views. */
export function storageKey(accountId: string, name: 'prefs' | 'views' | 'last'): string {
  return `${PREFIX}:${accountId || 'anonymous'}:${name}`;
}

function storage(): Storage | null {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    return s ?? null;
  } catch {
    return null; // accessing localStorage can throw in sandboxed iframes
  }
}

function readJson(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    if (raw == null) return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage blocked: preferences are a convenience, ignore.
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function loadPreferences(accountId: string): Preferences {
  const v = readJson(storageKey(accountId, 'prefs'));
  const prefs: Preferences = { ...DEFAULT_PREFERENCES };
  if (!isObject(v)) return prefs;
  if (v.durationFormat === 'hm' || v.durationFormat === 'decimal') prefs.durationFormat = v.durationFormat;
  if (typeof v.targetHoursPerDay === 'number' && Number.isFinite(v.targetHoursPerDay) && v.targetHoursPerDay >= 0 && v.targetHoursPerDay <= 24) {
    prefs.targetHoursPerDay = v.targetHoursPerDay;
  }
  if (typeof v.showEmptyPeople === 'boolean') prefs.showEmptyPeople = v.showEmptyPeople;
  if (typeof v.hideWeekends === 'boolean') prefs.hideWeekends = v.hideWeekends;
  return prefs;
}

export function savePreferences(accountId: string, prefs: Preferences): void {
  writeJson(storageKey(accountId, 'prefs'), prefs);
}

function isSavedView(v: unknown): v is SavedView {
  return (
    isObject(v) &&
    typeof v.id === 'string' &&
    v.id !== '' &&
    typeof v.name === 'string' &&
    typeof v.createdAt === 'string' &&
    isSavedViewSettings(v.settings)
  );
}

export function loadSavedViews(accountId: string): SavedView[] {
  const v = readJson(storageKey(accountId, 'views'));
  if (!Array.isArray(v)) return [];
  return v.filter(isSavedView);
}

export function saveSavedViews(accountId: string, views: SavedView[]): void {
  writeJson(storageKey(accountId, 'views'), views);
}

/** Last-used settings, restored on next visit (validated; invalid/old data is ignored). */
export function loadLastSettings(accountId: string): SavedViewSettings | null {
  const v = readJson(storageKey(accountId, 'last'));
  return isSavedViewSettings(v) ? v : null;
}

export function saveLastSettings(accountId: string, settings: SavedViewSettings): void {
  writeJson(storageKey(accountId, 'last'), settings);
}

const DIMENSIONS: ReadonlySet<string> = new Set<Dimension>([
  'none',
  'person',
  'project',
  'issue',
  'issuetype',
  'parent',
  'label',
  'component',
  'status',
  'day',
  'week',
  'month',
]);
const PRESETS: ReadonlySet<string> = new Set(['thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'custom']);

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isDateRange(v: unknown): boolean {
  return (
    isObject(v) &&
    typeof v.startDate === 'string' &&
    typeof v.endDate === 'string' &&
    isValidIsoDate(v.startDate) &&
    isValidIsoDate(v.endDate) &&
    v.startDate <= v.endDate
  );
}

/** Validate an unknown value as SavedViewSettings (used for stored data). */
export function isSavedViewSettings(v: unknown): v is SavedViewSettings {
  if (!isObject(v)) return false;
  if (v.view !== 'timesheet' && v.view !== 'pivot') return false;
  if (typeof v.preset !== 'string' || !PRESETS.has(v.preset)) return false;
  if (v.preset === 'custom' && !isDateRange(v.range)) return false;
  if (v.range !== undefined && !isDateRange(v.range)) return false;

  const f = v.filters;
  if (
    !isObject(f) ||
    !isStringArray(f.projectKeys) ||
    !isStringArray(f.accountIds) ||
    !isStringArray(f.issueKeys) ||
    typeof f.commentContains !== 'string'
  ) {
    return false;
  }

  const p = v.pivot;
  if (!isObject(p)) return false;
  if (typeof p.rowsBy !== 'string' || p.rowsBy === 'none' || !DIMENSIONS.has(p.rowsBy)) return false;
  if (typeof p.subRowsBy !== 'string' || !DIMENSIONS.has(p.subRowsBy)) return false;
  if (typeof p.colsBy !== 'string' || !DIMENSIONS.has(p.colsBy)) return false;

  const t = v.timesheet;
  if (!isObject(t) || (t.groupBy !== 'person' && t.groupBy !== 'issue')) return false;
  return true;
}
