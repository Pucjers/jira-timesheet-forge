# Time Report: architecture

This document explains how the Time Report app works inside. It is for a developer who has never seen the code. Each statement was checked against the code of release 1.0.0. References use the form `file:function`.

Related documents: `README.md` (project overview), `docs/user-guide.md` (how to use the app), `docs/development.md` (setup, commands, tests, deployment) and `CHANGELOG.md` (release notes).

> **Not verified against a live Jira site.** Release 1.0.0 was tested only with unit tests and with the mock backend in a normal browser. Nothing that happens at runtime inside Jira was observed. Section 16 lists the specific open points.

## Contents

1. Where the code lives
2. Overview
3. Forge modules and manifest
4. Module map
5. Resolver reference
6. Errors: envelope, codes and how the UI shows them
7. How worklogs are collected
8. Chunked loading and caching
9. Time zones
10. Client-side pivot and timesheet
11. Writes: log, edit and delete worklogs
12. Do not remove: safeguards for Forge and Jira limits
13. Persistence (browser localStorage)
14. Security model
15. Development and tests
16. Not verified against a live Jira site

---

## 1. Where the code lives

- The source code is in this git repository. `git log --oneline` shows the history.
- The first commit is the baseline: a read-only pivot report. The commits after it are release 1.0.0.

## 2. Overview

Time Report is an Atlassian Forge app for Jira Cloud. It has two parts:

- **Frontend:** a Custom UI app (React 18 + Atlaskit) in `static/timetracker`. Jira shows it in an iframe.
- **Backend:** one Forge function (Node.js 22) in `src`. It holds nine resolvers. Every resolver calls the Jira REST API v3 as the current user.

The frontend does almost all the work: it loads raw worklogs in small pieces, caches them, and builds the timesheet and the pivot report in the browser. The backend is a thin, safe proxy to Jira with validation, retries, a time budget and a uniform error envelope.

```mermaid
flowchart LR
  subgraph Browser["Jira page in the browser"]
    subgraph Iframe["Custom UI iframe (static/timetracker/dist)"]
      UI["React + Atlaskit UI<br/>App.tsx, views/, components/"]
      Data["Data layer<br/>data/useWorklogData.ts<br/>data/worklogCache.ts"]
      Lib["Pure logic<br/>lib/pivot.ts, lib/timesheet.ts,<br/>lib/timezone.ts, lib/chunks.ts"]
      Bridge["bridge.ts<br/>call() / api.*"]
      LS[("localStorage<br/>timeReport.v1:*")]
    end
  end
  subgraph Forge["Forge platform"]
    Fn["Function 'resolver'<br/>src/resolvers/index.ts<br/>handlers.ts"]
    JiraMod["jira.ts: jiraRequest()<br/>retry, deadline, asUser"]
  end
  Jira[("Jira Cloud REST API v3")]

  UI --> Data --> Bridge
  UI --> Lib
  Data --> Lib
  UI <--> LS
  Bridge -- "@forge/bridge invoke(name, payload)" --> Fn
  Fn -- "ResolverResult envelope" --> Bridge
  Fn --> JiraMod
  JiraMod -- "api.asUser().requestJira()" --> Jira
```

The same flow in plain text:

```
Browser iframe (Custom UI)
  -> bridge.ts call(name, payload)
  -> @forge/bridge invoke(name, payload)
  -> Forge function "resolver" (src/resolvers/index.ts -> handlers.ts)
  -> jira.ts jiraRequest() -> api.asUser().requestJira(...)
  -> Jira Cloud REST API v3
  <- { ok: true, data } or { ok: false, error }   (ResolverResult, never a thrown error)
```

When the UI runs in `vite dev` outside Jira, `bridge.ts:call` sends the calls to an in-memory mock (`src/dev/mockBackend.ts`) instead of Forge. See section 15.

## 3. Forge modules and manifest

`manifest.yml` declares:

| Item | Value | Notes |
|---|---|---|
| `jira:globalPage` | key `timetracker-global`, title "Time Report", `layout: native` | Global page (Apps menu). |
| `jira:projectPage` | key `timetracker-project`, title "Time Report", `layout: native` | Project page. The UI locks the project filter to that project. |
| `function` | key `resolver`, handler `index.handler` | `src/index.ts` re-exports `handler` from `src/resolvers/index.ts`. |
| `resources` | `main` -> `static/timetracker/dist` | The Vite build output. `vite.config.ts` sets `base: ''` so asset URLs are relative, which Forge needs. |
| Scopes | `read:jira-work`, `read:jira-user`, `write:jira-work` | `write:jira-work` is new in 1.0.0 (log, edit, delete worklogs). `read:me` was removed in 1.0.0: `/rest/api/3/myself` is covered by `read:jira-user`, and the identity API that `read:me` grants is never called. |
| CSP | `permissions.content.styles: 'unsafe-inline'` | New in 1.0.0. Atlaskit injects `<style>` elements at runtime. |
| Runtime | `nodejs22.x` | |

Both modules use the same resource and the same resolver function. The frontend tells them apart with `bridge.ts:resolveContext`, which reads `view.getContext().extension.project`.

**Deployment note.** A new scope and an `unsafe-*` CSP entry are major-version changes. After `forge deploy`, the site admin must approve the new version with `forge install --upgrade` (or in Manage apps). Until then, writes are expected to fail with a 401 "scope does not match" (this wording was not observed on a live site), which the backend maps to `PERMISSION_DENIED` with the message "The app is missing a Jira permission (OAuth scope) ... Ask a Jira admin to update the app." (`src/resolvers/errors.ts:mapJiraError`).

## 4. Module map

### 4.1 Shared contract

| File | Role |
|---|---|
| `src/shared/contract.ts` | **Types only.** Every resolver name, payload and response (`ResolverMap`), the envelope `ResolverResult<T>`, `ApiError` and `ErrorCode`. The backend imports it directly. The frontend imports it with `import type` through `static/timetracker/src/types.ts`, so both sides cannot drift apart silently. It must never contain runtime code. |

### 4.2 Backend (`src/`)

| File | Role | Key exports |
|---|---|---|
| `src/index.ts` | Forge entry point. | `handler` |
| `src/resolvers/index.ts` | Registers every handler with `@forge/resolver`. | `handler` |
| `src/resolvers/handlers.ts` | The nine resolver implementations and the wrapper that builds the envelope. | `getMyself`, `getProjects`, `getUsers`, `searchIssues`, `getWorklogs`, `pickIssues`, `addWorklog`, `updateWorklog`, `deleteWorklog`, `handlers`, type `Handler` (the wrapper `resolverFn` is internal, not exported) |
| `src/resolvers/jira.ts` | Low-level Jira access: `api.asUser().requestJira`, retries, per-invocation deadline, concurrency limit. Transport and clock can be replaced in tests. | `jiraRequest`, `Deadline`, `INVOCATION_BUDGET_MS`, `MAX_ATTEMPTS`, `retryDelayMs`, `JIRA_CONCURRENCY`, `mapLimit`, `setTransport`, `setClock` |
| `src/resolvers/errors.ts` | Error model. Maps Jira HTTP answers to `ApiError`. Pure. | `ResolverFailure`, `fail`, `badRequest`, `deadlineFailure`, `unknownOutcomeFailure`, `isConsentRequiredError`, `toApiError`, `parseJiraErrorBody`, `mapJiraError` |
| `src/resolvers/validate.ts` | Payload validators and limits. Pure. | `validateEmpty`, `validateSearchIssues`, `validateGetWorklogs`, `validatePickIssues`, `validateAddWorklog`, `validateUpdateWorklog`, `validateDeleteWorklog`, limit constants |
| `src/resolvers/mapping.ts` | Raw Jira JSON -> contract types. Pure. | `ISSUE_FIELDS`, `mapMyself`, `mapProject`, `mapUsers`, `mapIssue`, `mapWorklog`, `filterWorklogs`, `mapPicks`, `MAX_PICKS` |
| `src/resolvers/jql.ts` | JQL builders with safe quoting. Pure. | `jqlString`, `buildWorklogSearchJql`, `buildProjectFilterJql` |
| `src/resolvers/adf.ts` | Atlassian Document Format <-> plain text for worklog comments. Pure. | `adfToText`, `textToAdf`, `emptyAdfDoc` |
| `src/test/fakeJira.ts` | Fake Jira transport used by backend tests. | |
| `src/resolvers/*.test.ts` | Vitest unit tests (including `adversarial.test.ts`). | |

### 4.3 Frontend (`static/timetracker/src/`)

| File | Role |
|---|---|
| `main.tsx` | Entry. Calls `enableTheming()` before the first render, then renders `<FlagsProvider><App/></FlagsProvider>`. `React.StrictMode` is not used on purpose: its development double mount leaves Atlaskit modal portals empty. |
| `App.tsx` | Boot (`getMyself`, `getProjects`, `getUsers`, page context in parallel) and the report page: state, settings, filters, data hook, view switching, dialogs. |
| `bridge.ts` | The only module that talks to Forge. `call()` invokes a resolver and unwraps the envelope. Also `resolveContext`, `enableTheming`, `openIssue`, `issueUrl`, `isMockMode`. Loads `@forge/bridge` lazily because importing it outside the Jira iframe throws. |
| `types.ts` | Frontend domain types (`Worklog`, `ReportScope`, `PivotConfig`, `Preferences`, `SavedView`, `WorklogChange` ...) plus re-exports of the contract. |
| `data/worklogCache.ts` | `WorklogCache`: chunked, cached, abortable loading. Framework-free. |
| `data/useWorklogData.ts` | React hook around the single page-wide `WorklogCache`. |
| `lib/chunks.ts` | `splitIntoChunks`, `planChunks`, `scopeKey`, `fetchWindow`, `mergeWorklogs`, `sortByStarted`, `batch`, `mapLimit`. |
| `lib/timezone.ts` | Time-zone math with `Intl` only: `parseJiraTimestamp`, `startedToDay`, `dayInZone`, `zonedToEpoch`, `formatJiraStarted`, `dayBoundsInZone`, `todayInZone`, `safeTimeZone`. |
| `lib/filters.ts` | `matchesFilters`, `enrichWorklog`, `savedChangeHiddenReason`, `unknownIssue`, `parseIssueKeys`. |
| `lib/pivot.ts` | `DIMENSIONS`, `bucketsFor`, `buildPivot`, `selectPivotWorklogs`. |
| `lib/timesheet.ts` | `buildTimesheet`, `unloadedDays`, `cellStatus`, `rowExpectation`, `expectedSeconds`, `expectedSecondsToDate`, `selectTimesheetWorklogs`. |
| `lib/dates.ts` | Calendar-date helpers on `yyyy-mm-dd` strings (ISO weeks start on Monday), presets (`presetRange`, `detectPreset`, `shiftRange`). |
| `lib/duration.ts` | Parse and format durations ("1h 30m" or decimal hours). |
| `lib/errors.ts` | `AppError`, `fromApiError`, `toAppError`, `describeError`. |
| `lib/storage.ts` | localStorage persistence (preferences, saved views, last-used settings). |
| `lib/csv.ts` | CSV export (current view and raw worklogs). |
| `views/TimesheetView.tsx`, `views/PivotView.tsx`, `views/StatusLegend.tsx`, `views/table/shared.tsx` | The two report tables and shared table helpers. |
| `components/*` | Toolbar, date range control, filter bar, grouping controls, load status, summary bar, drill-down, log-time dialog, issue picker, confirm dialog, saved views menu, settings popup, export menu, flags, boot error, empty state, page header. |
| `dev/mockBackend.ts` | In-memory mock of every resolver for `vite dev`. Never in production builds. |
| `*.test.ts` | Vitest unit tests. They run in the zone `Pacific/Chatham` (see `vitest.config.ts`) to catch accidental use of the machine's local time. |

## 5. Resolver reference

All resolvers are defined in `src/resolvers/handlers.ts` and wrapped by `resolverFn`. The wrapper:

1. creates a new `Deadline` (20 s budget, see section 12),
2. validates the payload (a validation failure becomes `BAD_REQUEST`),
3. runs the body,
4. returns `{ ok: true, data }` or `{ ok: false, error }`. It never throws, with one exception: Forge's consent error (`NEEDS_AUTHENTICATION_ERR`, detected by `errors.ts:isConsentRequiredError`) is rethrown so that Forge can show the "Allow access" screen.

It also logs: `console.warn` for expected failures (`ResolverFailure`), `console.error` with a stack for unexpected ones. These appear in `forge logs`.

Common validation rules (`src/resolvers/validate.ts`):

| Rule | Value |
|---|---|
| Payload | Must be an object (or absent for payload-less resolvers). Extra keys are ignored. |
| Project key | `/^[A-Z][A-Z0-9_]*$/i`, upper-cased, de-duplicated |
| Issue key | `/^[A-Z][A-Z0-9_]*-\d+$/i`, upper-cased, de-duplicated |
| Account ID | `/^[A-Za-z0-9:_-]{1,128}$/` |
| Worklog ID | numeric string, 1-20 digits |
| Filter arrays | at most 500 items (`MAX_FILTER_VALUES`) |
| Dates | `yyyy-mm-dd`, must be a real calendar date |
| `started` | `yyyy-MM-ddTHH:mm:ss.SSS±HHmm` with a real date, time and offset (`isJiraStarted`) |

### 5.1 `getMyself`

- **Payload:** `{}`. **Response:** `Myself { accountId, displayName, timeZone, locale? }`.
- **Jira call:** `GET /rest/api/3/myself`.
- `mapping.ts:mapMyself` sets `timeZone` to `"UTC"` when Jira's value is missing or not a valid IANA zone.
- The frontend uses `timeZone` for every date calculation (section 9).

### 5.2 `getProjects`

- **Payload:** `{}`. **Response:** `ProjectRef[]` (`{ id, key, name }`).
- **Jira call:** `GET /rest/api/3/project/search?maxResults=50&startAt=N&orderBy=name`, paged until `isLast` or an empty page. Only projects the user can browse are returned (asUser).

### 5.3 `getUsers`

- **Payload:** `{}`. **Response:** `UserRef[]` (`{ accountId, displayName }`), sorted by display name.
- **Jira call:** `GET /rest/api/3/users/search?maxResults=200&startAt=N`, paged until a page has fewer than 200 entries.
- `mapping.ts:mapUsers` keeps only active human accounts (`accountType === 'atlassian'`, `active === true`).

### 5.4 `searchIssues`

- **Payload:** `SearchIssuesPayload { startDate, endDate, projectKeys?, accountIds?, issueKeys?, nextPageToken? }`.
- **Response:** `SearchIssuesResponse { issues: IssueMeta[], nextPageToken: string | null }`.
- **Validation:** both dates real, `startDate <= endDate`; filter arrays as above; `nextPageToken` at most 4,096 characters.
- **Jira call:** exactly **one page** of `POST /rest/api/3/search/jql` with `maxResults: 100`, `fields: ISSUE_FIELDS`, and the JQL from `jql.ts:buildWorklogSearchJql`. Marked `idempotent: true` (read-only), so it is retried on 429 and 503.
- `nextPageToken` is `null` when Jira returns no token or `isLast: true`. The frontend loops over pages itself, so one invocation does one Jira request. Details in section 7.1.

`IssueMeta` (built by `mapping.ts:mapIssue`): `id, key, summary, projectKey, projectName, statusName, statusCategory, issueType, parentKey, parentSummary, labels[], components[]`.

### 5.5 `getWorklogs`

- **Payload:** `GetWorklogsPayload { issueKeys, startedAfter, startedBefore, accountIds?, commentContains? }`. `startedAfter` and `startedBefore` are epoch milliseconds.
- **Response:** `GetWorklogsResponse { worklogs: RawWorklog[] }`.
- **Validation:** `issueKeys` is required, at most **25** keys (`MAX_WORKLOG_ISSUE_KEYS`); the frontend sends **20**. Both epochs finite numbers, `startedAfter <= startedBefore`. `commentContains` at most 1,000 characters, trimmed.
- **Jira calls:** `GET /rest/api/3/issue/{key}/worklog?startedAfter&startedBefore&startAt&maxResults=5000` per issue, paged, at most 8 issues in flight. Details in section 7.2.

`RawWorklog` (built by `mapping.ts:mapWorklog`): `id, issueKey, authorAccountId, authorName, started, timeSpentSeconds, comment, updated?`. `started` is passed through exactly as Jira sent it. `comment` is plain text from `adf.ts:adfToText`. The calendar day is **not** computed on the backend.

### 5.6 `pickIssues`

- **Payload:** `PickIssuesPayload { query, projectKeys? }`. **Response:** `IssuePick[]` (`{ key, summary }`), at most 20 (`MAX_PICKS`).
- **Validation:** `query` must be a string, trimmed, at most 200 characters. An empty query returns `[]` without a Jira call.
- **Jira call:** `GET /rest/api/3/issue/picker?query=...&showSubTasks=true&showSubTaskParent=true[&currentJQL=project in (...)]`.
- `mapping.ts:mapPicks` flattens the picker sections, removes duplicates and HTML tags (`<b>` highlights), and, when `projectKeys` is given, drops issues from other projects. This last filter exists because the picker's history section (recently viewed issues) is not limited by `currentJQL`. That history behaviour was not verified live.
- The UI (`components/IssuePicker.tsx`) debounces typing by 250 ms and ignores stale answers.

### 5.7 `addWorklog`

- **Payload:** `AddWorklogPayload { issueKey, started, timeSpentSeconds, comment? }`.
- **Response:** `SaveWorklogResponse { worklog: RawWorklog, issue: IssueMeta }`.
- **Validation:** valid issue key; `started` in Jira format; `timeSpentSeconds` a whole number from 60 (1 minute) to 86,400 (24 hours); `comment` at most 10,000 characters.
- **Jira calls:** `GET /rest/api/3/issue/{key}?fields=...` (issue metadata, **before** the write), then `POST /rest/api/3/issue/{key}/worklog?adjustEstimate=auto`. Section 11.

### 5.8 `updateWorklog`

- **Payload:** `UpdateWorklogPayload` = `AddWorklogPayload` + `worklogId`. Differences: `comment` absent = keep the existing comment; `""` = clear it. `timeSpentSeconds` may be up to 7 days (604,800 s, `MAX_UPDATE_TIME_SPENT_SECONDS`), so a long worklog created in Jira can be re-sent unchanged.
- **Response:** `SaveWorklogResponse`.
- **Jira calls:** ownership check (`GET .../worklog/{id}` and `GET /rest/api/3/myself` in parallel), issue metadata, then `PUT /rest/api/3/issue/{key}/worklog/{id}?adjustEstimate=auto`. Section 11.

### 5.9 `deleteWorklog`

- **Payload:** `DeleteWorklogPayload { issueKey, worklogId }`. **Response:** `DeleteWorklogResponse { worklogId, issueKey }`.
- **Jira calls:** ownership check, then `DELETE /rest/api/3/issue/{key}/worklog/{id}?adjustEstimate=auto`.

### 5.10 Removed resolver

The baseline had `getReport`, which built the whole pivot on the server in one invocation. It was removed. The pivot is now built in the browser (section 10) from data loaded in small chunks (section 8).

## 6. Errors: envelope, codes and how the UI shows them

### 6.1 Envelope

```ts
type ResolverResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

interface ApiError {
  code: ErrorCode;
  message: string;     // English, safe to show as is
  retryable: boolean;  // repeating the same call may succeed
  status?: number;     // Jira HTTP status, when there was one
  details?: string[];  // Jira's own messages (errorMessages and field errors), clipped
}
```

Why an envelope: Forge turns a thrown error into an opaque string, so the frontend could not tell a rate limit from a permission problem. With the envelope, it always gets a code and a readable message.

Raw Jira bodies never go into `message`. `errors.ts:parseJiraErrorBody` extracts Jira's `errorMessages`, `errors` (field errors) and gateway `message`, clips each to 300 characters, and puts them into `details`. HTML error pages are stripped to text.

### 6.2 How a Jira answer becomes a code (`errors.ts:mapJiraError`)

| HTTP status | Code |
|---|---|
| 401 with "scope" in the body | `PERMISSION_DENIED` (missing OAuth scope; the admin must upgrade the app) |
| 401 otherwise | `UNAUTHENTICATED` |
| 404 | `NOT_FOUND` |
| 429, 503 (after retries) | `RATE_LIMITED`, retryable. Exception: a 503 to a worklog create (POST) is not retried and becomes "unknown outcome" (`JIRA_ERROR`, not retryable) before this mapping runs. |
| 400, 403 | Classified by wording with `ERROR_RULES`, first match wins: `TIME_TRACKING_DISABLED`, `ISSUE_NOT_EDITABLE`, `VALIDATION` (JQL "does not exist" value errors, 400 only), `PERMISSION_DENIED`. Unmatched: 403 -> `PERMISSION_DENIED`, 400 -> `VALIDATION` with Jira's text. |
| >= 500 | `JIRA_ERROR`, retryable (except for a worklog create, see below) |
| anything else | `JIRA_ERROR` |

The wording rules are **heuristics**. Jira's error texts are not a stable API and were not observed on a live site. Quoted values (project keys, JQL values) are removed before matching so that a key such as "CLOSED-1" cannot trigger a rule. Field keys alone are not used, because Jira reports both "time tracking disabled" and "no permission" under `errors.timeLogging`. Extend `ERROR_RULES` when new wording appears.

Other sources of errors:

- `jira.ts:jiraRequest`: transport failure -> `JIRA_ERROR` retryable; a 2xx body that was cut off -> `JIRA_ERROR` retryable; a 2xx body that is not JSON -> `JIRA_ERROR` not retryable. For a non-idempotent request (a POST that creates a worklog; the JQL search POST is marked idempotent) each of these, and any 5xx answer, becomes "unknown outcome" instead.
- `errors.ts:unknownOutcomeFailure`: a write whose result is unknown -> `JIRA_ERROR`, `retryable: false`, message "The app could not confirm whether Jira managed to ... Reload the report to check before trying again."
- `jira.ts:Deadline.check` and the retry loop -> `DEADLINE`, retryable.
- `handlers.ts:assertOwnWorklog` -> `NOT_OWN_WORKLOG`.
- `validate.ts` -> `BAD_REQUEST` ("Invalid request: ...").
- Any other exception -> `UNKNOWN`.

### 6.3 Frontend error handling

`bridge.ts:call` turns every failure into an `AppError` (`lib/errors.ts`):

- `{ ok: false, error }` -> `fromApiError(error)`. Unknown codes become `UNKNOWN`.
- A rejected `invoke()` -> `toAppError(e)`. Messages about a timeout become `INVOCATION_FAILED` ("Loading took too long. Try again, or choose a shorter date range."). Messages mentioning invoke/resolver/bridge become `INVOCATION_FAILED`. "Failed to fetch"/network/offline become `NETWORK`. Anything else is `UNKNOWN`.
- A result that is not an envelope -> `UNKNOWN` ("The app backend returned an unexpected response.").

`INVOCATION_FAILED` and `NETWORK` exist only on the client (`ClientErrorCode`).

`lib/errors.ts:describeError(error, context)` returns `{ title, description }`. The context is one of `load`, `save`, `delete`, `search`. It is used in:

| Context | Where | How it is shown |
|---|---|---|
| `load` | `components/BootError.tsx` (one of the four boot calls failed) | Error section message titled `Time Report couldn't start: {title}` with Retry, plus "Show details" (Jira's `details`) when there are details. |
| `load` | `components/LoadStatus.tsx` (a chunk failed) | Warning listing each failed date range with its own Retry, plus "Retry all"; or an error message with Retry when every chunk failed. "Show details" lists descriptions and Jira's details. |
| `save` | `components/LogTimeModal.tsx` | Section message inside the dialog; the user's input is kept. |
| `delete` | `components/WorklogDrillDown.tsx` | Message in the drill-down after a failed delete. |
| `search` | `components/IssuePicker.tsx` | Inline text `Couldn't search issues: {title}`. |

The `retryable` flag is carried on `AppError` but no UI decision uses it today: load failures always offer Retry.

### 6.4 Error-code table

Titles are the exact strings from `describeError`; descriptions are summarised.

| Code | Produced by | Retryable | load | save | delete | search |
|---|---|---|---|---|---|---|
| `RATE_LIMITED` | 429 (or 503, except for a worklog create) still failing after up to 6 attempts | yes | "Jira is busy right now" (some data not loaded; wait and retry) | same title; "Your time was not logged ..." | same title; "The worklog was not deleted ..." | same title; "Search is paused ..." |
| `DEADLINE` | 20 s budget used up, or a retry wait would not fit in it | yes | "Jira took too long to answer" (retry or choose a shorter range) | same title; "Your change may not have been saved. Refresh the report to check ..." | same title; "may not have been deleted ..." | same title; "Try again." |
| `INVOCATION_FAILED` (client) | `invoke()` rejected (for example the Forge 25 s kill) | yes | "Some data couldn't be loaded" | "The request didn't finish" (may not have been saved; refresh to check) | "The request didn't finish" | "The search didn't finish" |
| `NETWORK` (client) | browser network error | yes | "Connection problem" | "Connection problem" (change may not have been saved) | same as save | same as load |
| `UNAUTHENTICATED` | 401 | no | "Session expired" ("Reload the page.") | same | same | same |
| `PERMISSION_DENIED` | 403, permission wording, 401 with "scope" | no | "You don't have access to some of this data" | "You can't log time on this issue" (needs 'Work on issues') | "You can't delete this worklog" (needs 'Delete own worklogs') | "You can't see these issues" |
| `NOT_FOUND` | 404; worklog not on the named issue | no | "Something no longer exists" | "Issue or worklog not found" | "Worklog not found" (may already be deleted) | "Issue not found" |
| `TIME_TRACKING_DISABLED` | wording heuristic | no | "Time tracking is turned off in Jira" | same | same | same |
| `ISSUE_NOT_EDITABLE` | wording heuristic | no | "This issue can't be changed" (status such as Closed) | same | same | same |
| `VALIDATION` | 400 | no | "Jira rejected the request" + Jira's text | "Jira rejected this worklog" + Jira's text | same as load | same as load |
| `NOT_OWN_WORKLOG` | ownership check | no | "You can't edit this worklog" + server message | same | "You can't delete this worklog" | same as load |
| `BAD_REQUEST` | payload validation (a frontend bug) | no | "Something went wrong in the app" (reload; tell the maintainers) | same | same | same |
| `JIRA_ERROR` | 5xx, other statuses, transport, unknown write outcome | 5xx, transport errors and cut-off answers: yes, except for a worklog create ("unknown outcome": no); other statuses and non-JSON answers: no | "Jira returned an error" + server message + "Retry in a moment." | same title + "Try again in a moment." | same | same |
| `UNKNOWN` | unexpected exception | no | "Data couldn't be loaded" | "Your time wasn't saved" | "The worklog wasn't deleted" | "Search didn't work" |

## 7. How worklogs are collected

Jira has no "all worklogs in a date range" endpoint that respects user permissions and filters. The app uses two steps: find the issues that have worklogs in the range, then read those issues' worklogs.

### 7.1 Step 1: `searchIssues` (find issues)

JQL built by `src/resolvers/jql.ts:buildWorklogSearchJql`:

```
worklogDate >= "<startDate>" AND worklogDate <= "<endDate>"
  [AND project in ("A", "B")]
  [AND worklogAuthor in ("<accountId>", ...)]
  [AND issueKey in ("ABC-1", ...)]
ORDER BY key ASC
```

- Values are quoted by `jqlString`, which escapes `"` and `\` and removes control characters. The validators already restrict them to safe shapes.
- `ORDER BY key ASC` keeps paging stable.
- Fields requested (`mapping.ts:ISSUE_FIELDS`): `summary, project, status, issuetype, parent, labels, components`. Nothing else is fetched.
- Page size: 100 (`handlers.ts:SEARCH_PAGE_SIZE`). One resolver call returns one page; the frontend follows `nextPageToken`.
- The comment filter is not part of the JQL. It is applied to worklogs (step 2).
- `worklogDate` and `worklogAuthor` may match different worklogs of the same issue. That only adds extra issues, which step 2 filters out exactly.

**The ±1 day widening.** `data/worklogCache.ts:runChunk` searches `[chunk start - 1 day, chunk end + 1 day]` (`CacheOptions.searchPadDays`, default 1). Reason: Jira's documentation does not say which time zone `worklogDate` uses on Cloud (the user's profile zone or the site's). The app places worklogs by the viewer's profile zone (section 9). If the two zones differ, a worklog started near midnight could fall outside Jira's idea of the range. Its issue would not be found, and the worklog would silently disappear from the report. The extra day on each side prevents that. The cost is a few extra issues per chunk. Worklogs are still filtered exactly afterwards (step 2 and section 8.4), so the widening never adds wrong data.

Note: the comment in `jql.ts` says Jira evaluates `worklogDate` in the current user's zone. That is the expected behaviour, but it was not verified on a live site; the widening covers both cases.

### 7.2 Step 2: `getWorklogs` (read worklogs)

`src/resolvers/handlers.ts:getWorklogs` and `fetchIssueWorklogs`:

- For each issue key (up to 25, the frontend sends 20), at most 8 at a time (`jira.ts:mapLimit` with `JIRA_CONCURRENCY`):
  `GET /rest/api/3/issue/{key}/worklog?startedAfter=<floor(ms)>&startedBefore=<ceil(ms)>&startAt=N&maxResults=5000`.
- Pagination: continue while the page is not empty and `startAt + page length < total`.
- Before each issue, `deadline.check('load worklogs')` stops early if the 20 s budget is spent.
- **404 skipping:** a `NOT_FOUND` for one issue (deleted, moved or no longer visible since the search) returns `[]` for that issue instead of failing the batch.
- Any other failure stops handing out new issues (`mapLimit`) and fails the call; the frontend marks the chunk as failed.
- **Filtering:** `mapping.ts:filterWorklogs` keeps worklogs whose author is in `accountIds` (when given) and whose plain-text comment contains `commentContains` (case-insensitive, trimmed). Comments are converted from ADF first, so mentions match by their visible text.

The window sent by the frontend is `lib/chunks.ts:fetchWindow`: the exact day bounds of the chunk in the viewer's zone (`timezone.ts:dayBoundsInZone`: midnight at the start of the first day to midnight after the last day), widened by 60 seconds on each side because Jira does not document whether `startedAfter`/`startedBefore` are inclusive. Worklogs are re-filtered by their computed day afterwards.

## 8. Chunked loading and caching

Code: `static/timetracker/src/lib/chunks.ts` and `static/timetracker/src/data/worklogCache.ts`, bound to React by `data/useWorklogData.ts`.

### 8.1 Why chunks

A PM's typical report is "all users x all projects for a month". In the baseline, `getReport` did this in one invocation, which risks Forge's 25 s limit and Jira's rate limit. A full-month report failed with HTTP 429 before concurrency was capped. Now the range is split into week-sized chunks. Each chunk is loaded by several small resolver calls, each far below the limits. A failed chunk can be retried alone, and finished chunks are cached.

### 8.2 Splitting and planning

- `chunks.ts:splitIntoChunks(range, maxDays = 7)`: chunks aligned to ISO weeks (Monday to Sunday), clipped to the range, and never longer than `maxDays`. Example: 2024-01-03..2024-01-16 -> `[01-03..01-07]`, `[01-08..01-14]`, `[01-15..01-16]`. Chunk id: `` `${startDate}_${endDate}` ``.
- `chunks.ts:scopeKey(filters, timeZone)`: the cache partition key. A canonical JSON of the non-date filters plus the time zone: arrays de-duplicated and sorted, issue keys upper-cased, comment trimmed and lower-cased. Equivalent filters share a partition.
- `chunks.ts:planChunks(range, key, cached, maxDays)`: a day is covered when a cached chunk of the same scope key contains it. Returns `reuse` (cached chunks that overlap the range) and `toFetch` (uncovered days grouped into consecutive runs, each run split by `splitIntoChunks`).

Coverage is checked per day, so any range whose days are all cached is served from the cache without a request, and only the missing days are fetched. Because chunks are week-aligned, "this week" and "this month" mostly produce the same chunks: after loading "this month", switching to "this week" (when the week lies inside the month), or moving back to a period seen earlier, does not refetch. A week that crosses a month boundary fetches only its days outside the cached month.

### 8.3 Loading one chunk (`WorklogCache.runChunk`)

Phases (`ChunkPhase`): `queued` -> `searching` -> `loading` -> `done` or `error`.

1. **searching:** page through `searchIssues` for `[start - 1 day, end + 1 day]` with the project, account and issue filters until `nextPageToken` is null. Issue metadata is stored in the page-wide `issues` map.
2. **loading:** split the found issue keys into batches of 20 (`batchSize`, capped at 25) and call `getWorklogs` for each batch, one batch at a time per chunk (`batchConcurrency` 1), with `fetchWindow(chunk, timeZone)`, the account filter and the comment filter.
3. **merge and filter:** `mergeWorklogs` removes duplicates by worklog id (the last one wins) and sorts by `started`. Each worklog is joined to its issue (`unknownIssue` placeholder if the issue is somehow missing), checked again with `filters.ts:matchesFilters`, given its day with `enrichWorklog` (day in the viewer's zone), and kept only if the day is inside the chunk. So each worklog belongs to exactly one chunk.
4. Pending local changes are replayed (section 8.5); the chunk becomes `done`.

Concurrency (constructor defaults in `WorklogCache`): **2 chunks** in parallel (`chunkConcurrency`). Each chunk has at most one resolver call in flight, and each `getWorklogs` call runs at most 8 Jira requests. So one page has at most about 16 Jira requests in flight.

Progress (`LoadSnapshot.progress`): done and failed chunks count 1; a searching chunk counts 0.075; a loading chunk counts 0.15 + 0.85 x (batches done / batches total). `components/LoadStatus.tsx` shows "Loading X of N weeks · M issues found" with a progress bar.

### 8.4 Snapshots

`load()` calls `onUpdate` with a `LoadSnapshot` whenever a chunk changes. A snapshot holds: the chunk states for the requested range, the merged worklogs whose day is in the range, the issue map, `settled`, `failedChunks` and `progress`. The first snapshot is sent synchronously, before any request, so a cached period shows at once without an empty flash. Merged worklog lists are memoised per scope, range and set of done chunks, and invalidated by a version counter (the memo is cleared when it holds more than 50 entries). `useWorklogData` coalesces bursts of snapshots into one render per tick.

### 8.5 Local changes (`applyChange`) and pending changes

After a successful add, edit or delete, `WorklogCache.applyChange(change, scope, timeZone)`:

- updates the issue metadata (upsert),
- in **every** scope partition, for every `done` chunk: removes the worklog id, then (upsert) inserts it again if it matches that partition's filters and its day falls inside the chunk (`worklogCache.ts:applyToChunk`),
- for every chunk still running: appends the change to `pendingChanges`. When that chunk finishes, the change is replayed on top of the fetched data. Without this, a response that started before the change would bring a deleted worklog back or lose a new one,
- notifies all listeners and returns a fresh snapshot.

So totals update without a reload, and every cached view (other filters, other periods) stays consistent. Search results in Jira can lag behind a write, which is a second reason to update locally instead of refetching.

Changes made outside the app (in Jira itself, or by other people) are not seen until **Refresh** or a page reload.

### 8.6 Abort, retry and Refresh

- **Abort:** `useWorklogData` aborts the previous load when the scope changes (by value; `requestKey` builds a canonical JSON). On abort, `load()` resolves with the current snapshot; queued chunks that no live load wants are dropped; running chunks stop before their next request (`runChunk` `checkLive` throws `Cancelled`, and the record is dropped so a later load fetches those days again). A chunk wanted by two loads keeps running while one of them is live (`owners`). Results that arrive after abort but finish the chunk are still cached.
- **Join:** a new load that needs a chunk already in flight joins it instead of fetching it twice.
- **Failed chunks:** keep their `AppError`. `retryChunk(scope, timeZone, chunkId, onUpdate)` re-runs one failed chunk. A new `load()` of an overlapping range also retries failed chunks.
- **Refresh** (toolbar button, `useWorklogData.refresh`): `invalidate(scope, timeZone)` drops the current scope partition (all its dates), removes its queued work, lets running chunks finish into a detached record, and then reloads. Other partitions are kept.
- The cache lives in memory for the life of the page (`useWorklogData.ts` creates one module-level `WorklogCache`). It is not persisted.

### 8.7 Unloaded days

`lib/timesheet.ts:unloadedDays(chunks, range)` marks days of failed chunks as `failed` and days of chunks not yet done as `loading` (`failed` wins). The timesheet shows those days hatched and neutral, never as "missing", and leaves them out of expected hours. CSV exports made while some chunks failed start with a note (`lib/csv.ts:incompleteNoteRows`).

## 9. Time zones

Code: `static/timetracker/src/lib/timezone.ts` (pure, uses `Intl` only).

**Rule:** a worklog belongs to the calendar day of its `started` instant **in the viewer's Jira profile time zone** (`getMyself.timeZone`; `safeTimeZone` falls back to `UTC`). "Today", presets and all day columns use the same zone (`todayInZone`).

**Why slicing `started` was wrong.** The baseline did `started.slice(0, 10)` (`src/resolvers/jira.ts:startedToDate` in the first commit). Jira returns `started` with an offset of its choosing, which is not documented and need not be the viewer's. Example: Jira returns `2024-03-06T00:30:00.000+0200` and the viewer is in Europe/London (UTC+0). The instant is 2024-03-05 22:30 in London, so the worklog belongs to 5 March for that viewer, but slicing gives 6 March. Totals per day and per week were therefore wrong whenever offsets differed.

**Now:**

- `parseJiraTimestamp(s)`: parses `+0200`, `+02:00`, `-0530`, `Z`, with or without milliseconds, to epoch ms. A missing offset gives `NaN` (ambiguous), and such a worklog falls into no day.
- `startedToDay(started, timeZone)` -> `dayInZone(epochMs, timeZone)` via `Intl.DateTimeFormat.formatToParts`. Used by `filters.ts:enrichWorklog`.
- `zonedToEpoch(date, "HH:mm", timeZone)`: the instant at which the wall clock shows that time. In a DST gap it takes the instant just after the gap; in a DST overlap the earlier instant.
- `dayBoundsInZone(start, end, timeZone)`: midnight starting `start` to midnight after `end` (exclusive). Used for the `getWorklogs` window.
- `formatJiraStarted(date, time, timeZone)`: the `started` string for new and edited worklogs, with the zone's offset at that instant, for example `("2024-03-05", "23:30", "Europe/Kyiv") -> "2024-03-05T23:30:00.000+0200"`. Jira stores exactly the moment the user meant, and the worklog lands on the day they picked.
- The backend never computes days. It passes `started` through unchanged.
- `scopeKey` includes the time zone, so cached data computed for one zone is never shown for another.
- Frontend tests run in `Pacific/Chatham` (UTC+12:45/+13:45) to expose accidental use of the machine's local zone; `TEST_TZ` overrides it.

## 10. Client-side pivot and timesheet

Both views are computed in the browser from `LoadSnapshot.worklogs` (`App.tsx` with `useMemo`). Switching view, grouping or axes never calls the backend.

### 10.1 Pivot (`lib/pivot.ts`)

- Dimensions (`DIMENSIONS`): none, User, Project, Issue, Issue type, Parent / epic, Label, Component, Status, Day, Week, Month.
- `PivotConfig { rowsBy, subRowsBy, colsBy }`. `subRowsBy` is the optional second row level ("Then by" in `components/GroupingControls.tsx`), shown as expandable child rows.
- `bucketsFor(worklog, dim)` returns the buckets a worklog falls into. The same function drives the numbers and the drill-down (`selectPivotWorklogs`), so a cell's worklog list always adds up to the cell.
- **Distinct-worklog totals:** row totals, column totals and the grand total count each worklog once, even when it falls into several buckets.
- **Multi-valued dimensions:** Label and Component give one bucket per value. A worklog on an issue with two labels is added to two cells. Then cells can add up to more than the totals, and `PivotResult.inflated` is true. The UI shows the note "Hours are counted under each label/component, so columns can add up to more than the total." (`components/SummaryBar.tsx`) and marks totals with `*` (`views/PivotView.tsx`).
- **`_none` buckets:** missing values go to the key `_none` with labels "(no parent)", "(no label)", "(no component)", "(no project)", "(no date)" or "—". They always sort last. Real values starting with `_` get an extra `_` in their key, so a label literally named `_none` cannot merge with "(no label)". Bucket maps are prototype-free (`secondsRecord`), so values such as `__proto__` count normally.
- Sorting: temporal dimensions chronologically, others by total (descending) then label.
- With a temporal column dimension, every period in the range is shown, even empty ones.

### 10.2 Timesheet (`lib/timesheet.ts`)

- `buildTimesheet(worklogs, { range, groupBy, today, extraPeople, unloadedDays })`: one column per day; rows by person (children: issues) or by issue (children: people); day totals and a grand total. Each worklog is counted once.
- `extraPeople` (`App.tsx` `emptyPeople` and `extraPeople`), person grouping only. With "show people with no time" on:
  - a user filter is set: every filtered user gets a row, even with no time;
  - no user filter and no project/issue/comment filter: every site user from `getUsers` gets a row;
  - no user filter but the data is narrowed by project, issue or comment (always true on the project page): no extra rows, because listing every user of the site would be noise.
  - Independently of this setting, the current user always gets a row (unless a user filter excludes them), so there is always a cell to log time from.
- `cellStatus(seconds, day, targetSeconds)`: `unloaded`, `off` (weekend, nothing), `weekend-logged`, `future`, `missing`, `under`, `met`, `over`. Seconds and target are compared in whole minutes.
- Expected hours: `rowExpectation` counts weekdays that are loaded and not in the future, plus future weekdays that already have time logged, times the target. A PM looking at the current month on a Wednesday is compared against the days up to today.
- Target colouring is shown only for person grouping (`TimesheetView.tsx` `statusOn`) and only when the target is above 0. `App.tsx` sets the target to 0 when the data is narrowed by project, issue or comment (the project page always is), because a slice of a person's day is not expected to reach a whole-day target. The summary bar then explains why colouring is off.
- Hide weekends (`Preferences.hideWeekends`) removes Saturday and Sunday columns from the grid; totals still include them.

## 11. Writes: log, edit and delete worklogs

### 11.1 Add

1. `components/LogTimeModal.tsx:submit` validates the fields. The start time defaults to `09:00`. It builds `started` with `formatJiraStarted(date, time, timeZone)`.
2. `api.addWorklog({ issueKey, started, timeSpentSeconds, comment })`.
3. `handlers.ts:addWorklog` validates, then reads the issue metadata **before** the write. If that read failed after a successful write, the user would see an error for a save that happened and might submit again.
4. `POST /rest/api/3/issue/{key}/worklog?adjustEstimate=auto` with `{ started, timeSpentSeconds, comment? }`. The comment is converted to ADF by `adf.ts:textToAdf` (one paragraph per line); an empty comment is left out.
5. `savedWorklog` requires an id in the answer; otherwise `unknownOutcomeFailure` (not retryable).
6. **Never retried on 5xx.** In `jira.ts:jiraRequest`, a POST is non-idempotent by default: it is retried only on 429 (Jira rejected it without processing). A 5xx, a transport error or an unreadable 2xx answer becomes "unknown outcome" (`JIRA_ERROR`, not retryable) with the advice to reload and check. This prevents duplicate worklogs.
7. The response `{ worklog, issue }` goes to `App.tsx:onLogSaved` -> `useWorklogData.applyChange({ kind: 'upsert', ... })`. A success flag says what was logged. If the worklog falls outside the period or the filters, the flag says so (`filters.ts:savedChangeHiddenReason`).

### 11.2 Edit

1. The dialog sends `comment` **only when the user changed it**. The edit field shows the comment as plain text, which flattens mentions, links and media, so re-sending it would destroy rich content.
2. `handlers.ts:updateWorklog`: `assertOwnWorklog` reads the worklog and `myself` in parallel and fails with `NOT_OWN_WORKLOG` unless the author is the caller. Then the issue metadata is read, and the worklog's `issueId` must match the issue named in the payload (otherwise `NOT_FOUND`).
3. `PUT .../worklog/{id}?adjustEstimate=auto`. Body from `worklogBody(p, true)`: comment absent -> the `comment` field is omitted, so Jira keeps the existing comment; non-empty -> replaced; `""` -> `emptyAdfDoc()` clears it.
4. PUT is idempotent and is retried on 429 and 503.
5. Local `applyChange({ kind: 'upsert' })`.

### 11.3 Delete

1. `components/WorklogDrillDown.tsx` shows edit and delete only on the viewer's own worklogs. Delete opens `ConfirmDialog` ("Delete worklog?").
2. `api.deleteWorklog` -> `handlers.ts:deleteWorklog` -> `assertOwnWorklog` -> `DELETE .../worklog/{id}?adjustEstimate=auto`.
3. Local `applyChange({ kind: 'delete' })`.

`adjustEstimate=auto` lets Jira adjust the issue's remaining estimate as its own UI does.

## 12. Do not remove: safeguards for Forge and Jira limits

> **Read this before "simplifying" the data path.** Each item below prevents a specific failure. Several of them look like unnecessary complexity until the failure happens on a real month of data.

Forge and Jira limits the design works around:

- 25 seconds per resolver invocation; then Forge kills it.
- 500 KB request payload, 5 MB response payload.
- 1,200 invocations per minute per user.
- Jira Cloud rate limits bursts with HTTP 429 (sometimes 503). **Incident:** a full-month report (all users, all projects) failed with HTTP 429 before the concurrency cap existed.

| Safeguard | Where | What it prevents |
|---|---|---|
| **Concurrency cap 8** | `src/resolvers/jira.ts:JIRA_CONCURRENCY`, used by `getWorklogs` through `mapLimit` | Bursts of parallel worklog requests that trigger Jira's 429. This is the fix for the full-month incident. Raising it brings the 429s back; removing `mapLimit` sends all 20 (up to 25) requests of a batch at once. |
| **Retry helper** | `jira.ts:jiraRequest`, `retryDelayMs` | Transient 429/503 failing a whole chunk. Up to 6 attempts (`MAX_ATTEMPTS`), delay from `Retry-After` when given, otherwise exponential backoff from 500 ms; either way capped at 8 s (`MAX_BACKOFF_MS`), plus up to 300 ms jitter. 503 is retried only for idempotent requests; a POST (new worklog) only on 429, so the same time is never logged twice. |
| **Per-invocation deadline 20 s** | `jira.ts:Deadline`, `INVOCATION_BUDGET_MS`, `MIN_REQUEST_BUDGET_MS` (1 s) | The 25 s Forge kill. Without it, a slow or throttled call is killed mid-way and the frontend only sees an opaque invocation failure. With it, the resolver stops before starting a new request, or before a retry sleep that would cross the budget, and returns a clear, retryable `DEADLINE`. |
| **Batch size 20 issue keys** (backend maximum 25) | `data/worklogCache.ts` `batchSize` default 20; `validate.ts:MAX_WORKLOG_ISSUE_KEYS` = 25 | One `getWorklogs` call doing too much. 20 issues at 8 in flight is about three rounds of requests, which leaves room for retries inside 20 s and keeps responses far below 5 MB. The backend cap of 25 stops a bug from sending hundreds. |
| **Chunk size 7 days, week-aligned, 2 chunks in parallel** | `lib/chunks.ts:DEFAULT_CHUNK_DAYS`, `splitIntoChunks`; `WorklogCache` `chunkConcurrency` 2, `batchConcurrency` 1 | One huge month-long load. Small chunks bound the work per step, allow retry of one week instead of the whole month, and let week and month presets share cache. With 2 chunks x 1 call x 8 requests, one page has at most about 16 Jira requests in flight, and only 2 invocations at a time, which keeps the invocation rate far below 1,200 per minute (estimate, not measured). |
| **Search page size 100, one page per invocation** | `handlers.ts:SEARCH_PAGE_SIZE`; the frontend loops over `nextPageToken` | A search loop inside one invocation running past 25 s on a large site, and large search responses. Each `searchIssues` call is a single Jira request with 7 small fields per issue. |
| **±1 day search widening** | `WorklogCache` `searchPadDays` 1 | Worklogs near midnight silently missing when Jira's `worklogDate` zone differs from the viewer's zone (section 7.1). |
| **404 skipping in `getWorklogs`** | `handlers.ts:getWorklogs` | One issue deleted or moved between search and worklog read failing the whole chunk. |
| **`api.asUser()` for every call** | `jira.ts:forgeTransport` | Leaking data. With `asApp`, every user would see every project's worklogs and could edit any worklog the app can. With `asUser`, Jira's own permissions apply. |
| **Consent error pass-through** | `errors.ts:isConsentRequiredError`, rethrown in `handlers.ts:resolverFn` and `jira.ts:jiraRequest` | Users locked out forever. Forge shows the "Allow access" screen only if this error leaves the resolver unchanged. |
| **CSP `styles: 'unsafe-inline'`** | `manifest.yml` `permissions.content.styles` | Atlaskit (react-select, compiled/emotion styles) injects `<style>` elements at runtime. The default Forge CSP blocks them and the UI renders unstyled or broken. Scripts and fonts still come only from the bundle. Not verified live under Forge's CSP. |
| **Envelope instead of throwing** | `handlers.ts:resolverFn` | Forge collapses thrown errors into an opaque string; the UI could not tell a rate limit from a permission problem. |
| **Issue metadata read before writes; no blind write retry** | `handlers.ts:addWorklog`, `updateWorklog`; `errors.ts:unknownOutcomeFailure` | Duplicate worklogs after an error message for a save that actually succeeded. |
| **Pending changes during loads** | `WorklogCache` `pendingChanges` | A deleted worklog reappearing, or a new one vanishing, when a chunk that started before the change completes. |

## 13. Persistence (browser localStorage)

Code: `static/timetracker/src/lib/storage.ts`. All access is wrapped in try/catch, so blocked or full storage never breaks the app; it then uses defaults.

Keys are namespaced by account so people sharing a browser do not share settings: `timeReport.v1:<accountId>:<name>` (`storageKey`; `anonymous` if the account ID is empty).

| Key | Content | Loaded by |
|---|---|---|
| `timeReport.v1:<accountId>:prefs` | `Preferences { durationFormat: 'hm' \| 'decimal', targetHoursPerDay (0-24), showEmptyPeople, hideWeekends }`. Defaults: `hm`, 8, true, false. | `loadPreferences` (each field validated separately) |
| `timeReport.v1:<accountId>:views` | `SavedView[]`: `{ id, name, createdAt, settings: SavedViewSettings }` | `loadSavedViews` (invalid entries dropped) |
| `timeReport.v1:<accountId>:last` | The last-used `SavedViewSettings`, restored on the next visit | `loadLastSettings` |

`SavedViewSettings` = `{ view, preset, range? (only for preset 'custom'), filters, pivot, timesheet }`. Relative presets (this/last week, this/last month) are stored as presets and recomputed for today, so a saved "this month" view always shows the current month (`App.tsx:fromSaved`, `toSaved`). `isSavedViewSettings` validates stored data; old or broken data is ignored.

Project page details (`App.tsx`): last-used settings store the user's own filters, not the locked project, so the project page does not overwrite the project choice of the global page. A saved view created on the project page includes that project; applying any saved view on the project page keeps the project locked.

**Why not Forge storage:** Forge storage needs the `storage:app` scope (another major-version change and admin consent) and resolver code for reading and writing. localStorage needs no scope and no backend. The trade-off: settings are per browser and per device, are not shared with colleagues, and can be cleared by the browser (Safari may clear storage of third-party iframes). The worklog cache is not persisted at all.

## 14. Security model

- **Jira permissions decide everything.** Every Jira call uses `api.asUser()` (`jira.ts:forgeTransport`). There is no `asApp` call in the code. A user sees, logs, edits and deletes only what Jira allows them.
- **Own worklogs only.** On top of Jira permissions, `updateWorklog` and `deleteWorklog` check that the worklog's author is the caller (`handlers.ts:assertOwnWorklog`) and fail with `NOT_OWN_WORKLOG` otherwise. The UI offers edit and delete only on own rows. This is a deliberate product rule, even for users whose Jira permissions allow editing others' worklogs.
- **No secrets.** The app has no API tokens, no environment variables and no external services. The manifest declares no egress (external fetch) permissions. Authentication is handled by Forge.
- **Input validation.** All payloads are validated (`validate.ts`). Values that reach JQL or URLs are restricted to safe shapes, JQL strings are escaped (`jql.ts:jqlString`), and URL paths use Forge's `route` template tag.
- **No raw Jira bodies in messages.** Only parsed, clipped Jira messages go into `details`.
- **CSP.** The only relaxation is `'unsafe-inline'` for styles. Scripts, fonts and assets come only from the bundled resource; nothing loads from a CDN.
- **CSV export** neutralises spreadsheet formula injection: string cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading `'` (`lib/csv.ts:toCsv`).
- **Mock backend excluded from production.** `bridge.ts:isMockMode` is always false in production builds, and `static/timetracker/src/build.adversarial.test.ts` builds the app and checks that no mock code is in the output.

## 15. Development and tests

- `npm run check` (repository root): type checking of both packages (`npm run lint`, which is `tsc`; there is no ESLint), all tests (`vitest run` for the backend, then the frontend tests), and the UI build.
- Mock UI: `npm --prefix static/timetracker run dev`, then open `http://127.0.0.1:5173/`. URL flags: `?theme=dark` (dark theme), `?mockFail=1` (about 1 in 6 `getWorklogs` calls fail with `RATE_LIMITED`), `?project=WEB` (pretend to be the project page of WEB), `?mock=1` (force mock mode inside an iframe). The mock (`src/dev/mockBackend.ts`) generates data from a fixed seed relative to today.
- `forge tunnel` needs Docker.
- Deploy: `npm run deploy` (builds the UI and runs `forge deploy`), then `npm run install:dev` (`forge install --upgrade`) so the admin approves new scopes and the CSP entry.
- Backend tests replace the Jira transport and the clock with `jira.ts:setTransport` and `setClock` (see `src/test/fakeJira.ts`).

## 16. Not verified against a live Jira site

These points are covered by unit tests and the mock backend only:

- Everything at runtime inside Jira: the Forge iframe, `@forge/bridge` invoke, `view.getContext()`, `router.open`, and the real resolver calls.
- Jira's exact error wording for "time tracking disabled", non-editable issues and permission errors. The mapping in `errors.ts:ERROR_RULES` is a heuristic.
- Which time zone JQL `worklogDate` uses on Cloud (user's profile zone or site zone). The ±1 day widening is there because this is unknown.
- Whether `startedAfter`/`startedBefore` are inclusive (covered by the 60 s padding) and which offset Jira uses in returned `started` values (handled by parsing the offset).
- localStorage behaviour inside the Forge iframe (Safari may clear it or partition it).
- Atlaskit under Forge's CSP with `styles: 'unsafe-inline'`.
- The theme in Jira dark mode (`view.theme.enable()` and design tokens).
- The issue picker's history section and the project filter applied to it.
- The 401 "scope does not match" message used to detect a missing scope.
- The invocation-rate and response-size estimates in section 12 (not measured on a real site).
