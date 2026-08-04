// Duration parsing and formatting. Pure functions, no DOM, fully unit-tested.
import type { DurationFormat } from '../types';

export type DurationParseResult = { ok: true; seconds: number } | { ok: false; error: string };

const MAX_SECONDS = 24 * 3600;

const HOUR_UNITS = new Set(['h', 'hr', 'hrs', 'hour', 'hours']);
const MINUTE_UNITS = new Set(['m', 'min', 'mins', 'minute', 'minutes']);
const DAY_WEEK_UNITS = new Set(['d', 'day', 'days', 'w', 'wk', 'wks', 'week', 'weeks']);

const NUMBER = '(\\d+(?:[.,]\\d+)?|[.,]\\d+)';

function toNumber(s: string): number {
  return Number(s.replace(',', '.'));
}

function fail(error: string): DurationParseResult {
  return { ok: false, error };
}

/**
 * Round a minute amount to whole minutes, half up. The amount is first cut to 12
 * significant digits so binary floating-point noise cannot flip a half-minute
 * (61.5 is stored as 61.49999999999999 after 1.025 * 60).
 */
function roundMinutes(minutes: number): number {
  return Math.round(Number(minutes.toPrecision(12)));
}

function finish(minutes: number): DurationParseResult {
  if (!Number.isFinite(minutes)) return fail(garbageMessage());
  const seconds = roundMinutes(minutes) * 60;
  if (seconds <= 0) return fail('Enter a duration greater than zero.');
  if (seconds > MAX_SECONDS) return fail("One entry can't be longer than 24 hours.");
  return { ok: true, seconds };
}

function garbageMessage(): string {
  return 'Enter a duration like 1h 30m, 1.5h, 90m or 1:30.';
}

/**
 * Parse a duration typed by a user into whole seconds (rounded to the minute).
 *
 * Accepted (case-insensitive, whitespace-tolerant):
 *   "1h 30m", "1h30m", "1.5h", "1,5h", "90m", "45 min", "2h", "1:30" (h:mm),
 *   "1.5" or "2" (a bare number means hours, as in Tempo and Clockwork).
 * Rejected with a clear English message: empty input, zero, negative values,
 * days/weeks units ("1d", "1w": the hours per day are site-configurable in
 * Jira, so the app asks for hours instead), unknown units, more than 24h in
 * one entry, garbage.
 */
export function parseDuration(input: string): DurationParseResult {
  const s = (input ?? '').trim().toLowerCase();
  if (s === '') return fail('Enter how long you worked, for example 1h 30m.');
  if (s.startsWith('-')) return fail('The duration must be a positive amount of time.');

  // h:mm
  const colon = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (colon) {
    const minutes = Number(colon[2]);
    if (minutes > 59) return fail('Minutes after the colon must be between 00 and 59.');
    return finish(Number(colon[1]) * 60 + minutes);
  }

  // Bare number = hours.
  if (new RegExp(`^${NUMBER}$`).test(s)) return finish(toNumber(s) * 60);

  // Sequence of <number><unit> tokens, e.g. "1h 30m", "1h30m", "45 min".
  const tokenRe = new RegExp(`${NUMBER}\\s*([a-z]+)`, 'y');
  let pos = 0;
  let minutes = 0;
  let sawHours = false;
  let sawMinutes = false;
  let matched = false;
  while (pos < s.length) {
    const tokenStart = pos;
    while (pos < s.length && /\s/.test(s[pos])) pos++;
    if (pos >= s.length) break;
    // A number may start with "." or "," only at the start or after whitespace:
    // "1h,30m" must not be read as 1h + 0.30m.
    if (pos === tokenStart && pos > 0 && (s[pos] === '.' || s[pos] === ',')) return fail(garbageMessage());
    tokenRe.lastIndex = pos;
    const m = tokenRe.exec(s);
    if (!m) return fail(garbageMessage());
    const value = toNumber(m[1]);
    const unit = m[2];
    if (HOUR_UNITS.has(unit)) {
      if (sawHours || sawMinutes) return fail(garbageMessage());
      sawHours = true;
      minutes += value * 60;
    } else if (MINUTE_UNITS.has(unit)) {
      if (sawMinutes) return fail(garbageMessage());
      sawMinutes = true;
      minutes += value;
    } else if (DAY_WEEK_UNITS.has(unit)) {
      return fail('Days and weeks are not supported. Enter hours instead, for example 8h.');
    } else {
      return fail(`Unknown unit "${unit}". Use h for hours and m for minutes.`);
    }
    matched = true;
    pos = tokenRe.lastIndex;
  }
  if (!matched) return fail(garbageMessage());
  return finish(minutes);
}

/**
 * Format seconds for display.
 *  - 'hm':      5400 -> "1h 30m", 3600 -> "1h", 2700 -> "45m", 0 -> "0h".
 *               Rounds to the nearest minute and carries (3599.6 s -> "1h").
 *  - 'decimal': 5400 -> "1.5h", 900 -> "0.25h", 0 -> "0h"; at most 2 decimals, trailing zeros trimmed.
 */
export function formatDuration(seconds: number, format: DurationFormat): string {
  if (!Number.isFinite(seconds)) return '0h';
  if (format === 'decimal') {
    const hours = secondsToDecimalHours(seconds);
    return `${hours === 0 ? 0 : hours}h`;
  }
  const totalMinutes = Math.round(Math.abs(seconds) / 60);
  if (totalMinutes === 0) return '0h';
  const sign = seconds < 0 ? '-' : '';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h && m) return `${sign}${h}h ${m}m`;
  if (h) return `${sign}${h}h`;
  return `${sign}${m}m`;
}

/** Decimal hours rounded to 2 places, for CSV export and charts. 5400 -> 1.5. */
export function secondsToDecimalHours(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  const v = Math.round(seconds / 36) / 100;
  return v === 0 ? 0 : v; // no "-0"
}

/** Text to prefill a duration input when editing: 5400 -> "1h 30m". */
export function formatDurationInput(seconds: number): string {
  return formatDuration(seconds, 'hm');
}

/**
 * Seconds to save when editing a worklog whose stored duration is
 * `originalSeconds`. While the text is still the prefilled
 * formatDurationInput(originalSeconds), the original value is kept exactly: no
 * rounding to whole minutes (3640 s stays 3640 s) and no 24-hour limit (Jira
 * allows longer worklogs, e.g. "1w"), so editing only the comment, date or
 * start time never changes the duration. Anything else is parsed with parseDuration.
 */
export function parseEditedDuration(input: string, originalSeconds: number): DurationParseResult {
  if (Number.isFinite(originalSeconds) && originalSeconds > 0 && (input ?? '').trim() === formatDurationInput(originalSeconds)) {
    return { ok: true, seconds: originalSeconds };
  }
  return parseDuration(input);
}

/**
 * Parse the "expected hours per working day" setting: a number of hours from 0
 * to 24 ("7.75", "7,5"), kept to the minute (7.75 -> 7h 45m, not snapped to
 * half hours). Returns null for empty or invalid input.
 */
export function parseTargetHours(text: string): number | null {
  const t = (text ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 24) return null;
  return Math.round(n * 60) / 60;
}
