import { describe, expect, it } from 'vitest';
import { enrichWorklog, matchesFilters, parseIssueKeys, savedChangeHiddenReason, unknownIssue } from './filters';
import { issue, raw } from './testing';
import type { ScopeFilters } from '../types';

const none: ScopeFilters = { projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' };

describe('parseIssueKeys', () => {
  it('splits, uppercases, dedupes and keeps order', () => {
    expect(parseIssueKeys('abc-1, ABC-2;abc-3  x')).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'X']);
    expect(parseIssueKeys('abc-1 ABC-1\nabc-1')).toEqual(['ABC-1']);
    expect(parseIssueKeys('  ')).toEqual([]);
    expect(parseIssueKeys('')).toEqual([]);
  });
});

describe('matchesFilters', () => {
  const i = issue('WEB-7');
  const w = raw({ issueKey: 'WEB-7', started: '2024-01-01T10:00:00.000+0000', authorAccountId: 'u1', comment: 'Code Review with team' });

  it('empty filters pass', () => {
    expect(matchesFilters(w, i, none)).toBe(true);
  });

  it('project key', () => {
    expect(matchesFilters(w, i, { ...none, projectKeys: ['WEB'] })).toBe(true);
    expect(matchesFilters(w, i, { ...none, projectKeys: ['web'] })).toBe(true);
    expect(matchesFilters(w, i, { ...none, projectKeys: ['MOB'] })).toBe(false);
  });

  it('author', () => {
    expect(matchesFilters(w, i, { ...none, accountIds: ['u2', 'u1'] })).toBe(true);
    expect(matchesFilters(w, i, { ...none, accountIds: ['u2'] })).toBe(false);
  });

  it('issue key, case-insensitive', () => {
    expect(matchesFilters(w, i, { ...none, issueKeys: ['web-7'] })).toBe(true);
    expect(matchesFilters(w, i, { ...none, issueKeys: ['WEB-70'] })).toBe(false);
  });

  it('comment substring, case-insensitive and trimmed', () => {
    expect(matchesFilters(w, i, { ...none, commentContains: '  review ' })).toBe(true);
    expect(matchesFilters(w, i, { ...none, commentContains: 'deploy' })).toBe(false);
    expect(matchesFilters(w, i, { ...none, commentContains: '   ' })).toBe(true);
  });

  it('all filters combine with AND', () => {
    expect(matchesFilters(w, i, { projectKeys: ['WEB'], accountIds: ['u1'], issueKeys: ['WEB-7'], commentContains: 'code' })).toBe(true);
    expect(matchesFilters(w, i, { projectKeys: ['WEB'], accountIds: ['u9'], issueKeys: ['WEB-7'], commentContains: 'code' })).toBe(false);
  });
});

describe('enrichWorklog / unknownIssue', () => {
  it('computes the day in the viewer zone', () => {
    const i = issue('WEB-1');
    const w = raw({ issueKey: 'WEB-1', started: '2024-03-05T22:30:00.000+0000' });
    expect(enrichWorklog(w, i, 'Europe/Kyiv').day).toBe('2024-03-06');
    expect(enrichWorklog(w, i, 'UTC').day).toBe('2024-03-05');
    expect(enrichWorklog(w, i, 'UTC').issue).toBe(i);
  });

  it('builds placeholder metadata', () => {
    const u = unknownIssue('ZZ-9');
    expect(u.key).toBe('ZZ-9');
    expect(u.projectKey).toBe('ZZ');
    expect(u.labels).toEqual([]);
    expect(u.parentKey).toBeNull();
  });
});

describe('savedChangeHiddenReason', () => {
  const range = { startDate: '2026-12-07', endDate: '2026-12-13' };
  const tz = 'Europe/Kyiv';
  const w = raw({ issueKey: 'API-12', started: '2026-12-08T10:00:00.000+0200', authorAccountId: 'me', comment: 'Fixing tests' });
  const upsert = { kind: 'upsert' as const, worklog: w, issue: issue('API-12') };

  it('is null when the saved worklog shows up in the report', () => {
    expect(savedChangeHiddenReason(upsert, range, none, tz)).toBeNull();
    expect(savedChangeHiddenReason(upsert, range, { ...none, projectKeys: ['API'] }, tz)).toBeNull();
  });

  it("explains a worklog outside the period ('range' wins)", () => {
    const later = { ...upsert, worklog: { ...w, started: '2026-12-14T09:00:00.000+0200' } };
    expect(savedChangeHiddenReason(later, range, { ...none, projectKeys: ['WEB'] }, tz)).toBe('range');
  });

  it('explains a worklog that the project, user, issue or comment filter drops', () => {
    expect(savedChangeHiddenReason(upsert, range, { ...none, projectKeys: ['WEB'] }, tz)).toBe('filters');
    expect(savedChangeHiddenReason(upsert, range, { ...none, accountIds: ['bob'] }, tz)).toBe('filters');
    expect(savedChangeHiddenReason(upsert, range, { ...none, issueKeys: ['API-1'] }, tz)).toBe('filters');
    expect(savedChangeHiddenReason(upsert, range, { ...none, commentContains: 'review' }, tz)).toBe('filters');
  });

  it('is null for deletes', () => {
    expect(savedChangeHiddenReason({ kind: 'delete', worklogId: '1', issueKey: 'API-12' }, range, { ...none, projectKeys: ['WEB'] }, tz)).toBeNull();
  });
});
