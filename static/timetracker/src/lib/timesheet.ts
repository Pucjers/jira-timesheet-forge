// Day-level timesheet: one column per day, rows grouped by person (expandable
// to issues) or by issue (expandable to people), with daily/row totals and
// under/over indicators against the expected hours per working day.
import { sortByStarted } from './chunks';
import { secondsRecord } from './pivot';
import { eachDay, isValidIsoDate, isWeekend, normalizeRange, weekdayShort } from './dates';
import type { DateRange, IsoDate, TimesheetGroup, UserRef, Worklog } from '../types';

/** Why a day has no data yet: its chunk is still queued/loading, or it failed. */
export type DayLoadState = 'loading' | 'failed';

export interface DayColumn {
  date: IsoDate;
  /** "Mon" */
  weekday: string;
  /** "2" */
  dayOfMonth: string;
  isWeekend: boolean;
  isToday: boolean;
  /** After today in the viewer's zone. */
  isFuture: boolean;
  /**
   * Set when this day's data is not loaded (its chunk is still loading or
   * failed). Absent = loaded. Such a day says nothing about what was logged:
   * it gets no status colour and is left out of expected totals.
   */
  unloaded?: DayLoadState;
}

export interface TimesheetRow {
  key: string;
  label: string;
  kind: 'person' | 'issue';
  accountId?: string;
  issueKey?: string;
  /** For issue rows. */
  issueSummary?: string;
  /** Seconds per day; missing day = 0. */
  days: Record<IsoDate, number>;
  total: number;
  /** person rows -> issue children; issue rows -> person children. Sorted like top level. */
  children: TimesheetRow[];
}

export interface TimesheetResult {
  groupBy: TimesheetGroup;
  days: DayColumn[];
  rows: TimesheetRow[];
  dayTotals: Record<IsoDate, number>;
  grandTotal: number;
  worklogCount: number;
}

export interface BuildTimesheetOptions {
  range: DateRange;
  groupBy: TimesheetGroup;
  /** Today in the viewer's zone, for isToday/isFuture. */
  today: IsoDate;
  /** Person grouping only: people to include even with no worklogs (deduplicated by accountId). */
  extraPeople?: UserRef[];
  /** Days whose data is not loaded (see unloadedDays()); copied onto DayColumn.unloaded. */
  unloadedDays?: ReadonlyMap<IsoDate, DayLoadState>;
}

/** The parts of a load chunk that unloadedDays() needs (structurally a ChunkState). */
export interface ChunkLoadInfo {
  startDate: IsoDate;
  endDate: IsoDate;
  phase: string;
}

/**
 * Days of `range` whose data is not loaded: days of chunks in 'error' are
 * 'failed', days of chunks that are not 'done' yet are 'loading'. A day that
 * some 'done' chunk covers counts as loaded. `chunks` null (nothing started
 * yet) marks every day of the range as 'loading'.
 */
export function unloadedDays(chunks: readonly ChunkLoadInfo[] | null, range: DateRange): Map<IsoDate, DayLoadState> {
  const out = new Map<IsoDate, DayLoadState>();
  if (!isValidIsoDate(range.startDate) || !isValidIsoDate(range.endDate)) return out;
  const r = normalizeRange(range);
  if (chunks === null) {
    for (const d of eachDay(r.startDate, r.endDate)) out.set(d, 'loading');
    return out;
  }
  const done = new Set<IsoDate>();
  const clip = (c: ChunkLoadInfo): IsoDate[] => {
    if (!isValidIsoDate(c.startDate) || !isValidIsoDate(c.endDate)) return [];
    const start = c.startDate > r.startDate ? c.startDate : r.startDate;
    const end = c.endDate < r.endDate ? c.endDate : r.endDate;
    return start <= end ? eachDay(start, end) : [];
  };
  for (const c of chunks) if (c.phase === 'done') for (const d of clip(c)) done.add(d);
  for (const c of chunks) {
    if (c.phase === 'done') continue;
    const state: DayLoadState = c.phase === 'error' ? 'failed' : 'loading';
    for (const d of clip(c)) {
      if (done.has(d)) continue;
      // 'failed' wins over 'loading' so a Retry hint is never hidden.
      if (out.get(d) !== 'failed') out.set(d, state);
    }
  }
  return out;
}

const nameCollator = new Intl.Collator('en', { sensitivity: 'base' });

/** Natural issue-key order: project key, then issue number numerically (ABC-2 before ABC-10). */
export function compareIssueKeys(a: string, b: string): number {
  const ma = /^(.*)-(\d+)$/.exec(a);
  const mb = /^(.*)-(\d+)$/.exec(b);
  if (ma && mb) {
    if (ma[1] !== mb[1]) return ma[1] < mb[1] ? -1 : 1;
    const na = Number(ma[2]);
    const nb = Number(mb[2]);
    if (na !== nb) return na - nb;
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePeople(a: TimesheetRow, b: TimesheetRow): number {
  return nameCollator.compare(a.label, b.label) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

function compareIssueRowsByTotal(a: TimesheetRow, b: TimesheetRow): number {
  return b.total - a.total || compareIssueKeys(a.key, b.key);
}

function compareIssueRowsByKey(a: TimesheetRow, b: TimesheetRow): number {
  return compareIssueKeys(a.key, b.key);
}

function personRow(accountId: string, name: string): TimesheetRow {
  return { key: accountId, label: name || accountId, kind: 'person', accountId, days: secondsRecord(), total: 0, children: [] };
}

function issueRow(w: Worklog): TimesheetRow {
  return {
    key: w.issueKey,
    label: w.issueKey,
    kind: 'issue',
    issueKey: w.issueKey,
    issueSummary: w.issue.summary,
    days: secondsRecord(),
    total: 0,
    children: [],
  };
}

function add(row: TimesheetRow, day: IsoDate, sec: number): void {
  row.days[day] = (row.days[day] ?? 0) + sec;
  row.total += sec;
}

/**
 * Build the grid. Worklogs outside the range are ignored.
 * Person rows: sorted by display name (case-insensitive), children (issues) by total desc then key.
 * Issue rows: sorted by issue key (project then number, numerically: ABC-2 before ABC-10), children by name.
 * Rows carry `label` = display name (person) or issue key (issue; the summary is in `issueSummary`).
 */
export function buildTimesheet(worklogs: Worklog[], options: BuildTimesheetOptions): TimesheetResult {
  const { groupBy, today } = options;
  const valid = isValidIsoDate(options.range.startDate) && isValidIsoDate(options.range.endDate);
  const range = normalizeRange(options.range);
  const days: DayColumn[] = valid
    ? eachDay(range.startDate, range.endDate).map((date) => {
        const col: DayColumn = {
          date,
          weekday: weekdayShort(date),
          dayOfMonth: String(Number(date.slice(8, 10))),
          isWeekend: isWeekend(date),
          isToday: date === today,
          isFuture: date > today,
        };
        const unloaded = options.unloadedDays?.get(date);
        if (unloaded) col.unloaded = unloaded;
        return col;
      })
    : [];

  const top = new Map<string, { row: TimesheetRow; children: Map<string, TimesheetRow> }>();
  const dayTotals: Record<IsoDate, number> = secondsRecord();
  let grandTotal = 0;
  let worklogCount = 0;
  const seen = new Set<string>();

  for (const w of worklogs) {
    if (!valid || !w.day || w.day < range.startDate || w.day > range.endDate) continue;
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const sec = w.timeSpentSeconds || 0;
    worklogCount++;
    grandTotal += sec;
    dayTotals[w.day] = (dayTotals[w.day] ?? 0) + sec;

    const topKey = groupBy === 'person' ? w.authorAccountId : w.issueKey;
    let entry = top.get(topKey);
    if (!entry) {
      entry = { row: groupBy === 'person' ? personRow(w.authorAccountId, w.authorName) : issueRow(w), children: new Map() };
      top.set(topKey, entry);
    }
    add(entry.row, w.day, sec);

    const childKey = groupBy === 'person' ? w.issueKey : w.authorAccountId;
    let child = entry.children.get(childKey);
    if (!child) {
      child = groupBy === 'person' ? issueRow(w) : personRow(w.authorAccountId, w.authorName);
      entry.children.set(childKey, child);
    }
    add(child, w.day, sec);
  }

  if (groupBy === 'person') {
    for (const p of options.extraPeople ?? []) {
      if (!p?.accountId || top.has(p.accountId)) continue;
      top.set(p.accountId, { row: personRow(p.accountId, p.displayName), children: new Map() });
    }
  }

  const rows = [...top.values()].map(({ row, children }) => {
    row.children = [...children.values()].sort(groupBy === 'person' ? compareIssueRowsByTotal : comparePeople);
    return row;
  });
  rows.sort(groupBy === 'person' ? comparePeople : compareIssueRowsByKey);

  return { groupBy, days, rows, dayTotals, grandTotal, worklogCount };
}

export type CellStatus =
  /** Working day in the past or today with nothing logged. */
  | 'missing'
  /** Working day, something logged but less than the target. */
  | 'under'
  /** Working day, logged exactly the target (compared in whole minutes). */
  | 'met'
  /** More than the target on a working day. */
  | 'over'
  /** Weekend with nothing logged. */
  | 'off'
  /** Weekend with time logged. */
  | 'weekend-logged'
  /** Future working day with nothing logged. */
  | 'future'
  /** The day's data is not loaded (chunk loading or failed): no claim about what was logged. */
  | 'unloaded';

/**
 * Status of one person-day cell. Seconds and target are compared after rounding
 * to whole minutes, so 28 799.6 s counts as 'met' for an 8h target.
 * Precedence: day not loaded -> 'unloaded'; weekend -> 'off' / 'weekend-logged'; future working day with 0 -> 'future';
 * working day with 0 -> 'missing'; < target -> 'under'; == target -> 'met'; > target -> 'over'.
 * A future working day with time logged is evaluated like any other working day.
 * targetSeconds <= 0 disables the comparison: logged working days are 'met' and
 * empty working days are 'off'.
 */
export function cellStatus(seconds: number, day: DayColumn, targetSeconds: number): CellStatus {
  if (day.unloaded) return 'unloaded';
  const minutes = Math.round((Number.isFinite(seconds) ? seconds : 0) / 60);
  const logged = minutes > 0;
  if (day.isWeekend) return logged ? 'weekend-logged' : 'off';
  if (!(targetSeconds > 0)) return logged ? 'met' : 'off';
  if (!logged) return day.isFuture ? 'future' : 'missing';
  const target = Math.round(targetSeconds / 60);
  if (minutes < target) return 'under';
  if (minutes === target) return 'met';
  return 'over';
}

/** Expected seconds for a person over the given days: working (non-weekend) days x target. */
export function expectedSeconds(days: DayColumn[], targetSeconds: number): number {
  if (!(targetSeconds > 0)) return 0;
  return days.filter((d) => !d.isWeekend).length * targetSeconds;
}

/**
 * Expected seconds up to and including today: working days that are not in the
 * future x target. Used for row totals, so a PM looking at the current week or
 * month on a Wednesday compares people against Mon–Wed, not the whole period.
 * For a period entirely in the past this equals expectedSeconds().
 */
export function expectedSecondsToDate(days: DayColumn[], targetSeconds: number): number {
  return expectedSeconds(days.filter((d) => !d.isFuture), targetSeconds);
}

/**
 * Expected seconds and the number of working days behind one person row's
 * total, consistent with cellStatus(): a weekday counts when its data is
 * loaded and it is not in the future, or it is in the future but already has
 * time logged (a pre-logged future day is judged like any working day). So a
 * person who pre-logs tomorrow is not shown a day "over", and days of a chunk
 * that failed or is still loading are not counted as expected-but-missing.
 */
export function rowExpectation(
  days: DayColumn[],
  rowDays: Record<IsoDate, number>,
  targetSeconds: number,
): { expectedSeconds: number; workingDays: number } {
  if (!(targetSeconds > 0)) return { expectedSeconds: 0, workingDays: 0 };
  let workingDays = 0;
  for (const d of days) {
    if (d.isWeekend || d.unloaded) continue;
    const sec = rowDays[d.date] ?? 0;
    const logged = Math.round((Number.isFinite(sec) ? sec : 0) / 60) > 0;
    if (!d.isFuture || logged) workingDays++;
  }
  return { expectedSeconds: workingDays * targetSeconds, workingDays };
}

/** Which timesheet cell/total was clicked. Omitted parts mean "any". */
export interface TimesheetCellRef {
  rowKey?: string;
  subRowKey?: string;
  day?: IsoDate;
}

/** Worklogs behind a timesheet cell, consistent with buildTimesheet. Sorted by started. */
export function selectTimesheetWorklogs(worklogs: Worklog[], groupBy: TimesheetGroup, cell: TimesheetCellRef): Worklog[] {
  const seen = new Set<string>();
  const picked = worklogs.filter((w) => {
    if (seen.has(w.id)) return false;
    const rowKey = groupBy === 'person' ? w.authorAccountId : w.issueKey;
    const subKey = groupBy === 'person' ? w.issueKey : w.authorAccountId;
    const ok =
      (cell.rowKey === undefined || cell.rowKey === rowKey) &&
      (cell.subRowKey === undefined || cell.subRowKey === subKey) &&
      (cell.day === undefined || cell.day === w.day);
    if (ok) seen.add(w.id);
    return ok;
  });
  return sortByStarted(picked);
}
