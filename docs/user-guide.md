# Time Report: user guide

This guide is for project managers and team members who use **Time Report**, a
Jira Cloud app for viewing and logging time. It covers release 1.0.0.

Time Report reads and writes normal Jira worklogs. It does not keep its own copy of
your time. Anything you log here is a Jira worklog on the issue, and anything logged
in Jira shows up here.

No screenshots exist. Screens are described in words. Text in quotes, such as
"Log time", is the exact text shown in the app.

> **Not verified inside Jira.** This release was tested with unit tests and with a
> mock backend in a normal browser. It was not run on a live Jira site. Where this
> matters, the guide says so. The full list is at the end:
> [Not verified against a live Jira site](#not-verified-against-a-live-jira-site).

## Contents

1. [Where to find the app](#where-to-find-the-app)
2. [The page at a glance](#the-page-at-a-glance)
3. [Which day a worklog belongs to](#which-day-a-worklog-belongs-to)
4. [Check that everyone logged their hours](#check-that-everyone-logged-their-hours)
5. [See who worked on an issue](#see-who-worked-on-an-issue)
6. [Build a monthly report](#build-a-monthly-report)
7. [See the worklogs behind a number](#see-the-worklogs-behind-a-number)
8. [Log time](#log-time)
9. [Edit or delete your worklog](#edit-or-delete-your-worklog)
10. [Messages you may see](#messages-you-may-see)
11. [Save and reuse views](#save-and-reuse-views)
12. [Export to CSV](#export-to-csv)
13. [Settings](#settings)
14. [What the app does not do](#what-the-app-does-not-do)
15. [Not verified against a live Jira site](#not-verified-against-a-live-jira-site)

---

## Where to find the app

The app has two pages. Both are titled **Time Report**.

- **Global page.** In Jira's top navigation, open **Apps** and choose
  **Time Report**. This page can show all projects and all users.
- **Project page.** Open a Jira project and choose **Time Report** in the project's
  navigation (the project sidebar or the project's apps list). This page always shows
  only that project. Its title reads "Time Report · *Project name*".

The exact menu placement depends on Jira's navigation and was not checked on a live
site.

The app works as **you**. Every request to Jira runs with your Jira account. You see
only the projects, issues and worklogs that Jira lets you see, and you can only
change what Jira lets you change.

While the app starts, it shows a spinner and "Loading Time Report…". If it cannot
start, you see a red box titled "Time Report couldn't start: ..." with a **Retry**
button (see [Messages you may see](#messages-you-may-see)).

---

## The page at a glance

From top to bottom the page has: a header, a toolbar with two rows, a loading or
problem area, a summary line, and the table.

### Header

- Left: the title, "Time Report" (or "Time Report · *Project name*" on a project page).
- Right, in this order:
  - **Log time** (blue button with a plus icon). Opens the log time dialog for today.
  - **Saved views** (menu). See [Save and reuse views](#save-and-reuse-views).
  - **Export** (menu with a down arrow). See [Export to CSV](#export-to-csv).
  - A **gear icon** ("Report settings"). See [Settings](#settings).

### Toolbar, first row

Left to right:

1. **View switch**: two buttons, **Timesheet** and **Report**. The selected one looks
   pressed.
   - Timesheet: "Day-by-day grid per user or issue".
   - Report: "Totals grouped by any two dimensions".
2. **Date range control**:
   - A left arrow ("Previous period").
   - A button with a calendar icon and the current period, for example
     "7 – 13 Dec 2026" or "Dec 2026". Click it to open a panel with:
     - **Quick ranges**: "This week", "Last week", "This month", "Last month".
       Weeks run Monday to Sunday.
     - **Custom range**: "Start date" and "End date" pickers, then **Apply** or
       **Cancel**. The period can be at most 366 days. Errors you may see:
       "Choose both a start and an end date.",
       "The end date must be on or after the start date.",
       "Choose a period of at most 366 days."
   - A right arrow ("Next period").
   - **Today**. Jumps to the current period of the same kind: a whole month becomes
     this month, whole weeks become this week, any other range keeps its length and
     ends today. The button is greyed out when you are already there.

   The arrows move by the size of the period. Whole weeks move by the same number of
   weeks. Whole calendar months move by whole months (for example January becomes
   February). Any other range moves by its length in days.
3. **Duration format** (right side): **1h 30m** ("Show hours and minutes") or
   **1.5h** ("Show decimal hours"). This changes how every duration is shown, and how
   durations are written in the "Current view" CSV export.
4. **Refresh** (circular arrow icon, "Reload data from Jira"). Throws away all data
   loaded during this visit for the current filters (every period, not only the one
   shown) and loads the current period again from Jira.

### Toolbar, second row: filters and grouping

Left side, filters:

- **Projects** (multi-select, shows "All projects" when empty). Lists the projects you
  can see. On a project page this is replaced by a fixed tag "Project: *name*"
  ("This page always shows this project"). You cannot change it there.
- **Users** (multi-select, shows "All users" when empty). Lists the active user
  accounts of the site.
- **Only me** (button with a person icon). Shows only your own worklogs. Click again
  to turn it off.
- **More filters** (button with a filter icon). Opens a panel with:
  - **Issue keys**: for example "ABC-12, ABC-44". Separate keys with commas, spaces
    or semicolons. Case does not matter.
  - **Comment contains**: any text in the worklog comment. Case does not matter.
  - **Clear** and **Apply**.

  When one or both of these are set, the button shows a small number badge (1 or 2).
- **Clear filters**. Appears only when a filter is set. Removes all filters. On a
  project page it keeps the project.

Changes in the Projects and Users boxes apply after a short pause (half a second), so
you can pick several names before loading starts.

Right side, grouping. It depends on the view:

- Timesheet: **Group by** with **User** or **Issue**.
- Report: **Rows**, **Then by** and **Columns**. See
  [Build a monthly report](#build-a-monthly-report).

### Loading and problems

Data is loaded in parts of up to one week. While it loads, a progress bar appears
under the toolbar with text such as "Loading 2 of 5 weeks · 37 issues found". The
table fills in as parts arrive. In the Timesheet, days that are not loaded yet are
shown with diagonal grey stripes (hatched). The Report view has no such marking.

The app remembers what it has loaded during this visit. Switching between Timesheet
and Report, changing grouping, the duration format or settings never reloads data.
Going back to a period and filters you already loaded is instant. Changing the
period or filters loads only what is missing.

Data is not updated live. If someone logs time in Jira after you opened the page,
click **Refresh** (or reload the page) to see it.

If **some** parts fail, a yellow box appears:

- Title: "Some data could not be loaded. Totals below are incomplete."
- One line per failed period, for example "1 – 7 Dec 2026: Jira is busy right now",
  each with its own **Retry** button.
- **Retry all** retries every failed part.
- **Show details** / **Hide details** shows the reason for each failed part.

The rest of the report stays visible. In the Timesheet, failed days stay hatched.
Hover over a hatched day to see "could not be loaded, use Retry above" (or "still
loading").

If **every** part fails, a red box replaces the report. It shows the reason (see
[Messages you may see](#messages-you-may-see)) with **Retry** and **Show details**.

### Summary line

Under the toolbar a line shows totals for everything loaded with the current filters,
for example: "Total 46h 30m · 52 worklogs · 14 issues · 6 people".

On the right of this line you may see:

- In the Timesheet: the colour legend (see
  [Check that everyone logged their hours](#check-that-everyone-logged-their-hours)),
  or the note "Target colouring is off while filtered by project, issue or comment,
  because it compares a whole working day with the target."
- In the Report, when labels or components are used: "Hours are counted under each
  label/component, so columns can add up to more than the total."

### The table

The table fills the rest of the page. Its header row, first column, **Total** column
and **Total** row stay in place while you scroll.

- Rows that have sub-rows show a small arrow. Click it to expand or collapse. The
  top-left corner has **Expand all** / **Collapse all**.
- Every number above zero is clickable. It opens the worklogs behind it (see
  [See the worklogs behind a number](#see-the-worklogs-behind-a-number)).
- Hover over a cell to see a short explanation.
- With the keyboard: move between numbers with the arrow keys; Home and End jump to
  the first and last number in the row.

### Empty state

When the period has no worklogs, the table is replaced by "No time logged in this
period" and:

- without filters: "Try another period, or log time to see it here." and a
  **Log time** button;
- with filters: "Nothing matches the current filters. Try another period or remove
  some filters." and the buttons **Log time** and **Clear filters**.

Exception: in the Timesheet grouped by User with the setting "Show people with no
time logged" turned on, the grid is shown anyway, listing people with empty days.
This exception does not apply when Projects, Issue keys or Comment contains is set
and no user is picked in **Users** (so on a project page it applies only with a user
filter).

### Notifications

After you log, edit or delete time, a small notification appears in the bottom-left
corner, for example "Time logged" with "1h 30m on ABC-12.". It disappears after about
5 seconds.

---

## Which day a worklog belongs to

A Jira worklog has a start date and time. Time Report puts each worklog on the
calendar day of its start time **in the time zone set in your Jira profile**.

- Two people with different profile time zones can see a late-evening worklog on
  different days. For example, a worklog started at 23:30 in Berlin is on the next
  day for a viewer whose profile zone is Tokyo.
- Start times in the worklog list are shown in your zone. The list says which:
  "Start times in Europe/Berlin".
- When you log time, the date and start time you enter are read in your zone. A
  worklog you log at 23:30 lands on the day you picked.
- If your profile has no valid time zone, the app uses UTC.
- "Today" (the highlighted column, the **Today** button, the date presets) is also
  today in your profile zone.

---

## Check that everyone logged their hours

Use this to see who has missing or short days.

1. Choose **Timesheet**.
2. Set **Group by** to **User**.
3. Pick the period, for example **This week** or **Last month**.
4. Keep **Projects**, **Issue keys** and **Comment contains** empty (see
   [why](#why-colouring-is-sometimes-off)). You may pick users in **Users**.

### What you see

- One row per person, sorted by name. Your row says "(you)". Expand a person to see
  the issues they worked on, largest total first.
- One column per day. The header shows the weekday and the day number. The month is
  added on the first column and on the 1st of a month.
- Weekend columns (Saturday and Sunday) have a light grey shade.
- Today's column header is highlighted in blue with bold text.
- A **Total** column on the right and a **Total** row at the bottom.

### Colours

Day cells on each person's main row are coloured against the expected hours per
working day (8h by default, see [Settings](#settings)). The legend in the summary
line explains them. With an 8h target it reads:

| Legend label | Colour | Meaning |
|---|---|---|
| "Missing" | red | A working day up to and including today with nothing logged. |
| "Under 8h" | yellow | A working day with less than 8h logged. |
| "8h" | green | A working day with exactly 8h logged (compared to the minute). |
| "Over 8h" | purple | A working day with more than 8h logged. |
| "Weekend" | blue | Time logged on a Saturday or Sunday. |

Other cases have no colour: a weekend with nothing logged, and a future working day
with nothing logged. A future working day that already has time logged is coloured
like any other working day.

Today counts as a working day, so today shows "Missing" until something is logged.

Only the person's main row is coloured. The issue rows under it are not. Colour is
never the only signal: hover over a cell to read, for example,
"Tue 8 Dec: 6h of 8h logged (2h under)" or "Mon 7 Dec: nothing logged (8h expected)".

Weekends are always Saturday and Sunday. The app does not know public holidays or
leave, so such days show as "Missing".

### Hatched days

Days that are still loading or failed to load have diagonal grey stripes instead of a
colour. The app makes no claim about them: they are never shown as "Missing" and are
left out of the expected total. Use **Retry** in the yellow box to load failed days.

### Expected hours in the Total column

Each person's total reads like "30h / 32h": logged time, then expected time. The
total cell is coloured the same way (missing, under, met, over).

Expected time counts only working days (Monday to Friday) **up to and including
today** that are loaded, plus any future working day on which the person already
logged time. So on a Wednesday, "This week" compares people against Monday to
Wednesday, not the whole week. Hover over the total to read, for example,
"30h of 32h expected for 4 working days (2h under)".

### Settings that change this view

Open the gear icon ("Report settings"):

- **Expected hours per working day**: the target. Set 0 to turn off the colours and
  the expected totals.
- **Show people with no time logged**: also lists people who logged nothing, so
  they show up as red "Missing" days. Without a user filter this lists every active
  user of the site. With a user filter it lists the selected users.
- **Hide weekends**: hides the Saturday and Sunday columns. Weekend time still counts
  in the totals (the **Total** header says so when you hover over it).

### Why colouring is sometimes off

The colours compare a person's **whole working day** with the target. When the data
is narrowed to some projects, some issues or a comment text, a person's hours in that
slice are not expected to reach the target, so the colours would flag almost
everyone. Therefore, while **Projects**, **Issue keys** or **Comment contains** is
set:

- the colours and the expected totals are turned off;
- the summary line shows "Target colouring is off while filtered by project, issue
  or comment, because it compares a whole working day with the target.";
- "Show people with no time logged" does not list every user of the site (it still
  lists users you picked in **Users**).

On a project page the project is always set, so colouring is always off there. Use
the global page (Apps > Time Report) to check full days.

A filter on **Users** or **Only me** does not turn colouring off.

---

## See who worked on an issue

1. Choose **Timesheet**.
2. Set **Group by** to **Issue**.
3. Optional: in **More filters**, enter the issue keys you care about.

Each row is an issue, shown as its key and summary, sorted by key (ABC-2 before
ABC-10). Expand an issue to see one row per person who logged time on it, sorted by
name. Click any number to see the individual worklogs.

There is no target colouring in this grouping.

You can also use the Report view with **Rows** = **Issue** and **Then by** = **User**.

---

## Build a monthly report

1. Choose **Report**.
2. Pick the period, for example **Last month**.
3. Set the filters you need (for example all projects and all users).
4. Choose the grouping:
   - **Rows**: the main row level. It cannot be None.
   - **Then by**: an optional second row level. Each row can then be expanded.
     Default: None.
   - **Columns**: the column level. Choose None to get just one **Total** column.

The default is Rows = User, Columns = Project.

Available dimensions:

| Dimension | Groups worklogs by |
|---|---|
| User | The worklog author. |
| Project | The issue's project, shown as "Name (KEY)". |
| Issue | The issue, shown as key and summary. |
| Issue type | The issue type, for example Bug or Task. |
| Parent / epic | The issue's parent issue (often the epic); "(no parent)" if none. |
| Label | Each label of the issue; "(no label)" if none. |
| Component | Each component of the issue; "(no component)" if none. |
| Status | The issue's **current** status (not its status when the time was logged). |
| Day | The day, for example "Mon 7 Dec". |
| Week | The week starting Monday, for example "W50 · 7 Dec". |
| Month | The calendar month, for example "Dec 2026". |

Rules:

- One dimension can be used only once. If you choose a dimension that another level
  already uses, the two levels swap. If the level you changed was None before, the
  other level becomes None instead (Rows, which cannot be None, takes the first
  unused dimension).
- With Day, Week or Month as **Columns**, every period in the range gets a column,
  even when it is empty. Weekend day columns are shaded. "Hide weekends" does not
  apply to the Report.
- Rows are sorted by total, largest first. Day, Week and Month are sorted by date.
  "(no ...)" rows come last.

### Labels and components

An issue can have several labels or components. Its time is then counted under
**each** of them. So when Label or Component is used, cells can add up to more than
the total. Totals (the **Total** column, the **Total** row and the summary line)
always count each worklog once. The **Total** header gets an asterisk and the
summary line shows "Hours are counted under each label/component, so columns can add
up to more than the total."

To get the numbers into a spreadsheet, use **Export** > **Current view (CSV)**.

---

## See the worklogs behind a number

Click any number in either view: a day cell, a row total, a column total, a cell in
the **Total** row, or the grand total in the bottom-right corner. A dialog opens.

- Title: what you clicked, for example "Anna Smith · Tue, 8 Dec 2026",
  "ABC-12 · Anna Smith · all days", "All people · Tue, 8 Dec 2026" or "Total".
- Under the title: the number of worklogs, their total, and the time zone of the
  start times, for example "3 worklogs · 6h · Start times in Europe/Berlin".
- A table with the columns **Date**, **Start**, **Issue**, **Author**, **Duration**
  and **Comment**. The list adds up exactly to the number you clicked.
  - **Issue** shows the issue key as a link and the summary. The link opens the issue
    in Jira in a new browser tab.
  - **Author** says "(you)" for your own worklogs.
  - Long comments are cut to three lines with **Show more** / **Show less**.
  - Your own worklogs have a pencil icon ("Edit worklog") and a bin icon
    ("Delete worklog") at the end of the row. Other people's worklogs have none.
- Large lists show 200 worklogs at a time: "Showing 200 of 450" and **Show more**.
- Footer: **Close**. When you opened a Timesheet day cell where you could log time
  (a cell that offers the **+**, see [Log time](#log-time)), there is also
  **Log time**, which opens the log time dialog for that day (and for that issue if
  the row is an issue). The Report view does not offer this button.

After you edit or delete a worklog, the list and all totals update at once, without
reloading. If you delete the last worklog, the dialog says "No worklogs left in this
cell."

---

## Log time

You can log time only for yourself.

### Where to start

- **Log time** in the header: opens the dialog for today with no issue chosen.
- **Log time** in the empty state.
- The **+** in a Timesheet day cell. Hover over a cell (or move keyboard focus into
  it) to make the small **+** button appear. It shows only where the time would
  belong to you:
  - Grouped by User: on your own row (no issue chosen) and on the issue rows under
    your row (that issue is chosen).
  - Grouped by Issue: on every issue row (that issue is chosen) and on your own row
    under an issue.

  The date is set to the day of the cell.
- **Log time** in the worklog list that opens from a Timesheet day cell offering the
  **+** (see [See the worklogs behind a number](#see-the-worklogs-behind-a-number)).

### The dialog

Title: "Log time". Fields from top to bottom:

1. **Issue** (required). Placeholder "Search by issue key or summary". Before you
   type, it lists up to 10 issues you logged time on in the loaded data, under
   "Recent". Type a key (ABC-123) or words from the summary to search Jira. On a
   project page, suggestions come only from that project.
2. **Date** (required). Shown like "Tue, 8 Dec 2026". You can also type 2026-12-08
   or 8.12.2026 (day.month.year). If the date is after today, a hint says "This date
   is in the future." You can still save.
3. **Start time (optional)**. Placeholder "HH:mm". Leave it as is or empty to use
   09:00. The hint names the time zone it uses, for example
   "Defaults to 09:00 · Europe/Berlin". You may type "9:30", "930", "0930", "9.30"
   or "9"; it becomes "09:30" or "09:00".
4. **Time spent** (required). Placeholder "e.g. 1h 30m, 1.5h, 90m". As you type, the
   hint shows how the app reads it, for example "= 1h 30m".
5. **Comment** (optional). Placeholder "What did you work on?".

Footer: "Ctrl+Enter to save", **Cancel**, **Log time**. Ctrl+Enter (Cmd+Enter on a
Mac) saves from any field. Enter saves from the start time and time spent fields.

Which day the worklog lands on: the date and start time are read in your Jira profile
time zone (see [Which day a worklog belongs to](#which-day-a-worklog-belongs-to)).

After saving, the dialog closes, the notification "Time logged" appears (for example
"1h 30m on ABC-12.") and the totals update without reloading. If the new worklog is
outside the selected period or does not match the filters, it is not shown, and the
notification says so: "It is outside the selected period, so it isn't shown in the
report." or "It doesn't match the current filters, so it isn't shown in the report."

The app asks Jira to adjust the issue's remaining estimate automatically (Jira's
"auto" option) when you log, edit or delete time.

### Accepted durations

Case does not matter. Spaces are allowed.

| You type | The app reads |
|---|---|
| `1h 30m`, `1h30m` | 1h 30m |
| `2h` | 2h |
| `90m`, `45 min` | 1h 30m, 45m |
| `1.5h`, `1,5h` | 1h 30m (comma or dot as decimal mark) |
| `.5h` | 30m |
| `1:30` | 1h 30m (hours:minutes, minutes must be two digits 00–59) |
| `1.5`, `2` | 1h 30m, 2h (a bare number means **hours**) |

Unit words accepted: for hours `h`, `hr`, `hrs`, `hour`, `hours`; for minutes `m`,
`min`, `mins`, `minute`, `minutes`. Hours must come before minutes, and each unit
can appear once.

The result is rounded to the nearest whole minute.

Rejected, with the message shown under the field:

| Input | Message |
|---|---|
| empty (when you save) | "Enter the time spent." |
| `0`, `0m` | "Enter a duration greater than zero." |
| `-1h` | "The duration must be a positive amount of time." |
| more than 24 hours, for example `25h` or `90` (a bare 90 means 90 hours) | "One entry can't be longer than 24 hours." |
| `1d`, `1w` (also `day`, `days`, `wk`, `wks`, `week`, `weeks`) | "Days and weeks are not supported. Enter hours instead, for example 8h." |
| `1:75` | "Minutes after the colon must be between 00 and 59." |
| an unknown unit, for example `2x` | "Unknown unit "x". Use h for hours and m for minutes." |
| anything else, for example `30m 1h`, `1h 2h`, `1h,30m`, `abc` | "Enter a duration like 1h 30m, 1.5h, 90m or 1:30." |

Exactly 24 hours (`24h`, `24:00`) is accepted.

Other field messages: "Choose an issue.", "Choose a date.", "Enter a valid date.",
"Enter a time as HH:mm, for example 09:30."

If Jira refuses the worklog, a red box appears at the top of the dialog and
everything you typed is kept. See [Messages you may see](#messages-you-may-see).

---

## Edit or delete your worklog

You can edit and delete only **your own** worklogs. The app shows the edit and
delete icons only on your own rows, and the server checks again: changing someone
else's worklog fails with "You can only edit or delete your own worklogs."

### Edit

1. Click the number that contains the worklog to open the worklog list.
2. Click the pencil icon ("Edit worklog") on your worklog.
3. The dialog "Edit worklog" opens with the current values.
   - **Issue** is shown but cannot be changed: "A worklog can't be moved to another
     issue."
   - You can change **Date**, **Start time (optional)**, **Time spent** and
     **Comment**.
4. Click **Save** (or press Ctrl+Enter).

The notification "Worklog updated" appears and the totals update.

Details:

- **Comment.** The edit box shows the comment as plain text. If you do not change
  the comment, Jira keeps the original exactly, including mentions, links and
  formatting. If you change it, the new plain text replaces the old comment.
  If you empty it, the comment is removed.
- **Time spent.** If you leave the duration as shown, the exact stored value is kept,
  even if it has seconds or is longer than 24 hours (for example a worklog created in
  Jira as "1w"). The server still accepts only 1 minute to 7 days (168 hours) when
  saving an edit, so a stored value outside that range cannot be saved unchanged.
  If you change the duration, the rules in
  [Accepted durations](#accepted-durations) apply.

### Delete

1. In the worklog list, click the bin icon ("Delete worklog") on your worklog.
2. A confirmation titled "Delete worklog?" says, for example, "The worklog of 1h 30m
   on ABC-12 on Tue, 8 Dec 2026 will be deleted from Jira. This can't be undone."
3. Click **Delete** to confirm or **Cancel** to keep it.

The notification "Worklog deleted" appears and the totals update. If deleting fails,
a red box at the top of the worklog list explains why.

---

## Messages you may see

The app never shows raw Jira responses. It shows a title and a short explanation.
Where a box has **Show details**, it can show Jira's own words.

The title and text depend on what you were doing: loading the report, saving
(logging or editing), deleting, or searching issues in the issue picker.

### Permission

| When | Title | Text |
|---|---|---|
| Loading | "You don't have access to some of this data" | "Jira says you don't have permission to browse some of these projects or issues. Ask a Jira admin if you need access." |
| Saving | "You can't log time on this issue" | "Jira says you don't have permission. You need the 'Work on issues' permission in this project." |
| Deleting | "You can't delete this worklog" | "Jira says you don't have permission. You need the 'Delete own worklogs' permission in this project." |
| Searching | "You can't see these issues" | "Jira says you don't have permission to browse this project." |

What to do: ask a Jira admin for the project permission. Editing a worklog uses
Jira's "Edit own worklogs" permission, but the message still names "Work on issues".

If everyone gets a permission message when logging time right after the app was
updated, ask the site admin to check that the app update was approved (see
[Not verified](#not-verified-against-a-live-jira-site)). The app shows Jira's
"missing OAuth scope" answer as a permission message.

### Issue closed or not editable

Title "This issue can't be changed", text "The issue is in a status (for example
Closed) that doesn't allow logging time. Reopen it or choose another issue."

### Time tracking disabled

Title "Time tracking is turned off in Jira", text "A Jira admin needs to enable time
tracking before time can be logged."

The app recognises these two cases, and permission problems, from the wording of
Jira's error message. That wording was not checked on a live site, so you may see
"Jira rejected this worklog" with Jira's own text instead.

### Validation (Jira refused the values)

Title "Jira rejected this worklog" (when saving) or "Jira rejected the request"
(otherwise). The text is Jira's own message. In the log time dialog, Jira's
individual messages are shown as a list (headed by Jira's message or by
"Jira returned:"). Check the values and try again. Your input in the dialog is kept.

### Jira is busy

Title "Jira is busy right now". Jira asked the app to slow down. Texts:

- Loading: "Jira asked the app to slow down, so some data was not loaded. Wait a few
  seconds and retry."
- Saving: "Your time was not logged because Jira is limiting requests. Wait a few
  seconds and try again."
- Deleting: "The worklog was not deleted because Jira is limiting requests. Wait a
  few seconds and try again."
- Searching: "Search is paused because Jira is limiting requests. Wait a few seconds
  and try again."

What to do: wait a few seconds and click **Retry** (or save again).

### Took too long

Title "Jira took too long to answer". Texts:

- Loading: "Some data could not be loaded in time. Retry; if it keeps happening,
  choose a shorter date range."
- Saving: "Your change may not have been saved. Refresh the report to check before
  trying again."
- Deleting: "The worklog may not have been deleted. Refresh the report to check
  before trying again."
- Searching: "The search did not finish in time. Try again."

A similar case is titled "Some data couldn't be loaded" with "Loading took too long.
Try again, or choose a shorter date range." When saving or deleting it is titled
"The request didn't finish".

**Important when saving:** if the save may or may not have happened, click
**Refresh** first and check the worklog list. Saving again blindly can log the same
time twice.

### Session expired

Title "Session expired", text "Your Jira session has expired. Reload the page."
Reload the browser page (log in to Jira again if asked).

### Other messages

| Title | Text | What to do |
|---|---|---|
| "Connection problem" | "The connection was interrupted. Check your network and try again." (when saving or deleting: "...so your change may not have been saved. Check your network, refresh and try again.") | Check your network, click **Refresh**, try again. |
| "Something no longer exists" (loading), "Issue or worklog not found" (saving), "Worklog not found" (deleting), "Issue not found" (searching) | For example "It may already have been deleted. Refresh the report to see the current data." | Click **Refresh**. |
| "You can't edit this worklog" / "You can't delete this worklog" | "You can only edit or delete your own worklogs." | Ask the author to change it. |
| "Jira returned an error" | Jira's message, then "Retry in a moment." or "Try again in a moment." | Try again later. |
| "Something went wrong in the app" | "The app sent an invalid request. Reload the page; if it keeps happening, tell the app maintainers." | Reload; report it if it repeats. |
| "Data couldn't be loaded", "Your time wasn't saved", "The worklog wasn't deleted", "Search didn't work" | An unexpected error. | Try again; report it if it repeats. |

In the issue picker, a failed search shows "Couldn't search issues: " followed by the
title, for example "Couldn't search issues: Jira is busy right now".

---

## Save and reuse views

A saved view stores: the view (Timesheet or Report), the period, the filters and the
grouping. It does not store the duration format or the settings.

### Save

1. Set up the page the way you want.
2. Open **Saved views** > **Save current view…**.
3. Enter a **Name** (up to 60 characters), for example "Team hours this month".
   The dialog says what will be saved, for example "Saves Report · This month,
   filters and grouping. Relative periods such as “This month” stay relative."
4. Click **Save**. If a view with the same name exists (case does not matter), the
   dialog says "A view with this name exists and will be replaced." and the button
   reads **Replace**.

### Use

Open **Saved views** and click a name. Each entry shows a short description, for
example "Report · This month" or "Timesheet · 1 – 7 Dec 2026". The view that matches
the current page is marked as selected. If you have none, the menu shows "No saved
views yet".

**Relative periods stay relative.** A view saved with "This week", "Last week",
"This month" or "Last month" always opens that period as of today. A custom range
always opens the same fixed dates.

On a project page, opening a saved view keeps the page's project. A view saved on a
project page includes that project as a filter, so on the global page it shows only
that project.

### Delete

**Saved views** > **Manage saved views…** lists your views with a bin icon each.
Click the bin to delete a view at once (there is no confirmation). Click **Done** to
close.

### Where views are stored

Saved views, settings and the last-used page setup are stored in your **browser**
(localStorage), separately for each Jira account. This means:

- They are not shared with colleagues. To share a setup, tell people which filters to
  pick.
- They do not follow you to another browser or computer.
- Clearing the browser's site data deletes them. Some browsers (Safari in particular)
  may clear such data on their own.

**Last-used setup.** The app remembers your last view, period, filters and grouping
and restores them on your next visit. A relative period is restored relative to
today. The global page and the project pages share this memory, except that a project
page always shows its own project.

On a first visit the app opens the Timesheet for this week, grouped by user, with no
filters.

---

## Export to CSV

Open **Export** in the header. The menu group is titled "Download CSV". It has two
items:

- **Current view (CSV)**: "The timesheet grid as shown" or "The report table as
  shown".
  - Timesheet file: a column for the user or issue, a column for the sub-row, one
    column per day (as yyyy-mm-dd), and **Total**. It always includes all sub-rows
    (expanded or not), weekend days (even if hidden on screen) and people listed by
    "Show people with no time logged". The last line is the total.
  - Report file: the row levels, one column per column value, and **Total**.
  - Durations follow the duration format: with **1.5h** selected they are numbers in
    decimal hours (1.5); with **1h 30m** they are text ("1h 30m").
- **All worklogs (CSV)**: "One row per worklog, with comments". One row per worklog
  loaded for the current period and filters. Columns: Date, Start time (in your
  zone), Author, Issue key, Issue summary, Project, Issue type, Parent, Labels,
  Components, Hours (decimal), Duration (h m), Comment, Worklog ID. "All" means all
  worklogs in the current period and filters, not all of Jira.

File names look like `time-report_timesheet_2026-12-01_2026-12-31.csv`,
`time-report_report_...csv` or `time-report_worklogs_...csv`.

When export is not available:

- While data is loading, **Export** is greyed out with the tooltip "Export is
  available when loading has finished".
- When there are no worklogs, **Export** is greyed out.

**Incomplete data.** If some dates failed to load, the menu title reads
"Download CSV (incomplete: some dates failed to load)", and the file starts with a
line such as "Incomplete: data for 1 – 7 Dec 2026 could not be loaded, so it is
missing from this file and its totals." followed by an empty line. Retry the failed
dates first if you need complete numbers.

**Excel.** Files are UTF-8 with a byte order mark, so Excel shows names with accents
correctly. Values are separated by commas. If Excel puts everything in one column
(some regional settings expect semicolons), open the file with Excel's
**Data > From Text/CSV** and choose comma as the separator. Text that starts with
`=`, `+`, `-` or `@` gets a leading apostrophe so spreadsheets do not run it as a
formula.

---

## Settings

Click the gear icon in the header. A panel titled "Report settings" opens. Changes
apply at once; there is no Save button.

| Setting | Default | What it does |
|---|---|---|
| **Expected hours per working day** | 8 | The daily target for the Timesheet colours and expected totals. Any number from 0 to 24, decimals allowed (for example 7.5). The hint shows it as a duration, for example "= 7h 30m a day. Monday to Friday. Set 0 to turn off under/over highlighting." An invalid value shows "Enter a number of hours from 0 to 24." and is not used. |
| **Show people with no time logged** | On | In the Timesheet grouped by User, also lists people with no worklogs in the period. See [Check that everyone logged their hours](#check-that-everyone-logged-their-hours). |
| **Hide weekends** | Off | Hides Saturday and Sunday columns in the Timesheet. Weekend time still counts in totals. |

The panel ends with "Settings are saved in this browser. People with no time are
listed in the timesheet grouped by user."

The duration format switch in the toolbar (**1h 30m** / **1.5h**) is saved the same
way. Settings are stored per browser and per Jira account (see
[Where views are stored](#where-views-are-stored)).

The app follows Jira's light or dark theme automatically.

---

## What the app does not do

These are not part of release 1.0.0.

- No public holidays, leave or part-time schedules. Working days are Monday to
  Friday, and one target applies to everyone.
- No logging time for other people. You log, edit and delete only your own worklogs.
- No moving a worklog to another issue.
- No durations in days or weeks when logging (`1d`, `1w`).
- Saved views and settings are not shared between people or browsers.
- No live updates. Use **Refresh** to see time logged elsewhere.
- No timesheet approval, no billing or cost rates.

---

## Not verified against a live Jira site

Release 1.0.0 was tested with unit tests and with a mock backend in a normal browser.
The following were **not** checked on a real Jira Cloud site:

- Everything at runtime inside Jira: the menu placement of the global and project
  pages, loading real data, logging, editing and deleting real worklogs.
- Whether issue links open in a new browser tab inside Jira.
- Jira's exact error wording for time tracking disabled, non-editable (for example
  closed) issues and missing permissions. The app guesses the case from the wording,
  so you may see a more general message.
- Which time zone Jira uses to find issues by worklog date. The app searches one
  extra day on each side and then filters each worklog by its exact start time in
  your zone, so this should not change the numbers.
- Whether browser storage (saved views, settings, last-used setup) is kept inside
  Jira's app frame. Safari in particular may clear it.
- That the Atlaskit components display correctly under Forge's content security
  policy.
- How the app looks in Jira's dark mode.
- How Jira's issue search behaves in the issue picker (which issues it suggests).
- That Jira adjusts the remaining estimate as expected.
- After this release is deployed, the app needs new permissions (to write worklogs,
  and a content security policy change for the Atlaskit styles). A Jira site admin
  must approve the update (`forge install --upgrade`, or **Apps > Manage apps** in
  Jira). Until then, the site keeps running the previous version of the app, so users
  do not see these features. This is standard Forge behaviour for major versions.
