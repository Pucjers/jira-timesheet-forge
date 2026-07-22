// Raw Jira REST v3 JSON -> contract types. Pure module.
import type { IssueMeta, IssuePick, Myself, ProjectRef, RawWorklog, UserRef } from '../shared/contract';
import { adfToText } from './adf';

/** Issue fields requested from Jira wherever IssueMeta is built. */
export const ISSUE_FIELDS = ['summary', 'project', 'status', 'issuetype', 'parent', 'labels', 'components'] as const;

/** Maximum suggestions returned by pickIssues. */
export const MAX_PICKS = 20;

type Json = Record<string, any>;

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function str(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** True when Intl knows the IANA zone name. */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function mapMyself(raw: unknown): Myself {
  const m = obj(raw);
  const out: Myself = {
    accountId: str(m.accountId),
    displayName: str(m.displayName),
    timeZone: isValidTimeZone(m.timeZone) ? m.timeZone : 'UTC',
  };
  if (typeof m.locale === 'string' && m.locale) out.locale = m.locale;
  return out;
}

export function mapProject(raw: unknown): ProjectRef {
  const p = obj(raw);
  return { id: str(p.id), key: str(p.key), name: str(p.name) };
}

/** Active human (atlassian) accounts only; app and customer accounts are skipped. */
export function mapUsers(raw: unknown): UserRef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(obj)
    .filter((u) => u.accountType === 'atlassian' && u.active === true)
    .map((u) => ({ accountId: str(u.accountId), displayName: str(u.displayName) }));
}

export function mapIssue(raw: unknown): IssueMeta {
  const issue = obj(raw);
  const f = obj(issue.fields);
  const project = obj(f.project);
  const status = obj(f.status);
  const parent = obj(f.parent);
  return {
    id: str(issue.id),
    key: str(issue.key),
    summary: str(f.summary),
    projectKey: str(project.key),
    projectName: str(project.name),
    statusName: str(status.name),
    statusCategory: str(obj(status.statusCategory).key),
    issueType: str(obj(f.issuetype).name),
    parentKey: strOrNull(parent.key),
    parentSummary: parent.key ? strOrNull(obj(parent.fields).summary) : null,
    labels: Array.isArray(f.labels) ? f.labels.filter((l: unknown): l is string => typeof l === 'string') : [],
    components: Array.isArray(f.components)
      ? f.components.map((c: unknown) => str(obj(c).name)).filter((n: string) => n !== '')
      : [],
  };
}

/** `started` is passed through unchanged: the frontend derives the calendar day in the viewer's zone. */
export function mapWorklog(raw: unknown, issueKey: string): RawWorklog {
  const w = obj(raw);
  const author = obj(w.author);
  const seconds = Number(w.timeSpentSeconds);
  const out: RawWorklog = {
    id: str(w.id),
    issueKey,
    authorAccountId: str(author.accountId),
    authorName: str(author.displayName),
    started: str(w.started),
    timeSpentSeconds: Number.isFinite(seconds) ? seconds : 0,
    comment: adfToText(w.comment),
  };
  if (typeof w.updated === 'string' && w.updated) out.updated = w.updated;
  return out;
}

/** Keep worklogs by author and case-insensitive comment substring (empty filters keep everything). */
export function filterWorklogs(
  worklogs: RawWorklog[],
  accountIds: string[] | undefined,
  commentContains: string | undefined,
): RawWorklog[] {
  const authors = accountIds && accountIds.length > 0 ? new Set(accountIds) : null;
  const needle = commentContains?.trim().toLowerCase() || null;
  return worklogs.filter(
    (w) => (!authors || authors.has(w.authorAccountId)) && (!needle || w.comment.toLowerCase().includes(needle)),
  );
}

/** Remove HTML tags (the picker highlights matches with <b>), leaving other '<' characters alone. */
export function stripHtmlTags(text: string): string {
  return text.replace(/<\/?[A-Za-z][^<>]*>/g, '');
}

/**
 * Flatten issue-picker sections, dedupe by key, cap at MAX_PICKS. When
 * `projectKeys` is given, only issues whose key belongs to one of those projects
 * are kept: the picker's history section (recently viewed issues) is not
 * limited by currentJQL, so it can suggest issues from other projects.
 */
export function mapPicks(raw: unknown, projectKeys?: string[]): IssuePick[] {
  const sections = obj(raw).sections;
  const out: IssuePick[] = [];
  const seen = new Set<string>();
  const projects = projectKeys && projectKeys.length > 0 ? new Set(projectKeys.map((k) => k.toUpperCase())) : null;
  if (!Array.isArray(sections)) return out;
  for (const section of sections) {
    const issues = obj(section).issues;
    if (!Array.isArray(issues)) continue;
    for (const item of issues) {
      const i = obj(item);
      const key = str(i.key);
      if (!key || seen.has(key)) continue;
      if (projects && !projects.has(key.slice(0, key.lastIndexOf('-')).toUpperCase())) continue;
      seen.add(key);
      out.push({ key, summary: stripHtmlTags(str(i.summaryText) || str(i.summary)).trim() });
      if (out.length >= MAX_PICKS) return out;
    }
  }
  return out;
}
