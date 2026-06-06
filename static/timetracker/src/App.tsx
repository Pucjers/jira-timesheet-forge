import { useEffect, useMemo, useState } from 'react';
import { api, resolveContext } from './bridge';
import type { Dimension, PageContext, PivotResult, ProjectRef, UserRef } from './types';
import { addDays, isoDate, secondsToHm, secondsToHours, startOfWeek } from './lib/format';
import { downloadCsv } from './lib/export';
import { DIMENSIONS, FilterSidebar, type Filters } from './views/FilterSidebar';
import { PivotTable } from './views/PivotTable';

function dimLabel(d: Dimension): string {
  return DIMENSIONS.find((x) => x.value === d)?.label ?? d;
}

function parseIssueKeys(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

export default function App() {
  const [ctx, setCtx] = useState<PageContext | null>(null);
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [users, setUsers] = useState<UserRef[]>([]);
  const [data, setData] = useState<PivotResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  // Default: this week, rows = user, cols = project (PM "per user × project").
  const [filters, setFilters] = useState<Filters>(() => {
    const start = startOfWeek(new Date());
    return {
      projectKeys: [],
      accountIds: [],
      allUsers: true,
      issueKeysText: '',
      commentContains: '',
      startDate: isoDate(start),
      endDate: isoDate(addDays(start, 6)),
      rowsBy: 'person',
      colsBy: 'project',
    };
  });

  useEffect(() => {
    Promise.all([resolveContext(), api.getProjects(), api.getUsers()])
      .then(([c, p, u]) => {
        setCtx(c);
        setProjects(p);
        setUsers(u);
        runReport(c); // initial load
      })
      .catch((e) => setError(String(e?.message ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function buildQuery(context: PageContext) {
    const projectKeys = context.isProjectPage
      ? [context.projectKey!]
      : filters.projectKeys.length
        ? filters.projectKeys
        : undefined;
    return {
      startDate: filters.startDate,
      endDate: filters.endDate,
      projectKeys,
      accountIds: filters.allUsers || !filters.accountIds.length ? undefined : filters.accountIds,
      issueKeys: parseIssueKeys(filters.issueKeysText),
      commentContains: filters.commentContains.trim() || undefined,
      rowsBy: filters.rowsBy,
      colsBy: filters.colsBy,
    };
  }

  function runReport(context: PageContext | null = ctx) {
    if (!context) return;
    setLoading(true);
    setError(null);
    api
      .getReport(buildQuery(context))
      .then(setData)
      .catch((e) => setError(String(e?.message ?? e)))
      .finally(() => setLoading(false));
  }

  const appliedChips = useMemo(() => {
    const chips: { label: string; value: string }[] = [];
    if (ctx?.isProjectPage) chips.push({ label: 'Project', value: ctx.projectKey! });
    else if (filters.projectKeys.length)
      chips.push({ label: 'Project', value: `${filters.projectKeys.length} selected` });
    if (!filters.allUsers && filters.accountIds.length)
      chips.push({ label: 'Users', value: `${filters.accountIds.length} selected` });
    const issues = parseIssueKeys(filters.issueKeysText);
    if (issues.length) chips.push({ label: 'Issues', value: issues.join(', ') });
    if (filters.commentContains.trim())
      chips.push({ label: 'Comment', value: filters.commentContains.trim() });
    chips.push({ label: 'Start', value: filters.startDate });
    chips.push({ label: 'End', value: filters.endDate });
    return chips;
  }, [ctx, filters]);

  function exportCsv() {
    if (!data) return;
    const single = data.colsBy === 'none';
    const header = single
      ? [dimLabel(data.rowsBy), 'Hours']
      : [dimLabel(data.rowsBy), ...data.cols.map((c) => c.label), 'Total'];
    const rows: (string | number)[][] = [header];
    for (const r of data.rows) {
      if (single) {
        rows.push([r.label, secondsToHours(data.rowTotals[r.key] ?? 0)]);
      } else {
        rows.push([
          r.label,
          ...data.cols.map((c) => secondsToHours(data.matrix[r.key]?.[c.key] ?? 0)),
          secondsToHours(data.rowTotals[r.key] ?? 0),
        ]);
      }
    }
    rows.push(
      single
        ? ['Total', secondsToHours(data.grandTotalSeconds)]
        : [
            'Total',
            ...data.cols.map((c) => secondsToHours(data.colTotals[c.key] ?? 0)),
            secondsToHours(data.grandTotalSeconds),
          ],
    );
    downloadCsv(`report_${data.rowsBy}_x_${data.colsBy}_${filters.startDate}_${filters.endDate}.csv`, rows);
  }

  if (!ctx) {
    return error ? (
      <div className="app"><div className="error">{error}</div></div>
    ) : (
      <div className="app subtle">Loading…</div>
    );
  }

  return (
    <div className={`layout ${collapsed ? 'collapsed' : ''}`}>
      {!collapsed && (
        <FilterSidebar
          filters={filters}
          setFilters={setFilters}
          projects={projects}
          users={users}
          lockedProject={ctx.isProjectPage ? `${ctx.projectName ?? ctx.projectKey}` : undefined}
          onApply={() => runReport()}
          loading={loading}
        />
      )}

      <main className="main">
        <div className="topbar">
          <button className="btn small" onClick={() => setCollapsed((c) => !c)} title="Toggle filters">
            {collapsed ? '☰' : '⟨'}
          </button>
          <h2 style={{ margin: 0 }}>
            Time Report{ctx.isProjectPage ? ` · ${ctx.projectKey}` : ''}
          </h2>
          <div className="spacer" />
          <button className="btn" onClick={exportCsv} disabled={!data}>Export CSV</button>
        </div>

        <div className="chips-bar">
          <strong className="subtle">Filters:</strong>
          {appliedChips.map((c, i) => (
            <span className="filter-chip" key={i}>
              <span className="subtle">{c.label}:</span> {c.value}
            </span>
          ))}
          <span className="subtle">· {dimLabel(filters.rowsBy)} × {dimLabel(filters.colsBy)}</span>
        </div>

        {error && <div className="error" style={{ margin: '12px 16px' }}>{error}</div>}

        <div className="content">
          {data && (
            <div className="row" style={{ marginBottom: 10 }}>
              <span className="badge">{data.issueCount} issues</span>
              <span className="badge">Total {secondsToHm(data.grandTotalSeconds)}</span>
              {data.inflated && (
                <span className="subtle">
                  · hours counted under each label/component (column sums may exceed total)
                </span>
              )}
            </div>
          )}
          {loading && <div className="subtle">Loading report…</div>}
          {data && !loading && <PivotTable data={data} rowDimLabel={dimLabel(data.rowsBy)} />}
        </div>
      </main>
    </div>
  );
}
