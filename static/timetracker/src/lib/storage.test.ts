import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  isSavedViewSettings,
  loadLastSettings,
  loadPreferences,
  loadSavedViews,
  saveLastSettings,
  savePreferences,
  saveSavedViews,
  storageKey,
} from './storage';
import type { SavedView, SavedViewSettings } from '../types';

class MemoryStorage {
  data = new Map<string, string>();
  throwOnSet = false;
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    if (this.throwOnSet) throw new Error('QuotaExceededError');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

let mem: MemoryStorage;
const g = globalThis as { localStorage?: unknown };

beforeEach(() => {
  mem = new MemoryStorage();
  g.localStorage = mem;
});
afterEach(() => {
  delete g.localStorage;
});

const settings: SavedViewSettings = {
  view: 'pivot',
  preset: 'thisMonth',
  filters: { projectKeys: ['WEB'], accountIds: [], issueKeys: [], commentContains: '' },
  pivot: { rowsBy: 'person', subRowsBy: 'none', colsBy: 'project' },
  timesheet: { groupBy: 'person' },
};

describe('storageKey', () => {
  it('namespaces by account', () => {
    expect(storageKey('acc1', 'prefs')).not.toBe(storageKey('acc2', 'prefs'));
    expect(storageKey('acc1', 'prefs')).not.toBe(storageKey('acc1', 'views'));
    expect(storageKey('acc1', 'last')).toContain('acc1');
  });
});

describe('preferences', () => {
  it('defaults when nothing is stored', () => {
    expect(loadPreferences('a')).toEqual(DEFAULT_PREFERENCES);
  });

  it('round-trips and is per account', () => {
    savePreferences('a', { durationFormat: 'decimal', targetHoursPerDay: 7.5, showEmptyPeople: false, hideWeekends: true });
    expect(loadPreferences('a')).toEqual({ durationFormat: 'decimal', targetHoursPerDay: 7.5, showEmptyPeople: false, hideWeekends: true });
    expect(loadPreferences('b')).toEqual(DEFAULT_PREFERENCES);
  });

  it('ignores invalid fields individually', () => {
    mem.setItem(storageKey('a', 'prefs'), JSON.stringify({ durationFormat: 'days', targetHoursPerDay: 99, showEmptyPeople: false, hideWeekends: 'yes' }));
    expect(loadPreferences('a')).toEqual({ ...DEFAULT_PREFERENCES, showEmptyPeople: false });
    mem.setItem(storageKey('a', 'prefs'), '{not json');
    expect(loadPreferences('a')).toEqual(DEFAULT_PREFERENCES);
    mem.setItem(storageKey('a', 'prefs'), '[1,2]');
    expect(loadPreferences('a')).toEqual(DEFAULT_PREFERENCES);
  });

  it('never throws when storage is missing or full', () => {
    mem.throwOnSet = true;
    expect(() => savePreferences('a', DEFAULT_PREFERENCES)).not.toThrow();
    delete g.localStorage;
    expect(loadPreferences('a')).toEqual(DEFAULT_PREFERENCES);
    expect(() => saveSavedViews('a', [])).not.toThrow();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    expect(loadSavedViews('a')).toEqual([]);
    expect(() => saveLastSettings('a', settings)).not.toThrow();
    delete g.localStorage;
  });
});

describe('saved views and last settings', () => {
  it('round-trip valid views and drop invalid ones', () => {
    const good: SavedView = { id: 'v1', name: 'Monthly', createdAt: '2026-12-01T10:00:00.000Z', settings };
    mem.setItem(storageKey('a', 'views'), JSON.stringify([good, { id: 'v2', name: 'Broken', createdAt: 'x', settings: { view: 'chart' } }, 42]));
    expect(loadSavedViews('a')).toEqual([good]);
    saveSavedViews('a', [good, { ...good, id: 'v3' }]);
    expect(loadSavedViews('a').map((v) => v.id)).toEqual(['v1', 'v3']);
  });

  it('last settings are validated', () => {
    expect(loadLastSettings('a')).toBeNull();
    saveLastSettings('a', settings);
    expect(loadLastSettings('a')).toEqual(settings);
    mem.setItem(storageKey('a', 'last'), JSON.stringify({ ...settings, view: 'old' }));
    expect(loadLastSettings('a')).toBeNull();
  });
});

describe('isSavedViewSettings', () => {
  it('accepts valid settings', () => {
    expect(isSavedViewSettings(settings)).toBe(true);
    expect(isSavedViewSettings({ ...settings, preset: 'custom', range: { startDate: '2026-12-01', endDate: '2026-12-15' } })).toBe(true);
  });

  it('rejects invalid shapes', () => {
    expect(isSavedViewSettings(null)).toBe(false);
    expect(isSavedViewSettings({ ...settings, preset: 'custom' })).toBe(false);
    expect(isSavedViewSettings({ ...settings, preset: 'custom', range: { startDate: '2026-12-15', endDate: '2026-12-01' } })).toBe(false);
    expect(isSavedViewSettings({ ...settings, preset: 'custom', range: { startDate: '2026-02-30', endDate: '2026-03-01' } })).toBe(false);
    expect(isSavedViewSettings({ ...settings, preset: 'yesterday' })).toBe(false);
    expect(isSavedViewSettings({ ...settings, filters: { ...settings.filters, projectKeys: [1] } })).toBe(false);
    expect(isSavedViewSettings({ ...settings, filters: { projectKeys: [], accountIds: [], issueKeys: [] } })).toBe(false);
    expect(isSavedViewSettings({ ...settings, pivot: { ...settings.pivot, rowsBy: 'none' } })).toBe(false);
    expect(isSavedViewSettings({ ...settings, pivot: { ...settings.pivot, colsBy: 'galaxy' } })).toBe(false);
    expect(isSavedViewSettings({ ...settings, timesheet: { groupBy: 'project' } })).toBe(false);
  });
});
