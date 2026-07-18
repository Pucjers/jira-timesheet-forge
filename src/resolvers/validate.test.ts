import { describe, expect, it } from 'vitest';
import { ResolverFailure } from './errors';
import {
  isIsoDate,
  isJiraStarted,
  validateAddWorklog,
  validateDeleteWorklog,
  validateEmpty,
  validateGetWorklogs,
  validatePickIssues,
  validateSearchIssues,
  validateUpdateWorklog,
} from './validate';

function badRequestMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ResolverFailure);
    const err = (e as ResolverFailure).error;
    expect(err.code).toBe('BAD_REQUEST');
    expect(err.retryable).toBe(false);
    return err.message;
  }
  throw new Error('expected a BAD_REQUEST failure');
}

describe('isIsoDate', () => {
  it.each(['2024-02-29', '2023-12-31', '2000-01-01'])('accepts %s', (d) => expect(isIsoDate(d)).toBe(true));
  it.each(['2023-02-29', '2024-13-01', '2024-04-31', '2024-00-10', '2024-1-01', '20240101', '', 20240101, null])(
    'rejects %s',
    (d) => expect(isIsoDate(d)).toBe(false),
  );
});

describe('isJiraStarted', () => {
  it.each(['2024-03-05T23:30:00.000+0200', '2024-03-05T00:00:00.000-0530', '2024-02-29T12:00:59.999+0000'])(
    'accepts %s',
    (s) => expect(isJiraStarted(s)).toBe(true),
  );
  it.each([
    '2024-03-05T23:30:00.000+02:00',
    '2024-03-05T23:30:00+0200',
    '2024-03-05T23:30:00.000Z',
    '2024-03-05 23:30:00.000+0200',
    '2024-02-30T10:00:00.000+0000',
    '2024-03-05T24:00:00.000+0000',
    '2024-03-05T10:60:00.000+0000',
    '2024-03-05T10:00:00.000+1500',
    '',
    1709677800000,
  ])('rejects %s', (s) => expect(isJiraStarted(s)).toBe(false));
});

describe('validateEmpty', () => {
  it('accepts {} and missing payloads', () => {
    expect(validateEmpty({})).toEqual({});
    expect(validateEmpty(undefined)).toEqual({});
  });
  it('rejects non-objects', () => {
    badRequestMessage(() => validateEmpty('x'));
  });
});

describe('validateSearchIssues', () => {
  it('accepts a minimal payload', () => {
    expect(validateSearchIssues({ startDate: '2024-03-01', endDate: '2024-03-07' })).toEqual({
      startDate: '2024-03-01',
      endDate: '2024-03-07',
    });
  });

  it('normalises filters and passes the page token through', () => {
    expect(
      validateSearchIssues({
        startDate: '2024-03-01',
        endDate: '2024-03-07',
        projectKeys: ['abc', 'ABC'],
        accountIds: ['5b10a2844c20165700ede21g'],
        issueKeys: ['abc-1'],
        nextPageToken: 'tok',
        extra: 'ignored',
      }),
    ).toEqual({
      startDate: '2024-03-01',
      endDate: '2024-03-07',
      projectKeys: ['ABC'],
      accountIds: ['5b10a2844c20165700ede21g'],
      issueKeys: ['ABC-1'],
      nextPageToken: 'tok',
    });
  });

  it('drops empty arrays', () => {
    expect(validateSearchIssues({ startDate: '2024-03-01', endDate: '2024-03-01', projectKeys: [] })).toEqual({
      startDate: '2024-03-01',
      endDate: '2024-03-01',
    });
  });

  it.each([
    [{ startDate: '2024-02-30', endDate: '2024-03-01' }, 'startDate'],
    [{ startDate: '2024-03-01' }, 'endDate'],
    [{ startDate: '2024-03-02', endDate: '2024-03-01' }, 'after'],
    [{ startDate: '2024-03-01', endDate: '2024-03-02', projectKeys: 'ABC' }, 'array'],
    [{ startDate: '2024-03-01', endDate: '2024-03-02', projectKeys: [1] }, 'array'],
    [{ startDate: '2024-03-01', endDate: '2024-03-02', projectKeys: ['A B'] }, 'project key'],
    [{ startDate: '2024-03-01', endDate: '2024-03-02', accountIds: ['x"y'] }, 'account ID'],
    [{ startDate: '2024-03-01', endDate: '2024-03-02', issueKeys: ['ABC'] }, 'issue key'],
    [{ startDate: '2024-03-01', endDate: '2024-03-02', nextPageToken: 5 }, 'nextPageToken'],
  ])('rejects %j', (payload, fragment) => {
    expect(badRequestMessage(() => validateSearchIssues(payload))).toContain(fragment);
  });
});

describe('validateGetWorklogs', () => {
  const base = { issueKeys: ['ABC-1', 'abc-2'], startedAfter: 1709251200000, startedBefore: 1709856000000 };

  it('accepts a valid payload and normalises keys and filters', () => {
    expect(validateGetWorklogs({ ...base, accountIds: ['a', 'a'], commentContains: '  #Release ' })).toEqual({
      issueKeys: ['ABC-1', 'ABC-2'],
      startedAfter: 1709251200000,
      startedBefore: 1709856000000,
      accountIds: ['a'],
      commentContains: '#Release',
    });
  });

  it('accepts an empty key list', () => {
    expect(validateGetWorklogs({ ...base, issueKeys: [] }).issueKeys).toEqual([]);
  });

  it('accepts 25 keys and rejects 26', () => {
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `ABC-${i + 1}`);
    expect(validateGetWorklogs({ ...base, issueKeys: keys(25) }).issueKeys).toHaveLength(25);
    expect(badRequestMessage(() => validateGetWorklogs({ ...base, issueKeys: keys(26) }))).toContain('at most 25');
  });

  it.each([
    [{ ...base, issueKeys: undefined }, 'issueKeys'],
    [{ ...base, issueKeys: ['ABC-1', '../x'] }, 'issue key'],
    [{ ...base, startedAfter: Number.NaN }, 'startedAfter'],
    [{ ...base, startedBefore: Infinity }, 'startedBefore'],
    [{ ...base, startedAfter: '1709251200000' }, 'startedAfter'],
    [{ ...base, startedAfter: base.startedBefore + 1 }, 'after'],
    [{ ...base, commentContains: 'x'.repeat(1001) }, 'commentContains'],
  ])('rejects %j', (payload, fragment) => {
    expect(badRequestMessage(() => validateGetWorklogs(payload))).toContain(fragment);
  });
});

describe('validatePickIssues', () => {
  it('trims the query', () => {
    expect(validatePickIssues({ query: '  login bug ', projectKeys: ['abc'] })).toEqual({
      query: 'login bug',
      projectKeys: ['ABC'],
    });
  });

  it('caps the query length', () => {
    expect(badRequestMessage(() => validatePickIssues({ query: 'x'.repeat(201) }))).toContain('query');
  });

  it('requires a string query', () => {
    badRequestMessage(() => validatePickIssues({}));
  });
});

describe('validateAddWorklog / validateUpdateWorklog / validateDeleteWorklog', () => {
  const add = { issueKey: 'abc-12', started: '2024-03-05T09:30:00.000+0200', timeSpentSeconds: 3600, comment: 'Hi' };

  it('accepts a valid add payload', () => {
    expect(validateAddWorklog(add)).toEqual({ ...add, issueKey: 'ABC-12' });
  });

  it('treats a null comment as absent', () => {
    expect(validateAddWorklog({ ...add, comment: null })).not.toHaveProperty('comment');
  });

  it.each([60, 86400])('accepts timeSpentSeconds %i', (s) => {
    expect(validateAddWorklog({ ...add, timeSpentSeconds: s }).timeSpentSeconds).toBe(s);
  });

  it.each([59, 86401, 90.5, Number.NaN, '3600'])('rejects timeSpentSeconds %s', (s) => {
    expect(badRequestMessage(() => validateAddWorklog({ ...add, timeSpentSeconds: s }))).toContain('timeSpentSeconds');
  });

  it.each([
    [{ ...add, issueKey: 'ABC' }, 'issueKey'],
    [{ ...add, issueKey: '1BC-1' }, 'issueKey'],
    [{ ...add, started: '2024-03-05T09:30:00Z' }, 'started'],
    [{ ...add, comment: 'x'.repeat(10_001) }, 'comment'],
    [{ ...add, comment: 7 }, 'comment'],
  ])('rejects %j', (payload, fragment) => {
    expect(badRequestMessage(() => validateAddWorklog(payload))).toContain(fragment);
  });

  it('accepts a 10 000 character comment', () => {
    expect(validateAddWorklog({ ...add, comment: 'x'.repeat(10_000) }).comment).toHaveLength(10_000);
  });

  it('update requires a numeric worklogId', () => {
    expect(validateUpdateWorklog({ ...add, worklogId: '10001' }).worklogId).toBe('10001');
    expect(badRequestMessage(() => validateUpdateWorklog({ ...add, worklogId: 'abc' }))).toContain('worklogId');
    expect(badRequestMessage(() => validateUpdateWorklog({ ...add, worklogId: 10001 }))).toContain('worklogId');
  });

  it('update accepts a duration longer than 24 hours (an unchanged long worklog), up to 7 days', () => {
    expect(validateUpdateWorklog({ ...add, worklogId: '1', timeSpentSeconds: 40 * 3600 }).timeSpentSeconds).toBe(40 * 3600);
    expect(validateUpdateWorklog({ ...add, worklogId: '1', timeSpentSeconds: 7 * 86400 }).timeSpentSeconds).toBe(7 * 86400);
    expect(badRequestMessage(() => validateUpdateWorklog({ ...add, worklogId: '1', timeSpentSeconds: 7 * 86400 + 1 }))).toContain(
      'timeSpentSeconds',
    );
    expect(badRequestMessage(() => validateAddWorklog({ ...add, timeSpentSeconds: 40 * 3600 }))).toContain('24 hours');
  });

  it('update keeps an absent comment absent (so the backend leaves the comment alone)', () => {
    const { comment: _c, ...rest } = add;
    void _c;
    expect(validateUpdateWorklog({ ...rest, worklogId: '1' })).not.toHaveProperty('comment');
  });

  it('delete requires issueKey and worklogId', () => {
    expect(validateDeleteWorklog({ issueKey: 'abc-1', worklogId: '5' })).toEqual({ issueKey: 'ABC-1', worklogId: '5' });
    badRequestMessage(() => validateDeleteWorklog({ issueKey: 'abc-1' }));
    badRequestMessage(() => validateDeleteWorklog({ worklogId: '5' }));
  });
});
