import { collectWorklogs } from './collect';
import type { Dimension, PivotHeader, PivotResult, ReportQuery, Worklog } from '../types';

const ARRAY_DIMS: Dimension[] = ['label', 'component'];

// ISO-week (Monday) start as yyyy-mm-dd for a yyyy-mm-dd day.
function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

// Resolve a worklog's bucket(s) for a dimension. Returns one entry for scalar
// dimensions, possibly several for multi-valued ones (labels/components).
function dimValues(w: Worklog, dim: Dimension): PivotHeader[] {
  switch (dim) {
    case 'none':
      return [{ key: '_all', label: 'Hours' }];
    case 'person':
      return [{ key: w.authorAccountId, label: w.authorName }];
    case 'project':
      return [{ key: w.projectKey, label: `${w.projectName} (${w.projectKey})` }];
    case 'issue':
      return [{ key: w.issueKey, label: `${w.issueKey} ${w.issueSummary}` }];
    case 'issuetype':
      return [{ key: w.issueType || '—', label: w.issueType || '—' }];
    case 'parent':
      return [
        w.parentKey
          ? { key: w.parentKey, label: `${w.parentKey} ${w.parentSummary ?? ''}`.trim() }
          : { key: '_none', label: '(no parent)' },
      ];
    case 'label':
      return w.labels.length
        ? w.labels.map((l) => ({ key: l, label: l }))
        : [{ key: '_none', label: '(no label)' }];
    case 'component':
      return w.components.length
        ? w.components.map((c) => ({ key: c, label: c }))
        : [{ key: '_none', label: '(no component)' }];
    case 'day':
      return [{ key: w.startedDate, label: w.startedDate }];
    case 'week':
      return [{ key: weekStart(w.startedDate), label: `Week of ${weekStart(w.startedDate)}` }];
    case 'month': {
      const m = w.startedDate.slice(0, 7);
      return [{ key: m, label: m }];
    }
  }
}

export async function getReport(query: ReportQuery): Promise<PivotResult> {
  const worklogs = await collectWorklogs(query);

  const rowHeaders = new Map<string, string>();
  const colHeaders = new Map<string, string>();
  const matrix: Record<string, Record<string, number>> = {};
  const rowTotals: Record<string, number> = {};
  const colTotals: Record<string, number> = {};
  let grandTotalSeconds = 0;
  const issues = new Set<string>();

  for (const w of worklogs) {
    grandTotalSeconds += w.timeSpentSeconds;
    issues.add(w.issueKey);

    const rs = dimValues(w, query.rowsBy);
    const cs = dimValues(w, query.colsBy);
    for (const r of rs) {
      rowHeaders.set(r.key, r.label);
      if (!matrix[r.key]) matrix[r.key] = {};
      for (const c of cs) {
        colHeaders.set(c.key, c.label);
        matrix[r.key][c.key] = (matrix[r.key][c.key] ?? 0) + w.timeSpentSeconds;
        rowTotals[r.key] = (rowTotals[r.key] ?? 0) + w.timeSpentSeconds;
        colTotals[c.key] = (colTotals[c.key] ?? 0) + w.timeSpentSeconds;
      }
    }
  }

  const sortHeaders = (m: Map<string, string>, totals: Record<string, number>): PivotHeader[] =>
    [...m.entries()]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => (totals[b.key] ?? 0) - (totals[a.key] ?? 0) || a.label.localeCompare(b.label));

  const inflated = ARRAY_DIMS.includes(query.rowsBy) || ARRAY_DIMS.includes(query.colsBy);

  return {
    rowsBy: query.rowsBy,
    colsBy: query.colsBy,
    rows: sortHeaders(rowHeaders, rowTotals),
    cols: sortHeaders(colHeaders, colTotals),
    matrix,
    rowTotals,
    colTotals,
    grandTotalSeconds,
    issueCount: issues.size,
    inflated,
  };
}
