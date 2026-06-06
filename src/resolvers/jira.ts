import api, { route } from '@forge/api';
import type { JiraIssueRef, Myself, ProjectRef, UserRef, Worklog } from '../types';

type Route = ReturnType<typeof route>;

// Low-level Jira Cloud REST v3 helpers. All calls run as the current user so
// native Jira permissions are respected. This app is read-only.

const MAX_ATTEMPTS = 6;
const MAX_BACKOFF_MS = 8000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Jira Cloud rate-limits bursts with 429 (and occasionally 503). Retry those,
// honouring Retry-After when present, otherwise exponential backoff + jitter.
async function jiraRequest(method: 'GET' | 'POST', path: Route, body?: unknown): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    const res = await api.asUser().requestJira(path, {
      method,
      headers:
        body === undefined
          ? { Accept: 'application/json' }
          : { Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.ok) return res.json();

    const retryable = res.status === 429 || res.status === 503;
    if (!retryable || attempt >= MAX_ATTEMPTS) {
      throw new Error(`Jira ${method} failed: ${res.status} ${await res.text()}`);
    }
    const retryAfterSec = Number(res.headers.get('Retry-After'));
    const base =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : 500 * 2 ** (attempt - 1);
    await sleep(Math.min(base, MAX_BACKOFF_MS) + Math.random() * 300);
  }
}

function jiraGet(path: Route): Promise<any> {
  return jiraRequest('GET', path);
}

function jiraPost(path: Route, body: unknown): Promise<any> {
  return jiraRequest('POST', path, body);
}

// Run `fn` over `items` with at most `limit` calls in flight, preserving order.
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function getMyself(): Promise<Myself> {
  const m = await jiraGet(route`/rest/api/3/myself`);
  return {
    accountId: m.accountId,
    displayName: m.displayName,
    emailAddress: m.emailAddress,
    timeZone: m.timeZone,
  };
}

// All projects the user can browse, for the project filter dropdown.
export async function getProjects(): Promise<ProjectRef[]> {
  const out: ProjectRef[] = [];
  let startAt = 0;
  for (;;) {
    const data = await jiraGet(
      route`/rest/api/3/project/search?maxResults=50&startAt=${String(startAt)}&orderBy=name`,
    );
    for (const p of data.values ?? []) out.push({ key: p.key, name: p.name });
    if (data.isLast || !(data.values?.length)) break;
    startAt += data.values.length;
  }
  return out;
}

// Active human users, for the user filter dropdown. Filters out app/bot accounts.
export async function getUsers(): Promise<UserRef[]> {
  const out: UserRef[] = [];
  let startAt = 0;
  for (;;) {
    const data: any[] = await jiraGet(
      route`/rest/api/3/users/search?maxResults=200&startAt=${String(startAt)}`,
    );
    for (const u of data) {
      if (u.accountType === 'atlassian' && u.active) {
        out.push({ accountId: u.accountId, displayName: u.displayName });
      }
    }
    if (data.length < 200) break;
    startAt += data.length;
  }
  out.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return out;
}

export function startedToDate(started: string): string {
  return started.slice(0, 10);
}

interface SearchPage {
  issues: any[];
  nextPageToken?: string;
}

// Search issues via the JQL endpoint, paging through nextPageToken, returning
// the metadata reports pivot on.
export async function searchIssues(jql: string): Promise<JiraIssueRef[]> {
  const fields = [
    'summary',
    'project',
    'status',
    'issuetype',
    'parent',
    'labels',
    'components',
    'timeoriginalestimate',
  ];
  const out: JiraIssueRef[] = [];
  let nextPageToken: string | undefined;
  do {
    const body: Record<string, unknown> = { jql, fields, maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const page: SearchPage = await jiraPost(route`/rest/api/3/search/jql`, body);
    for (const issue of page.issues ?? []) {
      const f = issue.fields ?? {};
      out.push({
        id: issue.id,
        key: issue.key,
        summary: f.summary ?? '',
        projectKey: f.project?.key ?? '',
        projectName: f.project?.name ?? '',
        status: f.status?.name ?? '',
        issueType: f.issuetype?.name ?? '',
        parentKey: f.parent?.key ?? null,
        parentSummary: f.parent?.fields?.summary ?? null,
        labels: f.labels ?? [],
        components: (f.components ?? []).map((c: any) => c.name),
        originalEstimateSeconds: f.timeoriginalestimate ?? null,
      });
    }
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return out;
}

// Fetch worklogs of an issue (optionally only those started after an epoch ms)
// and enrich each with the issue's metadata.
export async function getIssueWorklogs(
  issue: JiraIssueRef,
  startedAfterMs?: number,
): Promise<Worklog[]> {
  const data = startedAfterMs
    ? await jiraGet(route`/rest/api/3/issue/${issue.key}/worklog?startedAfter=${String(startedAfterMs)}`)
    : await jiraGet(route`/rest/api/3/issue/${issue.key}/worklog`);
  return (data.worklogs ?? []).map((w: any) => ({
    id: w.id,
    issueKey: issue.key,
    issueSummary: issue.summary,
    projectKey: issue.projectKey,
    projectName: issue.projectName,
    issueType: issue.issueType,
    parentKey: issue.parentKey,
    parentSummary: issue.parentSummary,
    labels: issue.labels,
    components: issue.components,
    authorAccountId: w.author?.accountId ?? '',
    authorName: w.author?.displayName ?? '',
    timeSpentSeconds: w.timeSpentSeconds ?? 0,
    startedDate: startedToDate(w.started),
    comment: extractComment(w.comment),
  }));
}

function extractComment(comment: any): string {
  if (!comment) return '';
  if (typeof comment === 'string') return comment;
  const parts: string[] = [];
  const walk = (node: any) => {
    if (!node) return;
    if (node.type === 'text' && node.text) parts.push(node.text);
    (node.content ?? []).forEach(walk);
  };
  walk(comment);
  return parts.join(' ').trim();
}
