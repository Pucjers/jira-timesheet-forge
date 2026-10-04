// Small helpers shared by TimesheetView and PivotView: expansion state,
// arrow-key navigation between focusable cells, day header content and
// a few label helpers. Pure UI code, no data access.
import { useCallback, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { formatDayMonth, formatLongDate, weekdayShort } from '../../lib/dates';
import type { IsoDate } from '../../types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Tue 3 Dec" (compact, for aria labels and tooltips). */
export function shortDate(date: IsoDate): string {
  return `${weekdayShort(date)} ${formatDayMonth(date)}`;
}

/** "Tue, 3 Dec 2026" (for drill-down titles). */
export function longDate(date: IsoDate): string {
  return formatLongDate(date);
}

/** Month abbreviation of a date, "Dec". */
export function monthShort(date: IsoDate): string {
  return MONTHS[Number(date.slice(5, 7)) - 1] ?? '';
}

/**
 * Two-line day header: weekday on top, day number below. The month is added
 * to the day number on the first visible column and on the 1st of a month.
 */
export function DayHeaderContent({ date, showMonth }: { date: IsoDate; showMonth: boolean }) {
  const dayNum = String(Number(date.slice(8, 10)));
  return (
    <span className="tt-dayhead">
      <span className="tt-dayhead-wd">{weekdayShort(date)}</span>
      <span className="tt-dayhead-num">
        {dayNum}
        {showMonth ? <span className="tt-dayhead-month"> {monthShort(date)}</span> : null}
      </span>
    </span>
  );
}

/** Split "KEY Summary" into its parts when the label starts with the issue key. */
export function splitIssueLabel(label: string, issueKey: string): { key: string; summary: string } {
  if (label === issueKey) return { key: issueKey, summary: '' };
  if (label.startsWith(`${issueKey} `)) return { key: issueKey, summary: label.slice(issueKey.length + 1) };
  return { key: issueKey, summary: label };
}

/** Issue key (subtle, monospace-ish) followed by the summary; ellipsis is handled by CSS. */
export function IssueLabel({ issueKey, summary }: { issueKey: string; summary?: string }) {
  return (
    <span className="tt-label-text">
      <span className="tt-issue-key">{issueKey}</span>
      {summary ? <span className="tt-issue-summary"> {summary}</span> : null}
    </span>
  );
}

/**
 * Expansion state (a set of expanded row keys) that resets when `scope`
 * changes (e.g. the timesheet grouping or the pivot row dimensions).
 */
export function useExpansion(scope: string, expandableKeys: string[]) {
  const [state, setState] = useState<{ scope: string; keys: Set<string> }>(() => ({ scope, keys: new Set() }));
  const keys = state.scope === scope ? state.keys : EMPTY_SET;

  const toggle = useCallback(
    (key: string) => {
      setState((prev) => {
        const base = prev.scope === scope ? prev.keys : EMPTY_SET;
        const next = new Set(base);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return { scope, keys: next };
      });
    },
    [scope],
  );

  const allExpanded = useMemo(
    () => expandableKeys.length > 0 && expandableKeys.every((k) => keys.has(k)),
    [expandableKeys, keys],
  );

  const toggleAll = useCallback(() => {
    setState({ scope, keys: allExpanded ? new Set() : new Set(expandableKeys) });
  }, [scope, allExpanded, expandableKeys]);

  return { expanded: keys, toggle, toggleAll, allExpanded, canExpand: expandableKeys.length > 0 };
}

const EMPTY_SET: Set<string> = new Set();

/**
 * Arrow-key navigation between cells. Focusable cell controls carry
 * data-r (row index) and data-c (column index); arrows move focus to the
 * nearest such control in that direction, skipping empty cells.
 * Home/End jump to the first/last control of the row.
 */
export function handleGridKeyDown(e: KeyboardEvent<HTMLElement>, maxRow: number, maxCol: number): void {
  const target = e.target as HTMLElement;
  if (!target.dataset || target.dataset.r === undefined || target.dataset.c === undefined) return;
  const r = Number(target.dataset.r);
  const c = Number(target.dataset.c);
  let dr = 0;
  let dc = 0;
  let from = { r, c };
  switch (e.key) {
    case 'ArrowUp':
      dr = -1;
      break;
    case 'ArrowDown':
      dr = 1;
      break;
    case 'ArrowLeft':
      dc = -1;
      break;
    case 'ArrowRight':
      dc = 1;
      break;
    case 'Home':
      dc = 1;
      from = { r, c: -1 };
      break;
    case 'End':
      dc = -1;
      from = { r, c: maxCol + 1 };
      break;
    default:
      return;
  }
  const root = e.currentTarget;
  for (let step = 1; ; step++) {
    const nr = from.r + dr * step;
    const nc = from.c + dc * step;
    if (nr < 0 || nc < 0 || nr > maxRow || nc > maxCol) break;
    const el = root.querySelector<HTMLElement>(`[data-r="${nr}"][data-c="${nc}"]`);
    if (el) {
      e.preventDefault();
      el.focus();
      return;
    }
  }
}

/** Closest element with a data-act attribute inside the table, plus its row. */
export function findAction(
  e: { target: EventTarget; currentTarget: HTMLElement },
): { el: HTMLElement; tr: HTMLTableRowElement | null } | null {
  const start = e.target as HTMLElement | null;
  if (!start || typeof start.closest !== 'function') return null;
  const el = start.closest<HTMLElement>('[data-act]');
  if (!el || !e.currentTarget.contains(el)) return null;
  return { el, tr: el.closest('tr') };
}
