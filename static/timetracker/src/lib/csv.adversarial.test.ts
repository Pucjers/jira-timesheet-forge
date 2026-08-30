// Adversarial tests for CSV export: formula injection, quoting, numbers vs
// strings, and the UTF-8 BOM in the downloaded file. Includes a tiny RFC 4180
// parser so round trips are checked, not just string snapshots.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csvFileName, downloadCsv, pivotToCsv, timesheetToCsv, toCsv, worklogsToCsv } from './csv';
import { buildPivot } from './pivot';
import { buildTimesheet } from './timesheet';
import { issue, wl } from './testing';

/** Minimal RFC 4180 parser (CRLF records, "" escapes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  let quoted = false;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (ch === '"') {
        quoted = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
      i++;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
      i++;
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 2;
    } else {
      if (ch === '"' || ch === '\n' || ch === '\r') throw new Error(`unquoted special character at ${i}`);
      cell += ch;
      i++;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

describe('toCsv', () => {
  it('neutralises every formula trigger in string cells, including inside quoted cells', () => {
    const triggers = ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', '=HYPERLINK("http://x","y")', '-2+3', '=cmd|\' /C calc\'!A0'];
    const text = toCsv([triggers]);
    const parsed = parseCsv(text)[0];
    expect(parsed).toHaveLength(triggers.length);
    parsed.forEach((cell, i) => {
      expect(cell, JSON.stringify(triggers[i])).toBe(`'${triggers[i]}`);
      expect(cell[0]).toBe("'");
    });
  });

  it('leaves harmless strings untouched and writes numbers as numbers', () => {
    const text = toCsv([['plain', 'a=b', ' x', "it's", 1.5, -2, 0, 1234567.89, NaN, Infinity]]);
    expect(text).toBe("plain,a=b, x,it's,1.5,-2,0,1234567.89,,");
  });

  it('a negative number is a number, but the string "-2" is neutralised', () => {
    expect(toCsv([[-2, '-2']])).toBe("-2,'-2");
  });

  it('quotes commas, quotes, CR and LF and round-trips through a strict parser', () => {
    const nasty = ['a,b', 'say "hi"', 'line1\nline2', 'line1\r\nline2', '"', '""', ',', '', 'Ünïcödé — 日本語', 'tab\tinside'];
    const text = toCsv([nasty, ['x', 'y']]);
    expect(parseCsv(text)).toEqual([nasty, ['x', 'y']]);
    expect(text.endsWith('\r\n')).toBe(false);
    expect(text.split('\r\n')[1]).toBeDefined();
  });

  it('records are separated by CRLF only', () => {
    expect(toCsv([['a'], ['b'], ['c']])).toBe('a\r\nb\r\nc');
    expect(toCsv([])).toBe('');
  });
});

describe('exports built from real results', () => {
  const evil = issue('ABC-1', { summary: '=IMPORTXML("http://evil")', labels: ['-x', 'a,b'], components: ['@c'] });
  const ws = [
    wl('2024-03-04', { id: '1', issue: evil, authorAccountId: 'u1', authorName: '+Mallory', comment: 'line1\nline2 "q"', timeSpentSeconds: 5400 }),
    wl('2024-03-05', { id: '2', issue: issue('ABC-2'), authorAccountId: 'u2', authorName: 'Bob', timeSpentSeconds: 900 }),
  ];

  it('worklog list: every string cell is safe, hours are numbers, comments survive', () => {
    const rows = worklogsToCsv(ws, () => '10:00');
    const text = toCsv(rows);
    const parsed = parseCsv(text);
    expect(parsed).toHaveLength(3);
    const first = parsed[1];
    expect(first[2]).toBe("'+Mallory");
    expect(first[4]).toBe(`'=IMPORTXML("http://evil")`);
    expect(first[8]).toBe("'-x, a,b");
    expect(first[9]).toBe("'@c");
    expect(first[10]).toBe('1.5');
    expect(first[11]).toBe('1h 30m');
    expect(first[12]).toBe('line1\nline2 "q"');
    expect(first[13]).toBe('1');
    expect(rows[1][10]).toBe(1.5);
    expect(typeof rows[2][10]).toBe('number');
    for (const row of parsed) for (const cell of row) expect(/^[=+\-@\t\r]/.test(cell), cell).toBe(false);
  });

  it('pivot and timesheet CSV totals equal the result totals, in both formats', () => {
    const pivot = buildPivot(ws, { rowsBy: 'person', subRowsBy: 'issue', colsBy: 'day' });
    const dec = pivotToCsv(pivot, 'decimal');
    expect(dec[dec.length - 1]).toEqual(['Total', '', 1.5, 0.25, 1.75]);
    const hm = pivotToCsv(pivot, 'hm');
    expect(hm[hm.length - 1]).toEqual(['Total', '', '1h 30m', '15m', '1h 45m']);
    for (const row of parseCsv(toCsv(hm))) for (const cell of row) expect(/^[=+\-@\t\r]/.test(cell), cell).toBe(false);

    const ts = buildTimesheet(ws, { range: { startDate: '2024-03-04', endDate: '2024-03-06' }, groupBy: 'person', today: '2024-03-06' });
    const tdec = timesheetToCsv(ts, 'decimal');
    expect(tdec[0]).toEqual(['User', 'Issue', '2024-03-04', '2024-03-05', '2024-03-06', 'Total']);
    expect(tdec[tdec.length - 1]).toEqual(['Total', '', 1.5, 0.25, 0, 1.75]);
    const mallory = parseCsv(toCsv(tdec)).find((r) => r[0] === "'+Mallory" && r[1] === '');
    expect(mallory).toBeDefined();
  });

  it('file names are safe', () => {
    expect(csvFileName('Pivot / by user', '2024-03-01', '2024-03-31')).toBe('time-report_pivot-by-user_2024-03-01_2024-03-31.csv');
    expect(csvFileName('../../etc', '', '')).toBe('time-report_etc_export_export.csv');
  });
});

describe('downloadCsv', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('downloads UTF-8 bytes that start with the BOM, followed by the CSV', async () => {
    let captured: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => {
      captured = b as Blob;
      return 'blob:test';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const anchor = { href: '', download: '', style: { display: '' }, click: vi.fn() };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    });

    downloadCsv('x.csv', [['Ünï', '=1'], [1.5, 'a,b']]);

    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe('x.csv');
    expect(captured).not.toBeNull();
    const blob = captured as unknown as Blob;
    expect(blob.type).toMatch(/^text\/csv/);
    expect(blob.type).toMatch(/charset=utf-8/i);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    expect(text).toBe(`﻿Ünï,'=1\r\n1.5,"a,b"`);
  });
});

describe('formula injection through other separators and leading whitespace', () => {
  it('quotes cells containing a semicolon so a ;-locale Excel keeps them in one cell', () => {
    expect(toCsv([['x;=HYPERLINK("http://evil")']])).toBe('"x;=HYPERLINK(""http://evil"")"');
    expect(toCsv([['a;=1+1']])).toBe('"a;=1+1"');
  });
  it('quotes cells containing a tab', () => {
    expect(toCsv([['a\t=1+1']])).toBe('"a\t=1+1"');
  });
  it('guards formulas that follow leading whitespace', () => {
    expect(toCsv([['  =1+1']])).toBe("'  =1+1");
    expect(toCsv([[' @SUM(A1)']])).toBe("' @SUM(A1)");
    expect(toCsv([['\n=1+1']])).toBe('"\'\n=1+1"');
  });
  it('leaves ordinary text and numbers alone', () => {
    expect(toCsv([['Code review', 1.5, -2]])).toBe('Code review,1.5,-2');
  });
});
