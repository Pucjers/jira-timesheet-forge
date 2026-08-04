// Calendar-date helpers on "yyyy-mm-dd" strings. Pure and time-zone free:
// every function treats its input as a calendar day, never as an instant,
// so results do not depend on the browser's time zone.
import type { DateRange, IsoDate, RangePreset } from '../types';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Ymd {
  y: number;
  m: number; // 1..12
  d: number;
}

function parts(date: IsoDate): Ymd {
  const m = ISO_RE.exec(date);
  if (!m) throw new RangeError(`Invalid calendar date "${date}"`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/** Days since 1970-01-01 (UTC arithmetic on a calendar day, no time zone involved). */
function toDayNumber(date: IsoDate): number {
  const { y, m, d } = parts(date);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

function fromUtcDate(dt: Date): IsoDate {
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function fromDayNumber(n: number): IsoDate {
  return fromUtcDate(new Date(n * DAY_MS));
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function ymd(y: number, m: number, d: number): IsoDate {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** First day of the month `n` months after the month containing date. */
function addMonthsToMonthStart(date: IsoDate, n: number): IsoDate {
  const { y, m } = parts(date);
  const idx = y * 12 + (m - 1) + n;
  return ymd(Math.floor(idx / 12), (idx % 12) + 1, 1);
}

function monthIndex(date: IsoDate): number {
  const { y, m } = parts(date);
  return y * 12 + (m - 1);
}

export function isValidIsoDate(s: string): boolean {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

/** date + n days (n may be negative). */
export function addDays(date: IsoDate, n: number): IsoDate {
  return fromDayNumber(toDayNumber(date) + Math.trunc(n));
}

/** Whole days from a to b (b - a). diffDays('2024-01-01','2024-01-03') === 2. */
export function diffDays(a: IsoDate, b: IsoDate): number {
  return toDayNumber(b) - toDayNumber(a);
}

/** Every day from start to end inclusive; [] when end < start. */
export function eachDay(start: IsoDate, end: IsoDate): IsoDate[] {
  const a = toDayNumber(start);
  const b = toDayNumber(end);
  const out: IsoDate[] = [];
  for (let n = a; n <= b; n++) out.push(fromDayNumber(n));
  return out;
}

/** 0 = Monday ... 6 = Sunday. */
export function dayOfWeek(date: IsoDate): number {
  // 1970-01-01 was a Thursday (3 when Monday = 0).
  return (((toDayNumber(date) + 3) % 7) + 7) % 7;
}

/** Saturday or Sunday. */
export function isWeekend(date: IsoDate): boolean {
  return dayOfWeek(date) >= 5;
}

/** Monday of the ISO week containing date. */
export function weekStart(date: IsoDate): IsoDate {
  return addDays(date, -dayOfWeek(date));
}

/** Sunday of the ISO week containing date. */
export function weekEnd(date: IsoDate): IsoDate {
  return addDays(date, 6 - dayOfWeek(date));
}

/** ISO-8601 week-numbering year and week (week 1 contains the year's first Thursday). */
export function isoWeek(date: IsoDate): { year: number; week: number } {
  const thursday = addDays(date, 3 - dayOfWeek(date));
  const year = parts(thursday).y;
  const week = Math.floor(diffDays(ymd(year, 1, 1), thursday) / 7) + 1;
  return { year, week };
}

export function monthStart(date: IsoDate): IsoDate {
  const { y, m } = parts(date);
  return ymd(y, m, 1);
}

export function monthEnd(date: IsoDate): IsoDate {
  const { y, m } = parts(date);
  return ymd(y, m, daysInMonth(y, m));
}

/** "yyyy-mm". */
export function monthKey(date: IsoDate): string {
  return date.slice(0, 7);
}

/** Range for a preset relative to `today` (today must be computed in the viewer's Jira time zone). */
export function presetRange(preset: Exclude<RangePreset, 'custom'>, today: IsoDate): DateRange {
  switch (preset) {
    case 'thisWeek':
      return { startDate: weekStart(today), endDate: weekEnd(today) };
    case 'lastWeek': {
      const d = addDays(today, -7);
      return { startDate: weekStart(d), endDate: weekEnd(d) };
    }
    case 'thisMonth':
      return { startDate: monthStart(today), endDate: monthEnd(today) };
    case 'lastMonth': {
      const d = addDays(monthStart(today), -1);
      return { startDate: monthStart(d), endDate: monthEnd(d) };
    }
  }
}

/** The preset whose range equals `range` for this `today`, else 'custom'. */
export function detectPreset(range: DateRange, today: IsoDate): RangePreset {
  const presets: Exclude<RangePreset, 'custom'>[] = ['thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'];
  for (const p of presets) {
    const r = presetRange(p, today);
    if (r.startDate === range.startDate && r.endDate === range.endDate) return p;
  }
  return 'custom';
}

function isWholeMonths(r: DateRange): boolean {
  return r.startDate === monthStart(r.startDate) && r.endDate === monthEnd(r.endDate);
}

/**
 * Previous/next period for the arrows in the toolbar.
 *  - whole ISO weeks (Mon..Sun, N weeks): shift by N weeks;
 *  - whole calendar months (1st..last day, N months): shift by N months, landing on whole months
 *    (e.g. Jan 1–31 -> Feb 1–28/29);
 *  - anything else: shift by its length in days.
 * A range that is both (e.g. Mon 1 Feb – Sun 28 Feb 2021) is treated as whole months,
 * because that is what the user picked it as.
 */
export function shiftRange(range: DateRange, direction: -1 | 1): DateRange {
  const r = normalizeRange(range);
  if (isWholeMonths(r)) {
    const n = monthIndex(r.endDate) - monthIndex(r.startDate) + 1;
    const startDate = addMonthsToMonthStart(r.startDate, n * direction);
    const endDate = monthEnd(addMonthsToMonthStart(startDate, n - 1));
    return { startDate, endDate };
  }
  // Whole ISO weeks are 7N days long, so shifting by the length in days is
  // exactly "shift by N weeks"; any other range shifts by its length as well.
  const length = diffDays(r.startDate, r.endDate) + 1;
  return { startDate: addDays(r.startDate, length * direction), endDate: addDays(r.endDate, length * direction) };
}

/** Clamp/validate a range: swaps start/end when reversed. */
export function normalizeRange(range: DateRange): DateRange {
  if (range.endDate < range.startDate) return { startDate: range.endDate, endDate: range.startDate };
  return { startDate: range.startDate, endDate: range.endDate };
}

/** Short English weekday name, "Mon".."Sun". */
export function weekdayShort(date: IsoDate): string {
  return WEEKDAYS[dayOfWeek(date)];
}

/** "2 Dec" */
export function formatDayMonth(date: IsoDate): string {
  const { m, d } = parts(date);
  return `${d} ${MONTHS[m - 1]}`;
}

/** "Mon, 2 Dec 2026" */
export function formatLongDate(date: IsoDate): string {
  return `${weekdayShort(date)}, ${formatDayMonth(date)} ${parts(date).y}`;
}

/** "Dec 2026" for a "yyyy-mm" key or a date. */
export function formatMonth(dateOrMonthKey: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(dateOrMonthKey);
  if (!m) return dateOrMonthKey;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return dateOrMonthKey;
  return `${MONTHS[month - 1]} ${Number(m[1])}`;
}

/**
 * Compact label for a range: "1 – 7 Dec 2026", "28 Nov – 4 Dec 2026",
 * "28 Dec 2026 – 3 Jan 2027", "2 Dec 2026" (single day), "Dec 2026" (whole month).
 */
export function formatRangeLabel(range: DateRange): string {
  const { startDate, endDate } = normalizeRange(range);
  const a = parts(startDate);
  const b = parts(endDate);
  if (startDate === endDate) return `${formatDayMonth(startDate)} ${a.y}`;
  if (a.y === b.y && a.m === b.m && isWholeMonths({ startDate, endDate })) return formatMonth(startDate);
  if (a.y === b.y && a.m === b.m) return `${a.d} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.y === b.y) return `${formatDayMonth(startDate)} – ${formatDayMonth(endDate)} ${b.y}`;
  return `${formatDayMonth(startDate)} ${a.y} – ${formatDayMonth(endDate)} ${b.y}`;
}
