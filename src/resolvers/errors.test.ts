import { describe, expect, it } from 'vitest';
import { fail, mapJiraError, parseJiraErrorBody, ResolverFailure, toApiError } from './errors';

const body = (errorMessages: string[] = [], errors: Record<string, string> = {}) =>
  JSON.stringify({ errorMessages, errors });

describe('parseJiraErrorBody', () => {
  it('collects errorMessages and field errors', () => {
    const parsed = parseJiraErrorBody(body(['First problem'], { timeSpent: 'Must be positive' }));
    expect(parsed.structured).toBe(true);
    expect(parsed.messages).toEqual(['First problem', 'timeSpent: Must be positive']);
    expect(parsed.fieldKeys).toEqual(['timeSpent']);
    expect(parsed.fieldMessages).toEqual(['Must be positive']);
  });

  it('reads the gateway {message} shape', () => {
    expect(parseJiraErrorBody('{"message":"Rate limit exceeded"}').messages).toEqual(['Rate limit exceeded']);
  });

  it('turns an HTML page into a trimmed plain excerpt', () => {
    const parsed = parseJiraErrorBody('<html><body><h1>Bad gateway</h1>  <p>oops</p></body></html>');
    expect(parsed.structured).toBe(false);
    expect(parsed.messages).toEqual(['Bad gateway oops']);
  });

  it('clips very long messages', () => {
    const parsed = parseJiraErrorBody('x'.repeat(5000));
    expect(parsed.messages[0].length).toBeLessThanOrEqual(300);
  });

  it('handles empty bodies', () => {
    expect(parseJiraErrorBody('').messages).toEqual([]);
  });
});

describe('mapJiraError', () => {
  it('401 -> UNAUTHENTICATED', () => {
    const e = mapJiraError(401, '', 'load worklogs');
    expect(e.code).toBe('UNAUTHENTICATED');
    expect(e.retryable).toBe(false);
    expect(e.status).toBe(401);
  });

  it('403 -> PERMISSION_DENIED with the operation in the message', () => {
    const e = mapJiraError(403, body(['Forbidden']), 'log time on this issue');
    expect(e.code).toBe('PERMISSION_DENIED');
    expect(e.message).toBe('Jira did not let you log time on this issue: you do not have permission.');
    expect(e.details).toEqual(['Forbidden']);
  });

  it('404 -> NOT_FOUND', () => {
    expect(mapJiraError(404, body(['Issue does not exist or you do not have permission to see it.']), 'edit this worklog').code).toBe(
      'NOT_FOUND',
    );
  });

  it.each([429, 503])('%i after retries -> RATE_LIMITED, retryable', (status) => {
    const e = mapJiraError(status, '', 'load worklogs');
    expect(e.code).toBe('RATE_LIMITED');
    expect(e.retryable).toBe(true);
  });

  it.each([500, 502, 504])('%i -> JIRA_ERROR, retryable', (status) => {
    const e = mapJiraError(status, '<html>Internal error</html>', 'search issues');
    expect(e.code).toBe('JIRA_ERROR');
    expect(e.retryable).toBe(true);
    expect(e.message).toContain(`HTTP ${status}`);
    expect(e.message).not.toContain('<html>');
    expect(e.details).toEqual(['Internal error']);
  });

  it('other 4xx -> JIRA_ERROR, not retryable', () => {
    const e = mapJiraError(409, '', 'edit this worklog');
    expect(e.code).toBe('JIRA_ERROR');
    expect(e.retryable).toBe(false);
  });

  describe('400 heuristics', () => {
    it.each([
      [body([], { timeLogging: 'Time tracking is disabled.' })],
      [body(['Time Tracking is disabled.'])],
      [body(['Time tracking is not enabled on this instance.'])],
      [body(['You cannot log work because time tracking is turned off.'])],
      [body(['Logging work is disabled because Time Tracking is OFF'])],
    ])('TIME_TRACKING_DISABLED for %s', (text) => {
      const e = mapJiraError(400, text, 'log time on this issue');
      expect(e.code).toBe('TIME_TRACKING_DISABLED');
      expect(e.message).toContain('Time tracking is disabled');
    });

    it.each([
      [body(['You do not have the permission to associate a worklog to this issue.'])],
      [body([], { worklog: 'You do not have permission to edit this worklog' })],
      [body(['You are not allowed to do this'])],
    ])('PERMISSION_DENIED for %s', (text) => {
      const e = mapJiraError(400, text, 'log time on this issue');
      expect(e.code).toBe('PERMISSION_DENIED');
      expect(e.message).toBe('Jira did not let you log time on this issue: you do not have permission.');
      expect(e.details?.length).toBeGreaterThan(0);
    });

    it.each([
      [body(['Can not edit worklog: issue is not editable.'])],
      [body(['The issue is closed.'])],
      [body(['This transition is blocked by the workflow'])],
      [body(['Issue cannot be edited in its current status'])],
    ])('ISSUE_NOT_EDITABLE for %s', (text) => {
      expect(mapJiraError(400, text, 'edit this worklog').code).toBe('ISSUE_NOT_EDITABLE');
    });

    it('other field errors -> VALIDATION with readable message and details', () => {
      const e = mapJiraError(400, body([], { timeLogged: 'You must indicate the time spent working.' }), 'log time on this issue');
      expect(e.code).toBe('VALIDATION');
      expect(e.retryable).toBe(false);
      expect(e.message).toBe('Jira rejected the request to log time on this issue: You must indicate the time spent working.');
      expect(e.details).toEqual(['timeLogged: You must indicate the time spent working.']);
    });

    it('unknown wording still yields VALIDATION', () => {
      const e = mapJiraError(400, body(['Something entirely new happened']), 'search issues');
      expect(e.code).toBe('VALIDATION');
      expect(e.message).toBe('Jira rejected the request to search issues: Something entirely new happened');
    });

    it('400 without a body -> VALIDATION with a generic message', () => {
      const e = mapJiraError(400, '', 'search issues');
      expect(e).toMatchObject({ code: 'VALIDATION', message: 'Jira rejected the request to search issues.' });
      expect(e.details).toBeUndefined();
    });

    it('never puts a raw non-JSON body in the message', () => {
      const e = mapJiraError(400, '<html><body>Bad <b>request</b></body></html>', 'search issues');
      expect(e.message).toBe('Jira rejected the request to search issues.');
      expect(e.details).toEqual(['Bad request']);
    });
  });

  it('403 that mentions disabled time tracking -> TIME_TRACKING_DISABLED', () => {
    expect(mapJiraError(403, body(['Time tracking is disabled']), 'log time on this issue').code).toBe(
      'TIME_TRACKING_DISABLED',
    );
  });
});

describe('toApiError', () => {
  it('passes ResolverFailure errors through', () => {
    const f = fail('NOT_OWN_WORKLOG', 'nope', { status: 400, details: ['x'] });
    expect(f).toBeInstanceOf(ResolverFailure);
    expect(toApiError(f)).toEqual({ code: 'NOT_OWN_WORKLOG', message: 'nope', retryable: false, status: 400, details: ['x'] });
  });

  it('hides unexpected exceptions behind UNKNOWN', () => {
    const e = toApiError(new TypeError('cannot read properties of undefined'));
    expect(e.code).toBe('UNKNOWN');
    expect(e.message).not.toContain('undefined');
  });
});
