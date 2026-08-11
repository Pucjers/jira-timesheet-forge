// Splitting a report range into chunks that are loaded by separate resolver
// calls, and merging what comes back. Chunking exists because one Forge
// invocation must finish within 25 s; see docs/architecture.md.
import { addDays, isValidIsoDate, weekEnd } from './dates';
import { dayBoundsInZone, parseJiraTimestamp } from './timezone';
import type { DateRange, IsoDate, RawWorklog, ScopeFilters } from '../types';

export interface Chunk {
  /** Stable id: `${startDate}_${endDate}`. */
  id: string;
  startDate: IsoDate;
  endDate: IsoDate;
}

/** A completed, cached chunk as the planner sees it. */
export interface CachedRange {
  scopeKey: string;
  startDate: IsoDate;
  endDate: IsoDate;
}

/** Default maximum days per chunk. */
export const DEFAULT_CHUNK_DAYS = 7;

function makeChunk(startDate: IsoDate, endDate: IsoDate): Chunk {
  return { id: `${startDate}_${endDate}`, startDate, endDate };
}

/**
 * Split [startDate, endDate] into chunks aligned to ISO weeks (Monday..Sunday)
 * and clipped to the range, then further split so no chunk exceeds maxDays.
 * Example: 2024-01-03..2024-01-16 (Wed..Tue) -> [01-03..01-07], [01-08..01-14], [01-15..01-16].
 * Returns [] when the range is empty/reversed.
 */
export function splitIntoChunks(range: DateRange, maxDays: number = DEFAULT_CHUNK_DAYS): Chunk[] {
  const { startDate, endDate } = range;
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || endDate < startDate) return [];
  const size = Math.max(1, Math.floor(Number.isFinite(maxDays) ? maxDays : DEFAULT_CHUNK_DAYS));
  const out: Chunk[] = [];
  let cur = startDate;
  while (cur <= endDate) {
    let end = weekEnd(cur);
    const bySize = addDays(cur, size - 1);
    if (bySize < end) end = bySize;
    if (endDate < end) end = endDate;
    out.push(makeChunk(cur, end));
    cur = addDays(end, 1);
  }
  return out;
}

function canonicalList(values: string[] | undefined, transform: (s: string) => string): string[] {
  const set = new Set<string>();
  for (const v of values ?? []) {
    const t = transform(String(v).trim());
    if (t) set.add(t);
  }
  return [...set].sort();
}

/**
 * Canonical cache-partition key for the non-date filters plus the time zone.
 * Order-insensitive for arrays, trims and lowercases the comment, uppercases
 * issue keys, so equivalent filters share a cache entry.
 */
export function scopeKey(filters: ScopeFilters, timeZone: string): string {
  return JSON.stringify({
    p: canonicalList(filters.projectKeys, (s) => s),
    a: canonicalList(filters.accountIds, (s) => s),
    i: canonicalList(filters.issueKeys, (s) => s.toUpperCase()),
    c: (filters.commentContains ?? '').trim().toLowerCase(),
    tz: timeZone,
  });
}

/**
 * Decide what must be fetched for `range` given completed cached ranges.
 * A day is covered when some cached range with the same scopeKey contains it.
 * `reuse` lists every cached range (same scopeKey) that overlaps `range`;
 * `toFetch` is the uncovered days grouped into maximal consecutive runs, each
 * run split with splitIntoChunks(run, maxDays).
 */
export function planChunks(
  range: DateRange,
  key: string,
  cached: CachedRange[],
  maxDays: number = DEFAULT_CHUNK_DAYS,
): { reuse: CachedRange[]; toFetch: Chunk[] } {
  const { startDate, endDate } = range;
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || endDate < startDate) return { reuse: [], toFetch: [] };
  const same = cached.filter((c) => c.scopeKey === key);
  const reuse = same.filter((c) => c.startDate <= endDate && c.endDate >= startDate);
  const covered = (day: IsoDate) => reuse.some((c) => c.startDate <= day && day <= c.endDate);

  const toFetch: Chunk[] = [];
  let runStart: IsoDate | null = null;
  let prev: IsoDate | null = null;
  for (let day = startDate; day <= endDate; day = addDays(day, 1)) {
    if (covered(day)) {
      if (runStart && prev) toFetch.push(...splitIntoChunks({ startDate: runStart, endDate: prev }, maxDays));
      runStart = null;
    } else if (!runStart) {
      runStart = day;
    }
    prev = day;
  }
  if (runStart && prev) toFetch.push(...splitIntoChunks({ startDate: runStart, endDate: prev }, maxDays));
  return { reuse, toFetch };
}

/** Compare worklog ids: numeric ids numerically, anything else as strings. */
export function compareWorklogIds(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b) && a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Merge worklog lists from several chunks/batches. Deduplicates by worklog id;
 * when the same id appears more than once, the LAST occurrence wins (newer data).
 * Output order: by `started` instant ascending, then id.
 */
export function mergeWorklogs(lists: RawWorklog[][]): RawWorklog[] {
  const byId = new Map<string, RawWorklog>();
  for (const list of lists) for (const w of list) byId.set(w.id, w);
  return sortByStarted([...byId.values()]);
}

/**
 * Sort worklogs by `started` instant ascending, then id (unparseable timestamps last).
 * Returns a new array.
 */
export function sortByStarted<T extends RawWorklog>(worklogs: T[]): T[] {
  const keyed = worklogs.map((w) => ({ w, t: parseJiraTimestamp(w.started) }));
  keyed.sort((x, y) => {
    const xn = Number.isNaN(x.t);
    const yn = Number.isNaN(y.t);
    if (xn !== yn) return xn ? 1 : -1;
    if (!xn && x.t !== y.t) return x.t - y.t;
    return compareWorklogIds(x.w.id, y.w.id);
  });
  return keyed.map((k) => k.w);
}

/**
 * Epoch-ms window to send as startedAfter/startedBefore for a chunk: the exact
 * day bounds of the chunk in the viewer's zone, widened by `padMs` (default 60 000)
 * on both sides because Jira's inclusive/exclusive semantics are not documented.
 * Worklogs are always re-filtered by their computed day afterwards.
 */
export function fetchWindow(chunk: Chunk, timeZone: string, padMs: number = 60_000): { startedAfter: number; startedBefore: number } {
  const { startMs, endMs } = dayBoundsInZone(chunk.startDate, chunk.endDate, timeZone);
  return { startedAfter: startMs - padMs, startedBefore: endMs + padMs };
}

/** Split items into arrays of at most `size` (size >= 1). */
export function batch<T>(items: T[], size: number): T[][] {
  const n = Math.max(1, Math.floor(Number.isFinite(size) ? size : 1));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/**
 * Run fn over items with at most `limit` calls in flight; results keep input order.
 * The first rejection rejects the returned promise (calls already started still finish,
 * no new calls are started).
 */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  const workers = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  if (items.length === 0) return results;
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
