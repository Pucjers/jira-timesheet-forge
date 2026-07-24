// Resolver implementations. Each one validates its payload, creates a
// per-invocation Deadline, talks to Jira through jiraRequest (retries,
// asUser) and returns a ResolverResult envelope. Nothing is thrown out.
import { route } from '@forge/api';
import type {
  AddWorklogPayload,
  DeleteWorklogResponse,
  GetWorklogsResponse,
  IssueMeta,
  IssuePick,
  Myself,
  ProjectRef,
  RawWorklog,
  ResolverMap,
  ResolverName,
  ResolverResult,
  SaveWorklogResponse,
  SearchIssuesResponse,
  UserRef,
} from '../shared/contract';
import { emptyAdfDoc, textToAdf } from './adf';
import { fail, isConsentRequiredError, ResolverFailure, toApiError, unknownOutcomeFailure } from './errors';
import { Deadline, JIRA_CONCURRENCY, jiraRequest, mapLimit } from './jira';
import { buildProjectFilterJql, buildWorklogSearchJql } from './jql';
import {
  filterWorklogs,
  ISSUE_FIELDS,
  mapIssue,
  mapMyself,
  mapPicks,
  mapProject,
  mapUsers,
  mapWorklog,
} from './mapping';
import {
  validateAddWorklog,
  validateDeleteWorklog,
  validateEmpty,
  validateGetWorklogs,
  validatePickIssues,
  validateSearchIssues,
  validateUpdateWorklog,
} from './validate';

const SEARCH_PAGE_SIZE = 100;
const WORKLOG_PAGE_SIZE = 5000;
const PROJECT_PAGE_SIZE = 50;
const USER_PAGE_SIZE = 200;

type Response<K extends ResolverName> = ResolverMap[K]['response'];
export type Handler<K extends ResolverName> = (payload: unknown) => Promise<ResolverResult<Response<K>>>;

/**
 * Wrap a resolver body: fresh deadline, validation inside the try, envelope out.
 * The one exception to 'never throws' is Forge's NeedsAuthenticationError (the
 * user has not granted the app access yet): it is rethrown so the platform can
 * show the consent screen; see isConsentRequiredError in errors.ts.
 */
function resolverFn<K extends ResolverName, P>(
  name: K,
  validate: (payload: unknown) => P,
  run: (payload: P, deadline: Deadline) => Promise<Response<K>>,
): Handler<K> {
  return async (payload) => {
    const deadline = new Deadline();
    try {
      const data = await run(validate(payload), deadline);
      return { ok: true, data };
    } catch (e) {
      if (isConsentRequiredError(e)) throw e;
      const error = toApiError(e);
      if (!(e instanceof ResolverFailure)) {
        console.error(`[${name}] unexpected error`, e instanceof Error ? e.stack ?? e.message : e);
      } else {
        console.warn(`[${name}] ${error.code}${error.status ? ` (HTTP ${error.status})` : ''}: ${error.message}`);
      }
      return { ok: false, error };
    }
  };
}

// ---------------------------------------------------------------------------
// Shared Jira reads
// ---------------------------------------------------------------------------

async function fetchMyself(deadline: Deadline, operation: string): Promise<Myself> {
  const raw = await jiraRequest({ method: 'GET', path: route`/rest/api/3/myself`, operation, deadline });
  return mapMyself(raw);
}

async function fetchIssueMeta(issueKey: string, deadline: Deadline, operation: string): Promise<IssueMeta> {
  const raw = await jiraRequest({
    method: 'GET',
    path: route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS.join(',')}`,
    operation,
    deadline,
  });
  return mapIssue(raw);
}

/** All worklogs of one issue in the window, following Jira's pagination. */
async function fetchIssueWorklogs(
  issueKey: string,
  startedAfter: number,
  startedBefore: number,
  deadline: Deadline,
): Promise<RawWorklog[]> {
  const operation = 'load worklogs';
  const out: RawWorklog[] = [];
  let startAt = 0;
  for (;;) {
    const params = new URLSearchParams({
      startedAfter: String(Math.floor(startedAfter)),
      startedBefore: String(Math.ceil(startedBefore)),
      startAt: String(startAt),
      maxResults: String(WORKLOG_PAGE_SIZE),
    });
    const page = (await jiraRequest<any>({
      method: 'GET',
      path: route`/rest/api/3/issue/${issueKey}/worklog?${params}`,
      operation,
      deadline,
    })) ?? {};
    const worklogs: unknown[] = Array.isArray(page.worklogs) ? page.worklogs : [];
    for (const w of worklogs) out.push(mapWorklog(w, issueKey));
    const total = Number(page.total);
    if (worklogs.length === 0 || !Number.isFinite(total) || startAt + worklogs.length >= total) break;
    startAt += worklogs.length;
  }
  return out;
}

/** Reads the worklog and fails with NOT_OWN_WORKLOG unless the current user wrote it. Returns the raw worklog. */
async function assertOwnWorklog(
  issueKey: string,
  worklogId: string,
  deadline: Deadline,
  operation: string,
): Promise<any> {
  const [worklog, me] = await Promise.all([
    jiraRequest<any>({
      method: 'GET',
      path: route`/rest/api/3/issue/${issueKey}/worklog/${worklogId}`,
      operation,
      deadline,
    }),
    fetchMyself(deadline, operation),
  ]);
  const authorId = worklog?.author?.accountId;
  // Deliberate product rule: the app only edits/deletes the user's own
  // worklogs. Jira permissions still apply on top, because calls run asUser.
  if (!me.accountId || authorId !== me.accountId) {
    throw fail('NOT_OWN_WORKLOG', 'You can only edit or delete your own worklogs.');
  }
  return worklog;
}

/** A saved worklog must come back with an id; otherwise the frontend cannot place it. */
function savedWorklog(raw: unknown, issueKey: string, operation: string): RawWorklog {
  const worklog = mapWorklog(raw, issueKey);
  // Jira answered 2xx, so the change most likely happened: never invite a blind retry.
  if (!worklog.id) throw unknownOutcomeFailure(operation);
  return worklog;
}

/**
 * Request body for add (isUpdate = false) and update (isUpdate = true).
 * Add: an empty or absent comment is left out.
 * Update: an absent comment is left out so Jira keeps the existing (possibly
 * rich) comment untouched; a string replaces it, and "" clears it.
 */
function worklogBody(p: AddWorklogPayload, isUpdate: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = { started: p.started, timeSpentSeconds: p.timeSpentSeconds };
  if (isUpdate && p.comment === undefined) return body;
  const comment = textToAdf(p.comment);
  if (comment) body.comment = comment;
  else if (isUpdate) body.comment = emptyAdfDoc();
  return body;
}

// ---------------------------------------------------------------------------
// Resolvers
// ---------------------------------------------------------------------------

export const getMyself: Handler<'getMyself'> = resolverFn('getMyself', validateEmpty, (_p, deadline) =>
  fetchMyself(deadline, 'load your Jira profile'),
);

export const getProjects: Handler<'getProjects'> = resolverFn('getProjects', validateEmpty, async (_p, deadline) => {
  const out: ProjectRef[] = [];
  let startAt = 0;
  for (;;) {
    const data = (await jiraRequest<any>({
      method: 'GET',
      path: route`/rest/api/3/project/search?maxResults=${String(PROJECT_PAGE_SIZE)}&startAt=${String(startAt)}&orderBy=name`,
      operation: 'load projects',
      deadline,
    })) ?? {};
    const values: unknown[] = Array.isArray(data.values) ? data.values : [];
    for (const p of values) out.push(mapProject(p));
    if (data.isLast === true || values.length === 0) break;
    startAt += values.length;
  }
  return out;
});

export const getUsers: Handler<'getUsers'> = resolverFn('getUsers', validateEmpty, async (_p, deadline) => {
  const out: UserRef[] = [];
  let startAt = 0;
  for (;;) {
    const data = await jiraRequest<unknown>({
      method: 'GET',
      path: route`/rest/api/3/users/search?maxResults=${String(USER_PAGE_SIZE)}&startAt=${String(startAt)}`,
      operation: 'load users',
      deadline,
    });
    const page = Array.isArray(data) ? data : [];
    out.push(...mapUsers(page));
    if (page.length < USER_PAGE_SIZE) break;
    startAt += page.length;
  }
  out.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return out;
});

export const searchIssues: Handler<'searchIssues'> = resolverFn(
  'searchIssues',
  validateSearchIssues,
  async (p, deadline): Promise<SearchIssuesResponse> => {
    const body: Record<string, unknown> = {
      jql: buildWorklogSearchJql(p),
      fields: [...ISSUE_FIELDS],
      maxResults: SEARCH_PAGE_SIZE,
    };
    if (p.nextPageToken) body.nextPageToken = p.nextPageToken;
    const page = (await jiraRequest<any>({
      method: 'POST',
      path: route`/rest/api/3/search/jql`,
      body,
      operation: 'search issues',
      deadline,
      // Read-only POST: safe to retry on 503 like a GET.
      idempotent: true,
    })) ?? {};
    const issues: unknown[] = Array.isArray(page.issues) ? page.issues : [];
    const token = typeof page.nextPageToken === 'string' && page.nextPageToken && page.isLast !== true
      ? page.nextPageToken
      : null;
    return { issues: issues.map(mapIssue), nextPageToken: token };
  },
);

export const getWorklogs: Handler<'getWorklogs'> = resolverFn(
  'getWorklogs',
  validateGetWorklogs,
  async (p, deadline): Promise<GetWorklogsResponse> => {
    // One request (or more, when paginated) per issue, at most JIRA_CONCURRENCY
    // in flight; see the comment on JIRA_CONCURRENCY in jira.ts.
    const perIssue = await mapLimit(p.issueKeys, JIRA_CONCURRENCY, async (key) => {
      deadline.check('load worklogs');
      try {
        return await fetchIssueWorklogs(key, p.startedAfter, p.startedBefore, deadline);
      } catch (e) {
        // Deleted or moved since the search (or no longer visible): skip, not fatal.
        if (e instanceof ResolverFailure && e.error.code === 'NOT_FOUND') return [];
        throw e;
      }
    });
    return { worklogs: filterWorklogs(perIssue.flat(), p.accountIds, p.commentContains) };
  },
);

export const pickIssues: Handler<'pickIssues'> = resolverFn(
  'pickIssues',
  validatePickIssues,
  async (p, deadline): Promise<IssuePick[]> => {
    if (!p.query) return [];
    const params = new URLSearchParams({ query: p.query, showSubTasks: 'true', showSubTaskParent: 'true' });
    const currentJql = buildProjectFilterJql(p.projectKeys);
    if (currentJql) params.set('currentJQL', currentJql);
    const raw = await jiraRequest({
      method: 'GET',
      path: route`/rest/api/3/issue/picker?${params}`,
      operation: 'search issues',
      deadline,
    });
    return mapPicks(raw, p.projectKeys);
  },
);

// For add and update, the issue metadata is read BEFORE the write: if reading
// it failed after a successful write, the user would see an error for a save
// that actually happened and might submit it again, duplicating logged time.

export const addWorklog: Handler<'addWorklog'> = resolverFn(
  'addWorklog',
  validateAddWorklog,
  async (p, deadline): Promise<SaveWorklogResponse> => {
    const operation = 'log time on this issue';
    const issue = await fetchIssueMeta(p.issueKey, deadline, operation);
    const raw = await jiraRequest({
      method: 'POST',
      path: route`/rest/api/3/issue/${p.issueKey}/worklog?adjustEstimate=auto`,
      body: worklogBody(p, false),
      operation,
      deadline,
    });
    return { worklog: savedWorklog(raw, p.issueKey, operation), issue };
  },
);

export const updateWorklog: Handler<'updateWorklog'> = resolverFn(
  'updateWorklog',
  validateUpdateWorklog,
  async (p, deadline): Promise<SaveWorklogResponse> => {
    const operation = 'edit this worklog';
    const current = await assertOwnWorklog(p.issueKey, p.worklogId, deadline, operation);
    const issue = await fetchIssueMeta(p.issueKey, deadline, operation);
    // The worklog must belong to the issue named in the payload; otherwise the
    // response would pair the worklog with the wrong issue metadata.
    const worklogIssueId = current?.issueId === undefined || current?.issueId === null ? '' : String(current.issueId);
    if (worklogIssueId && issue.id && worklogIssueId !== issue.id) {
      throw fail('NOT_FOUND', `Worklog ${p.worklogId} does not belong to issue ${p.issueKey}. Reload the report and try again.`, {
        status: 404,
      });
    }
    const raw = await jiraRequest({
      method: 'PUT',
      path: route`/rest/api/3/issue/${p.issueKey}/worklog/${p.worklogId}?adjustEstimate=auto`,
      body: worklogBody(p, true),
      operation,
      deadline,
    });
    return { worklog: savedWorklog(raw, p.issueKey, operation), issue };
  },
);

export const deleteWorklog: Handler<'deleteWorklog'> = resolverFn(
  'deleteWorklog',
  validateDeleteWorklog,
  async (p, deadline): Promise<DeleteWorklogResponse> => {
    const operation = 'delete this worklog';
    await assertOwnWorklog(p.issueKey, p.worklogId, deadline, operation);
    await jiraRequest({
      method: 'DELETE',
      path: route`/rest/api/3/issue/${p.issueKey}/worklog/${p.worklogId}?adjustEstimate=auto`,
      operation,
      deadline,
    });
    return { worklogId: p.worklogId, issueKey: p.issueKey };
  },
);

/** Every resolver of the contract, by name. */
export const handlers: { [K in ResolverName]: Handler<K> } = {
  getMyself,
  getProjects,
  getUsers,
  searchIssues,
  getWorklogs,
  pickIssues,
  addWorklog,
  updateWorklog,
  deleteWorklog,
};
