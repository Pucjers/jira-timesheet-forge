// Client-side error type and human-readable messages. Raw Jira responses are
// never shown to users; `details` may be shown in a collapsible section.
import type { ApiError, ErrorCode } from '../types';

export type ClientErrorCode = ErrorCode | 'INVOCATION_FAILED' | 'NETWORK';

export class AppError extends Error {
  readonly code: ClientErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly details?: string[];
  constructor(code: ClientErrorCode, message: string, opts?: { retryable?: boolean; status?: number; details?: string[] }) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.retryable = opts?.retryable ?? false;
    this.status = opts?.status;
    this.details = opts?.details;
  }
}

const KNOWN_CODES: ReadonlySet<string> = new Set<ClientErrorCode>([
  'RATE_LIMITED',
  'DEADLINE',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'TIME_TRACKING_DISABLED',
  'ISSUE_NOT_EDITABLE',
  'VALIDATION',
  'NOT_OWN_WORKLOG',
  'BAD_REQUEST',
  'JIRA_ERROR',
  'UNKNOWN',
  'INVOCATION_FAILED',
  'NETWORK',
]);

/** From a resolver envelope error. */
export function fromApiError(e: ApiError): AppError {
  const code: ClientErrorCode = e && KNOWN_CODES.has(e.code) ? e.code : 'UNKNOWN';
  const details = Array.isArray(e?.details) ? e.details.filter((d) => typeof d === 'string' && d.trim() !== '') : undefined;
  return new AppError(code, typeof e?.message === 'string' && e.message ? e.message : 'Something went wrong.', {
    retryable: e?.retryable === true,
    status: typeof e?.status === 'number' ? e.status : undefined,
    details: details && details.length ? details : undefined,
  });
}

function isApiErrorLike(e: unknown): e is ApiError {
  if (!e || typeof e !== 'object') return false;
  const o = e as Record<string, unknown>;
  return typeof o.code === 'string' && KNOWN_CODES.has(o.code) && typeof o.message === 'string';
}

export const INVOCATION_TIMEOUT_MESSAGE = 'Loading took too long. Try again, or choose a shorter date range.';

/**
 * Normalise anything thrown (AppError, invoke() rejection, TypeError...) into an AppError.
 * invoke() rejections mentioning a timeout -> INVOCATION_FAILED, retryable, message explaining
 * that loading took too long and a retry or a shorter date range helps.
 */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (isApiErrorLike(e)) return fromApiError(e);
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (/time[- ]?out|timed out|time limit|deadline|took too long/i.test(message)) {
    return new AppError('INVOCATION_FAILED', INVOCATION_TIMEOUT_MESSAGE, { retryable: true });
  }
  if (/invok|resolver|bridge/i.test(message)) {
    return new AppError('INVOCATION_FAILED', 'The app could not complete the request. Try again.', {
      retryable: true,
      details: [message],
    });
  }
  if (/failed to fetch|network|load failed|offline/i.test(message)) {
    return new AppError('NETWORK', 'The connection to Jira was interrupted. Check your network and try again.', {
      retryable: true,
    });
  }
  return new AppError('UNKNOWN', 'An unexpected error occurred.', { retryable: false, details: message ? [message] : undefined });
}

export type ErrorContext = 'load' | 'save' | 'delete' | 'search';

interface Described {
  title: string;
  description: string;
}

function serverText(e: AppError): string {
  if (e.details && e.details.length) return e.details.join(' ');
  return e.message;
}

/**
 * Title + description for display, e.g. PERMISSION_DENIED in 'save' ->
 * { title: "You can't log time on this issue", description: "Jira says you don't have permission. You need the 'Work on issues' permission in this project." }.
 * Uses the server message when it is already specific (VALIDATION, NOT_OWN_WORKLOG).
 */
export function describeError(e: AppError, context: ErrorContext): Described {
  const byContext = (m: Record<ErrorContext, Described>): Described => m[context];
  switch (e.code) {
    case 'RATE_LIMITED':
      return byContext({
        load: {
          title: 'Jira is busy right now',
          description: 'Jira asked the app to slow down, so some data was not loaded. Wait a few seconds and retry.',
        },
        save: {
          title: 'Jira is busy right now',
          description: 'Your time was not logged because Jira is limiting requests. Wait a few seconds and try again.',
        },
        delete: {
          title: 'Jira is busy right now',
          description: 'The worklog was not deleted because Jira is limiting requests. Wait a few seconds and try again.',
        },
        search: {
          title: 'Jira is busy right now',
          description: 'Search is paused because Jira is limiting requests. Wait a few seconds and try again.',
        },
      });
    case 'DEADLINE':
      return byContext({
        load: {
          title: 'Jira took too long to answer',
          description: 'Some data could not be loaded in time. Retry; if it keeps happening, choose a shorter date range.',
        },
        save: {
          title: 'Jira took too long to answer',
          description: 'Your change may not have been saved. Refresh the report to check before trying again.',
        },
        delete: {
          title: 'Jira took too long to answer',
          description: 'The worklog may not have been deleted. Refresh the report to check before trying again.',
        },
        search: {
          title: 'Jira took too long to answer',
          description: 'The search did not finish in time. Try again.',
        },
      });
    case 'INVOCATION_FAILED':
      return byContext({
        load: { title: "Some data couldn't be loaded", description: e.message || INVOCATION_TIMEOUT_MESSAGE },
        save: {
          title: "The request didn't finish",
          description: 'Your change may not have been saved. Refresh the report to check before trying again.',
        },
        delete: {
          title: "The request didn't finish",
          description: 'The worklog may not have been deleted. Refresh the report to check before trying again.',
        },
        search: { title: "The search didn't finish", description: 'Try again in a moment.' },
      });
    case 'NETWORK':
      return {
        title: 'Connection problem',
        description:
          context === 'save' || context === 'delete'
            ? 'The connection was interrupted, so your change may not have been saved. Check your network, refresh and try again.'
            : 'The connection was interrupted. Check your network and try again.',
      };
    case 'UNAUTHENTICATED':
      return { title: 'Session expired', description: 'Your Jira session has expired. Reload the page.' };
    case 'PERMISSION_DENIED':
      return byContext({
        load: {
          title: "You don't have access to some of this data",
          description: "Jira says you don't have permission to browse some of these projects or issues. Ask a Jira admin if you need access.",
        },
        save: {
          title: "You can't log time on this issue",
          description: "Jira says you don't have permission. You need the 'Work on issues' permission in this project.",
        },
        delete: {
          title: "You can't delete this worklog",
          description:
            "Jira says you don't have permission. You need the 'Delete own worklogs' permission in this project.",
        },
        search: {
          title: "You can't see these issues",
          description: "Jira says you don't have permission to browse this project.",
        },
      });
    case 'NOT_FOUND':
      return byContext({
        load: {
          title: 'Something no longer exists',
          description: "An issue or worklog was deleted or isn't visible to you any more. Refresh the report.",
        },
        save: {
          title: 'Issue or worklog not found',
          description: "It may have been deleted or moved, or you may no longer have access to it. Refresh and try again.",
        },
        delete: {
          title: 'Worklog not found',
          description: 'It may already have been deleted. Refresh the report to see the current data.',
        },
        search: { title: 'Issue not found', description: "The issue doesn't exist or isn't visible to you." },
      });
    case 'TIME_TRACKING_DISABLED':
      return {
        title: 'Time tracking is turned off in Jira',
        description: 'A Jira admin needs to enable time tracking before time can be logged.',
      };
    case 'ISSUE_NOT_EDITABLE':
      return {
        title: "This issue can't be changed",
        description:
          "The issue is in a status (for example Closed) that doesn't allow logging time. Reopen it or choose another issue.",
      };
    case 'VALIDATION':
      return {
        title: context === 'save' ? 'Jira rejected this worklog' : 'Jira rejected the request',
        description: serverText(e) || 'Check the values and try again.',
      };
    case 'NOT_OWN_WORKLOG':
      return {
        title: context === 'delete' ? "You can't delete this worklog" : "You can't edit this worklog",
        description: e.message || 'You can only change worklogs you logged yourself.',
      };
    case 'BAD_REQUEST':
      return {
        title: 'Something went wrong in the app',
        description: 'The app sent an invalid request. Reload the page; if it keeps happening, tell the app maintainers.',
      };
    case 'JIRA_ERROR':
      return {
        title: 'Jira returned an error',
        description: `${e.message ? `${e.message} ` : ''}${
          context === 'load' ? 'Retry in a moment.' : 'Try again in a moment.'
        }`,
      };
    case 'UNKNOWN':
    default:
      return byContext({
        load: { title: "Data couldn't be loaded", description: e.message || 'An unexpected error occurred. Retry in a moment.' },
        save: { title: "Your time wasn't saved", description: e.message || 'An unexpected error occurred. Try again.' },
        delete: { title: "The worklog wasn't deleted", description: e.message || 'An unexpected error occurred. Try again.' },
        search: { title: "Search didn't work", description: e.message || 'An unexpected error occurred. Try again.' },
      });
  }
}
