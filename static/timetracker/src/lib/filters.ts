// Scope filtering and enrichment shared by the loader and by local updates
// after a worklog is added/edited/deleted.
import { startedToDay } from './timezone';
import type { DateRange, IssueMeta, RawWorklog, ScopeFilters, Worklog, WorklogChange } from '../types';

/** "abc-1, ABC-2;abc-3  x" -> ["ABC-1","ABC-2","ABC-3","X"] (deduplicated, order kept). */
export function parseIssueKeys(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (text ?? '').split(/[\s,;]+/)) {
    const key = part.trim().toUpperCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

/**
 * Whether a worklog passes the non-date filters (empty filter = pass):
 * project key, author accountId, issue key (case-insensitive), comment substring (case-insensitive, trimmed).
 */
export function matchesFilters(w: RawWorklog, issue: IssueMeta, filters: ScopeFilters): boolean {
  const projects = filters.projectKeys ?? [];
  if (projects.length > 0) {
    const pk = (issue.projectKey || projectKeyOf(w.issueKey)).toUpperCase();
    if (!projects.some((p) => p.toUpperCase() === pk)) return false;
  }
  const accounts = filters.accountIds ?? [];
  if (accounts.length > 0 && !accounts.includes(w.authorAccountId)) return false;
  const keys = filters.issueKeys ?? [];
  if (keys.length > 0) {
    const k = w.issueKey.toUpperCase();
    if (!keys.some((x) => x.trim().toUpperCase() === k)) return false;
  }
  const needle = (filters.commentContains ?? '').trim().toLowerCase();
  if (needle && !(w.comment ?? '').toLowerCase().includes(needle)) return false;
  return true;
}

/**
 * Why a just-saved worklog will NOT appear in the report, or null when it will:
 * 'range' when its day (in the viewer's zone) is outside the selected period,
 * 'filters' when it fails the active filters (the cache drops it, exactly like
 * WorklogCache.applyChange does). Deletes always return null.
 */
export function savedChangeHiddenReason(
  change: WorklogChange,
  range: DateRange,
  filters: ScopeFilters,
  timeZone: string,
): 'range' | 'filters' | null {
  if (change.kind !== 'upsert') return null;
  const day = startedToDay(change.worklog.started, timeZone);
  if (day && (day < range.startDate || day > range.endDate)) return 'range';
  if (!matchesFilters(change.worklog, change.issue, filters)) return 'filters';
  return null;
}

/** Join a raw worklog with its issue and compute its day in the viewer's zone. */
export function enrichWorklog(w: RawWorklog, issue: IssueMeta, timeZone: string): Worklog {
  return { ...w, day: startedToDay(w.started, timeZone), issue };
}

function projectKeyOf(issueKey: string): string {
  const i = issueKey.lastIndexOf('-');
  return i > 0 ? issueKey.slice(0, i) : '';
}

/** Placeholder metadata when a worklog's issue is unknown (should not happen; keeps totals honest). */
export function unknownIssue(issueKey: string): IssueMeta {
  const projectKey = projectKeyOf(issueKey);
  return {
    id: '',
    key: issueKey,
    summary: '(unknown issue)',
    projectKey,
    projectName: projectKey,
    statusName: '',
    statusCategory: '',
    issueType: '',
    parentKey: null,
    parentSummary: null,
    labels: [],
    components: [],
  };
}
