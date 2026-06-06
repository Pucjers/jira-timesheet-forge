import { invoke, view } from '@forge/bridge';
import type { Myself, PageContext, PivotResult, ProjectRef, ReportQuery, UserRef } from './types';

export const api = {
  getMyself: () => invoke<Myself>('getMyself'),
  getProjects: () => invoke<ProjectRef[]>('getProjects'),
  getUsers: () => invoke<UserRef[]>('getUsers'),
  getReport: (q: ReportQuery) => invoke<PivotResult>('getReport', q),
};

// Detect whether we're rendered on the project page (scoped) or the global page.
export async function resolveContext(): Promise<PageContext> {
  try {
    const ctx: any = await view.getContext();
    const project = ctx?.extension?.project;
    if (project?.key) {
      return { isProjectPage: true, projectKey: project.key, projectName: project.name };
    }
  } catch {
    /* ignore; fall through to global */
  }
  return { isProjectPage: false };
}
