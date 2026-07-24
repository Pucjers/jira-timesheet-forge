import { route } from '@forge/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, FakeJira } from '../test/fakeJira';
import { ResolverFailure } from './errors';
import {
  Deadline,
  INVOCATION_BUDGET_MS,
  jiraRequest,
  mapLimit,
  MAX_ATTEMPTS,
  MAX_BACKOFF_MS,
  retryDelayMs,
  setClock,
  setTransport,
} from './jira';

let jira: FakeJira;
let clock: FakeClock;

beforeEach(() => {
  jira = new FakeJira();
  clock = new FakeClock();
  setTransport(jira.transport);
  setClock(clock);
});

afterEach(() => {
  setTransport(null);
  setClock(null);
});

async function failureOf(p: Promise<unknown>): Promise<ResolverFailure> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ResolverFailure);
    return e as ResolverFailure;
  }
  throw new Error('expected the request to fail');
}

const get = (deadline = new Deadline()) =>
  jiraRequest({ method: 'GET', path: route`/rest/api/3/myself`, operation: 'load your Jira profile', deadline });

describe('jiraRequest', () => {
  it('parses JSON on success', async () => {
    jira.on('GET', /myself/, { body: { accountId: 'a1' } });
    await expect(get()).resolves.toEqual({ accountId: 'a1' });
    expect(clock.sleeps).toEqual([]);
  });

  it.each(['GET', 'POST', 'PUT', 'DELETE'] as const)('sends %s with a JSON body when given', async (method) => {
    jira.on(method, /x/, { body: { ok: true } });
    await jiraRequest({ method, path: route`/x`, body: { a: 1 }, operation: 'do it', deadline: new Deadline() });
    expect(jira.requests).toEqual([{ method, path: '/x', body: { a: 1 } }]);
  });

  it('returns undefined for 204 and empty 200 answers', async () => {
    jira.on('DELETE', /x/, { status: 204 });
    jira.on('GET', /x/, { status: 200, body: '' });
    const d = new Deadline();
    await expect(jiraRequest({ method: 'DELETE', path: route`/x`, operation: 'delete', deadline: d })).resolves.toBeUndefined();
    await expect(jiraRequest({ method: 'GET', path: route`/x`, operation: 'read', deadline: d })).resolves.toBeUndefined();
  });

  it('fails with JIRA_ERROR on a non-JSON success body', async () => {
    jira.on('GET', /myself/, { body: '<html>login</html>' });
    expect((await failureOf(get())).error.code).toBe('JIRA_ERROR');
  });

  it('maps a non-retryable error without retrying', async () => {
    jira.on('GET', /myself/, { status: 403, body: { errorMessages: ['Nope'] } });
    const f = await failureOf(get());
    expect(f.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, details: ['Nope'] });
    expect(jira.requests).toHaveLength(1);
  });

  it('retries 429 with exponential backoff, then succeeds', async () => {
    jira.on('GET', /myself/, { status: 429 }, { status: 429 }, { status: 429 }, { body: { accountId: 'a1' } });
    await expect(get()).resolves.toEqual({ accountId: 'a1' });
    expect(clock.sleeps).toEqual([500, 1000, 2000]);
  });

  it('honours Retry-After (seconds) on 503', async () => {
    jira.on('GET', /myself/, { status: 503, headers: { 'Retry-After': '3' } }, { body: {} });
    await get();
    expect(clock.sleeps).toEqual([3000]);
  });

  it('gives up after MAX_ATTEMPTS with RATE_LIMITED', async () => {
    jira.on('GET', /myself/, { status: 429 });
    const f = await failureOf(get(new Deadline(10 * 60_000)));
    expect(f.error).toMatchObject({ code: 'RATE_LIMITED', retryable: true, status: 429 });
    expect(jira.requests).toHaveLength(MAX_ATTEMPTS);
    expect(clock.sleeps).toHaveLength(MAX_ATTEMPTS - 1);
    expect(Math.max(...clock.sleeps)).toBeLessThanOrEqual(MAX_BACKOFF_MS);
  });

  it('fails with DEADLINE instead of sleeping past the deadline', async () => {
    jira.on('GET', /myself/, { status: 429, headers: { 'Retry-After': '5' } });
    const deadline = new Deadline(4000);
    const f = await failureOf(get(deadline));
    expect(f.error).toMatchObject({ code: 'DEADLINE', retryable: true });
    expect(clock.sleeps).toEqual([]);
    expect(jira.requests).toHaveLength(1);
  });

  it('stops retrying once the remaining budget is too small for the next backoff', async () => {
    jira.on('GET', /myself/, { status: 429 });
    // Sleeps would be 500, 1000, 2000, ...: a 3000 ms budget fits the first two only.
    const f = await failureOf(get(new Deadline(3000)));
    expect(f.error.code).toBe('DEADLINE');
    expect(clock.sleeps).toEqual([500, 1000]);
  });

  it('does not start a request after the deadline has passed', async () => {
    jira.on('GET', /myself/, { body: {} });
    const deadline = new Deadline(1000);
    clock.advance(1000);
    expect((await failureOf(get(deadline))).error.code).toBe('DEADLINE');
    expect(jira.requests).toHaveLength(0);
  });

  it('maps a transport exception to a retryable JIRA_ERROR', async () => {
    setTransport(async () => {
      throw new Error('socket hang up');
    });
    const f = await failureOf(get());
    expect(f.error).toMatchObject({ code: 'JIRA_ERROR', retryable: true });
    expect(f.error.message).not.toContain('socket');
  });
});

describe('retryDelayMs', () => {
  it('uses exponential backoff capped at MAX_BACKOFF_MS plus jitter', () => {
    expect(retryDelayMs(1, null, 0)).toBe(500);
    expect(retryDelayMs(3, null, 0)).toBe(2000);
    expect(retryDelayMs(10, null, 0)).toBe(MAX_BACKOFF_MS);
    expect(retryDelayMs(1, null, 0.5)).toBe(650);
  });

  it('prefers Retry-After seconds, capped', () => {
    expect(retryDelayMs(1, '2', 0)).toBe(2000);
    expect(retryDelayMs(1, '120', 0)).toBe(MAX_BACKOFF_MS);
  });

  it('accepts an HTTP-date Retry-After', () => {
    const at = new Date(clock.now() + 4000).toUTCString();
    const delay = retryDelayMs(1, at, 0);
    expect(delay).toBeGreaterThan(2900);
    expect(delay).toBeLessThanOrEqual(4000);
  });

  it('ignores a garbage Retry-After', () => {
    expect(retryDelayMs(2, 'soon', 0)).toBe(1000);
  });
});

describe('Deadline', () => {
  it('defaults to the invocation budget', () => {
    const d = new Deadline();
    expect(d.remainingMs()).toBe(INVOCATION_BUDGET_MS);
    expect(INVOCATION_BUDGET_MS).toBeLessThan(25_000);
    clock.advance(INVOCATION_BUDGET_MS);
    expect(d.isExpired()).toBe(true);
    expect(() => d.check('load worklogs')).toThrow(ResolverFailure);
  });
});

describe('mapLimit', () => {
  it('preserves order and caps concurrency', async () => {
    let inFlight = 0;
    let peak = 0;
    const result = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, (11 - n) % 4));
      inFlight--;
      return n * 2;
    });
    expect(result).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    expect(peak).toBe(3);
  });

  it('handles an empty list', async () => {
    await expect(mapLimit([], 8, async () => 1)).resolves.toEqual([]);
  });

  it('rejects with the first error and stops starting new items', async () => {
    const started: number[] = [];
    await expect(
      mapLimit([1, 2, 3, 4, 5], 1, async (n) => {
        started.push(n);
        if (n === 2) throw new Error('boom');
        return n;
      }),
    ).rejects.toThrow('boom');
    expect(started).toEqual([1, 2]);
  });
});
