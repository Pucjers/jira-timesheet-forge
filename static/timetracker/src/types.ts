export interface Myself {
  accountId: string;
  displayName: string;
}

export interface ProjectRef {
  key: string;
  name: string;
}

export interface UserRef {
  accountId: string;
  displayName: string;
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
  startDate: string;
  endDate: string;
  projectKeys?: string[];
  accountIds?: string[];
  issueKeys?: string[];
  commentContains?: string;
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
  matrix: Record<string, Record<string, number>>;
  rowTotals: Record<string, number>;
  colTotals: Record<string, number>;
  grandTotalSeconds: number;
  issueCount: number;
  inflated: boolean;
}

export interface PageContext {
  isProjectPage: boolean;
  projectKey?: string;
  projectName?: string;
}
