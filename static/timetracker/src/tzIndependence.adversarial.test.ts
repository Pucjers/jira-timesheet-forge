// Proves that results do not depend on the machine's time zone: the same
// computations are run with process.env.TZ switched to very different zones at
// runtime (Node re-reads TZ on assignment) and must give identical output.
// The whole suite can also be run in another zone: TEST_TZ=Pacific/Kiritimati npm test.
import { afterAll, describe, expect, it } from 'vitest';
import { WorklogCache } from './data/worklogCache';
import { mockInvoke, resetMockBackend, setMockLatency } from './dev/mockBackend';
import { addDays, eachDay, isoWeek, presetRange, shiftRange, weekStart } from './lib/dates';
import { parseDuration } from './lib/duration';
import { fetchWindow, planChunks, splitIntoChunks } from './lib/chunks';
import { buildPivot } from './lib/pivot';
import { buildTimesheet } from './lib/timesheet';
import {
  dayBoundsInZone,
  formatJiraStarted,
  parseJiraTimestamp,
  startedToDay,
  timeInZone,
  todayInZone,
  zonedToEpoch,
  zoneOffsetMinutes,
} from './lib/timezone';
import type { ResolverMap, ResolverName, Worklog } from './types';

const MACHINE_ZONES = ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'America/St_Johns', 'Australia/Lord_Howe', 'America/New_York', 'Europe/Kyiv', 'Pacific/Chatham'];
const VIEWER_ZONES = ['Europe/Kyiv', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'America/St_Johns', 'Australia/Lord_Howe'];
const original = process.env.TZ;

afterAll(() => {
  process.env.TZ = original;
});

function syncFingerprint(): string {
  const out: unknown[] = [];
  const now = Date.parse('2024-03-31T00:30:00Z');
  for (const zone of VIEWER_ZONES) {
    out.push(todayInZone(zone, now));
    for (const date of ['2024-03-10', '2024-03-31', '2024-04-07', '2024-10-06', '2024-10-27', '2024-11-03', '2024-12-31']) {
      for (const time of ['00:00', '00:30', '01:30', '02:00', '02:30', '03:30', '12:00', '23:30', '23:59']) {
        const started = formatJiraStarted(date, time, zone);
        const ms = parseJiraTimestamp(started);
        out.push(started, startedToDay(started, zone), timeInZone(ms, zone), zoneOffsetMinutes(ms, zone), zonedToEpoch(date, time, zone));
        out.push(startedToDay(new Date(ms).toISOString(), zone));
      }
      out.push(dayBoundsInZone(date, addDays(date, 6), zone));
      out.push(fetchWindow({ id: 'x', startDate: date, endDate: addDays(date, 6) }, zone));
    }
  }
  out.push(eachDay('2024-02-25', '2024-03-05'), isoWeek('2021-01-03'), weekStart('2024-03-31'));
  out.push(presetRange('lastMonth', '2024-03-31'), shiftRange({ startDate: '2024-01-01', endDate: '2024-01-31' }, 1));
  out.push(splitIntoChunks({ startDate: '2024-03-01', endDate: '2024-04-15' }), planChunks({ startDate: '2024-03-01', endDate: '2024-03-31' }, 'k', []));
  out.push(parseDuration('1h 1.5m'), parseDuration('1:30'));

  // Pivot and timesheet from worklogs whose days were derived in a viewer zone.
  const zone = 'Pacific/Kiritimati';
  const ws: Worklog[] = [];
  let n = 0;
  for (const date of eachDay('2024-03-25', '2024-04-07')) {
    for (const time of ['00:15', '09:00', '23:45']) {
      const started = new Date(parseJiraTimestamp(formatJiraStarted(date, time, zone))).toISOString().replace('Z', '+0000');
      const issue = { id: '1', key: `A-${n % 3}`, summary: 's', projectKey: 'A', projectName: 'A', statusName: 'Open', statusCategory: 'new', issueType: 'Task', parentKey: null, parentSummary: null, labels: [], components: [] };
      ws.push({ id: String(n++), issueKey: issue.key, authorAccountId: `u${n % 2}`, authorName: 'U', started, timeSpentSeconds: 60 * n, comment: '', day: startedToDay(started, zone), issue });
    }
  }
  out.push(buildPivot(ws, { rowsBy: 'person', subRowsBy: 'issue', colsBy: 'day' }, { range: { startDate: '2024-03-25', endDate: '2024-04-07' } }));
  out.push(buildPivot(ws, { rowsBy: 'week', subRowsBy: 'none', colsBy: 'month' }));
  out.push(buildTimesheet(ws, { range: { startDate: '2024-03-25', endDate: '2024-04-07' }, groupBy: 'person', today: todayInZone(zone, now) }));
  return JSON.stringify(out);
}

describe('no dependency on the machine time zone', () => {
  it('pure functions give identical results under every process TZ', () => {
    process.env.TZ = 'UTC';
    const baseline = syncFingerprint();
    for (const tz of MACHINE_ZONES) {
      process.env.TZ = tz;
      // Sanity: the machine zone really changed.
      if (tz === 'Pacific/Kiritimati') expect(new Date(Date.UTC(2024, 0, 1)).getTimezoneOffset()).toBe(-840);
      if (tz === 'Pacific/Pago_Pago') expect(new Date(Date.UTC(2024, 0, 1)).getTimezoneOffset()).toBe(660);
      expect(syncFingerprint(), `machine TZ ${tz}`).toBe(baseline);
    }
  });

  it('mock backend + cache load the same worklogs on the same days under every process TZ', async () => {
    setMockLatency(false);
    const fetcher = {
      searchIssues: (p: ResolverMap['searchIssues']['payload']) => unwrap('searchIssues', p),
      getWorklogs: (p: ResolverMap['getWorklogs']['payload']) => unwrap('getWorklogs', p),
    };
    const run = async () => {
      resetMockBackend();
      const me = await unwrap('getMyself', {});
      const today = todayInZone(me.timeZone);
      const cache = new WorklogCache(fetcher);
      const snap = await cache.load(
        { startDate: addDays(today, -20), endDate: today, projectKeys: [], accountIds: [], issueKeys: [], commentContains: '' },
        me.timeZone,
        () => undefined,
      );
      return JSON.stringify(snap.worklogs.map((w) => [w.id, w.day, w.timeSpentSeconds]));
    };
    process.env.TZ = 'UTC';
    const baseline = await run();
    expect(baseline.length).toBeGreaterThan(100);
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/St_Johns']) {
      process.env.TZ = tz;
      expect(await run(), `machine TZ ${tz}`).toBe(baseline);
    }
    process.env.TZ = original;
    setMockLatency(true);
  });
});

async function unwrap<K extends ResolverName>(name: K, payload: ResolverMap[K]['payload']): Promise<ResolverMap[K]['response']> {
  const r = await mockInvoke(name, payload);
  if (!r.ok) throw new Error(r.error.message);
  return r.data;
}
