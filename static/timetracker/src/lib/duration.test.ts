import { describe, expect, it } from 'vitest';
import { formatDuration, formatDurationInput, parseDuration, parseEditedDuration, parseTargetHours, secondsToDecimalHours } from './duration';

function ok(input: string): number {
  const r = parseDuration(input);
  if (!r.ok) throw new Error(`expected "${input}" to parse, got: ${r.error}`);
  return r.seconds;
}

function err(input: string): string {
  const r = parseDuration(input);
  if (r.ok) throw new Error(`expected "${input}" to be rejected, got ${r.seconds}`);
  return r.error;
}

describe('parseDuration', () => {
  it.each([
    ['1h 30m', 5400],
    ['1h30m', 5400],
    ['1.5h', 5400],
    ['1,5h', 5400],
    ['90m', 5400],
    ['45 min', 2700],
    ['2h', 7200],
    ['1:30', 5400],
    ['0:45', 2700],
    ['2', 7200],
    ['1.5', 5400],
    ['  2H  ', 7200],
    ['1H 15M', 4500],
    ['2 hours', 7200],
    ['1 hour 5 minutes', 3900],
    ['24h', 86400],
    ['.5h', 1800],
  ])('accepts %j as %i seconds', (input, seconds) => {
    expect(ok(input)).toBe(seconds);
  });

  it('rounds to whole minutes', () => {
    expect(ok('0.01h')).toBe(60); // 36 s -> 1 min
    expect(ok('1.333h')).toBe(80 * 60);
  });

  it('rejects empty input', () => {
    expect(err('')).toMatch(/enter/i);
    expect(err('   ')).toMatch(/enter/i);
  });

  it('rejects zero', () => {
    expect(err('0')).toMatch(/greater than zero/i);
    expect(err('0h 0m')).toMatch(/greater than zero/i);
    expect(err('0.001h')).toMatch(/greater than zero/i);
  });

  it('rejects negative values', () => {
    expect(err('-1h')).toMatch(/positive/i);
    expect(err('-2')).toMatch(/positive/i);
  });

  it('rejects days and weeks with a hint to use hours', () => {
    expect(err('1d')).toMatch(/hours/i);
    expect(err('1w')).toMatch(/hours/i);
    expect(err('1d 2h')).toMatch(/days and weeks/i);
  });

  it('rejects more than 24 hours', () => {
    expect(err('25h')).toMatch(/24 hours/);
    expect(err('24h 1m')).toMatch(/24 hours/);
    expect(err('1500m')).toMatch(/24 hours/);
  });

  it('rejects garbage and unknown units', () => {
    expect(err('abc')).toMatch(/1h 30m/);
    expect(err('1x')).toMatch(/unknown unit/i);
    expect(err('h')).toBeTruthy();
    expect(err('1h 2h')).toBeTruthy();
    expect(err('30m 1h')).toBeTruthy();
    expect(err('1:75')).toMatch(/minutes/i);
    expect(err('1h foo')).toBeTruthy();
  });
});

describe('formatDuration', () => {
  it('formats h m', () => {
    expect(formatDuration(5400, 'hm')).toBe('1h 30m');
    expect(formatDuration(3600, 'hm')).toBe('1h');
    expect(formatDuration(2700, 'hm')).toBe('45m');
    expect(formatDuration(0, 'hm')).toBe('0h');
    expect(formatDuration(36000 + 60, 'hm')).toBe('10h 1m');
  });

  it('rounds to the nearest minute and carries into hours', () => {
    expect(formatDuration(3599.6, 'hm')).toBe('1h');
    expect(formatDuration(3570, 'hm')).toBe('1h'); // 59.5 min rounds up
    expect(formatDuration(3569, 'hm')).toBe('59m');
    expect(formatDuration(7170, 'hm')).toBe('2h'); // 1h 59.5m
    expect(formatDuration(29, 'hm')).toBe('0h');
    expect(formatDuration(30, 'hm')).toBe('1m');
  });

  it('formats decimal hours with at most two decimals', () => {
    expect(formatDuration(5400, 'decimal')).toBe('1.5h');
    expect(formatDuration(900, 'decimal')).toBe('0.25h');
    expect(formatDuration(0, 'decimal')).toBe('0h');
    expect(formatDuration(3600, 'decimal')).toBe('1h');
    expect(formatDuration(1200, 'decimal')).toBe('0.33h');
    expect(formatDuration(28800, 'decimal')).toBe('8h');
  });

  it('handles negative and invalid input without "-0"', () => {
    expect(formatDuration(-5400, 'hm')).toBe('-1h 30m');
    expect(formatDuration(-1, 'decimal')).toBe('0h');
    expect(formatDuration(Number.NaN, 'hm')).toBe('0h');
  });
});

describe('secondsToDecimalHours / formatDurationInput', () => {
  it('converts to decimal hours', () => {
    expect(secondsToDecimalHours(5400)).toBe(1.5);
    expect(secondsToDecimalHours(900)).toBe(0.25);
    expect(secondsToDecimalHours(1)).toBe(0);
    expect(Object.is(secondsToDecimalHours(-1), -0)).toBe(false);
  });

  it('prefills edit inputs in h m form that parses back', () => {
    expect(formatDurationInput(5400)).toBe('1h 30m');
    for (const s of [60, 900, 3600, 5400, 27000, 86400]) {
      expect(ok(formatDurationInput(s))).toBe(s);
    }
  });
});

describe('parseEditedDuration', () => {
  it('keeps the exact original seconds while the prefilled text is untouched', () => {
    expect(parseEditedDuration(formatDurationInput(3640), 3640)).toEqual({ ok: true, seconds: 3640 });
    expect(parseEditedDuration(' 1h 1m ', 3640)).toEqual({ ok: true, seconds: 3640 });
  });

  it('allows an untouched worklog longer than 24 hours', () => {
    expect(formatDurationInput(40 * 3600)).toBe('40h');
    expect(parseEditedDuration('40h', 40 * 3600)).toEqual({ ok: true, seconds: 40 * 3600 });
  });

  it('parses (and validates) a changed duration normally', () => {
    expect(parseEditedDuration('2h', 3640)).toEqual({ ok: true, seconds: 7200 });
    expect(parseEditedDuration('41h', 40 * 3600).ok).toBe(false);
    expect(parseEditedDuration('', 3600).ok).toBe(false);
  });
});

describe('parseTargetHours', () => {
  it('keeps the value to the minute instead of snapping to half hours', () => {
    expect(parseTargetHours('7.75')).toBe(7.75);
    expect(parseTargetHours('7,5')).toBe(7.5);
    expect(formatDuration(parseTargetHours('7.75')! * 3600, 'hm')).toBe('7h 45m');
    expect(formatDuration(parseTargetHours('7.33')! * 3600, 'hm')).toBe('7h 20m');
    expect(parseTargetHours('0')).toBe(0);
    expect(parseTargetHours('24')).toBe(24);
  });

  it('rejects empty, negative, too large and garbage input', () => {
    for (const s of ['', ' ', '-1', '24.5', 'abc']) expect(parseTargetHours(s)).toBeNull();
  });
});
