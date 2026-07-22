import { describe, expect, it } from 'vitest';
import type { RawWorklog } from '../shared/contract';
import {
  filterWorklogs,
  isValidTimeZone,
  mapIssue,
  mapMyself,
  mapPicks,
  mapProject,
  mapUsers,
  mapWorklog,
  MAX_PICKS,
  stripHtmlTags,
} from './mapping';

describe('mapMyself / isValidTimeZone', () => {
  it('keeps a valid IANA zone and the locale', () => {
    expect(
      mapMyself({ accountId: 'a1', displayName: 'Ann', timeZone: 'Europe/Kyiv', locale: 'en_US', emailAddress: 'x' }),
    ).toEqual({ accountId: 'a1', displayName: 'Ann', timeZone: 'Europe/Kyiv', locale: 'en_US' });
  });

  it.each([undefined, '', 'Mars/Olympus', 42])('falls back to UTC for %s', (tz) => {
    expect(mapMyself({ accountId: 'a1', displayName: 'Ann', timeZone: tz }).timeZone).toBe('UTC');
  });

  it('omits a missing locale', () => {
    expect(mapMyself({ accountId: 'a1', displayName: 'Ann', timeZone: 'UTC' })).not.toHaveProperty('locale');
  });

  it('isValidTimeZone', () => {
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
  });
});

describe('mapProject / mapUsers', () => {
  it('maps a project including its id', () => {
    expect(mapProject({ id: '10000', key: 'ABC', name: 'Alpha', extra: 1 })).toEqual({ id: '10000', key: 'ABC', name: 'Alpha' });
  });

  it('keeps only active atlassian accounts', () => {
    expect(
      mapUsers([
        { accountId: '1', displayName: 'Ann', accountType: 'atlassian', active: true },
        { accountId: '2', displayName: 'Bot', accountType: 'app', active: true },
        { accountId: '3', displayName: 'Gone', accountType: 'atlassian', active: false },
        { accountId: '4', displayName: 'Customer', accountType: 'customer', active: true },
      ]),
    ).toEqual([{ accountId: '1', displayName: 'Ann' }]);
    expect(mapUsers(null)).toEqual([]);
  });
});

describe('mapIssue', () => {
  it('maps every field', () => {
    expect(
      mapIssue({
        id: '10010',
        key: 'ABC-7',
        fields: {
          summary: 'Fix login',
          project: { key: 'ABC', name: 'Alpha' },
          status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
          issuetype: { name: 'Bug' },
          parent: { key: 'ABC-1', fields: { summary: 'Auth epic' } },
          labels: ['backend', 'urgent'],
          components: [{ name: 'API' }, { name: 'Web' }],
        },
      }),
    ).toEqual({
      id: '10010',
      key: 'ABC-7',
      summary: 'Fix login',
      projectKey: 'ABC',
      projectName: 'Alpha',
      statusName: 'In Progress',
      statusCategory: 'indeterminate',
      issueType: 'Bug',
      parentKey: 'ABC-1',
      parentSummary: 'Auth epic',
      labels: ['backend', 'urgent'],
      components: ['API', 'Web'],
    });
  });

  it('uses safe defaults for missing fields', () => {
    expect(mapIssue({ id: '1', key: 'X-1' })).toEqual({
      id: '1',
      key: 'X-1',
      summary: '',
      projectKey: '',
      projectName: '',
      statusName: '',
      statusCategory: '',
      issueType: '',
      parentKey: null,
      parentSummary: null,
      labels: [],
      components: [],
    });
  });
});

describe('mapWorklog', () => {
  it('passes started through unchanged and extracts the comment text', () => {
    expect(
      mapWorklog(
        {
          id: '100',
          issueId: '10010',
          author: { accountId: 'a1', displayName: 'Ann' },
          started: '2024-03-05T23:30:00.000+0200',
          timeSpentSeconds: 5400,
          updated: '2024-03-06T08:00:00.000+0200',
          comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: '#release prep' }] }] },
        },
        'ABC-7',
      ),
    ).toEqual({
      id: '100',
      issueKey: 'ABC-7',
      authorAccountId: 'a1',
      authorName: 'Ann',
      started: '2024-03-05T23:30:00.000+0200',
      timeSpentSeconds: 5400,
      comment: '#release prep',
      updated: '2024-03-06T08:00:00.000+0200',
    });
  });

  it('handles a worklog without comment or author', () => {
    const w = mapWorklog({ id: '1', started: '2024-03-05T10:00:00.000+0000', timeSpentSeconds: 60 }, 'A-1');
    expect(w).toMatchObject({ authorAccountId: '', authorName: '', comment: '' });
    expect(w).not.toHaveProperty('updated');
  });
});

describe('filterWorklogs', () => {
  const w = (id: string, author: string, comment: string): RawWorklog => ({
    id,
    issueKey: 'A-1',
    authorAccountId: author,
    authorName: author,
    started: '2024-03-05T10:00:00.000+0000',
    timeSpentSeconds: 60,
    comment,
  });
  const all = [w('1', 'ann', 'Release PREP'), w('2', 'bob', 'meeting'), w('3', 'ann', '')];

  it('keeps everything without filters', () => {
    expect(filterWorklogs(all, undefined, undefined)).toHaveLength(3);
    expect(filterWorklogs(all, [], '   ')).toHaveLength(3);
  });

  it('filters by author', () => {
    expect(filterWorklogs(all, ['ann'], undefined).map((x) => x.id)).toEqual(['1', '3']);
  });

  it('filters by trimmed, case-insensitive comment substring', () => {
    expect(filterWorklogs(all, undefined, '  release prep ').map((x) => x.id)).toEqual(['1']);
  });

  it('combines both filters', () => {
    expect(filterWorklogs(all, ['bob'], 'release')).toEqual([]);
  });
});

describe('mapPicks / stripHtmlTags', () => {
  it('strips tags but keeps other angle brackets', () => {
    expect(stripHtmlTags('Fix <b>login</b> when a < b > c')).toBe('Fix login when a < b > c');
  });

  it('flattens sections, dedupes by key and strips HTML', () => {
    expect(
      mapPicks({
        sections: [
          { id: 'hs', issues: [{ key: 'ABC-1', summaryText: 'Fix <b>login</b>', summary: 'Fix <b>login</b>' }] },
          {
            id: 'cs',
            issues: [
              { key: 'ABC-1', summaryText: 'Fix login' },
              { key: 'ABC-2', summary: 'Use <em>summary</em> when summaryText is missing' },
            ],
          },
        ],
      }),
    ).toEqual([
      { key: 'ABC-1', summary: 'Fix login' },
      { key: 'ABC-2', summary: 'Use summary when summaryText is missing' },
    ]);
  });

  it(`returns at most ${MAX_PICKS} picks`, () => {
    const issues = Array.from({ length: 30 }, (_, i) => ({ key: `A-${i}`, summaryText: `S${i}` }));
    expect(mapPicks({ sections: [{ issues }] })).toHaveLength(MAX_PICKS);
  });

  it('tolerates malformed answers', () => {
    expect(mapPicks(undefined)).toEqual([]);
    expect(mapPicks({ sections: [{ issues: null }, null] })).toEqual([]);
  });
});
