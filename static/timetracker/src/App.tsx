import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ModalTransition } from '@atlaskit/modal-dialog';
import Spinner from '@atlaskit/spinner';
import { api, resolveContext } from './bridge';
import { BootError } from './components/BootError';
import { DateRangeControl } from './components/DateRangeControl';
import { ExportMenu } from './components/ExportMenu';
import { FilterBar, hasActiveFilters } from './components/FilterBar';
import { useFlags } from './components/flags';
import { GroupingControls } from './components/GroupingControls';
import { LoadStatus } from './components/LoadStatus';
import { LogTimeModal } from './components/LogTimeModal';
import { PageHeader } from './components/PageHeader';
import { ReportEmptyState } from './components/ReportEmptyState';
import { SavedViewsMenu } from './components/SavedViewsMenu';
import { SettingsPopup, type SettingsValues } from './components/SettingsPopup';
import { SummaryBar, type SummaryStats } from './components/SummaryBar';
import { Toolbar } from './components/Toolbar';
import { WorklogDrillDown } from './components/WorklogDrillDown';
import { useWorklogData } from './data/useWorklogData';
import { detectPreset, normalizeRange, presetRange } from './lib/dates';
import { formatDuration } from './lib/duration';
import { toAppError, type AppError } from './lib/errors';
import { savedChangeHiddenReason } from './lib/filters';
import { buildPivot, selectPivotWorklogs, type CellRef } from './lib/pivot';
import {
  loadLastSettings,
  loadPreferences,
  loadSavedViews,
  saveLastSettings,
  savePreferences,
  saveSavedViews,
} from './lib/storage';
import { buildTimesheet, selectTimesheetWorklogs, unloadedDays, type TimesheetCellRef } from './lib/timesheet';
import { parseJiraTimestamp, safeTimeZone, todayInZone } from './lib/timezone';
import { PivotView } from './views/PivotView';
import { StatusLegend } from './views/StatusLegend';
import { TimesheetView } from './views/TimesheetView';
import type {
  DateRange,
  IsoDate,
  IssuePick,
  Myself,
  PageContext,
  PivotConfig,
  Preferences,
  ProjectRef,
  ReportScope,
  SavedView,
  SavedViewSettings,
  ScopeFilters,
  TimesheetConfig,
  TimesheetGroup,
  UserRef,
  ViewMode,
  Worklog,
  WorklogChange,
} from './types';

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

interface BootData {
  ctx: PageContext;
  myself: Myself;
  projects: ProjectRef[];
  users: UserRef[];
}

export default function App() {
  const [boot, setBoot] = useState<BootData | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    Promise.all([resolveContext(), api.getMyself(), api.getProjects(), api.getUsers()])
      .then(([ctx, myself, projects, users]) => {
        if (!cancelled) setBoot({ ctx, myself, projects, users });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(toAppError(e));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (error) return <BootError error={error} onRetry={() => setAttempt((a) => a + 1)} />;
  if (!boot) {
    return (
      <div className="tr-boot" role="status">
        <Spinner size="medium" label="Loading Time Report" />
        <span>Loading Time Report…</span>
      </div>
    );
  }
  return <ReportPage boot={boot} />;
}

// ---------------------------------------------------------------------------
// Report page
// ---------------------------------------------------------------------------

type Prefill = { date: IsoDate; issueKey?: string; issueSummary?: string };

type DrillState =
  | { source: 'timesheet'; ref: TimesheetCellRef; groupBy: TimesheetGroup; title: string; logPrefill?: Prefill }
  | { source: 'pivot'; ref: CellRef; config: PivotConfig; title: string };

type LogState = { mode: 'create'; prefill: Prefill } | { mode: 'edit'; worklog: Worklog };

const DEFAULT_PIVOT: PivotConfig = { rowsBy: 'person', subRowsBy: 'none', colsBy: 'project' };
const DEFAULT_TIMESHEET: TimesheetConfig = { groupBy: 'person' };
const EMPTY_FILTERS: ScopeFilters = { projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' };
const NO_WORKLOGS: Worklog[] = [];
const MAX_RECENT_ISSUES = 10;

interface PageSettings {
  view: ViewMode;
  range: DateRange;
  filters: ScopeFilters;
  pivot: PivotConfig;
  timesheet: TimesheetConfig;
}

function copyFilters(f: ScopeFilters): ScopeFilters {
  return {
    projectKeys: [...f.projectKeys],
    accountIds: [...f.accountIds],
    issueKeys: [...f.issueKeys],
    commentContains: f.commentContains,
  };
}

/** Saved settings -> page settings; relative presets are recomputed for today. */
function fromSaved(s: SavedViewSettings, today: IsoDate): PageSettings {
  const range = s.preset !== 'custom' ? presetRange(s.preset, today) : normalizeRange(s.range ?? presetRange('thisWeek', today));
  return { view: s.view, range, filters: copyFilters(s.filters), pivot: { ...s.pivot }, timesheet: { ...s.timesheet } };
}

function initialSettings(accountId: string, today: IsoDate): PageSettings {
  const last = loadLastSettings(accountId);
  if (last) return fromSaved(last, today);
  return {
    view: 'timesheet',
    range: presetRange('thisWeek', today),
    filters: copyFilters(EMPTY_FILTERS),
    pivot: { ...DEFAULT_PIVOT },
    timesheet: { ...DEFAULT_TIMESHEET },
  };
}

function toSaved(s: PageSettings, today: IsoDate): SavedViewSettings {
  const preset = detectPreset(s.range, today);
  const out: SavedViewSettings = { view: s.view, preset, filters: s.filters, pivot: s.pivot, timesheet: s.timesheet };
  if (preset === 'custom') out.range = s.range;
  return out;
}

/**
 * Keeps --tt-table-offset on the page equal to the space above the report
 * table plus the page's bottom padding, so the table's scroll box (and its
 * sticky totals row) fits the viewport even when a banner, progress bar or a
 * wrapped filter row is shown above it.
 */
function useTableOffset(pageRef: RefObject<HTMLElement>, mainRef: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    const page = pageRef.current;
    const main = mainRef.current;
    if (!page || !main) return;
    let last = '';
    const update = () => {
      const top = main.getBoundingClientRect().top + window.scrollY;
      const padding = parseFloat(getComputedStyle(page).paddingBottom) || 0;
      const value = `${Math.max(0, Math.ceil(top + padding))}px`;
      if (value !== last) {
        last = value;
        page.style.setProperty('--tt-table-offset', value);
      }
    };
    update();
    window.addEventListener('resize', update);
    // The page resizes whenever something above the table appears, disappears or wraps.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(page);
    for (const el of Array.from(page.children)) if (el !== main) ro?.observe(el);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => {
      for (const el of Array.from(page.children)) if (el !== main) ro?.observe(el);
      update();
    }) : null;
    mo?.observe(page, { childList: true });
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [pageRef, mainRef]);
}

function ReportPage({ boot }: { boot: BootData }) {
  const { ctx, myself, projects, users } = boot;
  const accountId = myself.accountId;
  const timeZone = useMemo(() => safeTimeZone(myself.timeZone), [myself.timeZone]);
  const today = todayInZone(timeZone);
  const lockedProjectKey = ctx.isProjectPage && ctx.projectKey ? ctx.projectKey : undefined;
  const flags = useFlags();

  // ---- Settings (restored from the last visit) ----
  const [init] = useState(() => initialSettings(accountId, today));
  const [view, setView] = useState<ViewMode>(init.view);
  const [range, setRange] = useState<DateRange>(init.range);
  /** The user's own filters; on the project page projectKeys is overridden (see effectiveFilters). */
  const [filters, setFilters] = useState<ScopeFilters>(init.filters);
  const [pivotConfig, setPivotConfig] = useState<PivotConfig>(init.pivot);
  const [timesheetConfig, setTimesheetConfig] = useState<TimesheetConfig>(init.timesheet);
  const [prefs, setPrefs] = useState<Preferences>(() => loadPreferences(accountId));
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => loadSavedViews(accountId));

  const effectiveFilters = useMemo<ScopeFilters>(
    () => (lockedProjectKey ? { ...filters, projectKeys: [lockedProjectKey] } : filters),
    [filters, lockedProjectKey],
  );

  // Last-used settings: the user's own filters (so the project page does not
  // overwrite the project choice of the global page).
  useEffect(() => {
    saveLastSettings(accountId, toSaved({ view, range, filters, pivot: pivotConfig, timesheet: timesheetConfig }, today));
  }, [accountId, view, range, filters, pivotConfig, timesheetConfig, today]);

  const currentSettings = useMemo<SavedViewSettings>(
    () => toSaved({ view, range, filters: effectiveFilters, pivot: pivotConfig, timesheet: timesheetConfig }, today),
    [view, range, effectiveFilters, pivotConfig, timesheetConfig, today],
  );

  const updatePrefs = useCallback(
    (patch: Partial<Preferences>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        savePreferences(accountId, next);
        return next;
      });
    },
    [accountId],
  );

  const onFiltersChange = useCallback(
    (next: ScopeFilters) => {
      setFilters((prev) => (lockedProjectKey ? { ...next, projectKeys: prev.projectKeys } : next));
    },
    [lockedProjectKey],
  );

  const clearFilters = useCallback(() => {
    setFilters((prev) => ({ ...copyFilters(EMPTY_FILTERS), projectKeys: lockedProjectKey ? prev.projectKeys : [] }));
  }, [lockedProjectKey]);

  const applySavedView = (v: SavedView) => {
    const s = fromSaved(v.settings, today);
    setView(s.view);
    setRange(s.range);
    // On the project page the project stays locked; keep the user's own project choice.
    setFilters((prev) => (lockedProjectKey ? { ...s.filters, projectKeys: prev.projectKeys } : s.filters));
    setPivotConfig(s.pivot);
    setTimesheetConfig(s.timesheet);
  };

  const onSavedViewsChange = (next: SavedView[]) => {
    setSavedViews(next);
    saveSavedViews(accountId, next);
  };

  // ---- Data ----
  const scope = useMemo<ReportScope>(() => ({ ...range, ...effectiveFilters }), [range, effectiveFilters]);
  const data = useWorklogData(scope, timeZone);
  const snapshot = data.snapshot;
  const worklogs = snapshot?.worklogs ?? NO_WORKLOGS;

  /** People listed because of the "show people with no time logged" setting. */
  const emptyPeople = useMemo<UserRef[]>(() => {
    if (!prefs.showEmptyPeople || timesheetConfig.groupBy !== 'person') return [];
    if (effectiveFilters.accountIds.length === 0) {
      // "Everyone" only makes sense for whole working days: when the data is
      // narrowed to projects, issues or a comment, listing every user of the
      // site (most of whom never touch that project) is noise.
      const narrowed =
        effectiveFilters.projectKeys.length > 0 ||
        effectiveFilters.issueKeys.length > 0 ||
        effectiveFilters.commentContains.trim() !== '';
      return narrowed ? [] : users;
    }
    const wanted = new Set(effectiveFilters.accountIds);
    const known = users.filter((u) => wanted.has(u.accountId));
    // The current user may be missing from the site's user list.
    if (wanted.has(accountId) && !known.some((u) => u.accountId === accountId)) {
      known.push({ accountId, displayName: myself.displayName });
    }
    return known;
  }, [prefs.showEmptyPeople, timesheetConfig.groupBy, effectiveFilters, users, accountId, myself.displayName]);

  // The current user always has a row in the person timesheet (unless a user
  // filter leaves them out), so there is always a day cell to log time from,
  // e.g. on the project page before they have logged anything in that project.
  const extraPeople = useMemo<UserRef[]>(() => {
    if (timesheetConfig.groupBy !== 'person') return emptyPeople;
    const ids = effectiveFilters.accountIds;
    if (ids.length > 0 && !ids.includes(accountId)) return emptyPeople;
    if (emptyPeople.some((u) => u.accountId === accountId)) return emptyPeople;
    const me = users.find((u) => u.accountId === accountId) ?? { accountId, displayName: myself.displayName };
    return [...emptyPeople, me];
  }, [emptyPeople, timesheetConfig.groupBy, effectiveFilters.accountIds, users, accountId, myself.displayName]);

  // Days whose chunk is still loading or failed: shown neutral, not as "missing".
  const notLoaded = useMemo(() => unloadedDays(snapshot ? snapshot.chunks : null, range), [snapshot, range]);

  const pivotResult = useMemo(() => buildPivot(worklogs, pivotConfig, { range }), [worklogs, pivotConfig, range]);
  const timesheetResult = useMemo(
    () => buildTimesheet(worklogs, { range, groupBy: timesheetConfig.groupBy, today, extraPeople, unloadedDays: notLoaded }),
    [worklogs, range, timesheetConfig.groupBy, today, extraPeople, notLoaded],
  );

  const stats = useMemo<SummaryStats>(() => {
    let totalSeconds = 0;
    const issues = new Set<string>();
    const people = new Set<string>();
    for (const w of worklogs) {
      totalSeconds += w.timeSpentSeconds || 0;
      issues.add(w.issueKey);
      people.add(w.authorAccountId);
    }
    return { totalSeconds, worklogs: worklogs.length, issues: issues.size, people: people.size };
  }, [worklogs]);

  /** The current user's issues from loaded data, most recently worked on first. */
  const recentIssues = useMemo<IssuePick[]>(() => {
    const mine = worklogs
      .filter((w) => w.authorAccountId === accountId)
      .map((w) => {
        const t = parseJiraTimestamp(w.started);
        return { w, t: Number.isNaN(t) ? 0 : t };
      })
      .sort((a, b) => b.t - a.t);
    const seen = new Set<string>();
    const out: IssuePick[] = [];
    for (const { w } of mine) {
      if (seen.has(w.issueKey)) continue;
      seen.add(w.issueKey);
      out.push({ key: w.issueKey, summary: w.issue.summary });
      if (out.length >= MAX_RECENT_ISSUES) break;
    }
    return out;
  }, [worklogs, accountId]);

  // ---- Dialogs ----
  const [drill, setDrill] = useState<DrillState | null>(null);
  const [logState, setLogState] = useState<LogState | null>(null);

  const issueSummary = (key: string | undefined): string | undefined =>
    key ? snapshot?.issues.get(key)?.summary : undefined;

  const openLogTime = (prefill: Prefill) => setLogState({ mode: 'create', prefill });

  const onTimesheetCellClick = (ref: TimesheetCellRef, title: string) => {
    const groupBy = timesheetConfig.groupBy;
    let logPrefill: Prefill | undefined;
    // "Log time" always logs for the CURRENT user, so it is offered only where
    // the timesheet itself offers "+": the viewer's own row (person grouping),
    // or an issue row / the viewer's own person child row (issue grouping).
    const ownCell =
      ref.rowKey !== undefined &&
      (groupBy === 'person'
        ? ref.rowKey === accountId
        : ref.subRowKey === undefined || ref.subRowKey === accountId);
    if (ref.day && ownCell) {
      const issueKey = groupBy === 'person' ? ref.subRowKey : ref.rowKey;
      logPrefill = { date: ref.day };
      if (issueKey) {
        logPrefill.issueKey = issueKey;
        const summary = issueSummary(issueKey);
        if (summary) logPrefill.issueSummary = summary;
      }
    }
    setDrill({ source: 'timesheet', ref, groupBy, title, logPrefill });
  };

  const onPivotCellClick = (ref: CellRef, title: string) => {
    setDrill({ source: 'pivot', ref, config: pivotConfig, title });
  };

  // Re-selected from live data on every render so the list follows edits/deletes.
  const drillWorklogs = useMemo<Worklog[]>(() => {
    if (!drill) return NO_WORKLOGS;
    return drill.source === 'timesheet'
      ? selectTimesheetWorklogs(worklogs, drill.groupBy, drill.ref)
      : selectPivotWorklogs(worklogs, drill.config, drill.ref);
  }, [drill, worklogs]);

  const describeSaved = (change: WorklogChange): string | undefined => {
    if (change.kind !== 'upsert') return undefined;
    const text = `${formatDuration(change.worklog.timeSpentSeconds, prefs.durationFormat)} on ${change.issue.key}.`;
    switch (savedChangeHiddenReason(change, range, effectiveFilters, timeZone)) {
      case 'range':
        return `${text} It is outside the selected period, so it isn't shown in the report.`;
      case 'filters':
        return `${text} It doesn't match the current filters, so it isn't shown in the report.`;
      default:
        return text;
    }
  };

  const onLogSaved = (change: WorklogChange) => {
    const editing = logState?.mode === 'edit';
    data.applyChange(change);
    setLogState(null);
    flags.success(editing ? 'Worklog updated' : 'Time logged', describeSaved(change));
  };

  const onDrillChanged = (change: WorklogChange) => {
    data.applyChange(change);
    flags.success(change.kind === 'delete' ? 'Worklog deleted' : 'Worklog updated');
  };

  const retryAll = () => {
    for (const c of snapshot?.chunks ?? []) if (c.phase === 'error') data.retryChunk(c.id);
  };

  // ---- Page state ----
  const settledOk = !!snapshot && snapshot.settled && snapshot.failedChunks === 0;
  const allFailed =
    !!snapshot && snapshot.settled && snapshot.chunks.length > 0 && snapshot.failedChunks === snapshot.chunks.length;
  // Only the "show people with no time" setting turns an empty result into a
  // grid; the viewer's own always-present row alone keeps the empty state.
  const gridShowsEmptyPeople = view === 'timesheet' && timesheetConfig.groupBy === 'person' && emptyPeople.length > 0;
  const showEmpty = settledOk && worklogs.length === 0 && !gridShowsEmptyPeople;
  const configuredTargetSeconds = Math.max(0, prefs.targetHoursPerDay) * 3600;
  // Expected hours describe a person's WHOLE working day. When the data is
  // narrowed to some projects, issues or a comment text, a person's hours in that
  // slice are not expected to reach the target, so under/over colouring would
  // flag almost everyone. Turn it off and say why.
  const narrowedForTarget =
    effectiveFilters.projectKeys.length > 0 ||
    effectiveFilters.issueKeys.length > 0 ||
    effectiveFilters.commentContains.trim() !== '';
  const targetSeconds = narrowedForTarget ? 0 : configuredTargetSeconds;
  const filtersActive = hasActiveFilters(effectiveFilters, !!lockedProjectKey);
  const failedRanges = useMemo(
    () => (snapshot?.chunks ?? []).filter((c) => c.phase === 'error').map((c) => ({ startDate: c.startDate, endDate: c.endDate })),
    [snapshot],
  );
  const pageRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  useTableOffset(pageRef, mainRef);

  const settingsValues: SettingsValues = {
    targetHoursPerDay: prefs.targetHoursPerDay,
    showEmptyPeople: prefs.showEmptyPeople,
    hideWeekends: prefs.hideWeekends,
  };
  const onSettingsChange = (v: SettingsValues) => {
    if (
      v.targetHoursPerDay !== prefs.targetHoursPerDay ||
      v.showEmptyPeople !== prefs.showEmptyPeople ||
      v.hideWeekends !== prefs.hideWeekends
    ) {
      updatePrefs({ targetHoursPerDay: v.targetHoursPerDay, showEmptyPeople: v.showEmptyPeople, hideWeekends: v.hideWeekends });
    }
  };

  return (
    <div className="tr-page" ref={pageRef}>
      <PageHeader
        projectName={lockedProjectKey ? ctx.projectName || lockedProjectKey : undefined}
        onLogTime={() => openLogTime({ date: today })}
        actions={
          <>
            <SavedViewsMenu
              views={savedViews}
              currentSettings={currentSettings}
              onApply={applySavedView}
              onViewsChange={onSavedViewsChange}
            />
            <ExportMenu
              view={view}
              range={range}
              durationFormat={prefs.durationFormat}
              timeZone={timeZone}
              timesheet={timesheetResult}
              pivot={pivotResult}
              worklogs={worklogs}
              isDisabled={worklogs.length === 0}
              isLoading={data.loading}
              failedRanges={failedRanges}
            />
            <SettingsPopup values={settingsValues} onChange={onSettingsChange} />
          </>
        }
      />

      <Toolbar
        view={view}
        onViewChange={setView}
        durationFormat={prefs.durationFormat}
        onDurationFormatChange={(durationFormat) => updatePrefs({ durationFormat })}
        onRefresh={data.refresh}
        isLoading={data.loading}
        dateControl={<DateRangeControl range={range} today={today} onChange={(r) => setRange(normalizeRange(r))} />}
        filters={
          <FilterBar
            filters={effectiveFilters}
            projects={projects}
            users={users}
            myAccountId={accountId}
            myDisplayName={myself.displayName}
            lockedProject={
              lockedProjectKey ? { key: lockedProjectKey, name: ctx.projectName || lockedProjectKey } : undefined
            }
            onChange={onFiltersChange}
          />
        }
        grouping={
          <GroupingControls
            view={view}
            timesheet={timesheetConfig}
            pivot={pivotConfig}
            onTimesheetChange={setTimesheetConfig}
            onPivotChange={setPivotConfig}
          />
        }
      />

      <LoadStatus snapshot={snapshot} loading={data.loading} onRetryChunk={data.retryChunk} onRetryAll={retryAll} />

      {!allFailed && (
        <SummaryBar
          stats={stats}
          durationFormat={prefs.durationFormat}
          inflated={view === 'pivot' && pivotResult.inflated}
          legend={
            view !== 'timesheet' ? undefined : targetSeconds > 0 ? (
              <StatusLegend targetSeconds={targetSeconds} durationFormat={prefs.durationFormat} />
            ) : narrowedForTarget && configuredTargetSeconds > 0 ? (
              <span className="tr-summary-note">
                Target colouring is off while filtered by project, issue or comment, because it compares a whole working
                day with the target.
              </span>
            ) : undefined
          }
        />
      )}

      <main className="tr-main" ref={mainRef}>
        {allFailed ? null : showEmpty ? (
          <ReportEmptyState
            hasFilters={filtersActive}
            onLogTime={() => openLogTime({ date: today })}
            onClearFilters={clearFilters}
          />
        ) : view === 'timesheet' ? (
          <TimesheetView
            result={timesheetResult}
            durationFormat={prefs.durationFormat}
            targetSeconds={targetSeconds}
            hideWeekends={prefs.hideWeekends}
            myAccountId={accountId}
            onCellClick={onTimesheetCellClick}
            onLogTime={openLogTime}
          />
        ) : (
          <PivotView result={pivotResult} durationFormat={prefs.durationFormat} onCellClick={onPivotCellClick} />
        )}
      </main>

      <ModalTransition>
        {drill && (
          <WorklogDrillDown
            title={drill.title}
            worklogs={drillWorklogs}
            durationFormat={prefs.durationFormat}
            timeZone={timeZone}
            siteUrl={ctx.siteUrl}
            myAccountId={accountId}
            logPrefill={drill.source === 'timesheet' ? drill.logPrefill : undefined}
            onLogTime={openLogTime}
            onEdit={(worklog) => setLogState({ mode: 'edit', worklog })}
            onChanged={onDrillChanged}
            onClose={() => setDrill(null)}
          />
        )}
      </ModalTransition>

      <ModalTransition>
        {logState && (
          <LogTimeModal
            mode={logState.mode}
            worklog={logState.mode === 'edit' ? logState.worklog : undefined}
            prefill={logState.mode === 'create' ? logState.prefill : undefined}
            timeZone={timeZone}
            projectKeys={lockedProjectKey ? [lockedProjectKey] : undefined}
            recentIssues={recentIssues}
            durationFormat={prefs.durationFormat}
            onSaved={onLogSaved}
            onClose={() => setLogState(null)}
          />
        )}
      </ModalTransition>
    </div>
  );
}
