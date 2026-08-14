// Adversarial tests for the pivot and the timesheet. Every number is checked
// against an independent reference implementation written here, over seeded
// random data that includes the awkward cases: duplicate worklog ids,
// duplicate/empty labels and components, empty issue types and statuses, missing
// parents, invalid days, and bucket names that collide with Object.prototype.
import { describe, expect, it } from 'vitest';
import { addDays, eachDay, isValidIsoDate, weekStart } from './dates';
import { DIMENSIONS, buildPivot, selectPivotWorklogs, type PivotResult, type PivotRow } from './pivot';
import { buildTimesheet, cellStatus, expectedSeconds, selectTimesheetWorklogs, type DayColumn } from './timesheet';
import type { Dimension, IssueMeta, PivotConfig, Worklog } from '../types';

// ---------------------------------------------------------------------------
// Seeded random data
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
const pick = <T,>(r: () => number, list: T[]): T => list[Math.floor(r() * list.length)];

// Values that collide with Object.prototype members or with the module's own sentinel keys.
const NASTY = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '_none', '_all'];

function makeIssues(r: () => number, n: number): IssueMeta[] {
  const out: IssueMeta[] = [];
  for (let i = 1; i <= n; i++) {
    const project = pick(r, ['ABC', 'XYZ', 'Q']);
    const labelPool = ['ui', 'api', 'urgent', '', ...NASTY];
    const labels = r() < 0.3 ? [] : Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(r, labelPool)); // may repeat, may be ''
    const components = r() < 0.4 ? [] : Array.from({ length: 1 + Math.floor(r() * 2) }, () => pick(r, ['Front', 'Back', 'constructor', '']));
    const parent = r() < 0.5 ? null : pick(r, ['ABC-1', 'XYZ-2', 'toString']);
    out.push({
      id: String(i),
      key: `${project}-${i}`,
      summary: r() < 0.1 ? '' : `Summary ${i}`,
      projectKey: project,
      projectName: r() < 0.2 ? project : `Project ${project}`,
      statusName: pick(r, ['To Do', 'Done', '', 'constructor', '_none']),
      statusCategory: 'new',
      issueType: pick(r, ['Task', 'Bug', '', 'valueOf']),
      parentKey: parent,
      parentSummary: parent && r() < 0.5 ? 'Parent summary' : null,
      labels,
      components,
    });
  }
  return out;
}

function makeWorklogs(r: () => number, n: number, issues: IssueMeta[], start: string, days: number): Worklog[] {
  const out: Worklog[] = [];
  for (let i = 0; i < n; i++) {
    const iss = pick(r, issues);
    const roll = r();
    const day = roll < 0.03 ? '' : roll < 0.06 ? 'garbage' : addDays(start, Math.floor(r() * days));
    const author = pick(r, ['u1', 'u2', 'u3', 'constructor']);
    const w: Worklog = {
      id: String(100 + i),
      issueKey: iss.key,
      authorAccountId: author,
      authorName: author === 'u3' ? '' : `Name ${author}`,
      started: isValidIsoDate(day) ? `${day}T10:${String(i % 60).padStart(2, '0')}:00.000+0000` : 'not a timestamp',
      timeSpentSeconds: 60 * (1 + Math.floor(r() * 480)),
      comment: '',
      day,
      issue: iss,
    };
    out.push(w);
    // Duplicate ids: the same worklog delivered twice (identical) or a stale copy after it.
    if (r() < 0.05) out.push({ ...w });
    if (r() < 0.03) out.push({ ...w, timeSpentSeconds: w.timeSpentSeconds + 999, day: addDays(start, 0) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Independent reference
// ---------------------------------------------------------------------------

function refKeys(w: Worklog, dim: Dimension): string[] {
  const i = w.issue;
  // Free-text values starting with "_" are escaped with one more "_" (so "_none" stays unambiguous).
  const esc = (v: string) => (v.startsWith('_') ? `_${v}` : v);
  const list = (vals: string[]) => {
    const u = [...new Set(vals.filter((v) => v))].map(esc);
    return u.length ? u : ['_none'];
  };
  switch (dim) {
    case 'none':
      return ['_all'];
    case 'person':
      return [w.authorAccountId];
    case 'project':
      return [i.projectKey || '_none'];
    case 'issue':
      return [w.issueKey];
    case 'issuetype':
      return [i.issueType ? esc(i.issueType) : '_none'];
    case 'parent':
      return [i.parentKey || '_none'];
    case 'label':
      return list(i.labels);
    case 'component':
      return list(i.components);
    case 'status':
      return [i.statusName ? esc(i.statusName) : '_none'];
    case 'day':
      return [isValidIsoDate(w.day) ? w.day : '_none'];
    case 'week':
      return [isValidIsoDate(w.day) ? weekStart(w.day) : '_none'];
    case 'month':
      return [isValidIsoDate(w.day) ? w.day.slice(0, 7) : '_none'];
  }
}

function distinct(ws: Worklog[]): Worklog[] {
  const seen = new Set<string>();
  return ws.filter((w) => (seen.has(w.id) ? false : (seen.add(w.id), true)));
}

const sum = (ws: Worklog[]) => ws.reduce((s, w) => s + w.timeSpentSeconds, 0);
const own = (o: Record<string, number>, k: string): number => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : 0);

const ALL_DIMS = DIMENSIONS.map((d) => d.value);
const ROW_DIMS = ALL_DIMS.filter((d) => d !== 'none') as Exclude<Dimension, 'none'>[];
const MULTI = new Set<Dimension>(['label', 'component']);
const TEMPORAL = new Set<Dimension>(['day', 'week', 'month']);

function checkPivot(input: Worklog[], config: PivotConfig, pivot: PivotResult, checkCells: boolean) {
  const ws = distinct(input);
  const tag = JSON.stringify(config);
  expect(pivot.grandTotal, tag).toBe(sum(ws));
  expect(pivot.worklogCount, tag).toBe(ws.length);
  expect(pivot.issueCount, tag).toBe(new Set(ws.map((w) => w.issueKey)).size);
  expect(pivot.inflated, tag).toBe(MULTI.has(config.rowsBy) || MULTI.has(config.subRowsBy) || MULTI.has(config.colsBy));

  const has = (w: Worklog, dim: Dimension, key: string) => refKeys(w, dim).includes(key);

  // Rows: exactly the reference keys, unique, totals distinct.
  const expectedRowKeys = new Set(ws.flatMap((w) => refKeys(w, config.rowsBy)));
  expect(new Set(pivot.rows.map((r) => r.key)), tag).toEqual(expectedRowKeys);
  expect(pivot.rows.length, tag).toBe(expectedRowKeys.size);

  const expectedColKeys = new Set(ws.flatMap((w) => refKeys(w, config.colsBy)));
  for (const k of expectedColKeys) expect(pivot.cols.some((c) => c.key === k), `${tag} col ${k}`).toBe(true);
  expect(new Set(pivot.cols.map((c) => c.key)).size, tag).toBe(pivot.cols.length);

  for (const c of pivot.cols) {
    const inCol = ws.filter((w) => has(w, config.colsBy, c.key));
    expect(own(pivot.colTotals, c.key), `${tag} colTotal ${c.key}`).toBe(sum(inCol));
    expect(typeof pivot.colTotals[c.key]).toBe('number');
  }

  const checkRow = (row: PivotRow, members: Worklog[], dim: Dimension) => {
    expect(row.total, `${tag} row ${row.key}`).toBe(sum(members));
    expect(typeof row.total).toBe('number');
    for (const c of pivot.cols) {
      const v = own(row.cells, c.key);
      expect(typeof v, `${tag} ${row.key}/${c.key}`).toBe('number');
      expect(v, `${tag} cell ${row.key}/${c.key}`).toBe(sum(members.filter((w) => has(w, config.colsBy, c.key))));
    }
    // No cell for a column that does not exist.
    for (const k of Object.keys(row.cells)) expect(pivot.cols.some((c) => c.key === k), `${tag} stray cell ${k}`).toBe(true);
    expect(row.dim).toBe(dim);
  };

  for (const row of pivot.rows) {
    const members = ws.filter((w) => has(w, config.rowsBy, row.key));
    checkRow(row, members, config.rowsBy);
    if (config.subRowsBy === 'none') {
      expect(row.children).toEqual([]);
    } else {
      const childKeys = new Set(members.flatMap((w) => refKeys(w, config.subRowsBy)));
      expect(new Set(row.children.map((c) => c.key)), tag).toEqual(childKeys);
      expect(row.children.length).toBe(childKeys.size);
      for (const child of row.children) {
        checkRow(child, members.filter((w) => has(w, config.subRowsBy, child.key)), config.subRowsBy);
        expect(child.children).toEqual([]);
      }
      if (!MULTI.has(config.subRowsBy)) expect(sum2(row.children.map((c) => c.total)), tag).toBe(row.total);
    }
    if (!MULTI.has(config.colsBy)) expect(sum2(pivot.cols.map((c) => own(row.cells, c.key))), tag).toBe(row.total);

    if (checkCells) {
      for (const c of pivot.cols) {
        const sel = selectPivotWorklogs(input, config, { rowKey: row.key, colKey: c.key });
        expect(sum(sel), `${tag} select ${row.key}/${c.key}`).toBe(own(row.cells, c.key));
        expect(new Set(sel.map((w) => w.id)).size).toBe(sel.length);
      }
      const rowSel = selectPivotWorklogs(input, config, { rowKey: row.key });
      expect(sum(rowSel), `${tag} select row ${row.key}`).toBe(row.total);
      for (const child of row.children) {
        const childSel = selectPivotWorklogs(input, config, { rowKey: row.key, subRowKey: child.key });
        expect(sum(childSel), `${tag} select child ${row.key}/${child.key}`).toBe(child.total);
        for (const c of pivot.cols) {
          const s = selectPivotWorklogs(input, config, { rowKey: row.key, subRowKey: child.key, colKey: c.key });
          expect(sum(s), `${tag} select child cell`).toBe(own(child.cells, c.key));
        }
      }
    }
  }
  if (checkCells) {
    for (const c of pivot.cols) expect(sum(selectPivotWorklogs(input, config, { colKey: c.key }))).toBe(own(pivot.colTotals, c.key));
    expect(sum(selectPivotWorklogs(input, config, {}))).toBe(pivot.grandTotal);
  }

  if (!MULTI.has(config.rowsBy)) expect(sum2(pivot.rows.map((r) => r.total)), tag).toBe(pivot.grandTotal);
  if (!MULTI.has(config.colsBy)) expect(sum2(pivot.cols.map((c) => own(pivot.colTotals, c.key))), tag).toBe(pivot.grandTotal);

  // Sorting: '_none' last; temporal chronological; others by total desc.
  const checkOrder = (keys: { key: string; total: number }[], dim: Dimension) => {
    const noneAt = keys.findIndex((k) => k.key === '_none');
    if (noneAt >= 0) expect(noneAt, `${tag} _none last`).toBe(keys.length - 1);
    const real = keys.filter((k) => k.key !== '_none');
    for (let i = 1; i < real.length; i++) {
      if (TEMPORAL.has(dim)) expect(real[i - 1].key < real[i].key, `${tag} chronological`).toBe(true);
      else expect(real[i - 1].total >= real[i].total, `${tag} total desc`).toBe(true);
    }
  };
  checkOrder(pivot.rows, config.rowsBy);
  for (const r of pivot.rows) checkOrder(r.children, config.subRowsBy);
  checkOrder(
    pivot.cols.map((c) => ({ key: c.key, total: own(pivot.colTotals, c.key) })),
    config.colsBy,
  );
}

function sum2(ns: number[]): number {
  return ns.reduce((a, b) => a + b, 0);
}

// ---------------------------------------------------------------------------
// Pivot
// ---------------------------------------------------------------------------

describe('pivot property test against an independent reference', () => {
  it('every dimension combination (rows x sub-rows x cols): totals, cells and drill-downs agree', () => {
    const r = rng(424242);
    const issues = makeIssues(r, 25);
    const input = makeWorklogs(r, 70, issues, '2024-12-23', 45);
    let n = 0;
    for (const rowsBy of ROW_DIMS) {
      for (const subRowsBy of ALL_DIMS) {
        for (const colsBy of ALL_DIMS) {
          const config: PivotConfig = { rowsBy, subRowsBy, colsBy };
          checkPivot(input, config, buildPivot(input, config), n % 7 === 0);
          n++;
        }
      }
    }
    expect(n).toBe(11 * 12 * 12);
  }, 60_000); // 1584 pivots with full cross-checks: CPU-heavy, give it room on slow machines

  it('random seeds, full drill-down check', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed);
      const issues = makeIssues(r, 8 + Math.floor(r() * 20));
      const input = makeWorklogs(r, 10 + Math.floor(r() * 60), issues, '2024-02-20', 1 + Math.floor(r() * 70));
      const config: PivotConfig = { rowsBy: pick(r, ROW_DIMS), subRowsBy: pick(r, ALL_DIMS), colsBy: pick(r, ALL_DIMS) };
      checkPivot(input, config, buildPivot(input, config), true);
    }
  });

  it('grand total equals the sum of all distinct worklog seconds regardless of dimensions', () => {
    const r = rng(99);
    const input = makeWorklogs(r, 200, makeIssues(r, 30), '2024-01-01', 90);
    const expected = sum(distinct(input));
    for (const rowsBy of ROW_DIMS) for (const colsBy of ALL_DIMS) {
      expect(buildPivot(input, { rowsBy, subRowsBy: 'label', colsBy }).grandTotal).toBe(expected);
    }
  });

  it('labels on rows, components on columns and labels as sub-rows count each worklog once in totals', () => {
    const iss: IssueMeta = {
      id: '1', key: 'A-1', summary: 's', projectKey: 'A', projectName: 'A', statusName: 'Done', statusCategory: 'done',
      issueType: 'Task', parentKey: null, parentSummary: null, labels: ['x', 'y', 'x'], components: ['c1', 'c2'],
    };
    const w: Worklog = { id: '1', issueKey: 'A-1', authorAccountId: 'u', authorName: 'U', started: '2024-01-01T10:00:00.000+0000', timeSpentSeconds: 3600, comment: '', day: '2024-01-01', issue: iss };
    const p = buildPivot([w, { ...w }], { rowsBy: 'label', subRowsBy: 'label', colsBy: 'component' });
    expect(p.grandTotal).toBe(3600);
    expect(p.rows.map((r) => [r.key, r.total])).toEqual([['x', 3600], ['y', 3600]]);
    expect(p.colTotals).toEqual(expect.objectContaining({ c1: 3600, c2: 3600 }));
    expect(p.rows[0].cells).toEqual(expect.objectContaining({ c1: 3600, c2: 3600 }));
    expect(p.rows[0].children.map((c) => [c.key, c.total])).toEqual([['x', 3600], ['y', 3600]]);
    expect(p.inflated).toBe(true);
  });

  it('bucket names equal to Object.prototype members are counted like any other value', () => {
    const base: IssueMeta = {
      id: '1', key: 'A-1', summary: 's', projectKey: 'A', projectName: 'A', statusName: 'constructor', statusCategory: '',
      issueType: '__proto__', parentKey: null, parentSummary: null, labels: ['constructor', '__proto__', 'toString'], components: [],
    };
    const w = (id: string, sec: number): Worklog => ({
      id, issueKey: 'A-1', authorAccountId: 'hasOwnProperty', authorName: 'H', started: '2024-01-01T10:00:00.000+0000',
      timeSpentSeconds: sec, comment: '', day: '2024-01-01', issue: base,
    });
    const ws = [w('1', 60), w('2', 120)];
    for (const colsBy of ['label', 'status', 'issuetype', 'person'] as const) {
      const p = buildPivot(ws, { rowsBy: 'project', subRowsBy: colsBy, colsBy });
      for (const c of p.cols) {
        expect(p.colTotals[c.key], `${colsBy} ${c.key}`).toBe(180);
        expect(p.rows[0].cells[c.key], `${colsBy} ${c.key}`).toBe(180);
      }
      expect(p.cols.length).toBe(colsBy === 'label' ? 3 : 1);
      expect(p.rows[0].children.every((ch) => ch.total === 180)).toBe(true);
    }
  });

  it('a real label, component, type or status named "_none" does not merge with the empty bucket', () => {
    const mk = (id: string, extra: Partial<IssueMeta>): Worklog => {
      const iss: IssueMeta = {
        id, key: `A-${id}`, summary: 's', projectKey: 'A', projectName: 'A', statusName: '', statusCategory: '',
        issueType: '', parentKey: null, parentSummary: null, labels: [], components: [], ...extra,
      };
      return { id, issueKey: iss.key, authorAccountId: 'u', authorName: 'U', started: '2024-01-01T10:00:00.000+0000', timeSpentSeconds: Number(id) * 60, comment: '', day: '2024-01-01', issue: iss };
    };
    const ws = [mk('1', {}), mk('2', { labels: ['_none'], components: ['_none'], issueType: '_none', statusName: '_none' }), mk('4', { labels: ['__none'] })];
    for (const dim of ['label', 'component', 'issuetype', 'status'] as const) {
      const p = buildPivot(ws, { rowsBy: dim, subRowsBy: 'none', colsBy: 'none' });
      const empty = p.rows.find((r) => r.key === '_none')!;
      const real = p.rows.find((r) => r.label === '_none')!;
      expect(empty.total, dim).toBe(dim === 'label' ? 60 : dim === 'component' ? 300 : 300);
      expect(real.total, dim).toBe(120);
      expect(real.key).not.toBe('_none');
      expect(p.rows[p.rows.length - 1].key).toBe('_none');
      expect(sum(selectPivotWorklogs(ws, { rowsBy: dim, subRowsBy: 'none', colsBy: 'none' }, { rowKey: real.key }))).toBe(120);
    }
    const labels = buildPivot(ws, { rowsBy: 'label', subRowsBy: 'none', colsBy: 'none' });
    expect(labels.rows.find((r) => r.label === '__none')!.total).toBe(240);
  });

  it('temporal columns are filled for the whole range, in order, with zero totals', () => {
    const r = rng(5);
    const input = makeWorklogs(r, 30, makeIssues(r, 5), '2024-02-26', 10);
    const range = { startDate: '2024-02-26', endDate: '2024-03-06' };
    const day = buildPivot(input, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'day' }, { range });
    const realDays = day.cols.filter((c) => c.key !== '_none').map((c) => c.key);
    expect(realDays).toEqual(eachDay('2024-02-26', '2024-03-06'));
    expect(day.cols.find((c) => c.key === '2024-03-02')).toMatchObject({ date: '2024-03-02', isWeekend: true });
    expect(day.cols.find((c) => c.key === '2024-02-29')).toMatchObject({ isWeekend: false });
    for (const c of day.cols) expect(typeof day.colTotals[c.key]).toBe('number');

    const week = buildPivot(input, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'week' }, { range: { startDate: '2024-02-28', endDate: '2024-03-12' } });
    expect(week.cols.filter((c) => c.key !== '_none').map((c) => c.key)).toEqual(['2024-02-26', '2024-03-04', '2024-03-11']);

    const month = buildPivot([], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'month' }, { range: { startDate: '2024-01-31', endDate: '2024-05-01' } });
    expect(month.cols.map((c) => c.key)).toEqual(['2024-01', '2024-02', '2024-03', '2024-04', '2024-05']);
    expect(month.grandTotal).toBe(0);

    // A reversed range is filled the same way.
    const rev = buildPivot([], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'day' }, { range: { startDate: '2024-03-03', endDate: '2024-03-01' } });
    expect(rev.cols.map((c) => c.key)).toEqual(['2024-03-01', '2024-03-02', '2024-03-03']);
    // Non-temporal columns are not filled.
    expect(buildPivot([], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'label' }, { range }).cols).toEqual([]);
    expect(buildPivot([], { rowsBy: 'person', subRowsBy: 'none', colsBy: 'none' }, { range }).cols).toEqual([{ key: '_all', label: 'Total' }]);
  });
});

// ---------------------------------------------------------------------------
// Timesheet
// ---------------------------------------------------------------------------

describe('timesheet against an independent reference', () => {
  it('row, child, day and grand totals over random data; outside-range worklogs excluded', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed * 7);
      const issues = makeIssues(r, 12);
      const input = makeWorklogs(r, 80, issues, '2024-02-20', 30);
      const range = { startDate: '2024-02-25', endDate: '2024-03-10' };
      const inRange = distinct(input.filter((w) => isValidIsoDate(w.day) && w.day >= range.startDate && w.day <= range.endDate));
      for (const groupBy of ['person', 'issue'] as const) {
        const extra = [
          { accountId: 'nobody', displayName: 'Nobody' },
          { accountId: 'nobody', displayName: 'Nobody again' },
          { accountId: 'u1', displayName: 'Dup of a real author' },
          { accountId: '', displayName: 'No id' },
        ];
        const ts = buildTimesheet(input, { range, groupBy, today: '2024-03-01', extraPeople: extra });
        const tag = `${seed} ${groupBy}`;
        expect(ts.days.map((d) => d.date)).toEqual(eachDay(range.startDate, range.endDate));
        expect(ts.grandTotal, tag).toBe(sum(inRange));
        expect(ts.worklogCount, tag).toBe(inRange.length);
        for (const d of ts.days) expect(own(ts.dayTotals, d.date), `${tag} ${d.date}`).toBe(sum(inRange.filter((w) => w.day === d.date)));
        expect(Object.keys(ts.dayTotals).every((k) => k >= range.startDate && k <= range.endDate)).toBe(true);
        expect(sum2(Object.values(ts.dayTotals))).toBe(ts.grandTotal);

        const topOf = (w: Worklog) => (groupBy === 'person' ? w.authorAccountId : w.issueKey);
        const subOf = (w: Worklog) => (groupBy === 'person' ? w.issueKey : w.authorAccountId);
        const keys = ts.rows.map((x) => x.key);
        expect(new Set(keys).size, tag).toBe(keys.length);
        const expectedTop = new Set(inRange.map(topOf));
        if (groupBy === 'person') {
          expectedTop.add('nobody');
          expect(ts.rows.filter((x) => x.key === 'nobody')).toHaveLength(1);
          expect(ts.rows.find((x) => x.key === 'nobody')).toMatchObject({ total: 0, label: 'Nobody', children: [] });
        }
        expect(new Set(keys), tag).toEqual(expectedTop);
        expect(sum2(ts.rows.map((x) => x.total)), tag).toBe(ts.grandTotal);
        for (const row of ts.rows) {
          const members = inRange.filter((w) => topOf(w) === row.key);
          expect(row.total, `${tag} ${row.key}`).toBe(sum(members));
          expect(sum2(Object.values(row.days))).toBe(row.total);
          expect(sum2(row.children.map((c) => c.total)), `${tag} children of ${row.key}`).toBe(row.total);
          for (const d of ts.days) {
            expect(own(row.days, d.date)).toBe(sum(members.filter((w) => w.day === d.date)));
            expect(sum2(row.children.map((c) => own(c.days, d.date))), `${tag} ${row.key} ${d.date}`).toBe(own(row.days, d.date));
            const sel = selectTimesheetWorklogs(inRange, groupBy, { rowKey: row.key, day: d.date });
            expect(sum(sel)).toBe(own(row.days, d.date));
          }
          for (const child of row.children) {
            const cm = members.filter((w) => subOf(w) === child.key);
            expect(child.total).toBe(sum(cm));
            expect(sum(selectTimesheetWorklogs(inRange, groupBy, { rowKey: row.key, subRowKey: child.key }))).toBe(child.total);
          }
          expect(sum(selectTimesheetWorklogs(inRange, groupBy, { rowKey: row.key }))).toBe(row.total);
        }
      }
    }
  });

  it('empty, reversed and invalid ranges', () => {
    const r = rng(3);
    const input = makeWorklogs(r, 20, makeIssues(r, 3), '2024-02-20', 5);
    const rev = buildTimesheet(input, { range: { startDate: '2024-02-24', endDate: '2024-02-20' }, groupBy: 'person', today: '2024-02-22' });
    expect(rev.days.map((d) => d.date)).toEqual(eachDay('2024-02-20', '2024-02-24'));
    expect(rev.grandTotal).toBe(sum(distinct(input).filter((w) => isValidIsoDate(w.day) && w.day <= '2024-02-24')));
    const bad = buildTimesheet(input, { range: { startDate: '', endDate: '2024-02-24' }, groupBy: 'person', today: '2024-02-22' });
    expect(bad.grandTotal).toBe(0);
    expect(bad.days).toEqual([]);
  });

  it('flags today, future and weekend columns from the given today (not the machine clock)', () => {
    const ts = buildTimesheet([], { range: { startDate: '2024-03-01', endDate: '2024-03-04' }, groupBy: 'person', today: '2024-03-02' });
    expect(ts.days.map((d) => [d.date, d.weekday, d.dayOfMonth, d.isWeekend, d.isToday, d.isFuture])).toEqual([
      ['2024-03-01', 'Fri', '1', false, false, false],
      ['2024-03-02', 'Sat', '2', true, true, false],
      ['2024-03-03', 'Sun', '3', true, false, true],
      ['2024-03-04', 'Mon', '4', false, false, true],
    ]);
  });
});

describe('cellStatus: every branch', () => {
  const day = (over: Partial<DayColumn> = {}): DayColumn => ({
    date: '2024-03-04', weekday: 'Mon', dayOfMonth: '4', isWeekend: false, isToday: false, isFuture: false, ...over,
  });
  const T = 8 * 3600;
  it('weekend', () => {
    expect(cellStatus(0, day({ isWeekend: true }), T)).toBe('off');
    expect(cellStatus(29, day({ isWeekend: true }), T)).toBe('off'); // rounds to 0 min
    expect(cellStatus(30, day({ isWeekend: true }), T)).toBe('weekend-logged');
    expect(cellStatus(3600, day({ isWeekend: true, isFuture: true }), T)).toBe('weekend-logged');
    expect(cellStatus(0, day({ isWeekend: true }), 0)).toBe('off');
  });
  it('future working day', () => {
    expect(cellStatus(0, day({ isFuture: true }), T)).toBe('future');
    expect(cellStatus(29, day({ isFuture: true }), T)).toBe('future');
    expect(cellStatus(3600, day({ isFuture: true }), T)).toBe('under');
    expect(cellStatus(T, day({ isFuture: true }), T)).toBe('met');
    expect(cellStatus(T + 60, day({ isFuture: true }), T)).toBe('over');
  });
  it('past/today working day with minute rounding', () => {
    expect(cellStatus(0, day(), T)).toBe('missing');
    expect(cellStatus(0, day({ isToday: true }), T)).toBe('missing');
    expect(cellStatus(29.9, day(), T)).toBe('missing');
    expect(cellStatus(30, day(), T)).toBe('under');
    expect(cellStatus(T - 31, day(), T)).toBe('under'); // 479.48 min -> 479
    expect(cellStatus(T - 30, day(), T)).toBe('met'); // 479.5 min -> 480
    expect(cellStatus(28_799.6, day(), T)).toBe('met');
    expect(cellStatus(T + 29, day(), T)).toBe('met');
    expect(cellStatus(T + 30, day(), T)).toBe('over');
    expect(cellStatus(NaN, day(), T)).toBe('missing');
    // Target that is not a whole minute is rounded too.
    expect(cellStatus(7.5 * 3600, day(), 7.5 * 3600 + 20)).toBe('met');
  });
  it('targetSeconds <= 0 disables the comparison', () => {
    for (const target of [0, -3600, NaN]) {
      expect(cellStatus(0, day(), target)).toBe('off');
      expect(cellStatus(0, day({ isFuture: true }), target)).toBe('off');
      expect(cellStatus(60, day(), target)).toBe('met');
      expect(cellStatus(99_999, day(), target)).toBe('met');
      expect(cellStatus(60, day({ isWeekend: true }), target)).toBe('weekend-logged');
    }
  });
  it('expectedSeconds counts working days only', () => {
    const ts = buildTimesheet([], { range: { startDate: '2024-03-01', endDate: '2024-03-10' }, groupBy: 'person', today: '2024-03-01' });
    expect(expectedSeconds(ts.days, T)).toBe(6 * T);
    expect(expectedSeconds(ts.days, 0)).toBe(0);
    expect(expectedSeconds(ts.days, -5)).toBe(0);
  });
});
