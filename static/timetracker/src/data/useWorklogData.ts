// React binding for WorklogCache.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../bridge';
import { WorklogCache, type LoadSnapshot } from './worklogCache';
import type { ReportScope, WorklogChange } from '../types';

export interface WorklogData {
  snapshot: LoadSnapshot | null;
  /** Some chunk is still queued/searching/loading. */
  loading: boolean;
  retryChunk(chunkId: string): void;
  /** Drop the cache for the current scope and reload it. */
  refresh(): void;
  /** Apply an add/edit/delete locally so totals update without reloading. */
  applyChange(change: WorklogChange): void;
}

/** The one cache of the page, shared by every view, so switching views never refetches. */
const cache = new WorklogCache({
  searchIssues: (p) => api.searchIssues(p),
  getWorklogs: (p) => api.getWorklogs(p),
});

/** For code outside React that needs the same cache (e.g. invalidating everything). */
export function getWorklogCache(): WorklogCache {
  return cache;
}

interface Request {
  scope: ReportScope;
  timeZone: string;
}

/** Canonical JSON of the scope + zone: equal filters in a different order compare equal. */
function requestKey(scope: ReportScope | null, timeZone: string | null): string | null {
  if (!scope || !timeZone) return null;
  const sorted = (a: string[] | undefined) => [...new Set(a ?? [])].sort();
  const canonical: Request = {
    scope: {
      startDate: scope.startDate,
      endDate: scope.endDate,
      projectKeys: sorted(scope.projectKeys),
      accountIds: sorted(scope.accountIds),
      issueKeys: sorted((scope.issueKeys ?? []).map((k) => k.trim().toUpperCase())),
      commentContains: (scope.commentContains ?? '').trim(),
    },
    timeZone,
  };
  return JSON.stringify(canonical);
}

/**
 * Loads data for `scope` whenever it changes (by value, not identity). Pass null
 * scope or null timeZone to wait. Aborts the previous load when the scope changes.
 */
export function useWorklogData(scope: ReportScope | null, timeZone: string | null): WorklogData {
  const key = requestKey(scope, timeZone);
  const request = useMemo<Request | null>(() => (key ? (JSON.parse(key) as Request) : null), [key]);
  const [snapshot, setSnapshot] = useState<LoadSnapshot | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // Generation counter: callbacks from a previous scope/load are ignored.
  const generation = useRef(0);
  const pending = useRef<{ gen: number; snap: LoadSnapshot } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef<Request | null>(request);
  requestRef.current = request;

  const clearPending = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  }, []);

  /** Coalesce bursts of snapshots (one per finished batch) into one render per tick. */
  const schedule = useCallback((gen: number, snap: LoadSnapshot) => {
    if (gen !== generation.current) return;
    pending.current = { gen, snap };
    if (timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const p = pending.current;
      pending.current = null;
      if (p && p.gen === generation.current) setSnapshot(p.snap);
    }, 0);
  }, []);

  const flush = useCallback(
    (gen: number, snap: LoadSnapshot) => {
      if (gen !== generation.current) return;
      clearPending();
      setSnapshot(snap);
    },
    [clearPending],
  );

  useEffect(() => {
    const gen = ++generation.current;
    clearPending();
    if (!request) {
      setSnapshot(null);
      return;
    }
    const controller = new AbortController();
    let first = true;
    void cache
      .load(
        request.scope,
        request.timeZone,
        (s) => {
          if (controller.signal.aborted) return;
          if (first) {
            // The initial snapshot (cached data + queued chunks) is shown at once,
            // so switching back to a cached period never flashes an empty table.
            first = false;
            flush(gen, s);
          } else {
            schedule(gen, s);
          }
        },
        controller.signal,
      )
      .then((s) => {
        if (!controller.signal.aborted) flush(gen, s);
      });
    return () => {
      controller.abort();
      clearPending();
    };
  }, [request, reloadToken, schedule, flush, clearPending]);

  const retryChunk = useCallback(
    (chunkId: string) => {
      const req = requestRef.current;
      if (!req) return;
      const gen = generation.current;
      void cache
        .retryChunk(req.scope, req.timeZone, chunkId, (s) => schedule(gen, s))
        .then((s) => flush(gen, s));
    },
    [schedule, flush],
  );

  const refresh = useCallback(() => {
    const req = requestRef.current;
    if (!req) return;
    cache.invalidate(req.scope, req.timeZone);
    setReloadToken((t) => t + 1);
  }, []);

  const applyChange = useCallback(
    (change: WorklogChange) => {
      const req = requestRef.current;
      if (!req) return;
      const s = cache.applyChange(change, req.scope, req.timeZone);
      flush(generation.current, s);
    },
    [flush],
  );

  const loading = request ? (snapshot ? !snapshot.settled : true) : false;
  return { snapshot, loading, retryChunk, refresh, applyChange };
}
