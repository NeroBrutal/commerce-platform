import { Controller, Get, Inject, Injectable, Optional, Param, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { Database, type StoreTx } from '../db/database.js';
import { stores } from '../db/schema.js';
import { invalid, notFound } from '../errors.js';
import { MediaLibrary, STORE_LOGO } from '../files/media-library.js';
import { MOST_ROWS, toCsv, toXlsx, type SheetCell, type CellKind, type Sheet } from '../files/spreadsheets.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { PublicAddress } from '../http/public-address.js';
import { ModuleCatalog } from '../modules/catalog.js';
import type { FigureMeasure } from './figures.js';
import { Figures, narrowed, periodOf, periodView, rangeFields, textView } from './figures.service.js';
import { timeKeys, type TimeUnit, type Window } from './periods.js';
import { reportPdf, type StoreLogo } from './report-pdf.js';

type Text = Record<'en' | 'ar', string>;
type Language = 'en' | 'ar';

/** What a report's rows can be grouped by. `time` ones give a row for every day, week or month, oldest first. */
export interface ReportGroup {
  id: string;
  label: Text;
  time?: TimeUnit;
  /** The breakdown (full id) that splits the same total this way, so a dashboard's breakdown opens this report. */
  breakdown?: string;
  /** Its rows keep the order the module gives them, such as accounts by code, instead of the biggest first. */
  ordered?: boolean;
}

/** A number each row shows, such as sales or orders. */
export interface ReportMeasure {
  id: string;
  label: Text;
  measure: FigureMeasure;
  goodWhen?: 'up' | 'down' | 'either';
  /** A row with nothing in it: zero (a count) or nothing to show (an average). Default: zero. */
  missing?: 'zero' | 'none';
  /** The figure (full id) that is this number over the whole period, so a dashboard's figure opens this report. */
  figure?: string;
}

/** A value of a record: text, a name in the store's languages, a number (money in its smallest unit), or nothing. */
export type RecordValue = string | number | Partial<Text> | null;

/** A column of the records behind a row. A `date` is an ISO moment. */
export interface RecordColumn {
  id: string;
  label: Text;
  kind: 'text' | 'money' | 'number' | 'date';
}

export interface ReportRecord {
  id: string;
  /** Its screen in the dashboard, such as `/orders/<id>`. */
  link?: string;
  values: Record<string, RecordValue>;
}

/** One row: the group's key ("2026-12-01", a product's id), its name when it is not a date, and its values. */
export interface ReportRow {
  key: string;
  name?: Partial<Text>;
  values: Record<string, number | null>;
}

/**
 * A table a module offers over a period: its numbers grouped by date or by something else, with the records behind
 * each row. People read, sort and export it, and agents ask for it. See docs/reports.md.
 */
export interface ReportDefinition {
  /** Unique in the module, such as `sales`. Everywhere else `<module>.<id>`. */
  id: string;
  label: Text;
  about: Text;
  permission: string;
  /** The first is the one it opens with. */
  groups: ReportGroup[];
  measures: ReportMeasure[];
  /** The filters it can be narrowed by, by full id, as figures take them. */
  filters?: string[];
  /** A row for each value of the group with something in it, over the window. */
  rows(tx: StoreTx, window: Window, group: ReportGroup): Promise<ReportRow[]>;
  /** The whole, worked out over the window rather than added up from rows, so an average stays an average. */
  total(tx: StoreTx, window: Window): Promise<Record<string, number | null>>;
  /** What makes up the numbers, such as the orders. */
  records: {
    label: Text;
    columns: RecordColumn[];
    /**
     * The records behind one row (`key` of `group`), or behind the whole without them, newest first. `after` is the
     * `next` of the page before: whatever the module needs to carry on.
     */
    list(
      tx: StoreTx,
      window: Window,
      row: { group: ReportGroup; key: string } | undefined,
      page: { limit: number; after?: string | undefined },
    ): Promise<{ items: ReportRecord[]; next: string | null }>;
  };
}

export const defineReport = (report: ReportDefinition) => report;

/** The most rows a report gives on the screen and in a file: five years of days, or the biggest categories. */
export const MOST_REPORT_ROWS = 2000;

const measureView = z.object({
  id: z.string(),
  label: textView,
  measure: z.enum(['money', 'number', 'percent']),
  goodWhen: z.enum(['up', 'down', 'either']),
  figure: z.string().optional(),
});
const groupView = z.object({
  id: z.string(),
  label: textView,
  time: z.enum(['day', 'week', 'month']).optional(),
  breakdown: z.string().optional(),
  ordered: z.boolean().optional(),
});
const values = z.record(z.string(), z.number().nullable());
const name = z.partialRecord(z.enum(['en', 'ar']), z.string());
const recordColumn = z.object({ id: z.string(), label: textView, kind: z.enum(['text', 'money', 'number', 'date']) });

export const reportSummary = z.object({
  id: z.string(),
  label: textView,
  about: textView,
  groups: z.array(groupView),
  measures: z.array(measureView),
  filters: z.array(z.string()),
});

export const reportQuery = z.object({
  ...rangeFields,
  /** One of the report's groups; left out, the first. */
  group: z.string().max(40).optional(),
});
export const recordsQuery = reportQuery.extend({
  /** The row whose records to list, by its key; left out, the records behind the whole report. */
  key: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  after: z.string().max(200).optional(),
});
const fileFields = {
  format: z.enum(['csv', 'xlsx']),
  /** The language of the headings and names in the file. */
  language: z.enum(['en', 'ar']).default('en'),
};
export const reportExportQuery = reportQuery.extend({
  ...fileFields,
  /** A PDF has the chart and the table, laid out to read and print; CSV and Excel have the numbers. */
  format: z.enum(['csv', 'xlsx', 'pdf']),
  /** The numbers to put in the file, by id, as "sales,orders"; left out, every one. */
  show: z.string().max(400).optional(),
});
export const recordsExportQuery = recordsQuery.omit({ limit: true, after: true }).extend(fileFields);

export const reportView = z.object({
  ...periodView,
  report: reportSummary.omit({ groups: true }),
  group: groupView,
  rows: z.array(
    z.object({
      key: z.string(),
      name: name.optional(),
      values,
      /** The same over the period it is set beside: the same date's place in it, or the same key. Null with nothing. */
      earlier: values.nullable(),
    }),
  ),
  /** Rows left out past the most a report gives. */
  more: z.number(),
  total: z.object({ values, earlier: values.nullable() }),
  unfiltered: z.array(z.string()),
  records: z.object({ label: textView, columns: z.array(recordColumn) }),
  /** The dashboard page showing the same: the same days, group and filters, for an agent to give a person. */
  link: z.string().optional(),
});

/** A report worked out: what `GET reports/:id` answers. */
export type ReportAnswer = z.input<typeof reportView>;

export const recordsView = z.object({
  label: textView,
  columns: z.array(recordColumn),
  items: z.array(
    z.object({
      id: z.string(),
      link: z.string().optional(),
      values: z.record(z.string(), z.union([z.string(), z.number(), name]).nullable()),
    }),
  ),
  nextCursor: z.string().nullable(),
});

/** Digits after the point of a currency: 2 for AED, 3 for KWD. */
const digitsOf = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

const said = (text: Partial<Text> | undefined, language: Language, fallback = '') =>
  text?.[language] ?? text?.en ?? text?.ar ?? fallback;

const words = {
  earlier: { en: 'before', ar: 'قبل' },
  change: { en: 'change', ar: 'التغير' },
  total: { en: 'Total', ar: 'المجموع' },
} satisfies Record<string, Text>;

/** Reports the modules declare, worked out for one store and person, like figures. */
@Injectable()
export class Reports {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(Figures) private readonly figures: Figures,
    @Optional() @Inject(PublicAddress) private readonly address?: PublicAddress,
    @Optional() @Inject(MediaLibrary) private readonly library?: MediaLibrary,
  ) {}

  list(staff: Staff): Promise<z.input<typeof reportSummary>[]> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const on = await this.figures.switchedOn(tx);
      return [...this.modules.reports]
        .filter(([, { report, module }]) => on.has(module.id) && can(staff.permissions, report.permission))
        .map(([id, { report }]) => summaryOf(id, report));
    });
  }

  read(staff: Staff, id: string, query: z.output<typeof reportQuery>) {
    return this.db.inStore(staff.storeId, async (tx) => {
      const answer = await this.work(tx, staff, id, query);
      const [store] = await tx.select({ slug: stores.slug }).from(stores).where(eq(stores.id, staff.storeId));
      const filters = Object.fromEntries(
        Object.entries(answer.filters).filter(([filter]) => !answer.unfiltered.includes(filter)),
      );
      const path = reportPath(id, { group: answer.group.id, show: [], filters }, answer, answer.timeZone);
      const link = this.address?.dashboardOrNull(`/${store!.slug}${path}`);
      return link ? { ...answer, link } : answer;
    });
  }

  /** The report as it stood at a moment, such as when a scheduled send was due: "last month" is the month before it. */
  readAt(tx: StoreTx, staff: Staff, id: string, query: z.output<typeof reportQuery>, at: Date) {
    return this.work(tx, staff, id, query, at);
  }

  records(staff: Staff, id: string, query: z.output<typeof recordsQuery>): Promise<z.input<typeof recordsView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const { report, window, row } = await this.prepare(tx, staff, id, query);
      const { items, next } = await report.records.list(tx, window, row, { limit: query.limit, after: query.after });
      return { label: report.records.label, columns: report.records.columns, items, nextCursor: next };
    });
  }

  /** The report as a file, with the change beside each number, and a line in Activity. */
  file(staff: Staff, id: string, query: z.output<typeof reportExportQuery>): Promise<ReportFile> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const answer = await this.work(tx, staff, id, query);
      const show = query.show?.split(',').filter(Boolean) ?? [];
      const sheet = sheetOf(answer, query.language, show);
      const name = `${id}-${answer.group.id}-${dayOf(answer.from)}-${dayOf(answer.to, true)}`;
      let body: Buffer | string;
      if (query.format === 'pdf') {
        const [store] = await tx.select({ name: stores.name }).from(stores).where(eq(stores.id, tx.storeId));
        body = await reportPdf({
          answer,
          language: query.language,
          show,
          store: { name: store!.name, logo: await this.logo(tx) },
          filters: await this.filterWords(tx, answer, query.language),
          madeAt: new Date(),
        });
      } else body = query.format === 'csv' ? toCsv(sheet) : toXlsx(sheet);
      await audit(tx, staff, {
        storeId: tx.storeId,
        action: 'report.exported',
        subject: said(answer.report.label, 'en'),
        details: { report: id, format: query.format, group: answer.group.id, rows: sheet.rows.length },
      });
      return { name, format: query.format, body };
    });
  }

  /** The store's logo for a PDF, or undefined without one, or when its file cannot be read now. */
  async logo(tx: StoreTx): Promise<StoreLogo | undefined> {
    if (!this.library) return undefined;
    try {
      const file = await this.library.fileAt(tx, STORE_LOGO, 480);
      if (!file) return undefined;
      const { data, info } = await sharp(file.body).png().toBuffer({ resolveWithObject: true });
      return { png: data, width: info.width, height: info.height };
    } catch {
      // A store whose own storage is down still gets its report, with its name alone.
      return undefined;
    }
  }

  /** The filters a report used, in words: "Country: United Arab Emirates, Oman". */
  async filterWords(tx: StoreTx, answer: ReportAnswer, language: Language): Promise<string[]> {
    const lines: string[] = [];
    for (const [id, keys] of Object.entries(answer.filters)) {
      if (answer.unfiltered.includes(id) || keys.length === 0) continue;
      const filter = this.modules.filters.get(id)?.filter;
      if (!filter) continue;
      const choices = new Map((await filter.choices(tx, 500)).map((choice) => [choice.key, choice.name]));
      const names = keys.map((key) => said(choices.get(key), language, key));
      lines.push(`${said(filter.label, language)}: ${names.join(language === 'ar' ? '، ' : ', ')}`);
    }
    return lines;
  }

  /** The records behind a row as a file, up to the most a file holds, and a line in Activity. */
  recordsFile(staff: Staff, id: string, query: z.output<typeof recordsExportQuery>) {
    return this.db.inStore(staff.storeId, async (tx) => {
      const { report, window, row } = await this.prepare(tx, staff, id, query);
      const language = query.language;
      const [store] = await tx.select({ currency: stores.currency }).from(stores).where(eq(stores.id, tx.storeId));
      const digits = digitsOf(store!.currency);
      const rows: SheetCell[][] = [];
      let after: string | undefined;
      do {
        const page = await report.records.list(tx, window, row, { limit: 1000, after });
        for (const item of page.items) {
          rows.push(
            report.records.columns.map((column) => {
              const value = item.values[column.id] ?? null;
              if (value === null || typeof value === 'number') return value;
              if (typeof value === 'object') return said(value, language);
              return column.kind === 'date' ? dayIn(value, window.zone) : value;
            }),
          );
        }
        after = page.next ?? undefined;
      } while (after && rows.length < MOST_ROWS);
      const sheet: Sheet = {
        name: said(report.records.label, language),
        columns: report.records.columns.map((column) => ({
          label: said(column.label, language),
          kind: column.kind,
          digits,
        })),
        rows: rows.slice(0, MOST_ROWS),
        rightToLeft: language === 'ar',
      };
      await audit(tx, staff, {
        storeId: tx.storeId,
        action: 'report.exported',
        subject: `${said(report.label, 'en')}: ${said(report.records.label, 'en')}`,
        details: {
          report: id,
          format: query.format,
          records: true,
          group: row?.group.id,
          key: row?.key,
          rows: sheet.rows.length,
        },
      });
      const name = `${id}-${said(report.records.label, 'en').toLowerCase()}-${dayOf(window.from)}`;
      return { name, format: query.format, body: query.format === 'csv' ? toCsv(sheet) : toXlsx(sheet) };
    });
  }

  private async prepare(
    tx: StoreTx,
    staff: Staff,
    id: string,
    query: z.output<typeof recordsQuery> | z.output<typeof recordsExportQuery>,
  ) {
    const { report, span, group } = await this.open(tx, staff, id, query);
    const row = query.key === undefined ? undefined : { group, key: query.key };
    return { report, window: narrowed(span, report.filters).now, row };
  }

  private async open(tx: StoreTx, staff: Staff, id: string, query: z.output<typeof reportQuery>, at = new Date()) {
    const found = this.modules.reports.get(id);
    if (!found || !can(staff.permissions, found.report.permission)) throw notFound('report');
    const { span, currency, on } = await this.figures.context(tx, staff, query, at);
    if (!on.has(found.module.id)) throw notFound('report');
    const { report } = found;
    const group = query.group ? report.groups.find((each) => each.id === query.group) : report.groups[0];
    if (!group) throw invalid({ group: `"${query.group}" is not one of this report's groups` });
    return { report, span, currency, group };
  }

  private async work(tx: StoreTx, staff: Staff, id: string, query: z.output<typeof reportQuery>, at = new Date()) {
    const { report, span, currency, group } = await this.open(tx, staff, id, query, at);
    const { now, earlier, left } = narrowed(span, report.filters);
    const empty = Object.fromEntries(
      report.measures.map((measure) => [measure.id, measure.missing === 'none' ? null : 0]),
    ) as Record<string, number | null>;
    const found = await report.rows(tx, now, group);
    const before = earlier ? await report.rows(tx, earlier, group) : [];
    let rows: z.input<typeof reportView>['rows'];
    if (group.time) {
      // Every date, with nothing where nothing happened; the period beside it by the same place.
      const byKey = new Map(found.map((row) => [row.key, row]));
      const beforeByKey = new Map(before.map((row) => [row.key, row]));
      const keys = timeKeys(now, group.time);
      const earlierKeys = earlier ? timeKeys(earlier, group.time) : [];
      rows = keys.map((key, index) => {
        const then = earlierKeys[index];
        return {
          key,
          values: byKey.get(key)?.values ?? empty,
          earlier: earlier && then ? (beforeByKey.get(then)?.values ?? empty) : null,
        };
      });
    } else {
      const first = report.measures[0]!.id;
      const beforeByKey = new Map(before.map((row) => [row.key, row]));
      const biggestFirst = (a: ReportRow, b: ReportRow) =>
        (b.values[first] ?? -Infinity) - (a.values[first] ?? -Infinity) || a.key.localeCompare(b.key);
      rows = (group.ordered ? found : [...found].sort(biggestFirst)).map((row) => ({
        key: row.key,
        ...(row.name ? { name: row.name } : {}),
        values: row.values,
        earlier: earlier ? (beforeByKey.get(row.key)?.values ?? empty) : null,
      }));
    }
    const total = {
      values: await report.total(tx, now),
      earlier: earlier ? await report.total(tx, earlier) : null,
    };
    return {
      ...periodOf(span, currency),
      report: (({ groups: _groups, ...rest }) => rest)(summaryOf(id, report)),
      group: { id: group.id, label: group.label, ...(group.time ? { time: group.time } : {}) },
      rows: rows.slice(0, MOST_REPORT_ROWS),
      more: Math.max(0, rows.length - MOST_REPORT_ROWS),
      total,
      unfiltered: left,
      records: { label: report.records.label, columns: report.records.columns },
    };
  }
}

const summaryOf = (id: string, report: ReportDefinition) => ({
  id,
  label: report.label,
  about: report.about,
  groups: report.groups.map((group) => ({
    id: group.id,
    label: group.label,
    ...(group.time ? { time: group.time } : {}),
    ...(group.breakdown ? { breakdown: group.breakdown } : {}),
    ...(group.ordered ? { ordered: true } : {}),
  })),
  measures: report.measures.map((measure) => ({
    id: measure.id,
    label: measure.label,
    measure: measure.measure,
    goodWhen: measure.goodWhen ?? 'up',
    ...(measure.figure ? { figure: measure.figure } : {}),
  })),
  filters: report.filters ?? [],
});

/** A worked-out report as a sheet, with the numbers asked for (all without), each with the earlier period and the change. */
export function sheetOf(answer: ReportAnswer, language: Language, asked: string[] = []): Sheet {
  const digits = digitsOf(answer.currency);
  const comparing = answer.compare !== 'none';
  const unknown = asked.find((each) => !answer.report.measures.some((measure) => measure.id === each));
  if (unknown) throw invalid({ show: `This report has no number "${unknown}"` });
  const measures = answer.report.measures.filter((measure) => asked.length === 0 || asked.includes(measure.id));
  const columns: Sheet['columns'] = [
    {
      label: said(answer.group.label, language),
      kind: answer.group.time && answer.group.time !== 'month' ? 'date' : 'text',
    },
  ];
  for (const measure of measures) {
    const kind: CellKind = measure.measure;
    const label = said(measure.label, language);
    columns.push({ label, kind, digits });
    if (comparing) {
      columns.push({ label: `${label} (${said(words.earlier, language)})`, kind, digits });
      columns.push({ label: `${label} (${said(words.change, language)})`, kind: 'percent' });
    }
  }
  const cells = (values: Record<string, number | null>, earlier: Record<string, number | null> | null) =>
    measures.flatMap((measure): SheetCell[] => {
      const now = values[measure.id] ?? null;
      if (!comparing) return [now];
      const before = earlier?.[measure.id] ?? null;
      return [now, before, now !== null && before ? (now - before) / Math.abs(before) : null];
    });
  return {
    name: said(answer.report.label, language),
    columns,
    rows: answer.rows.map((row) => [
      row.name ? said(row.name, language, row.key) : row.key,
      ...cells(row.values, row.earlier),
    ]),
    total: [said(words.total, language), ...cells(answer.total.values, answer.total.earlier)],
    rightToLeft: language === 'ar',
  };
}

/** A moment's day as "2026-12-01"; `last` for the end of a period, which is the start of the day after it. */
const dayOf = (at: Date, last = false) => new Date(at.getTime() - (last ? 1 : 0)).toISOString().slice(0, 10);
/** A moment's day in the store's time zone, for a date in a file. */
const dayIn = (iso: string, zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );

const TYPES = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

/** A report or its records made into a file to download. */
export interface ReportFile {
  name: string;
  format: keyof typeof TYPES;
  body: Buffer | string;
}

/** Sends a file as a download. The name is plain letters, so it needs no escaping. */
function send(response: Response, { name, format, body }: ReportFile) {
  const safe = name.replace(/[^a-z0-9.-]+/gi, '-').slice(0, 120);
  response
    .status(200)
    .setHeader('content-type', TYPES[format])
    .setHeader('content-disposition', `attachment; filename="${safe}.${format}"`)
    .setHeader('cache-control', 'no-store')
    .send(body);
}

@ApiTags('Reports')
@Controller('stores/:storeId/reports')
export class ReportsController {
  constructor(@Inject(Reports) private readonly reports: Reports) {}

  @Get()
  @Endpoint({
    summary: 'The reports you can read in this store, what each can be grouped by, and the numbers it shows',
    access: 'store-member',
    risk: 'read',
    returns: z.array(reportSummary),
  })
  list(@CurrentStaff() staff: Staff) {
    return this.reports.list(staff);
  }

  @Get(':id')
  @Endpoint({
    summary:
      'A report over a period, grouped (`group`) by date or by something else, each row with the same over the period it is set beside, and the total. Takes the same `period`, `from`, `to`, `compare` and `filter` as figures. Money is in the smallest unit of `currency`',
    access: 'store-member',
    risk: 'read',
    query: reportQuery,
    returns: reportView,
  })
  read(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('query') query: z.output<typeof reportQuery>) {
    return this.reports.read(staff, id, query);
  }

  @Get(':id/records')
  @Endpoint({
    summary:
      "The records behind one row of a report (its `key` in `group`), or behind the whole without `key`, newest first, a page at a time: the orders that add up to a day's sales, say",
    access: 'store-member',
    risk: 'read',
    query: recordsQuery,
    returns: recordsView,
  })
  records(@CurrentStaff() staff: Staff, @Param('id') id: string, @Input('query') query: z.output<typeof recordsQuery>) {
    return this.reports.records(staff, id, query);
  }

  @Get(':id/export')
  @Endpoint({
    summary: 'A report as a CSV, Excel or PDF file (the PDF with its chart), kept in Activity',
    access: 'store-member',
    risk: 'read',
    peopleOnly: true,
    status: 200,
    query: reportExportQuery,
  })
  async export(
    @CurrentStaff() staff: Staff,
    @Param('id') id: string,
    @Input('query') query: z.output<typeof reportExportQuery>,
    @Res() response: Response,
  ) {
    send(response, await this.reports.file(staff, id, query));
  }

  @Get(':id/records/export')
  @Endpoint({
    summary: 'The records behind a row of a report as a CSV or Excel file, at most 50,000, kept in Activity',
    access: 'store-member',
    risk: 'read',
    peopleOnly: true,
    status: 200,
    query: recordsExportQuery,
  })
  async exportRecords(
    @CurrentStaff() staff: Staff,
    @Param('id') id: string,
    @Input('query') query: z.output<typeof recordsExportQuery>,
    @Res() response: Response,
  ) {
    send(response, await this.reports.recordsFile(staff, id, query));
  }
}

/**
 * A report page's address inside the store's dashboard (`/reports/<id>?…`) showing what an answer showed: the same days
 * (fixed, so it shows the same later), what they were set beside, the group, the numbers and the filters.
 */
export function reportPath(
  reportId: string,
  view: { group?: string | undefined; show: string[]; filters: Record<string, string[]> },
  answer: { from: Date | string; to: Date | string; compare?: string },
  zone: string,
) {
  const day = (at: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const query = new URLSearchParams({
    period: 'custom',
    from: day(new Date(answer.from)),
    to: day(new Date(new Date(answer.to).getTime() - 1)),
  });
  if (answer.compare && answer.compare !== 'earlier') query.set('compare', answer.compare);
  if (view.group) query.set('group', view.group);
  if (view.show.length > 0) query.set('show', view.show.join(','));
  for (const [id, values] of Object.entries(view.filters)) query.append('filter', `${id}:${values.join(',')}`);
  return `/reports/${encodeURIComponent(reportId)}?${query}`;
}
