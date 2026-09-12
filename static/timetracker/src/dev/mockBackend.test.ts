import { beforeEach, describe, expect, it } from 'vitest';
import { WorklogCache } from '../data/worklogCache';
import { addDays, dayOfWeek } from '../lib/dates';
import { formatJiraStarted, parseJiraTimestamp, startedToDay, todayInZone } from '../lib/timezone';
import { mockContext, mockInvoke, resetMockBackend, setMockLatency } from './mockBackend';
import type { ApiError, IssueMeta, RawWorklog, ResolverMap, ResolverName } from '../types';

const TZ = 'Europe/Kyiv';

async function ok<K extends ResolverName>(name: K, payload: ResolverMap[K]['payload']): Promise<ResolverMap[K]['response']> {
  const r = await mockInvoke(name, payload);
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.data;
}

async function fails<K extends ResolverName>(name: K, payload: ResolverMap[K]['payload']): Promise<ApiError> {
  const r = await mockInvoke(name, payload);
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
}

async function allIssues(startDate: string, endDate: string): Promise<IssueMeta[]> {
  const out: IssueMeta[] = [];
  let token: string | undefined;
  do {
    const page = await ok('searchIssues', { startDate, endDate, nextPageToken: token });
    out.push(...page.issues);
    token = page.nextPageToken ?? undefined;
  } while (token);
  return out;
}

async function allWorklogs(): Promise<RawWorklog[]> {
  const issues = await allIssues(addDays(todayInZone(TZ), -130), addDays(todayInZone(TZ), 30));
  const out: RawWorklog[] = [];
  for (let i = 0; i < issues.length; i += 20) {
    const res = await ok('getWorklogs', {
      issueKeys: issues.slice(i, i + 20).map((x) => x.key),
      startedAfter: 0,
      startedBefore: Date.UTC(2100, 0, 1),
    });
    out.push(...res.worklogs);
  }
  return out;
}

beforeEach(() => {
  setMockLatency(false);
  resetMockBackend();
});

describe('mock backend data', () => {
  it('has users, projects and issues with varied metadata', async () => {
    const me = await ok('getMyself', {});
    expect(me.timeZone).toBe('Europe/Kyiv');
    const users = await ok('getUsers', {});
    expect(users).toHaveLength(8);
    expect(users.some((u) => u.accountId === me.accountId)).toBe(true);
    const projects = await ok('getProjects', {});
    expect(projects.map((p) => p.key)).toEqual(['WEB', 'MOB', 'OPS', 'SEC']);

    const issues = await allIssues(addDays(todayInZone(TZ), -130), todayInZone(TZ));
    expect(issues.length).toBeGreaterThan(40);
    expect(issues.some((i) => i.labels.length === 0)).toBe(true);
    expect(issues.some((i) => i.labels.length > 0)).toBe(true);
    expect(issues.some((i) => i.components.length === 0)).toBe(true);
    expect(issues.some((i) => i.parentKey === null)).toBe(true);
    expect(issues.some((i) => i.parentKey !== null)).toBe(true);
    expect(issues.some((i) => i.statusName === 'Closed')).toBe(true);
  });

  it('generates realistic worklogs with mixed offsets and time-zone edge cases', async () => {
    const worklogs = await allWorklogs();
    expect(worklogs.length).toBeGreaterThan(1000);
    const offsets = new Set(worklogs.map((w) => w.started.slice(-5)));
    for (const o of ['+0000', '+0200', '-0500']) expect(offsets.has(o)).toBe(true);
    expect(worklogs.some((w) => dayOfWeek(startedToDay(w.started, TZ)) >= 5)).toBe(true);

    // The 00:30 Kyiv worklog stored in UTC: slicing the date would give the previous day.
    const night = worklogs.find((w) => w.comment.startsWith('Night deploy check'))!;
    expect(night.started.endsWith('+0000')).toBe(true);
    expect(startedToDay(night.started, TZ)).not.toBe(night.started.slice(0, 10));
    const late = worklogs.find((w) => w.comment.startsWith('Late hotfix'))!;
    expect(late.started.endsWith('+0000')).toBe(true);
    expect(startedToDay(late.started, TZ)).toBe(startedToDay(night.started, TZ));

    // Some days are over 8 h for someone.
    const perPersonDay = new Map<string, number>();
    for (const w of worklogs) {
      const k = `${w.authorAccountId}|${startedToDay(w.started, TZ)}`;
      perPersonDay.set(k, (perPersonDay.get(k) ?? 0) + w.timeSpentSeconds);
    }
    expect([...perPersonDay.values()].some((s) => s > 8 * 3600)).toBe(true);
  });

  it('is deterministic for the same day', async () => {
    const a = await allWorklogs();
    resetMockBackend();
    const b = await allWorklogs();
    expect(b).toEqual(a);
  });
});

describe('mock resolvers', () => {
  it('searchIssues pages and filters', async () => {
    const today = todayInZone(TZ);
    const start = addDays(today, -60);
    const first = await ok('searchIssues', { startDate: start, endDate: today });
    expect(first.issues).toHaveLength(25);
    expect(first.nextPageToken).not.toBeNull();
    const web = await allIssues(start, today).then((is) => is.filter((i) => i.projectKey === 'WEB').map((i) => i.key));
    const filtered = await ok('searchIssues', { startDate: start, endDate: today, projectKeys: ['WEB'] });
    expect(filtered.issues.map((i) => i.key)).toEqual(web.slice(0, 25));
    const byKey = await ok('searchIssues', { startDate: start, endDate: today, issueKeys: [web[0]] });
    expect(byKey.issues.map((i) => i.key)).toEqual([web[0]]);
    expect((await fails('searchIssues', { startDate: today, endDate: start })).code).toBe('BAD_REQUEST');
  });

  it('getWorklogs honours the window, authors and comment filter and rejects too many keys', async () => {
    const today = todayInZone(TZ);
    const issues = await allIssues(addDays(today, -14), today);
    const keys = issues.slice(0, 20).map((i) => i.key);
    const after = parseJiraTimestamp(formatJiraStarted(addDays(today, -14), '00:00', TZ));
    const before = parseJiraTimestamp(formatJiraStarted(today, '00:00', TZ));
    const res = await ok('getWorklogs', { issueKeys: keys, startedAfter: after, startedBefore: before, accountIds: ['mock-user-olena'] });
    expect(res.worklogs.length).toBeGreaterThan(0);
    for (const w of res.worklogs) {
      const t = parseJiraTimestamp(w.started);
      expect(t).toBeGreaterThanOrEqual(after);
      expect(t).toBeLessThanOrEqual(before);
      expect(w.authorAccountId).toBe('mock-user-olena');
      expect(keys).toContain(w.issueKey);
    }
    const reviews = await ok('getWorklogs', { issueKeys: keys, startedAfter: after, startedBefore: before, commentContains: 'REVIEW' });
    expect(reviews.worklogs.every((w) => w.comment.toLowerCase().includes('review'))).toBe(true);
    const tooMany = Array.from({ length: 26 }, (_, i) => `WEB-${i}`);
    expect((await fails('getWorklogs', { issueKeys: tooMany, startedAfter: 0, startedBefore: 1 })).code).toBe('BAD_REQUEST');
  });

  it('pickIssues searches keys and summaries', async () => {
    const byKey = await ok('pickIssues', { query: 'web-1' });
    expect(byKey[0].key).toBe('WEB-1');
    expect(byKey.every((i) => i.key.startsWith('WEB-1'))).toBe(true);
    const bySummary = await ok('pickIssues', { query: 'maintenance' });
    expect(bySummary.length).toBeGreaterThan(0);
    expect(bySummary.every((i) => i.summary.toLowerCase().includes('maintenance'))).toBe(true);
    const inProject = await ok('pickIssues', { query: 'a', projectKeys: ['MOB'] });
    expect(inProject.every((i) => i.key.startsWith('MOB-'))).toBe(true);
    expect((await ok('pickIssues', { query: '' })).length).toBeGreaterThan(0);
  });

  it('add, update and delete own worklogs', async () => {
    const started = formatJiraStarted(todayInZone(TZ), '09:00', TZ);
    const editable = (await allIssues(addDays(todayInZone(TZ), -130), todayInZone(TZ))).find(
      (i) => i.projectKey === 'WEB' && i.statusName !== 'Closed',
    )!;
    const added = await ok('addWorklog', { issueKey: editable.key, started, timeSpentSeconds: 1800, comment: ' Testing ' });
    expect(added.worklog).toMatchObject({ issueKey: editable.key, started, timeSpentSeconds: 1800, comment: 'Testing' });
    expect(added.issue.key).toBe(editable.key);

    const updated = await ok('updateWorklog', {
      issueKey: editable.key,
      worklogId: added.worklog.id,
      started,
      timeSpentSeconds: 3600,
      comment: 'Changed',
    });
    expect(updated.worklog).toMatchObject({ id: added.worklog.id, timeSpentSeconds: 3600, comment: 'Changed' });

    // No comment in the payload = keep the existing comment (like the real backend);
    // an unchanged duration over 24 hours is accepted on update.
    const kept = await ok('updateWorklog', {
      issueKey: editable.key,
      worklogId: added.worklog.id,
      started,
      timeSpentSeconds: 40 * 3600,
    });
    expect(kept.worklog).toMatchObject({ timeSpentSeconds: 40 * 3600, comment: 'Changed' });
    await ok('updateWorklog', { issueKey: editable.key, worklogId: added.worklog.id, started, timeSpentSeconds: 3600 });

    const visible = await ok('getWorklogs', { issueKeys: [editable.key], startedAfter: 0, startedBefore: Date.UTC(2100, 0, 1) });
    expect(visible.worklogs.find((w) => w.id === added.worklog.id)?.timeSpentSeconds).toBe(3600);

    expect(await ok('deleteWorklog', { issueKey: editable.key, worklogId: added.worklog.id })).toEqual({
      worklogId: added.worklog.id,
      issueKey: editable.key,
    });
    expect((await fails('deleteWorklog', { issueKey: editable.key, worklogId: added.worklog.id })).code).toBe('NOT_FOUND');
  });

  it('validates like the backend', async () => {
    const started = formatJiraStarted(todayInZone(TZ), '09:00', TZ);
    const issues = await allIssues(addDays(todayInZone(TZ), -130), todayInZone(TZ));
    const closed = issues.find((i) => i.statusName === 'Closed' && i.projectKey === 'WEB')!;
    const web = issues.find((i) => i.projectKey === 'WEB' && i.statusName !== 'Closed')!;
    const sec = issues.find((i) => i.projectKey === 'SEC')!;
    const ops = issues.find((i) => i.projectKey === 'OPS' && i.statusName !== 'Closed')!;

    expect((await fails('addWorklog', { issueKey: closed.key, started, timeSpentSeconds: 600 })).code).toBe('ISSUE_NOT_EDITABLE');
    expect((await fails('addWorklog', { issueKey: sec.key, started, timeSpentSeconds: 600 })).code).toBe('PERMISSION_DENIED');
    expect((await fails('addWorklog', { issueKey: ops.key, started, timeSpentSeconds: 600 })).code).toBe('TIME_TRACKING_DISABLED');
    expect((await fails('addWorklog', { issueKey: 'NOPE-1', started, timeSpentSeconds: 600 })).code).toBe('NOT_FOUND');
    const invalid = await fails('addWorklog', { issueKey: web.key, started: 'yesterday', timeSpentSeconds: 10 });
    expect(invalid.code).toBe('VALIDATION');
    expect(invalid.details?.length).toBe(2);

    const others = (await allWorklogs()).find((w) => w.authorAccountId !== 'mock-user-me' && w.issueKey === web.key)
      ?? (await allWorklogs()).find((w) => w.authorAccountId !== 'mock-user-me' && w.issueKey.startsWith('WEB'))!;
    const notMine = await fails('updateWorklog', { issueKey: others.issueKey, worklogId: others.id, started, timeSpentSeconds: 600 });
    expect(notMine.code).toBe('NOT_OWN_WORKLOG');
    expect((await fails('deleteWorklog', { issueKey: others.issueKey, worklogId: others.id })).code).toBe('NOT_OWN_WORKLOG');
  });

  it('context is the global page outside a ?project= URL', () => {
    expect(mockContext()).toMatchObject({ isProjectPage: false });
  });
});

describe('mock backend + WorklogCache', () => {
  it('loads the same worklogs as a direct query, placed on Kyiv days', async () => {
    const unwrap = async <K extends ResolverName>(name: K, p: ResolverMap[K]['payload']) => {
      const r = await mockInvoke(name, p);
      if (!r.ok) throw r.error;
      return r.data;
    };
    const cache = new WorklogCache({
      searchIssues: (p) => unwrap('searchIssues', p),
      getWorklogs: (p) => unwrap('getWorklogs', p),
    });
    const today = todayInZone(TZ);
    const start = addDays(today, -35);
    const snap = await cache.load(
      { startDate: start, endDate: today, projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' },
      TZ,
      () => {},
    );
    expect(snap.failedChunks).toBe(0);
    const expected = (await allWorklogs())
      .filter((w) => {
        const d = startedToDay(w.started, TZ);
        return d >= start && d <= today;
      })
      .map((w) => w.id)
      .sort();
    expect(snap.worklogs.map((w) => w.id).sort()).toEqual(expected);
    expect(snap.worklogs.every((w) => w.day === startedToDay(w.started, TZ))).toBe(true);
  });
});
