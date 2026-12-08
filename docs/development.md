# Time Report: development guide

This guide is for a developer who must change, test or release
the Time Report app. It assumes no earlier knowledge of the project.

Time Report is a Jira Cloud app built on Atlassian Forge (Custom UI).
The backend is a set of Forge resolver functions in `src/`. The frontend is a
React 18 + Atlaskit single-page app in `static/timetracker/`, built with Vite
and shown inside Jira in an iframe.

Everything in this guide was checked against the code in this folder. Where a
statement could not be checked against a live Jira site, it says so. See
"What has not been verified" at the end.

Related documents: `docs/architecture.md` (how the app works: data flow,
chunking, time zones, limits), `docs/user-guide.md` (what users see),
`CHANGELOG.md`, `README.md`.

## Contents

1. Where the code lives
2. Repository layout
3. Local setup
4. Commands
5. Mock dev mode (UI without Jira)
6. `forge tunnel` (resolvers locally, against a real site)
7. Tests
8. Coding conventions
9. Recipes
   - 9.1 Add a pivot dimension
   - 9.2 Add a filter
   - 9.3 Add a resolver
   - 9.4 Change scopes or CSP
10. Releasing
11. Troubleshooting
12. What has not been verified

## 1. Where the code lives

- The source code lives in this git repository. `git log --oneline` shows the
  history.
- The first commit is the baseline: a read-only pivot report. The commits after
  it are release 1.0.0.

## 2. Repository layout

One line per important file. Test files sit next to the code they test and are
listed in section 7.

```
manifest.yml                     Forge manifest: globalPage + projectPage modules, resolver function, scopes, CSP
package.json                     root scripts (lint, test, check, build:ui, deploy, tunnel) and backend deps
package-lock.json                lock file for the root (backend) dependencies
tsconfig.json                    TypeScript config for the backend (src/), CommonJS, strict
vitest.config.mts                vitest config for the backend tests (src/**/*.test.ts, Node)
.gitignore                       ignores node_modules, static/timetracker/dist, .forge, the saved HTML snapshot
.gitattributes                   forces LF line endings
README.md                        overview, features, first deployment
CHANGELOG.md                     release notes per version
docs/architecture.md             how the app works (backend, frontend data flow, limits)
docs/user-guide.md               end-user guide
docs/development.md              this file

src/                             BACKEND (Forge function, Node.js 22 runtime)
  index.ts                       entry point; manifest handler "index.handler" re-exports the resolver
  shared/contract.ts             resolver payload/response types shared with the frontend (TYPES ONLY)
  resolvers/index.ts             registers every entry of the handlers map with @forge/resolver
  resolvers/handlers.ts          the 9 resolvers; resolverFn wrapper (deadline, validation, envelope)
  resolvers/jira.ts              jiraRequest (asUser, retries 429/503), Deadline (20 s), mapLimit, JIRA_CONCURRENCY = 8
  resolvers/errors.ts            ResolverFailure, fail(), mapJiraError (Jira answer -> ErrorCode + message), consent check
  resolvers/validate.ts          payload validators (BAD_REQUEST on malformed input), limits such as MAX_WORKLOG_ISSUE_KEYS = 25
  resolvers/jql.ts               JQL builders: buildWorklogSearchJql, buildProjectFilterJql, jqlString quoting
  resolvers/mapping.ts           Jira JSON -> contract types; ISSUE_FIELDS; filterWorklogs; issue picker mapping
  resolvers/adf.ts               Atlassian Document Format <-> plain text for worklog comments
  test/fakeJira.ts               FakeJira (scripted transport) and FakeClock for backend tests

static/timetracker/              FRONTEND (Custom UI resource "main", served from dist/)
  package.json                   UI scripts (dev, build, typecheck, test, preview) and UI deps
  vite.config.ts                 Vite config; base: '' (relative asset URLs, required by Forge)
  vitest.config.ts               UI test config; sets process.env.TZ (see section 7)
  tsconfig.json                  TypeScript config for the UI (bundler resolution, react-jsx)
  index.html                     HTML shell
  public/icon.svg                app icon (manifest: resource:main;icon.svg)
  src/main.tsx                   bootstraps: enableTheming(), then renders <App/> (no React.StrictMode)
  src/App.tsx                    boot (context, myself, projects, users) and the report page state
  src/bridge.ts                  the only module that talks to Forge; api.* calls; switches to the mock in dev
  src/types.ts                   frontend types (Dimension, ScopeFilters, PivotConfig, ...) + contract re-exports
  src/styles.css                 page styles (design tokens with fallbacks)
  src/data/worklogCache.ts       WorklogCache: chunked loading, per-scope cache, per-chunk retry, local updates
  src/data/useWorklogData.ts     React hook around the single page-wide WorklogCache instance
  src/lib/chunks.ts              splitIntoChunks, planChunks, scopeKey, fetchWindow, mergeWorklogs, batch, mapLimit
  src/lib/filters.ts             matchesFilters, enrichWorklog, parseIssueKeys, savedChangeHiddenReason
  src/lib/pivot.ts               DIMENSIONS, bucketsFor, buildPivot, selectPivotWorklogs (drill-down)
  src/lib/timesheet.ts           day timesheet rows, totals, target-hours statuses
  src/lib/timezone.ts            worklog day in the viewer's zone, formatJiraStarted, zone offsets
  src/lib/dates.ts               calendar-day helpers on "yyyy-mm-dd" strings, presets, ISO weeks
  src/lib/duration.ts            parse "1h 30m" / "1.5h" / "90m", format h m or decimal
  src/lib/csv.ts                 CSV of the pivot, the timesheet and raw worklogs; formula-injection guard
  src/lib/storage.ts             localStorage: preferences, last-used settings, saved views (validated on load)
  src/lib/errors.ts              AppError, client error codes, human-readable messages (describeError)
  src/lib/testing.ts             test fixtures (not used by app code)
  src/dev/mockBackend.ts         in-memory mock of every resolver for `vite dev` (never in production builds)
  src/views/TimesheetView.tsx    timesheet grid
  src/views/PivotView.tsx        pivot table
  src/views/StatusLegend.tsx     legend of the timesheet status colours
  src/views/table/shared.tsx     helpers shared by both tables (expansion, keyboard navigation)
  src/views/tables.css           table styles
  src/components/PageHeader.tsx  page title (plus the project name on a project page), Log time button, actions slot (saved views, export)
  src/components/SummaryBar.tsx  total, worklog/issue/people counts, label/component note, legend slot
  src/components/ReportEmptyState.tsx  "No time logged in this period" with Log time / Clear filters
  src/components/Toolbar.tsx     view switch, duration format toggle, refresh
  src/components/DateRangeControl.tsx  presets, custom range, previous/next, Today
  src/components/FilterBar.tsx   project/user pickers, more filters (issue keys, comment); hasActiveFilters
  src/components/GroupingControls.tsx  timesheet grouping and pivot axes ("Then by")
  src/components/LogTimeModal.tsx      log time / edit worklog dialog
  src/components/IssuePicker.tsx       issue search for the log time dialog
  src/components/WorklogDrillDown.tsx  worklogs behind a cell; edit/delete own worklogs
  src/components/ConfirmDialog.tsx     confirmation modal (delete)
  src/components/ExportMenu.tsx        CSV export menu
  src/components/SavedViewsMenu.tsx    saved views
  src/components/SettingsPopup.tsx     expected hours, show people with no time, hide weekends
  src/components/LoadStatus.tsx        progress bar, failed chunks with Retry
  src/components/BootError.tsx         error screen when the page cannot start
  src/components/flags.tsx             success/error/info flags
  src/components/dialogs.css           dialog styles
```

`static/timetracker/dist/` is the build output. It is generated, ignored by
git, and is what `forge deploy` uploads (manifest `resources[0].path`).

## 3. Local setup

Prerequisites:

- Node.js and npm. The Forge runtime is `nodejs22.x` (see `manifest.yml`), so
  Node.js 22 is the safest local choice. The checks for this guide were run
  with Node.js 24.16 and npm 11.13 on Windows.
- Forge CLI, only for deploy, install and tunnel: `npm install -g @forge/cli`.
  It is not a project dependency.
- Docker Desktop, only for `forge tunnel` (see section 6).

Install dependencies in both packages. They have separate `package.json` and
`package-lock.json` files:

```powershell
npm install
npm --prefix static/timetracker install
```

Then run all checks once to confirm the setup:

```powershell
npm run check
```

On this machine `npm run check` takes about 40 seconds.

## 4. Commands

Run root commands in the repository root. Run UI commands in
`static/timetracker`, or from the root with `npm --prefix static/timetracker run <name>`.

### Root (`package.json`)

| Command | What it runs | Use |
|---|---|---|
| `npm run lint` | `tsc --noEmit -p tsconfig.json` (backend), then the UI `typecheck` | Type checking of both packages. There is no ESLint; "lint" means TypeScript type checking. |
| `npm test` | `vitest run` (backend tests), then `npm --prefix static/timetracker test` (UI tests) | All unit tests of both packages. |
| `npm run test:backend` | `vitest run` | Backend tests only (`src/**/*.test.ts`). |
| `npm run check` | `npm run lint && npm test && npm --prefix static/timetracker run build` | Everything: type checks, all tests, production UI build. Run before every commit and release. |
| `npm run build:ui` | `npm --prefix static/timetracker install && npm --prefix static/timetracker run build` | Installs UI dependencies and builds `static/timetracker/dist`. |
| `npm run deploy` | `npm run build:ui && forge deploy` | Builds the UI and deploys the app. Without `-e`, `forge deploy` deploys to the Forge **development** environment. |
| `npm run install:dev` | `forge install --upgrade` | Upgrades an existing installation (needed after scope or CSP changes). |
| `npm run tunnel` | `forge tunnel` | Runs the resolvers on your machine for an installed development app (section 6). |

`npm run check` does not run `npm install`. Install dependencies first (section 3).

### UI (`static/timetracker/package.json`)

| Command | What it runs | Use |
|---|---|---|
| `npm run dev` | `vite --host 127.0.0.1 --port 5173` | Dev server with the mock backend. Open http://127.0.0.1:5173/ (section 5). |
| `npm run build` | `tsc --noEmit && vite build` | Type check, then production build into `dist/`. |
| `npm run typecheck` | `tsc --noEmit` | UI type checking only. |
| `npm test` | `vitest run` | UI unit tests (includes the production build test, section 7). |
| `npm run preview` | `vite preview` | Serves the production build. It has no mock and no Forge bridge outside Jira, so the page cannot start there. Not useful for normal work. |

Run one test file or a name filter:

```powershell
cd static/timetracker
npx vitest run src/lib/pivot.test.ts
npx vitest run pivot            # every UI test file whose path contains "pivot"
cd ../..
npx vitest run src/resolvers/jql.test.ts
```

## 5. Mock dev mode (UI without Jira)

The UI can run in a normal browser with an in-memory fake backend. Nothing
talks to Jira in this mode.

Start it:

```powershell
npm --prefix static/timetracker run dev
```

Then open http://127.0.0.1:5173/.

### How it is wired

- `src/bridge.ts` is the only module that talks to Forge. Every other module
  calls `api.*` (or `resolveContext`, `enableTheming`, `openIssue`,
  `issueUrl`).
- `isMockMode()` returns true only when `import.meta.env.DEV` is true (the
  Vite dev server) **and** the page is the top-level window (not inside the
  Jira iframe) or the URL has `?mock=1`. In a production build
  `import.meta.env.DEV` is false, so it always returns false.
- In mock mode, `call()` loads `src/dev/mockBackend.ts` with a dynamic
  `import()` that sits inside an `if (import.meta.env.DEV)` branch, and calls
  `mockInvoke(name, payload)`. Otherwise it calls `invoke()` from
  `@forge/bridge`.
- `@forge/bridge` is also loaded lazily. Importing it outside the Jira iframe
  throws at module load, which would break mock mode and the unit tests.
- `resolveContext()` returns `mockContext()` in mock mode.
- `enableTheming()` calls `setGlobalTheme` from
  `@atlaskit/tokens/set-global-theme` in mock mode and `view.theme.enable()`
  in Jira.
- `mockInvoke` returns the same `ResolverResult` envelope as the real backend
  and never throws.

### URL flags

| Flag | Effect |
|---|---|
| `?theme=dark` | Dark theme (light is the default). |
| `?mockFail=1` | About 1 in 6 `getWorklogs` calls fail with `RATE_LIMITED` (retryable). Use it to test partial failures, the warning and the per-chunk Retry. |
| `?project=WEB` | Pretend to be the project page of project WEB (filter locked to that project). Valid keys: `WEB`, `MOB`, `OPS`, `SEC`. An unknown key gives the global page. |
| `?mock=1` | Force mock mode even when the dev page is inside an iframe. |

Flags can be combined, for example `http://127.0.0.1:5173/?project=WEB&theme=dark`.

### What the mock simulates

- **Viewer:** Andrii Melnyk (`mock-user-me`), Jira time zone `Europe/Kyiv`,
  locale `en_US`.
- **People:** 8 users in different zones (Kyiv, New York, Kolkata, Warsaw,
  Stockholm, London, UTC). Their worklogs are entered in their own zone.
- **Projects:** WEB (Website), MOB (Mobile App), OPS (Operations),
  SEC (Security), 15 issues each. Issues 1 and 2 of each project are epics;
  other issues may have an epic parent, labels and components. Issues 3 and 9
  of each project have status Closed.
- **Worklogs:** from 105 days before today to 14 days after (future entries only
  for the viewer, a few planned ones). There are vacations, missing days, rare
  weekend work and some long days. The `started` offsets are mixed (author's
  own offset, `+0000`, `+0200`, `-0500`), as Jira may return any offset.
- **Time-zone edge cases:** two worklogs of the viewer, two days ago (or the
  last weekday before that, if that day is a weekend), at 23:30 and 00:30 Kyiv
  time, stored with `+0000`. Slicing the first 10
  characters of `started` would put them on the wrong day.
- **Deterministic data:** fixed seed (`20261209`), relative to "today" in Kyiv,
  so the same day always shows the same data. All data is in memory. Changes
  (log, edit, delete) are lost when the page reloads.
- **Latency:** 150 to 600 ms per call.
- **Paging:** `searchIssues` returns pages of 25 issues (the real backend uses
  100), so paging is exercised. `getWorklogs` accepts 1 to 25 keys.
- **Error paths** (for add, edit and delete):

  | Situation in the mock | Error code |
  |---|---|
  | Any issue in project SEC | `PERMISSION_DENIED` |
  | Any issue in project OPS | `TIME_TRACKING_DISABLED` |
  | An issue with status Closed | `ISSUE_NOT_EDITABLE` |
  | A worklog written by someone else (edit/delete) | `NOT_OWN_WORKLOG` |
  | Unknown issue or worklog | `NOT_FOUND` |
  | Duration under 1 minute, over 24 h (add) or over 7 days (edit), bad `started` | `VALIDATION` |
  | Malformed `searchIssues` / `getWorklogs` payload, unknown resolver | `BAD_REQUEST` |
  | `?mockFail=1`, random `getWorklogs` call | `RATE_LIMITED` |

- **Known difference:** with an empty query, the mock `pickIssues` returns the
  viewer's recently used issues. The real `pickIssues` returns `[]` for an
  empty query. The real UI does not depend on it: `IssuePicker` shows its own
  "Recent" list, built in `App.tsx` from the viewer's loaded worklogs.
- In the browser console the mock logs one line starting with
  `[time-report-mock-backend-3f9a1c] Mock backend active`.

### The mock is never in production builds

The production bundle must not contain the mock. Two things ensure this:

1. The only import of `./dev/mockBackend` is a dynamic import inside
   `if (import.meta.env.DEV)`. Vite replaces `import.meta.env.DEV` with
   `false` in production builds and drops the branch.
2. The test `static/timetracker/src/build.adversarial.test.ts` builds the
   app with Vite into a temporary folder and fails if any emitted file
   contains `MOCK_BACKEND_MARKER` (exported by `mockBackend.ts`), the seeded
   names (`mock-user-me`, `Andrii Melnyk`, `Olena Bondar`), a seeded comment,
   `example.atlassian.net` or `mockFail`, or if any emitted file name contains
   "mock". It runs as part of `npm test` and takes about 10 seconds.

If you add new mock-only strings, keep them out of the shared code. If you add
another dev-only module, guard its import the same way and extend the test.

## 6. `forge tunnel` (resolvers locally, against a real site)

`forge tunnel` (or `npm run tunnel`) runs the resolver functions on your
machine while the app runs inside a real Jira site. It is the only way to run
the backend code against real Jira data without deploying.

- It needs Docker Desktop running (as recorded for this project; newer Forge
  CLI versions may differ, check `forge tunnel --help`).
- The app must already be deployed and installed in the **development**
  environment (`forge deploy`, then `forge install`).
- Resolver calls still go through `api.asUser()`, so they use the permissions of
  the person who opens the page, exactly as in production.
- Backend changes (`src/`) are picked up without a deploy. `console.warn` and
  `console.error` output of the resolvers appears in the tunnel terminal.
- The manifest has no `tunnel.port` for the `main` resource, so the tunnel
  serves the built files in `static/timetracker/dist`. After a frontend change,
  rebuild with `npm --prefix static/timetracker run build`.
- `forge tunnel` was not run while preparing this release (see section 12).

Do not use the tunnel against a real site for experiments that write
worklogs: writes are real.

## 7. Tests

### Where they live

| Suite | Files | Config | Runner | Environment |
|---|---|---|---|---|
| Backend | `src/**/*.test.ts` | `vitest.config.mts` | vitest 5 | Node |
| UI | `static/timetracker/src/**/*.test.ts` | `static/timetracker/vitest.config.ts` | vitest 5 | Node (no DOM) |

At the time of writing: backend 8 files / 310 tests, UI 20 files / 441 tests,
all passing.

There are no React component tests. UI components are checked by hand in mock
mode. Keep logic out of components (see section 8) so it can be tested.

### Conventions

- `<module>.test.ts` next to the module: normal unit tests.
- `*.adversarial.test.ts` (UI) and `src/resolvers/adversarial.test.ts`
  (backend): tests written during code review to attack failure modes, for
  example wrong totals, time-zone bugs, duplicate writes, security holes.
  Many are property tests that compare against an independent reference
  implementation over random data. Keep them; add to them when you fix a bug.
- Backend tests replace the network and the clock: `setTransport(jira.transport)`
  and `setClock(clock)` from `src/resolvers/jira.ts`, with `FakeJira` and
  `FakeClock` from `src/test/fakeJira.ts`. Register answers with
  `jira.on('GET', /\/rest\/api\/3\/myself/, { status: 200, body: {...} })`.
  Unmatched requests get HTTP 599 so a test fails loudly. Restore with
  `setTransport(null)` and `setClock(null)` in `afterEach`.
- UI fixtures: `issue()`, `raw()` and `wl()` in
  `static/timetracker/src/lib/testing.ts`.
- Mock backend tests (`static/timetracker/src/dev/mockBackend.test.ts`) call `setMockLatency(false)`
  and `resetMockBackend()` in `beforeEach`.

### Static guard tests

These tests read source files and fail when a rule is broken:

- `src/resolvers/adversarial.test.ts`, "static guards":
  - no non-test file in `src/resolvers/` calls `asApp(`;
  - of those files, only `jira.ts` mentions `requestJira`, and it uses
    `api.asUser().requestJira`;
  - `manifest.yml` requests exactly the scopes `read:jira-user`,
    `read:jira-work`, `write:jira-work`.
- `src/resolvers/handlers.test.ts`, "implements every resolver of the
  contract": the `handlers` map has exactly the 9 expected names.
- `static/timetracker/src/build.adversarial.test.ts`: no mock in the
  production build (section 5).

When you change scopes or add a resolver on purpose, update these lists in the
same change.

### Time zone of the test run

The UI logic must not depend on the machine's time zone.
`static/timetracker/vitest.config.ts` sets:

```ts
process.env.TZ = process.env.TEST_TZ || 'Pacific/Chatham';
```

So the UI tests run by default in `Pacific/Chatham` (UTC+12:45, and UTC+13:45
in its summer). An accidental use of local time shows up as a failure.
`static/timetracker/src/tzIndependence.adversarial.test.ts` also switches `process.env.TZ` at
runtime and checks that results stay identical.

Run the UI suite in another zone with `TEST_TZ`:

```powershell
# PowerShell
$env:TEST_TZ = 'Pacific/Pago_Pago'; npm --prefix static/timetracker test; Remove-Item Env:TEST_TZ
```

```bash
# Git Bash
TEST_TZ=Pacific/Pago_Pago npm --prefix static/timetracker test
```

This works on Windows (checked). `TEST_TZ` only affects the UI suite. The
backend config does not set a time zone; the backend does not compute calendar
days (the frontend does).

### The build test

`static/timetracker/src/build.adversarial.test.ts` runs a real `vite build`
(through `node_modules/vite/bin/vite.js`) into a temporary folder, so the UI
dependencies must be installed. It has a 180-second timeout and deletes the
folder afterwards. It does not touch `dist/`.

## 8. Coding conventions

- **English only:** code, comments, UI text, error messages, docs and commit
  messages.
- **Pure logic in `static/timetracker/src/lib/`, with tests.** Date maths, time
  zones, durations, pivot, timesheet, CSV, filters and storage validation are
  pure functions with unit tests. Components in `components/` and `views/`
  render and wire state; they should not contain calculations that are not
  tested elsewhere. `data/worklogCache.ts` is framework-free for the same
  reason.
- **Calendar days are strings.** A day is a `"yyyy-mm-dd"` string (`IsoDate`).
  Use `lib/dates.ts` for day maths. Never use `new Date(...)` local-time getters
  for days. The day of a worklog is `startedToDay(started, viewerZone)` from
  `lib/timezone.ts`; never slice `started`. New worklogs are sent with
  `formatJiraStarted(day, time, viewerZone)`.
- **Contract types in `src/shared/contract.ts`, types only.** The frontend
  imports this file with `import type` across the package boundary (through
  `static/timetracker/src/types.ts`), and the Forge bundler also compiles it
  into the function. Never put runtime code (constants, functions, enums) in
  it. Shared constants are duplicated on purpose (for example the 25-key limit
  in `validate.ts` and `worklogCache.ts`).
- **Resolvers never throw.** Every resolver returns
  `{ ok: true, data } | { ok: false, error: ApiError }`. Raise failures with
  `fail(code, message, ...)` from `errors.ts`. The only exception is Forge's
  consent error (`isConsentRequiredError`), which must propagate so Forge can
  show the "Allow access" screen.
- **All Jira calls go through `jiraRequest` in `jira.ts`**, which uses
  `api.asUser()`. Never use `asApp()`. A test enforces this.
- **Messages are for end users.** `ApiError.message` must be plain English that
  is safe to show as-is. Jira's own messages go only into `details`, never into
  `message`. Note that the UI usually shows its own title and description per
  error code (`describeError` in `static/timetracker/src/lib/errors.ts`); it
  shows the server message only for `VALIDATION` (Jira's `details` first),
  `NOT_OWN_WORKLOG`, `JIRA_ERROR` and `UNKNOWN`. The full server message always
  appears in the resolver logs (`console.warn`, see section 11).
- **Design tokens, no hard-coded colours.** CSS uses design tokens with a
  light-theme fallback, for example
  `color: var(--ds-text-subtle, #505258);` and
  `padding: var(--ds-space-300, 24px);`. In TSX use `token('color.icon.success')`
  from `@atlaskit/tokens`. Do not write a colour without a token around it;
  otherwise Jira's dark theme breaks.
- **Atlaskit import paths (gotchas, for the installed versions):**
  - `DropdownMenu`: `import { DropdownMenu } from '@atlaskit/dropdown-menu/dropdown-menu';`
    The package root of `@atlaskit/dropdown-menu` 22.x does not export
    `DropdownMenu` (neither default nor named). `DropdownItem` and
    `DropdownItemGroup` do come from `'@atlaskit/dropdown-menu'`.
  - Buttons: `import Button, { IconButton } from '@atlaskit/button/new';`
    (the new button API; all buttons in the app use it).
  - Icons: one import per icon from `'@atlaskit/icon/core/<name>'`, for example
    `import ChevronDownIcon from '@atlaskit/icon/core/chevron-down';`.
    Icons take a `label` (use `label=""` for purely decorative icons).
  - `IconButton` requires `label` (its accessible name, also shown as a
    tooltip) and forbids `aria-label` (typed as `never`). Make the label say
    what the button does and to what, for example
    `` label={`Expand ${row.label}`} ``. Pass `isTooltipDisabled` where a
    tooltip would be noise (the expand chevrons in the tables).
- **No `React.StrictMode`.** `main.tsx` renders without it on purpose. Its
  development-only double mount left the Atlaskit modal portals empty, so
  dialogs never appeared in `vite dev`. Production builds are not affected
  either way. Effects must still be safe to run twice (clean up timers and
  aborts), as normal React practice.
- **No `window.confirm` / `alert`.** Use `components/ConfirmDialog.tsx` and the
  flags in `components/flags.tsx`.
- **Line endings:** LF (`.gitattributes`).

## 9. Recipes

Each recipe lists every place that must change. After any recipe run
`npm run check` and try the change in mock mode.

### 9.1 Add a pivot dimension

Example: group the pivot by issue priority.

1. **Type.** Add the value to `Dimension` in `static/timetracker/src/types.ts`.
2. **Dimension list.** Add an entry to `DIMENSIONS` in
   `static/timetracker/src/lib/pivot.ts`, in display order, with an English
   `label`. Set `multiValued: true` if one worklog can fall into several
   buckets (like labels), or `temporal: true` if the buckets are calendar
   periods. The grouping selects in `components/GroupingControls.tsx` and
   the CSV header (`dimensionLabel`) read this list, so they need no change.
3. **Bucketing.** Add a `case` to `bucketsFor` in `lib/pivot.ts`. TypeScript
   reports an error until every `Dimension` has a case. Rules:
   - an empty value goes to a bucket with key `'_none'` (it sorts last);
   - for free-text Jira values, build the key with `valueKey(value)` so a real
     value named `_none` cannot merge with the empty bucket;
   - set `issueKey` on the bucket if the label should link to an issue.
4. **Sorting.** `compareBuckets` sorts temporal dimensions by key and the rest by
   total (descending), then label. If the new dimension needs another order
   (for example priority rank), change `compareBuckets`.
5. **New issue field (if the dimension needs data the app does not load yet):**
   - add the Jira field id to `ISSUE_FIELDS` in `src/resolvers/mapping.ts`
     (it is used by both the `searchIssues` request body and the single-issue
     read in `fetchIssueMeta`);
   - map it in `mapIssue` in `mapping.ts`, with a safe default when missing;
   - add the property to `IssueMeta` in `src/shared/contract.ts`;
   - TypeScript then points to the other places that build an `IssueMeta`:
     `unknownIssue` in `lib/filters.ts`, `buildIssues` in
     `dev/mockBackend.ts` (give the mock realistic values), the fixture
     `issue()` in `lib/testing.ts`;
   - custom fields have site-specific ids (`customfield_NNNNN`); do not
     hard-code one without checking it on the target site;
   - every extra field makes each `searchIssues` page (100 issues) larger;
     the Forge response limit is 5 MB.
6. **Saved views.** Add the value to the `DIMENSIONS` set in
   `static/timetracker/src/lib/storage.ts`. `isSavedViewSettings` rejects
   unknown dimensions, and invalid saved views and last-used settings are
   silently dropped on load.
7. **CSV.** The pivot CSV needs no change. If you added an issue field, consider
   a new column in `worklogsToCsv` in `lib/csv.ts` (raw export) and update
   `lib/csv.test.ts`.
8. **Tests.**
   - `lib/pivot.test.ts`: update "lists every dimension in display order" and
     add the new case to "maps every dimension" and "uses _none buckets for
     missing values".
   - The consistency tests run over all of `DIMENSIONS` automatically:
     "selectPivotWorklogs matches buildPivot" in `lib/pivot.test.ts` and the
     property test in `lib/pivot-timesheet.adversarial.test.ts`. They prove
     that a drill-down returns exactly the worklogs behind each cell. Make
     sure their random data generators produce values for the new field
     (otherwise every worklog lands in `'_none'` and the test proves little).
   - Backend: `mapping.test.ts` for the new field mapping.

### 9.2 Add a filter

Example: filter by issue type.

The scope (filters + date range) decides which worklogs are loaded and how the
cache is partitioned. A filter that is forgotten in one place gives wrong or
stale data, so follow every step.

1. **Type.** Add the field to `ReportScope` in
   `static/timetracker/src/types.ts`. `ScopeFilters` is derived from it
   (`Omit<ReportScope, 'startDate' | 'endDate'>`).
2. **Cache key.** Add the field to `scopeKey` in
   `static/timetracker/src/lib/chunks.ts`, in canonical form (sorted,
   trimmed, case-normalised). If it is missing, two different filter values
   share one cache entry and the report shows data for the wrong filter.
   Add a case to `lib/chunks.test.ts`.
3. **Client-side match.** Add the check to `matchesFilters` in
   `static/timetracker/src/lib/filters.ts`. It is used after loading and when
   a just-saved worklog is applied locally (and by `savedChangeHiddenReason`
   for the "not shown because of the filters" message).
4. **Loading.** In `static/timetracker/src/data/worklogCache.ts`, add the field
   to `filtersOf` and pass it in the `searchIssues` and/or `getWorklogs`
   payloads in the chunk loader. Also add it to `requestKey` in
   `static/timetracker/src/data/useWorklogData.ts`: the hook rebuilds the scope
   from that canonical JSON before it calls the cache, so a field missing there
   never reaches the cache and changing it does not trigger a reload.
5. **Backend payload.** Decide where Jira can apply it:
   - an issue-level filter that JQL can express goes into
     `SearchIssuesPayload` (`src/shared/contract.ts`), `validateSearchIssues`
     (`src/resolvers/validate.ts`, restrict values with a strict regular
     expression because they end up in JQL), `WorklogSearchFilters` and
     `buildWorklogSearchJql` (`src/resolvers/jql.ts`; always quote values with
     `jqlString` or `inClause`);
   - a worklog-level filter goes into `GetWorklogsPayload`,
     `validateGetWorklogs` and `filterWorklogs` (`src/resolvers/mapping.ts`),
     like `commentContains`, and pass it in the `filterWorklogs(...)` call in
     the `getWorklogs` handler (`src/resolvers/handlers.ts`).
   Add tests to `validate.test.ts`, `jql.test.ts` and `handlers.test.ts`.
6. **Mock.** Apply the filter in `searchIssues` and/or `getWorklogs` in
   `static/timetracker/src/dev/mockBackend.ts`.
7. **UI.** Add the control to `components/FilterBar.tsx`. Update
   `hasActiveFilters` there. In `App.tsx` update `EMPTY_FILTERS` and
   `copyFilters`.
8. **Target colouring.** In `App.tsx`, `narrowedForTarget` and the
   `emptyPeople` logic switch off target colouring and "people with no time"
   when the data is narrowed by project, issue or comment. If the new filter
   narrows a person's day to a slice (an issue type does), add it to both
   conditions.
9. **Saved views.** Update `isSavedViewSettings` in
   `static/timetracker/src/lib/storage.ts`. Accept a missing field and treat
   it as empty: saved views and last-used settings written by the previous
   version do not have it, and invalid entries are dropped without warning.
   Also update `settingsKey` in
   `components/SavedViewsMenu.tsx`, which compares settings to decide which
   saved view is active. Add cases to `lib/storage.test.ts`.
10. **Project page.** On the project page `projectKeys` is forced to the page's
    project (`effectiveFilters` in `App.tsx`). Make sure the new filter does
    not undo this.

### 9.3 Add a resolver

1. **Contract.** In `src/shared/contract.ts` add the payload and response
   interfaces and an entry in `ResolverMap`:
   `myResolver: { payload: MyPayload; response: MyResponse };`.
   Types only. If the frontend needs the new types by name, add them to the
   re-export list in `static/timetracker/src/types.ts`.
2. **Validator.** In `src/resolvers/validate.ts` add
   `validateMyResolver(payload: unknown): MyPayload`. Throw `badRequest(...)`
   for malformed input. Restrict anything that goes into JQL or a URL to a
   safe shape (see `ISSUE_KEY_RE`, `PROJECT_KEY_RE`). Cap list lengths and
   string lengths.
3. **Handler.** In `src/resolvers/handlers.ts`:

   ```ts
   export const myResolver: Handler<'myResolver'> = resolverFn(
     'myResolver',
     validateMyResolver,
     async (p, deadline) => {
       const raw = await jiraRequest({
         method: 'GET',
         path: route`/rest/api/3/issue/${p.issueKey}`,
         operation: 'load the issue',   // verb phrase, used in user messages
         deadline,
       });
       return mapSomething(raw);
     },
   );
   ```

   - `resolverFn` creates the per-invocation `Deadline` (20 s budget inside
     Forge's 25 s limit), runs the validator inside the `try`, wraps the
     result in the envelope and logs failures.
   - Build paths with the `route` tag from `@forge/api` (it encodes
     parameters). Call Jira only through `jiraRequest` (it uses
     `api.asUser()`, retries 429 and, for idempotent requests, 503).
   - For many Jira requests use `mapLimit(items, JIRA_CONCURRENCY, fn)` from
     `jira.ts` and call `deadline.check(operation)` before each item.
   - Keep one invocation small. If the work grows with the data, let the
     frontend split it into several calls (as `getWorklogs` takes at most 25
     keys and the frontend sends 20).
   - `POST` is treated as non-idempotent: it is retried on 429 only. Pass
     `idempotent: true` for read-only POSTs (like the JQL search).
   - For writes: read anything you need for the response **before** the write
     (see the comment above `addWorklog`). If you change or delete existing
     data, decide the ownership rule; `assertOwnWorklog` is the pattern.
   - Map raw JSON in `mapping.ts` (pure, testable).
4. **Register.** Add the handler to the `handlers` map at the bottom of
   `handlers.ts`. `src/resolvers/index.ts` registers every key of that map;
   there is nothing else to register. Update the name list in
   `handlers.test.ts` ("implements every resolver of the contract").
5. **Bridge.** Add `myResolver: (p: MyPayload): Promise<MyResponse> => call('myResolver', p),`
   to `api` in `static/timetracker/src/bridge.ts`.
6. **Mock.** Add an implementation to `handlers` in
   `static/timetracker/src/dev/mockBackend.ts`. Its type requires an entry for
   every resolver, so the UI does not compile without it. Use the same error
   codes as the real backend (`fail(code, message, ...)`).
7. **Tests.** Backend: `handlers.test.ts` with `FakeJira` (success, Jira
   errors, retries if relevant), `validate.test.ts`, `mapping.test.ts`.
   UI: `mockBackend.test.ts`; `bridge.test.ts` if the bridge logic changes.
8. **Scope check.** Look up the OAuth scope that the Jira REST endpoint
   requires in the Atlassian REST API documentation. The app has
   `read:jira-work`, `read:jira-user` and `write:jira-work`. If the
   endpoint needs another scope, follow 9.4. Without the scope Jira answers
   401 "scope does not match", which `mapJiraError` reports as
   `PERMISSION_DENIED` ("The app is missing a Jira permission (OAuth scope)
   ..."). The UI shows its generic `PERMISSION_DENIED` text for it (for
   example "You can't log time on this issue"), so check the resolver logs.
9. **Errors in the UI.** New error situations should use an existing
   `ErrorCode`. If you add a code, add it to `ErrorCode` in the contract,
   `KNOWN_CODES` and `describeError` in `static/timetracker/src/lib/errors.ts`.

### 9.4 Change scopes or CSP

1. Edit `manifest.yml`:
   - OAuth scopes: `permissions.scopes`;
   - Content Security Policy: `permissions.content.styles` (currently
     `'unsafe-inline'`, because Atlaskit injects `<style>` elements at
     runtime).
   Update the comments next to them: they explain why each entry exists.
2. Update the scope list in the static guard test in
   `src/resolvers/adversarial.test.ts` ("manifest requests exactly the four
   expected scopes"). Rename the test if the count changes.
3. Run `npm run check`.
4. Adding a scope or an `unsafe-*` CSP entry is a **major version change** in
   Forge. After `npm run deploy`, the installed app keeps its old permissions
   until a site admin approves the new ones:

   ```powershell
   npm run deploy
   forge install --upgrade        # or: npm run install:dev
   ```

   The admin can also approve the update in Jira under Manage apps. Until
   then, calls that need a new scope fail (see "Consent prompt" and the 401
   case in section 11). Users may be asked to "Allow access" again.
5. Record the change in `CHANGELOG.md` and in the README permissions list.

Release 1.0.0 contains two such changes (`write:jira-work` and the styles CSP),
so the first deploy of 1.0.0 needs `forge install --upgrade`.

## 10. Releasing

1. Make sure the working tree is clean and on the right branch:
   `git status`.
2. Bump the version in **both** `package.json` files (they must match):

   ```powershell
   npm version 1.0.1 --no-git-tag-version
   npm --prefix static/timetracker version 1.0.1 --no-git-tag-version
   ```

   This also updates both `package-lock.json` files. These version numbers
   are the app's own release numbers. Forge keeps separate app versions
   (major versions change when permissions change).
3. Add a section to `CHANGELOG.md` (date, Added / Changed / Fixed, commits).
4. Run `npm run check`. Everything must pass.
5. Commit, tag (`git tag v1.0.1`) and push.
6. Deploy:

   ```powershell
   npm run deploy
   ```

   This installs UI dependencies, builds `static/timetracker/dist` and runs
   `forge deploy`, which targets the **development** environment by default.
   For another environment build first and deploy with `-e`:
   `npm run build:ui`, then `forge deploy -e production`. To see which environment
   a site uses, check with `forge install list`
   before the first release.
7. If scopes or CSP changed, run `forge install --upgrade` for that site and
   environment and have the site admin approve.
8. Open the app in Jira (Apps > Time Report, and Time Report in a project's
   navigation: the project sidebar or the project's apps list) and check: the page loads in light and dark theme, a month report
   loads without errors, logging, editing and deleting your own worklog works.

## 11. Troubleshooting

### Blank or unstyled page inside Jira

- Open the browser developer tools on the Jira page and look at the console
  of the app iframe.
- "Refused to apply inline style ... Content Security Policy": the deployed or
  installed app does not have `permissions.content.styles: 'unsafe-inline'`.
  Check `manifest.yml`, deploy, and run `forge install --upgrade` (admin
  approval is needed).
- 404 errors for `.js` or `.css` files: the asset paths are not relative.
  `vite.config.ts` must keep `base: ''`. Also make sure `dist/` was built
  before the deploy (`npm run deploy` does this; plain `forge deploy` uploads
  whatever is in `dist/`).
- The page shows "Time Report couldn't start: ..." (from
  `components/BootError.tsx`): one of the start calls (context, `getMyself`,
  `getProjects`, `getUsers`) failed. "Show details" lists Jira's messages.
- The Atlaskit-under-Forge-CSP setup was not tested on a live site
  (section 12), so expect to check this on the first deploy.

### HTTP 429 / "Jira is busy right now" (`RATE_LIMITED`)

- The UI title is "Jira is busy right now". The resolver message (in the logs)
  starts with "Jira is receiving too many requests". Jira's HTTP 503 maps to
  the same code.
- `jiraRequest` retries 429 up to 6 attempts with `Retry-After` or exponential
  backoff (at most about 8 s per wait). `RATE_LIMITED` means the retries ran out.
  It is retryable: the UI shows the failed chunk with a Retry button.
- Before the concurrency cap, a full-month report failed with HTTP 429.
  Concurrency knobs:
  - `JIRA_CONCURRENCY = 8` in `src/resolvers/jira.ts` (Jira requests in flight
    per invocation);
  - `chunkConcurrency` (default 2), `batchConcurrency` (default 1) and
    `batchSize` (default 20, max 25) in `CacheOptions`,
    `static/timetracker/src/data/worklogCache.ts`. The cache is created in
    `data/useWorklogData.ts` without options, so the defaults apply.
- Forge also limits each user to 1,200 invocations per minute.
- Reproduce the UI behaviour locally with `?mockFail=1`.

### `DEADLINE` errors ("Jira took too long to answer")

- The UI title is "Jira took too long to answer". The resolver message (in the
  logs) starts with "Jira is responding slowly".
- Each resolver call has a 20 s budget (`INVOCATION_BUDGET_MS` in `jira.ts`)
  inside Forge's 25 s limit. When the budget runs out, or a retry wait would
  cross it, the resolver stops with `DEADLINE` (retryable) instead of being
  killed.
- If Forge kills an invocation anyway, `invoke()` rejects and `toAppError`
  (`lib/errors.ts`) classifies the rejection text. A text that mentions a
  timeout gives `INVOCATION_FAILED` with "Loading took too long. Try again, or
  choose a shorter date range."; a text that mentions invoke, resolver or
  bridge gives `INVOCATION_FAILED` with "The app could not complete the
  request. Try again."; anything else becomes `NETWORK` or `UNKNOWN`. The exact
  rejection text Forge uses was not checked on a live site.
- Frequent `DEADLINE` errors mean each call does too much: lower `batchSize`
  in `CacheOptions`, or look for slow Jira answers. Resolver warnings such as
  `[getWorklogs] DEADLINE: ...` are logged with `console.warn`; view them with
  `forge logs` or in the `forge tunnel` terminal.

### Consent prompt ("Allow access")

- All Jira calls run as the current user. Forge asks each user once to allow
  the app to act on their behalf. The backend lets Forge's consent error
  (`NEEDS_AUTHENTICATION_ERR`) through unchanged (`isConsentRequiredError` in
  `errors.ts`, used in `jiraRequest` and `resolverFn`), so Forge can show the
  prompt. Do not catch it in new code.
- After a scope change users may see the prompt again.
- Missing OAuth scope: Jira answered 401 with "scope" (for example
  "Unauthorized; scope does not match"). The resolver returns
  `PERMISSION_DENIED` with the message "The app is missing a Jira permission
  (OAuth scope) needed to ...", which you see in the logs (`forge logs`). The
  UI does not show that message: it shows its generic `PERMISSION_DENIED` text
  (for example "You can't log time on this issue" or "You don't have access to
  some of this data"). Jira's own wording appears under "Show details" when a
  start call or a chunk failed. The installed app is older than the manifest. A
  site admin must run or approve `forge install --upgrade`.
- `UNAUTHENTICATED` (a 401 without "scope"): the UI shows "Session expired".
  Reloading the Jira page usually helps.

### Local problems

- **Mock mode does not start** (the page tries to reach Forge): make sure you
  used `npm run dev` (not `preview`) and opened the page directly, not in an
  iframe; or add `?mock=1`.
- **Dialogs do not appear in `vite dev`:** someone added `React.StrictMode`
  back. Remove it (section 8).
- **A test fails only on one machine or in one zone:** the code uses local
  time somewhere. Reproduce with `TEST_TZ` (section 7).
- **`forge tunnel` fails to start:** Docker Desktop is not running, or the app
  is not installed in the development environment.
- **The build test fails with a mock string:** a new import of
  `dev/mockBackend.ts` or a mock-only string leaked into shared code
  (section 5).

## 12. What has not been verified

The app was tested with unit tests and with the mock backend in a normal
browser. Nothing below was checked against a live Jira site:

- Everything at runtime inside Jira: the Forge iframe, `invoke()`, the page
  context, `router.open`, real Jira data and real Jira response times.
- `forge tunnel`, `forge deploy` and `forge install --upgrade` for this
  release (they were not run while preparing it).
- Atlaskit under Forge's CSP with `'unsafe-inline'` styles.
- The theme in Jira dark mode (`view.theme.enable()`); only the mock's
  `setGlobalTheme` dark mode was seen.
- Jira's exact error wording for time tracking disabled, non-editable issues
  and missing permission. `mapJiraError` in `errors.ts` classifies by
  wording heuristics; extend `ERROR_RULES` when you meet new wording.
- Which time zone JQL `worklogDate` uses on Jira Cloud (the user's or the
  site's); this is why each chunk's issue search is widened by one day on
  each side.
- `localStorage` behaviour inside the Forge iframe (some browsers, such as
  Safari, may clear or partition it).
- The behaviour of the issue picker's history section (the backend filters
  it by project as a precaution).
- Whether `forge tunnel` still needs Docker with the current Forge CLI.
