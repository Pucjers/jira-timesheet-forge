// Adversarial tests for time-zone handling. The expected values are either
// hard-coded from the tz database or computed with an independent reference
// (a differently configured Intl formatter and brute force over offsets), never
// with the functions under test.
import { describe, expect, it } from 'vitest';
import {
  dayBoundsInZone,
  dayInZone,
  formatJiraStarted,
  parseJiraTimestamp,
  startedToDay,
  timeInZone,
  todayInZone,
  zonedToEpoch,
  zoneOffsetMinutes,
} from './timezone';
import { fetchWindow } from './chunks';

const MIN = 60_000;

// ---------------------------------------------------------------------------
// Independent reference
// ---------------------------------------------------------------------------

const refFormatters = new Map<string, Intl.DateTimeFormat>();
/** Wall clock "yyyy-mm-dd HH:mm" via the en-CA locale (a different code path from the module). */
function refWall(epochMs: number, timeZone: string): string {
  let f = refFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    refFormatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(epochMs)).map((x) => [x.type, x.value]));
  const hour = String(Number(p.hour) % 24).padStart(2, '0');
  return `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}`;
}
function refDay(epochMs: number, timeZone: string): string {
  return refWall(epochMs, timeZone).slice(0, 10);
}

/** Every instant whose wall clock in the zone reads date + time (brute force over 15-minute offsets). */
function refInstants(date: string, time: string, timeZone: string): number[] {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const out: number[] = [];
  for (let off = -12 * 60; off <= 14 * 60; off += 15) {
    const t = wall - off * MIN;
    if (refWall(t, timeZone) === `${date} ${time}`) out.push(t);
  }
  return out.sort((a, b) => a - b);
}

/** Render an instant with an arbitrary fixed offset, the way Jira may return it. */
function renderWithOffset(epochMs: number, offsetMinutes: number, colon = false): string {
  const local = new Date(epochMs + offsetMinutes * MIN);
  const p2 = (n: number) => String(n).padStart(2, '0');
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const off = `${sign}${p2(Math.floor(abs / 60))}${colon ? ':' : ''}${p2(abs % 60)}`;
  return (
    `${local.getUTCFullYear()}-${p2(local.getUTCMonth() + 1)}-${p2(local.getUTCDate())}` +
    `T${p2(local.getUTCHours())}:${p2(local.getUTCMinutes())}:${p2(local.getUTCSeconds())}.000${off}`
  );
}

function refOffset(epochMs: number, timeZone: string): number {
  const w = refWall(epochMs - (epochMs % MIN), timeZone);
  const asUtc = Date.UTC(+w.slice(0, 4), +w.slice(5, 7) - 1, +w.slice(8, 10), +w.slice(11, 13), +w.slice(14, 16));
  return Math.round((asUtc - (epochMs - (epochMs % MIN))) / MIN);
}
function toMinutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

function quarterHours(): string[] {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += 15) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}

const JIRA_OFFSETS = [0, -480, 840, -660, 345, 330, -210, 120, 180, -300];

// Zones and dates that matter: DST change days (both directions), ordinary days,
// year/month boundaries, and zones with +14/-11/+5:45/-3:30/30-minute DST.
const CASES: { zone: string; dates: string[] }[] = [
  { zone: 'America/New_York', dates: ['2024-03-10', '2024-11-03', '2025-03-09', '2025-11-02', '2024-12-31'] },
  { zone: 'Europe/Kyiv', dates: ['2024-03-31', '2024-10-27', '2025-03-30', '2025-10-26', '2024-03-05'] },
  { zone: 'Pacific/Kiritimati', dates: ['2024-03-05', '2024-12-31', '2025-01-01'] },
  { zone: 'Pacific/Pago_Pago', dates: ['2024-03-05', '2024-12-31', '2025-01-01'] },
  { zone: 'Asia/Kathmandu', dates: ['2024-03-05', '2024-02-29', '2024-12-31'] },
  { zone: 'America/St_Johns', dates: ['2024-03-10', '2024-11-03', '2024-07-01'] },
  { zone: 'Australia/Lord_Howe', dates: ['2024-04-07', '2024-10-06', '2025-04-06', '2025-10-05'] },
  { zone: 'America/Santiago', dates: ['2024-04-06', '2024-04-07', '2024-09-07', '2024-09-08'] },
  { zone: 'UTC', dates: ['2024-02-29'] },
];

// ---------------------------------------------------------------------------
// The calendar day of `started` in the viewer's zone
// ---------------------------------------------------------------------------

describe('startedToDay: 23:30 / 00:30 in the viewer zone returned with a foreign offset', () => {
  const table: { zone: string; started: string; day: string }[] = [
    // Europe/Kyiv, winter (+02:00)
    { zone: 'Europe/Kyiv', started: '2024-03-05T21:30:00.000+0000', day: '2024-03-05' }, // 23:30 Kyiv
    { zone: 'Europe/Kyiv', started: '2024-03-05T13:30:00.000-0800', day: '2024-03-05' }, // 23:30 Kyiv
    { zone: 'Europe/Kyiv', started: '2024-03-05T22:30:00.000+0000', day: '2024-03-06' }, // 00:30 Kyiv next day
    { zone: 'Europe/Kyiv', started: '2024-03-05T14:30:00.000-0800', day: '2024-03-06' }, // 00:30 Kyiv next day
    { zone: 'Europe/Kyiv', started: '2024-03-06T12:30:00.000+1400', day: '2024-03-06' },
    // Pacific/Kiritimati (+14:00): the UTC date is the previous day all morning
    { zone: 'Pacific/Kiritimati', started: '2024-03-05T09:30:00.000+0000', day: '2024-03-05' }, // 23:30 local
    { zone: 'Pacific/Kiritimati', started: '2024-03-05T10:30:00.000+0000', day: '2024-03-06' }, // 00:30 local
    { zone: 'Pacific/Kiritimati', started: '2024-03-05T02:30:00.000-0800', day: '2024-03-06' },
    { zone: 'Pacific/Kiritimati', started: '2024-03-06T00:30:00.000+1400', day: '2024-03-06' },
    // Pacific/Pago_Pago (-11:00): the UTC date is the next day all evening
    { zone: 'Pacific/Pago_Pago', started: '2024-03-06T10:30:00.000+0000', day: '2024-03-05' }, // 23:30 local
    { zone: 'Pacific/Pago_Pago', started: '2024-03-06T02:30:00.000-0800', day: '2024-03-05' },
    { zone: 'Pacific/Pago_Pago', started: '2024-03-06T11:30:00.000+0000', day: '2024-03-06' }, // 00:30 local
    { zone: 'Pacific/Pago_Pago', started: '2024-03-07T00:30:00.000+1400', day: '2024-03-05' }, // 23:30 local Mar 5
    // Asia/Kathmandu (+05:45)
    { zone: 'Asia/Kathmandu', started: '2024-03-05T18:14:00.000+0000', day: '2024-03-05' }, // 23:59 local
    { zone: 'Asia/Kathmandu', started: '2024-03-05T18:15:00.000+0000', day: '2024-03-06' }, // 00:00 local
    { zone: 'Asia/Kathmandu', started: '2024-03-05T23:45:00.000+05:30', day: '2024-03-06' }, // 00:00 local
    // America/St_Johns (-03:30 winter, -02:30 summer)
    { zone: 'America/St_Johns', started: '2024-03-06T03:00:00.000+0000', day: '2024-03-05' }, // 23:30 local
    { zone: 'America/St_Johns', started: '2024-03-06T03:30:00.000+0000', day: '2024-03-06' }, // 00:00 local
    { zone: 'America/St_Johns', started: '2024-07-02T02:29:00.000+0000', day: '2024-07-01' }, // 23:59 NDT
    { zone: 'America/St_Johns', started: '2024-07-02T02:30:00.000+0000', day: '2024-07-02' }, // 00:00 NDT
    // Australia/Lord_Howe (+10:30 winter, +11:00 summer)
    { zone: 'Australia/Lord_Howe', started: '2024-07-01T13:29:00.000+0000', day: '2024-07-01' }, // 23:59 local
    { zone: 'Australia/Lord_Howe', started: '2024-07-01T13:30:00.000+0000', day: '2024-07-02' }, // 00:00 local
    { zone: 'Australia/Lord_Howe', started: '2024-12-01T12:59:00.000+0000', day: '2024-12-01' }, // 23:59 local
    { zone: 'Australia/Lord_Howe', started: '2024-12-01T13:00:00.000+0000', day: '2024-12-02' }, // 00:00 local
  ];
  for (const t of table) {
    it(`${t.zone}: ${t.started} -> ${t.day}`, () => {
      expect(startedToDay(t.started, t.zone)).toBe(t.day);
      expect(refDay(parseJiraTimestamp(t.started), t.zone)).toBe(t.day); // the table itself is right
    });
  }

  it('never equals naive slicing when the viewer and Jira offsets put the instant on different days', () => {
    // 00:30 Kyiv on 6 March is 22:30 UTC on 5 March.
    const s = '2024-03-05T22:30:00.000+0000';
    expect(s.slice(0, 10)).toBe('2024-03-05');
    expect(startedToDay(s, 'Europe/Kyiv')).toBe('2024-03-06');
  });
});

describe('formatJiraStarted -> startedToDay round trip returns the clicked day', () => {
  for (const { zone, dates } of CASES) {
    for (const date of dates) {
      it(`${zone} ${date}: every 15 minutes, re-rendered with foreign offsets`, () => {
        for (const time of quarterHours()) {
          const started = formatJiraStarted(date, time, zone);
          expect(started, `${date} ${time}`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000[+-]\d{4}$/);
          expect(startedToDay(started, zone), `${started}`).toBe(date);
          const ms = parseJiraTimestamp(started);
          // Independent check of the instant: it reads date+time, or (gap) a later time on the same day.
          const wall = refWall(ms, zone);
          expect(wall.slice(0, 10), started).toBe(date);
          expect(wall.slice(11) >= time, `${started} reads ${wall}`).toBe(true);
          // The string's own date/time is the zone's wall clock (offset is the zone's offset then).
          expect(`${started.slice(0, 10)} ${started.slice(11, 16)}`).toBe(wall);
          for (const off of JIRA_OFFSETS) {
            const foreign = renderWithOffset(ms, off, off % 60 !== 0);
            expect(parseJiraTimestamp(foreign)).toBe(ms);
            expect(startedToDay(foreign, zone), `${foreign} (${zone})`).toBe(date);
          }
        }
      });
    }
  }

  it('the offset in the generated string is the zone offset at that instant', () => {
    expect(formatJiraStarted('2024-03-05', '23:30', 'Europe/Kyiv')).toBe('2024-03-05T23:30:00.000+0200');
    expect(formatJiraStarted('2024-07-05', '23:30', 'Europe/Kyiv')).toBe('2024-07-05T23:30:00.000+0300');
    expect(formatJiraStarted('2024-03-05', '00:15', 'Asia/Kathmandu')).toBe('2024-03-05T00:15:00.000+0545');
    expect(formatJiraStarted('2024-03-05', '23:30', 'America/St_Johns')).toBe('2024-03-05T23:30:00.000-0330');
    expect(formatJiraStarted('2024-07-05', '23:30', 'America/St_Johns')).toBe('2024-07-05T23:30:00.000-0230');
    expect(formatJiraStarted('2024-03-05', '00:00', 'Pacific/Kiritimati')).toBe('2024-03-05T00:00:00.000+1400');
    expect(formatJiraStarted('2024-03-05', '23:59', 'Pacific/Pago_Pago')).toBe('2024-03-05T23:59:00.000-1100');
    expect(formatJiraStarted('2024-07-01', '12:00', 'Australia/Lord_Howe')).toBe('2024-07-01T12:00:00.000+1030');
    expect(formatJiraStarted('2024-12-01', '12:00', 'Australia/Lord_Howe')).toBe('2024-12-01T12:00:00.000+1100');
  });
});

// ---------------------------------------------------------------------------
// zonedToEpoch gap / overlap rules
// ---------------------------------------------------------------------------

describe('zonedToEpoch', () => {
  const fixed: { zone: string; date: string; time: string; iso: string; why: string }[] = [
    // Gaps: the instant just after the gap (wall time shifted by the gap length).
    { zone: 'America/New_York', date: '2024-03-10', time: '02:30', iso: '2024-03-10T07:30:00.000Z', why: 'gap -> 03:30 EDT' },
    { zone: 'America/New_York', date: '2024-03-10', time: '02:00', iso: '2024-03-10T07:00:00.000Z', why: 'gap start -> 03:00 EDT' },
    { zone: 'America/New_York', date: '2024-03-10', time: '02:59', iso: '2024-03-10T07:59:00.000Z', why: 'gap end -> 03:59 EDT' },
    { zone: 'America/New_York', date: '2024-03-10', time: '03:00', iso: '2024-03-10T07:00:00.000Z', why: 'first valid time' },
    { zone: 'America/New_York', date: '2024-03-10', time: '01:59', iso: '2024-03-10T06:59:00.000Z', why: 'last EST minute' },
    { zone: 'Europe/Kyiv', date: '2024-03-31', time: '03:30', iso: '2024-03-31T01:30:00.000Z', why: 'gap -> 04:30 EEST' },
    { zone: 'Australia/Lord_Howe', date: '2024-10-06', time: '02:15', iso: '2024-10-05T15:45:00.000Z', why: '30-min gap -> 02:45 +11' },
    { zone: 'America/St_Johns', date: '2024-03-10', time: '02:30', iso: '2024-03-10T06:00:00.000Z', why: 'gap -> 03:30 NDT' },
    { zone: 'America/Santiago', date: '2024-09-08', time: '00:00', iso: '2024-09-08T04:00:00.000Z', why: 'midnight gap -> 01:00 -03' },
    { zone: 'America/Santiago', date: '2024-09-08', time: '00:30', iso: '2024-09-08T04:30:00.000Z', why: 'midnight gap -> 01:30 -03' },
    // Overlaps: the earlier instant.
    { zone: 'America/New_York', date: '2024-11-03', time: '01:30', iso: '2024-11-03T05:30:00.000Z', why: 'overlap -> EDT' },
    { zone: 'America/New_York', date: '2024-11-03', time: '01:00', iso: '2024-11-03T05:00:00.000Z', why: 'overlap start -> EDT' },
    { zone: 'America/New_York', date: '2024-11-03', time: '01:59', iso: '2024-11-03T05:59:00.000Z', why: 'overlap end -> EDT' },
    { zone: 'America/New_York', date: '2024-11-03', time: '02:00', iso: '2024-11-03T07:00:00.000Z', why: 'after overlap -> EST' },
    { zone: 'Europe/Kyiv', date: '2024-10-27', time: '03:30', iso: '2024-10-27T00:30:00.000Z', why: 'overlap -> EEST' },
    { zone: 'Europe/Kyiv', date: '2024-10-27', time: '04:00', iso: '2024-10-27T02:00:00.000Z', why: 'after overlap -> EET' },
    { zone: 'Australia/Lord_Howe', date: '2024-04-07', time: '01:45', iso: '2024-04-06T14:45:00.000Z', why: '30-min overlap -> +11' },
    { zone: 'America/St_Johns', date: '2024-11-03', time: '01:30', iso: '2024-11-03T04:00:00.000Z', why: 'overlap -> NDT' },
    { zone: 'America/Santiago', date: '2024-04-06', time: '23:30', iso: '2024-04-07T02:30:00.000Z', why: 'overlap before midnight -> -03' },
  ];
  for (const f of fixed) {
    it(`${f.zone} ${f.date} ${f.time}: ${f.why}`, () => {
      expect(new Date(zonedToEpoch(f.date, f.time, f.zone)).toISOString()).toBe(f.iso);
    });
  }

  it('matches a brute-force reference for every 15 minutes of the DST days (earliest instant; gaps move forward)', () => {
    for (const { zone, dates } of CASES) {
      for (const date of dates) {
        for (const time of quarterHours()) {
          const got = zonedToEpoch(date, time, zone);
          const candidates = refInstants(date, time, zone);
          if (candidates.length > 0) {
            expect(got, `${zone} ${date} ${time}`).toBe(candidates[0]);
          } else {
            // Gap: the result is on the same day, strictly later on the wall clock,
            // and no earlier valid instant reads a time >= the requested one.
            const wall = refWall(got, zone);
            expect(wall.slice(0, 10), `${zone} ${date} ${time} -> ${wall}`).toBe(date);
            expect(wall.slice(11) > time).toBe(true);
            // Shifted forward by exactly the gap length (offset after minus offset before).
            const shift = toMinutes(wall.slice(11)) - toMinutes(time);
            expect(shift, `${zone} ${date} ${time}`).toBe(refOffset(got, zone) - refOffset(got - 6 * 3_600_000, zone));
          }
        }
      }
    }
  });

  it('rejects malformed input instead of guessing', () => {
    expect(() => zonedToEpoch('2024-3-5', '10:00', 'UTC')).toThrow();
    expect(() => zonedToEpoch('2024-03-05', '1000', 'UTC')).toThrow();
  });
});

describe('dayBoundsInZone / fetchWindow on DST days', () => {
  const cases: { zone: string; date: string; hours: number }[] = [
    { zone: 'America/New_York', date: '2024-03-10', hours: 23 },
    { zone: 'America/New_York', date: '2024-11-03', hours: 25 },
    { zone: 'Europe/Kyiv', date: '2024-03-31', hours: 23 },
    { zone: 'Europe/Kyiv', date: '2024-10-27', hours: 25 },
    { zone: 'Australia/Lord_Howe', date: '2024-10-06', hours: 23.5 },
    { zone: 'Australia/Lord_Howe', date: '2024-04-07', hours: 24.5 },
    { zone: 'America/Santiago', date: '2024-09-08', hours: 23 },
    { zone: 'America/Santiago', date: '2024-04-06', hours: 25 },
    { zone: 'Pacific/Kiritimati', date: '2024-03-05', hours: 24 },
  ];
  for (const c of cases) {
    it(`${c.zone} ${c.date} lasts ${c.hours}h and its bounds are the first instants of the days`, () => {
      const { startMs, endMs } = dayBoundsInZone(c.date, c.date, c.zone);
      expect((endMs - startMs) / 3_600_000).toBe(c.hours);
      expect(refDay(startMs, c.zone)).toBe(c.date);
      expect(refDay(startMs - 1, c.zone) < c.date).toBe(true);
      expect(refDay(endMs - 1, c.zone)).toBe(c.date);
      expect(refDay(endMs, c.zone) > c.date).toBe(true);
    });
  }

  it('fetchWindow covers every instant of a week chunk containing both DST changes of a zone', () => {
    for (const [zone, start, end] of [
      ['America/New_York', '2024-03-04', '2024-03-10'],
      ['America/New_York', '2024-10-28', '2024-11-03'],
      ['Europe/Kyiv', '2024-03-25', '2024-03-31'],
      ['Australia/Lord_Howe', '2024-09-30', '2024-10-06'],
    ] as const) {
      const w = fetchWindow({ id: 'x', startDate: start, endDate: end }, zone, 0);
      expect(refWall(w.startedAfter, zone)).toBe(`${start} 00:00`);
      expect(refDay(w.startedAfter - 1, zone) < start).toBe(true);
      expect(refDay(w.startedBefore - 1, zone)).toBe(end);
      expect(refDay(w.startedBefore, zone) > end).toBe(true);
      const padded = fetchWindow({ id: 'x', startDate: start, endDate: end }, zone);
      expect(padded.startedAfter).toBe(w.startedAfter - 60_000);
      expect(padded.startedBefore).toBe(w.startedBefore + 60_000);
    }
  });
});

describe('todayInZone near midnight', () => {
  const cases: { zone: string; now: string; today: string }[] = [
    { zone: 'Europe/Kyiv', now: '2024-03-05T21:59:59.999Z', today: '2024-03-05' },
    { zone: 'Europe/Kyiv', now: '2024-03-05T22:00:00.000Z', today: '2024-03-06' },
    { zone: 'Pacific/Kiritimati', now: '2024-03-05T09:59:59.999Z', today: '2024-03-05' },
    { zone: 'Pacific/Kiritimati', now: '2024-03-05T10:00:00.000Z', today: '2024-03-06' },
    { zone: 'Pacific/Pago_Pago', now: '2024-03-06T10:59:59.999Z', today: '2024-03-05' },
    { zone: 'Pacific/Pago_Pago', now: '2024-03-06T11:00:00.000Z', today: '2024-03-06' },
    { zone: 'Asia/Kathmandu', now: '2024-03-05T18:14:59.999Z', today: '2024-03-05' },
    { zone: 'Asia/Kathmandu', now: '2024-03-05T18:15:00.000Z', today: '2024-03-06' },
    { zone: 'America/St_Johns', now: '2024-03-06T03:29:59.999Z', today: '2024-03-05' },
    { zone: 'America/St_Johns', now: '2024-03-06T03:30:00.000Z', today: '2024-03-06' },
    { zone: 'Australia/Lord_Howe', now: '2024-07-01T13:29:59.999Z', today: '2024-07-01' },
    { zone: 'Australia/Lord_Howe', now: '2024-07-01T13:30:00.000Z', today: '2024-07-02' },
    { zone: 'America/New_York', now: '2025-01-01T04:59:59.999Z', today: '2024-12-31' },
    { zone: 'America/New_York', now: '2025-01-01T05:00:00.000Z', today: '2025-01-01' },
  ];
  for (const c of cases) {
    it(`${c.zone} at ${c.now} is ${c.today}`, () => {
      expect(todayInZone(c.zone, Date.parse(c.now))).toBe(c.today);
      expect(dayInZone(Date.parse(c.now), c.zone)).toBe(c.today);
    });
  }

  it('an invalid or empty zone falls back to UTC instead of the machine zone', () => {
    expect(todayInZone('Not/AZone', Date.parse('2024-03-05T23:30:00Z'))).toBe('2024-03-05');
    expect(todayInZone('', Date.parse('2024-03-05T23:30:00Z'))).toBe('2024-03-05');
  });
});

describe('parseJiraTimestamp', () => {
  it('reads every offset form exactly', () => {
    const base = Date.parse('2024-03-05T21:30:00.000Z');
    for (const s of [
      '2024-03-05T23:30:00.000+0200',
      '2024-03-05T23:30:00.000+02:00',
      '2024-03-05T23:30:00+0200',
      '2024-03-05T23:30+0200',
      '2024-03-05T21:30:00.000Z',
      '2024-03-05T21:30:00.000z',
      '2024-03-05T13:30:00.000-0800',
      '2024-03-06T11:30:00.000+1400',
      '2024-03-05T10:30:00.000-1100',
      '2024-03-06T03:15:00.000+05:45',
      '2024-03-05T18:00:00.000-03:30',
      '2024-03-05T23:30:00.000000+0200',
      ' 2024-03-05T23:30:00.000+0200 ',
    ]) {
      expect(parseJiraTimestamp(s), s).toBe(base);
    }
    expect(parseJiraTimestamp('2024-03-05T23:30:00.789+0200')).toBe(base + 789);
    expect(parseJiraTimestamp('2024-03-05T23:30:00.7+0200')).toBe(base + 700);
  });

  it('refuses ambiguous or impossible timestamps', () => {
    for (const s of [
      '2024-03-05T23:30:00.000', // no offset
      '2024-03-05',
      '2023-02-29T10:00:00.000+0000',
      '2024-13-01T10:00:00.000+0000',
      '2024-03-05T24:00:00.000+0000',
      '2024-03-05T23:60:00.000+0000',
      '2024-03-05T23:30:00.000+2500',
      'garbage',
      '',
    ]) {
      expect(parseJiraTimestamp(s), s).toBeNaN();
      expect(startedToDay(s, 'UTC'), s).toBe('');
    }
    expect(parseJiraTimestamp('2024-02-29T10:00:00.000+0000')).toBe(Date.parse('2024-02-29T10:00:00Z'));
  });
});

describe('zoneOffsetMinutes / timeInZone', () => {
  it('reports fractional-hour offsets and DST', () => {
    const jan = Date.parse('2024-01-15T12:00:00Z');
    const jul = Date.parse('2024-07-15T12:00:00Z');
    expect(zoneOffsetMinutes(jan, 'Asia/Kathmandu')).toBe(345);
    expect(zoneOffsetMinutes(jan, 'America/St_Johns')).toBe(-210);
    expect(zoneOffsetMinutes(jul, 'America/St_Johns')).toBe(-150);
    expect(zoneOffsetMinutes(jan, 'Australia/Lord_Howe')).toBe(660);
    expect(zoneOffsetMinutes(jul, 'Australia/Lord_Howe')).toBe(630);
    expect(zoneOffsetMinutes(jan, 'Pacific/Kiritimati')).toBe(840);
    expect(zoneOffsetMinutes(jan, 'Pacific/Pago_Pago')).toBe(-660);
    expect(zoneOffsetMinutes(jan + 999, 'Europe/Kyiv')).toBe(120);
    expect(timeInZone(Date.parse('2024-03-05T18:14:30Z'), 'Asia/Kathmandu')).toBe('23:59');
    expect(timeInZone(Date.parse('2024-03-05T22:00:00Z'), 'Europe/Kyiv')).toBe('00:00');
  });
});
