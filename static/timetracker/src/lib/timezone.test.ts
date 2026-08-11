import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import {
  dayBoundsInZone,
  dayInZone,
  formatJiraStarted,
  isValidTime,
  isValidTimeZone,
  parseJiraTimestamp,
  safeTimeZone,
  startedToDay,
  timeInZone,
  todayInZone,
  zonedToEpoch,
  zoneOffsetMinutes,
} from './timezone';

const H = 3_600_000;
const M = 60_000;

describe('zone validation', () => {
  it('recognises IANA zones', () => {
    expect(isValidTimeZone('Europe/Kyiv')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
    expect(safeTimeZone('Mars/Olympus')).toBe('UTC');
    expect(safeTimeZone('Asia/Kathmandu')).toBe('Asia/Kathmandu');
  });

  it('validates times', () => {
    expect(isValidTime('00:00')).toBe(true);
    expect(isValidTime('23:59')).toBe(true);
    expect(isValidTime('24:00')).toBe(false);
    expect(isValidTime('9:00')).toBe(false);
    expect(isValidTime('12:60')).toBe(false);
  });
});

describe('parseJiraTimestamp', () => {
  const expected = Date.UTC(2024, 2, 5, 21, 30, 0, 0);
  it.each([
    '2024-03-05T23:30:00.000+0200',
    '2024-03-05T23:30:00.000+02:00',
    '2024-03-05T23:30:00+0200',
    '2024-03-05T21:30:00.000Z',
    '2024-03-05T21:30:00Z',
    '2024-03-05T21:30:00.000+0000',
    '2024-03-05T16:30:00.000-0500',
    '2024-03-06T03:15:00.000+0545',
    '2024-03-06T03:00:00.000+05:30',
  ])('parses %s', (s) => {
    expect(parseJiraTimestamp(s)).toBe(expected);
  });

  it('keeps milliseconds', () => {
    expect(parseJiraTimestamp('2024-03-05T21:30:00.123Z')).toBe(expected + 123);
    expect(parseJiraTimestamp('2024-03-05T21:30:00.5Z')).toBe(expected + 500);
  });

  it('returns NaN for unparseable input', () => {
    expect(parseJiraTimestamp('')).toBeNaN();
    expect(parseJiraTimestamp('garbage')).toBeNaN();
    expect(parseJiraTimestamp('2024-03-05')).toBeNaN();
    expect(parseJiraTimestamp('2024-03-05T21:30:00')).toBeNaN(); // no offset: ambiguous
    expect(parseJiraTimestamp('2024-02-30T10:00:00.000Z')).toBeNaN();
    expect(parseJiraTimestamp('2024-03-05T25:00:00.000Z')).toBeNaN();
  });
});

describe('startedToDay', () => {
  it('23:30 Kyiv time stored as +0000 lands on the Kyiv day', () => {
    // Winter: Kyiv is UTC+2, so 23:30 Kyiv = 21:30 UTC.
    expect(startedToDay('2024-03-05T21:30:00.000+0000', 'Europe/Kyiv')).toBe('2024-03-05');
    // 00:30 Kyiv on Mar 6 = 22:30 UTC on Mar 5: slicing would give the wrong day.
    expect(startedToDay('2024-03-05T22:30:00.000+0000', 'Europe/Kyiv')).toBe('2024-03-06');
    // Summer: UTC+3, 23:30 Kyiv = 20:30 UTC.
    expect(startedToDay('2024-07-10T20:30:00.000+0000', 'Europe/Kyiv')).toBe('2024-07-10');
    expect(startedToDay('2024-07-10T21:30:00.000+0000', 'Europe/Kyiv')).toBe('2024-07-11');
  });

  it('uses the viewer zone, not the offset Jira chose', () => {
    const s = '2024-03-05T23:30:00.000+0200'; // 21:30 UTC
    expect(startedToDay(s, 'Europe/Kyiv')).toBe('2024-03-05');
    expect(startedToDay(s, 'America/Los_Angeles')).toBe('2024-03-05'); // 13:30 PST
    expect(startedToDay(s, 'Asia/Kathmandu')).toBe('2024-03-06'); // 03:15 next day
    expect(startedToDay(s, 'Pacific/Kiritimati')).toBe('2024-03-06'); // +14: 11:30 next day
    expect(startedToDay(s, 'UTC')).toBe('2024-03-05');
  });

  it('Los Angeles: a morning worklog in Kyiv is the previous evening in LA', () => {
    expect(startedToDay('2024-03-06T08:00:00.000+0200', 'America/Los_Angeles')).toBe('2024-03-05');
    expect(startedToDay('2024-03-06T08:00:00.000+0200', 'Pacific/Kiritimati')).toBe('2024-03-06');
  });

  it('returns "" for unparseable timestamps', () => {
    expect(startedToDay('nope', 'UTC')).toBe('');
  });
});

describe('dayInZone / timeInZone / zoneOffsetMinutes', () => {
  it('Kathmandu (+05:45)', () => {
    const t = Date.UTC(2024, 0, 1, 18, 15);
    expect(dayInZone(t, 'Asia/Kathmandu')).toBe('2024-01-02');
    expect(timeInZone(t, 'Asia/Kathmandu')).toBe('00:00');
    expect(zoneOffsetMinutes(t, 'Asia/Kathmandu')).toBe(345);
  });

  it('Kiritimati (+14)', () => {
    const t = Date.UTC(2024, 0, 1, 10, 0);
    expect(dayInZone(t, 'Pacific/Kiritimati')).toBe('2024-01-02');
    expect(zoneOffsetMinutes(t, 'Pacific/Kiritimati')).toBe(840);
  });

  it('Kyiv summer/winter and St Johns (-03:30)', () => {
    expect(zoneOffsetMinutes(Date.UTC(2024, 6, 1), 'Europe/Kyiv')).toBe(180);
    expect(zoneOffsetMinutes(Date.UTC(2024, 0, 1), 'Europe/Kyiv')).toBe(120);
    expect(zoneOffsetMinutes(Date.UTC(2024, 0, 1), 'America/St_Johns')).toBe(-210);
    expect(zoneOffsetMinutes(Date.UTC(2024, 6, 1), 'America/St_Johns')).toBe(-150);
    expect(zoneOffsetMinutes(Date.UTC(2024, 0, 1, 0, 0, 0, 999), 'UTC')).toBe(0);
  });

  it('todayInZone uses the injected clock', () => {
    const now = Date.UTC(2026, 11, 9, 22, 30); // 00:30 Dec 10 in Kyiv
    expect(todayInZone('Europe/Kyiv', now)).toBe('2026-12-10');
    expect(todayInZone('America/Los_Angeles', now)).toBe('2026-12-09');
  });

  it('an invalid zone falls back to UTC instead of throwing', () => {
    expect(dayInZone(Date.UTC(2024, 0, 1, 23), 'Mars/Olympus')).toBe('2024-01-01');
  });
});

describe('zonedToEpoch', () => {
  it('converts ordinary wall times', () => {
    expect(zonedToEpoch('2024-03-05', '23:30', 'Europe/Kyiv')).toBe(Date.UTC(2024, 2, 5, 21, 30));
    expect(zonedToEpoch('2024-07-05', '09:00', 'Europe/Kyiv')).toBe(Date.UTC(2024, 6, 5, 6, 0));
    expect(zonedToEpoch('2024-01-02', '00:00', 'Asia/Kathmandu')).toBe(Date.UTC(2024, 0, 1, 18, 15));
    expect(zonedToEpoch('2024-01-02', '00:00', 'Pacific/Kiritimati')).toBe(Date.UTC(2024, 0, 1, 10, 0));
    expect(zonedToEpoch('2024-01-15', '12:00', 'America/St_Johns')).toBe(Date.UTC(2024, 0, 15, 15, 30));
    expect(zonedToEpoch('2024-01-15', '12:00', 'UTC')).toBe(Date.UTC(2024, 0, 15, 12, 0));
  });

  it('DST gap in America/New_York resolves to the instant after the gap', () => {
    // 2024-03-10: 02:00 EST -> 03:00 EDT.
    const t = zonedToEpoch('2024-03-10', '02:30', 'America/New_York');
    expect(timeInZone(t, 'America/New_York')).toBe('03:30');
    expect(t).toBe(Date.UTC(2024, 2, 10, 7, 30));
    expect(zonedToEpoch('2024-03-10', '01:59', 'America/New_York')).toBe(Date.UTC(2024, 2, 10, 6, 59));
    expect(zonedToEpoch('2024-03-10', '03:00', 'America/New_York')).toBe(Date.UTC(2024, 2, 10, 7, 0));
  });

  it('DST overlap in America/New_York uses the earlier instant', () => {
    // 2024-11-03: 02:00 EDT -> 01:00 EST, 01:30 happens twice.
    expect(zonedToEpoch('2024-11-03', '01:30', 'America/New_York')).toBe(Date.UTC(2024, 10, 3, 5, 30));
    expect(zonedToEpoch('2024-11-03', '02:30', 'America/New_York')).toBe(Date.UTC(2024, 10, 3, 7, 30));
  });

  it('DST gap and overlap in Europe/Kyiv', () => {
    // 2024-03-31: 03:00 EET -> 04:00 EEST.
    const gap = zonedToEpoch('2024-03-31', '03:30', 'Europe/Kyiv');
    expect(timeInZone(gap, 'Europe/Kyiv')).toBe('04:30');
    expect(gap).toBe(Date.UTC(2024, 2, 31, 1, 30));
    // 2024-10-27: 04:00 EEST -> 03:00 EET, 03:30 happens twice.
    expect(zonedToEpoch('2024-10-27', '03:30', 'Europe/Kyiv')).toBe(Date.UTC(2024, 9, 27, 0, 30));
  });

  it('30-minute DST shift in Australia/Lord_Howe', () => {
    // 2024-10-06: 02:00 +10:30 -> 02:30 +11.
    const gap = zonedToEpoch('2024-10-06', '02:15', 'Australia/Lord_Howe');
    expect(timeInZone(gap, 'Australia/Lord_Howe')).toBe('02:45');
    // 2024-04-07: 02:00 +11 -> 01:30 +10:30, 01:45 happens twice.
    expect(zonedToEpoch('2024-04-07', '01:45', 'Australia/Lord_Howe')).toBe(Date.UTC(2024, 3, 6, 14, 45));
  });

  it('America/St_Johns DST gap', () => {
    // 2024-03-10: 02:00 NST (-03:30) -> 03:00 NDT (-02:30).
    const gap = zonedToEpoch('2024-03-10', '02:30', 'America/St_Johns');
    expect(timeInZone(gap, 'America/St_Johns')).toBe('03:30');
  });

  it('round-trips every minute of a normal day', () => {
    for (let minute = 0; minute < 24 * 60; minute += 7) {
      const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      const t = zonedToEpoch('2024-06-15', time, 'Asia/Kathmandu');
      expect(timeInZone(t, 'Asia/Kathmandu')).toBe(time);
      expect(dayInZone(t, 'Asia/Kathmandu')).toBe('2024-06-15');
    }
  });
});

describe('formatJiraStarted', () => {
  it('formats with the zone offset at that instant', () => {
    expect(formatJiraStarted('2024-03-05', '23:30', 'Europe/Kyiv')).toBe('2024-03-05T23:30:00.000+0200');
    expect(formatJiraStarted('2024-07-05', '09:00', 'Europe/Kyiv')).toBe('2024-07-05T09:00:00.000+0300');
    expect(formatJiraStarted('2024-01-15', '08:00', 'America/New_York')).toBe('2024-01-15T08:00:00.000-0500');
    expect(formatJiraStarted('2024-01-15', '08:00', 'Asia/Kathmandu')).toBe('2024-01-15T08:00:00.000+0545');
    expect(formatJiraStarted('2024-01-15', '08:00', 'America/St_Johns')).toBe('2024-01-15T08:00:00.000-0330');
    expect(formatJiraStarted('2024-01-15', '08:00', 'UTC')).toBe('2024-01-15T08:00:00.000+0000');
    expect(formatJiraStarted('2024-01-15', '08:00', 'Pacific/Kiritimati')).toBe('2024-01-15T08:00:00.000+1400');
  });

  it('a non-existent wall time is written as the time after the gap', () => {
    expect(formatJiraStarted('2024-03-10', '02:30', 'America/New_York')).toBe('2024-03-10T03:30:00.000-0400');
  });

  const dstDays: [string, string][] = [
    ['2024-03-10', 'America/New_York'],
    ['2024-11-03', 'America/New_York'],
    ['2024-03-31', 'Europe/Kyiv'],
    ['2024-10-27', 'Europe/Kyiv'],
    ['2024-10-06', 'Australia/Lord_Howe'],
    ['2024-04-07', 'Australia/Lord_Howe'],
    ['2024-03-10', 'America/St_Johns'],
    ['2024-09-08', 'America/Santiago'],
  ];
  it.each(dstDays)('round-trips to the clicked day for every hour of %s in %s', (day, zone) => {
    for (let hour = 0; hour < 24; hour++) {
      for (const minute of ['00', '30']) {
        const time = `${String(hour).padStart(2, '0')}:${minute}`;
        const started = formatJiraStarted(day, time, zone);
        expect(startedToDay(started, zone), `${time} -> ${started}`).toBe(day);
      }
    }
  });
});

describe('dayBoundsInZone', () => {
  it('covers whole days in the zone', () => {
    const b = dayBoundsInZone('2024-03-05', '2024-03-05', 'Europe/Kyiv');
    expect(b.startMs).toBe(Date.UTC(2024, 2, 4, 22, 0));
    expect(b.endMs).toBe(Date.UTC(2024, 2, 5, 22, 0));
  });

  it('a DST spring day is 23 hours long, an autumn day 25 hours', () => {
    const spring = dayBoundsInZone('2024-03-31', '2024-03-31', 'Europe/Kyiv');
    expect(spring.endMs - spring.startMs).toBe(23 * H);
    const autumn = dayBoundsInZone('2024-10-27', '2024-10-27', 'Europe/Kyiv');
    expect(autumn.endMs - autumn.startMs).toBe(25 * H);
  });

  it('multi-day ranges and odd offsets', () => {
    const b = dayBoundsInZone('2024-01-01', '2024-01-07', 'Asia/Kathmandu');
    expect(b.startMs).toBe(Date.UTC(2023, 11, 31, 18, 15));
    expect(b.endMs - b.startMs).toBe(7 * 24 * H);
    const lh = dayBoundsInZone('2024-10-06', '2024-10-06', 'Australia/Lord_Howe');
    expect(lh.endMs - lh.startMs).toBe(24 * H - 30 * M);
  });

  it('a midnight DST gap starts the day at the first existing instant', () => {
    // America/Santiago 2024-09-08: 00:00 -> 01:00.
    const b = dayBoundsInZone('2024-09-08', '2024-09-08', 'America/Santiago');
    expect(timeInZone(b.startMs, 'America/Santiago')).toBe('01:00');
    expect(dayInZone(b.startMs, 'America/Santiago')).toBe('2024-09-08');
    expect(dayInZone(b.startMs - 1, 'America/Santiago')).toBe(addDays('2024-09-08', -1));
  });
});

describe('test environment', () => {
  it('runs in a non-UTC local zone, so local-time bugs would show up', () => {
    expect(new Date(Date.UTC(2024, 0, 1)).getTimezoneOffset()).not.toBe(0);
  });
});
