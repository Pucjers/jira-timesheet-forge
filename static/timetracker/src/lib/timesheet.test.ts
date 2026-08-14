import { describe, expect, it } from 'vitest';
import {
  buildTimesheet,
  cellStatus,
  compareIssueKeys,
  expectedSeconds,
  expectedSecondsToDate,
  rowExpectation,
  selectTimesheetWorklogs,
  unloadedDays,
  type DayColumn,
} from './timesheet';
import { issue, wl } from './testing';
import type { Worklog } from '../types';

const range = { startDate: '2026-12-07', endDate: '2026-12-13' }; // Mon..Sun
const today = '2026-12-09';

const ann = { authorAccountId: 'a', authorName: 'ann' };
const bob = { authorAccountId: 'b', authorName: 'Bob' };
const i2 = issue('ABC-2', { summary: 'Two' });
const i10 = issue('ABC-10', { summary: 'Ten' });
const x1 = issue('AB-1', { summary: 'Other project' });

const data: Worklog[] = [
  wl('2026-12-07', { ...bob, issue: i10, timeSpentSeconds: 3600 }),
  wl('2026-12-07', { ...ann, issue: i2, timeSpentSeconds: 1800 }),
  wl('2026-12-08', { ...ann, issue: i10, timeSpentSeconds: 7200 }),
  wl('2026-12-12', { ...bob, issue: x1, timeSpentSeconds: 900 }),
  wl('2026-12-14', { ...bob, issue: x1, timeSpentSeconds: 999 }), // outside the range
];

describe('buildTimesheet', () => {
  it('builds day columns', () => {
    const t = buildTimesheet(data, { range, groupBy: 'person', today });
    expect(t.days).toHaveLength(7);
    expect(t.days[0]).toEqual({ date: '2026-12-07', weekday: 'Mon', dayOfMonth: '7', isWeekend: false, isToday: false, isFuture: false });
    expect(t.days[2]).toMatchObject({ isToday: true, isFuture: false });
    expect(t.days[3]).toMatchObject({ isToday: false, isFuture: true });
    expect(t.days[5]).toMatchObject({ weekday: 'Sat', isWeekend: true });
  });

  it('groups by person, sorted by name case-insensitively, issues by total desc', () => {
    const t = buildTimesheet(data, { range, groupBy: 'person', today });
    expect(t.rows.map((r) => r.label)).toEqual(['ann', 'Bob']);
    const annRow = t.rows[0];
    expect(annRow).toMatchObject({ key: 'a', kind: 'person', accountId: 'a', total: 9000 });
    expect(annRow.days).toEqual({ '2026-12-07': 1800, '2026-12-08': 7200 });
    expect(annRow.children.map((c) => [c.key, c.total])).toEqual([
      ['ABC-10', 7200],
      ['ABC-2', 1800],
    ]);
    expect(annRow.children[0]).toMatchObject({ kind: 'issue', issueKey: 'ABC-10', label: 'ABC-10', issueSummary: 'Ten' });
    expect(t.dayTotals).toEqual({ '2026-12-07': 5400, '2026-12-08': 7200, '2026-12-12': 900 });
    expect(t.grandTotal).toBe(13500);
    expect(t.worklogCount).toBe(4);
  });

  it('person children with equal totals sort by issue key naturally', () => {
    const ws = [wl('2026-12-07', { ...ann, issue: i10 }), wl('2026-12-07', { ...ann, issue: i2 })];
    const t = buildTimesheet(ws, { range, groupBy: 'person', today });
    expect(t.rows[0].children.map((c) => c.key)).toEqual(['ABC-2', 'ABC-10']);
  });

  it('groups by issue, sorted by key (project then number), people by name', () => {
    const t = buildTimesheet(data, { range, groupBy: 'issue', today });
    expect(t.rows.map((r) => r.key)).toEqual(['AB-1', 'ABC-2', 'ABC-10']);
    const ten = t.rows[2];
    expect(ten.children.map((c) => c.label)).toEqual(['ann', 'Bob']);
    expect(ten.total).toBe(10800);
    expect(ten.issueSummary).toBe('Ten');
  });

  it('adds extra people with no worklogs (deduplicated)', () => {
    const t = buildTimesheet(data, {
      range,
      groupBy: 'person',
      today,
      extraPeople: [
        { accountId: 'c', displayName: 'Carl' },
        { accountId: 'c', displayName: 'Carl' },
        { accountId: 'a', displayName: 'Ann (dup)' },
      ],
    });
    expect(t.rows.map((r) => r.label)).toEqual(['ann', 'Bob', 'Carl']);
    expect(t.rows[2]).toMatchObject({ total: 0, days: {}, children: [] });
    const byIssue = buildTimesheet(data, { range, groupBy: 'issue', today, extraPeople: [{ accountId: 'c', displayName: 'Carl' }] });
    expect(byIssue.rows).toHaveLength(3);
  });

  it('empty data', () => {
    const t = buildTimesheet([], { range, groupBy: 'issue', today });
    expect(t.rows).toEqual([]);
    expect(t.grandTotal).toBe(0);
    expect(t.days).toHaveLength(7);
  });
});

describe('compareIssueKeys', () => {
  it('orders numerically within a project', () => {
    expect(['ABC-10', 'ABC-2', 'AB-3', 'ABD-1'].sort(compareIssueKeys)).toEqual(['AB-3', 'ABC-2', 'ABC-10', 'ABD-1']);
  });
});

describe('cellStatus', () => {
  const col = (o: Partial<DayColumn> = {}): DayColumn => ({
    date: '2026-12-08',
    weekday: 'Tue',
    dayOfMonth: '8',
    isWeekend: false,
    isToday: false,
    isFuture: false,
    ...o,
  });
  const T = 8 * 3600;

  it('working days', () => {
    expect(cellStatus(0, col(), T)).toBe('missing');
    expect(cellStatus(0, col({ isToday: true }), T)).toBe('missing');
    expect(cellStatus(3600, col(), T)).toBe('under');
    expect(cellStatus(T, col(), T)).toBe('met');
    expect(cellStatus(T + 60, col(), T)).toBe('over');
  });

  it('compares in whole minutes', () => {
    expect(cellStatus(28_799.6, col(), T)).toBe('met');
    expect(cellStatus(28_770, col(), T)).toBe('met'); // 479.5 min rounds to 480
    expect(cellStatus(28_769, col(), T)).toBe('under');
    expect(cellStatus(T + 29, col(), T)).toBe('met');
    expect(cellStatus(T + 30, col(), T)).toBe('over');
  });

  it('weekends', () => {
    expect(cellStatus(0, col({ isWeekend: true }), T)).toBe('off');
    expect(cellStatus(600, col({ isWeekend: true }), T)).toBe('weekend-logged');
    expect(cellStatus(0, col({ isWeekend: true, isFuture: true }), T)).toBe('off');
  });

  it('future days', () => {
    expect(cellStatus(0, col({ isFuture: true }), T)).toBe('future');
    expect(cellStatus(3600, col({ isFuture: true }), T)).toBe('under');
    expect(cellStatus(T, col({ isFuture: true }), T)).toBe('met');
  });

  it('a target of 0 disables the comparison', () => {
    expect(cellStatus(3600, col(), 0)).toBe('met');
    expect(cellStatus(0, col(), 0)).toBe('off');
    expect(cellStatus(0, col({ isFuture: true }), -1)).toBe('off');
    expect(cellStatus(600, col({ isWeekend: true }), 0)).toBe('weekend-logged');
  });
});

describe('expectedSeconds', () => {
  it('counts working days only', () => {
    const t = buildTimesheet([], { range: { startDate: '2026-12-01', endDate: '2026-12-31' }, groupBy: 'person', today });
    expect(expectedSeconds(t.days, 8 * 3600)).toBe(23 * 8 * 3600);
    expect(expectedSeconds(t.days, 0)).toBe(0);
  });
});

describe('selectTimesheetWorklogs', () => {
  it('is consistent with buildTimesheet', () => {
    for (const groupBy of ['person', 'issue'] as const) {
      const inRange = data.filter((w) => w.day <= range.endDate);
      const t = buildTimesheet(inRange, { range, groupBy, today });
      for (const row of t.rows) {
        const sumOf = (ws: Worklog[]) => ws.reduce((s, w) => s + w.timeSpentSeconds, 0);
        expect(sumOf(selectTimesheetWorklogs(inRange, groupBy, { rowKey: row.key }))).toBe(row.total);
        for (const [day, sec] of Object.entries(row.days)) {
          expect(sumOf(selectTimesheetWorklogs(inRange, groupBy, { rowKey: row.key, day }))).toBe(sec);
        }
        for (const child of row.children) {
          expect(sumOf(selectTimesheetWorklogs(inRange, groupBy, { rowKey: row.key, subRowKey: child.key }))).toBe(child.total);
        }
      }
      for (const [day, sec] of Object.entries(t.dayTotals)) {
        expect(selectTimesheetWorklogs(inRange, groupBy, { day }).reduce((s, w) => s + w.timeSpentSeconds, 0)).toBe(sec);
      }
    }
  });

  it('sorts by started', () => {
    const late = wl('2026-12-07', { started: '2026-12-07T18:00:00.000+0000' });
    const early = wl('2026-12-07', { started: '2026-12-07T06:00:00.000+0000' });
    expect(selectTimesheetWorklogs([late, early], 'person', { day: '2026-12-07' }).map((w) => w.id)).toEqual([early.id, late.id]);
  });
});

describe('expectedSecondsToDate', () => {
  it('counts only working days up to and including today', () => {
    // Week Mon 2026-12-07 .. Sun 2026-12-13, today Wed 2026-12-09.
    const t = buildTimesheet([], { range: { startDate: '2026-12-07', endDate: '2026-12-13' }, groupBy: 'person', today: '2026-12-09' });
    expect(expectedSecondsToDate(t.days, 8 * 3600)).toBe(3 * 8 * 3600);
    expect(expectedSeconds(t.days, 8 * 3600)).toBe(5 * 8 * 3600);
  });
  it('equals expectedSeconds for a period in the past and is 0 for one in the future', () => {
    const past = buildTimesheet([], { range: { startDate: '2026-11-01', endDate: '2026-11-30' }, groupBy: 'person', today: '2026-12-09' });
    expect(expectedSecondsToDate(past.days, 8 * 3600)).toBe(expectedSeconds(past.days, 8 * 3600));
    const future = buildTimesheet([], { range: { startDate: '2027-01-04', endDate: '2027-01-08' }, groupBy: 'person', today: '2026-12-09' });
    expect(expectedSecondsToDate(future.days, 8 * 3600)).toBe(0);
  });
});

describe('unloadedDays', () => {
  const r = { startDate: '2026-11-01', endDate: '2026-11-30' };

  it('marks failed and still-loading chunk days, clipped to the range; done chunks are loaded', () => {
    const m = unloadedDays(
      [
        { startDate: '2026-10-26', endDate: '2026-11-01', phase: 'done' },
        { startDate: '2026-11-02', endDate: '2026-11-08', phase: 'error' },
        { startDate: '2026-11-09', endDate: '2026-11-15', phase: 'loading' },
        { startDate: '2026-11-16', endDate: '2026-11-22', phase: 'queued' },
        { startDate: '2026-11-23', endDate: '2026-11-29', phase: 'done' },
        { startDate: '2026-11-30', endDate: '2026-12-06', phase: 'error' },
      ],
      r,
    );
    expect(m.get('2026-11-01')).toBeUndefined();
    expect(m.get('2026-11-02')).toBe('failed');
    expect(m.get('2026-11-08')).toBe('failed');
    expect(m.get('2026-11-09')).toBe('loading');
    expect(m.get('2026-11-22')).toBe('loading');
    expect(m.get('2026-11-25')).toBeUndefined();
    expect(m.get('2026-11-30')).toBe('failed');
    expect(m.has('2026-12-01')).toBe(false);
    expect(m.size).toBe(7 + 7 + 7 + 1);
  });

  it('treats "no snapshot yet" as every day loading and a done chunk as winning over an overlapping one', () => {
    expect(unloadedDays(null, { startDate: '2026-12-07', endDate: '2026-12-13' }).size).toBe(7);
    const m = unloadedDays(
      [
        { startDate: '2026-12-07', endDate: '2026-12-13', phase: 'error' },
        { startDate: '2026-12-07', endDate: '2026-12-09', phase: 'done' },
      ],
      { startDate: '2026-12-07', endDate: '2026-12-13' },
    );
    expect([...m.keys()]).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  });

  it('buildTimesheet copies the state onto day columns and cellStatus reports them as unloaded, not missing', () => {
    const notLoaded = unloadedDays([{ startDate: '2026-12-07', endDate: '2026-12-08', phase: 'error' }], range);
    const t = buildTimesheet([], { range, groupBy: 'person', today, unloadedDays: notLoaded });
    expect(t.days[0].unloaded).toBe('failed');
    expect(t.days[1].unloaded).toBe('failed');
    expect(t.days[2]).not.toHaveProperty('unloaded');
    expect(cellStatus(0, t.days[0], 8 * 3600)).toBe('unloaded');
    expect(cellStatus(0, t.days[2], 8 * 3600)).toBe('missing');
  });
});

describe('rowExpectation', () => {
  const T = 8 * 3600;
  // Week Mon 2026-12-07 .. Sun 2026-12-13, today Wed 2026-12-09.
  const t = buildTimesheet([], { range, groupBy: 'person', today });

  it('counts weekdays up to today, like expectedSecondsToDate, when nothing is pre-logged', () => {
    expect(rowExpectation(t.days, { '2026-12-07': T, '2026-12-08': T, '2026-12-09': T }, T)).toEqual({
      expectedSeconds: expectedSecondsToDate(t.days, T),
      workingDays: 3,
    });
  });

  it('adds a future weekday that already has time logged (not shown as a day over)', () => {
    const rowDays = { '2026-12-07': T, '2026-12-08': T, '2026-12-09': T, '2026-12-10': T };
    expect(rowExpectation(t.days, rowDays, T)).toEqual({ expectedSeconds: 4 * T, workingDays: 4 });
    // Weekend time never adds to the expectation.
    expect(rowExpectation(t.days, { ...rowDays, '2026-12-12': T }, T).workingDays).toBe(4);
  });

  it('leaves out days that are not loaded', () => {
    const notLoaded = unloadedDays([{ startDate: '2026-12-07', endDate: '2026-12-08', phase: 'error' }], range);
    const partial = buildTimesheet([], { range, groupBy: 'person', today, unloadedDays: notLoaded });
    expect(rowExpectation(partial.days, { '2026-12-09': T }, T)).toEqual({ expectedSeconds: T, workingDays: 1 });
  });

  it('is zero without a target', () => {
    expect(rowExpectation(t.days, {}, 0)).toEqual({ expectedSeconds: 0, workingDays: 0 });
  });
});
