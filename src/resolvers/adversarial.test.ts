// Adversarial tests written during the backend review. They target failure
// modes that produce wrong data, security holes or bad failure behaviour:
// error classification, consent handling, retries of writes, deadlines,
// payload validation, ownership checks and ADF edge cases.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NeedsAuthenticationError, route } from '@forge/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolverResult } from '../shared/contract';
import { FakeClock, FakeJira } from '../test/fakeJira';
import { adfToText, textToAdf } from './adf';
import { isConsentRequiredError, mapJiraError, ResolverFailure } from './errors';
import { handlers } from './handlers';
import {
  Deadline,
  INVOCATION_BUDGET_MS,
  jiraRequest,
  MAX_ATTEMPTS,
  MAX_BACKOFF_MS,
  setClock,
  setTransport,
} from './jira';
import { buildWorklogSearchJql } from './jql';
import { mapPicks } from './mapping';
import { validateAddWorklog, validateGetWorklogs, validateSearchIssues } from './validate';

let jira: FakeJira;
let clock: FakeClock;

beforeEach(() => {
  jira = new FakeJira();
  clock = new FakeClock();
  setTransport(jira.transport);
  setClock(clock);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  setTransport(null);
  setClock(null);
  vi.restoreAllMocks();
});

function data<T>(r: ResolverResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.message}`);
  return r.data;
}

function error<T>(r: ResolverResult<T>) {
  if (r.ok) throw new Error('expected an error envelope');
  return r.error;
}

async function failureOf(p: Promise<unknown>): Promise<ResolverFailure> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ResolverFailure);
    return e as ResolverFailure;
  }
  throw new Error('expected the request to fail');
}

const body = (errorMessages: string[], errors: Record<string, string> = {}) => JSON.stringify({ errorMessages, errors });

const rawIssue = (key: string, id = `id-${key}`) => ({
  id,
  key,
  fields: {
    summary: `Summary of ${key}`,
    project: { key: key.split('-')[0], name: 'Alpha' },
    status: { name: 'To Do', statusCategory: { key: 'new' } },
    issuetype: { name: 'Task' },
    labels: [],
    components: [],
  },
});

const rawWorklog = (id: string, accountId: string, extra: Record<string, unknown> = {}) => ({
  id,
  author: { accountId, displayName: accountId },
  started: '2024-03-05T10:00:00.000+0200',
  timeSpentSeconds: 3600,
  ...extra,
});

const ME = { accountId: 'me', displayName: 'Me', timeZone: 'Europe/Kyiv' };

// ---------------------------------------------------------------------------
// Error classification against realistic Jira bodies
// ---------------------------------------------------------------------------

describe('mapJiraError with realistic Jira bodies', () => {
  it('a permission message under errors.timeLogging is PERMISSION_DENIED, not TIME_TRACKING_DISABLED', () => {
    const e = mapJiraError(
      400,
      '{"errorMessages":[],"errors":{"timeLogging":"You do not have the permission to associate a worklog to this issue."}}',
      'log time on this issue',
    );
    expect(e.code).toBe('PERMISSION_DENIED');
    expect(e.retryable).toBe(false);
    expect(e.details).toEqual(['timeLogging: You do not have the permission to associate a worklog to this issue.']);
  });

  it.each([
    body([], { timeLogging: 'Time Tracking is disabled.' }),
    body(['Time Tracking is not enabled']),
    body(['Can not log work when time tracking is disabled.']),
    body(['Time-tracking is turned off for this site.']),
  ])('time tracking disabled wording -> TIME_TRACKING_DISABLED: %s', (text) => {
    expect(mapJiraError(400, text, 'log time on this issue').code).toBe('TIME_TRACKING_DISABLED');
  });

  it('a timeLogging field error with unrelated wording is VALIDATION with the readable text', () => {
    const e = mapJiraError(400, body([], { timeLogging: 'Worklog must not be null.' }), 'log time on this issue');
    expect(e.code).toBe('VALIDATION');
    expect(e.message).toBe('Jira rejected the request to log time on this issue: Worklog must not be null.');
  });

  it('search JQL without worklog fields (time tracking off) -> TIME_TRACKING_DISABLED', () => {
    const e = mapJiraError(
      400,
      body(["Field 'worklogDate' does not exist or you do not have permission to view it."]),
      'search issues',
    );
    expect(e.code).toBe('TIME_TRACKING_DISABLED');
  });

  it.each([
    body(['Issue is not editable']),
    body(["You can't log work because the issue is closed."]),
    body(['The workflow does not allow editing this issue.']),
  ])('non-editable issue wording -> ISSUE_NOT_EDITABLE: %s', (text) => {
    expect(mapJiraError(400, text, 'edit this worklog').code).toBe('ISSUE_NOT_EDITABLE');
  });

  it.each([
    [body(["The value 'CLOSED' does not exist for the field 'project'."])],
    [body(["An issue with key 'WORKFLOW-1' does not exist for field 'issueKey'."])],
    [body(["The value 'closed' does not exist for the field 'project'."])],
    [body(["Error in the JQL Query: Expecting ')' but got 'closed'."])],
  ])('a quoted value that contains "closed"/"workflow" is not ISSUE_NOT_EDITABLE: %s', (text) => {
    const e = mapJiraError(400, text, 'search issues');
    expect(e.code).toBe('VALIDATION');
    expect(e.message.startsWith('Jira rejected the request to search issues: ')).toBe(true);
  });

  it('an unknown filter value with "or you do not have permission" is VALIDATION on 400', () => {
    const e = mapJiraError(
      400,
      body(["The value 'XYZ' does not exist for the field 'project' or you do not have permission to view it."]),
      'search issues',
    );
    expect(e.code).toBe('VALIDATION');
    expect(e.message).toContain("The value 'XYZ' does not exist");
  });

  it('the same wording on 403 stays PERMISSION_DENIED', () => {
    expect(mapJiraError(403, body(["Project 'XYZ' does not exist or you do not have permission."]), 'search issues').code).toBe(
      'PERMISSION_DENIED',
    );
  });

  it('401 "scope does not match" is PERMISSION_DENIED with an admin hint; a plain 401 is UNAUTHENTICATED', () => {
    const scope = mapJiraError(401, '{"code":401,"message":"Unauthorized; scope does not match"}', 'log time on this issue');
    expect(scope).toMatchObject({ code: 'PERMISSION_DENIED', retryable: false, status: 401 });
    expect(scope.message).toContain('Ask a Jira admin to update the app');
    expect(mapJiraError(401, '{"code":401,"message":"Unauthorized"}', 'load projects').code).toBe('UNAUTHENTICATED');
  });

  it('never puts JSON or HTML of the body into message, and clips details', () => {
    const long = 'x'.repeat(5000);
    const e = mapJiraError(500, `<html><script>alert(1)</script><p>${long}</p></html>`, 'load worklogs');
    expect(e.message).not.toContain('<');
    expect(e.message).not.toContain('alert');
    expect(e.details?.[0].length).toBeLessThanOrEqual(300);
    const v = mapJiraError(400, JSON.stringify({ errorMessages: [long] }), 'search issues');
    expect(v.message.length).toBeLessThan(500);
    expect(v.message).not.toContain('{');
  });
});

describe('isConsentRequiredError', () => {
  it('recognises Forge NeedsAuthenticationError and nothing else', () => {
    expect(isConsentRequiredError(new NeedsAuthenticationError('Authentication Required', 'svc'))).toBe(true);
    expect(isConsentRequiredError(new Error('NEEDS_AUTHENTICATION_ERR'))).toBe(false);
    expect(isConsentRequiredError(null)).toBe(false);
    expect(isConsentRequiredError('NEEDS_AUTHENTICATION_ERR')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// jiraRequest: consent, writes, deadline
// ---------------------------------------------------------------------------

describe('jiraRequest failure behaviour', () => {
  const deadline = () => new Deadline();
  const post = (idempotent?: boolean) =>
    jiraRequest({
      method: 'POST',
      path: route`/rest/api/3/issue/ABC-1/worklog`,
      body: { timeSpentSeconds: 60 },
      operation: 'log time on this issue',
      deadline: deadline(),
      ...(idempotent === undefined ? {} : { idempotent }),
    });

  it('lets NeedsAuthenticationError through unchanged so Forge can show the consent screen', async () => {
    const consent = new NeedsAuthenticationError('Authentication Required', 'atlassian-token-service-key');
    setTransport(async () => {
      throw consent;
    });
    await expect(
      jiraRequest({ method: 'GET', path: route`/rest/api/3/myself`, operation: 'x', deadline: deadline() }),
    ).rejects.toBe(consent);
  });

  it('does not retry a create on 503 and reports it as non-retryable with an unknown outcome', async () => {
    jira.on('POST', /worklog/, { status: 503 });
    const f = await failureOf(post());
    expect(jira.requests).toHaveLength(1);
    expect(f.error).toMatchObject({ code: 'JIRA_ERROR', retryable: false, status: 503 });
    expect(f.error.message).toContain('could not confirm');
  });

  it('does not invite a retry of a create after a 500', async () => {
    jira.on('POST', /worklog/, { status: 500, body: '<html>oops</html>' });
    const f = await failureOf(post());
    expect(f.error.retryable).toBe(false);
  });

  it('a create whose transport fails is not retryable', async () => {
    setTransport(async () => {
      throw new TypeError('socket hang up');
    });
    const f = await failureOf(post());
    expect(f.error).toMatchObject({ code: 'JIRA_ERROR', retryable: false });
  });

  it('a create is still retried on 429 (Jira did not process it)', async () => {
    jira.on('POST', /worklog/, { status: 429 }, { status: 201, body: { id: '1' } });
    await expect(post()).resolves.toEqual({ id: '1' });
    expect(jira.requests).toHaveLength(2);
  });

  it('a read-only POST marked idempotent is retried on 503', async () => {
    jira.on('POST', /worklog/, { status: 503 }, { body: { ok: 1 } });
    await expect(post(true)).resolves.toEqual({ ok: 1 });
  });

  it.each(['PUT', 'DELETE'] as const)('%s is retried on 503', async (method) => {
    jira.on(method, /worklog/, { status: 503 }, { status: 204 });
    await expect(
      jiraRequest({ method, path: route`/rest/api/3/issue/ABC-1/worklog/1`, operation: 'x', deadline: deadline() }),
    ).resolves.toBeUndefined();
    expect(jira.requests).toHaveLength(2);
  });

  it('a success body that cannot be read becomes a retryable JIRA_ERROR for reads', async () => {
    setTransport(async () => ({
      status: 200,
      headers: { get: () => null },
      text: async () => {
        throw new Error('aborted');
      },
    }));
    const f = await failureOf(
      jiraRequest({ method: 'GET', path: route`/rest/api/3/myself`, operation: 'x', deadline: deadline() }),
    );
    expect(f.error).toMatchObject({ code: 'JIRA_ERROR', retryable: true });
  });

  it('does not sleep for a retry that would leave no time for the request itself', async () => {
    jira.on('GET', /myself/, { status: 429 });
    const f = await failureOf(
      jiraRequest({ method: 'GET', path: route`/rest/api/3/myself`, operation: 'x', deadline: new Deadline(1400) }),
    );
    expect(f.error).toMatchObject({ code: 'DEADLINE', retryable: true });
    expect(clock.sleeps).toEqual([]);
  });

  it('persistent 429 with long Retry-After and maximum jitter never sleeps past the budget', async () => {
    clock.random = () => 0.999;
    jira.on('GET', /myself/, { status: 429, headers: { 'Retry-After': '120' } });
    const start = clock.now();
    const f = await failureOf(
      jiraRequest({ method: 'GET', path: route`/rest/api/3/myself`, operation: 'x', deadline: new Deadline() }),
    );
    expect(['DEADLINE', 'RATE_LIMITED']).toContain(f.error.code);
    expect(f.error.retryable).toBe(true);
    expect(Math.max(...clock.sleeps)).toBeLessThanOrEqual(MAX_BACKOFF_MS + 300);
    expect(clock.now() - start).toBeLessThan(INVOCATION_BUDGET_MS);
    expect(jira.requests.length).toBeLessThanOrEqual(MAX_ATTEMPTS);
  });
});

// ---------------------------------------------------------------------------
// Resolver envelope and consent
// ---------------------------------------------------------------------------

describe('resolver envelope', () => {
  it('rethrows the consent error out of the resolver instead of wrapping it', async () => {
    const consent = new NeedsAuthenticationError('Authentication Required', 'atlassian-token-service-key');
    setTransport(async () => {
      throw consent;
    });
    await expect(handlers.getMyself({})).rejects.toBe(consent);
    await expect(handlers.getWorklogs({ issueKeys: ['A-1'], startedAfter: 0, startedBefore: 1 })).rejects.toBe(consent);
  });

  it.each([
    ['getMyself', 'nope'],
    ['searchIssues', ['2024-01-01']],
    ['getWorklogs', 42],
    ['addWorklog', null],
    ['deleteWorklog', undefined],
  ] as const)('%s returns an envelope for a junk payload %j', async (name, payload) => {
    const handler = handlers[name] as (p: unknown) => Promise<ResolverResult<unknown>>;
    const r = await handler(payload);
    expect(r.ok === true || r.error.code === 'BAD_REQUEST').toBe(true);
  });
});

// ---------------------------------------------------------------------------
// JQL safety
// ---------------------------------------------------------------------------

describe('JQL safety', () => {
  it.each([
    { issueKeys: ['ABC-1") OR project = SECRET OR key in ("X-1'] },
    { accountIds: ['abc" OR worklogAuthor is not EMPTY OR "'] },
    { projectKeys: ['ABC OR 1=1'] },
    { issueKeys: [42] },
  ])('rejects injection attempts with BAD_REQUEST before calling Jira: %j', async (extra) => {
    const e = error(await handlers.searchIssues({ startDate: '2024-03-01', endDate: '2024-03-31', ...extra }));
    expect(e.code).toBe('BAD_REQUEST');
    expect(jira.requests).toHaveLength(0);
  });

  it('empty filter arrays never produce "in ()"', () => {
    const p = validateSearchIssues({ startDate: '2024-03-01', endDate: '2024-03-31', projectKeys: [], accountIds: [], issueKeys: [] });
    const jql = buildWorklogSearchJql(p);
    expect(jql).not.toContain('()');
    expect(jql).toBe('worklogDate >= "2024-03-01" AND worklogDate <= "2024-03-31" ORDER BY key ASC');
  });

  it('quotes every value even if the builder is called directly with hostile input', () => {
    const jql = buildWorklogSearchJql({ startDate: '2024-03-01', endDate: '2024-03-31', accountIds: ['a"b\\c'] });
    expect(jql).toContain('worklogAuthor in ("a\\"b\\\\c")');
  });

  it('searchIssues retries a 503 and passes the token through', async () => {
    jira.on('POST', /search\/jql/, { status: 503 }, { body: { issues: [], isLast: true } });
    const res = data(await handlers.searchIssues({ startDate: '2024-03-01', endDate: '2024-03-31', nextPageToken: 'tok' }));
    expect(res.nextPageToken).toBeNull();
    expect(jira.requests).toHaveLength(2);
    expect((jira.requests[1].body as { nextPageToken: string }).nextPageToken).toBe('tok');
  });
});

// ---------------------------------------------------------------------------
// getWorklogs
// ---------------------------------------------------------------------------

describe('getWorklogs pagination and window', () => {
  it('follows startAt/total over three pages with the window as epoch ms', async () => {
    const pages = [
      { startAt: 0, total: 5, worklogs: [rawWorklog('1', 'a'), rawWorklog('2', 'a')] },
      { startAt: 2, total: 5, worklogs: [rawWorklog('3', 'a'), rawWorklog('4', 'a')] },
      { startAt: 4, total: 5, worklogs: [rawWorklog('5', 'a')] },
    ];
    jira.on('GET', /\/issue\/ABC-1\/worklog\?/, ...pages.map((b) => ({ body: b })));
    const res = data(
      await handlers.getWorklogs({ issueKeys: ['abc-1'], startedAfter: 1709251199999.4, startedBefore: 1711929600000.2 }),
    );
    expect(res.worklogs.map((w) => w.id)).toEqual(['1', '2', '3', '4', '5']);
    const starts = jira.paths().map((p) => new URL(p, 'https://x').searchParams);
    expect(starts.map((s) => s.get('startAt'))).toEqual(['0', '2', '4']);
    expect(starts[0].get('startedAfter')).toBe('1709251199999');
    expect(starts[0].get('startedBefore')).toBe('1711929600001');
  });

  it('a Jira that ignores startAt cannot loop forever: the deadline stops it with retryable DEADLINE', async () => {
    jira.on('GET', /worklog\?/, () => {
      clock.advance(1500);
      return { body: { startAt: 0, total: 1_000_000, worklogs: [rawWorklog('1', 'a')] } };
    });
    const e = error(await handlers.getWorklogs({ issueKeys: ['ABC-1'], startedAfter: 0, startedBefore: 1 }));
    expect(e).toMatchObject({ code: 'DEADLINE', retryable: true });
  });

  it('skips a 404 issue but still returns the others', async () => {
    jira.on('GET', /ABC-1\/worklog/, { status: 404, body: { errorMessages: ['Issue does not exist'] } });
    jira.on('GET', /ABC-2\/worklog/, { body: { startAt: 0, total: 1, worklogs: [rawWorklog('9', 'a')] } });
    const res = data(await handlers.getWorklogs({ issueKeys: ['ABC-1', 'ABC-2'], startedAfter: 0, startedBefore: 1 }));
    expect(res.worklogs.map((w) => [w.id, w.issueKey])).toEqual([['9', 'ABC-2']]);
  });

  it('a hostile ADF date node does not fail the whole call', async () => {
    const comment = {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Due ' }, { type: 'date', attrs: { timestamp: '1e20' } }] }],
    };
    jira.on('GET', /worklog\?/, { body: { startAt: 0, total: 1, worklogs: [rawWorklog('1', 'a', { comment })] } });
    const res = data(await handlers.getWorklogs({ issueKeys: ['ABC-1'], startedAfter: 0, startedBefore: 1 }));
    expect(res.worklogs[0].comment).toBe('Due');
  });

  it.each([
    { issueKeys: Array.from({ length: 26 }, (_, i) => `A-${i + 1}`), startedAfter: 0, startedBefore: 1 },
    { issueKeys: ['A-1'], startedAfter: '0', startedBefore: 1 },
    { issueKeys: ['A-1'], startedAfter: Number.NaN, startedBefore: 1 },
    { issueKeys: ['A-1'], startedAfter: 0, startedBefore: Number.POSITIVE_INFINITY },
    { issueKeys: ['A-1'], startedAfter: 2, startedBefore: 1 },
    { issueKeys: 'A-1', startedAfter: 0, startedBefore: 1 },
    { issueKeys: ['A-1/../../myself'], startedAfter: 0, startedBefore: 1 },
    JSON.parse('{"__proto__":{"issueKeys":["A-1"]},"startedAfter":0,"startedBefore":1}'),
  ])('rejects a bad payload with BAD_REQUEST: %j', (payload) => {
    expect(() => validateGetWorklogs(payload)).toThrow(ResolverFailure);
  });

  it('accepts 25 keys (with duplicates collapsed)', () => {
    const keys = [...Array.from({ length: 24 }, (_, i) => `a-${i + 1}`), 'A-1'];
    expect(validateGetWorklogs({ issueKeys: keys, startedAfter: 0, startedBefore: 1 }).issueKeys).toHaveLength(24);
  });
});

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

describe('write resolvers', () => {
  const add = { issueKey: 'ABC-1', started: '2024-03-05T09:30:00.000+0200', timeSpentSeconds: 1800 };
  const upd = { ...add, worklogId: '77' };

  it('addWorklog maps the timeLogging permission body to PERMISSION_DENIED', async () => {
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1') });
    jira.on('POST', /worklog/, {
      status: 400,
      body: { errorMessages: [], errors: { timeLogging: 'You do not have the permission to associate a worklog to this issue.' } },
    });
    expect(error(await handlers.addWorklog(add)).code).toBe('PERMISSION_DENIED');
  });

  it('addWorklog posts exactly once on 503 and does not invite a retry', async () => {
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1') });
    jira.on('POST', /worklog/, { status: 503 });
    const e = error(await handlers.addWorklog(add));
    expect(e.retryable).toBe(false);
    expect(jira.paths('POST')).toHaveLength(1);
  });

  it('addWorklog with a 2xx but empty answer does not return a worklog without an id', async () => {
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1') });
    jira.on('POST', /worklog/, { status: 201 });
    const e = error(await handlers.addWorklog(add));
    expect(e).toMatchObject({ code: 'JIRA_ERROR', retryable: false });
  });

  it('updateWorklog refuses a worklog that belongs to a different issue than the payload names', async () => {
    jira.on('GET', /issue\/ABC-1\/worklog\/77$/, { body: rawWorklog('77', 'me', { issueId: '999' }) });
    jira.on('GET', /myself/, { body: ME });
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1', '100') });
    const e = error(await handlers.updateWorklog(upd));
    expect(e.code).toBe('NOT_FOUND');
    expect(jira.paths('PUT')).toEqual([]);
  });

  it('updateWorklog accepts a numeric issueId equal to the issue id', async () => {
    jira.on('GET', /issue\/ABC-1\/worklog\/77$/, { body: rawWorklog('77', 'me', { issueId: 100 }) });
    jira.on('GET', /myself/, { body: ME });
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1', '100') });
    jira.on('PUT', /worklog\/77/, { body: rawWorklog('77', 'me') });
    expect(data(await handlers.updateWorklog(upd)).worklog.id).toBe('77');
  });

  it.each([
    ['author without accountId', { id: '77', author: {} }, ME],
    ['no author at all', { id: '77' }, ME],
    ['both ids empty', { id: '77', author: { accountId: '' } }, { ...ME, accountId: '' }],
    ['ids differing only by case', { id: '77', author: { accountId: 'ME' } }, ME],
  ])('ownership cannot be bypassed: %s', async (_label, worklog, me) => {
    jira.on('GET', /worklog\/77$/, { body: worklog });
    jira.on('GET', /myself/, { body: me });
    jira.on('PUT', /worklog\/77/, { body: rawWorklog('77', 'me') });
    jira.on('DELETE', /worklog\/77/, { status: 204 });
    expect(error(await handlers.updateWorklog(upd)).code).toBe('NOT_OWN_WORKLOG');
    expect(error(await handlers.deleteWorklog({ issueKey: 'ABC-1', worklogId: '77' })).code).toBe('NOT_OWN_WORKLOG');
    expect(jira.paths('PUT')).toEqual([]);
    expect(jira.paths('DELETE')).toEqual([]);
  });

  it('deleteWorklog reads the worklog under the same issue key it deletes', async () => {
    jira.on('GET', /worklog\/77$/, { body: rawWorklog('77', 'me') });
    jira.on('GET', /myself/, { body: ME });
    jira.on('DELETE', /worklog\/77/, { status: 204 });
    data(await handlers.deleteWorklog({ issueKey: 'abc-1', worklogId: '77' }));
    const get = jira.paths('GET').find((p) => p.includes('/worklog/77'))!;
    expect(get).toBe('/rest/api/3/issue/ABC-1/worklog/77');
    expect(jira.paths('DELETE')).toEqual(['/rest/api/3/issue/ABC-1/worklog/77?adjustEstimate=auto']);
  });

  it('deleteWorklog does not delete when /myself fails', async () => {
    jira.on('GET', /worklog\/77$/, { body: rawWorklog('77', 'me') });
    jira.on('GET', /myself/, { status: 401 });
    expect(error(await handlers.deleteWorklog({ issueKey: 'ABC-1', worklogId: '77' })).code).toBe('UNAUTHENTICATED');
    expect(jira.paths('DELETE')).toEqual([]);
  });
});

describe('write payload validation', () => {
  const base = { issueKey: 'ABC-1', started: '2024-03-05T09:30:00.000+0200', timeSpentSeconds: 1800 };

  it.each([
    '2024-03-05T09:30:00.000Z',
    '2024-03-05T09:30:00+0200',
    '2024-03-05T09:30:00.000+02:00',
    '2024-02-30T09:30:00.000+0200',
    '2024-03-05T24:00:00.000+0200',
    '2024-03-05T09:60:00.000+0200',
    '2024-03-05T09:30:00.000+1500',
    '2024-03-05 09:30:00.000+0200',
    ' 2024-03-05T09:30:00.000+0200',
    '2024-03-05T09:30:00.000+0200\n',
  ])('rejects started %j', (started) => {
    expect(() => validateAddWorklog({ ...base, started })).toThrow(ResolverFailure);
  });

  it('accepts a leap day and negative offsets', () => {
    expect(validateAddWorklog({ ...base, started: '2024-02-29T23:59:59.999-0930' }).started).toBe('2024-02-29T23:59:59.999-0930');
  });

  it.each([59, 86_401, 60.5, '3600', Number.NaN, Number.POSITIVE_INFINITY, -60, null])(
    'rejects timeSpentSeconds %j',
    (t) => {
      expect(() => validateAddWorklog({ ...base, timeSpentSeconds: t })).toThrow(ResolverFailure);
    },
  );

  it.each([60, 86_400])('accepts timeSpentSeconds %j', (t) => {
    expect(validateAddWorklog({ ...base, timeSpentSeconds: t }).timeSpentSeconds).toBe(t);
  });

  it('rejects a numeric worklogId and a non-string comment', async () => {
    expect(error(await handlers.deleteWorklog({ issueKey: 'ABC-1', worklogId: 77 })).code).toBe('BAD_REQUEST');
    expect(error(await handlers.addWorklog({ ...base, comment: { type: 'doc' } })).code).toBe('BAD_REQUEST');
    expect(jira.requests).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Issue picker
// ---------------------------------------------------------------------------

describe('pickIssues project limit', () => {
  it('drops history suggestions from other projects when projects are given', async () => {
    jira.on('GET', /picker/, {
      body: {
        sections: [
          { id: 'hs', issues: [{ key: 'SECRET-1', summaryText: 'Other project' }, { key: 'ABC-2', summaryText: 'Mine' }] },
          { id: 'cs', issues: [{ key: 'ABC-3', summaryText: 'Also mine' }] },
        ],
      },
    });
    const picks = data(await handlers.pickIssues({ query: 'x', projectKeys: ['abc'] }));
    expect(picks.map((p) => p.key)).toEqual(['ABC-2', 'ABC-3']);
  });

  it('keeps every project without a limit and handles keys with underscores', () => {
    const raw = { sections: [{ issues: [{ key: 'MY_PROJ-1', summary: '<b>x</b>' }, { key: 'B-2', summary: 'y' }] }] };
    expect(mapPicks(raw).map((p) => p.key)).toEqual(['MY_PROJ-1', 'B-2']);
    expect(mapPicks(raw, ['MY_PROJ'])).toEqual([{ key: 'MY_PROJ-1', summary: 'x' }]);
  });
});

// ---------------------------------------------------------------------------
// ADF
// ---------------------------------------------------------------------------

describe('ADF edge cases', () => {
  const p = (...content: unknown[]) => ({ type: 'paragraph', content });
  const t = (text: string) => ({ type: 'text', text });

  it('renders nested lists one item per line', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [p(t('one')), { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('one.a'))] }] }] },
            { type: 'listItem', content: [p(t('two'))] },
          ],
        },
      ],
    };
    expect(adfToText(doc)).toBe('one\none.a\ntwo');
  });

  it('renders hardBreak, mentions, emoji and inline cards inline', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        p(
          t('Hi '),
          { type: 'mention', attrs: { id: 'x', text: '@Ann' } },
          { type: 'hardBreak' },
          { type: 'emoji', attrs: { shortName: ':smile:' } },
          t(' see '),
          { type: 'inlineCard', attrs: { url: 'https://example.com' } },
        ),
      ],
    };
    expect(adfToText(doc)).toBe('Hi @Ann\n:smile: see https://example.com');
  });

  it.each([null, undefined, {}, { type: 'doc', version: 1, content: [] }, { type: 'doc', content: [p()] }, 42, [], { type: 'doc', content: 'x' }])(
    'gives "" for empty or malformed docs: %j',
    (doc) => {
      expect(adfToText(doc)).toBe('');
    },
  );

  it('ignores null children and odd attrs', () => {
    const doc = { type: 'doc', content: [null, p(null, t('a'), { type: 'mention', attrs: null }), { type: 'date', attrs: { timestamp: null } }] };
    expect(adfToText(doc)).toBe('a');
  });

  it('textToAdf: CRLF, blank lines, whitespace-only and null', () => {
    expect(textToAdf('a\r\n\r\nb')).toEqual({ type: 'doc', version: 1, content: [p(t('a')), p(), p(t('b'))] });
    expect(textToAdf('  \n\t ')).toBeUndefined();
    expect(textToAdf(null)).toBeUndefined();
    expect(adfToText(textToAdf('x\ny'))).toBe('x\ny');
  });
});

// ---------------------------------------------------------------------------
// Static guards: asUser only, manifest scopes
// ---------------------------------------------------------------------------

describe('static guards', () => {
  const root = join(__dirname, '..', '..');

  it('no backend source calls asApp, and only jira.ts calls requestJira', () => {
    const dir = join(root, 'src', 'resolvers');
    const sources = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of sources) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text, file).not.toMatch(/asApp\s*\(/);
      if (file !== 'jira.ts') expect(text, file).not.toMatch(/requestJira/);
    }
    expect(readFileSync(join(dir, 'jira.ts'), 'utf8')).toMatch(/api\.asUser\(\)\.requestJira/);
  });

  it('manifest requests exactly the four expected scopes', () => {
    const manifest = readFileSync(join(root, 'manifest.yml'), 'utf8');
    const block = manifest.split(/^\s*scopes:\s*$/m)[1] ?? '';
    const scopes: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      const m = /^\s*-\s*([\w:-]+)\s*$/.exec(line);
      if (m) scopes.push(m[1]);
      else if (line.trim() && !line.trim().startsWith('#')) break;
    }
    expect(scopes.sort()).toEqual(['read:jira-user', 'read:jira-work', 'write:jira-work']);
  });
});
