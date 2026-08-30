import { describe, expect, it } from 'vitest';
import { csvFileName, incompleteNoteRows, pivotToCsv, timesheetToCsv, toCsv, worklogsToCsv } from './csv';
import { buildPivot } from './pivot';
import { issue, wl } from './testing';
import { buildTimesheet } from './timesheet';

describe('toCsv', () => {
  it('joins with commas and CRLF', () => {
    expect(toCsv([['a', 'b'], [1, 2.5]])).toBe('a,b\r\n1,2.5');
  });

  it('quotes commas, quotes, CR and LF', () => {
    expect(toCsv([['a,b', 'say "hi"', 'line1\nline2', 'x\ry']])).toBe('"a,b","say ""hi""","line1\nline2","x\ry"');
  });

  it('neutralises formula injection in string cells', () => {
    expect(toCsv([['=SUM(A1)', '+1', '-2', '@cmd', '\tx', 'safe']])).toBe("'=SUM(A1),'+1,'-2,'@cmd,\"'\tx\",safe");
    // Prefix first, then quote when needed.
    expect(toCsv([['=HYPERLINK("x")']])).toBe(`"'=HYPERLINK(""x"")"`);
    expect(toCsv([['\rfoo']])).toBe(`"'\rfoo"`);
  });

  it('writes numbers as-is, even negative ones', () => {
    expect(toCsv([[-1.5, 0, 1e3]])).toBe('-1.5,0,1000');
  });

  it('handles empty cells and rows', () => {
    expect(toCsv([['', 'a'], []])).toBe(',a\r\n');
  });
});

const ann = { authorAccountId: 'a', authorName: 'Ann' };
const web1 = issue('WEB-1', { summary: 'Login, "SSO"', projectName: 'Website', labels: ['ui', 'api'], components: ['Auth'], parentKey: 'WEB-0', parentSummary: 'Epic' });
const data = [
  wl('2026-12-07', { ...ann, issue: web1, timeSpentSeconds: 5400, comment: '=cmd', started: '2026-12-07T09:15:00.000+0000' }),
  wl('2026-12-08', { authorAccountId: 'b', authorName: 'Bob', issue: issue('MOB-2', { projectName: 'Mobile' }), timeSpentSeconds: 900 }),
];

describe('pivotToCsv', () => {
  it('single level, decimal', () => {
    const p = buildPivot(data, { rowsBy: 'person', subRowsBy: 'none', colsBy: 'project' });
    expect(pivotToCsv(p, 'decimal')).toEqual([
      ['User', 'Website (WEB)', 'Mobile (MOB)', 'Total'],
      ['Ann', 1.5, 0, 1.5],
      ['Bob', 0, 0.25, 0.25],
      ['Total', 1.5, 0.25, 1.75],
    ]);
  });

  it('two levels, h m', () => {
    const p = buildPivot(data, { rowsBy: 'project', subRowsBy: 'person', colsBy: 'none' });
    expect(pivotToCsv(p, 'hm')).toEqual([
      ['Project', 'User', 'Total', 'Total'],
      ['Website (WEB)', '', '1h 30m', '1h 30m'],
      ['Website (WEB)', 'Ann', '1h 30m', '1h 30m'],
      ['Mobile (MOB)', '', '15m', '15m'],
      ['Mobile (MOB)', 'Bob', '15m', '15m'],
      ['Total', '', '1h 45m', '1h 45m'],
    ]);
  });
});

describe('timesheetToCsv', () => {
  it('includes children and totals', () => {
    const t = buildTimesheet(data, { range: { startDate: '2026-12-07', endDate: '2026-12-08' }, groupBy: 'person', today: '2026-12-09' });
    expect(timesheetToCsv(t, 'decimal')).toEqual([
      ['User', 'Issue', '2026-12-07', '2026-12-08', 'Total'],
      ['Ann', '', 1.5, 0, 1.5],
      ['Ann', 'WEB-1 Login, "SSO"', 1.5, 0, 1.5],
      ['Bob', '', 0, 0.25, 0.25],
      ['Bob', 'MOB-2 Summary of MOB-2', 0, 0.25, 0.25],
      ['Total', '', 1.5, 0.25, 1.75],
    ]);
  });
});

describe('worklogsToCsv', () => {
  it('lists every worklog with metadata', () => {
    const rows = worklogsToCsv(data, (w) => w.started.slice(11, 16));
    expect(rows[0]).toEqual([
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
    ]);
    expect(rows[1]).toEqual([
      '2026-12-07',
      '09:15',
      'Ann',
      'WEB-1',
      'Login, "SSO"',
      'Website (WEB)',
      'Task',
      'WEB-0 Epic',
      'ui, api',
      'Auth',
      1.5,
      '1h 30m',
      '=cmd',
      data[0].id,
    ]);
    // The comment is neutralised when serialised.
    expect(toCsv(rows)).toContain(",'=cmd,");
  });
});

describe('csvFileName', () => {
  it('builds a safe file name', () => {
    expect(csvFileName('pivot', '2026-12-01', '2026-12-31')).toBe('time-report_pivot_2026-12-01_2026-12-31.csv');
    expect(csvFileName('My View/../x', '2026-12-01', '2026-12-31')).toBe('time-report_my-view-x_2026-12-01_2026-12-31.csv');
  });
});

describe('incompleteNoteRows', () => {
  it('is empty when nothing failed', () => {
    expect(incompleteNoteRows([])).toEqual([]);
  });

  it('names every failed range and is followed by an empty line', () => {
    const rows = incompleteNoteRows([
      { startDate: '2026-11-02', endDate: '2026-11-08' },
      { startDate: '2026-11-30', endDate: '2026-11-30' },
    ]);
    expect(rows).toHaveLength(2);
    expect(String(rows[0][0])).toBe(
      'Incomplete: data for 2 – 8 Nov 2026; 30 Nov 2026 could not be loaded, so it is missing from this file and its totals.',
    );
    expect(toCsv(rows).split('\r\n')[1]).toBe('');
  });
});
