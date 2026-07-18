// Resolver payload validators. Pure module.
//
// The frontend is trusted code, but a malformed payload must still produce a
// clear BAD_REQUEST instead of a confusing Jira error or a crash, and values
// that end up in JQL or URLs are restricted to safe shapes.
import type {
  AddWorklogPayload,
  DeleteWorklogPayload,
  GetWorklogsPayload,
  PickIssuesPayload,
  SearchIssuesPayload,
  UpdateWorklogPayload,
} from '../shared/contract';
import { badRequest } from './errors';

export const MAX_WORKLOG_ISSUE_KEYS = 25;
export const MAX_FILTER_VALUES = 500;
export const MAX_COMMENT_LENGTH = 10_000;
export const MAX_COMMENT_FILTER_LENGTH = 1_000;
export const MAX_QUERY_LENGTH = 200;
export const MAX_PAGE_TOKEN_LENGTH = 4_096;
export const MIN_TIME_SPENT_SECONDS = 60;
export const MAX_TIME_SPENT_SECONDS = 86_400;
/**
 * Upper bound when editing. Worklogs created in Jira itself can be longer than
 * 24 hours (e.g. "1w"); the frontend re-sends such a duration unchanged when
 * only the comment, date or start time is edited, so it must stay accepted.
 */
export const MAX_UPDATE_TIME_SPENT_SECONDS = 7 * 86_400;

export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/i;
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]*$/i;
const ACCOUNT_ID_RE = /^[A-Za-z0-9:_-]{1,128}$/;
const WORKLOG_ID_RE = /^\d{1,20}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Jira's "yyyy-MM-dd'T'HH:mm:ss.SSSZ", e.g. 2024-03-05T23:30:00.000+0200. */
const STARTED_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})([+-])(\d{2})(\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadObject(payload: unknown): Record<string, unknown> {
  if (payload === undefined || payload === null) return {};
  if (!isRecord(payload)) throw badRequest('the payload must be an object.');
  return payload;
}

function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** True for a yyyy-mm-dd string that names a real calendar date. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  return !!m && isRealDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** True for Jira's started format with a real date, time and UTC offset. */
export function isJiraStarted(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = STARTED_RE.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, s, , , oh, om] = m;
  return (
    isRealDate(Number(y), Number(mo), Number(d)) &&
    Number(h) <= 23 &&
    Number(mi) <= 59 &&
    Number(s) <= 59 &&
    Number(oh) <= 14 &&
    Number(om) <= 59
  );
}

function requireDate(obj: Record<string, unknown>, name: string): string {
  const value = obj[name];
  if (!isIsoDate(value)) throw badRequest(`${name} must be a real calendar date in yyyy-mm-dd format.`);
  return value;
}

function optionalString(obj: Record<string, unknown>, name: string, maxLength: number): string | undefined {
  const value = obj[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw badRequest(`${name} must be a string.`);
  if (value.length > maxLength) throw badRequest(`${name} must be at most ${maxLength} characters long.`);
  return value;
}

function optionalStringArray(
  obj: Record<string, unknown>,
  name: string,
  pattern: RegExp,
  what: string,
  maxItems: number = MAX_FILTER_VALUES,
): string[] | undefined {
  const value = obj[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw badRequest(`${name} must be an array of strings.`);
  if (value.length > maxItems) throw badRequest(`${name} must contain at most ${maxItems} items.`);
  for (const item of value) {
    if (typeof item !== 'string') throw badRequest(`${name} must be an array of strings.`);
    if (!pattern.test(item)) throw badRequest(`${name} contains "${item.slice(0, 50)}", which is not a valid ${what}.`);
  }
  return value as string[];
}

function requireEpoch(obj: Record<string, unknown>, name: string): number {
  const value = obj[name];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw badRequest(`${name} must be a finite number (epoch milliseconds).`);
  }
  return value;
}

function requireIssueKey(obj: Record<string, unknown>, name = 'issueKey'): string {
  const value = obj[name];
  if (typeof value !== 'string' || !ISSUE_KEY_RE.test(value)) {
    throw badRequest(`${name} must be a Jira issue key such as "ABC-123".`);
  }
  return value.toUpperCase();
}

function requireWorklogId(obj: Record<string, unknown>): string {
  const value = obj.worklogId;
  if (typeof value !== 'string' || !WORKLOG_ID_RE.test(value)) {
    throw badRequest('worklogId must be a numeric string.');
  }
  return value;
}

function upperUnique(values: string[] | undefined): string[] | undefined {
  return values === undefined ? undefined : [...new Set(values.map((v) => v.toUpperCase()))];
}

// ---------------------------------------------------------------------------
// Per-resolver validators
// ---------------------------------------------------------------------------

/** Resolvers without a payload accept {} (or nothing) and ignore extra keys. */
export function validateEmpty(payload: unknown): Record<string, never> {
  payloadObject(payload);
  return {};
}

export function validateSearchIssues(payload: unknown): SearchIssuesPayload {
  const obj = payloadObject(payload);
  const startDate = requireDate(obj, 'startDate');
  const endDate = requireDate(obj, 'endDate');
  if (startDate > endDate) throw badRequest('startDate must not be after endDate.');
  const out: SearchIssuesPayload = { startDate, endDate };
  const projectKeys = upperUnique(optionalStringArray(obj, 'projectKeys', PROJECT_KEY_RE, 'project key'));
  const accountIds = optionalStringArray(obj, 'accountIds', ACCOUNT_ID_RE, 'account ID');
  const issueKeys = upperUnique(optionalStringArray(obj, 'issueKeys', ISSUE_KEY_RE, 'issue key'));
  const nextPageToken = optionalString(obj, 'nextPageToken', MAX_PAGE_TOKEN_LENGTH);
  if (projectKeys?.length) out.projectKeys = projectKeys;
  if (accountIds?.length) out.accountIds = [...new Set(accountIds)];
  if (issueKeys?.length) out.issueKeys = issueKeys;
  if (nextPageToken) out.nextPageToken = nextPageToken;
  return out;
}

export function validateGetWorklogs(payload: unknown): GetWorklogsPayload {
  const obj = payloadObject(payload);
  if (!Array.isArray(obj.issueKeys)) throw badRequest('issueKeys must be an array of strings.');
  const issueKeys = upperUnique(
    optionalStringArray(obj, 'issueKeys', ISSUE_KEY_RE, 'issue key', MAX_WORKLOG_ISSUE_KEYS),
  ) as string[];
  const startedAfter = requireEpoch(obj, 'startedAfter');
  const startedBefore = requireEpoch(obj, 'startedBefore');
  if (startedAfter > startedBefore) throw badRequest('startedAfter must not be after startedBefore.');
  const out: GetWorklogsPayload = { issueKeys, startedAfter, startedBefore };
  const accountIds = optionalStringArray(obj, 'accountIds', ACCOUNT_ID_RE, 'account ID');
  const commentContains = optionalString(obj, 'commentContains', MAX_COMMENT_FILTER_LENGTH);
  if (accountIds?.length) out.accountIds = [...new Set(accountIds)];
  if (commentContains?.trim()) out.commentContains = commentContains.trim();
  return out;
}

export function validatePickIssues(payload: unknown): PickIssuesPayload {
  const obj = payloadObject(payload);
  if (typeof obj.query !== 'string') throw badRequest('query must be a string.');
  const query = obj.query.trim();
  if (query.length > MAX_QUERY_LENGTH) throw badRequest(`query must be at most ${MAX_QUERY_LENGTH} characters long.`);
  const out: PickIssuesPayload = { query };
  const projectKeys = upperUnique(optionalStringArray(obj, 'projectKeys', PROJECT_KEY_RE, 'project key'));
  if (projectKeys?.length) out.projectKeys = projectKeys;
  return out;
}

export function validateAddWorklog(payload: unknown): AddWorklogPayload {
  return validateWorklogFields(payload, MAX_TIME_SPENT_SECONDS);
}

function validateWorklogFields(payload: unknown, maxSeconds: number): AddWorklogPayload {
  const obj = payloadObject(payload);
  const issueKey = requireIssueKey(obj);
  if (!isJiraStarted(obj.started)) {
    throw badRequest('started must look like "2024-03-05T09:30:00.000+0200" (yyyy-MM-ddTHH:mm:ss.SSS±HHmm).');
  }
  const t = obj.timeSpentSeconds;
  if (
    typeof t !== 'number' ||
    !Number.isInteger(t) ||
    t < MIN_TIME_SPENT_SECONDS ||
    t > maxSeconds
  ) {
    throw badRequest(
      `timeSpentSeconds must be a whole number between ${MIN_TIME_SPENT_SECONDS} (1 minute) and ${maxSeconds} (${maxSeconds / 3600} hours).`,
    );
  }
  const out: AddWorklogPayload = { issueKey, started: obj.started, timeSpentSeconds: t };
  const comment = optionalString(obj, 'comment', MAX_COMMENT_LENGTH);
  if (comment !== undefined) out.comment = comment;
  return out;
}

export function validateUpdateWorklog(payload: unknown): UpdateWorklogPayload {
  const base = validateWorklogFields(payload, MAX_UPDATE_TIME_SPENT_SECONDS);
  return { ...base, worklogId: requireWorklogId(payloadObject(payload)) };
}

export function validateDeleteWorklog(payload: unknown): DeleteWorklogPayload {
  const obj = payloadObject(payload);
  return { issueKey: requireIssueKey(obj), worklogId: requireWorklogId(obj) };
}
