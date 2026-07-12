// Error model of the backend. Pure module (no Forge imports) so it can be unit-tested.
//
// Every failure inside a resolver is raised as a ResolverFailure carrying an
// ApiError; the resolver wrapper (handlers.ts) turns it into the
// { ok: false, error } envelope. Nothing is ever thrown out of a resolver.
import type { ApiError, ErrorCode } from '../shared/contract';

export class ResolverFailure extends Error {
  readonly error: ApiError;
  constructor(error: ApiError) {
    super(error.message);
    this.name = 'ResolverFailure';
    this.error = error;
  }
}

export function fail(
  code: ErrorCode,
  message: string,
  opts: { retryable?: boolean; status?: number; details?: string[] } = {},
): ResolverFailure {
  const error: ApiError = { code, message, retryable: opts.retryable ?? false };
  if (opts.status !== undefined) error.status = opts.status;
  if (opts.details && opts.details.length > 0) error.details = opts.details;
  return new ResolverFailure(error);
}

export function badRequest(message: string): ResolverFailure {
  return fail('BAD_REQUEST', `Invalid request: ${message}`);
}

export function deadlineFailure(operation: string): ResolverFailure {
  return fail(
    'DEADLINE',
    `Jira is responding slowly, so the app stopped before the time limit while trying to ${operation}. Try again.`,
    { retryable: true },
  );
}

/**
 * A write whose outcome is unknown (the request may have reached Jira, but no
 * usable answer came back). Not retryable: blindly repeating a create could
 * log the same time twice.
 */
export function unknownOutcomeFailure(operation: string, status?: number): ResolverFailure {
  return fail(
    'JIRA_ERROR',
    `The app could not confirm whether Jira managed to ${operation}. Reload the report to check before trying again.`,
    { retryable: false, status },
  );
}

/**
 * True for the error api.asUser() throws when the current user has not yet
 * granted the app access to Jira on their behalf (NeedsAuthenticationError,
 * name NEEDS_AUTHENTICATION_ERR). It must propagate out of the resolver
 * unchanged: the Forge platform reacts to it by showing the user the consent
 * ('Allow access') screen. Swallowing it into an envelope would lock the user
 * out of the app for good.
 */
export function isConsentRequiredError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'NEEDS_AUTHENTICATION_ERR';
}

/** Normalise anything caught in a resolver into an ApiError. */
export function toApiError(e: unknown): ApiError {
  if (e instanceof ResolverFailure) return e.error;
  return {
    code: 'UNKNOWN',
    message: 'Something went wrong in the Time Report app. Try again; if it keeps happening, contact the app maintainer.',
    retryable: false,
  };
}

// ---------------------------------------------------------------------------
// Jira error bodies
// ---------------------------------------------------------------------------

const MAX_DETAIL_LENGTH = 300;
const MAX_MESSAGE_DETAIL_LENGTH = 400;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface ParsedJiraError {
  /** Human-readable messages, field errors prefixed with "field: ". */
  messages: string[];
  /** Field names from `errors` (e.g. "timeLogging"). */
  fieldKeys: string[];
  /** Field error texts without the field prefix. */
  fieldMessages: string[];
  /** True when the body was JSON in one of Jira's known shapes. */
  structured: boolean;
}

/**
 * Parse Jira's error body: {"errorMessages": [...], "errors": {"field": "msg"}}
 * (and the gateway shape {"message": "..."}). Non-JSON bodies (HTML error
 * pages) yield a single trimmed, tag-stripped message.
 */
export function parseJiraErrorBody(bodyText: string): ParsedJiraError {
  const result: ParsedJiraError = { messages: [], fieldKeys: [], fieldMessages: [], structured: false };
  const text = (bodyText ?? '').trim();
  if (!text) return result;

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }

  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const body = json as Record<string, unknown>;
    if (Array.isArray(body.errorMessages)) {
      result.structured = true;
      for (const m of body.errorMessages) {
        if (typeof m === 'string' && m.trim()) result.messages.push(clip(m.trim(), MAX_DETAIL_LENGTH));
      }
    }
    if (body.errors && typeof body.errors === 'object' && !Array.isArray(body.errors)) {
      result.structured = true;
      for (const [field, value] of Object.entries(body.errors as Record<string, unknown>)) {
        const msg = typeof value === 'string' ? value.trim() : JSON.stringify(value);
        if (!msg) continue;
        result.fieldKeys.push(field);
        result.fieldMessages.push(clip(msg, MAX_DETAIL_LENGTH));
        result.messages.push(clip(`${field}: ${msg}`, MAX_DETAIL_LENGTH));
      }
    }
    if (typeof body.message === 'string' && body.message.trim()) {
      result.structured = true;
      result.messages.push(clip(body.message.trim(), MAX_DETAIL_LENGTH));
    }
    if (result.structured) return result;
  }

  // Unknown body (HTML page, plain text): keep a trimmed, readable excerpt for details only.
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (plain) result.messages.push(clip(plain, MAX_DETAIL_LENGTH));
  return result;
}

// ---------------------------------------------------------------------------
// Heuristics for 400/403 answers
// ---------------------------------------------------------------------------

interface ErrorRule {
  code: ErrorCode;
  /** HTTP statuses the rule applies to (default: 400 and 403). */
  statuses?: number[];
  /**
   * Patterns tested against every message with quoted values removed, so a
   * project key, issue key or JQL value that happens to contain a word such as
   * "closed" or "workflow" cannot trigger a rule.
   */
  patterns?: RegExp[];
  /** Patterns tested against the messages as Jira sent them (quotes included). */
  rawPatterns?: RegExp[];
}

/**
 * Classification of 400/403 answers by their wording, first match wins.
 *
 * NOTE: Jira's exact error wording is NOT a stable API and differs between
 * sites, languages and releases. These rules are best-effort; anything
 * unmatched still gets a sensible code (VALIDATION for 400,
 * PERMISSION_DENIED for 403). Extend this table when you meet new wording.
 *
 * The field key of a field error is deliberately NOT used on its own: Jira
 * reports both "time tracking is disabled" and "You do not have the permission
 * to associate a worklog to this issue." under errors.timeLogging, so the key
 * says nothing about the cause; only the wording does.
 */
const ERROR_RULES: ErrorRule[] = [
  {
    code: 'TIME_TRACKING_DISABLED',
    patterns: [
      /time[ -]?tracking\b[^.]*\b(disabled|not enabled|not turned on|turned off|switched off|off|unavailable)\b/i,
      /\b(disabled|not enabled|turned off|switched off)\b[^.]*\btime[ -]?tracking\b/i,
    ],
    // With time tracking off, the worklog JQL fields disappear from search:
    // "Field 'worklogDate' does not exist or you do not have permission to view it."
    rawPatterns: [/\bfield\s+['"]?worklog(Date|Author)['"]?\s+does not exist\b/i],
  },
  {
    code: 'ISSUE_NOT_EDITABLE',
    patterns: [
      /\bnot editable\b/i,
      /\b(can ?not|cannot|unable to|can't) be (edited|modified|changed)\b/i,
      /\b(issue|it) is (closed|resolved)\b/i,
      /\b(blocked|prevented|not allowed|does not allow|doesn't allow)\b[^.]*\bworkflow\b/i,
      /\bworkflow\b[^.]*\b(blocks|prevents|does not allow|doesn't allow|not allowed)\b/i,
    ],
  },
  {
    // JQL value errors ("The value 'XYZ' does not exist for the field
    // 'project'.", "An issue with key 'ABC-9' does not exist for field
    // 'issueKey'.") often end with "or you do not have permission to view it";
    // they are a bad filter value, not a refused action.
    code: 'VALIDATION',
    statuses: [400],
    patterns: [/\bdoes not exist\b/i],
  },
  {
    code: 'PERMISSION_DENIED',
    patterns: [/permission/i, /\bnot (allowed|authori[sz]ed)\b/i],
  },
];

/** Replace quoted values ('ABC', "CLOSED-1") with empty quotes; apostrophes inside words (can't) stay. */
function withoutQuotedValues(message: string): string {
  return message.replace(/(^|[\s(\[{:=,])(['"])[^'"]*\2(?=$|[\s)\]}.,:;!?])/g, '$1$2$2');
}

function classify(status: number, parsed: ParsedJiraError): ErrorCode | null {
  const unquoted = parsed.messages.map(withoutQuotedValues);
  for (const rule of ERROR_RULES) {
    if (!(rule.statuses ?? [400, 403]).includes(status)) continue;
    if (rule.rawPatterns?.some((p) => parsed.messages.some((m) => p.test(m)))) return rule.code;
    if (rule.patterns?.some((p) => unquoted.some((m) => p.test(m)))) return rule.code;
  }
  return null;
}

function readable(parsed: ParsedJiraError): string {
  // Prefer field messages without the technical field name for the visible message.
  const parts = parsed.structured
    ? [...parsed.messages.filter((m) => !parsed.fieldKeys.some((k) => m.startsWith(`${k}: `))), ...parsed.fieldMessages]
    : [];
  return clip(parts.join(' '), MAX_MESSAGE_DETAIL_LENGTH);
}

/**
 * Map a non-2xx Jira answer to an ApiError. `operation` is a verb phrase such
 * as "log time on this issue" or "load worklogs" and is used in messages:
 * "Jira did not let you log time on this issue: ...". The raw body never goes
 * into `message`; the parsed Jira messages go into `details`.
 */
export function mapJiraError(status: number, bodyText: string, operation: string): ApiError {
  const parsed = parseJiraErrorBody(bodyText);
  const details = parsed.messages.length > 0 ? parsed.messages : undefined;
  const make = (code: ErrorCode, message: string, retryable = false): ApiError => {
    const error: ApiError = { code, message, retryable, status };
    if (details) error.details = details;
    return error;
  };

  if (status === 401) {
    // Forge answers 401 'Unauthorized; scope does not match' when the installed
    // app lacks an OAuth scope (e.g. write:jira-work before the admin ran
    // 'forge install --upgrade'). Reloading the page would not help.
    if (parsed.messages.some((m) => /\bscope\b/i.test(m))) {
      return make(
        'PERMISSION_DENIED',
        `The app is missing a Jira permission (OAuth scope) needed to ${operation}. Ask a Jira admin to update the app.`,
      );
    }
    return make('UNAUTHENTICATED', 'Your Jira session has expired or you are not logged in. Reload the page and try again.');
  }
  if (status === 404) {
    return make(
      'NOT_FOUND',
      `Jira could not find what was needed to ${operation}. The issue or worklog may have been deleted or moved, or you may not have access to it.`,
    );
  }
  if (status === 429 || status === 503) {
    return make(
      'RATE_LIMITED',
      `Jira is receiving too many requests, so the app could not ${operation}. Wait a moment and try again.`,
      true,
    );
  }
  if (status === 400 || status === 403) {
    const code = classify(status, parsed) ?? (status === 403 ? 'PERMISSION_DENIED' : 'VALIDATION');
    switch (code) {
      case 'TIME_TRACKING_DISABLED':
        return make(
          code,
          `Time tracking is disabled on this Jira site, so you cannot ${operation}. Ask a Jira admin to turn time tracking on.`,
        );
      case 'PERMISSION_DENIED':
        return make(code, `Jira did not let you ${operation}: you do not have permission.`);
      case 'ISSUE_NOT_EDITABLE':
        return make(
          code,
          `Jira did not let you ${operation}: the issue is in a status that does not allow changes (for example, it is closed).`,
        );
      default: {
        const text = readable(parsed);
        return make(
          'VALIDATION',
          text ? `Jira rejected the request to ${operation}: ${text}` : `Jira rejected the request to ${operation}.`,
        );
      }
    }
  }
  if (status >= 500) {
    return make('JIRA_ERROR', `Jira had a problem and could not ${operation} (HTTP ${status}). Try again in a moment.`, true);
  }
  return make('JIRA_ERROR', `Jira could not ${operation} (HTTP ${status}).`);
}
