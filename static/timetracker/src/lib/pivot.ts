// Pivot (rows x columns, optional second row level) built client-side from
// enriched worklogs. The same bucketing function drives both the numbers and
// the drill-down, so a cell's worklog list always adds up to the cell.
import { sortByStarted } from './chunks';
import {
  addDays,
  eachDay,
  formatDayMonth,
  formatMonth,
  isoWeek,
  isValidIsoDate,
  isWeekend,
  monthKey,
  monthStart,
  normalizeRange,
  weekdayShort,
  weekStart,
} from './dates';
import type { DateRange, Dimension, PivotConfig, Worklog } from '../types';

export interface DimensionInfo {
  value: Dimension;
  label: string;
  /** A worklog can fall into several buckets (labels, components). */
  multiValued?: boolean;
  /** Buckets are calendar periods and are sorted chronologically. */
  temporal?: boolean;
}

/** All dimensions in display order. 'none' is first. Labels are English UI strings. */
export const DIMENSIONS: DimensionInfo[] = [
  { value: 'none', label: 'None' },
  { value: 'person', label: 'User' },
  { value: 'project', label: 'Project' },
  { value: 'issue', label: 'Issue' },
  { value: 'issuetype', label: 'Issue type' },
  { value: 'parent', label: 'Parent / epic' },
  { value: 'label', label: 'Label', multiValued: true },
  { value: 'component', label: 'Component', multiValued: true },
  { value: 'status', label: 'Status' },
  { value: 'day', label: 'Day', temporal: true },
  { value: 'week', label: 'Week', temporal: true },
  { value: 'month', label: 'Month', temporal: true },
];

const INFO = new Map<Dimension, DimensionInfo>(DIMENSIONS.map((d) => [d.value, d]));

export function dimensionLabel(dim: Dimension): string {
  return INFO.get(dim)?.label ?? dim;
}

function isTemporal(dim: Dimension): boolean {
  return INFO.get(dim)?.temporal === true;
}

function isMultiValued(dim: Dimension): boolean {
  return INFO.get(dim)?.multiValued === true;
}

export interface Bucket {
  key: string;
  label: string;
  /** Extra info for rendering links/avatars. */
  issueKey?: string;
  accountId?: string;
  /** Calendar day for 'day' buckets, first day for 'week'/'month'. */
  date?: string;
}

const NONE = '_none';

const NO_DATE: Bucket = { key: '_none', label: '(no date)' };

function dayBucket(day: string): Bucket {
  if (!isValidIsoDate(day)) return { ...NO_DATE };
  return { key: day, label: `${weekdayShort(day)} ${formatDayMonth(day)}`, date: day };
}

function weekBucket(day: string): Bucket {
  if (!isValidIsoDate(day)) return { ...NO_DATE };
  const monday = weekStart(day);
  return { key: monday, label: `W${isoWeek(monday).week} · ${formatDayMonth(monday)}`, date: monday };
}

function monthBucket(day: string): Bucket {
  if (!isValidIsoDate(day)) return { ...NO_DATE };
  return { key: monthKey(day), label: formatMonth(day), date: monthStart(day) };
}

/**
 * Bucket key for a free-text Jira value (label, component, issue type, status).
 * Values starting with "_" get one more "_", so a real label named "_none"
 * cannot merge with the "(no label)" bucket. The mapping is injective.
 */
function valueKey(value: string): string {
  return value.startsWith('_') ? `_${value}` : value;
}

function listBuckets(values: string[], noneLabel: string): Bucket[] {
  const seen = new Set<string>();
  const out: Bucket[] = [];
  for (const v of values) {
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push({ key: valueKey(v), label: v });
  }
  return out.length ? out : [{ key: NONE, label: noneLabel }];
}

/**
 * Buckets a worklog falls into for a dimension.
 *  none      -> [{key:'_all', label:'Total'}]
 *  person    -> accountId / author display name
 *  project   -> project key / "Project name (KEY)"
 *  issue     -> issue key / "KEY Summary" (issueKey set)
 *  issuetype -> type name ("—" when empty)
 *  parent    -> parent key / "KEY Summary", or {key:'_none', label:'(no parent)'}
 *  label     -> one bucket per label, or {key:'_none', label:'(no label)'}
 *  component -> one bucket per component, or {key:'_none', label:'(no component)'}
 *  status    -> status name
 *  day       -> worklog.day, label "Mon 2 Dec"
 *  week      -> Monday of the ISO week, label "W49 · 2 Dec" style
 *  month     -> "yyyy-mm", label "Dec 2026"
 * An empty issue type or status uses key '_none' (label "—") so it sorts last.
 * Label, component, issue type and status values that start with "_" get an
 * extra leading "_" in their key, so real values never collide with '_none'.
 */
export function bucketsFor(w: Worklog, dim: Dimension): Bucket[] {
  const issue = w.issue;
  switch (dim) {
    case 'none':
      return [{ key: '_all', label: 'Total' }];
    case 'person':
      return [{ key: w.authorAccountId, label: w.authorName || w.authorAccountId, accountId: w.authorAccountId }];
    case 'project': {
      const key = issue.projectKey || NONE;
      const label = issue.projectKey
        ? issue.projectName && issue.projectName !== issue.projectKey
          ? `${issue.projectName} (${issue.projectKey})`
          : issue.projectKey
        : '(no project)';
      return [{ key, label }];
    }
    case 'issue':
      return [{ key: w.issueKey, label: issue.summary ? `${w.issueKey} ${issue.summary}` : w.issueKey, issueKey: w.issueKey }];
    case 'issuetype':
      return [issue.issueType ? { key: valueKey(issue.issueType), label: issue.issueType } : { key: NONE, label: '—' }];
    case 'parent':
      if (!issue.parentKey) return [{ key: NONE, label: '(no parent)' }];
      return [
        {
          key: issue.parentKey,
          label: issue.parentSummary ? `${issue.parentKey} ${issue.parentSummary}` : issue.parentKey,
          issueKey: issue.parentKey,
        },
      ];
    case 'label':
      return listBuckets(issue.labels ?? [], '(no label)');
    case 'component':
      return listBuckets(issue.components ?? [], '(no component)');
    case 'status':
      return [issue.statusName ? { key: valueKey(issue.statusName), label: issue.statusName } : { key: NONE, label: '—' }];
    case 'day':
      return [dayBucket(w.day)];
    case 'week':
      return [weekBucket(w.day)];
    case 'month':
      return [monthBucket(w.day)];
  }
}

export interface PivotColumn {
  key: string;
  label: string;
  /** For 'day' columns. */
  date?: string;
  isWeekend?: boolean;
}

export interface PivotRow {
  key: string;
  label: string;
  dim: Dimension;
  issueKey?: string;
  accountId?: string;
  /** Seconds per column key. Missing key = 0. */
  cells: Record<string, number>;
  /** Seconds of the DISTINCT worklogs in this row (never double-counted). */
  total: number;
  /** Second-level rows (empty when subRowsBy === 'none'). */
  children: PivotRow[];
}

export interface PivotResult {
  config: PivotConfig;
  rows: PivotRow[];
  cols: PivotColumn[];
  /** Seconds of the DISTINCT worklogs in each column. */
  colTotals: Record<string, number>;
  /** Seconds of all distinct worklogs. */
  grandTotal: number;
  worklogCount: number;
  issueCount: number;
  /**
   * True when a multi-valued dimension is used on any axis, so a worklog can be
   * counted in several cells and cells may add up to more than the totals.
   */
  inflated: boolean;
}

export interface BuildPivotOptions {
  /**
   * When given and colsBy is temporal, emit every period in the range even if
   * empty (every day for 'day', every ISO week for 'week', every month for 'month'),
   * so weekends and gaps are visible.
   */
  range?: DateRange;
}

/** Unique buckets by key (first occurrence wins). */
function uniqueBuckets(buckets: Bucket[]): Bucket[] {
  if (buckets.length < 2) return buckets;
  const seen = new Set<string>();
  return buckets.filter((b) => (seen.has(b.key) ? false : (seen.add(b.key), true)));
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

function compareBuckets(dim: Dimension, a: { key: string; label: string; total: number }, b: { key: string; label: string; total: number }): number {
  const an = a.key === NONE;
  const bn = b.key === NONE;
  if (an !== bn) return an ? 1 : -1;
  if (isTemporal(dim)) return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  if (a.total !== b.total) return b.total - a.total;
  return collator.compare(a.label, b.label) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

interface RowAcc {
  bucket: Bucket;
  cells: Record<string, number>;
  total: number;
  children: Map<string, RowAcc>;
}

/**
 * A key -> seconds record without a prototype. Bucket keys come from Jira data
 * (labels, statuses, account ids...), and a label such as "constructor" or
 * "__proto__" must be counted like any other value, not hit Object.prototype.
 */
export function secondsRecord(): Record<string, number> {
  return Object.create(null) as Record<string, number>;
}

function newAcc(bucket: Bucket): RowAcc {
  return { bucket, cells: secondsRecord(), total: 0, children: new Map() };
}

function finishRows(accs: Map<string, RowAcc>, dim: Dimension, childDim: Dimension): PivotRow[] {
  const rows: PivotRow[] = [...accs.values()].map((acc) => {
    const row: PivotRow = {
      key: acc.bucket.key,
      label: acc.bucket.label,
      dim,
      cells: acc.cells,
      total: acc.total,
      children: childDim === 'none' ? [] : finishRows(acc.children, childDim, 'none'),
    };
    if (acc.bucket.issueKey) row.issueKey = acc.bucket.issueKey;
    if (acc.bucket.accountId) row.accountId = acc.bucket.accountId;
    return row;
  });
  return rows.sort((a, b) => compareBuckets(dim, a, b));
}

/** Every period of a temporal dimension that intersects the range, as buckets. */
function periodBuckets(dim: Dimension, range: DateRange): Bucket[] {
  if (!isValidIsoDate(range.startDate) || !isValidIsoDate(range.endDate)) return [];
  const { startDate, endDate } = normalizeRange(range);
  const out: Bucket[] = [];
  if (dim === 'day') {
    for (const d of eachDay(startDate, endDate)) out.push(dayBucket(d));
  } else if (dim === 'week') {
    for (let d = weekStart(startDate); d <= endDate; d = addDays(d, 7)) out.push(weekBucket(d));
  } else if (dim === 'month') {
    for (let d = monthStart(startDate); d <= endDate; d = monthStart(addDays(d, 31))) out.push(monthBucket(d));
  }
  return out;
}

/**
 * Build the pivot.
 * Totals use distinct worklogs: a worklog contributes once to its row total,
 * once to its column total and once to the grand total, even when it falls
 * into several buckets of a multi-valued dimension. Cells add the worklog to
 * every (row bucket x col bucket) pair.
 * Sorting: temporal dimensions chronologically; others by total desc then label;
 * '_none' buckets always last. Children sorted the same way.
 * colsBy 'none' produces a single column {key:'_all', label:'Total'}.
 */
export function buildPivot(worklogs: Worklog[], config: PivotConfig, options?: BuildPivotOptions): PivotResult {
  const { rowsBy, subRowsBy, colsBy } = config;
  const rows = new Map<string, RowAcc>();
  const cols = new Map<string, { bucket: Bucket; total: number }>();
  const colTotals = secondsRecord();
  let grandTotal = 0;
  const worklogIds = new Set<string>();
  const issueKeys = new Set<string>();

  if (options?.range && isTemporal(colsBy)) {
    for (const b of periodBuckets(colsBy, options.range)) {
      if (!cols.has(b.key)) cols.set(b.key, { bucket: b, total: 0 });
    }
  }

  for (const w of worklogs) {
    if (worklogIds.has(w.id)) continue; // distinct worklogs only
    const sec = w.timeSpentSeconds || 0;
    worklogIds.add(w.id);
    issueKeys.add(w.issueKey);
    grandTotal += sec;

    const rbs = uniqueBuckets(bucketsFor(w, rowsBy));
    const cbs = uniqueBuckets(bucketsFor(w, colsBy));
    const sbs = subRowsBy === 'none' ? [] : uniqueBuckets(bucketsFor(w, subRowsBy));

    for (const cb of cbs) {
      let col = cols.get(cb.key);
      if (!col) {
        col = { bucket: cb, total: 0 };
        cols.set(cb.key, col);
      }
      col.total += sec;
      colTotals[cb.key] = (colTotals[cb.key] ?? 0) + sec;
    }

    for (const rb of rbs) {
      let row = rows.get(rb.key);
      if (!row) {
        row = newAcc(rb);
        rows.set(rb.key, row);
      }
      row.total += sec;
      for (const cb of cbs) row.cells[cb.key] = (row.cells[cb.key] ?? 0) + sec;

      for (const sb of sbs) {
        let child = row.children.get(sb.key);
        if (!child) {
          child = newAcc(sb);
          row.children.set(sb.key, child);
        }
        child.total += sec;
        for (const cb of cbs) child.cells[cb.key] = (child.cells[cb.key] ?? 0) + sec;
      }
    }
  }

  const colList = [...cols.values()].map((c) => ({ key: c.bucket.key, label: c.bucket.label, total: c.total, bucket: c.bucket }));
  colList.sort((a, b) => compareBuckets(colsBy, a, b));
  const pivotCols: PivotColumn[] = colList.map((c) => {
    const col: PivotColumn = { key: c.key, label: c.label };
    if (colsBy === 'day' && c.bucket.date) {
      col.date = c.bucket.date;
      col.isWeekend = isWeekend(c.bucket.date);
    }
    return col;
  });
  if (colsBy === 'none' && pivotCols.length === 0) pivotCols.push({ key: '_all', label: 'Total' });
  for (const c of pivotCols) colTotals[c.key] = colTotals[c.key] ?? 0;

  return {
    config,
    rows: finishRows(rows, rowsBy, subRowsBy),
    cols: pivotCols,
    colTotals,
    grandTotal,
    worklogCount: worklogIds.size,
    issueCount: issueKeys.size,
    inflated: isMultiValued(rowsBy) || isMultiValued(subRowsBy) || isMultiValued(colsBy),
  };
}

/** Which cell was clicked. Omitted parts mean "any" (e.g. a row total omits colKey). */
export interface CellRef {
  rowKey?: string;
  subRowKey?: string;
  colKey?: string;
}

function inBucket(w: Worklog, dim: Dimension, key: string): boolean {
  return bucketsFor(w, dim).some((b) => b.key === key);
}

/**
 * Worklogs behind a pivot cell/total, using exactly the bucketing used by buildPivot. Sorted by started.
 * subRowKey is ignored when the config has no second row level.
 */
export function selectPivotWorklogs(worklogs: Worklog[], config: PivotConfig, cell: CellRef): Worklog[] {
  const seen = new Set<string>();
  const picked = worklogs.filter(
    (w) =>
      !seen.has(w.id) &&
      (seen.add(w.id), true) &&
      (cell.rowKey === undefined || inBucket(w, config.rowsBy, cell.rowKey)) &&
      (cell.subRowKey === undefined || config.subRowsBy === 'none' || inBucket(w, config.subRowsBy, cell.subRowKey)) &&
      (cell.colKey === undefined || inBucket(w, config.colsBy, cell.colKey)),
  );
  return sortByStarted(picked);
}
