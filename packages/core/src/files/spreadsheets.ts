/*
 * Tables as files people open in Excel, Numbers or Google Sheets: CSV, and Excel's own .xlsx. The .xlsx is written here
 * (a zip of a few XML files) rather than with a package, since a table of text, numbers, money and dates is all we need.
 */
import { crc32, deflateRawSync } from 'node:zlib';

export type CellKind = 'text' | 'number' | 'money' | 'percent' | 'date';

export interface SheetColumn {
  label: string;
  kind: CellKind;
  /** For money: digits after the point, such as 2 for AED and 3 for KWD. Money arrives in the smallest unit. */
  digits?: number;
}

/** A cell: text, a number (money in its smallest unit, a percent as a share), a date as "2026-12-01", or empty. */
export type SheetCell = string | number | null;

export interface Sheet {
  name: string;
  columns: SheetColumn[];
  rows: SheetCell[][];
  /** A last row in bold, such as the totals. */
  total?: SheetCell[];
  /** Right to left, for a sheet in Arabic. */
  rightToLeft?: boolean;
}

/** The most rows one file holds. */
export const MOST_ROWS = 50_000;

const major = (value: number, digits = 2) => value / 10 ** digits;

/** What a cell says in a CSV: money with its point, a percent as a percent. */
function csvValue(value: SheetCell, column: SheetColumn): string {
  if (value === null) return '';
  if (typeof value === 'number') {
    if (column.kind === 'money') return major(value, column.digits).toFixed(column.digits ?? 2);
    if (column.kind === 'percent') return `${Math.round(value * 1000) / 10}%`;
    return String(value);
  }
  // A text a spreadsheet would run as a formula is kept as text: someone could have typed "=HYPERLINK(…)" as a name.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A CSV with a byte-order mark, so Excel reads Arabic right, and Windows line ends. */
export function toCsv(sheet: Sheet): Buffer {
  const line = (cells: SheetCell[]) => cells.map((cell, index) => csvValue(cell, sheet.columns[index]!)).join(',');
  const lines = [
    line(sheet.columns.map((column) => column.label)),
    ...sheet.rows.map(line),
    ...(sheet.total ? [line(sheet.total)] : []),
  ];
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

const escape = (text: string) =>
  text
    // Characters XML cannot hold at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The column's letters: A, B, … Z, AA. */
const letters = (index: number): string =>
  index < 26 ? String.fromCharCode(65 + index) : letters(Math.floor(index / 26) - 1) + letters(index % 26);

/** Days since 30 December 1899, as spreadsheets count dates. */
const serial = (day: string) =>
  Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86_400_000 + 25569;

/** The styles, by place in styles.xml: plain, money with 0–3 digits, a whole number, percent, date; then bold ones. */
const STYLE = { text: 0, number: 5, percent: 6, date: 7 } as const;
const BOLD = 8;
const styleOf = (column: SheetColumn) =>
  column.kind === 'money' ? 1 + Math.min(3, Math.max(0, column.digits ?? 2)) : STYLE[column.kind];

function cellXml(value: SheetCell, column: SheetColumn, at: string, bold: boolean): string {
  if (value === null) return '';
  const style = styleOf(column) + (bold ? BOLD : 0);
  if (typeof value === 'number') {
    const shown = column.kind === 'money' ? major(value, column.digits) : value;
    return `<c r="${at}" s="${style}"><v>${shown}</v></c>`;
  }
  if (column.kind === 'date' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return `<c r="${at}" s="${style}"><v>${serial(value)}</v></c>`;
  }
  return `<c r="${at}" s="${bold ? BOLD : 0}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.0"/><numFmt numFmtId="166" formatCode="#,##0.00"/><numFmt numFmtId="167" formatCode="#,##0.000"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="16">${[0, 1]
  .map((font) =>
    [0, 164, 165, 166, 167, 3, 10, 14]
      .map(
        (format) =>
          `<xf numFmtId="${format}" fontId="${font}" fillId="0" borderId="0" applyNumberFormat="1"${font ? ' applyFont="1"' : ''}/>`,
      )
      .join(''),
  )
  .join('')}</cellXfs>
</styleSheet>`;

/** An Excel workbook of one sheet: a bold header row, frozen, columns as wide as their contents, and the total. */
export const toXlsx = (sheet: Sheet): Buffer => toWorkbook([sheet]);

/** One sheet's XML. */
function worksheetXml(sheet: Sheet): string {
  const all = [sheet.columns.map((column) => column.label), ...sheet.rows, ...(sheet.total ? [sheet.total] : [])];
  const widths = sheet.columns.map((column, index) =>
    Math.min(
      60,
      Math.max(
        8,
        ...all.map((row) => {
          const value = row[index];
          return value === null || value === undefined ? 0 : String(value).length + (column.kind === 'money' ? 4 : 2);
        }),
      ),
    ),
  );
  const rowXml = (cells: SheetCell[], at: number, bold: boolean) =>
    `<row r="${at}">${cells
      .map((cell, index) => cellXml(cell, sheet.columns[index]!, `${letters(index)}${at}`, bold))
      .join('')}</row>`;
  const header = `<row r="1">${sheet.columns
    .map(
      (column, index) =>
        `<c r="${letters(index)}1" s="${BOLD}" t="inlineStr"><is><t xml:space="preserve">${escape(column.label)}</t></is></c>`,
    )
    .join('')}</row>`;
  const body = sheet.rows.map((row, index) => rowXml(row, index + 2, false)).join('');
  const total = sheet.total ? rowXml(sheet.total, sheet.rows.length + 2, true) : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"${sheet.rightToLeft ? ' rightToLeft="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>
<sheetData>${header}${body}${total}</sheetData>
</worksheet>`;
}

/** An Excel workbook with a sheet for each table, in order, as `toXlsx` makes one. Sheet names are kept unique. */
export function toWorkbook(sheets: Sheet[]): Buffer {
  const taken = new Set<string>();
  // A sheet's name: at most 31 characters, none of these, and not one another sheet has.
  const names = sheets.map((sheet) => {
    const base = sheet.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, 27)} (${n})`;
    taken.add(name.toLowerCase());
    return escape(name);
  });
  const numbers = sheets.map((_, index) => index + 1);
  return zip([
    [
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${numbers
        .map(
          (n) =>
            `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join(
          '',
        )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${numbers
        .map((n, index) => `<sheet name="${names[index]}" sheetId="${n}" r:id="rId${n}"/>`)
        .join('')}</sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${numbers
        .map(
          (n) =>
            `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`,
        )
        .join(
          '',
        )}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    ['xl/styles.xml', STYLES],
    ...sheets.map((sheet, index): [string, string] => [`xl/worksheets/sheet${index + 1}.xml`, worksheetXml(sheet)]),
  ]);
}

/** A zip of files, each compressed. Enough of the format for a spreadsheet: no folders entries, no zip64. */
export function zip(files: [string, string | Buffer][]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    const packed = deflateRawSync(data);
    const fileName = Buffer.from(name, 'utf8');
    const check = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // names in UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(0, 10); // time and date: none
    local.writeUInt32LE(check, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    local.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(0, 12);
    entry.writeUInt32LE(check, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(fileName.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, fileName, packed);
    central.push(entry, fileName);
    offset += local.length + fileName.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
