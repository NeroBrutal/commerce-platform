import { fileURLToPath } from 'node:url';
import bidiModule from 'bidi-js';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import type { StoreTx } from '../db/database.js';
import { STORE_LOGO, type MediaLibrary } from './media-library.js';

/**
 * What every PDF the platform makes is drawn with: the Noto fonts, Arabic set right to left with its letters joined, and
 * a page that measures from the start side, so one layout serves both directions. Reports (report-pdf.ts) and modules'
 * own documents, such as invoices, use it.
 */
const FONTS = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));
const FONT_FILES = {
  latin: 'NotoSans-Regular.ttf',
  'latin-bold': 'NotoSans-SemiBold.ttf',
  arabic: 'NotoSansArabic-Regular.ttf',
  'arabic-bold': 'NotoSansArabic-SemiBold.ttf',
} as const;

/** A4, standing up and lying down, in points. */
export const PORTRAIT: [number, number] = [595.28, 841.89];
export const LANDSCAPE: [number, number] = [841.89, 595.28];
export const MARGIN = 40;

// The dashboard's light colours, so a printed report looks like the screen.
export const INK = '#303030';
export const SOFT = '#616161';
export const LINE = '#e3e3e3';
export const LINE_STRONG = '#cccccc';
export const SERIES = '#257de0';
export const GOOD = '#047b5d';
export const BAD = '#c70a24';

// Text --------------------------------------------------------------------------------------------------------------

// The package is CommonJS: Node hands over the factory itself, where its types promise a module around it.
type BidiFactory = typeof bidiModule.default;
const loaded = bidiModule as unknown as BidiFactory | { default: BidiFactory };
const bidi = (typeof loaded === 'function' ? loaded : loaded.default)();
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u0870-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
/** Marks that steer the bidirectional algorithm: they have no shape of their own. */
const MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;

export type Font = keyof typeof FONT_FILES;
interface Piece {
  text: string;
  font: Font;
}

/**
 * A line as pieces in the order they are drawn, left to right. Runs of one direction are found and put in display
 * order (rule L2); inside a right-to-left run, Arabic is shaped and turned by the font, and anything else (brackets,
 * colons) is turned here, with brackets mirrored.
 */
export function piecesOf(text: string, rightToLeft: boolean, bold = false): Piece[] {
  if (text === '') return [];
  const { levels } = bidi.getEmbeddingLevels(text, rightToLeft ? 'rtl' : 'ltr');
  const runs: { text: string; level: number }[] = [];
  for (let index = 0; index < text.length; index++) {
    const last = runs.at(-1);
    if (last && last.level === levels[index]) last.text += text[index];
    else runs.push({ text: text[index]!, level: levels[index]! });
  }
  const highest = Math.max(...runs.map((run) => run.level));
  const lowestOdd = Math.min(...runs.map((run) => run.level).filter((level) => level % 2 === 1));
  for (let level = highest; Number.isFinite(lowestOdd) && level >= lowestOdd; level--) {
    for (let start = 0; start < runs.length;) {
      if (runs[start]!.level < level) {
        start++;
        continue;
      }
      let end = start;
      while (end < runs.length && runs[end]!.level >= level) end++;
      runs.splice(start, end - start, ...runs.slice(start, end).reverse());
      start = end;
    }
  }
  const latin: Font = bold ? 'latin-bold' : 'latin';
  const arabic: Font = bold ? 'arabic-bold' : 'arabic';
  const pieces: Piece[] = [];
  for (const run of runs) {
    if (run.level % 2 === 0) {
      pieces.push({ text: run.text, font: ARABIC.test(run.text) ? arabic : latin });
      continue;
    }
    const parts: Piece[] = [];
    for (const char of run.text) {
      const last = parts.at(-1);
      const font = ARABIC.test(char) || (char === ' ' && last?.font === arabic) ? arabic : latin;
      if (last && last.font === font) last.text += char;
      else parts.push({ text: char, font });
    }
    for (const part of parts.reverse()) {
      pieces.push(
        part.font === arabic
          ? part
          : {
              font: part.font,
              text: Array.from(part.text)
                .reverse()
                .map((char) => bidi.getMirroredCharacter(char) ?? char)
                .join(''),
            },
      );
    }
  }
  return pieces
    .map((piece) => ({ ...piece, text: piece.text.replace(MARKS, '') }))
    .filter((piece) => piece.text !== '');
}

type Align = 'start' | 'end' | 'center';
interface TextStyle {
  size: number;
  bold?: boolean;
  color?: string;
}

/** Draws on the pages in the report's direction: `x` counts from the start side, left in English, right in Arabic. */
export class PdfPage {
  readonly doc: PDFKit.PDFDocument;
  readonly rightToLeft: boolean;
  readonly width: number;
  readonly height: number;
  /** The width between the margins. */
  readonly inner: number;

  constructor(doc: PDFKit.PDFDocument, rightToLeft: boolean, size: [number, number]) {
    this.doc = doc;
    this.rightToLeft = rightToLeft;
    [this.width, this.height] = size;
    this.inner = this.width - 2 * MARGIN;
  }

  /** The left edge on the page of a box `width` wide that starts `x` from the start side of the margins. */
  left(x: number, width = 0) {
    return this.rightToLeft ? this.width - MARGIN - x - width : MARGIN + x;
  }

  measure(text: string, style: TextStyle) {
    let width = 0;
    for (const piece of piecesOf(text, this.rightToLeft, style.bold)) {
      this.doc.font(piece.font).fontSize(style.size);
      width += this.doc.widthOfString(piece.text, { features: [] });
    }
    return width;
  }

  /** The text, cut short with "…" when it is wider than `room`. */
  fit(text: string, room: number, style: TextStyle) {
    // A hair over is still a fit: widths added and taken away again are not exact.
    if (this.measure(text, style) <= room + 0.01) return text;
    const chars = Array.from(text);
    let low = 0;
    let high = chars.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.measure(`${chars.slice(0, middle).join('').trimEnd()}…`, style) <= room + 0.01) low = middle;
      else high = middle - 1;
    }
    return low === 0 ? '' : `${chars.slice(0, low).join('').trimEnd()}…`;
  }

  /** One line with its baseline at `y`, placed in the box from `x` (from the start side) `width` wide. */
  text(text: string, x: number, y: number, style: TextStyle & { align?: Align; width?: number }) {
    const width = style.width ?? 0;
    const room = style.width === undefined ? Infinity : width;
    const shown = room === Infinity ? text : this.fit(text, room, style);
    const pieces = piecesOf(shown, this.rightToLeft, style.bold);
    const sizes = pieces.map((piece) => {
      this.doc.font(piece.font).fontSize(style.size);
      return this.doc.widthOfString(piece.text, { features: [] });
    });
    const total = sizes.reduce((sum, each) => sum + each, 0);
    const box = this.left(x, width);
    const align = style.align ?? 'start';
    const atLeft = align === 'center' ? false : (align === 'start') !== this.rightToLeft;
    let at = align === 'center' ? box + (width - total) / 2 : atLeft ? box : box + width - total;
    this.doc.fillColor(style.color ?? INK);
    pieces.forEach((piece, index) => {
      this.doc.font(piece.font).fontSize(style.size);
      this.doc.text(piece.text, at, y, { lineBreak: false, features: [], baseline: 'alphabetic' });
      at += sizes[index]!;
    });
    return total;
  }

  /** A line from `x1` to `x2` (both from the start side) at `y`. */
  rule(x1: number, x2: number, y: number, color = LINE, width = 0.75) {
    this.doc.moveTo(this.left(x1), y).lineTo(this.left(x2), y).lineWidth(width).strokeColor(color).undash().stroke();
  }
}

/** A new PDF with the fonts in place, and the bytes once it is ended. */
export function startPdf(options: {
  size: [number, number];
  title: string;
  author: string;
  language: string;
  rightToLeft: boolean;
}) {
  const doc = new PDFDocument({
    size: options.size,
    margin: 0,
    bufferPages: true,
    info: { Title: options.title, Author: options.author },
    lang: options.language,
  });
  for (const [name, file] of Object.entries(FONT_FILES)) doc.registerFont(name, `${FONTS}${file}`);
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  return { doc, page: new PdfPage(doc, options.rightToLeft, options.size), done };
}

/** The store's logo as a PNG, with its size in pixels. */
export interface StoreLogo {
  png: Buffer;
  width: number;
  height: number;
}

/** The store's logo for a PDF, or undefined without one, or when its file cannot be read now. */
export async function storeLogo(library: MediaLibrary | undefined, tx: StoreTx): Promise<StoreLogo | undefined> {
  if (!library) return undefined;
  try {
    const file = await library.fileAt(tx, STORE_LOGO, 480);
    if (!file) return undefined;
    const { data, info } = await sharp(file.body).png().toBuffer({ resolveWithObject: true });
    return { png: data, width: info.width, height: info.height };
  } catch {
    // A store whose own storage is down still gets its document, with its name alone.
    return undefined;
  }
}
