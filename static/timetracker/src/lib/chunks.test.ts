import { describe, expect, it } from 'vitest';
import { batch, fetchWindow, mapLimit, mergeWorklogs, planChunks, scopeKey, splitIntoChunks } from './chunks';
import { raw } from './testing';
import type { ScopeFilters } from '../types';

const ids = (cs: { startDate: string; endDate: string }[]) => cs.map((c) => `${c.startDate}..${c.endDate}`);

describe('splitIntoChunks', () => {
  it('aligns to ISO weeks and clips to the range', () => {
    const cs = splitIntoChunks({ startDate: '2024-01-03', endDate: '2024-01-16' });
    expect(ids(cs)).toEqual(['2024-01-03..2024-01-07', '2024-01-08..2024-01-14', '2024-01-15..2024-01-16']);
    expect(cs[0].id).toBe('2024-01-03_2024-01-07');
  });

  it('single day and whole week', () => {
    expect(ids(splitIntoChunks({ startDate: '2024-01-10', endDate: '2024-01-10' }))).toEqual(['2024-01-10..2024-01-10']);
    expect(ids(splitIntoChunks({ startDate: '2024-01-08', endDate: '2024-01-14' }))).toEqual(['2024-01-08..2024-01-14']);
  });

  it('a month spans partial first and last weeks', () => {
    const cs = splitIntoChunks({ startDate: '2026-12-01', endDate: '2026-12-31' });
    expect(ids(cs)).toEqual([
      '2026-12-01..2026-12-06',
      '2026-12-07..2026-12-13',
      '2026-12-14..2026-12-20',
      '2026-12-21..2026-12-27',
      '2026-12-28..2026-12-31',
    ]);
  });

  it('further splits by maxDays', () => {
    const cs = splitIntoChunks({ startDate: '2024-01-08', endDate: '2024-01-21' }, 3);
    expect(ids(cs)).toEqual([
      '2024-01-08..2024-01-10',
      '2024-01-11..2024-01-13',
      '2024-01-14..2024-01-14',
      '2024-01-15..2024-01-17',
      '2024-01-18..2024-01-20',
      '2024-01-21..2024-01-21',
    ]);
    expect(splitIntoChunks({ startDate: '2024-01-08', endDate: '2024-01-21' }, 1)).toHaveLength(14);
  });

  it('covers every day exactly once, chunks never cross a Monday', () => {
    const cs = splitIntoChunks({ startDate: '2023-12-20', endDate: '2024-03-05' }, 5);
    let expected = '2023-12-20';
    for (const c of cs) {
      expect(c.startDate).toBe(expected);
      const next = new Date(`${c.endDate}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      expected = next.toISOString().slice(0, 10);
    }
    expect(cs[cs.length - 1].endDate).toBe('2024-03-05');
  });

  it('returns [] for reversed or invalid ranges', () => {
    expect(splitIntoChunks({ startDate: '2024-01-10', endDate: '2024-01-09' })).toEqual([]);
    expect(splitIntoChunks({ startDate: 'x', endDate: '2024-01-09' })).toEqual([]);
  });
});

describe('scopeKey', () => {
  const base: ScopeFilters = { projectKeys: ['B', 'A'], accountIds: ['u2', 'u1'], issueKeys: ['abc-1', 'ABC-2'], commentContains: '  Review ' };

  it('is insensitive to order, case of issue keys and comment whitespace/case', () => {
    const other: ScopeFilters = { projectKeys: ['A', 'B'], accountIds: ['u1', 'u2'], issueKeys: ['ABC-2', 'ABC-1'], commentContains: 'review' };
    expect(scopeKey(base, 'UTC')).toBe(scopeKey(other, 'UTC'));
  });

  it('differs by zone and by filters', () => {
    expect(scopeKey(base, 'UTC')).not.toBe(scopeKey(base, 'Europe/Kyiv'));
    expect(scopeKey(base, 'UTC')).not.toBe(scopeKey({ ...base, accountIds: ['u1'] }, 'UTC'));
    expect(scopeKey(base, 'UTC')).not.toBe(scopeKey({ ...base, commentContains: 'x' }, 'UTC'));
  });

  it('empty filters are equal regardless of duplicates/blank entries', () => {
    const empty: ScopeFilters = { projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' };
    expect(scopeKey(empty, 'UTC')).toBe(scopeKey({ ...empty, issueKeys: [' '], commentContains: '   ' }, 'UTC'));
    expect(scopeKey({ ...empty, projectKeys: ['A', 'A'] }, 'UTC')).toBe(scopeKey({ ...empty, projectKeys: ['A'] }, 'UTC'));
  });
});

describe('planChunks', () => {
  const K = 'k';

  it('fetches everything when nothing is cached', () => {
    const r = planChunks({ startDate: '2024-01-03', endDate: '2024-01-16' }, K, []);
    expect(r.reuse).toEqual([]);
    expect(ids(r.toFetch)).toEqual(['2024-01-03..2024-01-07', '2024-01-08..2024-01-14', '2024-01-15..2024-01-16']);
  });

  it('reuses covering ranges and fetches only the uncovered runs', () => {
    const cached = [
      { scopeKey: K, startDate: '2024-01-08', endDate: '2024-01-14' },
      { scopeKey: 'other', startDate: '2024-01-01', endDate: '2024-01-31' },
      { scopeKey: K, startDate: '2024-02-05', endDate: '2024-02-11' },
    ];
    const r = planChunks({ startDate: '2024-01-03', endDate: '2024-01-20' }, K, cached);
    expect(ids(r.reuse)).toEqual(['2024-01-08..2024-01-14']);
    expect(ids(r.toFetch)).toEqual(['2024-01-03..2024-01-07', '2024-01-15..2024-01-20']);
  });

  it('a sub-range of a cached range needs no fetch', () => {
    const cached = [{ scopeKey: K, startDate: '2024-01-08', endDate: '2024-01-14' }];
    const r = planChunks({ startDate: '2024-01-10', endDate: '2024-01-11' }, K, cached);
    expect(r.reuse).toEqual(cached);
    expect(r.toFetch).toEqual([]);
  });

  it('gaps between cached ranges are split with maxDays', () => {
    const cached = [
      { scopeKey: K, startDate: '2024-01-01', endDate: '2024-01-02' },
      { scopeKey: K, startDate: '2024-01-20', endDate: '2024-01-21' },
    ];
    const r = planChunks({ startDate: '2024-01-01', endDate: '2024-01-21' }, K, cached, 7);
    expect(ids(r.toFetch)).toEqual(['2024-01-03..2024-01-07', '2024-01-08..2024-01-14', '2024-01-15..2024-01-19']);
    expect(r.reuse).toHaveLength(2);
  });

  it('empty for reversed ranges', () => {
    expect(planChunks({ startDate: '2024-01-05', endDate: '2024-01-01' }, K, [])).toEqual({ reuse: [], toFetch: [] });
  });
});

describe('mergeWorklogs', () => {
  it('dedupes by id with the last occurrence winning, sorted by instant then id', () => {
    const a = raw({ id: '10', issueKey: 'A-1', started: '2024-01-02T10:00:00.000+0000', timeSpentSeconds: 60 });
    const b = raw({ id: '9', issueKey: 'A-1', started: '2024-01-02T12:00:00.000+0200' }); // 10:00 UTC, same instant
    const c = raw({ id: '3', issueKey: 'A-1', started: '2024-01-01T23:00:00.000-0500' }); // Jan 2 04:00 UTC
    const a2 = { ...a, timeSpentSeconds: 120 };
    const merged = mergeWorklogs([[a, b], [c], [a2]]);
    expect(merged.map((w) => w.id)).toEqual(['3', '9', '10']);
    expect(merged.find((w) => w.id === '10')!.timeSpentSeconds).toBe(120);
  });

  it('orders numeric ids numerically', () => {
    const s = '2024-01-02T10:00:00.000+0000';
    const merged = mergeWorklogs([[raw({ id: '100', issueKey: 'A-1', started: s }), raw({ id: '20', issueKey: 'A-1', started: s })]]);
    expect(merged.map((w) => w.id)).toEqual(['20', '100']);
  });
});

describe('fetchWindow', () => {
  it('is the chunk day bounds in the zone, padded by a minute', () => {
    const w = fetchWindow({ id: 'x', startDate: '2024-03-04', endDate: '2024-03-10' }, 'Europe/Kyiv');
    expect(w.startedAfter).toBe(Date.UTC(2024, 2, 3, 22, 0) - 60_000);
    expect(w.startedBefore).toBe(Date.UTC(2024, 2, 10, 22, 0) + 60_000);
    const unpadded = fetchWindow({ id: 'x', startDate: '2024-03-04', endDate: '2024-03-04' }, 'UTC', 0);
    expect(unpadded).toEqual({ startedAfter: Date.UTC(2024, 2, 4), startedBefore: Date.UTC(2024, 2, 5) });
  });
});

describe('batch', () => {
  it('splits into groups of at most size', () => {
    expect(batch([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batch([], 20)).toEqual([]);
    expect(batch([1, 2], 0)).toEqual([[1], [2]]);
    expect(batch(Array.from({ length: 45 }, (_, i) => i), 20).map((b) => b.length)).toEqual([20, 20, 5]);
  });
});

describe('mapLimit', () => {
  it('limits concurrency and keeps input order', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const result = await mapLimit([30, 10, 20, 5, 15], 2, async (ms, i) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, ms));
      inFlight--;
      return i * 10;
    });
    expect(result).toEqual([0, 10, 20, 30, 40]);
    expect(maxInFlight).toBe(2);
  });

  it('rejects on the first failure and starts no new calls', async () => {
    const started: number[] = [];
    await expect(
      mapLimit([1, 2, 3, 4, 5], 1, async (n) => {
        started.push(n);
        if (n === 2) throw new Error('boom');
        return n;
      }),
    ).rejects.toThrow('boom');
    await new Promise((r) => setTimeout(r, 5));
    expect(started).toEqual([1, 2]);
  });

  it('handles empty input', async () => {
    expect(await mapLimit([], 3, async (x) => x)).toEqual([]);
  });
});
