import { describe, expect, it } from 'vitest';
import { DIMENSIONS, bucketsFor, buildPivot, dimensionLabel, selectPivotWorklogs } from './pivot';
import { issue, wl } from './testing';
import type { Dimension, PivotConfig, Worklog } from '../types';

const sum = (ws: Worklog[]) => ws.reduce((s, w) => s + w.timeSpentSeconds, 0);

describe('DIMENSIONS', () => {
  it('lists every dimension in display order with English labels', () => {
    expect(DIMENSIONS.map((d) => [d.value, d.label])).toEqual([
      ['none', 'None'],
      ['person', 'User'],
      ['project', 'Project'],
      ['issue', 'Issue'],
      ['issuetype', 'Issue type'],
      ['parent', 'Parent / epic'],
      ['label', 'Label'],
      ['component', 'Component'],
      ['status', 'Status'],
      ['day', 'Day'],
      ['week', 'Week'],
      ['month', 'Month'],
    ]);
    expect(DIMENSIONS.filter((d) => d.multiValued).map((d) => d.value)).toEqual(['label', 'component']);
    expect(DIMENSIONS.filter((d) => d.temporal).map((d) => d.value)).toEqual(['day', 'week', 'month']);
    expect(dimensionLabel('parent')).toBe('Parent / epic');
  });
});

describe('bucketsFor', () => {
  const iss = issue('WEB-12', {
    summary: 'Fix login',
    projectName: 'Website',
    parentKey: 'WEB-1',
    parentSummary: 'Auth epic',
    labels: ['ui', 'urgent', 'ui'],
    components: ['Frontend'],
    issueType: 'Bug',
    statusName: 'Done',
  });
  const w = wl('2026-12-02', { issue: iss, authorAccountId: 'acc-1', authorName: 'Ann' });

  it('maps every dimension', () => {
    expect(bucketsFor(w, 'none')).toEqual([{ key: '_all', label: 'Total' }]);
    expect(bucketsFor(w, 'person')).toEqual([{ key: 'acc-1', label: 'Ann', accountId: 'acc-1' }]);
    expect(bucketsFor(w, 'project')).toEqual([{ key: 'WEB', label: 'Website (WEB)' }]);
    expect(bucketsFor(w, 'issue')).toEqual([{ key: 'WEB-12', label: 'WEB-12 Fix login', issueKey: 'WEB-12' }]);
    expect(bucketsFor(w, 'issuetype')).toEqual([{ key: 'Bug', label: 'Bug' }]);
    expect(bucketsFor(w, 'parent')).toEqual([{ key: 'WEB-1', label: 'WEB-1 Auth epic', issueKey: 'WEB-1' }]);
    expect(bucketsFor(w, 'label').map((b) => b.key)).toEqual(['ui', 'urgent']);
    expect(bucketsFor(w, 'component')).toEqual([{ key: 'Frontend', label: 'Frontend' }]);
    expect(bucketsFor(w, 'status')).toEqual([{ key: 'Done', label: 'Done' }]);
    expect(bucketsFor(w, 'day')).toEqual([{ key: '2026-12-02', label: 'Wed 2 Dec', date: '2026-12-02' }]);
    expect(bucketsFor(w, 'week')).toEqual([{ key: '2026-11-30', label: 'W49 · 30 Nov', date: '2026-11-30' }]);
    expect(bucketsFor(w, 'month')).toEqual([{ key: '2026-12', label: 'Dec 2026', date: '2026-12-01' }]);
  });

  it('uses _none buckets for missing values', () => {
    const bare = wl('2026-12-02', { issue: issue('X-1', { labels: [], components: [], parentKey: null, issueType: '', statusName: '' }) });
    expect(bucketsFor(bare, 'parent')).toEqual([{ key: '_none', label: '(no parent)' }]);
    expect(bucketsFor(bare, 'label')).toEqual([{ key: '_none', label: '(no label)' }]);
    expect(bucketsFor(bare, 'component')).toEqual([{ key: '_none', label: '(no component)' }]);
    expect(bucketsFor(bare, 'issuetype')).toEqual([{ key: '_none', label: '—' }]);
    expect(bucketsFor(bare, 'status')).toEqual([{ key: '_none', label: '—' }]);
  });

  it('a worklog without a valid day falls into a (no date) bucket instead of throwing', () => {
    const odd = wl('', {});
    for (const d of ['day', 'week', 'month'] as const) expect(bucketsFor(odd, d)).toEqual([{ key: '_none', label: '(no date)' }]);
  });

  it('week buckets around New Year use the ISO week of the Monday', () => {
    expect(bucketsFor(wl('2021-01-03'), 'week')[0]).toMatchObject({ key: '2020-12-28', label: 'W53 · 28 Dec' });
    expect(bucketsFor(wl('2025-01-01'), 'week')[0]).toMatchObject({ key: '2024-12-30', label: 'W1 · 30 Dec' });
  });
});

describe('buildPivot', () => {
  const ann = { authorAccountId: 'a', authorName: 'Ann' };
  const bob = { authorAccountId: 'b', authorName: 'bob' };
  const web1 = issue('WEB-1', { labels: ['ui', 'api'], projectName: 'Website' });
  const web2 = issue('WEB-2', { labels: [], projectName: 'Website' });
  const mob1 = issue('MOB-1', { labels: ['ui'], projectName: 'Mobile' });

  const data: Worklog[] = [
    wl('2026-12-01', { ...ann, issue: web1, timeSpentSeconds: 3600 }),
    wl('2026-12-01', { ...ann, issue: mob1, timeSpentSeconds: 1800 }),
    wl('2026-12-02', { ...bob, issue: web2, timeSpentSeconds: 7200 }),
    wl('2026-12-03', { ...bob, issue: web1, timeSpentSeconds: 900 }),
  ];

  it('person x project with distinct totals and sorting', () => {
    const p = buildPivot(data, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'project' });
    expect(p.rows.map((r) => r.label)).toEqual(['bob', 'Ann']); // by total desc
    const bobRow = p.rows[0];
    expect(bobRow.total).toBe(8100);
    expect(bobRow.cells).toEqual({ WEB: 8100 });
    expect(bobRow.accountId).toBe('b');
    expect(p.cols.map((c) => c.key)).toEqual(['WEB', 'MOB']);
    expect(p.colTotals).toEqual({ WEB: 11700, MOB: 1800 });
    expect(p.grandTotal).toBe(13500);
    expect(p.worklogCount).toBe(4);
    expect(p.issueCount).toBe(3);
    expect(p.inflated).toBe(false);
    expect(p.rows.every((r) => r.children.length === 0)).toBe(true);
  });

  it('multi-valued labels: cells inflate, totals stay distinct', () => {
    const p = buildPivot(data, { rowsBy: 'label', subRowsBy: 'none', colsBy: 'person' });
    expect(p.inflated).toBe(true);
    const byKey = Object.fromEntries(p.rows.map((r) => [r.key, r]));
    expect(byKey.ui.total).toBe(3600 + 1800 + 900);
    expect(byKey.api.total).toBe(3600 + 900);
    expect(byKey._none.total).toBe(7200);
    expect(p.rows[p.rows.length - 1].key).toBe('_none'); // _none last even with the biggest total
    // Sum of row totals exceeds the grand total because WEB-1 has two labels.
    expect(p.rows.reduce((s, r) => s + r.total, 0)).toBe(p.grandTotal + 4500);
    expect(p.colTotals).toEqual({ a: 5400, b: 8100 });
    expect(p.grandTotal).toBe(13500);
  });

  it('labels on columns: a worklog counts once in the row total', () => {
    const p = buildPivot(data, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'label' });
    const annRow = p.rows.find((r) => r.key === 'a')!;
    expect(annRow.cells).toEqual({ ui: 5400, api: 3600 });
    expect(annRow.total).toBe(5400);
    expect(p.cols[p.cols.length - 1].key).toBe('_none');
  });

  it('second row level', () => {
    const p = buildPivot(data, { rowsBy: 'project', subRowsBy: 'person', colsBy: 'none' });
    expect(p.cols).toEqual([{ key: '_all', label: 'Total' }]);
    const web = p.rows.find((r) => r.key === 'WEB')!;
    expect(web.label).toBe('Website (WEB)');
    expect(web.children.map((c) => [c.key, c.total])).toEqual([
      ['b', 8100],
      ['a', 3600],
    ]);
    expect(web.children[0].dim).toBe('person');
    expect(web.cells).toEqual({ _all: 11700 });
  });

  it('temporal columns are chronological; range fills empty periods with weekend flags', () => {
    const p = buildPivot(data, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'day' }, { range: { startDate: '2026-11-30', endDate: '2026-12-06' } });
    expect(p.cols.map((c) => c.key)).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(p.cols[5]).toEqual({ key: '2026-12-05', label: 'Sat 5 Dec', date: '2026-12-05', isWeekend: true });
    expect(p.cols[1].isWeekend).toBe(false);
    expect(p.colTotals['2026-11-30']).toBe(0);
  });

  it('week and month periods for a range', () => {
    const weeks = buildPivot([], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'week' }, { range: { startDate: '2026-12-01', endDate: '2026-12-31' } });
    expect(weeks.cols.map((c) => c.key)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
    const months = buildPivot([], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'month' }, { range: { startDate: '2026-11-15', endDate: '2027-02-01' } });
    expect(months.cols.map((c) => c.label)).toEqual(['Nov 2026', 'Dec 2026', 'Jan 2027', 'Feb 2027']);
    expect(months.grandTotal).toBe(0);
    expect(months.rows).toEqual([]);
  });

  it('temporal rows sort chronologically, not by total', () => {
    const p = buildPivot(data, { rowsBy: 'day', subRowsBy: 'none', colsBy: 'none' });
    expect(p.rows.map((r) => r.key)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('ties sort by label', () => {
    const ws = [wl('2026-12-01', { authorAccountId: 'z', authorName: 'Zed' }), wl('2026-12-01', { authorAccountId: 'y', authorName: 'amy' })];
    const p = buildPivot(ws, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'none' });
    expect(p.rows.map((r) => r.label)).toEqual(['amy', 'Zed']);
  });

  it('counts a duplicated worklog id only once', () => {
    const w = wl('2026-12-01');
    const p = buildPivot([w, { ...w }], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'none' });
    expect(p.grandTotal).toBe(3600);
    expect(p.worklogCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Property-style test: drill-down uses the very same bucketing as the numbers.
// ---------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomData(r: () => number, n: number): Worklog[] {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const people = [
    ['a', 'Ann'],
    ['b', 'Bob'],
    ['c', 'Cy'],
  ];
  const issues = Array.from({ length: 8 }, (_, i) =>
    issue(`${pick(['WEB', 'MOB', 'OPS'])}-${i + 1}`, {
      issueType: pick(['Bug', 'Task', '']),
      statusName: pick(['Done', 'To Do', '']),
      parentKey: r() < 0.5 ? null : pick(['WEB-100', 'MOB-200']),
      labels: r() < 0.3 ? [] : [pick(['x', 'y', 'z']), ...(r() < 0.5 ? [pick(['x', 'y', 'z'])] : [])],
      components: r() < 0.4 ? [] : [pick(['c1', 'c2'])],
    }),
  );
  return Array.from({ length: n }, () => {
    const [id, name] = pick(people);
    const day = `2026-${pick(['11', '12'])}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
    return wl(day, { authorAccountId: id, authorName: name, issue: pick(issues), timeSpentSeconds: 60 * (1 + Math.floor(r() * 300)) });
  });
}

const ALL_DIMS = DIMENSIONS.map((d) => d.value);
const ROW_DIMS = ALL_DIMS.filter((d): d is Exclude<Dimension, 'none'> => d !== 'none');
const SINGLE = new Set<Dimension>(DIMENSIONS.filter((d) => !d.multiValued).map((d) => d.value));

describe('selectPivotWorklogs matches buildPivot', () => {
  it('for random data and every config, cells and totals equal the selected worklogs', () => {
    const r = rng(42);
    let configs = 0;
    for (let round = 0; round < 6; round++) {
      const data = randomData(r, 40 + Math.floor(r() * 60));
      for (let k = 0; k < 25; k++) {
        const config: PivotConfig = {
          rowsBy: ROW_DIMS[Math.floor(r() * ROW_DIMS.length)],
          subRowsBy: ALL_DIMS[Math.floor(r() * ALL_DIMS.length)],
          colsBy: ALL_DIMS[Math.floor(r() * ALL_DIMS.length)],
        };
        configs++;
        const p = buildPivot(data, config);
        const noMulti = SINGLE.has(config.rowsBy) && SINGLE.has(config.colsBy) && SINGLE.has(config.subRowsBy);
        expect(p.inflated).toBe(!noMulti);

        // Totals always equal the distinct selected worklogs.
        expect(sum(selectPivotWorklogs(data, config, {}))).toBe(p.grandTotal);
        for (const col of p.cols) {
          expect(sum(selectPivotWorklogs(data, config, { colKey: col.key }))).toBe(p.colTotals[col.key]);
        }
        for (const row of p.rows) {
          expect(sum(selectPivotWorklogs(data, config, { rowKey: row.key }))).toBe(row.total);
          for (const col of p.cols) {
            expect(sum(selectPivotWorklogs(data, config, { rowKey: row.key, colKey: col.key }))).toBe(row.cells[col.key] ?? 0);
          }
          for (const child of row.children) {
            expect(sum(selectPivotWorklogs(data, config, { rowKey: row.key, subRowKey: child.key }))).toBe(child.total);
            for (const col of p.cols) {
              const sel = selectPivotWorklogs(data, config, { rowKey: row.key, subRowKey: child.key, colKey: col.key });
              expect(sum(sel)).toBe(child.cells[col.key] ?? 0);
            }
          }
        }

        if (noMulti) {
          // Without multi-valued dims everything partitions exactly.
          expect(p.rows.reduce((s, row) => s + row.total, 0)).toBe(p.grandTotal);
          expect(Object.values(p.colTotals).reduce((s, v) => s + v, 0)).toBe(p.grandTotal);
          for (const row of p.rows) {
            expect(Object.values(row.cells).reduce((s, v) => s + v, 0)).toBe(row.total);
          }
        }
      }
    }
    expect(configs).toBe(150);
  });

  it('returns worklogs sorted by started', () => {
    const a = wl('2026-12-02', { started: '2026-12-02T15:00:00.000+0000' });
    const b = wl('2026-12-02', { started: '2026-12-02T09:00:00.000+0000' });
    const sel = selectPivotWorklogs([a, b], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'day' }, { colKey: '2026-12-02' });
    expect(sel.map((w) => w.id)).toEqual([b.id, a.id]);
  });
});
