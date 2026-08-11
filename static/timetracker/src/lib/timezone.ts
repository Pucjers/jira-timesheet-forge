// Time-zone handling. Jira returns worklog `started` as an instant with an
// offset (e.g. "2024-03-05T23:30:00.000+0200"); the offset Jira chooses is not
// necessarily the viewer's. A worklog belongs to the calendar day on which it
// started IN THE VIEWER'S JIRA PROFILE TIME ZONE, which is also how Jira's own
// JQL `worklogDate` and the issue worklog tab interpret dates. Never slice the
// first ten characters of `started`: that picks the day in whatever offset Jira
// used, which is wrong whenever it differs from the viewer's zone.
//
// All functions are pure (Intl only); `now` is injectable for tests.
import { addDays } from './dates';
import type { IsoDate } from '../types';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const validity = new Map<string, boolean>();
const formatters = new Map<string, Intl.DateTimeFormat>();

/** True when Intl recognises the IANA zone name. */
export function isValidTimeZone(timeZone: string | undefined | null): boolean {
  if (typeof timeZone !== 'string' || timeZone.trim() === '') return false;
  const cached = validity.get(timeZone);
  if (cached !== undefined) return cached;
  let ok: boolean;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    ok = true;
  } catch {
    ok = false;
  }
  validity.set(timeZone, ok);
  return ok;
}

/** The zone if valid, otherwise "UTC". */
export function safeTimeZone(timeZone: string | undefined | null): string {
  return isValidTimeZone(timeZone) ? (timeZone as string) : 'UTC';
}

function formatter(timeZone: string): Intl.DateTimeFormat {
  const tz = safeTimeZone(timeZone);
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(epochMs: number, timeZone: string): WallClock {
  const out: WallClock = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of formatter(timeZone).formatToParts(new Date(epochMs))) {
    switch (p.type) {
      case 'year':
        out.year = Number(p.value);
        break;
      case 'month':
        out.month = Number(p.value);
        break;
      case 'day':
        out.day = Number(p.value);
        break;
      case 'hour':
        out.hour = Number(p.value) % 24; // some engines print "24" for midnight
        break;
      case 'minute':
        out.minute = Number(p.value);
        break;
      case 'second':
        out.second = Number(p.value);
        break;
    }
  }
  return out;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * Parse a Jira timestamp to epoch ms. Accepts offsets "+0200", "+02:00", "-0530", "Z",
 * with or without milliseconds. Returns NaN when unparseable (including a missing offset,
 * because the instant would then be ambiguous).
 */
export function parseJiraTimestamp(s: string): number {
  if (typeof s !== 'string') return NaN;
  const m = TIMESTAMP_RE.exec(s.trim());
  if (!m) return NaN;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return NaN;
  const dim = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > dim) return NaN;

  let offsetMinutes = 0;
  const off = m[8];
  if (off.toUpperCase() !== 'Z') {
    const digits = off.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2));
    const om = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    if (oh > 18 || om > 59) return NaN;
    offsetMinutes = (oh * 60 + om) * (off[0] === '-' ? -1 : 1);
  }
  return Date.UTC(year, month - 1, day, hour, minute, second, ms) - offsetMinutes * MINUTE_MS;
}

/** Calendar day of an instant in a zone. */
export function dayInZone(epochMs: number, timeZone: string): IsoDate {
  const w = wallClock(epochMs, timeZone);
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/**
 * Calendar day of a Jira `started` string in a zone.
 * Returns "" when the timestamp cannot be parsed (such a worklog falls into no day).
 */
export function startedToDay(started: string, timeZone: string): IsoDate {
  const ms = parseJiraTimestamp(started);
  if (Number.isNaN(ms)) return '';
  return dayInZone(ms, timeZone);
}

/** Wall-clock "HH:mm" of an instant in a zone. */
export function timeInZone(epochMs: number, timeZone: string): string {
  const w = wallClock(epochMs, timeZone);
  return `${pad(w.hour)}:${pad(w.minute)}`;
}

/** UTC offset of the zone at that instant, in minutes (Europe/Kyiv in summer: +180). */
export function zoneOffsetMinutes(epochMs: number, timeZone: string): number {
  const wholeSecond = epochMs - (((epochMs % 1000) + 1000) % 1000);
  const w = wallClock(wholeSecond, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - wholeSecond) / MINUTE_MS);
}

function parseTime(time: string): { h: number; m: number } {
  const t = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!t) throw new RangeError(`Invalid time "${time}"`);
  return { h: Number(t[1]), m: Number(t[2]) };
}

/**
 * The instant at which the wall clock in `timeZone` shows date + time ("HH:mm").
 * DST gap (time does not exist): use the instant just after the gap (e.g. 02:30 on a
 * spring-forward night with a 02:00->03:00 jump resolves to 03:30 wall time).
 * DST overlap (time occurs twice): use the earlier instant.
 */
export function zonedToEpoch(date: IsoDate, time: string, timeZone: string): number {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!d) throw new RangeError(`Invalid date "${date}"`);
  const { h, m } = parseTime(time);
  // The wall-clock reading expressed as if it were UTC.
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h, m);

  // Offsets in effect around that wall time. Real instants for this wall time lie
  // within +-14 h of `wall`, and zones never change offset twice within two days,
  // so the offsets one day before and after cover every candidate.
  const before = zoneOffsetMinutes(wall - DAY_MS, timeZone);
  const after = zoneOffsetMinutes(wall + DAY_MS, timeZone);

  const solutions: number[] = [];
  for (const offset of before === after ? [before] : [before, after]) {
    const t = wall - offset * MINUTE_MS;
    if (zoneOffsetMinutes(t, timeZone) === offset) solutions.push(t);
  }
  if (solutions.length > 0) return Math.min(...solutions); // overlap -> earlier instant

  // Gap: the wall time does not exist. Reading it with the pre-transition offset
  // gives the instant just after the jump (02:30 -> 03:30 for a one-hour jump).
  return wall - before * MINUTE_MS;
}

function formatOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
}

/**
 * Jira `started` string for a wall-clock date/time in a zone:
 * ("2024-03-05", "23:30", "Europe/Kyiv") -> "2024-03-05T23:30:00.000+0200".
 * The offset is the zone's offset at that instant, so Jira stores exactly the
 * moment the user meant and the worklog lands on the day they clicked.
 */
export function formatJiraStarted(date: IsoDate, time: string, timeZone: string): string {
  const t = zonedToEpoch(date, time, timeZone);
  const offset = zoneOffsetMinutes(t, timeZone);
  const local = new Date(t + offset * MINUTE_MS);
  const day = `${pad(local.getUTCFullYear(), 4)}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  return `${day}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:00.000${formatOffset(offset)}`;
}

/** Today's calendar date in the zone. */
export function todayInZone(timeZone: string, now: number = Date.now()): IsoDate {
  return dayInZone(now, timeZone);
}

/**
 * Epoch-ms window covering whole calendar days [startDate, endDate] in the zone:
 * startMs = midnight starting startDate; endMs = midnight starting the day after endDate (exclusive).
 */
export function dayBoundsInZone(startDate: IsoDate, endDate: IsoDate, timeZone: string): { startMs: number; endMs: number } {
  return {
    startMs: zonedToEpoch(startDate, '00:00', timeZone),
    endMs: zonedToEpoch(addDays(endDate, 1), '00:00', timeZone),
  };
}

/** Validate "HH:mm" (00:00–23:59). */
export function isValidTime(time: string): boolean {
  return typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

