import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { toCsv, toXlsx, zip, type Sheet } from '../../packages/core/src/files/spreadsheets.js';
import { timeKeys } from '../../packages/core/src/figures/periods.js';

const sheet: Sheet = {
  name: 'Sales: by day?',
  columns: [
    { label: 'Day', kind: 'date' },
    { label: 'Name', kind: 'text' },
    { label: 'Sales', kind: 'money', digits: 2 },
    { label: 'Change', kind: 'percent' },
    { label: 'Orders', kind: 'number' },
  ],
  rows: [
    ['2026-12-01', 'Tray, "large"', 123456, 0.25, 3],
    ['2026-12-02', '=HYPERLINK("x")', 5, null, 0],
    ['2026-12-03', 'صينية\nخشب', null, -0.5, 1],
  ],
  total: ['Total', null, 123461, null, 4],
};

/** The files in a zip, read from its local headers. */
function unzip(file: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  let at = 0;
  while (file.readUInt32LE(at) === 0x04034b50) {
    const size = file.readUInt32LE(at + 18);
    const nameLength = file.readUInt16LE(at + 26);
    const extra = file.readUInt16LE(at + 28);
    const name = file.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    files.set(name, inflateRawSync(file.subarray(start, start + size)).toString('utf8'));
    at = start + size;
  }
  return files;
}

describe('CSV', () => {
  it('quotes what needs it, keeps formulas as text, and writes money with its point', () => {
    const text = toCsv(sheet).toString('utf8');
    expect(text.startsWith('\uFEFFDay,Name,Sales,Change,Orders\r\n')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines[1]).toBe('2026-12-01,"Tray, ""large""",1234.56,25%,3');
    expect(lines[2]).toBe(`2026-12-02,"'=HYPERLINK(""x"")",0.05,,0`);
    expect(lines[3]).toBe('2026-12-03,"صينية\nخشب",,-50%,1');
    expect(lines[4]).toBe('Total,,1234.61,,4');
  });
});

describe('Excel', () => {
  it('writes a workbook that opens: every part there, cells as numbers, dates and text', () => {
    const files = unzip(toXlsx({ ...sheet, rightToLeft: true }));
    expect([...files.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    // A sheet's name cannot hold : or ?.
    expect(files.get('xl/workbook.xml')).toContain('name="Sales  by day "');
    const cells = files.get('xl/worksheets/sheet1.xml')!;
    expect(cells).toContain('rightToLeft="1"');
    // 1 December 2026, as spreadsheets count days.
    expect(cells).toContain('<c r="A2" s="7"><v>46357</v></c>');
    expect(cells).toContain('<c r="C2" s="3"><v>1234.56</v></c>');
    expect(cells).toContain('<c r="D2" s="6"><v>0.25</v></c>');
    expect(cells).toContain('Tray, &quot;large&quot;');
    expect(cells).toContain('صينية\nخشب');
    // The total in bold.
    expect(cells).toContain('<c r="C5" s="11"><v>1234.61</v></c>');
    expect(cells).not.toContain('r="B5"');
  });

  it('leaves out characters XML cannot hold', () => {
    const files = unzip(toXlsx({ name: 'x', columns: [{ label: 'a', kind: 'text' }], rows: [['bell\u0007']] }));
    expect(files.get('xl/worksheets/sheet1.xml')).toContain('>bell</t>');
  });

  it('zips with a directory that names every file', () => {
    const file = zip([
      ['a.txt', 'one'],
      ['b.txt', 'two'],
    ]);
    const end = file.length - 22;
    expect(file.readUInt32LE(end)).toBe(0x06054b50);
    expect(file.readUInt16LE(end + 10)).toBe(2);
    expect(unzip(file).get('b.txt')).toBe('two');
  });
});

describe('dates of a report', () => {
  const window = { from: new Date('2026-11-30T20:00:00Z'), to: new Date('2026-12-23T10:30:00Z'), zone: 'Asia/Dubai' };
  it('gives every day, every week by its Monday, and every month the period touches', () => {
    const days = timeKeys(window, 'day');
    expect([days[0], days.at(-1), days.length]).toEqual(['2026-12-01', '2026-12-23', 23]);
    // 1 December 2026 is a Tuesday: its week starts on Monday 30 November.
    expect(timeKeys(window, 'week')).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
    expect(timeKeys(window, 'month')).toEqual(['2026-12']);
    expect(timeKeys({ ...window, from: new Date('2026-10-15T00:00:00Z') }, 'month')).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
  });
  it('ends a finished period on its last day, not the start of the next', () => {
    const november = {
      from: new Date('2026-10-31T20:00:00Z'),
      to: new Date('2026-11-30T20:00:00Z'),
      zone: 'Asia/Dubai',
    };
    expect(timeKeys(november, 'day').at(-1)).toBe('2026-11-30');
  });
});
