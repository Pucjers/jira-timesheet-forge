// In-memory mock of every resolver, used only by `vite dev` outside the Jira
// iframe (see bridge.ts). It is loaded with a dynamic import inside an
// `import.meta.env.DEV` branch, so production builds never contain it.
//
// Data is generated from a fixed seed relative to "today" in Kyiv time, so the
// same day always shows the same data. URL switches:
//   ?mockFail=1   about 1 in 6 getWorklogs calls fail with RATE_LIMITED
//   ?project=KEY  pretend to be the project page of KEY
//   ?theme=dark   dark theme (handled in bridge.ts)
import { addDays, dayOfWeek, diffDays, eachDay, isValidIsoDate } from '../lib/dates';
import { formatJiraStarted, parseJiraTimestamp, startedToDay, todayInZone, zoneOffsetMinutes } from '../lib/timezone';
import type {
  AddWorklogPayload,
  ApiError,
  DeleteWorklogPayload,
  ErrorCode,
  GetWorklogsPayload,
  IssueMeta,
  IssuePick,
  Myself,
  PageContext,
  PickIssuesPayload,
  ProjectRef,
  RawWorklog,
  ResolverMap,
  ResolverName,
  ResolverResult,
  SearchIssuesPayload,
  UpdateWorklogPayload,
  UserRef,
} from '../types';

/** Unique marker used to verify that production bundles do not contain the mock. */
export const MOCK_BACKEND_MARKER = 'time-report-mock-backend-3f9a1c';

const VIEWER_ZONE = 'Europe/Kyiv';
const MOCK_SITE_URL = 'https://example.atlassian.net';
const SEARCH_PAGE_SIZE = 25;
const MAX_WORKLOG_KEYS = 25;

/** Project whose issues cannot be written by "me". */
const NO_PERMISSION_PROJECT = 'SEC';
/** Project where Jira answers as if time tracking were turned off. */
const NO_TIME_TRACKING_PROJECT = 'OPS';

// ---------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Seed data
// ---------------------------------------------------------------------------

interface MockUser extends UserRef {
  /** Where this person works; their worklogs are entered in this zone. */
  zone: string;
}

const ME: MockUser = { accountId: 'mock-user-me', displayName: 'Andrii Melnyk', zone: VIEWER_ZONE };

const USERS: MockUser[] = [
  ME,
  { accountId: 'mock-user-olena', displayName: 'Olena Bondar', zone: VIEWER_ZONE },
  { accountId: 'mock-user-mark', displayName: 'Mark Ellison', zone: 'America/New_York' },
  { accountId: 'mock-user-priya', displayName: 'Priya Raman', zone: 'Asia/Kolkata' },
  { accountId: 'mock-user-tomasz', displayName: 'Tomasz Wrona', zone: 'Europe/Warsaw' },
  { accountId: 'mock-user-sofia', displayName: 'Sofia Lindqvist', zone: 'Europe/Stockholm' },
  { accountId: 'mock-user-liam', displayName: "Liam O'Connor", zone: 'Europe/London' },
  { accountId: 'mock-user-chen', displayName: 'Chen Wei', zone: 'UTC' },
];

const PROJECTS: ProjectRef[] = [
  { id: '10001', key: 'WEB', name: 'Website' },
  { id: '10002', key: 'MOB', name: 'Mobile App' },
  { id: '10003', key: 'OPS', name: 'Operations' },
  { id: '10004', key: 'SEC', name: 'Security' },
];

const STATUSES: { name: string; category: string }[] = [
  { name: 'To Do', category: 'new' },
  { name: 'In Progress', category: 'indeterminate' },
  { name: 'In Review', category: 'indeterminate' },
  { name: 'Done', category: 'done' },
  { name: 'Closed', category: 'done' },
];

const LABELS = ['frontend', 'backend', 'urgent', 'tech-debt', 'customer', 'q4'];
const COMPONENTS: Record<string, string[]> = {
  WEB: ['Checkout', 'Search', 'CMS'],
  MOB: ['iOS', 'Android', 'Push'],
  OPS: ['Infrastructure', 'Monitoring'],
  SEC: ['Audit', 'Access control'],
};
const SUMMARY_WORDS = {
  verbs: ['Fix', 'Implement', 'Refactor', 'Investigate', 'Update', 'Document', 'Review', 'Migrate', 'Optimise', 'Test'],
  objects: [
    'login flow',
    'search results page',
    'payment retry logic',
    'push notification settings',
    'deployment pipeline',
    'error logging',
    'user profile screen',
    'database backups',
    'access review process',
    'image upload',
    'release checklist',
    'API rate limiting',
    'onboarding tour',
    'cache invalidation',
    'dark mode colours',
  ],
};
const COMMENTS = [
  '',
  '',
  'Code review',
  'Pairing session',
  'Investigated the root cause',
  'Wrote unit tests',
  'Sprint planning',
  'Fixed review comments',
  'Daily stand-up and follow-ups',
  'Deployed to staging',
  'Customer call, "urgent" follow-up',
  'Refined acceptance criteria, estimates',
];

interface Db {
  myself: Myself;
  users: MockUser[];
  projects: ProjectRef[];
  issues: IssueMeta[];
  issueByKey: Map<string, IssueMeta>;
  worklogs: Map<string, RawWorklog>;
  nextWorklogId: number;
}

function pick<T>(rnd: () => number, list: T[]): T {
  return list[Math.floor(rnd() * list.length)];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Render an instant with an arbitrary fixed offset, as Jira does ("…T21:30:00.000+0000"). */
function withOffset(epochMs: number, offsetMinutes: number): string {
  const local = new Date(epochMs + offsetMinutes * 60_000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const date = `${local.getUTCFullYear()}-${pad2(local.getUTCMonth() + 1)}-${pad2(local.getUTCDate())}`;
  const time = `${pad2(local.getUTCHours())}:${pad2(local.getUTCMinutes())}:${pad2(local.getUTCSeconds())}.000`;
  return `${date}T${time}${sign}${pad2(Math.floor(abs / 60))}${pad2(abs % 60)}`;
}

function buildIssues(rnd: () => number): IssueMeta[] {
  const issues: IssueMeta[] = [];
  let id = 20000;
  for (const project of PROJECTS) {
    const epics: IssueMeta[] = [];
    for (let n = 1; n <= 15; n++) {
      const key = `${project.key}-${n}`;
      const isEpic = n <= 2;
      const status = n === 3 || n === 9 ? STATUSES[4] : n <= 2 ? STATUSES[1] : pick(rnd, STATUSES.slice(0, 4));
      const parent = !isEpic && rnd() < 0.6 ? pick(rnd, epics) : null;
      const labels = rnd() < 0.35 ? [] : [...new Set([pick(rnd, LABELS), ...(rnd() < 0.3 ? [pick(rnd, LABELS)] : [])])];
      const components = rnd() < 0.4 ? [] : [pick(rnd, COMPONENTS[project.key])];
      const summary = isEpic
        ? `${project.name} ${n === 1 ? 'platform work' : 'maintenance'}`
        : `${pick(rnd, SUMMARY_WORDS.verbs)} ${pick(rnd, SUMMARY_WORDS.objects)}`;
      const issue: IssueMeta = {
        id: String(id++),
        key,
        summary,
        projectKey: project.key,
        projectName: project.name,
        statusName: status.name,
        statusCategory: status.category,
        issueType: isEpic ? 'Epic' : pick(rnd, ['Story', 'Task', 'Task', 'Bug']),
        parentKey: parent?.key ?? null,
        parentSummary: parent?.summary ?? null,
        labels,
        components,
      };
      if (isEpic) epics.push(issue);
      issues.push(issue);
    }
  }
  return issues;
}

function buildDb(): Db {
  const rnd = mulberry32(20261209);
  const issues = buildIssues(rnd);
  const issueByKey = new Map(issues.map((i) => [i.key, i]));
  const worklogs = new Map<string, RawWorklog>();
  let nextId = 100000;
  const today = todayInZone(VIEWER_ZONE);
  const workable = issues.filter((i) => i.issueType !== 'Epic');

  const add = (user: MockUser, issueKey: string, started: string, seconds: number, comment: string) => {
    const id = String(nextId++);
    worklogs.set(id, {
      id,
      issueKey,
      authorAccountId: user.accountId,
      authorName: user.displayName,
      started,
      timeSpentSeconds: seconds,
      comment,
      updated: started,
    });
  };

  // Each person mostly works on a handful of issues, which change every three weeks.
  const favourites = new Map<string, string[]>();
  const favouritesFor = (user: MockUser, day: string): string[] => {
    const period = Math.floor(diffDays(today, day) / 21);
    const k = `${user.accountId}|${period}`;
    let list = favourites.get(k);
    if (!list) {
      list = Array.from({ length: 5 }, () => pick(rnd, workable).key);
      favourites.set(k, list);
    }
    return list;
  };
  const offsetsByMode = [0, 120, -300];

  for (const user of USERS) {
    const vacationStart = addDays(today, -40 - Math.floor(rnd() * 50));
    const vacationEnd = addDays(vacationStart, user === ME ? 0 : Math.floor(rnd() * 5));
    for (const day of eachDay(addDays(today, -105), addDays(today, 14))) {
      const weekend = dayOfWeek(day) >= 5;
      const future = day > today;
      if (future && !(user === ME && rnd() < 0.15)) continue; // a few planned entries
      if (!weekend && day >= vacationStart && day <= vacationEnd && user !== ME) continue;
      if (!weekend && rnd() < 0.07) continue; // missing days
      if (weekend && rnd() > 0.04) continue; // rare weekend work

      let totalMinutes = weekend ? 60 + Math.floor(rnd() * 3) * 30 : 360 + Math.floor(rnd() * 7) * 30; // 6h–9h
      if (!weekend && rnd() < 0.08) totalMinutes += 90; // some long days
      const pieces = 1 + Math.floor(rnd() * 4);
      let minuteOfDay = 9 * 60 + Math.floor(rnd() * 4) * 15;
      for (let p = 0; p < pieces && totalMinutes > 0; p++) {
        const minutes = p === pieces - 1 ? totalMinutes : Math.max(15, Math.round((totalMinutes / (pieces - p)) / 15) * 15);
        const time = `${pad2(Math.floor(minuteOfDay / 60) % 24)}:${pad2(minuteOfDay % 60)}`;
        const local = formatJiraStarted(day, time, user.zone);
        const ms = parseJiraTimestamp(local);
        // Jira may return any offset; mix the author's own offset with fixed ones.
        const mode = rnd();
        const started = mode < 0.5 ? local : withOffset(ms, offsetsByMode[Math.floor(rnd() * offsetsByMode.length)]);
        add(user, pick(rnd, favouritesFor(user, day)), started, minutes * 60, pick(rnd, COMMENTS));
        minuteOfDay += minutes + 15 * Math.floor(rnd() * 3);
        totalMinutes -= minutes;
      }
    }
  }

  // Time-zone edge cases for "me" (viewer zone Europe/Kyiv):
  //  - 23:30 Kyiv time stored with a "+0000" offset: belongs to that Kyiv day.
  //  - 00:30 Kyiv time stored with "+0000": the UTC date is the previous day,
  //    so slicing the first ten characters would put it on the wrong day.
  const edgeDay = (() => {
    let d = addDays(today, -2);
    while (dayOfWeek(d) >= 5) d = addDays(d, -1);
    return d;
  })();
  const lateMs = parseJiraTimestamp(formatJiraStarted(edgeDay, '23:30', VIEWER_ZONE));
  add(ME, workable[0].key, withOffset(lateMs, 0), 1800, 'Late hotfix (stored in UTC)');
  const earlyMs = parseJiraTimestamp(formatJiraStarted(edgeDay, '00:30', VIEWER_ZONE));
  add(ME, workable[1].key, withOffset(earlyMs, 0), 1800, 'Night deploy check (stored in UTC)');

  return {
    myself: { accountId: ME.accountId, displayName: ME.displayName, timeZone: VIEWER_ZONE, locale: 'en_US' },
    users: USERS,
    projects: PROJECTS,
    issues,
    issueByKey,
    worklogs,
    nextWorklogId: nextId,
  };
}

let db: Db | null = null;
function getDb(): Db {
  if (!db) {
    db = buildDb();
    console.info(`[${MOCK_BACKEND_MARKER}] Mock backend active: ${db.issues.length} issues, ${db.worklogs.size} worklogs.`);
  }
  return db;
}

/** Recreate the data set (tests). */
export function resetMockBackend(): void {
  db = null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

class MockFailure extends Error {
  constructor(readonly apiError: ApiError) {
    super(apiError.message);
  }
}

function fail(code: ErrorCode, message: string, opts?: { retryable?: boolean; status?: number; details?: string[] }): never {
  throw new MockFailure({ code, message, retryable: opts?.retryable ?? false, status: opts?.status, details: opts?.details });
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function urlFlag(name: string): string | null {
  try {
    return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

let latencyEnabled = true;
/** Turn the simulated network delay off (tests). */
export function setMockLatency(enabled: boolean): void {
  latencyEnabled = enabled;
}

function compareKeys(a: string, b: string): number {
  const [pa, na] = a.split('-');
  const [pb, nb] = b.split('-');
  return pa === pb ? Number(na) - Number(nb) : pa < pb ? -1 : 1;
}

function requireIssue(key: string): IssueMeta {
  const issue = getDb().issueByKey.get(String(key ?? '').toUpperCase());
  if (!issue) fail('NOT_FOUND', `Issue ${key} does not exist or you do not have permission to see it.`, { status: 404 });
  return issue;
}

function checkWritable(issue: IssueMeta): void {
  if (issue.projectKey === NO_PERMISSION_PROJECT) {
    fail('PERMISSION_DENIED', `You do not have permission to log work on ${issue.key}.`, { status: 403 });
  }
  if (issue.projectKey === NO_TIME_TRACKING_PROJECT) {
    fail('TIME_TRACKING_DISABLED', 'Time tracking is disabled on this Jira site.', { status: 400 });
  }
  if (issue.statusName === 'Closed') {
    fail('ISSUE_NOT_EDITABLE', `${issue.key} is closed, so its worklogs cannot be changed.`, { status: 400 });
  }
}

function validateWorklogFields(p: AddWorklogPayload, maxSeconds = 24 * 3600): void {
  const details: string[] = [];
  if (Number.isNaN(parseJiraTimestamp(p.started))) details.push('The start date/time is not valid.');
  if (!Number.isInteger(p.timeSpentSeconds) || p.timeSpentSeconds < 60) details.push('Time spent must be at least 1 minute.');
  if (p.timeSpentSeconds > maxSeconds) details.push(`Time spent cannot exceed ${maxSeconds / 3600} hours in one worklog.`);
  if (details.length) fail('VALIDATION', 'Jira rejected the worklog.', { status: 400, details });
}

function requireOwnWorklog(issueKey: string, worklogId: string): RawWorklog {
  const w = getDb().worklogs.get(String(worklogId));
  if (!w || w.issueKey !== String(issueKey).toUpperCase()) {
    fail('NOT_FOUND', `Worklog ${worklogId} was not found on ${issueKey}.`, { status: 404 });
  }
  if (w.authorAccountId !== ME.accountId) {
    fail('NOT_OWN_WORKLOG', `This worklog was logged by ${w.authorName}. You can only change your own worklogs.`);
  }
  return w;
}

// ---------------------------------------------------------------------------
// Resolvers
// ---------------------------------------------------------------------------

type Handlers = { [K in ResolverName]: (p: ResolverMap[K]['payload']) => ResolverMap[K]['response'] };

const handlers: Handlers = {
  getMyself: () => clone(getDb().myself),
  getProjects: () => clone(getDb().projects),
  getUsers: () => getDb().users.map((u) => ({ accountId: u.accountId, displayName: u.displayName })),

  searchIssues: (p: SearchIssuesPayload) => {
    if (!isValidIsoDate(p?.startDate) || !isValidIsoDate(p?.endDate) || p.endDate < p.startDate) {
      fail('BAD_REQUEST', 'startDate and endDate must be valid dates (yyyy-mm-dd) in order.');
    }
    const d = getDb();
    const projects = new Set((p.projectKeys ?? []).map((k) => k.toUpperCase()));
    const authors = new Set(p.accountIds ?? []);
    const keys = new Set((p.issueKeys ?? []).map((k) => k.toUpperCase()));
    const matching = new Set<string>();
    for (const w of d.worklogs.values()) {
      if (authors.size && !authors.has(w.authorAccountId)) continue;
      if (keys.size && !keys.has(w.issueKey)) continue;
      const issue = d.issueByKey.get(w.issueKey);
      if (!issue || (projects.size && !projects.has(issue.projectKey))) continue;
      const day = startedToDay(w.started, VIEWER_ZONE); // JQL worklogDate uses the user's zone
      if (day < p.startDate || day > p.endDate) continue;
      matching.add(w.issueKey);
    }
    const sorted = [...matching].sort(compareKeys);
    const offset = p.nextPageToken ? Number(p.nextPageToken) || 0 : 0;
    const page = sorted.slice(offset, offset + SEARCH_PAGE_SIZE).map((k) => clone(d.issueByKey.get(k)!));
    const next = offset + SEARCH_PAGE_SIZE < sorted.length ? String(offset + SEARCH_PAGE_SIZE) : null;
    return { issues: page, nextPageToken: next };
  },

  getWorklogs: (p: GetWorklogsPayload) => {
    if (!Array.isArray(p?.issueKeys) || p.issueKeys.length === 0 || p.issueKeys.length > MAX_WORKLOG_KEYS) {
      fail('BAD_REQUEST', `issueKeys must contain between 1 and ${MAX_WORKLOG_KEYS} keys.`);
    }
    if (!Number.isFinite(p.startedAfter) || !Number.isFinite(p.startedBefore)) {
      fail('BAD_REQUEST', 'startedAfter and startedBefore must be epoch milliseconds.');
    }
    if (urlFlag('mockFail') === '1' && Math.random() < 1 / 6) {
      fail('RATE_LIMITED', 'Jira is receiving too many requests. Try again in a moment.', { retryable: true, status: 429 });
    }
    const keys = new Set(p.issueKeys.map((k) => k.toUpperCase()));
    const authors = new Set(p.accountIds ?? []);
    const needle = (p.commentContains ?? '').trim().toLowerCase();
    const out: RawWorklog[] = [];
    for (const w of getDb().worklogs.values()) {
      if (!keys.has(w.issueKey)) continue;
      const ms = parseJiraTimestamp(w.started);
      if (ms < p.startedAfter || ms > p.startedBefore) continue;
      if (authors.size && !authors.has(w.authorAccountId)) continue;
      if (needle && !w.comment.toLowerCase().includes(needle)) continue;
      out.push(clone(w));
    }
    return { worklogs: out };
  },

  pickIssues: (p: PickIssuesPayload) => {
    const d = getDb();
    const q = (p?.query ?? '').trim().toLowerCase();
    const projects = new Set((p?.projectKeys ?? []).map((k) => k.toUpperCase()));
    let candidates = d.issues.filter((i) => !projects.size || projects.has(i.projectKey));
    if (!q) {
      // Recently used by me, newest first.
      const recent: string[] = [];
      const mine = [...d.worklogs.values()]
        .filter((w) => w.authorAccountId === ME.accountId)
        .sort((a, b) => parseJiraTimestamp(b.started) - parseJiraTimestamp(a.started));
      for (const w of mine) if (!recent.includes(w.issueKey)) recent.push(w.issueKey);
      candidates = recent.map((k) => d.issueByKey.get(k)!).filter((i) => !projects.size || projects.has(i.projectKey));
    } else {
      candidates = candidates
        .filter((i) => i.key.toLowerCase().startsWith(q) || i.key.toLowerCase() === q || i.summary.toLowerCase().includes(q))
        .sort((a, b) => {
          const ea = a.key.toLowerCase() === q ? 0 : 1;
          const eb = b.key.toLowerCase() === q ? 0 : 1;
          return ea - eb || compareKeys(a.key, b.key);
        });
    }
    return candidates.slice(0, 20).map((i): IssuePick => ({ key: i.key, summary: i.summary }));
  },

  addWorklog: (p: AddWorklogPayload) => {
    const issue = requireIssue(p?.issueKey);
    checkWritable(issue);
    validateWorklogFields(p);
    const d = getDb();
    const id = String(d.nextWorklogId++);
    const now = withOffset(Date.now(), zoneOffsetMinutes(Date.now(), VIEWER_ZONE));
    const w: RawWorklog = {
      id,
      issueKey: issue.key,
      authorAccountId: ME.accountId,
      authorName: ME.displayName,
      started: p.started,
      timeSpentSeconds: p.timeSpentSeconds,
      comment: (p.comment ?? '').trim(),
      updated: now,
    };
    d.worklogs.set(id, w);
    return { worklog: clone(w), issue: clone(issue) };
  },

  updateWorklog: (p: UpdateWorklogPayload) => {
    const issue = requireIssue(p?.issueKey);
    const existing = requireOwnWorklog(issue.key, p.worklogId);
    checkWritable(issue);
    validateWorklogFields(p, 7 * 24 * 3600);
    const updated: RawWorklog = {
      ...existing,
      started: p.started,
      timeSpentSeconds: p.timeSpentSeconds,
      // Absent comment = keep the existing one (same as the real backend).
      comment: p.comment === undefined ? existing.comment : p.comment.trim(),
      updated: withOffset(Date.now(), zoneOffsetMinutes(Date.now(), VIEWER_ZONE)),
    };
    getDb().worklogs.set(existing.id, updated);
    return { worklog: clone(updated), issue: clone(issue) };
  },

  deleteWorklog: (p: DeleteWorklogPayload) => {
    const issue = requireIssue(p?.issueKey);
    const existing = requireOwnWorklog(issue.key, p.worklogId);
    checkWritable(issue);
    getDb().worklogs.delete(existing.id);
    return { worklogId: existing.id, issueKey: issue.key };
  },
};

/** Run a resolver with the same envelope semantics as the real backend (never throws). */
export async function mockInvoke<K extends ResolverName>(
  name: K,
  payload: ResolverMap[K]['payload'],
): Promise<ResolverResult<ResolverMap[K]['response']>> {
  if (latencyEnabled) await sleep(150 + Math.random() * 450);
  const handler = handlers[name] as ((p: ResolverMap[K]['payload']) => ResolverMap[K]['response']) | undefined;
  if (!handler) {
    return { ok: false, error: { code: 'BAD_REQUEST', message: `Unknown resolver "${String(name)}".`, retryable: false } };
  }
  try {
    return { ok: true, data: handler(payload) };
  } catch (e) {
    if (e instanceof MockFailure) return { ok: false, error: e.apiError };
    return {
      ok: false,
      error: { code: 'UNKNOWN', message: e instanceof Error ? e.message : 'Unexpected error in the mock backend.', retryable: false },
    };
  }
}

/** Page context in mock mode: global page, or ?project=KEY for a project page. */
export function mockContext(): PageContext {
  const key = urlFlag('project')?.toUpperCase();
  const project = key ? PROJECTS.find((p) => p.key === key) : undefined;
  if (project) return { isProjectPage: true, projectKey: project.key, projectName: project.name, siteUrl: MOCK_SITE_URL };
  return { isProjectPage: false, siteUrl: MOCK_SITE_URL };
}
