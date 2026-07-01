// Resolver contract shared by the backend (src/) and the Custom UI frontend
// (static/timetracker/). TYPES ONLY: this file must never contain runtime code,
// because the frontend imports it with `import type` across the package
// boundary and the Forge bundler compiles it into the function as well.
//
// Every resolver returns a ResolverResult envelope instead of throwing, so the
// frontend always receives a machine-readable error code and a human-readable
// message (Forge collapses thrown errors into an opaque string).

// ---------------------------------------------------------------------------
// Envelope and errors
// ---------------------------------------------------------------------------

export type ErrorCode =
  /** Jira kept answering 429/503 and the retry budget ran out. Safe to retry. */
  | 'RATE_LIMITED'
  /** The resolver stopped early to stay inside the 25 s Forge timeout. Safe to retry. */
  | 'DEADLINE'
  /** The current user is not logged in or the token expired (401). */
  | 'UNAUTHENTICATED'
  /** Jira refused the action for this user (403, or a 400 that says so). */
  | 'PERMISSION_DENIED'
  /** Issue or worklog does not exist or is not visible to this user (404). */
  | 'NOT_FOUND'
  /** Time tracking is switched off on the Jira site. */
  | 'TIME_TRACKING_DISABLED'
  /** The issue is in a status that does not allow edits (e.g. Closed). */
  | 'ISSUE_NOT_EDITABLE'
  /** Jira rejected one or more fields (400 with field errors). */
  | 'VALIDATION'
  /** The user tried to edit or delete a worklog that someone else authored. */
  | 'NOT_OWN_WORKLOG'
  /** The resolver payload itself was malformed (a bug in the frontend). */
  | 'BAD_REQUEST'
  /** Any other non-2xx answer from Jira. */
  | 'JIRA_ERROR'
  /** Unexpected exception in the resolver. */
  | 'UNKNOWN';

export interface ApiError {
  code: ErrorCode;
  /** Human-readable, English, safe to show to the end user as-is. */
  message: string;
  /** True when simply repeating the same call may succeed. */
  retryable: boolean;
  /** HTTP status returned by Jira, when there was one. */
  status?: number;
  /** Individual messages Jira returned (errorMessages and field errors). */
  details?: string[];
}

export type ResolverResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

export interface Myself {
  accountId: string;
  displayName: string;
  /** IANA time zone from the user's Jira profile, e.g. "Europe/Kyiv". Falls back to "UTC". */
  timeZone: string;
  /** Jira profile locale, e.g. "en_US". */
  locale?: string;
}

export interface ProjectRef {
  id: string;
  key: string;
  name: string;
}

export interface UserRef {
  accountId: string;
  displayName: string;
}

/** Issue metadata that reports pivot on. */
export interface IssueMeta {
  id: string;
  key: string;
  summary: string;
  projectKey: string;
  projectName: string;
  statusName: string;
  /** Jira status category key: "new" | "indeterminate" | "done" (or "" when unknown). */
  statusCategory: string;
  issueType: string;
  parentKey: string | null;
  parentSummary: string | null;
  labels: string[];
  components: string[];
}

/**
 * A worklog as returned by Jira, reduced to what the app needs. The calendar
 * day is NOT computed on the backend: the frontend derives it from `started`
 * in the viewer's Jira time zone (see static/timetracker/src/lib/timezone.ts).
 */
export interface RawWorklog {
  id: string;
  issueKey: string;
  authorAccountId: string;
  authorName: string;
  /** Jira's started timestamp exactly as returned, e.g. "2024-03-05T23:30:00.000+0200". */
  started: string;
  timeSpentSeconds: number;
  /** Plain text extracted from the ADF comment ("" when none). */
  comment: string;
  /** Jira's last-updated timestamp, when present. */
  updated?: string;
}

// ---------------------------------------------------------------------------
// Resolver payloads and responses
// ---------------------------------------------------------------------------

/** Filters that narrow which worklogs a report includes. Empty/absent = no filter. */
export interface WorklogScope {
  projectKeys?: string[];
  accountIds?: string[];
  issueKeys?: string[];
  /** Case-insensitive substring match on the worklog comment. */
  commentContains?: string;
}

/**
 * One page of issues that have worklogs in [startDate, endDate] (inclusive,
 * yyyy-mm-dd, interpreted by Jira in the current user's time zone).
 */
export interface SearchIssuesPayload {
  startDate: string;
  endDate: string;
  projectKeys?: string[];
  accountIds?: string[];
  issueKeys?: string[];
  /** Continuation token from the previous page; omit for the first page. */
  nextPageToken?: string;
}

export interface SearchIssuesResponse {
  issues: IssueMeta[];
  /** Null when this was the last page. */
  nextPageToken: string | null;
}

export interface GetWorklogsPayload {
  /**
   * At most 25 keys (the backend rejects more with BAD_REQUEST). The frontend
   * sends 20 per call, which keeps one invocation far below the 25 s timeout
   * even when Jira throttles. See docs/architecture.md.
   */
  issueKeys: string[];
  /** Epoch milliseconds; worklogs started before this instant are skipped. */
  startedAfter: number;
  /** Epoch milliseconds; worklogs started after this instant are skipped. */
  startedBefore: number;
  accountIds?: string[];
  commentContains?: string;
}

export interface GetWorklogsResponse {
  worklogs: RawWorklog[];
}

export interface PickIssuesPayload {
  /** Free text or an issue key. */
  query: string;
  /** When set, only suggest issues from these projects. */
  projectKeys?: string[];
}

export interface IssuePick {
  key: string;
  summary: string;
}

export interface AddWorklogPayload {
  issueKey: string;
  /** Jira format "yyyy-MM-dd'T'HH:mm:ss.SSSZ", e.g. "2024-03-05T23:30:00.000+0200". */
  started: string;
  timeSpentSeconds: number;
  /** Plain text; converted to ADF on the backend. Empty or absent = no comment. */
  comment?: string;
}

/**
 * Differences from AddWorklogPayload:
 *  - `comment` absent = keep the existing comment unchanged (it may be rich
 *    ADF with mentions or media that plain text cannot represent); "" = clear it.
 *  - `timeSpentSeconds` may exceed 24 hours (up to 7 days), so a long worklog
 *    created in Jira can be re-sent unchanged while editing other fields.
 */
export interface UpdateWorklogPayload extends AddWorklogPayload {
  worklogId: string;
}

export interface DeleteWorklogPayload {
  issueKey: string;
  worklogId: string;
}

export interface SaveWorklogResponse {
  worklog: RawWorklog;
  /** Fresh metadata of the issue, so the frontend can place the worklog in any pivot. */
  issue: IssueMeta;
}

export interface DeleteWorklogResponse {
  worklogId: string;
  issueKey: string;
}

/** Name → payload/response map of every resolver. */
export interface ResolverMap {
  getMyself: { payload: Record<string, never>; response: Myself };
  getProjects: { payload: Record<string, never>; response: ProjectRef[] };
  getUsers: { payload: Record<string, never>; response: UserRef[] };
  searchIssues: { payload: SearchIssuesPayload; response: SearchIssuesResponse };
  getWorklogs: { payload: GetWorklogsPayload; response: GetWorklogsResponse };
  pickIssues: { payload: PickIssuesPayload; response: IssuePick[] };
  addWorklog: { payload: AddWorklogPayload; response: SaveWorklogResponse };
  updateWorklog: { payload: UpdateWorklogPayload; response: SaveWorklogResponse };
  deleteWorklog: { payload: DeleteWorklogPayload; response: DeleteWorklogResponse };
}

export type ResolverName = keyof ResolverMap;
