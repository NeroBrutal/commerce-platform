/**
 * Reads an assistant's answer: plain text with **bold**, lists, tables and links to the dashboard's own screens. It
 * builds a small tree that React shows, never HTML, so nothing in an answer can run or load anything. A link goes
 * only to a screen the person can open (or a record under it); any other link is shown as its words alone.
 */

export type Inline = { text: string; bold?: true; to?: string };
export type Block =
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'table'; head: Inline[][] | null; rows: Inline[][][] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_LINE = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*(:?-{2,}:?\s*)?\|?\s*$/;
/** An address inside the dashboard: letters, digits and dashes between slashes, nothing else. */
const OWN_PATH = /^(\/[A-Za-z0-9-]+)+$/;

export function readAnswer(text: string, screens: string[]): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  const inline = (line: string) => inlineOf(line, screens);
  for (let at = 0; at < lines.length;) {
    const line = lines[at]!;
    if (!line.trim() || /^\s*```/.test(line)) {
      at += 1;
      continue;
    }
    if (TABLE_ROW.test(line)) {
      const rows: string[] = [];
      while (at < lines.length && TABLE_ROW.test(lines[at]!)) rows.push(lines[at++]!);
      const headed = rows.length > 1 && TABLE_LINE.test(rows[1]!);
      const cells = rows.filter((row) => !TABLE_LINE.test(row)).map((row) => cellsOf(row).map(inline));
      blocks.push({ type: 'table', head: headed ? cells[0]! : null, rows: headed ? cells.slice(1) : cells });
      continue;
    }
    const item = BULLET.exec(line) ?? NUMBERED.exec(line);
    if (item) {
      const ordered = !BULLET.test(line);
      const items: Inline[][] = [];
      for (let match; at < lines.length && (match = (ordered ? NUMBERED : BULLET).exec(lines[at]!)); at += 1) {
        items.push(inline(match[1]!));
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const paragraph: Inline[][] = [];
    while (at < lines.length) {
      const next = lines[at]!;
      if (!next.trim() || TABLE_ROW.test(next) || BULLET.test(next) || NUMBERED.test(next) || /^\s*```/.test(next)) {
        break;
      }
      const heading = /^\s*#{1,6}\s+(.*)$/.exec(next);
      // A heading, which the assistant is asked not to write, is shown as a bold line.
      paragraph.push(heading ? inline(heading[1]!).map((part) => ({ ...part, bold: true as const })) : inline(next));
      at += 1;
    }
    blocks.push({ type: 'paragraph', lines: paragraph });
  }
  return blocks;
}

function cellsOf(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/** Bold and links in one line. Code marks are dropped and their words kept. */
function inlineOf(line: string, screens: string[]): Inline[] {
  const parts: Inline[] = [];
  const plain = (text: string, bold?: true) => {
    const words = text.replace(/`/g, '');
    if (words) parts.push({ text: words, ...(bold ? { bold } : {}) });
  };
  const linked = (label: string, path: string, bold?: true) => {
    const to = ownLink(path, screens);
    parts.push({ text: label.replace(/`/g, ''), ...(bold ? { bold } : {}), ...(to ? { to } : {}) });
  };
  const pattern = /\*\*(.+?)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    plain(line.slice(last, match.index));
    if (match[1] !== undefined) {
      const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/.exec(match[1]);
      if (link) linked(link[1]!, link[2]!, true);
      else plain(match[1].replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1'), true);
    } else linked(match[2]!, match[3]!);
    last = match.index + match[0].length;
  }
  plain(line.slice(last));
  return parts;
}

/** The address, when it is one of the screens or a record under one; nothing for any other link. */
export function ownLink(path: string, screens: string[]): string | undefined {
  if (!OWN_PATH.test(path)) return undefined;
  return screens.some((screen) => path === screen || path.startsWith(`${screen}/`)) ? path : undefined;
}

/**
 * Every value a proposed change sends, one line each (`title.en`, `price`, `status`), so the person sees exactly what
 * will be sent. Something empty, which clears a value, shows as a dash.
 */
export function fieldsOf(value: unknown, name = ''): [string, string][] {
  const empty = value === null || value === undefined || value === '';
  if (empty) return name ? [[name, EMPTY]] : [];
  if (Array.isArray(value)) {
    if (value.length === 0) return [[name, EMPTY]];
    const plain = value.every((each) => typeof each !== 'object' || each === null);
    return [[name, plain ? value.join(', ') : JSON.stringify(value)]];
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) return name ? [[name, EMPTY]] : [];
    return entries.flatMap(([key, each]) => fieldsOf(each, name ? `${name}.${key}` : key));
  }
  return [[name, String(value)]];
}
const EMPTY = '—';
