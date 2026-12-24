import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Reading a bank's CSV file: its text, its rows, which column holds what, and the statement lines in it. Every bank
 * writes these differently, so a person says once how this bank's files are read (the mapping), and it is kept for the
 * next file. Nothing here touches the database. See docs/banking.md.
 */

export const ENCODINGS = ['utf-8', 'windows-1256', 'windows-1252'] as const;
export const DELIMITERS = [',', ';', '\t', '|'] as const;
/** The order of a date's day, month and year: 31/12/2026, 12/31/2026, 2026-12-31. */
export const DATE_ORDERS = ['dmy', 'mdy', 'ymd'] as const;

/** The most a file may hold. A year of a busy account fits; more is split into months. */
export const MOST_BYTES = 2 * 1024 * 1024;
export const MOST_LINES = 5000;

const column = z.int().min(0).max(199);

export const mappingInput = z
  .object({
    encoding: z.enum(ENCODINGS).default('utf-8'),
    delimiter: z.enum(DELIMITERS).default(','),
    /** The row with the column names, counted from 0. Lines start on the row after it. */
    headerRow: z.int().min(0).max(50).default(0),
    date: column,
    dateOrder: z.enum(DATE_ORDERS).default('dmy'),
    /** The columns joined into the line's description. */
    description: z.array(column).min(1, 'Choose the description column').max(4),
    reference: column.nullable().default(null),
    /** One column with money in above zero and money out below it… */
    amount: column.nullable().default(null),
    /** …or a column for each. */
    moneyIn: column.nullable().default(null),
    moneyOut: column.nullable().default(null),
    /** The balance after each line, when the bank gives it. */
    balance: column.nullable().default(null),
    /** What separates whole numbers from the rest: 1,234.50 or 1.234,50. */
    decimal: z.enum(['.', ',']).default('.'),
  })
  .refine((mapping) => mapping.amount !== null || (mapping.moneyIn !== null && mapping.moneyOut !== null), {
    path: ['amount'],
    message: 'Choose the amount column, or the money in and money out columns',
  });
export type Mapping = z.output<typeof mappingInput>;

/** The column names of a file's heading row, to tell whether a kept mapping fits a new file. */
export function headingOf(rows: string[][], mapping: Pick<Mapping, 'headerRow'>): string[] {
  return (rows[mapping.headerRow] ?? []).map((name) => name.trim().toLowerCase());
}

/** The text of a file, in the encoding chosen. A byte order mark is dropped. */
export function decode(body: Uint8Array, encoding: Mapping['encoding']): string {
  const text = new TextDecoder(encoding).decode(body);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The encoding a file most likely has: UTF-8 when it reads as UTF-8, otherwise Arabic Windows for Arabic stores. */
export function guessEncoding(body: Uint8Array, arabic: boolean): Mapping['encoding'] {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(body);
    return 'utf-8';
  } catch {
    return arabic ? 'windows-1256' : 'windows-1252';
  }
}

/** The rows of a CSV text, with quoted cells ("a, b" and "say ""hi""") and line breaks inside quotes. */
export function rowsOf(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (char === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  // Rows with nothing in them are left out.
  return rows.filter((each) => each.some((value) => value !== ''));
}

/** The delimiter that splits the first rows most evenly into more than one column. */
export function guessDelimiter(text: string): Mapping['delimiter'] {
  const sample = text.split(/\r?\n/).filter(Boolean).slice(0, 30).join('\n');
  let best: Mapping['delimiter'] = ',';
  let bestScore = 0;
  for (const delimiter of DELIMITERS) {
    const counts = rowsOf(sample, delimiter).map((row) => row.length);
    if (counts.length === 0) continue;
    const common = mostCommon(counts);
    if (common < 2) continue;
    const score = counts.filter((count) => count === common).length * common;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

const mostCommon = (values: number[]) => {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
};

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/**
 * A day as YYYY-MM-DD, from what a bank wrote: 31/12/2026, 12-31-26, 2026.12.31, 31 Dec 2026, 31-DEC-2026, with or
 * without a time after it. Null when it is no real day.
 */
export function dayOf(value: string, order: Mapping['dateOrder']): string | null {
  const text = value.trim().replace(/[T\s]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm)?(Z|[+-]\d{2}:?\d{2})?$/i, '');
  const parts = text.split(/[/.\-\s,]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const named = parts.findIndex((part) => /^[a-z]{3,9}$/i.test(part));
  let year: number, month: number, dayNumber: number;
  if (named >= 0) {
    const name = parts[named]!.toLowerCase();
    month = MONTHS[name] ?? MONTHS[name.slice(0, 3)] ?? 0;
    const rest = parts.filter((_, i) => i !== named);
    if (named === 0) [dayNumber, year] = [Number(rest[0]), Number(rest[1])];
    else if (rest[0]!.length === 4) [year, dayNumber] = [Number(rest[0]), Number(rest[1])];
    else [dayNumber, year] = [Number(rest[0]), Number(rest[1])];
  } else {
    if (!parts.every((part) => /^\d{1,4}$/.test(part))) return null;
    const numbers = parts.map(Number) as [number, number, number];
    if (parts[0]!.length === 4) [year, month, dayNumber] = numbers;
    else if (order === 'mdy') [month, dayNumber, year] = numbers;
    else if (order === 'ymd') [year, month, dayNumber] = numbers;
    else [dayNumber, month, year] = numbers;
  }
  if (year < 100) year += 2000;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(dayNumber)) return null;
  const date = new Date(Date.UTC(year, month - 1, dayNumber));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== dayNumber)
    return null;
  if (year < 1900 || year > 2999) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * An amount in the currency's smallest unit, from what a bank wrote: 1,234.50, (12.00), 12.00-, -12, 1.234,50 with a
 * comma for decimals, AED 50, 50.00 DR (out) or CR (in). Null when there is nothing; NaN when it cannot be read.
 */
export function amountOf(value: string, decimal: Mapping['decimal'], digits: number): number | null {
  let text = value.trim();
  if (text === '' || text === '-' || text === '–') return null;
  let sign = 1;
  if (/\bdr\.?$/i.test(text)) {
    sign = -1;
    text = text.replace(/\bdr\.?$/i, '');
  } else text = text.replace(/\bcr\.?$/i, '');
  if (/^\(.*\)$/.test(text.trim())) {
    sign = -sign;
    text = text.trim().slice(1, -1);
  }
  text = text.replace(/[A-Za-z\u0600-\u06ff$€£¥₹\s\u00a0']/g, '');
  if (/^-|-$/.test(text)) {
    sign = -sign;
    text = text.replace(/^-|-$/g, '');
  }
  text = text.replace(/^\+/, '');
  const thousands = decimal === '.' ? ',' : '.';
  text = text.split(thousands).join('');
  if (decimal === ',') text = text.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(text)) return NaN;
  const [whole, part = ''] = text.split('.');
  if (part.length > digits) return NaN;
  const minor = Number(whole) * 10 ** digits + Number(part.padEnd(digits, '0') || '0');
  if (!Number.isSafeInteger(minor) || minor > 1e15) return NaN;
  return sign * minor;
}

export interface ReadLine {
  /** The row of the file it came from, counted from 1 as a spreadsheet shows it. */
  row: number;
  date: string;
  description: string;
  reference: string;
  amount: number;
  balance: number | null;
}

export interface Problem {
  row: number;
  message: string;
}

/**
 * The statement lines of a file's rows, read as the mapping says, oldest first, and the rows that could not be read.
 * Rows with neither a date nor an amount (headings again, blank rows) are passed over, and so are lines of nothing.
 */
export function readLines(rows: string[][], mapping: Mapping, digits: number) {
  const lines: ReadLine[] = [];
  const problems: Problem[] = [];
  const cell = (row: string[], index: number | null) => (index === null ? '' : (row[index] ?? ''));
  rows.forEach((row, index) => {
    if (index <= mapping.headerRow) return;
    const number = index + 1;
    const dateText = cell(row, mapping.date);
    let amount: number | null;
    if (mapping.amount !== null) amount = amountOf(cell(row, mapping.amount), mapping.decimal, digits);
    else {
      const moneyIn = amountOf(cell(row, mapping.moneyIn), mapping.decimal, digits);
      const moneyOut = amountOf(cell(row, mapping.moneyOut), mapping.decimal, digits);
      amount =
        moneyIn === null && moneyOut === null
          ? null
          : Number.isNaN(moneyIn) || Number.isNaN(moneyOut)
            ? NaN
            : Math.abs(moneyIn ?? 0) - Math.abs(moneyOut ?? 0);
    }
    const date = dayOf(dateText, mapping.dateOrder);
    if (!date && (amount === null || amount === 0)) return;
    if (!date) {
      problems.push({ row: number, message: `"${dateText.slice(0, 40)}" is not a date` });
      return;
    }
    // A dated row with nothing in its amount is shown, never dropped unseen: the columns may be the wrong ones.
    if (amount === null) {
      problems.push({ row: number, message: 'There is no amount' });
      return;
    }
    if (amount === 0) return;
    if (Number.isNaN(amount)) {
      problems.push({ row: number, message: 'The amount cannot be read' });
      return;
    }
    const balance = mapping.balance === null ? null : amountOf(cell(row, mapping.balance), mapping.decimal, digits);
    lines.push({
      row: number,
      date,
      description: mapping.description
        .map((each) => cell(row, each))
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .slice(0, 500),
      reference: cell(row, mapping.reference).slice(0, 100),
      amount,
      balance: balance === null || Number.isNaN(balance) ? null : balance,
    });
  });
  // Banks list newest first or oldest first; lines are kept oldest first.
  // Within a day the bank's own order is kept, read oldest first; a row out of place is put on its day.
  // A file is newest first when most of its rows go back in time from the one before.
  let back = 0;
  for (let i = 1; i < lines.length; i++) back += Math.sign(lines[i - 1]!.date.localeCompare(lines[i]!.date));
  if (back > 0) lines.reverse();
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { lines, problems };
}

/**
 * What tells a line apart from every other: the same line in a later file gets the same fingerprint, so it is not
 * imported twice. Two equal lines on one day (two coffees) are told apart by their count in the file.
 */
export function fingerprints(lines: Pick<ReadLine, 'date' | 'amount' | 'description' | 'reference'>[]) {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const key = [line.date, line.amount, line.description.toLowerCase().replace(/\s+/g, ' ').trim(), line.reference]
      .map(String)
      .join('|');
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return createHash('sha256').update(`${key}|${count}`).digest('hex');
  });
}

const WORDS = {
  date: /(transaction|txn|posting|value|book)?\s*date|تاريخ/i,
  description: /description|narration|narrative|details|particulars|remarks|memo|payee|البيان|الوصف|التفاصيل|ملاحظات/i,
  reference: /ref|cheque|check|chq|المرجع|رقم الشيك/i,
  moneyOut: /debit|withdraw|paid out|money out|\bout\b|مدين|سحب|مسحوبات/i,
  moneyIn: /credit|deposit|paid in|money in|\bin\b|دائن|إيداع|ايداع|إيداعات/i,
  amount: /amount|المبلغ|القيمة/i,
  balance: /balance|الرصيد/i,
};

/**
 * A first guess at how to read a file, from its column names and what is in them. The person checks it in the
 * preview, and changes what is wrong.
 */
export function guessMapping(text: string, encoding: Mapping['encoding'], country: string): Mapping {
  const delimiter = guessDelimiter(text);
  const rows = rowsOf(text, delimiter).slice(0, 60);
  const width = mostCommon(rows.map((row) => row.length));
  // The heading is the first full-width row with no date in it, followed by a row with a date.
  let headerRow = 0;
  for (let i = 0; i < Math.min(rows.length - 1, 30); i++) {
    const looksLikeDate = (row: string[]) => row.some((value) => dayOf(value, 'dmy') || dayOf(value, 'mdy'));
    if (rows[i]!.length >= width && !looksLikeDate(rows[i]!) && looksLikeDate(rows[i + 1]!)) {
      headerRow = i;
      break;
    }
  }
  const names = rows[headerRow] ?? [];
  const find = (pattern: RegExp, not: number[] = []) => {
    const index = names.findIndex((name, i) => pattern.test(name) && !not.includes(i));
    return index >= 0 ? index : null;
  };
  const body = rows.slice(headerRow + 1);
  const date =
    find(/transaction date|txn date|posting date|تاريخ العملية/i) ??
    find(WORDS.date) ??
    Math.max(
      0,
      names.findIndex((_, i) => body.some((row) => dayOf(row[i] ?? '', 'dmy'))),
    );
  const balance = find(WORDS.balance);
  const moneyOut = find(WORDS.moneyOut, [date, balance ?? -1]);
  const moneyIn = find(WORDS.moneyIn, [date, balance ?? -1, moneyOut ?? -1]);
  const split = moneyIn !== null && moneyOut !== null;
  // Without a name it knows, the first column of numbers holds the amount.
  const numeric = names.findIndex(
    (_, i) =>
      i !== date &&
      i !== balance &&
      body.length > 0 &&
      body.filter((row) => /^[\s(+-]*[\d.,\s]*\d[)-]?\s*$/.test(row[i] ?? '')).length >= body.length / 2,
  );
  const amount = split
    ? null
    : (find(WORDS.amount, [date, balance ?? -1]) ?? moneyIn ?? moneyOut ?? (numeric >= 0 ? numeric : null));
  const reference = find(WORDS.reference, [date]);
  const taken = [date, balance, moneyIn, moneyOut, amount, reference].filter((each) => each !== null);
  const description = find(WORDS.description, taken) ?? names.findIndex((_, i) => !taken.includes(i));
  // The date order: a first part above 12 is a day; a second part above 12 is a day after a month.
  const dates = body.map((row) => row[date] ?? '').filter(Boolean);
  const firsts = dates.map((value) => Number(value.split(/[/.\-\s]/)[0]));
  const seconds = dates.map((value) => Number(value.split(/[/.\-\s]/)[1]));
  const dateOrder: Mapping['dateOrder'] = firsts.some((value) => value > 31)
    ? 'ymd'
    : firsts.some((value) => value > 12)
      ? 'dmy'
      : seconds.some((value) => value > 12)
        ? 'mdy'
        : country === 'US'
          ? 'mdy'
          : 'dmy';
  const money = body.flatMap((row) => [amount, moneyIn, moneyOut].map((i) => (i === null ? '' : (row[i] ?? ''))));
  const decimal = money.some((value) => /\d\.\d{3},\d{1,3}\b|^\d+,\d{2}$/.test(value.trim())) ? ',' : '.';
  return {
    encoding,
    delimiter,
    headerRow,
    date,
    dateOrder,
    description: [Math.max(0, description)],
    reference,
    amount,
    moneyIn: split ? moneyIn : null,
    moneyOut: split ? moneyOut : null,
    balance,
    decimal,
  };
}
