// CSV export, generated client-side from data already loaded (no server call).
import { formatRangeLabel } from './dates';
import { formatDuration, secondsToDecimalHours } from './duration';
import { dimensionLabel } from './pivot';
import type { DateRange, DurationFormat, Worklog } from '../types';
import type { PivotResult } from './pivot';
import type { TimesheetResult, TimesheetRow } from './timesheet';

export type CsvCell = string | number;

function escapeCell(cell: CsvCell): string {
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  let s = String(cell ?? '');
  // Formula guard: = + - @ at the start, also after leading whitespace (Excel
  // ignores leading spaces when it decides whether a cell is a formula), and a
  // leading tab/CR.
  if (/^\s*[=+\-@]/.test(s) || /^[\t\r]/.test(s)) s = `'${s}`;
  // Quote separators of BOTH common CSV dialects: Excel splits a double-clicked
  // .csv on the system list separator, which is ';' in many locales. An unquoted
  // "x;=HYPERLINK(...)" would become two cells there and the second one would run
  // as a formula without the guard above. Tabs are quoted for TSV-style imports.
  if (/[",;\t\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * RFC 4180 CSV with CRLF line endings. Quotes cells containing comma, semicolon,
 * quote, tab, CR or LF (semicolon: Excel's separator in many locales). Neutralises
 * spreadsheet formula injection: a STRING cell starting with = + - @ (optionally
 * after leading whitespace) or a tab/CR is prefixed with a single quote. Numbers
 * are written as-is.
 * Records are separated by CRLF; there is no trailing line break.
 */
export function toCsv(rows: CsvCell[][]): string {
  return rows.map((r) => r.map(escapeCell).join(',')).join('\r\n');
}

/** Trigger a download of rows as a UTF-8 CSV with BOM (so Excel detects UTF-8). Browser only. */
export function downloadCsv(filename: string, rows: CsvCell[][]): void {
  const blob = new Blob(['\uFEFF' + toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function duration(seconds: number, format: DurationFormat): CsvCell {
  return format === 'decimal' ? secondsToDecimalHours(seconds) : formatDuration(seconds, 'hm');
}

/**
 * Pivot as rows. Header: [row dim label, (sub dim label if any), ...column labels, "Total"].
 * One line per top row (sub column empty) followed by its children (row column repeats the parent label).
 * Last line: "Total". Durations: decimal hours (numbers) when format is 'decimal', "1h 30m" strings when 'hm'.
 */
export function pivotToCsv(result: PivotResult, format: DurationFormat): CsvCell[][] {
  const hasSub = result.config.subRowsBy !== 'none';
  const out: CsvCell[][] = [];
  const header: CsvCell[] = [dimensionLabel(result.config.rowsBy)];
  if (hasSub) header.push(dimensionLabel(result.config.subRowsBy));
  header.push(...result.cols.map((c) => c.label), 'Total');
  out.push(header);

  const cells = (values: Record<string, number>) => result.cols.map((c) => duration(values[c.key] ?? 0, format));
  for (const row of result.rows) {
    out.push([row.label, ...(hasSub ? [''] : []), ...cells(row.cells), duration(row.total, format)]);
    if (hasSub) {
      for (const child of row.children) {
        out.push([row.label, child.label, ...cells(child.cells), duration(child.total, format)]);
      }
    }
  }
  out.push(['Total', ...(hasSub ? [''] : []), ...cells(result.colTotals), duration(result.grandTotal, format)]);
  return out;
}

function timesheetLabel(row: TimesheetRow): string {
  return row.kind === 'issue' && row.issueSummary ? `${row.label} ${row.issueSummary}` : row.label;
}

/** Timesheet as rows: [group label, (sub label), ...days as yyyy-mm-dd, "Total"], children included, totals last. */
export function timesheetToCsv(result: TimesheetResult, format: DurationFormat): CsvCell[][] {
  const groupLabel = result.groupBy === 'person' ? 'User' : 'Issue';
  const subLabel = result.groupBy === 'person' ? 'Issue' : 'User';
  const out: CsvCell[][] = [[groupLabel, subLabel, ...result.days.map((d) => d.date), 'Total']];
  const cells = (values: Record<string, number>) => result.days.map((d) => duration(values[d.date] ?? 0, format));
  for (const row of result.rows) {
    const label = timesheetLabel(row);
    out.push([label, '', ...cells(row.days), duration(row.total, format)]);
    for (const child of row.children) {
      out.push([label, timesheetLabel(child), ...cells(child.days), duration(child.total, format)]);
    }
  }
  out.push(['Total', '', ...cells(result.dayTotals), duration(result.grandTotal, format)]);
  return out;
}

/**
 * Raw worklog list: Date, Start time, Author, Issue key, Issue summary, Project, Issue type,
 * Parent, Labels, Components, Hours (decimal), Duration (h m), Comment, Worklog ID.
 * startTime(w) supplies the "HH:mm" in the viewer's zone (kept out of this module to stay pure).
 */
export function worklogsToCsv(worklogs: Worklog[], startTime: (w: Worklog) => string): CsvCell[][] {
  const out: CsvCell[][] = [
    [
      'Date',
      'Start time',
      'Author',
      'Issue key',
      'Issue summary',
      'Project',
      'Issue type',
      'Parent',
      'Labels',
      'Components',
      'Hours (decimal)',
      'Duration (h m)',
      'Comment',
      'Worklog ID',
    ],
  ];
  for (const w of worklogs) {
    const i = w.issue;
    const project = i.projectName && i.projectName !== i.projectKey ? `${i.projectName} (${i.projectKey})` : i.projectKey;
    const parent = i.parentKey ? (i.parentSummary ? `${i.parentKey} ${i.parentSummary}` : i.parentKey) : '';
    out.push([
      w.day,
      startTime(w),
      w.authorName,
      w.issueKey,
      i.summary,
      project,
      i.issueType,
      parent,
      (i.labels ?? []).join(', '),
      (i.components ?? []).join(', '),
      secondsToDecimalHours(w.timeSpentSeconds),
      formatDuration(w.timeSpentSeconds, 'hm'),
      w.comment ?? '',
      w.id,
    ]);
  }
  return out;
}

/**
 * Lines to put in front of an export whose data is incomplete because some
 * date ranges could not be loaded: one note naming them, then an empty line.
 * [] when nothing failed. Without it the file would look final while its
 * totals silently leave those days out.
 */
export function incompleteNoteRows(failedRanges: DateRange[]): CsvCell[][] {
  if (!failedRanges.length) return [];
  const labels = failedRanges.map((r) => formatRangeLabel(r)).join('; ');
  return [[`Incomplete: data for ${labels} could not be loaded, so it is missing from this file and its totals.`], ['']];
}

/** Safe file name: "time-report_pivot_2026-12-01_2026-12-31.csv". */
export function csvFileName(kind: string, startDate: string, endDate: string): string {
  const safe = (s: string) =>
    String(s ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'export';
  return `time-report_${safe(kind)}_${safe(startDate)}_${safe(endDate)}.csv`;
}
