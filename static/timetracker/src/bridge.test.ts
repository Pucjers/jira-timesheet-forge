import { beforeEach, describe, expect, it, vi } from 'vitest';

const forge = vi.hoisted(() => ({
  invoke: vi.fn(),
  getContext: vi.fn(),
  enable: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@forge/bridge', () => ({
  invoke: forge.invoke,
  view: { getContext: forge.getContext, theme: { enable: forge.enable } },
  router: { open: forge.open },
}));

import { api, call, enableTheming, isMockMode, issueUrl, openIssue, resolveContext } from './bridge';
import { AppError } from './lib/errors';

beforeEach(() => {
  forge.invoke.mockReset();
  forge.getContext.mockReset();
  forge.enable.mockReset();
  forge.open.mockReset();
});

describe('bridge (real mode)', () => {
  it('is not in mock mode without a browser window', () => {
    expect(isMockMode()).toBe(false);
  });

  it('unwraps a successful envelope', async () => {
    forge.invoke.mockResolvedValue({ ok: true, data: { accountId: 'a', displayName: 'A', timeZone: 'UTC' } });
    await expect(api.getMyself()).resolves.toEqual({ accountId: 'a', displayName: 'A', timeZone: 'UTC' });
    expect(forge.invoke).toHaveBeenCalledWith('getMyself', {});
  });

  it('throws AppError from an error envelope', async () => {
    forge.invoke.mockResolvedValue({ ok: false, error: { code: 'NOT_OWN_WORKLOG', message: 'Not yours', retryable: false, status: 403 } });
    const err = await call('deleteWorklog', { issueKey: 'A-1', worklogId: '1' }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'NOT_OWN_WORKLOG', message: 'Not yours', status: 403 });
  });

  it('maps invoke() rejections with a timeout to INVOCATION_FAILED', async () => {
    forge.invoke.mockRejectedValue(new Error('Function invocation timed out'));
    const err = await api.getWorklogs({ issueKeys: ['A-1'], startedAfter: 0, startedBefore: 1 }).catch((e) => e);
    expect(err).toMatchObject({ code: 'INVOCATION_FAILED', retryable: true });
  });

  it('rejects responses that are not envelopes', async () => {
    forge.invoke.mockResolvedValue([1, 2]);
    await expect(api.getProjects()).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('resolves the page context', async () => {
    forge.getContext.mockResolvedValue({ siteUrl: 'https://acme.atlassian.net/', extension: { project: { key: 'WEB', name: 'Website' } } });
    await expect(resolveContext()).resolves.toEqual({
      isProjectPage: true,
      projectKey: 'WEB',
      projectName: 'Website',
      siteUrl: 'https://acme.atlassian.net',
    });
    forge.getContext.mockResolvedValue({ extension: {} });
    await expect(resolveContext()).resolves.toEqual({ isProjectPage: false });
  });

  it('enableTheming never throws', async () => {
    forge.enable.mockRejectedValue(new Error('nope'));
    await expect(enableTheming()).resolves.toBeUndefined();
    expect(forge.enable).toHaveBeenCalled();
  });

  it('opens issues through the router and builds URLs', async () => {
    openIssue('WEB-7');
    await vi.waitFor(() => expect(forge.open).toHaveBeenCalledWith('/browse/WEB-7'));
    expect(issueUrl('WEB-7')).toBe('/browse/WEB-7');
    expect(issueUrl('WEB-7', 'https://acme.atlassian.net')).toBe('https://acme.atlassian.net/browse/WEB-7');
    expect(issueUrl('WEB-7', 'https://acme.atlassian.net/')).toBe('https://acme.atlassian.net/browse/WEB-7');
  });
});
