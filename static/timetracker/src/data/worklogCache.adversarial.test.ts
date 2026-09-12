// Adversarial tests for chunk planning and the worklog cache. The fake backend
// here is independent of the one in worklogCache.test.ts and can be told to
// evaluate JQL dates in a different zone than the viewer's, to return
// worklogs outside the requested window, and to hold responses until released.
import { describe, expect, it } from 'vitest';
import { planChunks, scopeKey, splitIntoChunks, type CachedRange } from '../lib/chunks';
import { formatJiraStarted, parseJiraTimestamp, startedToDay } from '../lib/timezone';
import { WorklogCache, type Fetcher, type LoadSnapshot } from './worklogCache';
import type {
  GetWorklogsPayload,
  GetWorklogsResponse,
  IssueMeta,
  RawWorklog,
  ReportScope,
  SearchIssuesPayload,
  SearchIssuesResponse,
} from '../types';

const KYIV = 'Europe/Kyiv';

function meta(key: string, extra: Partial<IssueMeta> = {}): IssueMeta {
  const projectKey = key.split('-')[0];
  return {
    id: key, key, summary: `S ${key}`, projectKey, projectName: projectKey, statusName: 'Open', statusCategory: 'new',
    issueType: 'Task', parentKey: null, parentSummary: null, labels: [], components: [], ...extra,
  };
}

let nextId = 1;
function wlog(issueKey: string, started: string, extra: Partial<RawWorklog> = {}): RawWorklog {
  return { id: String(nextId++), issueKey, authorAccountId: 'u1', authorName: 'One', started, timeSpentSeconds: 3600, comment: '', ...extra };
}

interface Gate {
  release: () => void;
}

class Backend implements Fetcher {
  issues = new Map<string, IssueMeta>();
  worklogs = new Map<string, RawWorklog>();
  /** Zone in which "JQL" evaluates worklogDate (may differ from the viewer's). */
  jqlZone = KYIV;
  pageSize = 3;
  ignoreWindow = false;
  searchCalls: SearchIssuesPayload[] = [];
  worklogCalls: GetWorklogsPayload[] = [];
  hold = false;
  held: Gate[] = [];
  failWorklogsFor: ((p: GetWorklogsPayload) => boolean) | null = null;

  add(w: RawWorklog, i?: IssueMeta) {
    this.worklogs.set(w.id, w);
    if (!this.issues.has(w.issueKey)) this.issues.set(w.issueKey, i ?? meta(w.issueKey));
    return w;
  }

  private async gate() {
    if (!this.hold) return;
    await new Promise<void>((resolve) => this.held.push({ release: resolve }));
  }

  async searchIssues(p: SearchIssuesPayload): Promise<SearchIssuesResponse> {
    this.searchCalls.push(p);
    // The answer is computed when the request is made (like a real server).
    const keys = new Set<string>();
    for (const w of this.worklogs.values()) {
      const day = startedToDay(w.started, this.jqlZone);
      if (day < p.startDate || day > p.endDate) continue;
      if (p.accountIds && !p.accountIds.includes(w.authorAccountId)) continue;
      if (p.issueKeys && !p.issueKeys.map((k) => k.toUpperCase()).includes(w.issueKey)) continue;
      if (p.projectKeys && !p.projectKeys.includes(this.issues.get(w.issueKey)!.projectKey)) continue;
      keys.add(w.issueKey);
    }
    const sorted = [...keys].sort();
    const offset = Number(p.nextPageToken ?? 0);
    const res = {
      issues: sorted.slice(offset, offset + this.pageSize).map((k) => ({ ...this.issues.get(k)! })),
      nextPageToken: offset + this.pageSize < sorted.length ? String(offset + this.pageSize) : null,
    };
    await this.gate();
    return res;
  }

  async getWorklogs(p: GetWorklogsPayload): Promise<GetWorklogsResponse> {
    this.worklogCalls.push(p);
    if (p.issueKeys.length > 25) throw new Error('too many keys');
    const fail = this.failWorklogsFor?.(p);
    const res = [...this.worklogs.values()]
      .filter((w) => {
        if (!p.issueKeys.includes(w.issueKey)) return false;
        const t = parseJiraTimestamp(w.started);
        if (!this.ignoreWindow && (t < p.startedAfter || t > p.startedBefore)) return false;
        if (p.accountIds && !p.accountIds.includes(w.authorAccountId)) return false;
        if (p.commentContains && !w.comment.toLowerCase().includes(p.commentContains.toLowerCase())) return false;
        return true;
      })
      .map((w) => ({ ...w }));
    await this.gate();
    if (fail) throw { code: 'RATE_LIMITED', message: 'Slow down', retryable: true };
    return { worklogs: res };
  }

  releaseOne(): boolean {
    const g = this.held.shift();
    g?.release();
    return !!g;
  }

  async releaseAll() {
    this.hold = false;
    for (let i = 0; i < 200; i++) {
      await flush();
      if (this.held.length === 0) {
        await flush();
        if (this.held.length === 0) return;
      }
      this.held.splice(0).forEach((g) => g.release());
    }
  }
}

const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

function scope(startDate: string, endDate: string, extra: Partial<ReportScope> = {}): ReportScope {
  return { startDate, endDate, projectKeys: [], accountIds: [], issueKeys: [], commentContains: '', ...extra };
}

/** What the report must contain: worklogs whose day in the viewer zone is in range and that match the filters. */
function truth(b: Backend, s: ReportScope, zone: string): string[] {
  return [...b.worklogs.values()]
    .filter((w) => {
      const d = startedToDay(w.started, zone);
      if (!(d >= s.startDate && d <= s.endDate)) return false;
      if (s.accountIds.length && !s.accountIds.includes(w.authorAccountId)) return false;
      if (s.projectKeys.length && !s.projectKeys.includes(b.issues.get(w.issueKey)!.projectKey)) return false;
      if (s.issueKeys.length && !s.issueKeys.map((k) => k.toUpperCase()).includes(w.issueKey)) return false;
      if (s.commentContains.trim() && !w.comment.toLowerCase().includes(s.commentContains.trim().toLowerCase())) return false;
      return true;
    })
    .map((w) => w.id)
    .sort();
}
const ids = (s: LoadSnapshot) => s.worklogs.map((w) => w.id).sort();
const total = (s: LoadSnapshot) => s.worklogs.reduce((a, w) => a + w.timeSpentSeconds, 0);
const noop = () => undefined;

// ---------------------------------------------------------------------------
// planChunks
// ---------------------------------------------------------------------------

describe('planChunks', () => {
  const key = scopeKey({ projectKeys: ['A'], accountIds: [], issueKeys: [], commentContains: '' }, KYIV);
  const otherScope = scopeKey({ projectKeys: ['B'], accountIds: [], issueKeys: [], commentContains: '' }, KYIV);
  const otherZone = scopeKey({ projectKeys: ['A'], accountIds: [], issueKeys: [], commentContains: '' }, 'UTC');

  it('never reuses ranges of another scope or another time zone, even when they cover everything', () => {
    const cached: CachedRange[] = [
      { scopeKey: otherScope, startDate: '2024-01-01', endDate: '2024-12-31' },
      { scopeKey: otherZone, startDate: '2024-01-01', endDate: '2024-12-31' },
    ];
    const plan = planChunks({ startDate: '2024-03-04', endDate: '2024-03-17' }, key, cached);
    expect(plan.reuse).toEqual([]);
    expect(plan.toFetch.map((c) => c.id)).toEqual(['2024-03-04_2024-03-10', '2024-03-11_2024-03-17']);
  });

  it('partially covering ranges of the same scope: only the uncovered days are fetched, week-aligned', () => {
    const cached: CachedRange[] = [
      { scopeKey: key, startDate: '2024-03-06', endDate: '2024-03-07' }, // Wed-Thu
      { scopeKey: otherScope, startDate: '2024-03-08', endDate: '2024-03-20' }, // must be ignored
      { scopeKey: key, startDate: '2024-03-14', endDate: '2024-03-15' }, // Thu-Fri
    ];
    const plan = planChunks({ startDate: '2024-03-04', endDate: '2024-03-24' }, key, cached);
    expect(plan.reuse.map((r) => `${r.startDate}_${r.endDate}`)).toEqual(['2024-03-06_2024-03-07', '2024-03-14_2024-03-15']);
    expect(plan.toFetch.map((c) => c.id)).toEqual([
      '2024-03-04_2024-03-05',
      '2024-03-08_2024-03-10',
      '2024-03-11_2024-03-13',
      '2024-03-16_2024-03-17',
      '2024-03-18_2024-03-24',
    ]);
  });

  it('adjacent and overlapping cached ranges leave no gap and fetch nothing twice', () => {
    const cached: CachedRange[] = [
      { scopeKey: key, startDate: '2024-03-04', endDate: '2024-03-10' },
      { scopeKey: key, startDate: '2024-03-11', endDate: '2024-03-17' },
      { scopeKey: key, startDate: '2024-03-15', endDate: '2024-03-20' },
    ];
    const plan = planChunks({ startDate: '2024-03-01', endDate: '2024-03-24' }, key, cached);
    expect(plan.reuse).toHaveLength(3);
    expect(plan.toFetch.map((c) => c.id)).toEqual(['2024-03-01_2024-03-03', '2024-03-21_2024-03-24']);
    // Every day of the range is covered exactly once by fetch chunks or at least once by reuse.
    const fetched = plan.toFetch.flatMap((c) => splitIntoChunks(c, 1).map((d) => d.startDate));
    expect(new Set(fetched).size).toBe(fetched.length);
  });

  it('a range entirely inside one cached range fetches nothing; a cached range outside is not reused', () => {
    const cached: CachedRange[] = [
      { scopeKey: key, startDate: '2024-03-04', endDate: '2024-03-10' },
      { scopeKey: key, startDate: '2024-04-01', endDate: '2024-04-07' },
    ];
    const plan = planChunks({ startDate: '2024-03-05', endDate: '2024-03-06' }, key, cached);
    expect(plan.toFetch).toEqual([]);
    expect(plan.reuse).toEqual([cached[0]]);
  });

  it('reversed and invalid ranges plan nothing', () => {
    expect(planChunks({ startDate: '2024-03-10', endDate: '2024-03-01' }, key, [])).toEqual({ reuse: [], toFetch: [] });
    expect(planChunks({ startDate: '2024-02-30', endDate: '2024-03-01' }, key, [])).toEqual({ reuse: [], toFetch: [] });
  });

  it('scopeKey ignores order, duplicates, case of issue keys and comment, but not the zone', () => {
    const a = scopeKey({ projectKeys: ['B', 'A', 'A'], accountIds: ['y', 'x'], issueKeys: ['abc-1', 'ABC-2'], commentContains: ' Fix ' }, KYIV);
    const b = scopeKey({ projectKeys: ['A', 'B'], accountIds: ['x', 'y'], issueKeys: ['ABC-2', 'ABC-1'], commentContains: 'fix' }, KYIV);
    expect(a).toBe(b);
    expect(scopeKey({ projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' }, KYIV)).not.toBe(
      scopeKey({ projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' }, 'Europe/Kiev'),
    );
  });
});

// ---------------------------------------------------------------------------
// WorklogCache
// ---------------------------------------------------------------------------

describe('WorklogCache: correctness of the loaded numbers', () => {
  it('worklogs near midnight land on the viewer day even when Jira returns other offsets', async () => {
    const b = new Backend();
    // Sunday 23:30 and Monday 00:30 Kyiv, written by Jira in UTC and in -0800.
    const sun = parseJiraTimestamp(formatJiraStarted('2024-03-10', '23:30', KYIV));
    const mon = parseJiraTimestamp(formatJiraStarted('2024-03-11', '00:30', KYIV));
    const utc = (ms: number) => new Date(ms).toISOString().replace('Z', '+0000');
    b.add(wlog('A-1', utc(sun), { id: 'sun' }));
    b.add(wlog('A-2', utc(mon), { id: 'mon' }));
    b.add(wlog('A-3', '2024-03-10T14:30:00.000-0800', { id: 'mon2' })); // = Mon 00:30 Kyiv
    const cache = new WorklogCache(b);
    const s1 = await cache.load(scope('2024-03-04', '2024-03-10'), KYIV, noop);
    expect(ids(s1)).toEqual(['sun']);
    const s2 = await cache.load(scope('2024-03-11', '2024-03-17'), KYIV, noop);
    expect(ids(s2)).toEqual(['mon', 'mon2']);
    expect(s2.worklogs.every((w) => w.day === '2024-03-11')).toBe(true);
  });

  it('does not lose worklogs near midnight when Jira evaluates worklogDate in another zone than the viewer zone', async () => {
    // The viewer zone comes from the Jira profile, but if it is missing the app falls back to UTC, and
    // Jira may index worklogDate in a different zone. The report must still contain every worklog.
    for (const [viewer, jql] of [
      [KYIV, 'UTC'],
      ['UTC', KYIV],
      ['America/New_York', 'Asia/Kathmandu'],
      ['Pacific/Kiritimati', 'UTC'],
      ['Pacific/Pago_Pago', 'UTC'],
    ] as const) {
      const b = new Backend();
      b.jqlZone = jql;
      // One worklog every 30 minutes across a week boundary, each on its own issue.
      let n = 0;
      for (const day of ['2024-03-09', '2024-03-10', '2024-03-11', '2024-03-12']) {
        for (let m = 0; m < 24 * 60; m += 30) {
          const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
          const ms = parseJiraTimestamp(formatJiraStarted(day, t, viewer));
          b.add(wlog(`P-${++n}`, new Date(ms).toISOString().replace('Z', '+0000'), { id: `w${n}` }));
        }
      }
      const cache = new WorklogCache(b);
      for (const s of [scope('2024-03-04', '2024-03-10'), scope('2024-03-11', '2024-03-17'), scope('2024-03-10', '2024-03-11')]) {
        const snap = await cache.load(s, viewer, noop);
        expect(ids(snap), `${viewer} vs JQL ${jql} ${s.startDate}`).toEqual(truth(b, s, viewer));
      }
    }
  });

  it('a backend that ignores the time window cannot add worklogs from other days or count one twice', async () => {
    const b = new Backend();
    b.ignoreWindow = true;
    for (let d = 1; d <= 20; d++) {
      const day = `2024-03-${String(d).padStart(2, '0')}`;
      b.add(wlog('A-1', formatJiraStarted(day, '23:45', KYIV), { id: `a${d}` }));
      b.add(wlog('A-2', formatJiraStarted(day, '00:15', KYIV), { id: `b${d}` }));
    }
    const cache = new WorklogCache(b, { batchSize: 1 });
    const s = scope('2024-03-03', '2024-03-12');
    const snap = await cache.load(s, KYIV, noop);
    expect(ids(snap)).toEqual(truth(b, s, KYIV));
    expect(new Set(ids(snap)).size).toBe(snap.worklogs.length);
    expect(total(snap)).toBe(truth(b, s, KYIV).length * 3600);
  });

  it('searches one extra day on each side but asks getWorklogs for the exact chunk window (DST week)', async () => {
    const b = new Backend();
    b.add(wlog('A-1', formatJiraStarted('2024-03-27', '10:00', KYIV)));
    const cache = new WorklogCache(b);
    await cache.load(scope('2024-03-25', '2024-03-31'), KYIV, noop);
    expect(b.searchCalls.map((c) => [c.startDate, c.endDate])).toEqual([['2024-03-24', '2024-04-01']]);
    expect(b.worklogCalls).toHaveLength(1);
    // Mon 25 Mar 00:00 EET (UTC+2) .. Mon 1 Apr 00:00 EEST (UTC+3), padded by one minute.
    expect(new Date(b.worklogCalls[0].startedAfter).toISOString()).toBe('2024-03-24T21:59:00.000Z');
    expect(new Date(b.worklogCalls[0].startedBefore).toISOString()).toBe('2024-03-31T21:01:00.000Z');
  });

  it('getWorklogs is never asked for more than 20 keys', async () => {
    const b = new Backend();
    b.pageSize = 50;
    for (let i = 1; i <= 47; i++) b.add(wlog(`K-${i}`, formatJiraStarted('2024-03-05', '10:00', KYIV)));
    const cache = new WorklogCache(b);
    const snap = await cache.load(scope('2024-03-04', '2024-03-10'), KYIV, noop);
    expect(snap.worklogs).toHaveLength(47);
    expect(b.worklogCalls.map((c) => c.issueKeys.length)).toEqual([20, 20, 7]);
    expect(new WorklogCache(b, { batchSize: 100 })).toBeDefined();
  });

  it('a sub-range and a reordered identical scope are served from cache, and never include days outside the range', async () => {
    const b = new Backend();
    for (let d = 1; d <= 31; d++) b.add(wlog(`A-${(d % 4) + 1}`, formatJiraStarted(`2024-03-${String(d).padStart(2, '0')}`, '12:00', KYIV)));
    const cache = new WorklogCache(b);
    const full = scope('2024-03-01', '2024-03-31', { projectKeys: ['A', 'B'] });
    await cache.load(full, KYIV, noop);
    const calls = b.searchCalls.length + b.worklogCalls.length;
    const sub = scope('2024-03-06', '2024-03-13', { projectKeys: ['B', 'A'] });
    const snap = await cache.load(sub, KYIV, noop);
    expect(b.searchCalls.length + b.worklogCalls.length).toBe(calls);
    expect(snap.chunks.every((c) => c.fromCache)).toBe(true);
    expect(ids(snap)).toEqual(truth(b, sub, KYIV));
    expect(snap.worklogs.every((w) => w.day >= '2024-03-06' && w.day <= '2024-03-13')).toBe(true);
    const plain = cache.snapshot(scope('2024-03-13', '2024-03-13', { projectKeys: ['A', 'B'] }), KYIV);
    expect(ids(plain)).toEqual(truth(b, scope('2024-03-13', '2024-03-13'), KYIV));
  });

  it('a different time zone is a different cache scope and recomputes days', async () => {
    const b = new Backend();
    b.add(wlog('A-1', '2024-03-05T22:30:00.000+0000', { id: 'x' })); // Mar 5 in UTC, Mar 6 in Kyiv
    const cache = new WorklogCache(b);
    const s = scope('2024-03-05', '2024-03-05');
    expect(ids(await cache.load(s, 'UTC', noop))).toEqual(['x']);
    b.jqlZone = KYIV;
    expect(ids(await cache.load(s, KYIV, noop))).toEqual([]);
    expect(ids(await cache.load(scope('2024-03-06', '2024-03-06'), KYIV, noop))).toEqual(['x']);
    expect(cache.snapshot(scope('2024-03-06', '2024-03-06'), KYIV).worklogs[0].day).toBe('2024-03-06');
  });
});

describe('WorklogCache: applyChange', () => {
  async function setup() {
    const b = new Backend();
    b.add(wlog('A-1', formatJiraStarted('2024-03-05', '10:00', KYIV), { id: 'w1', comment: 'coding' }));
    b.add(wlog('B-1', formatJiraStarted('2024-03-12', '10:00', KYIV), { id: 'w2', comment: 'coding' }));
    const cache = new WorklogCache(b);
    const all = scope('2024-03-04', '2024-03-17');
    const onlyA = scope('2024-03-04', '2024-03-17', { projectKeys: ['A'] });
    const coding = scope('2024-03-04', '2024-03-17', { commentContains: 'Coding' });
    await cache.load(all, KYIV, noop);
    await cache.load(onlyA, KYIV, noop);
    await cache.load(coding, KYIV, noop);
    return { b, cache, all, onlyA, coding };
  }

  it('moving a worklog to another day moves it to the other chunk, in every scope', async () => {
    const { b, cache, all, onlyA } = await setup();
    const moved = { ...b.worklogs.get('w1')!, started: formatJiraStarted('2024-03-14', '23:30', KYIV) };
    b.worklogs.set('w1', moved);
    const snap = cache.applyChange({ kind: 'upsert', worklog: moved, issue: b.issues.get('A-1')! }, all, KYIV);
    expect(snap.worklogs.filter((w) => w.id === 'w1').map((w) => w.day)).toEqual(['2024-03-14']);
    expect(ids(cache.snapshot(scope('2024-03-04', '2024-03-10'), KYIV))).toEqual([]);
    expect(ids(cache.snapshot(onlyA, KYIV))).toEqual(['w1']);
    expect(cache.snapshot(onlyA, KYIV).worklogs[0].day).toBe('2024-03-14');
  });

  it('an edit that no longer matches a scope filter removes it from that scope only', async () => {
    const { b, cache, all, coding } = await setup();
    const edited = { ...b.worklogs.get('w2')!, comment: 'meeting' };
    b.worklogs.set('w2', edited);
    cache.applyChange({ kind: 'upsert', worklog: edited, issue: b.issues.get('B-1')! }, all, KYIV);
    expect(ids(cache.snapshot(coding, KYIV))).toEqual(['w1']);
    expect(ids(cache.snapshot(all, KYIV))).toEqual(['w1', 'w2']);
    expect(cache.snapshot(all, KYIV).worklogs.find((w) => w.id === 'w2')!.comment).toBe('meeting');
  });

  it('a new worklog appears in every cached scope it matches, and only there', async () => {
    const { b, cache, all, onlyA, coding } = await setup();
    const added = b.add(wlog('A-1', formatJiraStarted('2024-03-16', '00:10', KYIV), { id: 'new', comment: 'CODING more' }));
    cache.applyChange({ kind: 'upsert', worklog: added, issue: b.issues.get('A-1')! }, onlyA, KYIV);
    for (const s of [all, onlyA, coding]) expect(ids(cache.snapshot(s, KYIV)), JSON.stringify(s)).toEqual(truth(b, s, KYIV));
    // Not inserted into a scope whose cached chunks do not contain that day.
    expect(ids(cache.snapshot(scope('2024-03-16', '2024-03-16', { projectKeys: ['B'] }), KYIV))).toEqual([]);
  });

  it('deletion removes the worklog from every scope and every total', async () => {
    const { b, cache, all, onlyA, coding } = await setup();
    b.worklogs.delete('w1');
    const snap = cache.applyChange({ kind: 'delete', worklogId: 'w1', issueKey: 'A-1' }, all, KYIV);
    expect(ids(snap)).toEqual(['w2']);
    expect(ids(cache.snapshot(onlyA, KYIV))).toEqual([]);
    expect(ids(cache.snapshot(coding, KYIV))).toEqual(['w2']);
  });

  it('a change made while the chunk is still loading is not lost or resurrected by the stale response', async () => {
    const b = new Backend();
    b.add(wlog('A-1', formatJiraStarted('2024-03-05', '10:00', KYIV), { id: 'keep' }));
    b.add(wlog('A-1', formatJiraStarted('2024-03-06', '10:00', KYIV), { id: 'gone' }));
    const cache = new WorklogCache(b);
    const s = scope('2024-03-04', '2024-03-10');
    b.hold = true;
    const p = cache.load(s, KYIV, noop);
    await flush();
    // search answered (held); release it so getWorklogs is called and its answer computed.
    expect(b.releaseOne()).toBe(true);
    await flush();
    expect(b.worklogCalls).toHaveLength(1); // the response is computed now, before the edits below

    // While that response is in flight the user deletes one worklog, edits another and adds a third.
    b.worklogs.delete('gone');
    cache.applyChange({ kind: 'delete', worklogId: 'gone', issueKey: 'A-1' }, s, KYIV);
    const edited = { ...b.worklogs.get('keep')!, timeSpentSeconds: 7200 };
    b.worklogs.set('keep', edited);
    cache.applyChange({ kind: 'upsert', worklog: edited, issue: b.issues.get('A-1')! }, s, KYIV);
    const added = b.add(wlog('A-1', formatJiraStarted('2024-03-07', '10:00', KYIV), { id: 'added' }));
    cache.applyChange({ kind: 'upsert', worklog: added, issue: b.issues.get('A-1')! }, s, KYIV);

    await b.releaseAll();
    const snap = await p;
    expect(ids(snap)).toEqual(['added', 'keep']);
    expect(snap.worklogs.find((w) => w.id === 'keep')!.timeSpentSeconds).toBe(7200);
    expect(total(snap)).toBe(7200 + 3600);
  });

  it('applyChange notifies live listeners with the new numbers', async () => {
    const { b, cache, all } = await setup();
    b.hold = true;
    const seen: LoadSnapshot[] = [];
    const p = cache.load(scope('2024-03-04', '2024-03-24'), KYIV, (s) => seen.push(s)); // week 3 still loading
    await flush();
    b.worklogs.delete('w2');
    cache.applyChange({ kind: 'delete', worklogId: 'w2', issueKey: 'B-1' }, all, KYIV);
    expect(ids(seen[seen.length - 1])).toEqual(['w1']);
    await b.releaseAll();
    expect(ids(await p)).toEqual(['w1']);
  });
});

describe('WorklogCache: failures, retry and abort', () => {
  function weeks(b: Backend) {
    for (let d = 1; d <= 21; d++) b.add(wlog(`A-${d}`, formatJiraStarted(`2024-03-${String(d + 3).padStart(2, '0')}`, '12:00', KYIV), { id: `d${d}` }));
  }

  it('retryChunk refetches only the failed chunk', async () => {
    const b = new Backend();
    weeks(b);
    const failing = '2024-03-11';
    b.failWorklogsFor = (p) => {
      const day = startedToDay(new Date(p.startedAfter + 3 * 3_600_000).toISOString(), KYIV);
      return day === failing;
    };
    const cache = new WorklogCache(b);
    const s = scope('2024-03-04', '2024-03-24');
    const first = await cache.load(s, KYIV, noop);
    expect(first.failedChunks).toBe(1);
    const failed = first.chunks.find((c) => c.phase === 'error')!;
    expect(failed.id).toBe('2024-03-11_2024-03-17');
    expect(failed.error?.code).toBe('RATE_LIMITED');
    expect(failed.error?.retryable).toBe(true);
    // The partial report never shows the failed week's numbers as zero-filled truth: they are absent and flagged.
    expect(ids(first)).toEqual(truth(b, scope('2024-03-04', '2024-03-10'), KYIV).concat(truth(b, scope('2024-03-18', '2024-03-24'), KYIV)).sort());

    b.failWorklogsFor = null;
    const searchBefore = b.searchCalls.length;
    const worklogsBefore = b.worklogCalls.length;
    const after = await cache.retryChunk(s, KYIV, failed.id, noop);
    const newSearches = b.searchCalls.slice(searchBefore);
    const newWorklogCalls = b.worklogCalls.slice(worklogsBefore);
    expect(newSearches.length).toBeGreaterThan(0);
    expect(newSearches.every((c) => c.startDate <= '2024-03-17' && c.endDate >= '2024-03-11' && c.startDate >= '2024-03-10' && c.endDate <= '2024-03-18')).toBe(true);
    expect(newWorklogCalls).toHaveLength(1);
    expect(after.failedChunks).toBe(0);
    expect(ids(after)).toEqual(truth(b, s, KYIV));
    // Retrying a chunk that is not failed makes no request.
    const n = b.searchCalls.length + b.worklogCalls.length;
    await cache.retryChunk(s, KYIV, '2024-03-04_2024-03-10', noop);
    expect(b.searchCalls.length + b.worklogCalls.length).toBe(n);
  });

  it('abort: resolves at once, makes no new requests, and a later load completes the data correctly', async () => {
    const b = new Backend();
    weeks(b);
    b.hold = true;
    const cache = new WorklogCache(b, { chunkConcurrency: 1 });
    const s = scope('2024-03-04', '2024-03-24');
    const ctrl = new AbortController();
    const p = cache.load(s, KYIV, noop, ctrl.signal);
    await flush();
    expect(b.searchCalls).toHaveLength(1);
    ctrl.abort();
    const aborted = await p;
    expect(aborted.settled).toBe(false);
    await b.releaseAll();
    await flush();
    const callsAfterAbort = b.searchCalls.length + b.worklogCalls.length;
    // Only the request already in flight was answered; nothing else was started for the queued weeks.
    expect(b.searchCalls.every((c) => c.startDate <= '2024-03-10')).toBe(true);
    const final = await cache.load(s, KYIV, noop);
    expect(final.settled).toBe(true);
    expect(ids(final)).toEqual(truth(b, s, KYIV));
    expect(b.searchCalls.length + b.worklogCalls.length).toBeGreaterThan(callsAfterAbort);
  });

  it('invalidate during a load: the stale response never reaches the new cache', async () => {
    const b = new Backend();
    b.add(wlog('A-1', formatJiraStarted('2024-03-05', '10:00', KYIV), { id: 'old' }));
    const cache = new WorklogCache(b);
    const s = scope('2024-03-04', '2024-03-10');
    b.hold = true;
    const ctrl = new AbortController();
    const p = cache.load(s, KYIV, noop, ctrl.signal);
    await flush();
    cache.invalidate(s, KYIV);
    ctrl.abort();
    await p;
    b.worklogs.delete('old');
    b.add(wlog('A-1', formatJiraStarted('2024-03-05', '11:00', KYIV), { id: 'fresh' }));
    const p2 = cache.load(s, KYIV, noop);
    await b.releaseAll();
    expect(ids(await p2)).toEqual(['fresh']);
    await flush();
    expect(ids(cache.snapshot(s, KYIV))).toEqual(['fresh']);
  });
});
