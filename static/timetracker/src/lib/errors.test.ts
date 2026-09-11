import { describe, expect, it } from 'vitest';
import { AppError, describeError, fromApiError, toAppError, type ClientErrorCode, type ErrorContext } from './errors';

const ALL_CODES: ClientErrorCode[] = [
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
];
const CONTEXTS: ErrorContext[] = ['load', 'save', 'delete', 'search'];

describe('fromApiError', () => {
  it('copies every field', () => {
    const e = fromApiError({ code: 'VALIDATION', message: 'Bad', retryable: false, status: 400, details: ['Field x is wrong'] });
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: 'VALIDATION', message: 'Bad', retryable: false, status: 400, details: ['Field x is wrong'] });
  });

  it('maps an unexpected code to UNKNOWN', () => {
    const e = fromApiError({ code: 'WHAT' as never, message: 'x', retryable: true });
    expect(e.code).toBe('UNKNOWN');
    expect(e.retryable).toBe(true);
  });
});

describe('toAppError', () => {
  it('passes AppError through', () => {
    const e = new AppError('NOT_FOUND', 'gone');
    expect(toAppError(e)).toBe(e);
  });

  it('converts envelope-like errors', () => {
    expect(toAppError({ code: 'RATE_LIMITED', message: 'slow down', retryable: true }).code).toBe('RATE_LIMITED');
  });

  it('maps invoke() timeouts to INVOCATION_FAILED, retryable', () => {
    for (const msg of ['Function timed out', 'The function invocation timed out after 25s', 'Request timeout', 'time out']) {
      const e = toAppError(new Error(msg));
      expect(e.code).toBe('INVOCATION_FAILED');
      expect(e.retryable).toBe(true);
      expect(e.message).toMatch(/too long/);
      expect(e.message).toMatch(/shorter date range/);
    }
  });

  it('maps other invoke() failures to INVOCATION_FAILED and network errors to NETWORK', () => {
    expect(toAppError(new Error('There was an error invoking the function'))).toMatchObject({ code: 'INVOCATION_FAILED', retryable: true });
    expect(toAppError(new TypeError('Failed to fetch'))).toMatchObject({ code: 'NETWORK', retryable: true });
  });

  it('anything else becomes UNKNOWN with the raw text only in details', () => {
    const e = toAppError(new TypeError("Cannot read properties of undefined (reading 'x')"));
    expect(e.code).toBe('UNKNOWN');
    expect(e.retryable).toBe(false);
    expect(e.message).not.toMatch(/undefined/);
    expect(e.details?.[0]).toMatch(/undefined/);
    expect(toAppError('oops').code).toBe('UNKNOWN');
    expect(toAppError(null).code).toBe('UNKNOWN');
  });
});

describe('describeError', () => {
  it('has a title and description for every code and context', () => {
    for (const code of ALL_CODES) {
      for (const ctx of CONTEXTS) {
        const d = describeError(new AppError(code, 'Server says something.'), ctx);
        expect(d.title.length, `${code}/${ctx}`).toBeGreaterThan(3);
        expect(d.description.length, `${code}/${ctx}`).toBeGreaterThan(3);
      }
    }
  });

  it('specific wording', () => {
    expect(describeError(new AppError('TIME_TRACKING_DISABLED', 'x'), 'save')).toEqual({
      title: 'Time tracking is turned off in Jira',
      description: 'A Jira admin needs to enable time tracking before time can be logged.',
    });
    expect(describeError(new AppError('ISSUE_NOT_EDITABLE', 'x'), 'save')).toEqual({
      title: "This issue can't be changed",
      description: "The issue is in a status (for example Closed) that doesn't allow logging time. Reopen it or choose another issue.",
    });
    expect(describeError(new AppError('PERMISSION_DENIED', 'x'), 'save')).toEqual({
      title: "You can't log time on this issue",
      description: "Jira says you don't have permission. You need the 'Work on issues' permission in this project.",
    });
    expect(describeError(new AppError('UNAUTHENTICATED', 'x'), 'load').description).toBe('Your Jira session has expired. Reload the page.');
  });

  it('retry-oriented wording for transient failures', () => {
    for (const code of ['RATE_LIMITED', 'DEADLINE', 'INVOCATION_FAILED'] as const) {
      expect(describeError(new AppError(code, ''), 'load').description).toMatch(/retry|try again/i);
    }
  });

  it('uses server text for VALIDATION and NOT_OWN_WORKLOG', () => {
    expect(describeError(new AppError('VALIDATION', 'Jira rejected it', { details: ['Time spent is too long.'] }), 'save').description).toBe(
      'Time spent is too long.',
    );
    expect(describeError(new AppError('VALIDATION', 'Started is invalid.'), 'save').description).toBe('Started is invalid.');
    expect(describeError(new AppError('NOT_OWN_WORKLOG', 'Logged by Bob.'), 'delete')).toEqual({
      title: "You can't delete this worklog",
      description: 'Logged by Bob.',
    });
  });
});
