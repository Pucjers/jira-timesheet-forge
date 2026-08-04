import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayOfWeek,
  detectPreset,
  diffDays,
  eachDay,
  formatDayMonth,
  formatLongDate,
  formatMonth,
  formatRangeLabel,
  isValidIsoDate,
  isWeekend,
  isoWeek,
  monthEnd,
  monthKey,
  monthStart,
  normalizeRange,
  presetRange,
  shiftRange,
  weekEnd,
  weekStart,
  weekdayShort,
} from './dates';

describe('isValidIsoDate', () => {
  it('accepts real calendar days only', () => {
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2023-02-29')).toBe(false);
    expect(isValidIsoDate('2000-02-29')).toBe(true);
    expect(isValidIsoDate('1900-02-29')).toBe(false);
    expect(isValidIsoDate('2024-04-31')).toBe(false);
    expect(isValidIsoDate('2024-13-01')).toBe(false);
    expect(isValidIsoDate('2024-00-10')).toBe(false);
    expect(isValidIsoDate('2024-1-1')).toBe(false);
    expect(isValidIsoDate('2024-01-01T00:00')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });
});

describe('day arithmetic', () => {
  it('adds days across month, year and leap boundaries', () => {
    expect(addDays('2024-01-31', 1)).toBe('2024-02-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2023-02-28', 1)).toBe('2023-03-01');
    expect(addDays('2024-12-31', 1)).toBe('2025-01-01');
    expect(addDays('2025-01-01', -1)).toBe('2024-12-31');
    expect(addDays('2024-03-31', -31)).toBe('2024-02-29');
    expect(addDays('2024-03-10', 0)).toBe('2024-03-10');
  });

  it('is not affected by DST transitions (calendar arithmetic only)', () => {
    expect(addDays('2024-03-30', 1)).toBe('2024-03-31');
    expect(addDays('2024-03-31', 1)).toBe('2024-04-01');
    expect(addDays('2024-10-27', 1)).toBe('2024-10-28');
    expect(diffDays('2024-03-30', '2024-04-01')).toBe(2);
  });

  it('diffDays', () => {
    expect(diffDays('2024-01-01', '2024-01-03')).toBe(2);
    expect(diffDays('2024-01-03', '2024-01-01')).toBe(-2);
    expect(diffDays('2024-01-01', '2025-01-01')).toBe(366);
  });

  it('eachDay is inclusive and empty when reversed', () => {
    expect(eachDay('2024-02-27', '2024-03-01')).toEqual(['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01']);
    expect(eachDay('2024-01-01', '2024-01-01')).toEqual(['2024-01-01']);
    expect(eachDay('2024-01-02', '2024-01-01')).toEqual([]);
  });

  it('weekdays', () => {
    expect(dayOfWeek('2026-12-07')).toBe(0); // Monday
    expect(dayOfWeek('2026-12-13')).toBe(6); // Sunday
    expect(dayOfWeek('1970-01-01')).toBe(3); // Thursday
    expect(dayOfWeek('1969-12-29')).toBe(0); // before the epoch
    expect(isWeekend('2026-12-12')).toBe(true);
    expect(isWeekend('2026-12-11')).toBe(false);
    expect(weekdayShort('2026-12-02')).toBe('Wed');
  });
});

describe('weeks and months', () => {
  it('ISO week bounds', () => {
    expect(weekStart('2026-12-09')).toBe('2026-12-07');
    expect(weekEnd('2026-12-09')).toBe('2026-12-13');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(weekStart('2025-01-01')).toBe('2024-12-30');
    expect(weekEnd('2024-12-30')).toBe('2025-01-05');
  });

  it('ISO week numbers around New Year', () => {
    expect(isoWeek('2020-12-31')).toEqual({ year: 2020, week: 53 });
    expect(isoWeek('2021-01-03')).toEqual({ year: 2020, week: 53 });
    expect(isoWeek('2021-01-04')).toEqual({ year: 2021, week: 1 });
    expect(isoWeek('2024-12-30')).toEqual({ year: 2025, week: 1 });
    expect(isoWeek('2025-12-29')).toEqual({ year: 2026, week: 1 });
    expect(isoWeek('2026-12-31')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-01')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2026-12-02')).toEqual({ year: 2026, week: 49 });
    expect(isoWeek('2023-01-01')).toEqual({ year: 2022, week: 52 });
  });

  it('month bounds, including leap years', () => {
    expect(monthStart('2024-02-17')).toBe('2024-02-01');
    expect(monthEnd('2024-02-17')).toBe('2024-02-29');
    expect(monthEnd('2023-02-17')).toBe('2023-02-28');
    expect(monthEnd('2100-02-01')).toBe('2100-02-28');
    expect(monthEnd('2024-04-01')).toBe('2024-04-30');
    expect(monthEnd('2024-12-05')).toBe('2024-12-31');
    expect(monthKey('2024-12-05')).toBe('2024-12');
  });
});

describe('presets', () => {
  const today = '2026-12-09'; // Wednesday

  it('computes ranges relative to today', () => {
    expect(presetRange('thisWeek', today)).toEqual({ startDate: '2026-12-07', endDate: '2026-12-13' });
    expect(presetRange('lastWeek', today)).toEqual({ startDate: '2026-11-30', endDate: '2026-12-06' });
    expect(presetRange('thisMonth', today)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
    expect(presetRange('lastMonth', today)).toEqual({ startDate: '2026-11-01', endDate: '2026-11-30' });
  });

  it('handles January (last month is December of the previous year)', () => {
    expect(presetRange('lastMonth', '2027-01-15')).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
    expect(presetRange('lastWeek', '2027-01-01')).toEqual({ startDate: '2026-12-21', endDate: '2026-12-27' });
  });

  it('detects presets', () => {
    expect(detectPreset({ startDate: '2026-12-07', endDate: '2026-12-13' }, today)).toBe('thisWeek');
    expect(detectPreset({ startDate: '2026-11-30', endDate: '2026-12-06' }, today)).toBe('lastWeek');
    expect(detectPreset({ startDate: '2026-12-01', endDate: '2026-12-31' }, today)).toBe('thisMonth');
    expect(detectPreset({ startDate: '2026-11-01', endDate: '2026-11-30' }, today)).toBe('lastMonth');
    expect(detectPreset({ startDate: '2026-12-01', endDate: '2026-12-30' }, today)).toBe('custom');
  });
});

describe('shiftRange', () => {
  it('shifts whole weeks by N weeks', () => {
    expect(shiftRange({ startDate: '2026-12-07', endDate: '2026-12-13' }, 1)).toEqual({ startDate: '2026-12-14', endDate: '2026-12-20' });
    expect(shiftRange({ startDate: '2026-12-07', endDate: '2026-12-20' }, -1)).toEqual({ startDate: '2026-11-23', endDate: '2026-12-06' });
    expect(shiftRange({ startDate: '2026-12-28', endDate: '2027-01-03' }, 1)).toEqual({ startDate: '2027-01-04', endDate: '2027-01-10' });
  });

  it('shifts whole months landing on whole months', () => {
    expect(shiftRange({ startDate: '2024-01-01', endDate: '2024-01-31' }, 1)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(shiftRange({ startDate: '2023-01-01', endDate: '2023-01-31' }, 1)).toEqual({ startDate: '2023-02-01', endDate: '2023-02-28' });
    expect(shiftRange({ startDate: '2024-03-01', endDate: '2024-03-31' }, -1)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(shiftRange({ startDate: '2026-12-01', endDate: '2026-12-31' }, 1)).toEqual({ startDate: '2027-01-01', endDate: '2027-01-31' });
    expect(shiftRange({ startDate: '2027-01-01', endDate: '2027-01-31' }, -1)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
    // Quarter
    expect(shiftRange({ startDate: '2024-01-01', endDate: '2024-03-31' }, 1)).toEqual({ startDate: '2024-04-01', endDate: '2024-06-30' });
    // February 2021 starts on Monday and ends on Sunday: still treated as a month.
    expect(shiftRange({ startDate: '2021-02-01', endDate: '2021-02-28' }, 1)).toEqual({ startDate: '2021-03-01', endDate: '2021-03-31' });
  });

  it('shifts anything else by its length in days', () => {
    expect(shiftRange({ startDate: '2024-01-31', endDate: '2024-02-02' }, 1)).toEqual({ startDate: '2024-02-03', endDate: '2024-02-05' });
    expect(shiftRange({ startDate: '2024-01-10', endDate: '2024-01-10' }, -1)).toEqual({ startDate: '2024-01-09', endDate: '2024-01-09' });
    expect(shiftRange({ startDate: '2024-01-15', endDate: '2024-02-14' }, 1)).toEqual({ startDate: '2024-02-15', endDate: '2024-03-16' });
  });

  it('normalizes reversed ranges', () => {
    expect(normalizeRange({ startDate: '2024-02-01', endDate: '2024-01-01' })).toEqual({ startDate: '2024-01-01', endDate: '2024-02-01' });
    expect(normalizeRange({ startDate: '2024-01-01', endDate: '2024-02-01' })).toEqual({ startDate: '2024-01-01', endDate: '2024-02-01' });
  });
});

describe('labels', () => {
  it('formats days and months', () => {
    expect(formatDayMonth('2026-12-02')).toBe('2 Dec');
    expect(formatLongDate('2026-12-02')).toBe('Wed, 2 Dec 2026');
    expect(formatMonth('2026-12')).toBe('Dec 2026');
    expect(formatMonth('2026-01-15')).toBe('Jan 2026');
  });

  it('formats range labels', () => {
    expect(formatRangeLabel({ startDate: '2026-12-01', endDate: '2026-12-07' })).toBe('1 – 7 Dec 2026');
    expect(formatRangeLabel({ startDate: '2026-11-28', endDate: '2026-12-04' })).toBe('28 Nov – 4 Dec 2026');
    expect(formatRangeLabel({ startDate: '2026-12-28', endDate: '2027-01-03' })).toBe('28 Dec 2026 – 3 Jan 2027');
    expect(formatRangeLabel({ startDate: '2026-12-02', endDate: '2026-12-02' })).toBe('2 Dec 2026');
    expect(formatRangeLabel({ startDate: '2026-12-01', endDate: '2026-12-31' })).toBe('Dec 2026');
    expect(formatRangeLabel({ startDate: '2024-02-01', endDate: '2024-02-29' })).toBe('Feb 2024');
  });
});
