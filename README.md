# Time Report for Jira

**Free, open-source timesheet and time tracking reports for Jira Cloud.**

Time Report is a self-hosted [Atlassian Forge](https://developer.atlassian.com/platform/forge/)
app (Custom UI). People log work as normal Jira worklogs. The app shows those
worklogs as a day-by-day timesheet and as a pivot report, and lets each person log,
edit and delete their own time without leaving the page.

It is an alternative to paid Marketplace apps such as Tempo Timesheets, Clockwork or
Timesheet Tracking for teams that only need worklog reports and quick time logging:

- **No per-user fees.** You deploy it to your own Jira Cloud site with the Forge CLI.
  Forge hosting is provided by Atlassian.
- **Your data stays in Jira.** The app reads and writes native Jira worklogs. It has
  no server-side storage and sends nothing to any third party.
- **Jira permissions apply.** Every call runs as the current user, so people see only
  the issues and worklogs they can already see in Jira.

It is not published on the Atlassian Marketplace: you install it from this
repository (about ten minutes, see [Install](#install)).

Current version: **1.0.0**. See [CHANGELOG.md](CHANGELOG.md).

## Screenshots

**Timesheet**: one column per day, colour-coded against the expected hours.

![Timesheet view](docs/screenshots/timesheet.png)

**Report**: a pivot of worklogs by user, project, issue, status, week and more.

![Pivot report view](docs/screenshots/report.png)

**Drill-down**: click any cell to see the worklogs behind it.

![Worklog drill-down](docs/screenshots/drilldown.png)

**Log time** without leaving the page.

![Log time dialog](docs/screenshots/log-time.png)

**Dark theme**, following the Jira theme.

![Timesheet view in the dark theme](docs/screenshots/timesheet-dark.png)

The screenshots show sample data from the built-in mock backend.

## Features

- **Two pages in Jira**: a global page (**Apps > Time Report**) and a project page in
  every project. The project page is pre-filtered to its project, and the project
  filter cannot be changed there.
- **Page header**: the **Log time** button, then the **Saved views** and **Export**
  menus and a settings (gear) button, "Report settings".
- **Toolbar** below the header: view switch (Timesheet / Report), date range,
  duration format, refresh, filters (projects, users, and under **More filters**:
  issue keys and comment text) and grouping.
- **Date range**: quick ranges (this week, last week, this month, last month) or a
  custom range, previous/next period arrows and a **Today** button.
- **Timesheet view**: one column per day; rows by user or by issue. Rows expand
  (user to issues, issue to users). Weekends are shaded and today is highlighted.
  When an expected-hours target is active and rows are grouped by user, each
  person's day cells are coloured as missing, under, met or over target, and time
  logged on a weekend is marked. Days that have not loaded yet, or failed to load,
  are hatched instead of being shown as missing. Expected hours count working days
  up to today (a future day counts only if time is already logged on it).
- **Report view (pivot)**: rows by one dimension, optionally split by a second row
  level ("Then by"), columns by another dimension. Dimensions: user, project, issue,
  issue type, parent/epic, label, component, status, day, week, month. Default:
  user by project.
- **Drill-down**: click any cell or total (in either view) to see the worklogs
  behind it.
- **Log time**: a dialog with an issue picker, date, optional start time (default
  09:00), duration and comment.
- **Edit and delete your own worklogs** from the drill-down. Delete asks for
  confirmation. Totals update in place without reloading the report.
- **Duration format** toggle: "1h 30m" or decimal hours ("1.5h").
- **Settings**: expected hours per working day, show people with no time logged,
  hide weekends.
- **Saved views** and the **last-used settings** are kept in the browser
  (localStorage), separately for each Jira account.
- **CSV export** of the current view, or of all loaded worklogs (one row per
  worklog, with comments).
- **Chunked loading** with a progress bar. If one chunk fails, the rest of the data
  is still shown, with a warning and a Retry for the failed part only.
- **Readable error messages** instead of raw Jira errors.
- **Light and dark theme**, following the Jira theme (Atlaskit components and design
  tokens).

Target colouring and "people with no time" are turned off when the data is narrowed
by project, issue or comment text, because then the totals do not show a person's
whole day. The project page is always narrowed by project, so these features are
always off there.

Details for end users are in the [user guide](docs/user-guide.md).

## Install

You need:

- **Node.js** LTS, version 22 or newer (the Forge runtime is `nodejs22.x`), with npm.
- **Forge CLI**: `npm install -g @forge/cli`
- An **Atlassian account** with admin rights on the target Jira Cloud site.

Then, from the project folder:

1. **Get the code.**

   ```sh
   git clone <url-of-this-repository>
   cd <repository-folder>
   ```

2. **Log in to Forge.** The command explains how to create an API token, then asks
   for your email and the token.

   ```sh
   forge login
   ```

3. **Register your own copy of the app.** The `app.id` in `manifest.yml` belongs to
   the author's registration, and you cannot deploy to it. `forge register` creates
   a new app under your account and rewrites `app.id` in `manifest.yml`.

   ```sh
   forge register
   ```

4. **Install dependencies, build the UI and deploy.**

   ```sh
   npm install           # backend dependencies (root)
   npm run build:ui      # installs UI dependencies and builds static/timetracker/dist
   forge deploy -e production
   ```

5. **Install the app on your Jira site.** Choose Jira and enter the site URL
   (`<your-site>.atlassian.net`). Consider a free developer site first
   (https://go.atlassian.com/cloud-dev), then your real site.

   ```sh
   forge install -e production
   ```

   When a person opens the app for the first time, Jira asks them to allow the app
   access to their account.

Without `-e`, Forge uses the **development** environment. That also works, but the
app title then carries a "(DEVELOPMENT)" suffix. A production installation is
separate from a development installation; `forge install list` shows what is
installed where.

## Opening the app

- **Global page:** in Jira, open **Apps > Time Report**.
- **Project page:** open any project and choose **Time Report** in the project's
  navigation. It shows only that project.

Everyone who can use Jira on the site can open the app. What each person sees and
can change inside it is decided by their Jira permissions.

## Updating

After pulling new code or changing it yourself:

```sh
npm run check                  # optional but recommended: type checks, all tests, UI build
npm run build:ui
forge deploy -e production
```

`npm run deploy` does the UI build and `forge deploy` in one command, for the
development environment.

If the manifest's scopes or content security policy changed, the site admin must
also approve the new version: run `forge install --upgrade -e production`, or
approve the update in Jira's admin settings (**Apps > Manage apps**). Until then
the site keeps running the previous version. This is standard Forge behaviour for
major versions.

## Permissions (scopes) and CSP

Every Jira call runs **as the current user** (`api.asUser()`), so Jira's own
permissions still apply: people see only the issues and worklogs they can see in
Jira, and can log time only where Jira allows it. The app edits or deletes only
worklogs that the current user wrote. The app stores nothing on the server (no Forge
storage) and has no external network access.

| Manifest entry | Why it is needed |
| --- | --- |
| `read:jira-work` | Search issues with JQL, read issue fields, worklogs and projects. |
| `read:jira-user` | List users for the user filter and the timesheet, and read the current user's profile (`/rest/api/3/myself`: account ID, time zone and locale). The time zone decides which day a worklog belongs to. |
| `write:jira-work` | Add, update and delete worklogs (log time from the app). |
| `permissions.content.styles: 'unsafe-inline'` | Atlaskit components insert `<style>` elements at runtime, which Forge's default content security policy blocks. Scripts, fonts and other assets still come only from the bundled resource; nothing loads from a CDN. |

## Local development

UI against an in-memory mock backend (no Jira needed):

```sh
npm --prefix static/timetracker install
npm --prefix static/timetracker run dev     # then open http://127.0.0.1:5173/
```

URL flags for the mock:

- `?theme=dark`: dark theme.
- `?mockFail=1`: about one in six worklog requests fails, to test partial failure
  and Retry.
- `?project=WEB`: behave like the project page of project `WEB`.

The mock is used only by the Vite dev server and is left out of production builds.

Live development inside Jira:

```sh
forge tunnel
```

Checks:

```sh
npm run check         # lint + all tests + UI build
```

`npm run lint` is TypeScript type checking of both packages (no ESLint is
configured). `npm test` runs the backend tests (vitest, root) and the frontend tests
(vitest, `static/timetracker`).

`React.StrictMode` is intentionally not used: its development-only double mount
leaves Atlaskit modal dialogs empty.

## Known limits

- Jira's exact error wording for "time tracking disabled", non-editable issues and
  permission errors differs between sites; the error mapping uses heuristics.
- Whether the JQL `worklogDate` clause uses the user's or the site's time zone is
  not documented. The app searches one extra day on each side and then filters
  worklogs exactly, so either way works.
- Saved views live in localStorage inside the Forge iframe. Some browsers, such as
  Safari, may clear it; saved views would then be lost.
- The app has no access control of its own (for example "managers only"). It relies
  on Jira permissions.

## Documentation

- [docs/user-guide.md](docs/user-guide.md): how PMs and team members use each view,
  log and edit time, drill down and export.
- [docs/architecture.md](docs/architecture.md): how the backend and frontend fit
  together, every resolver, chunked loading and caching, and the Forge limits the
  design works around (read the "Do not remove" section before changing limits).
- [docs/development.md](docs/development.md): local development, tests, the mock
  backend, conventions and recipes for adding a dimension, filter or resolver.
- [CHANGELOG.md](CHANGELOG.md): what changed in each release.

## Project structure

```
manifest.yml                 # Forge modules (globalPage, projectPage), scopes, CSP, resolver
package.json                 # root scripts: build:ui, deploy, lint, test, check
src/                         # backend: Forge resolver function (TypeScript)
  index.ts                   # handler entry point
  shared/contract.ts         # resolver names, payloads, responses, error codes (shared with UI)
  resolvers/
    index.ts                 # registers all resolvers
    handlers.ts              # getMyself, getProjects, getUsers, searchIssues, getWorklogs,
                             # pickIssues, addWorklog, updateWorklog, deleteWorklog
    jira.ts                  # Jira REST calls (asUser), retry, concurrency cap, deadline
    validate.ts              # payload validation
    errors.ts, mapping.ts    # error envelope, Jira data -> contract types
    jql.ts, adf.ts           # JQL building, Atlassian Document Format (comments)
  test/fakeJira.ts           # fake Jira for backend tests
static/timetracker/          # frontend: Custom UI (Vite, React 18, Atlaskit)
  src/App.tsx                # page: toolbar, views, dialogs
  src/bridge.ts              # calls to resolvers via @forge/bridge (or the mock in dev)
  src/components/            # toolbar controls, log time dialog, drill-down, export, ...
  src/views/                 # TimesheetView, PivotView, status legend
  src/data/                  # worklog cache: chunked loading, retry, caching
  src/lib/                   # pure logic: dates, time zones, durations, pivot, timesheet, CSV
  src/dev/mockBackend.ts     # in-memory mock backend (dev server only)
docs/                        # project documentation
CHANGELOG.md                 # release notes
```

`static/timetracker/dist/` (build output) and `node_modules/` are not committed.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). To report a security problem, follow
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Free to use, change and share, including commercially.

Jira and Atlassian are trademarks of Atlassian. Tempo, Clockwork and other product
names belong to their owners. This project is not affiliated with or endorsed by
any of them.
