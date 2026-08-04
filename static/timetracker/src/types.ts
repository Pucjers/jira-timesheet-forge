// Frontend domain types. Resolver payloads/responses come from the shared
// contract so the two sides cannot drift apart silently.
import type { IssueMeta, RawWorklog, UserRef } from '../../../src/shared/contract';

export type {
  AddWorklogPayload,
  ApiError,
  DeleteWorklogPayload,
  DeleteWorklogResponse,
  ErrorCode,
  GetWorklogsPayload,
  GetWorklogsResponse,
  IssueMeta,
  IssuePick,
  Myself,
  PickIssuesPayload,
  ProjectRef,
  RawWorklog,
  ResolverMap,
  ResolverName,
  ResolverResult,
  SaveWorklogResponse,
  SearchIssuesPayload,
  SearchIssuesResponse,
  UpdateWorklogPayload,
  UserRef,
} from '../../../src/shared/contract';

/** Calendar date "yyyy-mm-dd". Always a plain calendar day, never an instant. */
export type IsoDate = string;

export interface PageContext {
  isProjectPage: boolean;
  projectKey?: string;
  projectName?: string;
  /** e.g. "https://example.atlassian.net" (no trailing slash), when Forge provides it. */
  siteUrl?: string;
}

/** A worklog joined with its issue and placed on a calendar day in the viewer's time zone. */
export interface Worklog extends RawWorklog {
  /** Calendar day of `started` in the viewer's Jira time zone. */
  day: IsoDate;
  issue: IssueMeta;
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
  | 'status'
  | 'day'
  | 'week'
  | 'month';

export type DurationFormat = 'hm' | 'decimal';

export type ViewMode = 'timesheet' | 'pivot';

export interface DateRange {
  startDate: IsoDate;
  endDate: IsoDate; // inclusive
}

export type RangePreset = 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'custom';

/** Everything that decides WHICH worklogs are loaded. Changing it may trigger a fetch. */
export interface ReportScope extends DateRange {
  projectKeys: string[];
  accountIds: string[];
  issueKeys: string[];
  commentContains: string;
}

/** Scope without the dates: identifies a cache partition. */
export type ScopeFilters = Omit<ReportScope, 'startDate' | 'endDate'>;

export interface PivotConfig {
  rowsBy: Exclude<Dimension, 'none'>;
  /** Second row level shown as expandable children; 'none' = single level. */
  subRowsBy: Dimension;
  colsBy: Dimension;
}

export type TimesheetGroup = 'person' | 'issue';

export interface TimesheetConfig {
  groupBy: TimesheetGroup;
}

/** Persisted user preferences (browser localStorage). */
export interface Preferences {
  durationFormat: DurationFormat;
  /** Expected hours on a working day (Mon–Fri). */
  targetHoursPerDay: number;
  /** Timesheet grouped by person: also list people from the filter / user list who logged nothing. */
  showEmptyPeople: boolean;
  /** Timesheet: leave Saturday and Sunday columns out of the grid (totals still include them). */
  hideWeekends: boolean;
}

/** What a saved view stores. Relative presets are stored as presets, not fixed dates. */
export interface SavedViewSettings {
  view: ViewMode;
  preset: RangePreset;
  /** Only used when preset === 'custom'. */
  range?: DateRange;
  filters: ScopeFilters;
  pivot: PivotConfig;
  timesheet: TimesheetConfig;
}

export interface SavedView {
  id: string;
  name: string;
  createdAt: string; // ISO timestamp
  settings: SavedViewSettings;
}

/** A local change to apply to loaded data after a successful add/edit/delete. */
export type WorklogChange =
  | { kind: 'upsert'; worklog: RawWorklog; issue: IssueMeta }
  | { kind: 'delete'; worklogId: string; issueKey: string };

/** People to show in a timesheet even when they logged nothing. */
export type ExtraPeople = UserRef[];
