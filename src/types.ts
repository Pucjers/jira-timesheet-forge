// Shared backend types for the reporting-only app.

export interface Myself {
  accountId: string;
  displayName: string;
  emailAddress?: string;
  timeZone?: string;
}

export interface ProjectRef {
  key: string;
  name: string;
}

export interface UserRef {
  accountId: string;
  displayName: string;
}

// Issue metadata we attach to each worklog so reports can pivot on it.
export interface JiraIssueRef {
  id: string;
  key: string;
  summary: string;
  projectKey: string;
  projectName: string;
  status: string;
  issueType: string;
  parentKey: string | null;
  parentSummary: string | null;
  labels: string[];
  components: string[];
  originalEstimateSeconds: number | null;
}

export interface Worklog {
  id: string;
  issueKey: string;
  issueSummary: string;
  projectKey: string;
  projectName: string;
  issueType: string;
  parentKey: string | null;
  parentSummary: string | null;
  labels: string[];
  components: string[];
  authorAccountId: string;
  authorName: string;
  timeSpentSeconds: number;
  startedDate: string; // yyyy-mm-dd
  comment: string;
}

export type Dimension =
  | 'none'
  | 'person'
  | 'project'
  | 'issue'
  | 'issuetype'
  | 'parent'
  | 'label'
  | 'component'
  | 'day'
  | 'week'
  | 'month';

export interface ReportFilters {
  startDate: string; // yyyy-mm-dd
  endDate: string; // yyyy-mm-dd
  projectKeys?: string[];
  accountIds?: string[];
  issueKeys?: string[]; // specific task(s)
  commentContains?: string; // "Work #label or Comment First Word"
}

export interface ReportQuery extends ReportFilters {
  rowsBy: Dimension;
  colsBy: Dimension;
}

export interface PivotHeader {
  key: string;
  label: string;
}

export interface PivotResult {
  rowsBy: Dimension;
  colsBy: Dimension;
  rows: PivotHeader[];
  cols: PivotHeader[];
  // matrix[rowKey][colKey] = seconds
  matrix: Record<string, Record<string, number>>;
  rowTotals: Record<string, number>;
  colTotals: Record<string, number>;
  grandTotalSeconds: number; // accurate sum of raw worklogs
  issueCount: number;
  // True when a chosen dimension is multi-valued (labels/components) and a
  // worklog was counted under several buckets, so matrix sum may exceed total.
  inflated: boolean;
}
