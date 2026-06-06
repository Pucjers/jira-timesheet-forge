import { getIssueWorklogs, mapLimit, searchIssues } from './jira';
import type { ReportFilters, Worklog } from '../types';

const WORKLOG_CONCURRENCY = 8;

function q(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

// Build a JQL that finds issues with worklogs in range, narrowed by filters.
function buildJql(f: ReportFilters): string {
  const clauses = [`worklogDate >= ${q(f.startDate)}`, `worklogDate <= ${q(f.endDate)}`];
  if (f.projectKeys?.length) clauses.push(`project in (${f.projectKeys.map(q).join(',')})`);
  if (f.accountIds?.length) clauses.push(`worklogAuthor in (${f.accountIds.map(q).join(',')})`);
  if (f.issueKeys?.length) clauses.push(`issueKey in (${f.issueKeys.map(q).join(',')})`);
  return clauses.join(' AND ');
}

// Collect enriched worklogs matching the filters. Jira has no "worklogs by
// range" endpoint, so we find candidate issues via JQL then pull + filter
// their worklogs precisely (by author, date, and optional comment text).
export async function collectWorklogs(f: ReportFilters): Promise<Worklog[]> {
  const issues = await searchIssues(buildJql(f));
  const startedAfterMs = new Date(`${f.startDate}T00:00:00Z`).getTime() - 1;

  // One request per issue: cap concurrency so a full month across all projects
  // doesn't burst past Jira's rate limit (429).
  const perIssue = await mapLimit(issues, WORKLOG_CONCURRENCY, (i) =>
    getIssueWorklogs(i, startedAfterMs),
  );
  const all = perIssue.flat();

  const accountSet = f.accountIds?.length ? new Set(f.accountIds) : null;
  const needle = f.commentContains?.trim().toLowerCase() || null;

  return all.filter(
    (w) =>
      w.startedDate >= f.startDate &&
      w.startedDate <= f.endDate &&
      (!accountSet || accountSet.has(w.authorAccountId)) &&
      (!needle || w.comment.toLowerCase().includes(needle)),
  );
}
