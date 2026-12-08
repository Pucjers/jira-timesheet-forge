# Changelog

All notable changes to Time Report are recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Version numbers are the `version` field in `package.json` and
`static/timetracker/package.json`. Forge keeps its own app version numbers
(major versions), which are separate from these.

To see the code changes of a release, read the git history
(`git log --oneline`).

## [1.0.0] - 2026-12-08

The app was read-only (one pivot table). It is now a time report and time
logging app: a day timesheet, a pivot report, drill-down to single worklogs,
and logging, editing and deleting your own worklogs. The UI was rebuilt with
Atlaskit (Atlassian's design system). Data is loaded in small chunks in the
browser instead of in one large backend call.

### Added

- **Timesheet view** (`views/TimesheetView.tsx`, `lib/timesheet.ts`). One
  column per day of the selected period, plus a Total column.
  - Rows are grouped by user or by issue. Each row expands to show its issues
    (or its users).
  - Weekends are shaded. Today's column is highlighted.
  - Target-hours colouring per day, in the user grouping only: Missing (a
    working day up to and including today with nothing logged), Under, Met,
    Over the expected hours, and Weekend (time logged on a Saturday or
    Sunday). A legend (`views/StatusLegend.tsx`) explains the colours. Every
    coloured cell also has a text tooltip.
  - Days whose data is still loading or failed to load are hatched (tooltip
    "still loading" or "could not be loaded, use Retry above"). They are not
    counted as Missing and are left out of expected hours.
  - The row total is compared with the expected hours of loaded working days
    up to today (plus future working days that already have time logged), so
    the current week or month is not shown as under-logged for days that have
    not happened yet.
  - A "+" button on a day cell opens the Log time dialog for that day, always
    for you. It appears on your own row and its issue rows in the user
    grouping, and on every issue row (and your own user row under it) in the
    issue grouping. The issue is prefilled when the row is an issue.
  - Your own row is always shown in the user grouping (unless a user filter
    leaves you out), so there is always a cell to log time from.
- **Pivot report** improvements (`views/PivotView.tsx`, `lib/pivot.ts`):
  - Optional second row level ("Then by").
  - New dimension: Status (issue status).
  - Day, week and month columns show every period of the range, also periods
    with no time.
- **Drill-down** (`components/WorklogDrillDown.tsx`). Clicking any cell, row
  total, column total or grand total, in either view, lists the worklogs behind
  that number: date, start time, author, issue, duration and comment. The list
  uses the same grouping code as the table, so it always adds up to the cell.
- **Log time** (`components/LogTimeModal.tsx`, button "Log time" in the page
  header). Fields: issue (picker with "Recent" issues from loaded data, then
  Jira's issue search), date, start time (optional, default 09:00, in your
  Jira time zone), duration (for example `1h 30m`, 1 minute to 24 hours) and
  comment. Jira's remaining estimate is adjusted automatically
  (`adjustEstimate=auto`).
- **Edit and delete your own worklogs** from the drill-down. Delete asks for
  confirmation first. When editing, the issue cannot be changed; the comment is
  only sent to Jira when you changed it, so a rich Jira comment (mentions,
  formatting) is not overwritten with plain text.
- Totals update in the page after a log, edit or delete, without reloading the
  report. If the saved worklog is outside the period or does not match the
  filters, the success message says so.
- **Date range control** (`components/DateRangeControl.tsx`): presets This week,
  Last week, This month, Last month; a custom range; Previous period and Next
  period buttons; a Today button that jumps to the current period of the same
  kind.
- **Duration format toggle** in the toolbar: "1h 30m" or decimal hours ("1.5h").
  Applies to tables, legend, drill-down and the "Current view (CSV)" export.
  The "All worklogs (CSV)" export always has both a decimal hours column and
  an "h m" column.
- **Settings** (`components/SettingsPopup.tsx`, gear button "Report
  settings"): expected hours per working day, Monday to Friday (0 to 24,
  default 8; 0 turns colouring off), show people with no time logged (default
  on; timesheet grouped by user only), hide weekends (default off; timesheet
  only).
- **Saved views** (`components/SavedViewsMenu.tsx`): save the current view,
  dates, filters and grouping under a name; apply, replace or delete it later.
  Relative presets (for example "This month") are recomputed on the day you
  open the view.
- The last-used settings are restored on the next visit. Saved views,
  last-used settings and preferences are stored in the browser's
  `localStorage`, one set per Jira account (`lib/storage.ts`, key prefix
  `timeReport.v1:<accountId>:`). They are not shared between browsers or
  devices.
- **CSV export** (`components/ExportMenu.tsx`, `lib/csv.ts`):
  "Current view (CSV)" exports the timesheet or the report table (all
  sub-rows, and all days even when weekends are hidden);
  "All worklogs (CSV)" exports one row per worklog (date, start time, author,
  issue key, issue summary, project, issue type, parent, labels, components,
  hours as a decimal, duration as "h m", comment, worklog ID). Export is
  disabled while data is loading and when nothing is loaded. If some dates
  failed to load, the file starts with a line that names the missing dates.
- **Loading progress and retry** (`components/LoadStatus.tsx`): a progress bar
  ("Loading N of M weeks · K issues found"); when a part fails, a message with
  "Retry all" and a per-week Retry button (when every part fails, one error
  message with a single "Retry"). The Refresh icon button in the toolbar
  ("Reload data from Jira") reloads the data from Jira.
- Human-readable error messages for every failure (`lib/errors.ts`,
  `describeError`), for example "Jira is busy right now" or "You can't log time
  on this issue", instead of raw error text.
- Light and dark theme that follows Jira, through `view.theme.enable()` and
  Atlaskit design tokens (`enableTheming` in `bridge.ts`).
- New resolvers: `searchIssues`, `getWorklogs`, `pickIssues`, `addWorklog`,
  `updateWorklog`, `deleteWorklog` (see Changed for the resolver API).
- **Mock backend for development** (`static/timetracker/src/dev/mockBackend.ts`).
  Run `npm --prefix static/timetracker run dev` and open
  http://127.0.0.1:5173/ in a normal browser. URL flags: `?theme=dark`,
  `?mockFail=1` (about 1 in 6 worklog calls fail), `?project=WEB` (simulates
  the project page), `?mock=1` (use the mock even inside an iframe). The mock
  is only used in `vite dev` and is never included in production builds (a
  test checks the built bundle).
- **Unit tests** with Vitest: 8 backend test files (`src/resolvers/*.test.ts`)
  and 20 frontend test files (`static/timetracker/src/**/*.test.ts`),
  including adversarial tests for time zones, DST and unusual UTC offsets. The
  frontend tests run in the `Pacific/Chatham` zone (override with `TEST_TZ`) so
  any accidental use of the machine's local time fails.
- Scripts in the root `package.json`: `npm test` (backend and frontend tests),
  `npm run test:backend`, and `npm run check` (lint, all tests, UI build).
- `.gitattributes` normalises line endings to LF.
- Documentation: English `README.md`, `docs/architecture.md` (how the app
  works inside), `docs/user-guide.md` (how to use it) and
  `docs/development.md` (how to change, test and release it).

### Changed

- **Atlaskit redesign.** The UI uses Atlaskit components. A toolbar at the top
  (view switch Timesheet / Report, date range, project and user filters, "More
  filters" for issue keys and comment text, grouping, duration format,
  Refresh) replaces the left filter sidebar. The page header holds "Log time",
  saved views, Export and Settings.
- The default view on first visit is the Timesheet for this week, grouped by
  user. The default report grouping is still User x Project.
- **The pivot is built in the browser** (`lib/pivot.ts`) instead of on the
  backend. Switching views or grouping does not call Jira again.
- **Chunked loading with a cache** (`data/worklogCache.ts`, `lib/chunks.ts`).
  The date range is split into week-aligned chunks of at most 7 days. Two
  chunks load in parallel. Each chunk pages through `searchIssues` (100 issues
  per page), then calls `getWorklogs` with batches of 20 issue keys. Results
  are cached per scope (filters and time zone) and date range. A sub-range of
  a cached range is served from the cache. Refresh drops the cache of the
  current scope.
- **Resolver API.** The backend now has small resolvers sized for the 25 s
  Forge invocation limit: `getMyself`, `getProjects`, `getUsers`,
  `searchIssues` (one Jira search page), `getWorklogs` (at most 25 issue keys
  per call), `pickIssues`, `addWorklog`, `updateWorklog`, `deleteWorklog`.
  The shared types are in `src/shared/contract.ts`. Every payload is validated
  (`src/resolvers/validate.ts`).
- **Error envelope.** Every resolver returns
  `{ ok: true, data }` or `{ ok: false, error }`, where `error` has an
  `ErrorCode` (for example `RATE_LIMITED`, `DEADLINE`, `PERMISSION_DENIED`,
  `NOT_OWN_WORKLOG`), a human-readable message and a `retryable` flag.
  Resolvers no longer throw (Forge turns thrown errors into an opaque string).
  The one exception is Forge's consent error, which is passed through so Jira
  can show the "Allow access" screen.
- Backend requests: each invocation has a 20 s deadline and stops with a
  retryable `DEADLINE` error instead of being killed at 25 s. HTTP 429 and 503
  are still retried with backoff (honouring `Retry-After`), but a POST that
  creates a worklog is retried only on 429, so the same time cannot be logged
  twice. The cap of 8 parallel Jira requests per invocation is kept.
- **Totals of multi-valued dimensions** (Label, Component). The old
  `getReport` added a worklog to the row total once per column bucket and to
  the column total once per row bucket. Example: a 1 h worklog on an issue
  with two labels, report User x Label, added 2 h to the user's row total. Now
  each worklog counts once in its row total, once in its column total and once
  in the grand total. Cells still count it under every label or component, so
  the cells of a row can add up to more than the row total; the summary bar
  still says so.
- Worklogs are de-duplicated by worklog ID when chunks are merged.
- Worklog comments are converted from Jira's rich format (ADF) to plain text
  with line breaks kept (`src/resolvers/adf.ts`); the old code joined all text
  with spaces.
- The report reloads by itself when the period or a filter changes. There is
  no page-wide Apply button any more (the custom range and "More filters"
  popups have their own Apply buttons).
- **Project page.** It is still pre-filtered to its project and the project
  cannot be changed. New: the title is "Time Report · <project name>"; the
  issue picker in Log time only suggests issues of that project; filters
  changed on the project page do not overwrite the project choice of the
  global page.
- **Target colouring and "people with no time" when data is narrowed.** When
  the data is narrowed by project, issue key or comment text, target colouring
  is turned off and the summary bar says why ("Target colouring is off while
  filtered by project, issue or comment, because it compares a whole working
  day with the target."): a person's slice of one project is not expected to
  reach the daily target. With no user filter, people with
  no time are not listed in that case either. The project page is always
  narrowed, so it never shows target colouring.
- `npm run lint` now type-checks both packages (there is no ESLint).
- `React.StrictMode` is not used: its development-only double mount left
  Atlaskit modal dialogs empty in `vite dev`.

### Removed

- The unused OAuth scope `read:me`. The profile endpoint the app uses
  (`/rest/api/3/myself`) is covered by `read:jira-user`.
- The `getReport` resolver and the server-side pivot:
  `src/resolvers/collect.ts` and `src/resolvers/reports.ts`.
- `src/types.ts` (replaced by `src/shared/contract.ts`).
- Old frontend components `views/FilterSidebar.tsx`, `views/MultiSelect.tsx`,
  `views/PivotTable.tsx`, and helpers `lib/export.ts` and `lib/format.ts`
  (replaced by `lib/csv.ts`, `lib/duration.ts` and `lib/dates.ts`).
- The collapsible filter sidebar.

### Fixed

- **Worklog day in the viewer's time zone.** The old code took the first 10
  characters of Jira's `started` timestamp as the day. That is wrong when the
  offset in the timestamp differs from the viewer's zone. The day is now the
  calendar day of `started` in the viewer's Jira profile time zone
  (`getMyself.timeZone`; `startedToDay` in `lib/timezone.ts`).
- **Worklogs near midnight.** The old code asked Jira for worklogs started
  after UTC midnight of the first day, so in zones ahead of UTC worklogs early
  on the first day could be dropped. Each chunk now uses the exact day bounds
  in the viewer's zone (plus one minute of margin). The issue search also
  widens each chunk by one day on each side, because the time zone that JQL
  `worklogDate` uses is not documented for Jira Cloud; worklogs are then
  filtered exactly by their computed day.
- New worklogs are sent with the UTC offset of the viewer's zone on that date
  (`formatJiraStarted`), so they land on the chosen day.
- Large reports (for example a month for all users and projects) no longer
  run in a single resolver call that could exceed the 25 s Forge limit.
- An issue that was deleted or hidden between the search and the worklog
  fetch is skipped. Before, its 404 failed the whole report.
- An issue's worklogs are read page by page. The old code read only the first
  page of the issue worklog endpoint.
- One failed part of the period no longer loses the whole report: the rest is
  shown and the failed part can be retried.
- CSV cells that contain a carriage return are now quoted.

### Security

- CSV export: cells containing a semicolon or tab are quoted, and formulas after
  leading whitespace are neutralised, so the formula-injection guard also holds
  when Excel splits files on `;` (common list separator outside English locales).
- Least privilege: the unused `read:me` scope was removed.
- Dev tooling updated to clear `npm audit` advisories: vitest 5, Vite 7,
  @vitejs/plugin-react 5 (Vite 8 was not used: its Rolldown bundler breaks
  Atlaskit icon imports at runtime).
- Every Jira call still runs as the current user (`api.asUser()` in
  `src/resolvers/jira.ts`), so Jira's own permissions decide what each person
  can see and change.
- `updateWorklog` and `deleteWorklog` only act on the caller's own worklogs.
  The backend reads the worklog and the current user first and fails with
  `NOT_OWN_WORKLOG` otherwise. Jira permissions apply on top.
- CSV formula-injection guard: a text cell that starts with `=`, `+`, `-`,
  `@`, a tab or a carriage return is prefixed with `'`, so spreadsheet apps do
  not run it as a formula.
- Error messages no longer contain raw Jira response bodies. The old code put
  Jira's response text into the error shown to the user. Now the `message`
  is written by the app; Jira's parsed error messages (or a short, trimmed,
  tag-free excerpt of an unknown body) go into a separate `details` list,
  which the UI shows only under "Show details" or for validation errors.
- Resolver payloads are validated (issue key format, list sizes, text lengths,
  timestamp format) and JQL values are escaped, with control characters
  removed (`src/resolvers/validate.ts`, `src/resolvers/jql.ts`).

### Upgrade notes

- **New scope `write:jira-work`** (needed to add, edit and delete worklogs).
- **New CSP entry** `permissions.content.styles: 'unsafe-inline'` in
  `manifest.yml`. Atlaskit injects `<style>` elements at runtime, which the
  default Custom UI CSP blocks. Scripts and other assets still load only from
  the bundled resource.
- Both changes are major-version changes in Forge. Steps:
  1. `npm run deploy` (builds the UI, then runs `forge deploy`).
  2. `forge install --upgrade` (or upgrade the app in Jira under Manage apps).
  3. A Jira site admin must approve the new permissions. Until then the site
     keeps running the old version.
  4. Users may see Jira's "Allow access" consent screen on first open.
- Saved views, last-used settings and preferences are new and start empty.
  On first open every user sees the defaults: Timesheet, this week, grouped by
  user; duration "1h 30m"; 8 expected hours per working day; people with no
  time shown; weekends shown.

### Not verified against a live Jira site

Release 1.0.0 was tested only with unit tests and with the mock backend in a
normal browser. It has not been run inside Jira. In particular, these are not
verified:

- Everything at runtime inside Jira (the Forge iframe, resolvers against real
  Jira data, the consent flow).
- Jira's exact error wording for time tracking turned off, non-editable issues
  and permission errors. The mapping to `TIME_TRACKING_DISABLED`,
  `ISSUE_NOT_EDITABLE` and `PERMISSION_DENIED` uses text heuristics
  (`src/resolvers/errors.ts`).
- Whether JQL `worklogDate` uses the user's or the site's time zone (hence the
  one-day search margin).
- `localStorage` inside the Forge iframe. Some browsers (for example Safari)
  may clear or block it; saved views would then be lost.
- Atlaskit under Forge's Content Security Policy.
- The theme in Jira's dark mode.
- The behaviour of the history section of Jira's issue picker (the app drops
  picks from other projects on the project page).

## [0.1.0] - release date not recorded

The first version of the app (the first commit in this repository).

- Read-only Jira Cloud app on Atlassian Forge, Custom UI (Vite, React,
  TypeScript) with a global page and a project page (pre-filtered to the
  project).
- One report: a two-dimensional pivot table (rows x columns) with row, column
  and grand totals and an issue count. Dimensions: user, project, issue, issue
  type, parent / epic, label, component, day, week, month. Default: user x
  project for this week.
- Filters in a left sidebar: projects, users (or all users), issue keys,
  comment text, start and end date, applied with a button.
- CSV export of the pivot.
- Backend resolvers `getMyself`, `getProjects`, `getUsers` and `getReport`.
  `getReport` found issues with JQL (`worklogDate`, `worklogAuthor`,
  `project`, `issueKey`), fetched their worklogs (8 in parallel, retrying 429
  and 503), and built the whole pivot in one invocation.
- Scopes `read:jira-work`, `read:jira-user`, `read:me`. All Jira calls ran as
  the current user (`api.asUser()`).
- Known problems, fixed in 1.0.0: worklog day taken from the first 10
  characters of `started`; worklogs early on the first day could be missed;
  multi-valued dimension totals counted per (row, column) pair; raw Jira error
  text shown to users; no CSV formula-injection guard.
