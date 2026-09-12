// Chunked, cached loading of worklogs. Framework-free so it can be unit-tested
// with a fake fetcher. One instance lives for the lifetime of the page.
//
// Loading one chunk = page through searchIssues for the chunk's dates (widened
// by CacheOptions.searchPadDays, default one day on each side, because Jira's
// worklogDate zone may differ from the app's), then call getWorklogs for the
// found issues in batches of 20 with the exact chunk window. Chunks run with
// limited concurrency. Completed chunks are cached per scope (filters + time
// zone) so switching views, grouping or going back to an earlier period does
// not refetch. A failed chunk keeps its error and can be retried on its own.
import {
  DEFAULT_CHUNK_DAYS,
  batch,
  fetchWindow,
  mapLimit,
  mergeWorklogs,
  planChunks,
  scopeKey,
  type CachedRange,
  type Chunk,
} from '../lib/chunks';
import { addDays, normalizeRange } from '../lib/dates';
import { toAppError, type AppError } from '../lib/errors';
import { enrichWorklog, matchesFilters, unknownIssue } from '../lib/filters';
import { startedToDay } from '../lib/timezone';
import type {
  DateRange,
  GetWorklogsPayload,
  GetWorklogsResponse,
  IssueMeta,
  RawWorklog,
  ReportScope,
  ScopeFilters,
  SearchIssuesPayload,
  SearchIssuesResponse,
  Worklog,
  WorklogChange,
} from '../types';

export interface Fetcher {
  searchIssues(p: SearchIssuesPayload): Promise<SearchIssuesResponse>;
  getWorklogs(p: GetWorklogsPayload): Promise<GetWorklogsResponse>;
}

export interface CacheOptions {
  /** Max days per chunk (default 7). */
  chunkDays?: number;
  /** Issue keys per getWorklogs call (default 20, max 25). */
  batchSize?: number;
  /** Chunks loaded in parallel (default 2). Each chunk's backend call already runs 8 Jira requests in parallel. */
  chunkConcurrency?: number;
  /** getWorklogs batches in flight per chunk (default 1). */
  batchConcurrency?: number;
  /**
   * Extra days searched on each side of a chunk (default 1). Jira evaluates JQL
   * worklogDate in its own idea of the user's zone, which can differ from the
   * zone the app uses (profile zone missing -> "UTC", zone changed during the
   * session, worklogDate indexed in another zone). Without this margin an issue
   * whose only worklog in the chunk starts near midnight would not be found and
   * the worklog would silently vanish from the report. Worklogs are still
   * filtered by the exact chunk window and by their computed day.
   */
  searchPadDays?: number;
}

export type ChunkPhase = 'queued' | 'searching' | 'loading' | 'done' | 'error';

export interface ChunkState {
  id: string;
  startDate: string;
  endDate: string;
  phase: ChunkPhase;
  /** Served from cache without any request. */
  fromCache: boolean;
  issuesFound: number;
  batchesDone: number;
  batchesTotal: number;
  error?: AppError;
}

export interface LoadSnapshot {
  /** Chunks covering the requested range, in date order. */
  chunks: ChunkState[];
  /** Enriched worklogs whose day is inside the requested range, deduplicated, sorted by started. */
  worklogs: Worklog[];
  issues: Map<string, IssueMeta>;
  /** No chunk is queued/searching/loading. */
  settled: boolean;
  /** Chunks in 'error'. */
  failedChunks: number;
  /** 0..1 overall progress (done chunks + partial batch progress). */
  progress: number;
}

// ---------------------------------------------------------------------------
// Internal state
// ---------------------------------------------------------------------------

/** One load()/retryChunk() call that wants a chunk. A chunk keeps running while any owner is live. */
interface Owner {
  signal?: AbortSignal;
}

interface ChunkRecord {
  chunk: Chunk;
  entry: ScopeEntry;
  phase: ChunkPhase;
  issuesFound: number;
  batchesDone: number;
  batchesTotal: number;
  error?: AppError;
  /** Enriched worklogs (day computed in the scope's zone, inside the chunk). Valid when phase === 'done'. */
  worklogs: Map<string, Worklog>;
  owners: Set<Owner>;
  /** Resolves when the record reaches done/error or is dropped. */
  settled: Promise<void>;
  resolveSettled: () => void;
  /** Set when the record was removed from its scope (aborted before completion, or invalidated). */
  dropped: boolean;
  /**
   * Local changes applied while the chunk was being fetched. The response may
   * predate them, so they are replayed on top of it when the chunk completes
   * (otherwise a deleted worklog would come back, an edit or a new worklog would be lost).
   */
  pendingChanges: WorklogChange[];
}

interface ScopeEntry {
  key: string;
  /** scopeKey(filters, '') — identifies the filters regardless of time zone. */
  filtersKey: string;
  filters: ScopeFilters;
  timeZone: string;
  records: Map<string, ChunkRecord>;
}

interface Listener {
  key: string;
  scope: ReportScope;
  timeZone: string;
  range: DateRange;
  fromCache: Set<string>;
  onUpdate: (s: LoadSnapshot) => void;
}

class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

const SEARCH_PROGRESS = 0.15;

function filtersOf(scope: ReportScope): ScopeFilters {
  return {
    projectKeys: scope.projectKeys ?? [],
    accountIds: scope.accountIds ?? [],
    issueKeys: scope.issueKeys ?? [],
    commentContains: scope.commentContains ?? '',
  };
}

function rangeOf(scope: ReportScope): DateRange {
  return normalizeRange({ startDate: scope.startDate, endDate: scope.endDate });
}

function overlaps(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

function nonEmpty(list: string[] | undefined): string[] | undefined {
  const l = (list ?? []).filter((x) => x && x.trim() !== '');
  return l.length ? l : undefined;
}

function isRunning(phase: ChunkPhase): boolean {
  return phase === 'queued' || phase === 'searching' || phase === 'loading';
}

function isLive(rec: ChunkRecord): boolean {
  for (const o of rec.owners) if (!o.signal?.aborted) return true;
  return false;
}

/**
 * Apply one local change to the worklogs of one chunk: remove the id, then
 * (upsert) insert it again when it matches the scope's filters and its day in
 * the scope's zone is inside the chunk.
 */
function applyToChunk(worklogs: Map<string, Worklog>, chunk: Chunk, entry: ScopeEntry, change: WorklogChange): void {
  if (change.kind === 'delete') {
    worklogs.delete(change.worklogId);
    return;
  }
  const w = change.worklog;
  worklogs.delete(w.id);
  if (!matchesFilters(w, change.issue, entry.filters)) return;
  const day = startedToDay(w.started, entry.timeZone);
  if (!day || day < chunk.startDate || day > chunk.endDate) return;
  worklogs.set(w.id, enrichWorklog(w, change.issue, entry.timeZone));
}

export class WorklogCache {
  private readonly fetcher: Fetcher;
  private readonly chunkDays: number;
  private readonly batchSize: number;
  private readonly chunkConcurrency: number;
  private readonly batchConcurrency: number;
  private readonly searchPadDays: number;

  private readonly entries = new Map<string, ScopeEntry>();
  /** Latest known metadata of every issue seen (search results and saved worklogs). */
  private readonly issues = new Map<string, IssueMeta>();
  private readonly listeners = new Set<Listener>();
  private readonly queue: ChunkRecord[] = [];
  private running = 0;

  /** Bumped whenever cached worklogs or issue metadata change; keys the snapshot memo. */
  private version = 0;
  private memo = new Map<string, { version: number; worklogs: Worklog[]; issues: Map<string, IssueMeta> }>();

  constructor(fetcher: Fetcher, options?: CacheOptions) {
    this.fetcher = fetcher;
    this.chunkDays = Math.max(1, Math.floor(options?.chunkDays ?? DEFAULT_CHUNK_DAYS));
    this.batchSize = Math.min(25, Math.max(1, Math.floor(options?.batchSize ?? 20)));
    this.chunkConcurrency = Math.max(1, Math.floor(options?.chunkConcurrency ?? 2));
    this.batchConcurrency = Math.max(1, Math.floor(options?.batchConcurrency ?? 1));
    this.searchPadDays = Math.max(0, Math.floor(options?.searchPadDays ?? 1));
  }

  /**
   * Load (or serve from cache) everything for `scope`. Calls onUpdate with a new
   * snapshot whenever any chunk changes state, and resolves with the final
   * snapshot once all chunks settled (errors do not reject). Aborting the signal
   * stops scheduling new requests and makes the promise resolve with the current
   * snapshot; results that arrive after abort are still cached.
   *
   * onUpdate is called once synchronously with the initial snapshot (cached and
   * queued chunks) before any request is made.
   */
  load(scope: ReportScope, timeZone: string, onUpdate: (s: LoadSnapshot) => void, signal?: AbortSignal): Promise<LoadSnapshot> {
    const entry = this.entryFor(scope, timeZone);
    const range = rangeOf(scope);

    if (signal?.aborted) return Promise.resolve(this.buildSnapshot(entry, range, new Set()));

    // Failed chunks of this range are fetched again (a new load is a new attempt).
    for (const rec of [...entry.records.values()]) {
      if (rec.phase === 'error' && overlaps(rec.chunk, range)) entry.records.delete(rec.chunk.id);
    }

    const owner: Owner = { signal };
    const cached: CachedRange[] = [...entry.records.values()].map((r) => ({
      scopeKey: entry.key,
      startDate: r.chunk.startDate,
      endDate: r.chunk.endDate,
    }));
    const { reuse, toFetch } = planChunks(range, entry.key, cached, this.chunkDays);

    const mine: ChunkRecord[] = [];
    const fromCache = new Set<string>();
    for (const c of reuse) {
      const rec = entry.records.get(`${c.startDate}_${c.endDate}`);
      if (!rec) continue;
      mine.push(rec);
      if (rec.phase === 'done') fromCache.add(rec.chunk.id);
      else rec.owners.add(owner); // join an in-flight chunk instead of fetching it twice
    }
    const created: ChunkRecord[] = [];
    for (const chunk of toFetch) {
      const rec = this.newRecord(entry, chunk);
      rec.owners.add(owner);
      entry.records.set(chunk.id, rec);
      mine.push(rec);
      created.push(rec);
    }

    const listener: Listener = { key: entry.key, scope, timeZone, range, fromCache, onUpdate };
    this.listeners.add(listener);
    onUpdate(this.buildSnapshot(entry, range, fromCache));
    for (const rec of created) this.enqueue(rec);

    return new Promise<LoadSnapshot>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.listeners.delete(listener);
        signal?.removeEventListener('abort', onAbort);
        resolve(this.buildSnapshot(entry, range, fromCache));
      };
      const onAbort = () => {
        // Queued chunks nobody wants any more are dropped; running ones stop
        // before their next request (see runChunk).
        for (const rec of mine) {
          if (rec.phase === 'queued' && !isLive(rec)) this.drop(rec);
        }
        finish();
      };
      signal?.addEventListener('abort', onAbort);
      Promise.all(mine.map((r) => r.settled)).then(finish, finish);
    });
  }

  /** Re-run one failed chunk of the current scope; same callback contract as load(). */
  retryChunk(scope: ReportScope, timeZone: string, chunkId: string, onUpdate: (s: LoadSnapshot) => void): Promise<LoadSnapshot> {
    const entry = this.entryFor(scope, timeZone);
    const range = rangeOf(scope);
    const rec = entry.records.get(chunkId);
    const listener: Listener = { key: entry.key, scope, timeZone, range, fromCache: new Set(), onUpdate };
    if (!rec || rec.phase !== 'error') {
      const s = this.buildSnapshot(entry, range, listener.fromCache);
      onUpdate(s);
      if (!rec || !isRunning(rec.phase)) return Promise.resolve(s);
      // Already running: just follow it.
      this.listeners.add(listener);
      return rec.settled.then(() => {
        this.listeners.delete(listener);
        return this.buildSnapshot(entry, range, listener.fromCache);
      });
    }

    const fresh = this.newRecord(entry, rec.chunk);
    fresh.owners.add({});
    entry.records.set(chunkId, fresh);
    this.listeners.add(listener);
    this.notify(entry, fresh.chunk);
    this.enqueue(fresh);
    return fresh.settled.then(() => {
      this.listeners.delete(listener);
      return this.buildSnapshot(entry, range, listener.fromCache);
    });
  }

  /**
   * Apply a successful add/edit/delete to every cached chunk of every scope:
   * remove the worklog id everywhere, then (upsert) insert it into each cached
   * chunk of a scope whose filters it matches and whose dates contain its day.
   * Updates issue metadata. Returns the fresh snapshot for `scope`.
   */
  applyChange(change: WorklogChange, scope: ReportScope, timeZone: string): LoadSnapshot {
    const id = change.kind === 'upsert' ? change.worklog.id : change.worklogId;
    if (change.kind === 'upsert') this.issues.set(change.issue.key, change.issue);

    for (const entry of this.entries.values()) {
      for (const rec of entry.records.values()) {
        if (rec.phase === 'done') applyToChunk(rec.worklogs, rec.chunk, entry, change);
        else if (isRunning(rec.phase)) rec.pendingChanges.push(change);
      }
    }
    this.version++;
    for (const l of this.listeners) {
      const entry = this.entries.get(l.key);
      if (entry) l.onUpdate(this.buildSnapshot(entry, l.range, l.fromCache));
    }
    return this.snapshot(scope, timeZone);
  }

  /** Snapshot of what is cached for scope right now, without fetching. */
  snapshot(scope: ReportScope, timeZone: string): LoadSnapshot {
    const key = scopeKey(filtersOf(scope), timeZone);
    const entry = this.entries.get(key);
    const range = rangeOf(scope);
    if (!entry) {
      return { chunks: [], worklogs: [], issues: new Map(), settled: true, failedChunks: 0, progress: 1 };
    }
    const fromCache = new Set<string>();
    for (const rec of entry.records.values()) if (rec.phase === 'done') fromCache.add(rec.chunk.id);
    return this.buildSnapshot(entry, range, fromCache);
  }

  /** Drop cached chunks: all, or only those of one scope's filters (any dates). */
  invalidate(scope?: ReportScope, timeZone?: string): void {
    const doomed: ScopeEntry[] = [];
    if (!scope) {
      doomed.push(...this.entries.values());
    } else if (timeZone !== undefined) {
      const e = this.entries.get(scopeKey(filtersOf(scope), timeZone));
      if (e) doomed.push(e);
    } else {
      const fk = scopeKey(filtersOf(scope), '');
      for (const e of this.entries.values()) if (e.filtersKey === fk) doomed.push(e);
    }
    for (const e of doomed) {
      this.entries.delete(e.key);
      for (const rec of e.records.values()) {
        rec.dropped = true;
        // Remove queued work; running chunks finish into a detached record.
        const qi = this.queue.indexOf(rec);
        if (qi >= 0) this.queue.splice(qi, 1);
        rec.resolveSettled();
      }
    }
    if (!scope) this.issues.clear();
    this.version++;
    this.memo.clear();
  }

  // -------------------------------------------------------------------------
  // Scheduling and fetching
  // -------------------------------------------------------------------------

  private entryFor(scope: ReportScope, timeZone: string): ScopeEntry {
    const filters = filtersOf(scope);
    const key = scopeKey(filters, timeZone);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { key, filtersKey: scopeKey(filters, ''), filters, timeZone, records: new Map() };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private newRecord(entry: ScopeEntry, chunk: Chunk): ChunkRecord {
    let resolveSettled!: () => void;
    const settled = new Promise<void>((r) => (resolveSettled = r));
    return {
      chunk,
      entry,
      phase: 'queued',
      issuesFound: 0,
      batchesDone: 0,
      batchesTotal: 0,
      worklogs: new Map(),
      owners: new Set(),
      settled,
      resolveSettled,
      dropped: false,
      pendingChanges: [],
    };
  }

  private enqueue(rec: ChunkRecord): void {
    this.queue.push(rec);
    this.pump();
  }

  private pump(): void {
    while (this.running < this.chunkConcurrency && this.queue.length > 0) {
      const rec = this.queue.shift()!;
      if (rec.dropped || rec.phase !== 'queued') continue;
      if (!isLive(rec)) {
        this.drop(rec);
        continue;
      }
      this.running++;
      void this.runChunk(rec).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  /** Remove an unfinished record from its scope so a later load fetches those days again. */
  private drop(rec: ChunkRecord): void {
    if (rec.dropped) return;
    rec.dropped = true;
    const qi = this.queue.indexOf(rec);
    if (qi >= 0) this.queue.splice(qi, 1);
    if (rec.entry.records.get(rec.chunk.id) === rec) rec.entry.records.delete(rec.chunk.id);
    rec.resolveSettled();
    this.version++;
    this.notify(rec.entry, rec.chunk);
  }

  private async runChunk(rec: ChunkRecord): Promise<void> {
    const { entry, chunk } = rec;
    const filters = entry.filters;
    const checkLive = () => {
      if (rec.dropped || !isLive(rec)) throw new Cancelled();
    };
    try {
      rec.phase = 'searching';
      this.notify(entry, chunk);

      // 1. Page through the issues that have worklogs in the chunk (plus a safety
      //    margin, see CacheOptions.searchPadDays).
      const found = new Map<string, IssueMeta>();
      let token: string | null | undefined;
      const searchStart = addDays(chunk.startDate, -this.searchPadDays);
      const searchEnd = addDays(chunk.endDate, this.searchPadDays);
      do {
        checkLive();
        const payload: SearchIssuesPayload = {
          startDate: searchStart,
          endDate: searchEnd,
          projectKeys: nonEmpty(filters.projectKeys),
          accountIds: nonEmpty(filters.accountIds),
          issueKeys: nonEmpty(filters.issueKeys),
        };
        if (token) payload.nextPageToken = token;
        const res = await this.fetcher.searchIssues(payload);
        for (const issue of res.issues ?? []) {
          found.set(issue.key, issue);
          this.issues.set(issue.key, issue); // metadata is useful even if the chunk is abandoned
        }
        if (res.issues?.length) this.version++; // cached worklogs pick up fresh issue metadata
        rec.issuesFound = found.size;
        token = res.nextPageToken;
        if (!rec.dropped) this.notify(entry, chunk);
      } while (token);

      // 2. Worklogs of those issues, in batches.
      const batches = batch([...found.keys()], this.batchSize);
      rec.phase = 'loading';
      rec.batchesTotal = batches.length;
      rec.batchesDone = 0;
      this.notify(entry, chunk);
      const window = fetchWindow(chunk, entry.timeZone);
      const comment = filters.commentContains.trim();
      const lists = await mapLimit(batches, this.batchConcurrency, async (keys) => {
        checkLive();
        const res = await this.fetcher.getWorklogs({
          issueKeys: keys,
          startedAfter: window.startedAfter,
          startedBefore: window.startedBefore,
          accountIds: nonEmpty(filters.accountIds),
          commentContains: comment || undefined,
        });
        rec.batchesDone++;
        if (!rec.dropped) this.notify(entry, chunk);
        return res.worklogs ?? [];
      });

      // 3. Keep worklogs whose day (viewer's zone) is inside the chunk and that match the filters.
      const kept = new Map<string, Worklog>();
      for (const w of mergeWorklogs(lists)) {
        const issue = found.get(w.issueKey) ?? this.issues.get(w.issueKey) ?? unknownIssue(w.issueKey);
        if (!matchesFilters(w, issue, filters)) continue;
        const ew = enrichWorklog(w, issue, entry.timeZone);
        if (!ew.day || ew.day < chunk.startDate || ew.day > chunk.endDate) continue;
        kept.set(w.id, ew);
      }
      for (const change of rec.pendingChanges) applyToChunk(kept, chunk, entry, change);
      rec.pendingChanges = [];
      rec.worklogs = kept;
      rec.phase = 'done';
      rec.error = undefined;
      this.version++;
      rec.resolveSettled();
      if (!rec.dropped) this.notify(entry, chunk);
    } catch (e) {
      if (e instanceof Cancelled) {
        this.drop(rec);
        return;
      }
      rec.phase = 'error';
      rec.error = toAppError(e);
      rec.resolveSettled();
      if (!rec.dropped) this.notify(entry, chunk);
    }
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  private notify(entry: ScopeEntry, chunk: Chunk): void {
    for (const l of [...this.listeners]) {
      if (l.key !== entry.key || !overlaps(l.range, chunk)) continue;
      l.onUpdate(this.buildSnapshot(entry, l.range, l.fromCache));
    }
  }

  private buildSnapshot(entry: ScopeEntry, range: DateRange, fromCache: Set<string>): LoadSnapshot {
    const recs = [...entry.records.values()]
      .filter((r) => overlaps(r.chunk, range))
      .sort((a, b) => (a.chunk.startDate < b.chunk.startDate ? -1 : a.chunk.startDate > b.chunk.startDate ? 1 : 0));

    const chunks: ChunkState[] = recs.map((r) => {
      const s: ChunkState = {
        id: r.chunk.id,
        startDate: r.chunk.startDate,
        endDate: r.chunk.endDate,
        phase: r.phase,
        fromCache: r.phase === 'done' && fromCache.has(r.chunk.id),
        issuesFound: r.issuesFound,
        batchesDone: r.batchesDone,
        batchesTotal: r.batchesTotal,
      };
      if (r.error) s.error = r.error;
      return s;
    });

    let progressSum = 0;
    let failedChunks = 0;
    let settled = true;
    for (const r of recs) {
      if (r.phase === 'done') progressSum += 1;
      else if (r.phase === 'error') {
        progressSum += 1;
        failedChunks++;
      } else {
        settled = false;
        if (r.phase === 'searching') progressSum += SEARCH_PROGRESS / 2;
        else if (r.phase === 'loading') {
          const frac = r.batchesTotal > 0 ? r.batchesDone / r.batchesTotal : 1;
          progressSum += SEARCH_PROGRESS + (1 - SEARCH_PROGRESS) * frac;
        }
      }
    }
    const progress = recs.length ? Math.min(1, progressSum / recs.length) : 1;

    const { worklogs, issues } = this.worklogsFor(entry, recs, range);
    return { chunks, worklogs, issues, settled, failedChunks, progress };
  }

  private worklogsFor(entry: ScopeEntry, recs: ChunkRecord[], range: DateRange): { worklogs: Worklog[]; issues: Map<string, IssueMeta> } {
    const done = recs.filter((r) => r.phase === 'done');
    const memoKey = `${entry.key}|${range.startDate}|${range.endDate}|${done.map((r) => r.chunk.id).join(',')}`;
    const hit = this.memo.get(memoKey);
    if (hit && hit.version === this.version) return { worklogs: hit.worklogs, issues: hit.issues };

    const lists: RawWorklog[][] = done.map((r) =>
      [...r.worklogs.values()].filter((w) => w.day >= range.startDate && w.day <= range.endDate),
    );
    const merged = mergeWorklogs(lists) as Worklog[];
    const issues = new Map<string, IssueMeta>();
    const worklogs = merged.map((w) => {
      const issue = this.issues.get(w.issueKey) ?? w.issue;
      issues.set(issue.key, issue);
      return issue === w.issue ? w : { ...w, issue };
    });

    if (this.memo.size > 50) this.memo.clear();
    this.memo.set(memoKey, { version: this.version, worklogs, issues });
    return { worklogs, issues };
  }
}
