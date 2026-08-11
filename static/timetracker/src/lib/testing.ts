// Fixtures shared by unit tests. Not imported by application code.
import type { IssueMeta, RawWorklog, Worklog } from '../types';

export function issue(key: string, extra: Partial<IssueMeta> = {}): IssueMeta {
  const projectKey = key.split('-')[0];
  return {
    id: `id-${key}`,
    key,
    summary: `Summary of ${key}`,
    projectKey,
    projectName: `Project ${projectKey}`,
    statusName: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Task',
    parentKey: null,
    parentSummary: null,
    labels: [],
    components: [],
    ...extra,
  };
}

let seq = 1000;

export function raw(extra: Partial<RawWorklog> & { issueKey: string; started: string }): RawWorklog {
  return {
    id: String(seq++),
    authorAccountId: 'u1',
    authorName: 'User One',
    timeSpentSeconds: 3600,
    comment: '',
    ...extra,
  };
}

/** A worklog already placed on `day` (started at 10:00 UTC that day). */
export function wl(day: string, extra: Partial<Worklog> & { issue?: IssueMeta } = {}): Worklog {
  const iss = extra.issue ?? issue(extra.issueKey ?? 'ABC-1');
  return {
    id: String(seq++),
    issueKey: iss.key,
    authorAccountId: 'u1',
    authorName: 'User One',
    started: `${day}T10:00:00.000+0000`,
    timeSpentSeconds: 3600,
    comment: '',
    day,
    ...extra,
    issue: iss,
  };
}
