import {
  BAD,
  GOOD,
  INK,
  LANDSCAPE,
  LINE,
  LINE_STRONG,
  MARGIN,
  PORTRAIT,
  SERIES,
  SOFT,
  startPdf,
  type StoreLogo,
  PdfPage as Page,
} from '../files/pdf.js';
import { changeOf, daysOf, localeOf, said, valueOf, type Language } from './report-format.js';
import type { ReportAnswer } from './reports.js';

export { piecesOf } from '../files/pdf.js';

/**
 * A report as a PDF, made on the server: the store and the report at the top, a chart of the first number, the table
 * with its total, and page numbers. Arabic is set right to left with its letters joined: each line is split into runs
 * by the Unicode bidirectional algorithm, and each run is drawn in the font that has its letters. See docs/reports.md.
 */
export interface ReportPdfInput {
  answer: ReportAnswer;
  language: Language;
  /** The numbers to show, by id; empty for all. */
  show: string[];
  store: { name: string; logo?: StoreLogo | undefined };
  /** The filters used, already in words, such as "Country: United Arab Emirates, Oman". */
  filters: string[];
  madeAt: Date;
}

type Text = Record<Language, string>;

const FOOTER = 28;

/** The most bars in a chart of things other than dates, like the screen. */
const MOST_BARS = 12;
const ROW = 17;

const words = {
  by: { en: 'by', ar: 'حسب' },
  vs: { en: 'against', ar: 'مقابل' },
  change: { en: 'Change', ar: 'التغير' },
  now: { en: 'This period', ar: 'هذه الفترة' },
  earlier: { en: 'Earlier period', ar: 'الفترة السابقة' },
  nothing: { en: 'Nothing in this period.', ar: 'لا شيء في هذه الفترة.' },
  top: { en: 'Biggest {count} by {measure}', ar: 'أكبر {count} حسب {measure}' },
  more: { en: '{count} more rows are not shown.', ar: '{count} صفوف أخرى غير معروضة.' },
  page: { en: 'Page {n} of {total}', ar: 'صفحة {n} من {total}' },
  made: { en: 'Made {when}', ar: 'أُعدّ في {when}' },
} satisfies Record<string, Text>;

// Numbers -----------------------------------------------------------------------------------------------------------

/** Round steps for an axis from zero to at least `top`: 1, 2, 2.5 or 5 times a power of ten. */
function ticksOf(top: number, count = 4): number[] {
  if (!(top > 0)) return [0, 1];
  const rough = top / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((each) => each * power).find((each) => each >= rough) ?? 10 * power;
  const ticks = [];
  for (let value = 0; value < top + step / 2; value += step) ticks.push(value);
  if (ticks.at(-1)! < top) ticks.push(ticks.at(-1)! + step);
  return ticks;
}

/** An axis label: short, without the currency, like the screen's ("12K"). */
function shortOf(value: number, measure: string, currency: string, language: Language) {
  if (measure === 'percent') return new Intl.NumberFormat(localeOf(language), { style: 'percent' }).format(value);
  const digits =
    measure === 'money'
      ? (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2)
      : 0;
  return new Intl.NumberFormat(localeOf(language), { notation: 'compact', maximumFractionDigits: 1 }).format(
    value / 10 ** digits,
  );
}

/** A row's date key ("2026-12-01", or "2026-12" by month) as people read it. */
function dateOf(key: string, unit: string | undefined, language: Language, short = false) {
  const [year, month, day] = key.split('-').map(Number);
  const at = new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
  const options: Intl.DateTimeFormatOptions =
    unit === 'month'
      ? { month: 'short', year: short ? '2-digit' : 'numeric', timeZone: 'UTC' }
      : { day: 'numeric', month: 'short', ...(short ? {} : { year: 'numeric' }), timeZone: 'UTC' };
  return new Intl.DateTimeFormat(localeOf(language), options).format(at);
}

const fill = (template: Text, language: Language, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`{${key}}`, String(value)),
    said(template, language),
  );

// The document ------------------------------------------------------------------------------------------------------

export async function reportPdf(input: ReportPdfInput): Promise<Buffer> {
  const { answer, language } = input;
  const rightToLeft = language === 'ar';
  const measures = answer.report.measures.filter((each) => input.show.length === 0 || input.show.includes(each.id));
  const comparing = answer.compare !== 'none' && !!answer.earlierFrom;
  const valueColumns = measures.length * (comparing ? 2 : 1);
  const size = valueColumns > 5 ? LANDSCAPE : PORTRAIT;
  const title = said(answer.report.label, language);
  const { page, done, doc } = startPdf({ size, title, author: input.store.name, language, rightToLeft });
  let y = header(page, input, title);
  if (measures[0]) y = chart(page, input, measures[0], y + 18);
  table(page, input, measures, comparing, y + 22);
  footers(page, input, title);
  doc.end();
  return done;
}

/** The store, the report's name, its period and what it is set beside, and the filters. The y below it. */
function header(page: Page, input: ReportPdfInput, title: string) {
  const { answer, language } = input;
  let y = MARGIN;
  let x = 0;
  const logo = input.store.logo;
  if (logo && logo.width > 0 && logo.height > 0) {
    const scale = Math.min(28 / logo.height, 120 / logo.width);
    const width = logo.width * scale;
    page.doc.image(logo.png, page.left(0, width), y, { width, height: logo.height * scale });
    x = width + 10;
  }
  page.text(input.store.name, x, y + 18, { size: 11, bold: true, color: SOFT, width: page.inner - x });
  y += 28 + 26;
  page.text(title, 0, y, { size: 18, bold: true, width: page.inner });
  y += 18;
  const earlier =
    answer.earlierFrom && answer.earlierTo
      ? daysOf(new Date(answer.earlierFrom), new Date(answer.earlierTo), answer.timeZone, language)
      : undefined;
  const line = [
    daysOf(new Date(answer.from), new Date(answer.to), answer.timeZone, language),
    `${said(words.by, language)} ${said(answer.group.label, language)}`,
    answer.compare !== 'none' && earlier && `${said(words.vs, language)} ${earlier}`,
  ]
    .filter(Boolean)
    .join(' · ');
  page.text(line, 0, y, { size: 10, color: SOFT, width: page.inner });
  for (const filter of input.filters) {
    y += 14;
    page.text(filter, 0, y, { size: 10, color: SOFT, width: page.inner });
  }
  return y;
}

type Measure = ReportAnswer['report']['measures'][number];

/** A chart of the first number: a line over dates with the earlier period dashed, or bars of the biggest rows. */
function chart(page: Page, input: ReportPdfInput, measure: Measure, top: number) {
  const { answer, language } = input;
  const label = said(measure.label, language);
  const time = !!answer.group.time;
  const bars = time ? [] : answer.rows.filter((row) => (row.values[measure.id] ?? 0) > 0).slice(0, MOST_BARS);
  page.text(
    time ? label : fill(words.top, language, { count: bars.length || MOST_BARS, measure: label }),
    0,
    top + 10,
    { size: 11, bold: true, width: page.inner / 2 },
  );
  const comparing = time && answer.compare !== 'none' && answer.rows.some((row) => row.earlier);
  if (comparing) {
    // The key: a solid line for this period, a dashed one for the one it is set beside.
    const nowWord = said(words.now, language);
    const earlierWord = said(words.earlier, language);
    const earlierWidth = page.measure(earlierWord, { size: 9 });
    const nowWidth = page.measure(nowWord, { size: 9 });
    let at = page.inner - earlierWidth;
    page.text(earlierWord, at, top + 10, { size: 9, color: SOFT });
    swatch(page, at - 22, top + 7, SOFT, true);
    at -= 22 + 14 + nowWidth;
    page.text(nowWord, at, top + 10, { size: 9, color: SOFT });
    swatch(page, at - 22, top + 7, SERIES, false);
  }
  const plotTop = top + 26;
  if (time) return lineChart(page, input, measure, plotTop, comparing);
  if (bars.length === 0) {
    page.text(said(words.nothing, language), 0, plotTop + 14, { size: 10, color: SOFT });
    return plotTop + 20;
  }
  return barChart(page, input, measure, bars, plotTop);
}

function swatch(page: Page, x: number, y: number, color: string, dashed: boolean) {
  const doc = page.doc
    .moveTo(page.left(x), y)
    .lineTo(page.left(x + 16), y)
    .lineWidth(2)
    .strokeColor(color);
  if (dashed) doc.dash(4, { space: 3 }).strokeOpacity(0.6);
  doc.stroke().undash().strokeOpacity(1);
}

function lineChart(page: Page, input: ReportPdfInput, measure: Measure, top: number, comparing: boolean) {
  const { answer, language } = input;
  const doc = page.doc;
  const height = 150;
  const now = answer.rows.map((row) => row.values[measure.id] ?? 0);
  const before = comparing ? answer.rows.map((row) => row.earlier?.[measure.id] ?? 0) : [];
  const ticks = ticksOf(Math.max(...now, ...before, 0));
  const most = ticks.at(-1)!;
  const tickLabels = ticks.map((tick) => shortOf(tick, measure.measure, answer.currency, language));
  const axis = Math.max(...tickLabels.map((each) => page.measure(each, { size: 8 }))) + 8;
  const width = page.inner - axis;
  const yOf = (value: number) => top + height - (value / most) * height;
  const xOf = (index: number) => page.left(axis + (now.length === 1 ? width / 2 : (index / (now.length - 1)) * width));

  ticks.forEach((tick, index) => {
    const at = yOf(tick);
    page.rule(axis, page.inner, at, index === 0 ? LINE_STRONG : LINE);
    page.text(tickLabels[index]!, 0, at + 3, { size: 8, color: SOFT, width: axis - 8, align: 'end' });
  });

  const trace = (values: number[]) => {
    values.forEach((value, index) =>
      index === 0 ? doc.moveTo(xOf(index), yOf(value)) : doc.lineTo(xOf(index), yOf(value)),
    );
  };
  if (comparing) {
    trace(before);
    doc.lineWidth(1.5).strokeColor(SOFT).strokeOpacity(0.6).dash(6, { space: 4 }).stroke();
    doc.undash().strokeOpacity(1);
  }
  if (now.length > 1) {
    trace(now);
    doc
      .lineTo(xOf(now.length - 1), yOf(0))
      .lineTo(xOf(0), yOf(0))
      .closePath()
      .fillColor(SERIES)
      .fillOpacity(0.1)
      .fill();
    doc.fillOpacity(1);
    trace(now);
    doc.lineWidth(2).strokeColor(SERIES).lineJoin('round').lineCap('round').stroke();
  } else {
    doc
      .circle(xOf(0), yOf(now[0] ?? 0), 3)
      .fillColor(SERIES)
      .fill();
  }

  // Up to six dates under the axis, evenly spread, the first and last always.
  const count = Math.min(6, now.length);
  const shown = new Set(
    Array.from({ length: count }, (_, index) =>
      count === 1 ? 0 : Math.round((index / (count - 1)) * (now.length - 1)),
    ),
  );
  for (const index of shown) {
    const key = answer.rows[index]!.key;
    const text = dateOf(key, answer.group.time, language, true);
    const centre = axis + (now.length === 1 ? width / 2 : (index / (now.length - 1)) * width);
    const half = page.measure(text, { size: 8 }) / 2;
    const x = Math.min(Math.max(centre - half, axis), page.inner - 2 * half);
    page.text(text, x, top + height + 13, { size: 8, color: SOFT, width: 2 * half, align: 'center' });
  }
  return top + height + 16;
}

function barChart(page: Page, input: ReportPdfInput, measure: Measure, rows: ReportAnswer['rows'], top: number) {
  const { answer, language } = input;
  const nameRoom = Math.min(170, page.inner * 0.32);
  const values = rows.map((row) => valueOf(row.values[measure.id], measure.measure, answer.currency, language));
  const valueRoom = Math.max(...values.map((each) => page.measure(each, { size: 8 }))) + 8;
  const room = page.inner - nameRoom - 8 - valueRoom;
  const most = Math.max(...rows.map((row) => row.values[measure.id] ?? 0));
  rows.forEach((row, index) => {
    const y = top + index * 16;
    const name = row.name ? said(row.name, language, row.key) : row.key;
    page.text(name, 0, y + 10, { size: 8.5, width: nameRoom - 6, color: INK });
    const length = Math.max(1, ((row.values[measure.id] ?? 0) / most) * room);
    page.doc
      .roundedRect(page.left(nameRoom, length), y + 2, length, 11, 2)
      .fillColor(SERIES)
      .fill();
    page.text(values[index]!, nameRoom + length + 5, y + 10, { size: 8, color: SOFT });
  });
  return top + rows.length * 16;
}

/** The table: a row for each group, the total in bold, the headings again on every page. */
function table(page: Page, input: ReportPdfInput, measures: Measure[], comparing: boolean, top: number) {
  const { answer, language } = input;
  const doc = page.doc;
  const count = measures.length * (comparing ? 2 : 1);
  const column = Math.min(96, Math.max(48, (page.inner - 150) / Math.max(count, 1)));
  const nameWidth = page.inner - count * column;
  const size = column >= 64 ? 8.5 : 7.5;
  const bottom = page.height - MARGIN - FOOTER;

  const headings = [said(answer.group.label, language)];
  for (const measure of measures) {
    headings.push(said(measure.label, language));
    if (comparing) headings.push(said(words.change, language));
  }
  const cellsOf = (values: Record<string, number | null>, earlier: Record<string, number | null> | null) =>
    measures.flatMap((measure) => {
      const now = values[measure.id];
      const shown = { text: valueOf(now, measure.measure, answer.currency, language), color: INK };
      if (!comparing) return [shown];
      const before = earlier?.[measure.id];
      const moved = changeOf(now, before, language);
      const up = now != null && before != null && now > before;
      const goodWhen = measure.goodWhen ?? 'up';
      const color =
        moved === undefined || now === before || goodWhen === 'either' ? SOFT : up === (goodWhen === 'up') ? GOOD : BAD;
      return [shown, { text: moved ?? '–', color }];
    });

  const headingRow = (y: number) => {
    headings.forEach((heading, index) => {
      const x = index === 0 ? 0 : nameWidth + (index - 1) * column;
      const width = index === 0 ? nameWidth - 8 : column - 6;
      page.text(heading, index === 0 ? 0 : x + 6, y + 12, {
        size,
        bold: true,
        color: SOFT,
        width,
        align: index === 0 ? 'start' : 'end',
      });
    });
    page.rule(0, page.inner, y + 18, LINE_STRONG);
    return y + 18;
  };
  const line = (y: number, name: string, cells: { text: string; color: string }[], bold = false) => {
    page.text(name, 0, y + 12, { size, bold, width: nameWidth - 8 });
    cells.forEach((cell, index) => {
      page.text(cell.text, nameWidth + index * column + 6, y + 12, {
        size,
        bold,
        color: cell.color,
        width: column - 6,
        align: 'end',
      });
    });
  };

  let y = top;
  if (y + 18 + 2 * ROW > bottom) {
    doc.addPage({ size: [page.width, page.height], margin: 0 });
    y = MARGIN;
  }
  y = headingRow(y);
  for (const row of answer.rows) {
    if (y + ROW > bottom) {
      doc.addPage({ size: [page.width, page.height], margin: 0 });
      y = headingRow(MARGIN);
    }
    const name = answer.group.time
      ? dateOf(row.key, answer.group.time, language)
      : row.name
        ? said(row.name, language, row.key)
        : row.key;
    line(y, name, cellsOf(row.values, row.earlier));
    y += ROW;
    page.rule(0, page.inner, y);
  }
  if (y + ROW + 4 > bottom) {
    doc.addPage({ size: [page.width, page.height], margin: 0 });
    y = headingRow(MARGIN);
  }
  page.rule(0, page.inner, y, LINE_STRONG, 1);
  line(y + 2, said({ en: 'Total', ar: 'المجموع' }, language), cellsOf(answer.total.values, answer.total.earlier), true);
  y += ROW + 2;
  if ((answer.more ?? 0) > 0) {
    page.text(fill(words.more, language, { count: answer.more ?? 0 }), 0, y + 16, { size: 9, color: SOFT });
  }
}

/** Page numbers and when it was made, on every page. */
function footers(page: Page, input: ReportPdfInput, title: string) {
  const { language } = input;
  const range = page.doc.bufferedPageRange();
  const when = new Intl.DateTimeFormat(localeOf(language), {
    timeZone: input.answer.timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(input.madeAt);
  const y = page.height - MARGIN + 6;
  for (let index = 0; index < range.count; index++) {
    page.doc.switchToPage(range.start + index);
    page.rule(0, page.inner, y - 14, LINE);
    page.text(`${input.store.name} · ${title} · ${fill(words.made, language, { when })}`, 0, y, {
      size: 8,
      color: SOFT,
      width: page.inner * 0.75,
    });
    page.text(fill(words.page, language, { n: index + 1, total: range.count }), 0, y, {
      size: 8,
      color: SOFT,
      width: page.inner,
      align: 'end',
    });
  }
}
