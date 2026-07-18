// Pure JQL builders.

/** Quote a value as a JQL string literal, escaping backslashes and quotes and dropping control characters. */
export function jqlString(value: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '');
  return `"${cleaned.replace(/["\\]/g, '\\$&')}"`;
}

function inClause(field: string, values: string[] | undefined): string | null {
  const unique = [...new Set((values ?? []).filter((v) => v !== ''))];
  if (unique.length === 0) return null;
  return `${field} in (${unique.map(jqlString).join(', ')})`;
}

export interface WorklogSearchFilters {
  /** yyyy-mm-dd, inclusive. */
  startDate: string;
  /** yyyy-mm-dd, inclusive. */
  endDate: string;
  projectKeys?: string[];
  accountIds?: string[];
  issueKeys?: string[];
}

/**
 * JQL for issues that have worklogs in [startDate, endDate]. Jira evaluates
 * worklogDate in the current user's time zone. Ordered by key so paging is stable.
 */
export function buildWorklogSearchJql(f: WorklogSearchFilters): string {
  const clauses = [
    `worklogDate >= ${jqlString(f.startDate)}`,
    `worklogDate <= ${jqlString(f.endDate)}`,
    inClause('project', f.projectKeys),
    inClause('worklogAuthor', f.accountIds),
    inClause('issueKey', f.issueKeys),
  ].filter((c): c is string => c !== null);
  return `${clauses.join(' AND ')} ORDER BY key ASC`;
}

/** JQL that limits the issue picker to the given projects, or undefined for no limit. */
export function buildProjectFilterJql(projectKeys: string[] | undefined): string | undefined {
  return inClause('project', projectKeys) ?? undefined;
}
