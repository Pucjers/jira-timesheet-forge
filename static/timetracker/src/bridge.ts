/// <reference types="vite/client" />
// The only module that talks to Forge. Everything else calls `api.*`.
// In `vite dev` outside the Jira iframe, calls go to an in-memory mock backend
// (src/dev/mockBackend.ts) so the UI can be developed and checked in a normal
// browser. The mock is never included in production builds.
//
// @forge/bridge is loaded lazily: importing it outside the Jira iframe throws
// at module load ("Unable to establish a connection with the Custom UI bridge"),
// which would break mock mode and unit tests.
import { AppError, fromApiError, toAppError } from './lib/errors';
import type {
  AddWorklogPayload,
  DeleteWorklogPayload,
  DeleteWorklogResponse,
  GetWorklogsPayload,
  GetWorklogsResponse,
  IssuePick,
  Myself,
  PageContext,
  PickIssuesPayload,
  ProjectRef,
  ResolverMap,
  ResolverName,
  ResolverResult,
  SaveWorklogResponse,
  SearchIssuesPayload,
  SearchIssuesResponse,
  UpdateWorklogPayload,
  UserRef,
} from './types';

type ForgeBridge = typeof import('@forge/bridge');
type MockBackend = typeof import('./dev/mockBackend');

let forgePromise: Promise<ForgeBridge> | null = null;
function forge(): Promise<ForgeBridge> {
  if (!forgePromise) forgePromise = import('@forge/bridge');
  return forgePromise;
}

function searchParam(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

/**
 * True in `vite dev` when the page is not inside the Jira iframe, or when the
 * URL has ?mock=1. Always false in production builds.
 */
export function isMockMode(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  let topLevel = false;
  try {
    topLevel = window.self === window.top;
  } catch {
    topLevel = false;
  }
  return topLevel || searchParam('mock') === '1';
}

/** Loads the mock backend. The dynamic import sits inside the DEV branch so production builds drop it. */
async function mockBackend(): Promise<MockBackend> {
  if (import.meta.env.DEV) {
    return import('./dev/mockBackend');
  }
  throw new AppError('BAD_REQUEST', 'The mock backend is only available in development.');
}

function isEnvelope(v: unknown): v is ResolverResult<unknown> {
  return !!v && typeof v === 'object' && typeof (v as { ok?: unknown }).ok === 'boolean';
}

/** Invoke a resolver and unwrap its envelope. Throws AppError (see lib/errors.ts) on failure. */
export async function call<K extends ResolverName>(
  name: K,
  payload: ResolverMap[K]['payload'],
): Promise<ResolverMap[K]['response']> {
  let result: unknown;
  try {
    if (isMockMode()) {
      const mock = await mockBackend();
      result = await mock.mockInvoke(name, payload);
    } else {
      const { invoke } = await forge();
      result = await invoke<ResolverResult<ResolverMap[K]['response']>>(name, payload as unknown as Record<string, unknown>);
    }
  } catch (e) {
    throw toAppError(e);
  }
  if (!isEnvelope(result)) {
    throw new AppError('UNKNOWN', 'The app backend returned an unexpected response.');
  }
  if (result.ok) return result.data as ResolverMap[K]['response'];
  throw fromApiError(result.error);
}

export const api = {
  getMyself: (): Promise<Myself> => call('getMyself', {}),
  getProjects: (): Promise<ProjectRef[]> => call('getProjects', {}),
  getUsers: (): Promise<UserRef[]> => call('getUsers', {}),
  searchIssues: (p: SearchIssuesPayload): Promise<SearchIssuesResponse> => call('searchIssues', p),
  getWorklogs: (p: GetWorklogsPayload): Promise<GetWorklogsResponse> => call('getWorklogs', p),
  pickIssues: (p: PickIssuesPayload): Promise<IssuePick[]> => call('pickIssues', p),
  addWorklog: (p: AddWorklogPayload): Promise<SaveWorklogResponse> => call('addWorklog', p),
  updateWorklog: (p: UpdateWorklogPayload): Promise<SaveWorklogResponse> => call('updateWorklog', p),
  deleteWorklog: (p: DeleteWorklogPayload): Promise<DeleteWorklogResponse> => call('deleteWorklog', p),
};

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Global page vs project page (pre-filtered to that project), plus the site URL. */
export async function resolveContext(): Promise<PageContext> {
  if (isMockMode()) {
    const mock = await mockBackend();
    return mock.mockContext();
  }
  const { view } = await forge();
  const ctx = (await view.getContext()) as {
    siteUrl?: unknown;
    extension?: { project?: { key?: unknown; name?: unknown } };
  };
  const project = ctx?.extension?.project;
  const result: PageContext = { isProjectPage: false };
  if (project && typeof project.key === 'string' && project.key) {
    result.isProjectPage = true;
    result.projectKey = project.key;
    if (typeof project.name === 'string' && project.name) result.projectName = project.name;
  }
  if (typeof ctx?.siteUrl === 'string' && ctx.siteUrl) result.siteUrl = stripTrailingSlash(ctx.siteUrl);
  return result;
}

/** Turn on Jira light/dark theming (design tokens) for this iframe. Never throws. */
export async function enableTheming(): Promise<void> {
  try {
    if (isMockMode()) {
      if (import.meta.env.DEV) {
        const { setGlobalTheme } = await import('@atlaskit/tokens/set-global-theme');
        const dark = searchParam('theme') === 'dark';
        await setGlobalTheme({ colorMode: dark ? 'dark' : 'light', light: 'light', dark: 'dark', spacing: 'spacing', typography: 'typography' });
      }
      return;
    }
    const { view } = await forge();
    await view.theme.enable();
  } catch {
    // Theming is cosmetic; the app works with the default (light) styles.
  }
}

/** Open an issue in a new browser tab (router.open('/browse/KEY') in Forge; window.open in mock mode). */
export function openIssue(issueKey: string): void {
  if (isMockMode()) {
    void mockBackend()
      .then((m) => window.open(issueUrl(issueKey, m.mockContext().siteUrl), '_blank', 'noopener,noreferrer'))
      .catch(() => undefined);
    return;
  }
  void forge()
    .then(({ router }) => router.open(`/browse/${encodeURIComponent(issueKey)}`))
    .catch(() => undefined);
}

/** Absolute or site-relative URL of an issue, for href attributes. */
export function issueUrl(issueKey: string, siteUrl?: string): string {
  const path = `/browse/${encodeURIComponent(issueKey)}`;
  return siteUrl ? `${stripTrailingSlash(siteUrl)}${path}` : path;
}
