import { describe, expect, it } from 'vitest';
import { buildProjectFilterJql, buildWorklogSearchJql, jqlString } from './jql';

describe('jqlString', () => {
  it('quotes values', () => {
    expect(jqlString('ABC')).toBe('"ABC"');
  });

  it('escapes quotes and backslashes', () => {
    expect(jqlString('a"b\\c')).toBe('"a\\"b\\\\c"');
  });

  it('drops control characters', () => {
    expect(jqlString('a\nb\tc')).toBe('"abc"');
  });
});

describe('buildWorklogSearchJql', () => {
  it('builds the date range only when no filters are given', () => {
    expect(buildWorklogSearchJql({ startDate: '2024-03-01', endDate: '2024-03-07' })).toBe(
      'worklogDate >= "2024-03-01" AND worklogDate <= "2024-03-07" ORDER BY key ASC',
    );
  });

  it('adds project, author and issue clauses', () => {
    expect(
      buildWorklogSearchJql({
        startDate: '2024-03-01',
        endDate: '2024-03-31',
        projectKeys: ['ABC', 'DEF'],
        accountIds: ['557058:f58131cb-b67d-43c7-b30d-6b58d40bd077'],
        issueKeys: ['ABC-1'],
      }),
    ).toBe(
      'worklogDate >= "2024-03-01" AND worklogDate <= "2024-03-31"' +
        ' AND project in ("ABC", "DEF")' +
        ' AND worklogAuthor in ("557058:f58131cb-b67d-43c7-b30d-6b58d40bd077")' +
        ' AND issueKey in ("ABC-1")' +
        ' ORDER BY key ASC',
    );
  });

  it('skips empty arrays and dedupes values', () => {
    expect(
      buildWorklogSearchJql({ startDate: '2024-01-01', endDate: '2024-01-01', projectKeys: [], issueKeys: ['A-1', 'A-1'] }),
    ).toBe('worklogDate >= "2024-01-01" AND worklogDate <= "2024-01-01" AND issueKey in ("A-1") ORDER BY key ASC');
  });

  it('escapes hostile values instead of injecting JQL', () => {
    const jql = buildWorklogSearchJql({ startDate: '2024-01-01', endDate: '2024-01-02', projectKeys: ['X") OR (1=1'] });
    expect(jql).toContain('project in ("X\\") OR (1=1")');
  });
});

describe('buildProjectFilterJql', () => {
  it('returns undefined without projects', () => {
    expect(buildProjectFilterJql(undefined)).toBeUndefined();
    expect(buildProjectFilterJql([])).toBeUndefined();
  });

  it('builds a project in (...) clause', () => {
    expect(buildProjectFilterJql(['ABC', 'XYZ'])).toBe('project in ("ABC", "XYZ")');
  });
});
