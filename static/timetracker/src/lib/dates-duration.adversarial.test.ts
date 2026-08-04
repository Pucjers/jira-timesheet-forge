// Adversarial tests for calendar arithmetic and durations. Expected values are
// hard-coded or derived independently (e.g. by walking day by day), never
// from the function under test.
import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayOfWeek,
  detectPreset,
  diffDays,
  eachDay,
  formatRangeLabel,
  isoWeek,
  isValidIsoDate,
  monthEnd,
  monthStart,
  normalizeRange,
  presetRange,
  shiftRange,
  weekEnd,
  weekStart,
} from './dates';
import { formatDuration, formatDurationInput, parseDuration, secondsToDecimalHours } from './duration';

function ok(input: string): number {
  const r = parseDuration(input);
  if (!r.ok) throw new Error(`"${input}" was rejected: ${r.error}`);
  return r.seconds;
}
function rejected(input: string): string {
  const r = parseDuration(input);
  if (r.ok) throw new Error(`"${input}" was accepted as ${r.seconds}`);
  expect(r.error.length).toBeGreaterThan(10);
  expect(r.error).toMatch(/^[\x20-\x7e]+$/); // plain English, no stray characters
  return r.error;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

describe('ISO weeks', () => {
  // Hard-coded from the ISO-8601 calendar.
  const table: [string, number, number][] = [
    ['2020-12-31', 2020, 53],
    ['2021-01-01', 2020, 53],
    ['2021-01-03', 2020, 53],
    ['2021-01-04', 2021, 1],
    ['2024-12-29', 2024, 52],
    ['2024-12-30', 2025, 1],
    ['2025-12-28', 2025, 52],
    ['2025-12-29', 2026, 1],
    ['2026-12-31', 2026, 53],
    ['2027-01-03', 2026, 53],
    ['2027-01-04', 2027, 1],
    ['2015-12-31', 2015, 53],
    ['2016-01-03', 2015, 53],
    ['2008-12-29', 2009, 1],
    ['2010-01-03', 2009, 53],
    ['2024-02-29', 2024, 9],
  ];
  for (const [d, year, week] of table) {
    it(`${d} is ${year}-W${week}`, () => {
      expect(isoWeek(d)).toEqual({ year, week });
      expect(dayOfWeek(weekStart(d))).toBe(0);
      expect(dayOfWeek(weekEnd(d))).toBe(6);
      expect(diffDays(weekStart(d), weekEnd(d))).toBe(6);
      expect(weekStart(d) <= d && d <= weekEnd(d)).toBe(true);
    });
  }

  it('week numbers increase by one every Monday across 10 years (independent walk)', () => {
    let d = '2019-12-30'; // Monday of 2020-W01
    let expected = { year: 2020, week: 1 };
    for (let i = 0; i < 520; i++) {
      expect(isoWeek(d), d).toEqual(expected);
      for (let k = 1; k < 7; k++) expect(isoWeek(addDays(d, k))).toEqual(expected);
      const next = addDays(d, 7);
      const thursday = addDays(next, 3);
      const y = Number(thursday.slice(0, 4));
      expected = y !== expected.year ? { year: y, week: 1 } : { year: y, week: expected.week + 1 };
      d = next;
    }
  });
});

describe('calendar arithmetic', () => {
  it('addDays/diffDays agree with a day-by-day walk across leap years', () => {
    let d = '1999-12-25';
    for (let i = 0; i < 3000; i++) {
      expect(addDays('1999-12-25', i)).toBe(d);
      expect(diffDays('1999-12-25', d)).toBe(i);
      expect(isValidIsoDate(d)).toBe(true);
      // successor by hand
      const [y, m, day] = d.split('-').map(Number);
      const dim = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
      const n = day < dim ? [y, m, day + 1] : m < 12 ? [y, m + 1, 1] : [y + 1, 1, 1];
      d = `${n[0]}-${String(n[1]).padStart(2, '0')}-${String(n[2]).padStart(2, '0')}`;
    }
  });

  it('leap-year rules: 2000 and 2024 leap, 1900 and 2100 not', () => {
    expect(isValidIsoDate('2000-02-29')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('1900-02-29')).toBe(false);
    expect(isValidIsoDate('2100-02-29')).toBe(false);
    expect(monthEnd('2100-02-10')).toBe('2100-02-28');
    expect(monthEnd('2000-02-10')).toBe('2000-02-29');
    expect(isValidIsoDate('2024-04-31')).toBe(false);
    expect(isValidIsoDate('2024-1-01')).toBe(false);
    expect(isValidIsoDate('2024-01-01T00:00')).toBe(false);
  });

  it('eachDay is inclusive, empty when reversed, one day when equal', () => {
    expect(eachDay('2024-02-27', '2024-03-02')).toEqual(['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02']);
    expect(eachDay('2024-03-02', '2024-02-27')).toEqual([]);
    expect(eachDay('2024-03-02', '2024-03-02')).toEqual(['2024-03-02']);
  });
});

describe('presets and month shifting from the end of a month', () => {
  it('lastMonth from Jan 29/30/31 and Mar 29/30/31 never skips or clips a month', () => {
    expect(presetRange('lastMonth', '2024-01-31')).toEqual({ startDate: '2023-12-01', endDate: '2023-12-31' });
    expect(presetRange('lastMonth', '2024-03-29')).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(presetRange('lastMonth', '2024-03-30')).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(presetRange('lastMonth', '2023-03-31')).toEqual({ startDate: '2023-02-01', endDate: '2023-02-28' });
    expect(presetRange('thisMonth', '2024-02-29')).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
  });

  it('shifting whole months from Jan lands on whole Feb/Mar, never on Mar 2/3', () => {
    const jan = { startDate: '2024-01-01', endDate: '2024-01-31' };
    expect(shiftRange(jan, 1)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(shiftRange(shiftRange(jan, 1), 1)).toEqual({ startDate: '2024-03-01', endDate: '2024-03-31' });
    expect(shiftRange({ startDate: '2023-01-01', endDate: '2023-01-31' }, 1)).toEqual({ startDate: '2023-02-01', endDate: '2023-02-28' });
    expect(shiftRange({ startDate: '2024-03-01', endDate: '2024-03-31' }, -1)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(shiftRange({ startDate: '2024-01-01', endDate: '2024-01-31' }, -1)).toEqual({ startDate: '2023-12-01', endDate: '2023-12-31' });
    // two months Dec+Jan -> Feb+Mar
    expect(shiftRange({ startDate: '2023-12-01', endDate: '2024-01-31' }, 1)).toEqual({ startDate: '2024-02-01', endDate: '2024-03-31' });
    // a quarter
    expect(shiftRange({ startDate: '2024-10-01', endDate: '2024-12-31' }, 1)).toEqual({ startDate: '2025-01-01', endDate: '2025-03-31' });
  });

  it('a custom range from Jan 29/30/31 shifts by its length in days', () => {
    expect(shiftRange({ startDate: '2024-01-29', endDate: '2024-01-31' }, 1)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-03' });
    expect(shiftRange({ startDate: '2024-01-30', endDate: '2024-02-29' }, 1)).toEqual({ startDate: '2024-03-01', endDate: '2024-03-31' });
    expect(shiftRange({ startDate: '2024-01-31', endDate: '2024-01-31' }, -1)).toEqual({ startDate: '2024-01-30', endDate: '2024-01-30' });
  });

  it('a 2-week aligned range shifts by two weeks and stays aligned', () => {
    const r = { startDate: '2024-12-23', endDate: '2025-01-05' };
    const next = shiftRange(r, 1);
    expect(next).toEqual({ startDate: '2025-01-06', endDate: '2025-01-19' });
    expect(shiftRange(next, -1)).toEqual(r);
    expect(dayOfWeek(next.startDate)).toBe(0);
    expect(dayOfWeek(next.endDate)).toBe(6);
  });

  it('shift forward then back is the identity for many ranges', () => {
    const ranges = [
      { startDate: '2024-02-01', endDate: '2024-02-29' },
      { startDate: '2024-02-05', endDate: '2024-02-18' },
      { startDate: '2024-02-07', endDate: '2024-02-09' },
      { startDate: '2024-12-30', endDate: '2025-01-05' },
      { startDate: '2025-01-01', endDate: '2025-12-31' },
    ];
    for (const r of ranges) {
      expect(shiftRange(shiftRange(r, 1), -1)).toEqual(r);
      expect(shiftRange(shiftRange(r, -1), 1)).toEqual(r);
    }
  });

  it('reversed ranges are normalised before shifting and labelling', () => {
    const reversed = { startDate: '2024-01-31', endDate: '2024-01-01' };
    expect(normalizeRange(reversed)).toEqual({ startDate: '2024-01-01', endDate: '2024-01-31' });
    expect(shiftRange(reversed, 1)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(formatRangeLabel(reversed)).toBe('Jan 2024');
    expect(shiftRange({ startDate: '2024-01-10', endDate: '2024-01-08' }, 1)).toEqual({ startDate: '2024-01-11', endDate: '2024-01-13' });
  });

  it('detectPreset recognises presets and nothing else', () => {
    const today = '2024-03-31'; // Sunday
    expect(detectPreset({ startDate: '2024-03-25', endDate: '2024-03-31' }, today)).toBe('thisWeek');
    expect(detectPreset({ startDate: '2024-03-18', endDate: '2024-03-24' }, today)).toBe('lastWeek');
    expect(detectPreset({ startDate: '2024-03-01', endDate: '2024-03-31' }, today)).toBe('thisMonth');
    expect(detectPreset({ startDate: '2024-02-01', endDate: '2024-02-29' }, today)).toBe('lastMonth');
    expect(detectPreset({ startDate: '2024-03-01', endDate: '2024-03-30' }, today)).toBe('custom');
    expect(monthStart('2024-03-31')).toBe('2024-03-01');
  });
});

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

describe('parseDuration', () => {
  it('rounds half-minutes up consistently, whatever the notation (no float drift)', () => {
    // 61.5 minutes must give the same answer as 1h 1.5m and as 1.025h.
    expect(ok('61.5m')).toBe(62 * 60);
    expect(ok('1h 1.5m')).toBe(62 * 60);
    expect(ok('1.025h')).toBe(62 * 60);
    expect(ok('59.5m')).toBe(3600);
    expect(ok('0.5m')).toBe(60);
    // Every x.5 minute value from 0.5 to 1439.5 rounds up.
    for (let tenth = 5; tenth < 14400; tenth += 10) {
      const m = tenth / 10;
      expect(ok(`${m}m`), `${m}m`).toBe(Math.ceil(m) * 60);
    }
    // Every h + x.5m combination too.
    for (let h = 0; h < 24; h++) {
      for (let m = 0.5; m < 60; m += 1) {
        expect(ok(`${h}h ${m}m`), `${h}h ${m}m`).toBe((h * 60 + Math.ceil(m)) * 60);
      }
    }
  });

  it('every whole-minute value round-trips through formatDurationInput', () => {
    for (let minutes = 1; minutes <= 24 * 60; minutes++) {
      const text = formatDurationInput(minutes * 60);
      expect(ok(text), text).toBe(minutes * 60);
      // Decimal text has 0.01 h (0.6 min) resolution: parsing it back is off by at most one minute.
      const decimal = formatDuration(minutes * 60, 'decimal');
      expect(Math.abs(ok(decimal) - minutes * 60), decimal).toBeLessThanOrEqual(60);
    }
  });

  it('accepts minute amounts above 59 after hours, consistent with "90m" being accepted', () => {
    expect(ok('90m')).toBe(5400);
    expect(ok('1h 90m')).toBe(9000);
    expect(ok('1h90m')).toBe(9000);
    expect(ok('23h 60m')).toBe(24 * 3600);
    rejected('23h 61m');
  });

  it('is whitespace- and case-tolerant, including tabs and no-break spaces', () => {
    expect(ok('  1H 30M  ')).toBe(5400);
    expect(ok('1 h 30 m')).toBe(5400);
    expect(ok('1h\t30m')).toBe(5400);
    expect(ok('1h 30m')).toBe(5400);
    expect(ok(' 1.5h ')).toBe(5400);
    expect(ok('1 Hour 30 Minutes')).toBe(5400);
    expect(ok('2 HRS')).toBe(7200);
    expect(ok('45 Min')).toBe(2700);
  });

  it('accepts locale commas as decimal separators', () => {
    expect(ok('1,5')).toBe(5400);
    expect(ok('1,5h')).toBe(5400);
    expect(ok('0,25 h')).toBe(900);
    expect(ok(',5h')).toBe(1800);
    expect(ok('1,5m')).toBe(120);
  });

  it('h:mm', () => {
    expect(ok('1:30')).toBe(5400);
    expect(ok('0:01')).toBe(60);
    expect(ok('24:00')).toBe(86400);
    rejected('24:01');
    rejected('1:60');
    rejected('0:00');
    rejected('1:5');
    rejected('1:30:00');
  });

  it('tiny and huge values', () => {
    expect(ok('0.0084h')).toBe(60); // 0.504 min rounds to 1 min
    rejected('0.0083h'); // 0.498 min rounds to 0
    rejected('0.4m');
    rejected('1e3');
    rejected('99999999999999999999h');
    rejected('Infinity');
    rejected('NaN');
    expect(ok('24h')).toBe(86400);
    rejected('24.01h');
    rejected('1441m');
  });

  it('rejects ambiguous, negative and unsupported input', () => {
    rejected('');
    rejected('   ');
    rejected('-1h');
    rejected(' -30m');
    rejected('1d');
    rejected('1w');
    rejected('1h 1d');
    rejected('30m 1h'); // out of order
    rejected('1h 1h');
    rejected('1h 30');
    rejected('1.5.5h');
    rejected('1h,30m');
    rejected('abc');
    rejected('1x');
    rejected('+1h');
  });
});

describe('formatDuration / secondsToDecimalHours', () => {
  it('rounds to the nearest minute and carries into hours', () => {
    expect(formatDuration(3570, 'hm')).toBe('1h'); // 59.5 min
    expect(formatDuration(3569, 'hm')).toBe('59m');
    expect(formatDuration(7170, 'hm')).toBe('2h'); // 1h 59.5m
    expect(formatDuration(29, 'hm')).toBe('0h');
    expect(formatDuration(30, 'hm')).toBe('1m');
    expect(formatDuration(3599.6, 'hm')).toBe('1h');
    expect(formatDuration(1e9, 'hm')).toBe('277777h 47m');
    expect(formatDuration(NaN, 'hm')).toBe('0h');
    expect(formatDuration(Infinity, 'decimal')).toBe('0h');
  });

  it('decimal hours have at most two decimals and never print float noise', () => {
    for (let s = 0; s <= 48 * 3600; s += 60) {
      const text = formatDuration(s, 'decimal');
      expect(text, String(s)).toMatch(/^\d+(\.\d{1,2})?h$/);
      expect(text).not.toMatch(/\.\d*0h$/);
      const v = secondsToDecimalHours(s);
      expect(Math.abs(v - s / 3600)).toBeLessThanOrEqual(0.005 + 1e-9);
    }
    expect(secondsToDecimalHours(18)).toBe(0.01); // 0.005 h rounds up
    expect(secondsToDecimalHours(17)).toBe(0);
    expect(Object.is(secondsToDecimalHours(-1), -0)).toBe(false);
    expect(secondsToDecimalHours(1e9)).toBe(277777.78);
  });
});
