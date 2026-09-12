import { describe, expect, it } from 'vitest';
import { fetchWindow } from '../lib/chunks';
import { AppError } from '../lib/errors';
import { issue, raw } from '../lib/testing';
import { parseJiraTimestamp, startedToDay } from '../lib/timezone';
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

const TZ = 'Europe/Kyiv';

// These tests assert exact searchIssues payloads, so they turn off the default
// one-day search margin (CacheOptions.searchPadDays); the margin itself is
// covered in worklogCache.adversarial.test.ts.
const EXACT = { searchPadDays: 0 };

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
async function flush(n = 5) {
  for (let i = 0; i < n; i++) await tick();
}

/** In-memory fake of the two resolvers, with call recording and fault/latency hooks. */
class FakeFetcher implements Fetcher {
  issues = new Map<string, IssueMeta>();
  worklogs: RawWorklog[] = [];
  pageSize = 2;
  searchCalls: SearchIssuesPayload[] = [];
  worklogCalls: GetWorklogsPayload[] = [];
  /** Return an error to make that call fail. */
  failSearch?: (p: SearchIssuesPayload) => unknown;
  failWorklogs?: (p: GetWorklogsPayload) => unknown;
  /** When set, every call waits for a manual release. */
  gate: Deferred<void>[] | null = null;
  /** Ignore the time window (to simulate a backend returning extra worklogs). */
  ignoreWindow = false;

  addIssue(i: IssueMeta) {
    this.issues.set(i.key, i);
  }

  private async wait() {
    if (!this.gate) return;
    const d = deferred<void>();
    this.gate.push(d);
    await d.promise;
  }

  async searchIssues(p: SearchIssuesPayload): Promise<SearchIssuesResponse> {
    this.searchCalls.push(p);
    await this.wait();
    const err = this.failSearch?.(p);
    if (err) throw err;
    const keys = new Set<string>();
    for (const w of this.worklogs) {
      const day = startedToDay(w.started, TZ);
      if (day < p.startDate || day > p.endDate) continue;
      if (p.accountIds && !p.accountIds.includes(w.authorAccountId)) continue;
      if (p.issueKeys && !p.issueKeys.includes(w.issueKey)) continue;
      const i = this.issues.get(w.issueKey)!;
      if (p.projectKeys && !p.projectKeys.includes(i.projectKey)) continue;
      keys.add(w.issueKey);
    }
    const sorted = [...keys].sort();
    const offset = Number(p.nextPageToken ?? 0);
    const page = sorted.slice(offset, offset + this.pageSize).map((k) => this.issues.get(k)!);
    return { issues: page, nextPageToken: offset + this.pageSize < sorted.length ? String(offset + this.pageSize) : null };
  }

  async getWorklogs(p: GetWorklogsPayload): Promise<GetWorklogsResponse> {
    this.worklogCalls.push(p);
    await this.wait();
    const err = this.failWorklogs?.(p);
    if (err) throw err;
    return {
      worklogs: this.worklogs.filter((w) => {
        if (!p.issueKeys.includes(w.issueKey)) return false;
        const t = parseJiraTimestamp(w.started);
        if (!this.ignoreWindow && (t < p.startedAfter || t > p.startedBefore)) return false;
        if (p.accountIds && !p.accountIds.includes(w.authorAccountId)) return false;
        if (p.commentContains && !w.comment.toLowerCase().includes(p.commentContains.toLowerCase())) return false;
        return true;
      }),
    };
  }

  get calls() {
    return this.searchCalls.length + this.worklogCalls.length;
  }

  reset() {
    this.searchCalls = [];
    this.worklogCalls = [];
  }

  /** Release every waiting call, repeatedly, until nothing waits. */
  async releaseAll() {
    for (let i = 0; i < 100; i++) {
      await flush(2);
      const g = this.gate;
      if (!g || g.length === 0) return;
      g.splice(0).forEach((d) => d.resolve());
    }
  }
}

function scope(startDate: string, endDate: string, extra: Partial<ReportScope> = {}): ReportScope {
  return { startDate, endDate, projectKeys: [], accountIds: [], issueKeys: [], commentContains: '', ...extra };
}

/** Kyiv wall time (winter, UTC+2) as a Jira string with +0200. */
const kyiv = (day: string, time = '10:00') => `${day}T${time}:00.000+0200`;

function seed(f: FakeFetcher) {
  for (const k of ['WEB-1', 'WEB-2', 'WEB-3', 'MOB-1', 'MOB-2']) f.addIssue(issue(k));
  const days = ['2024-01-03', '2024-01-05', '2024-01-08', '2024-01-12', '2024-01-15', '2024-01-16', '2024-01-22', '2024-01-30', '2024-02-02'];
  let n = 0;
  for (const day of days) {
    for (const key of ['WEB-1', 'WEB-2', 'WEB-3', 'MOB-1', 'MOB-2']) {
      n++;
      f.worklogs.push(
        raw({
          id: String(n),
          issueKey: key,
          started: kyiv(day, `${String(8 + (n % 10)).padStart(2, '0')}:00`),
          authorAccountId: n % 2 ? 'u1' : 'u2',
          authorName: n % 2 ? 'One' : 'Two',
          comment: n % 3 ? 'coding' : 'Review',
          timeSpentSeconds: 600 * (1 + (n % 5)),
        }),
      );
    }
  }
}

function expectedIds(f: FakeFetcher, start: string, end: string, pred: (w: RawWorklog) => boolean = () => true): string[] {
  return f.worklogs
    .filter((w) => {
      const d = startedToDay(w.started, TZ);
      return d >= start && d <= end && pred(w);
    })
    .map((w) => w.id)
    .sort((a, b) => Number(a) - Number(b));
}

const idsOf = (s: LoadSnapshot) => s.worklogs.map((w) => w.id).sort((a, b) => Number(a) - Number(b));

describe('WorklogCache.load', () => {
  it('splits into week chunks, pages search, batches worklogs and merges', async () => {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, { ...EXACT, batchSize: 2 });
    const updates: LoadSnapshot[] = [];
    const snap = await cache.load(scope('2024-01-03', '2024-01-16'), TZ, (s) => updates.push(s));

    expect(snap.chunks.map((c) => c.id)).toEqual(['2024-01-03_2024-01-07', '2024-01-08_2024-01-14', '2024-01-15_2024-01-16']);
    expect(snap.chunks.every((c) => c.phase === 'done' && !c.fromCache)).toBe(true);
    expect(snap.settled).toBe(true);
    expect(snap.failedChunks).toBe(0);
    expect(snap.progress).toBe(1);
    expect(snap.chunks[0]).toMatchObject({ issuesFound: 5, batchesTotal: 3, batchesDone: 3 });

    // 5 issues / page size 2 = 3 search pages per chunk; 5 issues / batch 2 = 3 worklog calls per chunk.
    expect(f.searchCalls).toHaveLength(9);
    expect(f.worklogCalls).toHaveLength(9);
    expect(f.searchCalls.filter((c) => c.startDate === '2024-01-03').map((c) => c.nextPageToken)).toEqual([undefined, '2', '4']);
    expect(f.worklogCalls.every((c) => c.issueKeys.length <= 2)).toBe(true);

    expect(idsOf(snap)).toEqual(expectedIds(f, '2024-01-03', '2024-01-16'));
    // Sorted by started.
    const times = snap.worklogs.map((w) => parseJiraTimestamp(w.started));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // Enriched.
    expect(snap.worklogs[0].issue.key).toBe(snap.worklogs[0].issueKey);
    expect(snap.worklogs[0].day).toBe('2024-01-03');
    expect(snap.issues.size).toBe(5);

    // First update is synchronous and shows queued chunks; later ones show progress.
    expect(updates[0].chunks.every((c) => c.phase === 'queued')).toBe(true);
    expect(updates[0].settled).toBe(false);
    expect(updates[0].progress).toBe(0);
    const progress = updates.map((u) => u.progress);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1])).toBe(true);
  });

  it('sends the scope filters and the chunk window', async () => {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, EXACT);
    await cache.load(scope('2024-01-08', '2024-01-14', { projectKeys: ['WEB'], accountIds: ['u1'], commentContains: ' review ' }), TZ, () => {});
    expect(f.searchCalls[0]).toEqual({ startDate: '2024-01-08', endDate: '2024-01-14', projectKeys: ['WEB'], accountIds: ['u1'], issueKeys: undefined });
    const win = fetchWindow({ id: 'x', startDate: '2024-01-08', endDate: '2024-01-14' }, TZ);
    expect(f.worklogCalls[0]).toMatchObject({ ...win, accountIds: ['u1'], commentContains: 'review' });
  });

  it('applies filters client-side too and keeps only worklogs of the requested range', async () => {
    const f = new FakeFetcher();
    seed(f);
    f.ignoreWindow = true; // backend returns everything for the issues
    const cache = new WorklogCache(f, EXACT);
    const snap = await cache.load(scope('2024-01-08', '2024-01-14', { projectKeys: ['WEB'], commentContains: 'review' }), TZ, () => {});
    const expected = expectedIds(f, '2024-01-08', '2024-01-14', (w) => w.issueKey.startsWith('WEB') && w.comment === 'Review');
    expect(expected.length).toBeGreaterThan(0);
    expect(idsOf(snap)).toEqual(expected);
  });

  it('places worklogs by their day in the viewer zone (late evening stored in UTC)', async () => {
    const f = new FakeFetcher();
    f.addIssue(issue('WEB-1'));
    // 23:30 Kyiv on Sunday Jan 7 stored as 21:30 UTC; 00:30 Kyiv on Monday Jan 8 stored as 22:30 UTC Jan 7.
    f.worklogs.push(raw({ id: 'late', issueKey: 'WEB-1', started: '2024-01-07T21:30:00.000+0000' }));
    f.worklogs.push(raw({ id: 'early', issueKey: 'WEB-1', started: '2024-01-07T22:30:00.000+0000' }));
    const cache = new WorklogCache(f, EXACT);
    const snap = await cache.load(scope('2024-01-01', '2024-01-14'), TZ, () => {});
    expect(snap.worklogs.map((w) => [w.id, w.day])).toEqual([
      ['late', '2024-01-07'],
      ['early', '2024-01-08'],
    ]);
    const week2 = await cache.load(scope('2024-01-08', '2024-01-14'), TZ, () => {});
    expect(week2.worklogs.map((w) => w.id)).toEqual(['early']);
  });

  it('dedupes a worklog returned by two chunks', async () => {
    const f = new FakeFetcher();
    f.addIssue(issue('WEB-1'));
    f.ignoreWindow = true;
    // Same worklog visible from both weeks' searches (the issue has logs in both).
    f.worklogs.push(raw({ id: 'a', issueKey: 'WEB-1', started: kyiv('2024-01-05') }));
    f.worklogs.push(raw({ id: 'b', issueKey: 'WEB-1', started: kyiv('2024-01-09') }));
    const cache = new WorklogCache(f, EXACT);
    const snap = await cache.load(scope('2024-01-01', '2024-01-14'), TZ, () => {});
    expect(f.worklogCalls).toHaveLength(2); // both chunks fetched both worklogs
    expect(snap.worklogs.map((w) => w.id)).toEqual(['a', 'b']);
  });

  it('dedupes by id in snapshots even if two chunks hold the same id', async () => {
    const f = new FakeFetcher();
    f.addIssue(issue('WEB-1'));
    f.worklogs.push(raw({ id: 'x', issueKey: 'WEB-1', started: kyiv('2024-01-05') }));
    const cache = new WorklogCache(f, EXACT);
    await cache.load(scope('2024-01-01', '2024-01-07'), TZ, () => {});
    // The worklog moves to the next week on the server; the next chunk sees it there too.
    f.worklogs = [raw({ id: 'x', issueKey: 'WEB-1', started: kyiv('2024-01-09') })];
    const snap = await cache.load(scope('2024-01-01', '2024-01-14'), TZ, () => {});
    expect(snap.worklogs.filter((w) => w.id === 'x')).toHaveLength(1);
  });

  it('reuses cached chunks when switching back to an earlier range or a sub-range', async () => {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, EXACT);
    const jan = scope('2024-01-01', '2024-01-31');
    const first = await cache.load(jan, TZ, () => {});
    expect(f.calls).toBeGreaterThan(0);
    await cache.load(scope('2024-02-01', '2024-02-29'), TZ, () => {});
    f.reset();

    const again = await cache.load(jan, TZ, () => {});
    expect(f.calls).toBe(0);
    expect(again.chunks.every((c) => c.fromCache)).toBe(true);
    expect(idsOf(again)).toEqual(idsOf(first));

    const sub = await cache.load(scope('2024-01-10', '2024-01-12'), TZ, () => {});
    expect(f.calls).toBe(0);
    expect(sub.chunks.map((c) => c.id)).toEqual(['2024-01-08_2024-01-14']);
    expect(idsOf(sub)).toEqual(expectedIds(f, '2024-01-10', '2024-01-12'));
    expect(sub.worklogs.every((w) => w.day >= '2024-01-10' && w.day <= '2024-01-12')).toBe(true);
  });

  it('fetches only the uncovered days of a wider range', async () => {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, EXACT);
    await cache.load(scope('2024-01-08', '2024-01-14'), TZ, () => {});
    f.reset();
    const snap = await cache.load(scope('2024-01-01', '2024-01-21'), TZ, () => {});
    expect([...new Set(f.searchCalls.map((c) => `${c.startDate}_${c.endDate}`))]).toEqual(['2024-01-01_2024-01-07', '2024-01-15_2024-01-21']);
    expect(snap.chunks.map((c) => [c.id, c.fromCache])).toEqual([
      ['2024-01-01_2024-01-07', false],
      ['2024-01-08_2024-01-14', true],
      ['2024-01-15_2024-01-21', false],
    ]);
    expect(idsOf(snap)).toEqual(expectedIds(f, '2024-01-01', '2024-01-21'));
  });

  it('does not refetch for an equivalent scope; does for other filters or zone', async () => {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, EXACT);
    await cache.load(scope('2024-01-08', '2024-01-14', { projectKeys: ['WEB', 'MOB'], issueKeys: ['web-1', 'MOB-1'] }), TZ, () => {});
    f.reset();
    await cache.load(scope('2024-01-08', '2024-01-14', { projectKeys: ['MOB', 'WEB'], issueKeys: ['MOB-1', 'WEB-1'] }), TZ, () => {});
    expect(f.calls).toBe(0);
    await cache.load(scope('2024-01-08', '2024-01-14', { projectKeys: ['WEB'] }), TZ, () => {});
    expect(f.calls).toBeGreaterThan(0);
    f.reset();
    await cache.load(scope('2024-01-08', '2024-01-14', { projectKeys: ['WEB'] }), 'UTC', () => {});
    expect(f.calls).toBeGreaterThan(0);
  });

  it('runs at most chunkConcurrency chunks at once', async () => {
    const f = new FakeFetcher();
    seed(f);
    f.gate = [];
    const cache = new WorklogCache(f, { ...EXACT, chunkConcurrency: 2 });
    const done = cache.load(scope('2024-01-01', '2024-01-31'), TZ, () => {});
    await flush();
    expect(f.searchCalls.map((c) => c.startDate)).toEqual(['2024-01-01', '2024-01-08']);
    await f.releaseAll();
    const snap = await done;
    expect(snap.chunks).toHaveLength(5);
    expect(snap.settled).toBe(true);
  });

  it('a failing call marks only that chunk as error; retryChunk re-runs just that chunk', async () => {
    const f = new FakeFetcher();
    seed(f);
    let failures = 0;
    f.failWorklogs = (p) => {
      if (p.startedAfter < Date.UTC(2024, 0, 9) && p.startedAfter > Date.UTC(2024, 0, 6) && failures < 1) {
        failures++;
        return { code: 'RATE_LIMITED', message: 'Too many requests', retryable: true };
      }
      return undefined;
    };
    const cache = new WorklogCache(f, EXACT);
    const s = scope('2024-01-01', '2024-01-21');
    const snap = await cache.load(s, TZ, () => {});
    expect(snap.settled).toBe(true);
    expect(snap.failedChunks).toBe(1);
    expect(snap.progress).toBe(1);
    const failed = snap.chunks.find((c) => c.phase === 'error')!;
    expect(failed.id).toBe('2024-01-08_2024-01-14');
    expect(failed.error).toBeInstanceOf(AppError);
    expect(failed.error).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
    expect(snap.chunks.filter((c) => c.phase === 'done')).toHaveLength(2);
    // Worklogs of the healthy chunks are there.
    expect(idsOf(snap)).toEqual([...expectedIds(f, '2024-01-01', '2024-01-07'), ...expectedIds(f, '2024-01-15', '2024-01-21')].sort((a, b) => Number(a) - Number(b)));

    f.reset();
    const updates: LoadSnapshot[] = [];
    const after = await cache.retryChunk(s, TZ, failed.id, (u) => updates.push(u));
    expect(new Set(f.searchCalls.map((c) => c.startDate))).toEqual(new Set(['2024-01-08']));
    expect(after.failedChunks).toBe(0);
    expect(after.chunks.every((c) => c.phase === 'done')).toBe(true);
    expect(idsOf(after)).toEqual(expectedIds(f, '2024-01-01', '2024-01-21'));
    expect(updates.length).toBeGreaterThan(1);

    // Retrying a chunk that is fine does nothing.
    f.reset();
    await cache.retryChunk(s, TZ, failed.id, () => {});
    expect(f.calls).toBe(0);
  });

  it('wraps search failures and plain Errors with toAppError', async () => {
    const f = new FakeFetcher();
    seed(f);
    f.failSearch = (p) => (p.startDate === '2024-01-01' ? new Error('Function timed out') : undefined);
    const cache = new WorklogCache(f, EXACT);
    const snap = await cache.load(scope('2024-01-01', '2024-01-14'), TZ, () => {});
    expect(snap.chunks[0].error).toMatchObject({ code: 'INVOCATION_FAILED', retryable: true });
    expect(snap.chunks[1].phase).toBe('done');
  });

  it('a new load of the same range retries failed chunks', async () => {
    const f = new FakeFetcher();
    seed(f);
    let fail = true;
    f.failSearch = () => (fail ? new AppError('DEADLINE', 'late', { retryable: true }) : undefined);
    const cache = new WorklogCache(f, EXACT);
    const s = scope('2024-01-08', '2024-01-14');
    expect((await cache.load(s, TZ, () => {})).failedChunks).toBe(1);
    fail = false;
    const snap = await cache.load(s, TZ, () => {});
    expect(snap.failedChunks).toBe(0);
    expect(idsOf(snap)).toEqual(expectedIds(f, '2024-01-08', '2024-01-14'));
  });
});

describe('WorklogCache abort', () => {
  it('resolves at once with the current snapshot and stops issuing requests', async () => {
    const f = new FakeFetcher();
    seed(f);
    f.gate = [];
    const cache = new WorklogCache(f, { ...EXACT, chunkConcurrency: 1 });
    const ctrl = new AbortController();
    const p = cache.load(scope('2024-01-01', '2024-01-28'), TZ, () => {}, ctrl.signal);
    await flush();
    expect(f.searchCalls).toHaveLength(1);
    ctrl.abort();
    const snap = await p;
    expect(snap.settled).toBe(false);
    await f.releaseAll();
    // The in-flight search finished but no further page, batch or chunk was requested.
    expect(f.searchCalls).toHaveLength(1);
    expect(f.worklogCalls).toHaveLength(0);
    // Nothing half-loaded stays in the cache: a new load fetches everything.
    f.gate = null;
    f.reset();
    const again = await cache.load(scope('2024-01-01', '2024-01-28'), TZ, () => {});
    expect(again.chunks.every((c) => c.phase === 'done' && !c.fromCache)).toBe(true);
    expect(new Set(f.searchCalls.map((c) => c.startDate)).size).toBe(4);
  });

  it('a result that completes a chunk after abort is still cached', async () => {
    const f = new FakeFetcher();
    f.addIssue(issue('WEB-1'));
    f.worklogs.push(raw({ id: 'w', issueKey: 'WEB-1', started: kyiv('2024-01-09') }));
    f.gate = [];
    const cache = new WorklogCache(f, EXACT);
    const ctrl = new AbortController();
    const s = scope('2024-01-08', '2024-01-14');
    const p = cache.load(s, TZ, () => {}, ctrl.signal);
    await flush();
    f.gate.splice(0).forEach((d) => d.resolve()); // search returns
    await flush();
    expect(f.worklogCalls).toHaveLength(1); // last request in flight
    ctrl.abort();
    await p;
    f.gate.splice(0).forEach((d) => d.resolve());
    await flush();
    f.gate = null;
    f.reset();
    const snap = await cache.load(s, TZ, () => {});
    expect(f.calls).toBe(0);
    expect(snap.worklogs.map((w) => w.id)).toEqual(['w']);
  });

  it('a new load joins chunks still in flight instead of fetching them twice', async () => {
    const f = new FakeFetcher();
    seed(f);
    f.gate = [];
    const cache = new WorklogCache(f, { ...EXACT, chunkConcurrency: 1 });
    const s = scope('2024-01-08', '2024-01-21');
    const ctrl = new AbortController();
    void cache.load(s, TZ, () => {}, ctrl.signal);
    await flush();
    ctrl.abort(); // e.g. React StrictMode effect cleanup
    const second = cache.load(s, TZ, () => {});
    await f.releaseAll();
    const snap = await second;
    expect(snap.settled).toBe(true);
    expect(snap.chunks.map((c) => c.phase)).toEqual(['done', 'done']);
    const firstPages = f.searchCalls.filter((c) => c.startDate === '2024-01-08' && !c.nextPageToken);
    expect(firstPages).toHaveLength(1);
    expect(idsOf(snap)).toEqual(expectedIds(f, '2024-01-08', '2024-01-21'));
  });

  it('an already aborted signal makes no requests', async () => {
    const f = new FakeFetcher();
    seed(f);
    const ctrl = new AbortController();
    ctrl.abort();
    const snap = await new WorklogCache(f, EXACT).load(scope('2024-01-01', '2024-01-07'), TZ, () => {}, ctrl.signal);
    expect(f.calls).toBe(0);
    expect(snap.worklogs).toEqual([]);
  });
});

describe('WorklogCache.applyChange', () => {
  async function setup() {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, EXACT);
    const all = scope('2024-01-01', '2024-01-21');
    const reviews = scope('2024-01-01', '2024-01-21', { commentContains: 'review' });
    await cache.load(all, TZ, () => {});
    await cache.load(reviews, TZ, () => {});
    f.reset();
    return { f, cache, all, reviews };
  }

  it('upserts a new worklog into every matching cached scope', async () => {
    const { f, cache, all, reviews } = await setup();
    const w = raw({ id: 'new', issueKey: 'WEB-1', started: kyiv('2024-01-10'), comment: 'Code review', timeSpentSeconds: 1234 });
    const snap = cache.applyChange({ kind: 'upsert', worklog: w, issue: issue('WEB-1', { summary: 'Renamed' }) }, all, TZ);
    const added = snap.worklogs.find((x) => x.id === 'new')!;
    expect(added.day).toBe('2024-01-10');
    expect(added.issue.summary).toBe('Renamed');
    // Fresh metadata is applied to the other worklogs of that issue as well.
    expect(snap.worklogs.filter((x) => x.issueKey === 'WEB-1').every((x) => x.issue.summary === 'Renamed')).toBe(true);
    expect(cache.snapshot(reviews, TZ).worklogs.some((x) => x.id === 'new')).toBe(true);
    expect(f.calls).toBe(0);
  });

  it('moves an edited worklog to its new day and removes it where it no longer matches', async () => {
    const { cache, all, reviews } = await setup();
    const w = raw({ id: 'm', issueKey: 'WEB-1', started: kyiv('2024-01-03'), comment: 'review' });
    cache.applyChange({ kind: 'upsert', worklog: w, issue: issue('WEB-1') }, all, TZ);
    expect(cache.snapshot(scope('2024-01-01', '2024-01-07'), TZ).worklogs.some((x) => x.id === 'm')).toBe(true);

    // Edited: moved to the third week and the comment no longer matches "review".
    const moved = { ...w, started: kyiv('2024-01-17'), comment: 'coding' };
    const snap = cache.applyChange({ kind: 'upsert', worklog: moved, issue: issue('WEB-1') }, all, TZ);
    expect(snap.worklogs.filter((x) => x.id === 'm').map((x) => x.day)).toEqual(['2024-01-17']);
    expect(cache.snapshot(scope('2024-01-01', '2024-01-07'), TZ).worklogs.some((x) => x.id === 'm')).toBe(false);
    expect(cache.snapshot(reviews, TZ).worklogs.some((x) => x.id === 'm')).toBe(false);

    // Moved outside every cached range: it disappears from the cache.
    const far = { ...w, started: kyiv('2024-03-01') };
    const snap2 = cache.applyChange({ kind: 'upsert', worklog: far, issue: issue('WEB-1') }, all, TZ);
    expect(snap2.worklogs.some((x) => x.id === 'm')).toBe(false);
  });

  it('a late-evening edit lands on the viewer-zone day', async () => {
    const { cache, all } = await setup();
    // 23:30 Kyiv on Jan 14 (Sunday) stored as 21:30 UTC.
    const w = raw({ id: 'tz', issueKey: 'WEB-2', started: '2024-01-14T21:30:00.000+0000' });
    const snap = cache.applyChange({ kind: 'upsert', worklog: w, issue: issue('WEB-2') }, all, TZ);
    expect(snap.worklogs.find((x) => x.id === 'tz')!.day).toBe('2024-01-14');
    expect(cache.snapshot(scope('2024-01-15', '2024-01-21'), TZ).worklogs.some((x) => x.id === 'tz')).toBe(false);
  });

  it('deletes everywhere', async () => {
    const { f, cache, all, reviews } = await setup();
    const victim = f.worklogs.find((w) => w.comment === 'Review' && startedToDay(w.started, TZ) <= '2024-01-21')!;
    expect(cache.snapshot(reviews, TZ).worklogs.some((x) => x.id === victim.id)).toBe(true);
    const snap = cache.applyChange({ kind: 'delete', worklogId: victim.id, issueKey: victim.issueKey }, all, TZ);
    expect(snap.worklogs.some((x) => x.id === victim.id)).toBe(false);
    expect(cache.snapshot(reviews, TZ).worklogs.some((x) => x.id === victim.id)).toBe(false);
  });

  it('notifies running loads', async () => {
    const f = new FakeFetcher();
    seed(f);
    f.gate = [];
    const cache = new WorklogCache(f, { ...EXACT, chunkConcurrency: 1 });
    const s = scope('2024-01-01', '2024-01-14');
    const updates: LoadSnapshot[] = [];
    const p = cache.load(s, TZ, (u) => updates.push(u));
    // Let the first chunk finish, the second is still waiting.
    for (let i = 0; i < 10 && !(updates[updates.length - 1]?.chunks[0].phase === 'done'); i++) {
      await flush(2);
      f.gate.splice(0).forEach((d) => d.resolve());
    }
    expect(updates[updates.length - 1]!.chunks[0].phase).toBe('done');
    const before = updates.length;
    cache.applyChange({ kind: 'upsert', worklog: raw({ id: 'live', issueKey: 'WEB-1', started: kyiv('2024-01-04') }), issue: issue('WEB-1') }, s, TZ);
    expect(updates.length).toBe(before + 1);
    expect(updates[updates.length - 1]!.worklogs.some((w) => w.id === 'live')).toBe(true);
    await f.releaseAll();
    expect((await p).worklogs.some((w) => w.id === 'live')).toBe(true);
  });
});

describe('WorklogCache.snapshot / invalidate', () => {
  it('snapshot without data is empty and settled', () => {
    const snap = new WorklogCache(new FakeFetcher(), EXACT).snapshot(scope('2024-01-01', '2024-01-07'), TZ);
    expect(snap).toMatchObject({ chunks: [], worklogs: [], settled: true, failedChunks: 0 });
  });

  it('invalidate(scope) drops only that scope; invalidate() drops everything', async () => {
    const f = new FakeFetcher();
    seed(f);
    const cache = new WorklogCache(f, EXACT);
    const a = scope('2024-01-08', '2024-01-14');
    const b = scope('2024-01-08', '2024-01-14', { projectKeys: ['WEB'] });
    await cache.load(a, TZ, () => {});
    await cache.load(b, TZ, () => {});
    cache.invalidate(a, TZ);
    expect(cache.snapshot(a, TZ).worklogs).toEqual([]);
    expect(cache.snapshot(b, TZ).worklogs.length).toBeGreaterThan(0);
    f.reset();
    await cache.load(a, TZ, () => {});
    expect(f.calls).toBeGreaterThan(0);
    cache.invalidate(b); // any zone
    expect(cache.snapshot(b, TZ).worklogs).toEqual([]);
    cache.invalidate();
    expect(cache.snapshot(a, TZ).worklogs).toEqual([]);
  });
});
