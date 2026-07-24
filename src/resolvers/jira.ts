import api, { type Route } from '@forge/api';
import {
  deadlineFailure,
  fail,
  isConsentRequiredError,
  mapJiraError,
  ResolverFailure,
  unknownOutcomeFailure,
} from './errors';

// Low-level Jira Cloud REST v3 access. Every call runs as the current user
// (api.asUser(), never asApp) so native Jira permissions apply: a user only
// sees, logs, edits and deletes what Jira itself allows them to.

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** The subset of a fetch Response this module needs. */
export interface TransportResponse {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** Sends one HTTP request to Jira. Replaceable in tests (see setTransport). */
export type Transport = (method: HttpMethod, path: Route, body?: string) => Promise<TransportResponse>;

/** Time source and sleep. Replaceable in tests (see setClock). */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Uniform random number in [0, 1), used for backoff jitter. */
  random(): number;
}

const forgeTransport: Transport = (method, path, body) =>
  api.asUser().requestJira(path, {
    method,
    headers:
      body === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body }),
  });

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};

let send: Transport = forgeTransport;
let clock: Clock = realClock;

/** Replace the transport (tests). Pass null to restore the Forge transport. */
export function setTransport(transport: Transport | null): void {
  send = transport ?? forgeTransport;
}

/** Replace the clock (tests). Pass null to restore the real clock. */
export function setClock(c: Clock | null): void {
  clock = c ?? realClock;
}

// ---------------------------------------------------------------------------
// Per-invocation deadline
// ---------------------------------------------------------------------------

/**
 * Forge kills a resolver invocation after 25 s. Each resolver call gets a
 * ~20 s budget; retries and new per-issue requests stop early with a
 * retryable DEADLINE error instead of being killed mid-way (which the
 * frontend would only see as an opaque invocation failure).
 */
export const INVOCATION_BUDGET_MS = 20_000;

export class Deadline {
  private readonly endsAt: number;
  constructor(budgetMs: number = INVOCATION_BUDGET_MS) {
    this.endsAt = clock.now() + budgetMs;
  }
  remainingMs(): number {
    return this.endsAt - clock.now();
  }
  isExpired(): boolean {
    return this.remainingMs() <= 0;
  }
  /** Throw a DEADLINE failure when the budget is used up. */
  check(operation: string): void {
    if (this.isExpired()) throw deadlineFailure(operation);
  }
}

// ---------------------------------------------------------------------------
// Retry
// ---------------------------------------------------------------------------

export const MAX_ATTEMPTS = 6;
export const MAX_BACKOFF_MS = 8000;
const BASE_BACKOFF_MS = 500;
const MAX_JITTER_MS = 300;
/**
 * A retry is only worth sleeping for when, after the sleep, there is still
 * this much budget left for the request itself; otherwise fail with DEADLINE
 * right away instead of sleeping and then giving up.
 */
export const MIN_REQUEST_BUDGET_MS = 1000;

/** Delay before the next attempt: Retry-After when given, else exponential backoff; plus jitter. */
export function retryDelayMs(attempt: number, retryAfterHeader: string | null, random: number): number {
  let base = BASE_BACKOFF_MS * 2 ** (attempt - 1);
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      base = seconds * 1000;
    } else {
      const at = Date.parse(retryAfterHeader);
      if (Number.isFinite(at)) base = Math.max(0, at - clock.now());
    }
  }
  return Math.min(base, MAX_BACKOFF_MS) + random * MAX_JITTER_MS;
}

export interface RequestOptions {
  method: HttpMethod;
  path: Route;
  body?: unknown;
  /** Verb phrase for error messages, e.g. "log time on this issue". */
  operation: string;
  deadline: Deadline;
  /**
   * True when repeating the request cannot change data twice. Defaults to true
   * for GET/PUT/DELETE and false for POST; pass true for read-only POSTs such as
   * the JQL search. A non-idempotent request (creating a worklog) is retried on
   * 429 only (Jira rejected it before doing anything), and a failure after it
   * may have reached Jira is reported as non-retryable with an
   * 'unknown outcome' message, so the user cannot log the same time twice.
   */
  idempotent?: boolean;
}

/**
 * One Jira request with retries. Jira Cloud rate-limits bursts with 429 (and
 * occasionally 503): those are retried (503 only for idempotent requests, see
 * RequestOptions.idempotent), honouring Retry-After when present,
 * otherwise exponential backoff + jitter, up to MAX_ATTEMPTS. A retry whose
 * sleep would cross the invocation deadline is not attempted; the call fails
 * with DEADLINE (retryable) instead.
 *
 * Resolves with the parsed JSON body, or undefined for empty answers (204).
 * Rejects with a ResolverFailure (see errors.ts) for every failure.
 */
export async function jiraRequest<T = unknown>(opts: RequestOptions): Promise<T> {
  const { method, path, operation, deadline } = opts;
  const idempotent = opts.idempotent ?? method !== 'POST';
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);

  for (let attempt = 1; ; attempt++) {
    deadline.check(operation);

    let res: TransportResponse;
    try {
      res = await send(method, path, body);
    } catch (e) {
      if (e instanceof ResolverFailure) throw e;
      // The user has not granted the app access yet: let Forge show the consent screen.
      if (isConsentRequiredError(e)) throw e;
      if (!idempotent) throw unknownOutcomeFailure(operation);
      throw fail('JIRA_ERROR', `Could not reach Jira to ${operation}. Check your connection and try again.`, {
        retryable: true,
      });
    }

    if (res.status >= 200 && res.status < 300) {
      let text: string;
      try {
        text = res.status === 204 ? '' : await res.text();
      } catch {
        if (!idempotent) throw unknownOutcomeFailure(operation, res.status);
        throw fail('JIRA_ERROR', `The answer from Jira was cut off while trying to ${operation}. Try again.`, {
          status: res.status,
          retryable: true,
        });
      }
      if (!text.trim()) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        if (!idempotent) throw unknownOutcomeFailure(operation, res.status);
        throw fail('JIRA_ERROR', `Jira sent an unexpected answer while trying to ${operation}.`, {
          status: res.status,
        });
      }
    }

    // 429 means Jira refused the request without processing it; a 503 is only
    // retried for idempotent requests because a create may have gone through.
    const retryable = res.status === 429 || (res.status === 503 && idempotent);
    if (retryable && attempt < MAX_ATTEMPTS) {
      const delay = retryDelayMs(attempt, res.headers.get('Retry-After'), clock.random());
      if (delay + MIN_REQUEST_BUDGET_MS >= deadline.remainingMs()) throw deadlineFailure(operation);
      await clock.sleep(delay);
      continue;
    }

    if (!idempotent && res.status >= 500) throw unknownOutcomeFailure(operation, res.status);

    let text = '';
    try {
      text = await res.text();
    } catch {
      text = '';
    }
    throw new ResolverFailure(mapJiraError(res.status, text, operation));
  }
}

// ---------------------------------------------------------------------------
// Concurrency
// ---------------------------------------------------------------------------

/**
 * Maximum Jira requests in flight per invocation. A full-month report hit
 * HTTP 429 from Jira before concurrency was capped; 8 keeps bursts under the
 * rate limit while staying fast. The next failure mode after rate limiting is
 * the 25 s Forge timeout, which is why the frontend sends at most 20 issues
 * per getWorklogs call and the backend enforces a per-invocation deadline.
 */
export const JIRA_CONCURRENCY = 8;

/** Run `fn` over `items` with at most `limit` calls in flight, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (e) {
        // Stop handing out new items once one failed; the error is reported once.
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
