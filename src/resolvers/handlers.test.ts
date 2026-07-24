import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolverResult } from '../shared/contract';
import { FakeClock, FakeJira } from '../test/fakeJira';
import { handlers } from './handlers';
import { setClock, setTransport } from './jira';

let jira: FakeJira;
let clock: FakeClock;

beforeEach(() => {
  jira = new FakeJira();
  clock = new FakeClock();
  setTransport(jira.transport);
  setClock(clock);
  // Resolvers log failures; keep the test output readable.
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

const rawIssue = (key: string, extra: Record<string, unknown> = {}) => ({
  id: `id-${key}`,
  key,
  fields: {
    summary: `Summary of ${key}`,
    project: { key: key.split('-')[0], name: 'Alpha' },
    status: { name: 'To Do', statusCategory: { key: 'new' } },
    issuetype: { name: 'Task' },
    labels: [],
    components: [],
    ...extra,
  },
});

const rawWorklog = (id: string, accountId: string, comment = '', started = '2024-03-05T10:00:00.000+0200') => ({
  id,
  author: { accountId, displayName: accountId.toUpperCase() },
  started,
  timeSpentSeconds: 3600,
  comment: comment
    ? { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: comment }] }] }
    : undefined,
});

const ME = { accountId: 'me', displayName: 'Me', timeZone: 'Europe/Kyiv', locale: 'uk_UA' };

describe('handlers map', () => {
  it('implements every resolver of the contract', () => {
    expect(Object.keys(handlers).sort()).toEqual(
      [
        'addWorklog',
        'deleteWorklog',
        'getMyself',
        'getProjects',
        'getUsers',
        'getWorklogs',
        'pickIssues',
        'searchIssues',
        'updateWorklog',
      ].sort(),
    );
  });

  it('never throws: a transport exception becomes a retryable JIRA_ERROR', async () => {
    setTransport(() => {
      throw new Error('boom');
    });
    const e = error(await handlers.getMyself({}));
    expect(e).toMatchObject({ code: 'JIRA_ERROR', retryable: true });
  });

  it('never throws: an unexpected exception becomes UNKNOWN without internals', async () => {
    setTransport(async () => null as never);
    const e = error(await handlers.getMyself({}));
    expect(e.code).toBe('UNKNOWN');
    expect(e.message).not.toMatch(/null|undefined|TypeError/);
  });
});

describe('getMyself', () => {
  it('returns the profile with a validated time zone', async () => {
    jira.on('GET', /^\/rest\/api\/3\/myself$/, { body: { ...ME, emailAddress: 'me@example.com' } });
    expect(data(await handlers.getMyself({}))).toEqual(ME);
  });

  it('falls back to UTC for an unknown zone', async () => {
    jira.on('GET', /myself/, { body: { ...ME, timeZone: 'Nowhere/Land' } });
    expect(data(await handlers.getMyself({})).timeZone).toBe('UTC');
  });

  it('reports 401 as UNAUTHENTICATED', async () => {
    jira.on('GET', /myself/, { status: 401, body: '' });
    expect(error(await handlers.getMyself({})).code).toBe('UNAUTHENTICATED');
  });
});

describe('getProjects', () => {
  it('pages through project search', async () => {
    jira.on(
      'GET',
      /\/rest\/api\/3\/project\/search/,
      { body: { values: [{ id: '1', key: 'A', name: 'Alpha' }], isLast: false } },
      { body: { values: [{ id: '2', key: 'B', name: 'Beta' }], isLast: true } },
    );
    expect(data(await handlers.getProjects({}))).toEqual([
      { id: '1', key: 'A', name: 'Alpha' },
      { id: '2', key: 'B', name: 'Beta' },
    ]);
    expect(jira.paths()).toEqual([
      '/rest/api/3/project/search?maxResults=50&startAt=0&orderBy=name',
      '/rest/api/3/project/search?maxResults=50&startAt=1&orderBy=name',
    ]);
  });
});

describe('getUsers', () => {
  it('returns active atlassian users sorted by name, paging by 200', async () => {
    const page1 = Array.from({ length: 200 }, (_, i) => ({
      accountId: `u${i}`,
      displayName: `User ${String(i).padStart(3, '0')}`,
      accountType: i % 2 ? 'app' : 'atlassian',
      active: true,
    }));
    const page2 = [{ accountId: 'z', displayName: 'Aaron', accountType: 'atlassian', active: true }];
    jira.on('GET', /users\/search/, { body: page1 }, { body: page2 });
    const users = data(await handlers.getUsers({}));
    expect(users).toHaveLength(101);
    expect(users[0]).toEqual({ accountId: 'z', displayName: 'Aaron' });
    expect(jira.paths()[1]).toContain('startAt=200');
  });
});

describe('searchIssues', () => {
  it('requests one page with the built JQL and maps issues', async () => {
    jira.on('POST', /\/rest\/api\/3\/search\/jql$/, {
      body: { issues: [rawIssue('ABC-1', { parent: { key: 'ABC-0', fields: { summary: 'Epic' } } })], nextPageToken: 'next' },
    });
    const res = data(
      await handlers.searchIssues({ startDate: '2024-03-01', endDate: '2024-03-07', projectKeys: ['abc'], nextPageToken: 'prev' }),
    );
    expect(res.nextPageToken).toBe('next');
    expect(res.issues[0]).toMatchObject({ key: 'ABC-1', parentKey: 'ABC-0', parentSummary: 'Epic', statusCategory: 'new' });
    expect(jira.requests).toHaveLength(1);
    expect(jira.requests[0].body).toEqual({
      jql: 'worklogDate >= "2024-03-01" AND worklogDate <= "2024-03-07" AND project in ("ABC") ORDER BY key ASC',
      fields: ['summary', 'project', 'status', 'issuetype', 'parent', 'labels', 'components'],
      maxResults: 100,
      nextPageToken: 'prev',
    });
  });

  it('returns a null token on the last page', async () => {
    jira.on('POST', /search\/jql/, { body: { issues: [], isLast: true } });
    expect(data(await handlers.searchIssues({ startDate: '2024-03-01', endDate: '2024-03-01' })).nextPageToken).toBeNull();
    expect(jira.requests[0].body).not.toHaveProperty('nextPageToken');
  });

  it('rejects an invalid payload with BAD_REQUEST without calling Jira', async () => {
    const e = error(await handlers.searchIssues({ startDate: '2024-02-30', endDate: '2024-03-01' }));
    expect(e.code).toBe('BAD_REQUEST');
    expect(jira.requests).toHaveLength(0);
  });

  it('reports a JQL error as VALIDATION with Jira messages', async () => {
    jira.on('POST', /search\/jql/, {
      status: 400,
      body: { errorMessages: ["An issue with key 'ABC-999' does not exist for field 'issueKey'."] },
    });
    const e = error(await handlers.searchIssues({ startDate: '2024-03-01', endDate: '2024-03-01', issueKeys: ['ABC-999'] }));
    expect(e.code).toBe('VALIDATION');
    expect(e.message).toContain('ABC-999');
  });
});

describe('getWorklogs', () => {
  const window = { startedAfter: 1709251200000, startedBefore: 1709856000000 };

  it('fetches each issue with the window, paginates and maps', async () => {
    jira.on(
      'GET',
      /\/issue\/ABC-1\/worklog\?/,
      { body: { startAt: 0, total: 3, worklogs: [rawWorklog('1', 'ann'), rawWorklog('2', 'bob')] } },
      { body: { startAt: 2, total: 3, worklogs: [rawWorklog('3', 'ann', 'late')] } },
    );
    jira.on('GET', /\/issue\/ABC-2\/worklog\?/, { body: { startAt: 0, total: 0, worklogs: [] } });
    const res = data(await handlers.getWorklogs({ issueKeys: ['ABC-1', 'abc-2'], ...window }));
    expect(res.worklogs.map((w) => w.id)).toEqual(['1', '2', '3']);
    expect(res.worklogs[0]).toEqual({
      id: '1',
      issueKey: 'ABC-1',
      authorAccountId: 'ann',
      authorName: 'ANN',
      started: '2024-03-05T10:00:00.000+0200',
      timeSpentSeconds: 3600,
      comment: '',
    });
    expect(jira.paths()).toEqual([
      '/rest/api/3/issue/ABC-1/worklog?startedAfter=1709251200000&startedBefore=1709856000000&startAt=0&maxResults=5000',
      '/rest/api/3/issue/ABC-2/worklog?startedAfter=1709251200000&startedBefore=1709856000000&startAt=0&maxResults=5000',
      '/rest/api/3/issue/ABC-1/worklog?startedAfter=1709251200000&startedBefore=1709856000000&startAt=2&maxResults=5000',
    ]);
  });

  it('filters by author and comment text', async () => {
    jira.on('GET', /worklog/, {
      body: {
        total: 3,
        worklogs: [rawWorklog('1', 'ann', 'Release prep'), rawWorklog('2', 'bob', 'release'), rawWorklog('3', 'ann', 'standup')],
      },
    });
    const res = data(
      await handlers.getWorklogs({ issueKeys: ['ABC-1'], ...window, accountIds: ['ann'], commentContains: ' RELEASE ' }),
    );
    expect(res.worklogs.map((w) => w.id)).toEqual(['1']);
  });

  it('skips issues that answer 404', async () => {
    jira.on('GET', /ABC-1\/worklog/, { status: 404, body: { errorMessages: ['Issue does not exist'] } });
    jira.on('GET', /ABC-2\/worklog/, { body: { total: 1, worklogs: [rawWorklog('9', 'ann')] } });
    const res = data(await handlers.getWorklogs({ issueKeys: ['ABC-1', 'ABC-2'], ...window }));
    expect(res.worklogs.map((w) => w.id)).toEqual(['9']);
  });

  it('fails on other errors', async () => {
    jira.on('GET', /worklog/, { status: 403, body: { errorMessages: ['No'] } });
    expect(error(await handlers.getWorklogs({ issueKeys: ['ABC-1'], ...window })).code).toBe('PERMISSION_DENIED');
  });

  it('runs at most 8 issue requests at once', async () => {
    let inFlight = 0;
    let peak = 0;
    jira.on('GET', /worklog/, async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return { body: { total: 0, worklogs: [] } };
    });
    const keys = Array.from({ length: 20 }, (_, i) => `ABC-${i + 1}`);
    data(await handlers.getWorklogs({ issueKeys: keys, ...window }));
    expect(peak).toBe(8);
    expect(jira.requests).toHaveLength(20);
  });

  it('stops with DEADLINE before starting new issues once the budget is spent', async () => {
    jira.on('GET', /worklog/, () => {
      clock.advance(6000); // every request is slow
      return { body: { total: 0, worklogs: [] } };
    });
    const keys = Array.from({ length: 20 }, (_, i) => `ABC-${i + 1}`);
    const e = error(await handlers.getWorklogs({ issueKeys: keys, ...window }));
    expect(e).toMatchObject({ code: 'DEADLINE', retryable: true });
    expect(jira.requests.length).toBeLessThan(20);
  });

  it('rejects more than 25 keys with BAD_REQUEST', async () => {
    const keys = Array.from({ length: 26 }, (_, i) => `ABC-${i + 1}`);
    expect(error(await handlers.getWorklogs({ issueKeys: keys, ...window })).code).toBe('BAD_REQUEST');
    expect(jira.requests).toHaveLength(0);
  });
});

describe('pickIssues', () => {
  it('queries the picker with project JQL and maps sections', async () => {
    jira.on('GET', /\/rest\/api\/3\/issue\/picker\?/, {
      body: {
        sections: [
          { issues: [{ key: 'ABC-1', summaryText: 'Fix <b>login</b>' }] },
          { issues: [{ key: 'ABC-1', summaryText: 'Fix login' }, { key: 'ABC-2', summaryText: 'Other' }] },
        ],
      },
    });
    const res = data(await handlers.pickIssues({ query: ' login ', projectKeys: ['ABC'] }));
    expect(res).toEqual([
      { key: 'ABC-1', summary: 'Fix login' },
      { key: 'ABC-2', summary: 'Other' },
    ]);
    const url = new URL(`https://x${jira.paths()[0]}`);
    expect(url.searchParams.get('query')).toBe('login');
    expect(url.searchParams.get('showSubTasks')).toBe('true');
    expect(url.searchParams.get('showSubTaskParent')).toBe('true');
    expect(url.searchParams.get('currentJQL')).toBe('project in ("ABC")');
  });

  it('omits currentJQL without projects and returns [] for an empty query', async () => {
    jira.on('GET', /picker/, { body: { sections: [] } });
    data(await handlers.pickIssues({ query: 'x' }));
    expect(jira.paths()[0]).not.toContain('currentJQL');
    expect(data(await handlers.pickIssues({ query: '   ' }))).toEqual([]);
    expect(jira.requests).toHaveLength(1);
  });
});

describe('addWorklog', () => {
  const payload = { issueKey: 'abc-1', started: '2024-03-05T09:30:00.000+0200', timeSpentSeconds: 1800, comment: 'Line 1\nLine 2' };

  it('reads the issue, posts the worklog with an ADF comment and returns both', async () => {
    jira.on('GET', /\/rest\/api\/3\/issue\/ABC-1\?fields=/, { body: rawIssue('ABC-1') });
    jira.on('POST', /\/rest\/api\/3\/issue\/ABC-1\/worklog\?adjustEstimate=auto$/, (req) => ({
      status: 201,
      body: { ...rawWorklog('500', 'me', 'Line 1\nLine 2', payload.started), ...(req.body as object), id: '500', author: { accountId: 'me', displayName: 'Me' } },
    }));
    const res = data(await handlers.addWorklog(payload));
    expect(res.issue.key).toBe('ABC-1');
    expect(res.worklog).toMatchObject({ id: '500', issueKey: 'ABC-1', started: payload.started, timeSpentSeconds: 1800 });
    expect(res.worklog.comment).toBe('Line 1\nLine 2');
    const post = jira.requests.find((r) => r.method === 'POST')!;
    expect(post.body).toEqual({
      started: payload.started,
      timeSpentSeconds: 1800,
      comment: {
        type: 'doc',
        version: 1,
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Line 1' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Line 2' }] },
        ],
      },
    });
    expect(jira.paths()[0]).toBe('/rest/api/3/issue/ABC-1?fields=summary%2Cproject%2Cstatus%2Cissuetype%2Cparent%2Clabels%2Ccomponents');
  });

  it('omits the comment when empty', async () => {
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1') });
    jira.on('POST', /worklog/, { status: 201, body: rawWorklog('1', 'me') });
    data(await handlers.addWorklog({ ...payload, comment: '  ' }));
    expect(jira.requests.find((r) => r.method === 'POST')!.body).not.toHaveProperty('comment');
  });

  it('does not write when the issue cannot be read', async () => {
    jira.on('GET', /issue\/ABC-1\?/, { status: 404, body: { errorMessages: ['Issue does not exist'] } });
    expect(error(await handlers.addWorklog(payload)).code).toBe('NOT_FOUND');
    expect(jira.paths('POST')).toEqual([]);
  });

  it('maps Jira refusals', async () => {
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1') });
    jira.on('POST', /worklog/, {
      status: 400,
      body: { errorMessages: ['You do not have the permission to associate a worklog to this issue.'], errors: {} },
    });
    const e = error(await handlers.addWorklog(payload));
    expect(e.code).toBe('PERMISSION_DENIED');
    expect(e.message).toBe('Jira did not let you log time on this issue: you do not have permission.');
  });

  it('validates timeSpentSeconds', async () => {
    expect(error(await handlers.addWorklog({ ...payload, timeSpentSeconds: 30 })).code).toBe('BAD_REQUEST');
  });
});

describe('updateWorklog', () => {
  const payload = {
    issueKey: 'ABC-1',
    worklogId: '77',
    started: '2024-03-05T09:30:00.000+0200',
    timeSpentSeconds: 7200,
    comment: '',
  };

  it('checks ownership, then PUTs and returns the worklog and issue', async () => {
    jira.on('GET', /\/issue\/ABC-1\/worklog\/77$/, { body: rawWorklog('77', 'me') });
    jira.on('GET', /myself/, { body: ME });
    jira.on('GET', /\/issue\/ABC-1\?fields=/, { body: rawIssue('ABC-1') });
    jira.on('PUT', /\/issue\/ABC-1\/worklog\/77\?adjustEstimate=auto$/, (req) => ({
      body: { ...rawWorklog('77', 'me'), ...(req.body as object) },
    }));
    const res = data(await handlers.updateWorklog(payload));
    expect(res.worklog).toMatchObject({ id: '77', timeSpentSeconds: 7200, comment: '' });
    expect(res.issue.key).toBe('ABC-1');
    // An empty comment on update clears the existing one.
    expect(jira.requests.find((r) => r.method === 'PUT')!.body).toEqual({
      started: payload.started,
      timeSpentSeconds: 7200,
      comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [] }] },
    });
  });

  it('leaves the existing (possibly rich) comment alone when the payload has no comment', async () => {
    jira.on('GET', /\/issue\/ABC-1\/worklog\/77$/, { body: rawWorklog('77', 'me', 'keep me') });
    jira.on('GET', /myself/, { body: ME });
    jira.on('GET', /\/issue\/ABC-1\?fields=/, { body: rawIssue('ABC-1') });
    jira.on('PUT', /\/issue\/ABC-1\/worklog\/77\?adjustEstimate=auto$/, (req) => ({
      body: { ...rawWorklog('77', 'me', 'keep me'), ...(req.body as object) },
    }));
    const { comment: _omit, ...noComment } = payload;
    void _omit;
    const res = data(await handlers.updateWorklog(noComment));
    expect(res.worklog.comment).toBe('keep me');
    expect(jira.requests.find((r) => r.method === 'PUT')!.body).toEqual({ started: payload.started, timeSpentSeconds: 7200 });
  });

  it("refuses to edit someone else's worklog", async () => {
    jira.on('GET', /worklog\/77$/, { body: rawWorklog('77', 'someone-else') });
    jira.on('GET', /myself/, { body: ME });
    const e = error(await handlers.updateWorklog(payload));
    expect(e).toMatchObject({ code: 'NOT_OWN_WORKLOG', message: 'You can only edit or delete your own worklogs.', retryable: false });
    expect(jira.paths('PUT')).toEqual([]);
  });

  it('reports a missing worklog as NOT_FOUND', async () => {
    jira.on('GET', /worklog\/77$/, { status: 404, body: { errorMessages: ['Cannot find worklog with id: 77'] } });
    jira.on('GET', /myself/, { body: ME });
    expect(error(await handlers.updateWorklog(payload)).code).toBe('NOT_FOUND');
  });

  it('maps a non-editable issue', async () => {
    jira.on('GET', /worklog\/77$/, { body: rawWorklog('77', 'me') });
    jira.on('GET', /myself/, { body: ME });
    jira.on('GET', /issue\/ABC-1\?/, { body: rawIssue('ABC-1') });
    jira.on('PUT', /worklog\/77/, { status: 400, body: { errorMessages: ['Can not edit worklog: issue is not editable.'] } });
    expect(error(await handlers.updateWorklog(payload)).code).toBe('ISSUE_NOT_EDITABLE');
  });
});

describe('deleteWorklog', () => {
  it('checks ownership and deletes with adjustEstimate=auto', async () => {
    jira.on('GET', /worklog\/77$/, { body: rawWorklog('77', 'me') });
    jira.on('GET', /myself/, { body: ME });
    jira.on('DELETE', /\/issue\/ABC-1\/worklog\/77\?adjustEstimate=auto$/, { status: 204 });
    expect(data(await handlers.deleteWorklog({ issueKey: 'abc-1', worklogId: '77' }))).toEqual({
      worklogId: '77',
      issueKey: 'ABC-1',
    });
    expect(jira.paths('DELETE')).toHaveLength(1);
  });

  it("refuses to delete someone else's worklog", async () => {
    jira.on('GET', /worklog\/77$/, { body: rawWorklog('77', 'other') });
    jira.on('GET', /myself/, { body: ME });
    expect(error(await handlers.deleteWorklog({ issueKey: 'ABC-1', worklogId: '77' })).code).toBe('NOT_OWN_WORKLOG');
    expect(jira.paths('DELETE')).toEqual([]);
  });

  it('validates the payload', async () => {
    expect(error(await handlers.deleteWorklog({ issueKey: 'ABC-1', worklogId: '../1' })).code).toBe('BAD_REQUEST');
  });
});
