// Day-level timesheet grid (Tempo / Clockwork style): one column per day,
// rows grouped by person (expandable to issues) or by issue (expandable to
// people), sticky header / first column / total column / totals row, daily
// status colouring against a target, drill-down on click and a "+" to log
// time for the current user.
//
// Performance: rows are memoised; clicks are handled by ONE delegated handler
// on the <table> (cells carry data attributes), so no closures per cell;
// tooltips are native title attributes, not Atlaskit Tooltip instances.
import { memo, useMemo } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import Button, { IconButton } from '@atlaskit/button/new';
import AddIcon from '@atlaskit/icon/core/add';
import ChevronDownIcon from '@atlaskit/icon/core/chevron-down';
import ChevronRightIcon from '@atlaskit/icon/core/chevron-right';
import { formatDuration } from '../lib/duration';
import { cellStatus, rowExpectation } from '../lib/timesheet';
import type { CellStatus, DayColumn, TimesheetCellRef, TimesheetResult, TimesheetRow } from '../lib/timesheet';
import { formatLongDate } from '../lib/dates';
import type { DurationFormat, IsoDate } from '../types';
import {
  DayHeaderContent,
  IssueLabel,
  findAction,
  handleGridKeyDown,
  longDate,
  shortDate,
  useExpansion,
} from './table/shared';
import './tables.css';

export interface TimesheetViewProps {
  result: TimesheetResult;
  durationFormat: DurationFormat;
  /** Expected seconds per working day (Mon–Fri); <= 0 disables under/over colouring. */
  targetSeconds: number;
  hideWeekends: boolean;
  myAccountId: string;
  /** Open the drill-down for a cell, a row total (no day), a day total (no rowKey) or the grand total ({}). */
  onCellClick(ref: TimesheetCellRef, title: string): void;
  /** "+" affordance: log time for the CURRENT USER on that day (issue prefilled when the row/child is an issue). */
  onLogTime(prefill: { date: IsoDate; issueKey?: string; issueSummary?: string }): void;
}

/** A visible day column with precomputed labels. */
interface DayMeta {
  col: DayColumn;
  /** "Tue 3 Dec" */
  short: string;
  /** Show the month next to the day number (first visible column, 1st of a month). */
  showMonth: boolean;
  /** Column index for keyboard navigation (0 = label column). */
  c: number;
}

/** Shared element: React elements can be reused, so one icon element serves every "+". */
const PLUS_ICON = <AddIcon label="" size="small" />;

/** Status of a total against an expected amount, compared in whole minutes. */
function totalStatus(total: number, expected: number): CellStatus {
  const t = Math.round(total / 60);
  const e = Math.round(expected / 60);
  if (t <= 0) return 'missing';
  if (t < e) return 'under';
  if (t === e) return 'met';
  return 'over';
}

/** Tooltip / aria text of a status-coloured person-day cell. */
function describeStatus(status: CellStatus, seconds: number, targetSeconds: number, short: string, fmt: DurationFormat): string {
  const logged = formatDuration(seconds, fmt);
  const target = formatDuration(targetSeconds, fmt);
  const diff = formatDuration(Math.abs(seconds - targetSeconds), fmt);
  switch (status) {
    case 'missing':
      return `${short}: nothing logged (${target} expected)`;
    case 'under':
      return `${short}: ${logged} of ${target} logged (${diff} under)`;
    case 'met':
      return `${short}: ${logged} of ${target} logged (target met)`;
    case 'over':
      return `${short}: ${logged} of ${target} logged (${diff} over)`;
    case 'weekend-logged':
      return `${short}: ${logged} logged on a weekend`;
    case 'off':
      return `${short}: weekend, nothing logged`;
    case 'future':
      return `${short}: upcoming working day`;
    case 'unloaded':
      return `${short}: not loaded`;
  }
}

/** Tooltip / aria text of a day whose data is not loaded. */
function describeUnloaded(state: DayColumn['unloaded'], short: string): string {
  return state === 'failed' ? `${short}: could not be loaded, use Retry above` : `${short}: still loading`;
}

function describeTotal(
  status: CellStatus,
  total: number,
  expected: number,
  workingDays: number,
  fmt: DurationFormat,
  someUnloaded: boolean,
): string {
  const t = formatDuration(total, fmt);
  const e = formatDuration(expected, fmt);
  const diff = formatDuration(Math.abs(total - expected), fmt);
  const base = `${t} of ${e} expected for ${workingDays} working day${workingDays === 1 ? '' : 's'}`;
  const note = someUnloaded ? '. Days that are not loaded are left out' : '';
  switch (status) {
    case 'missing':
      return `Nothing logged; ${e} expected for ${workingDays} working day${workingDays === 1 ? '' : 's'}${note}`;
    case 'under':
      return `${base} (${diff} under)${note}`;
    case 'over':
      return `${base} (${diff} over)${note}`;
    default:
      return `${base} (target met)${note}`;
  }
}

interface RowProps {
  row: TimesheetRow;
  /** Set for child rows. */
  parent?: TimesheetRow;
  groupBy: TimesheetResult['groupBy'];
  /** Row index for keyboard navigation. */
  r: number;
  days: DayMeta[];
  totalCol: number;
  fmt: DurationFormat;
  /** Colour day cells by status (top-level person rows, grouped by person, target > 0). */
  statusOn: boolean;
  targetSeconds: number;
  /** Expected total for the row total cell; 0 = no comparison. */
  expected: number;
  workingDays: number;
  /** Some days of the range are not loaded (chunk loading or failed). */
  someUnloaded: boolean;
  canLog: boolean;
  /** The row's person is the current user. */
  isMe: boolean;
  expanded: boolean;
  onToggle?: (key: string) => void;
}

const TimesheetRowView = memo(function TimesheetRowView(props: RowProps) {
  const {
    row,
    parent,
    groupBy,
    r,
    days,
    totalCol,
    fmt,
    statusOn,
    targetSeconds,
    expected,
    workingDays,
    someUnloaded,
    canLog,
    isMe,
    expanded,
    onToggle,
  } = props;
  const isChild = parent !== undefined;
  const hasChildren = !isChild && row.children.length > 0;

  // Human-readable row context for aria labels: "ABC-12, Anna Smith" / "Anna Smith".
  const personName = row.kind === 'person' ? row.label : parent?.kind === 'person' ? parent.label : undefined;
  const issueRow = row.kind === 'issue' ? row : parent?.kind === 'issue' ? parent : undefined;
  const issueText = issueRow ? (issueRow.issueSummary ? `${issueRow.issueKey} ${issueRow.issueSummary}` : issueRow.issueKey ?? issueRow.label) : '';
  const ctx = [issueRow ? (isChild ? issueRow.issueKey : issueText) : undefined, personName].filter(Boolean).join(', ');

  let label: ReactNode;
  let labelTitle: string;
  if (row.kind === 'issue') {
    label = <IssueLabel issueKey={row.issueKey ?? row.label} summary={row.issueSummary} />;
    labelTitle = row.issueSummary ? `${row.issueKey ?? row.label} ${row.issueSummary}` : row.issueKey ?? row.label;
  } else {
    label = (
      <span className="tt-label-text">
        {row.label}
        {isMe ? <span className="tt-you"> (you)</span> : null}
      </span>
    );
    labelTitle = isMe ? `${row.label} (you)` : row.label;
  }

  const rowClass = `tt-row${isChild ? ' tt-row--child' : ''}`;

  // Row total
  let totalCell: ReactNode;
  if (expected > 0) {
    const st = totalStatus(row.total, expected);
    const text = describeTotal(st, row.total, expected, workingDays, fmt, someUnloaded);
    const content = (
      <>
        <span className="tt-num">{formatDuration(row.total, fmt)}</span>
        <span className="tt-of"> / {formatDuration(expected, fmt)}</span>
      </>
    );
    totalCell = (
      <td className={`tt-cell tt-total-col st-${st}`} title={text}>
        {row.total > 0 ? (
          <button type="button" className="tt-cell-btn" data-act="drill" data-r={r} data-c={totalCol} aria-label={`${ctx}, total: ${text}`}>
            {content}
          </button>
        ) : (
          <span className="tt-cell-static">
            {content}
            <span className="tt-sr">{`${ctx}, total: ${text}`}</span>
          </span>
        )}
      </td>
    );
  } else {
    totalCell = (
      <td className="tt-cell tt-total-col">
        {row.total > 0 ? (
          <button
            type="button"
            className="tt-cell-btn"
            data-act="drill"
            data-r={r}
            data-c={totalCol}
            aria-label={`${ctx}, total: ${formatDuration(row.total, fmt)} logged`}
            title={`Total: ${formatDuration(row.total, fmt)}`}
          >
            <span className="tt-num">{formatDuration(row.total, fmt)}</span>
          </button>
        ) : null}
      </td>
    );
  }

  return (
    <tr className={rowClass} data-row={parent ? parent.key : row.key} data-sub={parent ? row.key : undefined}>
      <th scope="row" className="tt-label-col">
        <div className={`tt-label${isChild ? ' tt-label--child' : ''}`} title={labelTitle}>
          {hasChildren ? (
            <span className="tt-chevron">
              <IconButton
                appearance="subtle"
                spacing="compact"
                isTooltipDisabled
                aria-expanded={expanded}
                icon={expanded ? ChevronDownIcon : ChevronRightIcon}
                label={`${expanded ? 'Collapse' : 'Expand'} ${groupBy === 'person' ? row.label : row.issueKey ?? row.label}`}
                onClick={() => onToggle?.(row.key)}
              />
            </span>
          ) : (
            <span className="tt-chevron tt-chevron--empty" aria-hidden="true" />
          )}
          {label}
        </div>
      </th>
      {days.map((d) => {
        const sec = row.days[d.col.date] ?? 0;
        const has = sec > 0;
        let cls = 'tt-cell tt-day';
        if (d.col.isWeekend) cls += ' is-weekend';
        if (d.col.isToday) cls += ' is-today';
        let text: string | undefined;
        if (d.col.unloaded) {
          // No data for this day yet: neutral, no status colour, no "nothing logged".
          cls += ' is-unloaded';
          text = describeUnloaded(d.col.unloaded, d.short);
          if (has) text = `${text} (${formatDuration(sec, fmt)} shown)`;
        } else if (statusOn) {
          const st = cellStatus(sec, d.col, targetSeconds);
          cls += ` st-${st}`;
          if (st !== 'off' && st !== 'future') text = describeStatus(st, sec, targetSeconds, d.short, fmt);
          else if (has) text = `${d.short}: ${formatDuration(sec, fmt)} logged`;
        } else if (has) {
          text = `${d.short}: ${formatDuration(sec, fmt)} logged`;
        }
        if (canLog) cls += ' can-log';
        return (
          <td key={d.col.date} className={cls} title={text}>
            {has ? (
              <button type="button" className="tt-cell-btn" data-act="drill" data-day={d.col.date} data-r={r} data-c={d.c} aria-label={`${ctx}, ${text}`}>
                {formatDuration(sec, fmt)}
              </button>
            ) : text ? (
              <span className="tt-sr">{`${ctx}, ${text}`}</span>
            ) : null}
            {canLog ? (
              <button
                type="button"
                className="tt-add"
                data-act="log"
                data-day={d.col.date}
                data-r={has ? undefined : r}
                data-c={has ? undefined : d.c}
                aria-label={`Log time on ${d.short}${ctx ? `, ${ctx}` : ''}`}
                title={`Log time on ${d.short}${ctx ? `, ${ctx}` : ''}`}
              >
                {PLUS_ICON}
              </button>
            ) : null}
          </td>
        );
      })}
      {totalCell}
    </tr>
  );
});

export function TimesheetView(props: TimesheetViewProps): JSX.Element {
  const { result, durationFormat: fmt, targetSeconds, hideWeekends, myAccountId, onCellClick, onLogTime } = props;
  const groupBy = result.groupBy;

  const days = useMemo<DayMeta[]>(() => {
    const visible = hideWeekends ? result.days.filter((d) => !d.isWeekend) : result.days;
    return visible.map((col, i) => ({
      col,
      short: shortDate(col.date),
      showMonth: i === 0 || col.date.endsWith('-01'),
      c: i + 1,
    }));
  }, [result.days, hideWeekends]);
  const totalCol = days.length + 1;
  const weekendsHidden = hideWeekends && result.days.some((d) => d.isWeekend);

  const expandableKeys = useMemo(() => result.rows.filter((r) => r.children.length > 0).map((r) => r.key), [result.rows]);
  const { expanded, toggle, toggleAll, allExpanded, canExpand } = useExpansion(groupBy, expandableKeys);

  const rowsByKey = useMemo(() => new Map(result.rows.map((r) => [r.key, r])), [result.rows]);

  const statusOn = groupBy === 'person' && targetSeconds > 0;
  const someUnloaded = useMemo(() => result.days.some((d) => d.unloaded), [result.days]);
  // Expected per row over ALL days of the range (not only the visible ones):
  // loaded weekdays up to today, plus future weekdays the person already logged
  // time on (rowExpectation, consistent with the cell colours).

  // Flatten top rows and expanded children into table rows.
  const bodyRows: JSX.Element[] = [];
  let r = 0;
  for (const row of result.rows) {
    const isMe = row.kind === 'person' && !!myAccountId && row.accountId === myAccountId;
    const isOpen = expanded.has(row.key);
    const exp = statusOn ? rowExpectation(result.days, row.days, targetSeconds) : { expectedSeconds: 0, workingDays: 0 };
    bodyRows.push(
      <TimesheetRowView
        key={row.key}
        row={row}
        groupBy={groupBy}
        r={r++}
        days={days}
        totalCol={totalCol}
        fmt={fmt}
        statusOn={statusOn}
        targetSeconds={targetSeconds}
        expected={exp.expectedSeconds}
        workingDays={exp.workingDays}
        someUnloaded={someUnloaded}
        canLog={groupBy === 'person' ? isMe : true}
        isMe={isMe}
        expanded={isOpen}
        onToggle={toggle}
      />,
    );
    if (isOpen) {
      for (const child of row.children) {
        const childIsMe = child.kind === 'person' && !!myAccountId && child.accountId === myAccountId;
        bodyRows.push(
          <TimesheetRowView
            key={`${row.key}\u0000${child.key}`}
            row={child}
            parent={row}
            groupBy={groupBy}
            r={r++}
            days={days}
            totalCol={totalCol}
            fmt={fmt}
            statusOn={false}
            targetSeconds={targetSeconds}
            expected={0}
            workingDays={0}
            someUnloaded={someUnloaded}
            canLog={groupBy === 'person' ? isMe : childIsMe}
            isMe={childIsMe}
            expanded={false}
          />,
        );
      }
    }
  }
  const footRow = r;
  const allLabel = groupBy === 'person' ? 'All people' : 'All issues';

  function handleClick(e: MouseEvent<HTMLTableElement>) {
    const hit = findAction(e);
    if (!hit) return;
    const { el, tr } = hit;
    const act = el.dataset.act;
    const day = el.dataset.day;
    if (!tr) return;

    if (tr.dataset.foot !== undefined) {
      if (act !== 'drill') return;
      if (day) onCellClick({ day }, `${allLabel} · ${longDate(day)}`);
      else onCellClick({}, 'Total');
      return;
    }

    const rowKey = tr.dataset.row;
    if (rowKey === undefined) return;
    const top = rowsByKey.get(rowKey);
    if (!top) return;
    const subKey = tr.dataset.sub;
    const child = subKey !== undefined ? top.children.find((c) => c.key === subKey) : undefined;

    if (act === 'log') {
      if (!day) return;
      const issueRow = groupBy === 'person' ? child : top;
      const prefill: { date: IsoDate; issueKey?: string; issueSummary?: string } = { date: day };
      if (issueRow?.issueKey) {
        prefill.issueKey = issueRow.issueKey;
        if (issueRow.issueSummary) prefill.issueSummary = issueRow.issueSummary;
      }
      onLogTime(prefill);
      return;
    }

    if (act === 'drill') {
      const ref: TimesheetCellRef = { rowKey };
      if (subKey !== undefined) ref.subRowKey = subKey;
      if (day) ref.day = day;
      let parts: string[];
      if (child) {
        parts =
          groupBy === 'person'
            ? [child.issueKey ?? child.label, top.label]
            : [top.issueKey ?? top.label, child.label];
      } else {
        parts = [top.kind === 'issue' ? top.issueKey ?? top.label : top.label];
      }
      parts.push(day ? longDate(day) : 'all days');
      onCellClick(ref, parts.join(' · '));
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTableElement>) {
    handleGridKeyDown(e, footRow, totalCol);
  }

  const totalHeaderTitle = weekendsHidden
    ? 'Total for the whole range. Weekends hidden: their time is still included in the totals.'
    : 'Total for the whole range';

  return (
    <div className="tt-scroll" role="region" aria-label="Timesheet">
      <table className="tt-table tt-table--timesheet" onClick={handleClick} onKeyDown={handleKeyDown}>
        <thead>
          <tr>
            <th scope="col" className="tt-label-col tt-corner">
              <div className="tt-corner-inner">
                <span className="tt-corner-title">{groupBy === 'person' ? 'Person' : 'Issue'}</span>
                {canExpand ? (
                  <Button appearance="subtle" spacing="compact" onClick={toggleAll}>
                    {allExpanded ? 'Collapse all' : 'Expand all'}
                  </Button>
                ) : null}
              </div>
            </th>
            {days.map((d) => {
              let cls = 'tt-dayhead-cell';
              if (d.col.isWeekend) cls += ' is-weekend';
              if (d.col.isToday) cls += ' is-today';
              if (d.col.unloaded) cls += ' is-unloaded';
              let title = formatLongDate(d.col.date);
              if (d.col.isToday) title += ' (today)';
              else if (d.col.isWeekend) title += ' (weekend)';
              if (d.col.unloaded) title += d.col.unloaded === 'failed' ? '. Could not be loaded' : '. Still loading';
              if (weekendsHidden) title += '. Weekends hidden';
              return (
                <th key={d.col.date} scope="col" className={cls} title={title} aria-current={d.col.isToday ? 'date' : undefined}>
                  <DayHeaderContent date={d.col.date} showMonth={d.showMonth} />
                </th>
              );
            })}
            <th scope="col" className="tt-total-col tt-total-head" title={totalHeaderTitle}>
              Total
              {weekendsHidden ? <span className="tt-sr"> (weekends hidden, included in totals)</span> : null}
            </th>
          </tr>
        </thead>
        <tbody>{bodyRows}</tbody>
        <tfoot>
          <tr className="tt-foot" data-foot="">
            <th scope="row" className="tt-label-col">
              <div className="tt-label">
                <span className="tt-label-text">Total</span>
              </div>
            </th>
            {days.map((d) => {
              const sec = result.dayTotals[d.col.date] ?? 0;
              let cls = 'tt-cell tt-day';
              if (d.col.isWeekend) cls += ' is-weekend';
              if (d.col.isToday) cls += ' is-today';
              if (d.col.unloaded) cls += ' is-unloaded';
              const text = `${allLabel}, ${d.short}: ${formatDuration(sec, fmt)} logged`;
              return (
                <td key={d.col.date} className={cls} title={d.col.unloaded ? describeUnloaded(d.col.unloaded, d.short) : undefined}>
                  {sec > 0 ? (
                    <button type="button" className="tt-cell-btn" data-act="drill" data-day={d.col.date} data-r={footRow} data-c={d.c} aria-label={text} title={text}>
                      {formatDuration(sec, fmt)}
                    </button>
                  ) : null}
                </td>
              );
            })}
            <td className="tt-cell tt-total-col">
              {result.grandTotal > 0 ? (
                <button
                  type="button"
                  className="tt-cell-btn"
                  data-act="drill"
                  data-r={footRow}
                  data-c={totalCol}
                  aria-label={`Grand total: ${formatDuration(result.grandTotal, fmt)} logged`}
                  title={`Grand total: ${formatDuration(result.grandTotal, fmt)}`}
                >
                  {formatDuration(result.grandTotal, fmt)}
                </button>
              ) : null}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
