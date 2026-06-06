import type { PivotResult } from '../types';
import { secondsToHm } from '../lib/format';

// Renders the rows × cols pivot with row totals, a totals row, and a grand total.
export function PivotTable({ data, rowDimLabel }: { data: PivotResult; rowDimLabel: string }) {
  const singleCol = data.colsBy === 'none';

  if (data.rows.length === 0) {
    return <div className="empty">No worklogs match these filters.</div>;
  }

  return (
    <div className="pivot-wrap">
      <table className="pivot">
        <thead>
          <tr>
            <th className="sticky-col">{rowDimLabel}</th>
            {singleCol ? (
              <th className="num">Hours</th>
            ) : (
              data.cols.map((c) => (
                <th className="num" key={c.key} title={c.label}>{c.label}</th>
              ))
            )}
            <th className="num total-col">Total</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.key}>
              <td className="sticky-col" title={r.label}>{r.label}</td>
              {singleCol ? (
                <td className="num">{secondsToHm(data.rowTotals[r.key] ?? 0)}</td>
              ) : (
                data.cols.map((c) => {
                  const v = data.matrix[r.key]?.[c.key] ?? 0;
                  return (
                    <td className="num" key={c.key}>{v ? secondsToHm(v) : '·'}</td>
                  );
                })
              )}
              <td className="num total-col"><strong>{secondsToHm(data.rowTotals[r.key] ?? 0)}</strong></td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="total-row">
            <td className="sticky-col">Total</td>
            {singleCol ? (
              <td className="num">{secondsToHm(data.grandTotalSeconds)}</td>
            ) : (
              data.cols.map((c) => (
                <td className="num" key={c.key}>{secondsToHm(data.colTotals[c.key] ?? 0)}</td>
              ))
            )}
            <td className="num total-col">{secondsToHm(data.grandTotalSeconds)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
