// Pivot table (rows x columns, optional expandable second row level) with
// sticky header / first column / total column / totals row. Cells, row
// totals, column totals and the grand total open the drill-down.
//
// Clicks are handled by ONE delegated handler on the <table>; rows are
// memoised; tooltips are native title attributes.
import { memo, useMemo } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import Button, { IconButton } from '@atlaskit/button/new';
import ChevronDownIcon from '@atlaskit/icon/core/chevron-down';
import ChevronRightIcon from '@atlaskit/icon/core/chevron-right';
import { formatDuration } from '../lib/duration';
import { formatLongDate } from '../lib/dates';
import { dimensionLabel } from '../lib/pivot';
import type { CellRef, PivotColumn, PivotResult, PivotRow } from '../lib/pivot';
import type { DurationFormat } from '../types';
import { DayHeaderContent, IssueLabel, findAction, handleGridKeyDown, splitIssueLabel, useExpansion } from './table/shared';
import './tables.css';

export interface PivotViewProps {
  result: PivotResult;
  durationFormat: DurationFormat;
  onCellClick(ref: CellRef, title: string): void;
}

interface ColMeta {
  col: PivotColumn;
  /** Column index for keyboard navigation (0 = label column). */
  c: number;
  /** Day columns: show the month next to the day number. */
  showMonth: boolean;
}

function RowLabel({ row }: { row: PivotRow }): JSX.Element {
  if (row.issueKey) {
    const { key, summary } = splitIssueLabel(row.label, row.issueKey);
    return <IssueLabel issueKey={key} summary={summary} />;
  }
  return <span className="tt-label-text">{row.label}</span>;
}

interface RowProps {
  row: PivotRow;
  parent?: PivotRow;
  r: number;
  cols: ColMeta[];
  /** False when colsBy is 'none': the Total column is the only column. */
  showCells: boolean;
  totalCol: number;
  fmt: DurationFormat;
  expanded: boolean;
  onToggle?: (key: string) => void;
}

const PivotRowView = memo(function PivotRowView(props: RowProps) {
  const { row, parent, r, cols, showCells, totalCol, fmt, expanded, onToggle } = props;
  const isChild = parent !== undefined;
  const hasChildren = !isChild && row.children.length > 0;
  const ctx = parent ? `${parent.label}, ${row.label}` : row.label;

  let label: ReactNode = <RowLabel row={row} />;
  if (hasChildren) {
    label = (
      <>
        <span className="tt-chevron">
          <IconButton
            appearance="subtle"
            spacing="compact"
            isTooltipDisabled
            aria-expanded={expanded}
            icon={expanded ? ChevronDownIcon : ChevronRightIcon}
            label={`${expanded ? 'Collapse' : 'Expand'} ${row.label}`}
            onClick={() => onToggle?.(row.key)}
          />
        </span>
        {label}
      </>
    );
  } else {
    label = (
      <>
        <span className="tt-chevron tt-chevron--empty" aria-hidden="true" />
        {label}
      </>
    );
  }

  return (
    <tr className={`tt-row${isChild ? ' tt-row--child' : ''}`} data-row={parent ? parent.key : row.key} data-sub={parent ? row.key : undefined}>
      <th scope="row" className="tt-label-col">
        <div className={`tt-label${isChild ? ' tt-label--child' : ''}`} title={row.label}>
          {label}
        </div>
      </th>
      {showCells
        ? cols.map((m) => {
            const sec = row.cells[m.col.key] ?? 0;
            const text = `${ctx}, ${m.col.label}: ${formatDuration(sec, fmt)}`;
            return (
              <td key={m.col.key} className={`tt-cell tt-pcell${m.col.isWeekend ? ' is-weekend' : ''}`}>
                {sec > 0 ? (
                  <button type="button" className="tt-cell-btn" data-act="drill" data-col={m.col.key} data-r={r} data-c={m.c} aria-label={text} title={text}>
                    {formatDuration(sec, fmt)}
                  </button>
                ) : null}
              </td>
            );
          })
        : null}
      <td className="tt-cell tt-total-col">
        {row.total > 0 ? (
          <button
            type="button"
            className="tt-cell-btn"
            data-act="drill"
            data-r={r}
            data-c={totalCol}
            aria-label={`${ctx}, total: ${formatDuration(row.total, fmt)}`}
            title={`Total: ${formatDuration(row.total, fmt)}`}
          >
            {formatDuration(row.total, fmt)}
          </button>
        ) : null}
      </td>
    </tr>
  );
});

export function PivotView(props: PivotViewProps): JSX.Element {
  const { result, durationFormat: fmt, onCellClick } = props;
  const { config } = result;
  const showCells = config.colsBy !== 'none';

  const cols = useMemo<ColMeta[]>(
    () =>
      showCells
        ? result.cols.map((col, i) => ({
            col,
            c: i + 1,
            showMonth: !!col.date && (i === 0 || col.date.endsWith('-01')),
          }))
        : [],
    [result.cols, showCells],
  );
  const totalCol = cols.length + 1;
  const colsByKey = useMemo(() => new Map(result.cols.map((c) => [c.key, c])), [result.cols]);
  const rowsByKey = useMemo(() => new Map(result.rows.map((r) => [r.key, r])), [result.rows]);

  const scope = `${config.rowsBy}|${config.subRowsBy}`;
  const expandableKeys = useMemo(() => result.rows.filter((r) => r.children.length > 0).map((r) => r.key), [result.rows]);
  const { expanded, toggle, toggleAll, allExpanded, canExpand } = useExpansion(scope, expandableKeys);

  const bodyRows: JSX.Element[] = [];
  let r = 0;
  for (const row of result.rows) {
    const isOpen = expanded.has(row.key);
    bodyRows.push(
      <PivotRowView
        key={row.key}
        row={row}
        r={r++}
        cols={cols}
        showCells={showCells}
        totalCol={totalCol}
        fmt={fmt}
        expanded={isOpen}
        onToggle={toggle}
      />,
    );
    if (isOpen) {
      for (const child of row.children) {
        bodyRows.push(
          <PivotRowView
            key={`${row.key}\u0000${child.key}`}
            row={child}
            parent={row}
            r={r++}
            cols={cols}
            showCells={showCells}
            totalCol={totalCol}
            fmt={fmt}
            expanded={false}
          />,
        );
      }
    }
  }
  const footRow = r;

  function handleClick(e: MouseEvent<HTMLTableElement>) {
    const hit = findAction(e);
    if (!hit || hit.el.dataset.act !== 'drill' || !hit.tr) return;
    const { el, tr } = hit;
    const colKey = el.dataset.col;
    const col = colKey !== undefined ? colsByKey.get(colKey) : undefined;
    const colLabel = col ? col.label : undefined;

    if (tr.dataset.foot !== undefined) {
      if (colKey !== undefined) onCellClick({ colKey }, `${colLabel ?? colKey} · all rows`);
      else onCellClick({}, 'Total');
      return;
    }

    const rowKey = tr.dataset.row;
    if (rowKey === undefined) return;
    const top = rowsByKey.get(rowKey);
    if (!top) return;
    const subKey = tr.dataset.sub;
    const child = subKey !== undefined ? top.children.find((c) => c.key === subKey) : undefined;

    const ref: CellRef = { rowKey };
    if (subKey !== undefined) ref.subRowKey = subKey;
    if (colKey !== undefined) ref.colKey = colKey;
    const parts = [top.label];
    if (child) parts.push(child.label);
    parts.push(colKey !== undefined ? colLabel ?? colKey : 'all columns');
    onCellClick(ref, parts.join(' · '));
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTableElement>) {
    handleGridKeyDown(e, footRow, totalCol);
  }

  const rowsTitle =
    config.subRowsBy !== 'none' ? `${dimensionLabel(config.rowsBy)} › ${dimensionLabel(config.subRowsBy)}` : dimensionLabel(config.rowsBy);
  const totalTitle = result.inflated
    ? 'Totals count each worklog once. A worklog with several labels or components appears in several cells, so cells can add up to more than the total.'
    : 'Total';

  return (
    <div className="tt-scroll" role="region" aria-label="Report">
      <table className="tt-table tt-table--pivot" onClick={handleClick} onKeyDown={handleKeyDown}>
        <thead>
          <tr>
            <th scope="col" className="tt-label-col tt-corner">
              <div className="tt-corner-inner">
                <span className="tt-corner-title" title={rowsTitle}>
                  {rowsTitle}
                </span>
                {canExpand ? (
                  <Button appearance="subtle" spacing="compact" onClick={toggleAll}>
                    {allExpanded ? 'Collapse all' : 'Expand all'}
                  </Button>
                ) : null}
              </div>
            </th>
            {cols.map((m) => {
              const isDay = config.colsBy === 'day' && !!m.col.date;
              let title = isDay && m.col.date ? formatLongDate(m.col.date) : m.col.label;
              if (isDay && m.col.isWeekend) title += ' (weekend)';
              return (
                <th
                  key={m.col.key}
                  scope="col"
                  className={`${isDay ? 'tt-dayhead-cell' : 'tt-colhead'}${m.col.isWeekend ? ' is-weekend' : ''}`}
                  title={title}
                >
                  {isDay && m.col.date ? (
                    <DayHeaderContent date={m.col.date} showMonth={m.showMonth} />
                  ) : (
                    <span className="tt-colhead-text">{m.col.label}</span>
                  )}
                </th>
              );
            })}
            <th scope="col" className="tt-total-col tt-total-head" title={totalTitle}>
              Total
              {result.inflated ? <span className="tt-total-mark" aria-hidden="true">*</span> : null}
              {result.inflated ? <span className="tt-sr"> ({totalTitle})</span> : null}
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
            {cols.map((m) => {
              const sec = result.colTotals[m.col.key] ?? 0;
              const text = `${m.col.label}, all rows: ${formatDuration(sec, fmt)}`;
              return (
                <td key={m.col.key} className={`tt-cell tt-pcell${m.col.isWeekend ? ' is-weekend' : ''}`}>
                  {sec > 0 ? (
                    <button type="button" className="tt-cell-btn" data-act="drill" data-col={m.col.key} data-r={footRow} data-c={m.c} aria-label={text} title={text}>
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
                  aria-label={`Grand total: ${formatDuration(result.grandTotal, fmt)}`}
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
