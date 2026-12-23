import {
  BarChart,
  Button,
  change,
  changeTone,
  Choices,
  dateLabel,
  Empty,
  Field,
  formatChange,
  formatValue,
  List,
  Page,
  Panel,
  Problem,
  RangeDefaults,
  RangePicker,
  rangeQuery,
  Select,
  TimeChart,
  useApi,
  useDashboard,
  useList,
  useRange,
  vsOf,
  type GoodWhen,
  type Language,
  type Loaded,
  type Measure,
  type Range,
  type Text,
} from '@commerce/ui';
import { ArrowDown, ArrowUp, CalendarClock, ChevronsUpDown, FileSpreadsheet, FileText, Printer, X } from 'lucide-react';
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { OneSchedule, ScheduleDialog, ScheduleList } from './ReportSchedules.js';

const text = {
  title: { en: 'Reports', ar: 'التقارير' },
  note: {
    en: 'The numbers behind the figures: grouped the way you need, down to each order, and ready to export.',
    ar: 'الأرقام وراء المؤشرات: مجمعة كما تحتاج، وصولًا إلى كل طلب، وجاهزة للتصدير.',
  },
  report: { en: 'Report', ar: 'التقرير' },
  about: { en: 'What it shows', ar: 'ما يعرضه' },
  none: { en: 'No reports to show', ar: 'لا توجد تقارير لعرضها' },
  noneNote: {
    en: 'Reports come with apps such as Sales and Customers, for the roles that may see them.',
    ar: 'تأتي التقارير مع تطبيقات مثل المبيعات والعملاء، للأدوار التي يحق لها رؤيتها.',
  },
  back: { en: 'Reports', ar: 'التقارير' },
  groupBy: { en: 'Group by', ar: 'التجميع حسب' },
  show: { en: 'Show', ar: 'عرض' },
  chart: { en: 'Chart', ar: 'الرسم' },
  csv: { en: 'CSV', ar: 'CSV' },
  excel: { en: 'Excel', ar: 'Excel' },
  print: { en: 'PDF', ar: 'PDF' },
  printNote: { en: 'Print, or save as PDF', ar: 'اطبع، أو احفظ بصيغة PDF' },
  exportOf: { en: 'Export the report as', ar: 'تصدير التقرير بصيغة' },
  exportRecords: { en: 'Export these as', ar: 'تصدير هذه بصيغة' },
  total: { en: 'Total', ar: 'المجموع' },
  before: { en: 'Before', ar: 'قبل' },
  change: { en: 'Change', ar: 'التغير' },
  weekOf: { en: 'Week of', ar: 'أسبوع' },
  nothing: { en: 'Nothing in this period', ar: 'لا شيء في هذه الفترة' },
  nothingNote: {
    en: 'Choose a longer period, or clear a filter.',
    ar: 'اختر فترة أطول، أو أزل أحد عوامل التصفية.',
  },
  more: {
    en: 'more rows are left out. Narrow the period or a filter to see them.',
    ar: 'صفوف أخرى لم تُعرض. ضيّق الفترة أو التصفية لرؤيتها.',
  },
  sortBy: { en: 'Sort by', ar: 'الترتيب حسب' },
  open: { en: 'Show what makes up this row', ar: 'عرض ما يتكون منه هذا الصف' },
  behind: { en: 'Behind', ar: 'وراء' },
  close: { en: 'Close', ar: 'إغلاق' },
  noRecords: { en: 'Nothing behind this row', ar: 'لا شيء وراء هذا الصف' },
  unfiltered: { en: 'Not narrowed by', ar: 'غير مقيّد بـ' },
  printed: { en: 'Printed', ar: 'طُبع في' },
  scheduled: { en: 'Scheduled', ar: 'المجدولة' },
  schedule: { en: 'Send on a schedule', ar: 'إرسال حسب جدول' },
} satisfies Record<string, Text>;

type Kind = 'money' | 'number' | 'percent';
interface MeasureInfo {
  id: string;
  label: Text;
  measure: Kind;
  goodWhen: GoodWhen;
  figure?: string;
}
interface GroupInfo {
  id: string;
  label: Text;
  time?: 'day' | 'week' | 'month';
  breakdown?: string;
}
export interface ReportSummary {
  id: string;
  label: Text;
  about: Text;
  groups: GroupInfo[];
  measures: MeasureInfo[];
  filters: string[];
}
type Values = Record<string, number | null>;
interface Answer {
  currency: string;
  from: string;
  to: string;
  compare: Range['compare'];
  group: GroupInfo;
  rows: { key: string; name?: Partial<Text>; values: Values; earlier: Values | null }[];
  more: number;
  total: { values: Values; earlier: Values | null };
  unfiltered: string[];
  records: { label: Text; columns: Column[] };
}
interface Column {
  id: string;
  label: Text;
  kind: 'text' | 'money' | 'number' | 'date';
}
type RecordValue = string | number | Partial<Text> | null;
interface Item {
  id: string;
  link?: string;
  values: Record<string, RecordValue>;
}
interface Catalog {
  filters: { id: string; label: Text; choices: { key: string; name: Partial<Text> }[] }[];
}

const OPENS_WITH: Range = { period: '30d', compare: 'earlier', filters: {} };
/** Bars for the biggest rows only: past this many, the table has the rest. */
const MOST_BARS = 12;

export function Reports({ rest: [id, scheduleId] }: { rest: string[] }) {
  if (id === 'schedules' && scheduleId) return <OneSchedule key={scheduleId} id={scheduleId} />;
  return id ? <OneReport key={id} id={id} /> : <AllReports />;
}

function AllReports() {
  const { say, can, query, go } = useDashboard();
  const scheduling = can('reports.schedule');
  const tab = scheduling && query.get('tab') === 'scheduled' ? 'scheduled' : 'reports';
  return (
    <Page title={say(text.title)} note={say(text.note)}>
      <div className="stack">
        {scheduling ? (
          <Choices
            label={say(text.title)}
            value={tab}
            options={[
              { value: 'reports', label: say(text.title) },
              { value: 'scheduled', label: say(text.scheduled) },
            ]}
            onChange={(next) => go(next === 'scheduled' ? '/reports?tab=scheduled' : '/reports', { replace: true })}
          />
        ) : null}
        {tab === 'scheduled' ? <ScheduleList /> : <ReportList />}
      </div>
    </Page>
  );
}

function ReportList() {
  const { say, at } = useDashboard();
  const list = useApi<ReportSummary[]>(at('/reports'));
  return (
    <>
      <Panel>
        <List
          label={say(text.title)}
          from={{ ...list, more: undefined, loadingMore: false }}
          open={(row) => `/reports/${row.id}`}
          empty={<Empty title={say(text.none)}>{say(text.noneNote)}</Empty>}
          columns={[
            { label: say(text.report), show: (row) => say(row.label) },
            { label: say(text.about), show: (row) => <span className="wrap">{say(row.about)}</span>, wide: true },
          ]}
        />
      </Panel>
    </>
  );
}

function OneReport({ id }: { id: string }) {
  const { say, at } = useDashboard();
  const list = useApi<ReportSummary[]>(at('/reports'));
  const catalog = useApi<Catalog>(at('/figures/catalog'));
  const filterNames = useMemo(
    () => Object.fromEntries((catalog.data?.filters ?? []).map((filter) => [filter.id, filter.label])),
    [catalog.data],
  );
  const defaults = useMemo(() => ({ range: OPENS_WITH, filterNames }), [filterNames]);
  const back = { to: '/reports', label: say(text.back) };
  const error = list.error ?? catalog.error;
  if (error && (!list.data || !catalog.data)) {
    return (
      <Page title={say(text.title)} back={back}>
        <Problem error={error} retry={() => (list.error ? list.reload() : catalog.reload())} />
      </Page>
    );
  }
  if (!list.data || !catalog.data) {
    return (
      <Page title={<span className="blank blank-title" />} back={back}>
        <div className="panel report-waiting" aria-busy />
      </Page>
    );
  }
  const report = list.data.find((each) => each.id === id);
  if (!report) {
    return (
      <Page title={say(text.title)} back={back}>
        <Panel>
          <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
        </Panel>
      </Page>
    );
  }
  return (
    <RangeDefaults.Provider value={defaults}>
      <Viewing report={report} filters={catalog.data.filters.filter((each) => report.filters.includes(each.id))} />
    </RangeDefaults.Provider>
  );
}

/** What the address says beyond the range: the group, the numbers shown, the chart, the order and the open row. */
function useView(report: ReportSummary) {
  const { query, path, go } = useDashboard();
  const group = report.groups.find((each) => each.id === query.get('group')) ?? report.groups[0]!;
  const asked = (query.get('show') ?? '').split(',').filter((each) => report.measures.some((m) => m.id === each));
  const shown = report.measures.filter((measure) => (asked.length > 0 ? asked.includes(measure.id) : true));
  const charted = shown.find((measure) => measure.id === query.get('chart')) ?? shown[0]!;
  const [by, way] = (query.get('sort') ?? '').split(':');
  const sort =
    by === 'name' || shown.some((measure) => measure.id === by)
      ? { by: by!, down: way === 'down' }
      : group.time
        ? { by: 'name', down: false }
        : { by: shown[0]!.id, down: true };
  const row = query.get('row') ?? undefined;
  const set = (changes: Record<string, string | undefined>) => {
    const after = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) {
      if (value) after.set(key, value);
      else after.delete(key);
    }
    const rest = after.toString();
    go(rest ? `${path}?${rest}` : path, { replace: true });
  };
  return { group, shown, charted, sort, row, set };
}

function Viewing({ report, filters }: { report: ReportSummary; filters: Catalog['filters'] }) {
  const { say, at, language, date, can, go } = useDashboard();
  const [scheduling, setScheduling] = useState(false);
  const [range] = useRange();
  const view = useView(report);
  const asked = rangeQuery(range);
  asked?.set('group', view.group.id);
  const answer = useApi<Answer>(asked ? at(`/reports/${report.id}?${asked}`) : null);
  const data = answer.data;
  const fileOf = (format: 'csv' | 'xlsx', records = false) => {
    const query = new URLSearchParams(asked);
    query.set('format', format);
    query.set('language', language);
    if (records && view.row) query.set('key', view.row);
    if (!records && view.shown.length < report.measures.length) {
      query.set('show', view.shown.map((measure) => measure.id).join(','));
    }
    return `/api${at(`/reports/${report.id}${records ? '/records' : ''}/export?${query}`)}`;
  };
  const vs = vsOf(range);
  const span = data ? `${date(data.from)} – ${date(new Date(Date.parse(data.to) - 1).toISOString())}` : '';
  const { filterNames } = useContext(RangeDefaults);
  const left =
    data && data.unfiltered.length > 0
      ? `${say(text.unfiltered)} ${data.unfiltered.map((each) => (filterNames[each] ? say(filterNames[each]) : each)).join(', ')}`
      : undefined;
  return (
    <Page
      title={say(report.label)}
      note={say(report.about)}
      back={{ to: '/reports', label: say(text.back) }}
      actions={
        <div className="report-files" role="group" aria-label={say(text.exportOf)}>
          <a className="button button-plain" href={asked ? fileOf('csv') : undefined} download>
            <FileText aria-hidden size={15} />
            {say(text.csv)}
          </a>
          <a className="button button-plain" href={asked ? fileOf('xlsx') : undefined} download>
            <FileSpreadsheet aria-hidden size={15} />
            {say(text.excel)}
          </a>
          <Button title={say(text.printNote)} onClick={() => window.print()}>
            <Printer aria-hidden size={15} />
            {say(text.print)}
          </Button>
          {can('reports.schedule') ? (
            <Button onClick={() => setScheduling(true)}>
              <CalendarClock aria-hidden size={15} />
              {say(text.schedule)}
            </Button>
          ) : null}
        </div>
      }
    >
      {scheduling ? (
        <ScheduleDialog
          report={report}
          view={{
            ...(view.group.id === report.groups[0]!.id ? {} : { group: view.group.id }),
            show: view.shown.length === report.measures.length ? [] : view.shown.map((measure) => measure.id),
            filters: range.filters,
          }}
          onClose={() => setScheduling(false)}
          onSaved={(saved) => go(`/reports/schedules/${saved.id}`)}
        />
      ) : null}
      <div className="stack">
        <div className="report-controls">
          <RangePicker filters={filters} />
          <div className="range-row">
            <Field label={say(text.groupBy)}>
              {(props) => (
                <Select
                  {...props}
                  value={view.group.id}
                  onChange={(event) => view.set({ group: event.target.value, row: undefined, sort: undefined })}
                >
                  {report.groups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {say(group.label)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {report.measures.length > 1 ? (
              <fieldset className="plain report-show">
                <legend className="legend">{say(text.show)}</legend>
                <div className="picks-row">
                  {report.measures.map((measure) => {
                    const on = view.shown.includes(measure);
                    return (
                      <label key={measure.id} className="check">
                        <input
                          type="checkbox"
                          checked={on}
                          // The last one stays: a report shows at least one number.
                          disabled={on && view.shown.length === 1}
                          onChange={() => {
                            const next = report.measures.filter((each) =>
                              each === measure ? !on : view.shown.includes(each),
                            );
                            view.set({
                              show:
                                next.length === report.measures.length
                                  ? undefined
                                  : next.map((each) => each.id).join(','),
                            });
                          }}
                        />
                        {say(measure.label)}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
          </div>
        </div>
        <p className="print-only report-printed">
          {[span, vs ? say(vs) : undefined, say(view.group.label), left].filter(Boolean).join(' · ')}
        </p>
        {view.shown.length > 1 ? (
          <div className="report-chart-pick">
            <Choices
              label={say(text.chart)}
              value={view.charted.id}
              options={view.shown.map((measure) => ({ value: measure.id, label: say(measure.label) }))}
              onChange={(chart) => view.set({ chart: chart === view.shown[0]!.id ? undefined : chart })}
            />
          </div>
        ) : null}
        <ReportChart
          answer={answer}
          measure={view.charted}
          note={[span, vs ? say(vs) : undefined, left].filter(Boolean).join(' · ')}
        />
        <ReportTable report={report} answer={answer} view={view} />
        {view.row && data && asked ? (
          <Records
            key={`${view.group.id}:${view.row}`}
            report={report}
            answer={data}
            query={asked}
            row={view.row}
            file={(format) => fileOf(format, true)}
            close={() => view.set({ row: undefined })}
          />
        ) : null}
      </div>
    </Page>
  );
}

const measureOf = (measure: Kind, currency: string): Measure =>
  measure === 'money' ? { kind: 'money', currency } : { kind: measure };

/** A row's name: its date as people read it, or the name the report gave, or its key. */
function rowName(row: Answer['rows'][number], group: GroupInfo, language: Language, say: (text: Text) => string) {
  if (group.time === 'week') return `${say(text.weekOf)} ${dateLabel(row.key, 'day', language, 'full')}`;
  if (group.time) return dateLabel(row.key, group.time, language, 'full');
  return row.name?.[language] || row.name?.en || row.name?.ar || row.key;
}

function ReportChart({ answer, measure, note }: { answer: Loaded<Answer>; measure: MeasureInfo; note: string }) {
  const { say, language } = useDashboard();
  const data = answer.data;
  const base = {
    title: say(measure.label),
    note,
    measure: data ? measureOf(measure.measure, data.currency) : ({ kind: 'number' } as Measure),
    loading: answer.loading,
    ...(answer.error ? { error: answer.error, retry: answer.reload } : {}),
    empty: { title: say(text.nothing), note: say(text.nothingNote) },
  };
  const rows = data?.rows ?? [];
  if (data?.group.time) {
    return (
      <TimeChart
        {...base}
        dates={rows.map((row) => row.key)}
        step={data.group.time}
        area
        series={
          rows.length > 0
            ? [
                {
                  id: measure.id,
                  name: say(measure.label),
                  values: rows.map((row) => row.values[measure.id] ?? null),
                  ...(data.compare === 'none' ? {} : { earlier: rows.map((row) => row.earlier?.[measure.id] ?? null) }),
                },
              ]
            : []
        }
      />
    );
  }
  const biggest = [...rows]
    .sort((a, b) => (b.values[measure.id] ?? 0) - (a.values[measure.id] ?? 0))
    .slice(0, MOST_BARS);
  return (
    <BarChart
      {...base}
      layout="horizontal"
      {...(data ? { categoryName: say(data.group.label) } : {})}
      categories={data ? biggest.map((row) => rowName(row, data.group, language, say)) : []}
      series={
        biggest.length > 0
          ? [{ id: measure.id, name: say(measure.label), values: biggest.map((row) => row.values[measure.id] ?? 0) }]
          : []
      }
    />
  );
}

/** The change beside a number, green or red only where the move is good or bad news. */
function Moved({
  now,
  earlier,
  goodWhen,
}: {
  now: number | null | undefined;
  earlier: number | null | undefined;
  goodWhen: GoodWhen;
}) {
  const { language } = useDashboard();
  const moved = change(now, earlier);
  if (moved == null) return <>–</>;
  return (
    <span className={`report-change report-change-${changeTone(moved, goodWhen)}`}>
      {formatChange(moved, language)}
    </span>
  );
}

function ReportTable({
  report,
  answer,
  view,
}: {
  report: ReportSummary;
  answer: Loaded<Answer>;
  view: ReturnType<typeof useView>;
}) {
  const { say, language } = useDashboard();
  const data = answer.data;
  if (!data) {
    if (answer.error) return null;
    return <div className="panel report-waiting" aria-busy />;
  }
  if (data.rows.length === 0) return null;
  const comparing = data.compare !== 'none';
  const show = (value: number | null | undefined, measure: MeasureInfo) =>
    value == null ? '–' : formatValue(value, measureOf(measure.measure, data.currency), language);
  const rows = [...data.rows].sort((a, b) => {
    const order =
      view.sort.by === 'name'
        ? data.group.time
          ? a.key.localeCompare(b.key)
          : rowName(a, data.group, language, say).localeCompare(rowName(b, data.group, language, say), language)
        : (a.values[view.sort.by] ?? -Infinity) - (b.values[view.sort.by] ?? -Infinity);
    return view.sort.down ? -order : order;
  });
  const heading = (by: string, label: string, end = false) => {
    const sorted = view.sort.by === by;
    const Icon = sorted ? (view.sort.down ? ArrowDown : ArrowUp) : ChevronsUpDown;
    return (
      <th
        scope="col"
        className={end ? 'end' : undefined}
        aria-sort={sorted ? (view.sort.down ? 'descending' : 'ascending') : undefined}
      >
        <button
          type="button"
          className="sort"
          title={`${say(text.sortBy)} ${label}`}
          // A number sorts biggest first; a name or a date from the start.
          onClick={() =>
            view.set({ sort: `${by}:${sorted ? (view.sort.down ? 'up' : 'down') : by === 'name' ? 'up' : 'down'}` })
          }
        >
          {label}
          <Icon aria-hidden size={13} />
        </button>
      </th>
    );
  };
  const opened = view.row;
  return (
    <section className="panel" aria-label={say(report.label)}>
      <div className="table-scroll">
        <table className={answer.loading ? 'table report-table table-refreshing' : 'table report-table'}>
          <thead>
            <tr>
              {heading('name', say(data.group.label))}
              {view.shown.map((measure) => (
                <Cells key={measure.id}>
                  {heading(measure.id, say(measure.label), true)}
                  {comparing ? (
                    <>
                      <th scope="col" className="end wide">
                        {say(text.before)}
                      </th>
                      <th scope="col" className="end wide">
                        {say(text.change)}
                      </th>
                    </>
                  ) : null}
                </Cells>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const name = rowName(row, data.group, language, say);
              const open = opened === row.key;
              return (
                <tr
                  key={row.key}
                  className={open ? 'opens report-open' : 'opens'}
                  onClick={(event) => {
                    if (!(event.target as HTMLElement).closest('a, button') && !getSelection()?.toString()) {
                      view.set({ row: open ? undefined : row.key });
                    }
                  }}
                >
                  <td>
                    <button
                      type="button"
                      className="report-row"
                      aria-expanded={open}
                      title={say(text.open)}
                      onClick={() => view.set({ row: open ? undefined : row.key })}
                    >
                      <bdi>{name}</bdi>
                    </button>
                  </td>
                  {view.shown.map((measure) => (
                    <Cells key={measure.id}>
                      <td className="end">{show(row.values[measure.id], measure)}</td>
                      {comparing ? (
                        <>
                          <td className="end wide report-soft">{show(row.earlier?.[measure.id], measure)}</td>
                          <td className="end wide">
                            <Moved
                              now={row.values[measure.id]}
                              earlier={row.earlier?.[measure.id]}
                              goodWhen={measure.goodWhen}
                            />
                          </td>
                        </>
                      ) : null}
                    </Cells>
                  ))}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{say(text.total)}</th>
              {view.shown.map((measure) => (
                <Cells key={measure.id}>
                  <td className="end">
                    <strong>{show(data.total.values[measure.id], measure)}</strong>
                  </td>
                  {comparing ? (
                    <>
                      <td className="end wide report-soft">{show(data.total.earlier?.[measure.id], measure)}</td>
                      <td className="end wide">
                        <Moved
                          now={data.total.values[measure.id]}
                          earlier={data.total.earlier?.[measure.id]}
                          goodWhen={measure.goodWhen}
                        />
                      </td>
                    </>
                  ) : null}
                </Cells>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {data.more > 0 ? (
        <p className="report-more">
          {formatValue(data.more, { kind: 'number' }, language)} {say(text.more)}
        </p>
      ) : null}
    </section>
  );
}

const Cells = ({ children }: { children: ReactNode }) => <>{children}</>;

/** The records behind one row, a page at a time, each opening its own screen where it has one. */
function Records({
  report,
  answer,
  query,
  row,
  file,
  close,
}: {
  report: ReportSummary;
  answer: Answer;
  query: URLSearchParams;
  row: string;
  file: (format: 'csv' | 'xlsx') => string;
  close: () => void;
}) {
  const { say, at, language, money, date, number } = useDashboard();
  const asked = new URLSearchParams(query);
  asked.set('key', row);
  const items = useList<Item>(at(`/reports/${report.id}/records?${asked}`));
  const place = useRef<HTMLElement>(null);
  // Opening a row brings what is behind it into view; nothing is set here, only scrolled.
  useEffect(() => {
    place.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);
  const found = answer.rows.find((each) => each.key === row);
  const name = found ? rowName(found, answer.group, language, say) : row;
  const cell = (value: RecordValue, column: Column): ReactNode => {
    if (value == null) return '–';
    if (typeof value === 'object') return <bdi>{value[language] || value.en || value.ar || ''}</bdi>;
    if (column.kind === 'money' && typeof value === 'number') return money(value, answer.currency);
    if (column.kind === 'number' && typeof value === 'number') return number(value);
    if (column.kind === 'date' && typeof value === 'string') return date(value);
    return <bdi>{value}</bdi>;
  };
  const columns = answer.records.columns;
  return (
    <section ref={place} className="panel report-records" aria-label={`${say(answer.records.label)} · ${name}`}>
      <header className="panel-head">
        <h2>
          {say(answer.records.label)} · <bdi>{name}</bdi>
        </h2>
        <div className="report-files" role="group" aria-label={say(text.exportRecords)}>
          <a className="button button-quiet" href={file('csv')} download>
            <FileText aria-hidden size={15} />
            {say(text.csv)}
          </a>
          <a className="button button-quiet" href={file('xlsx')} download>
            <FileSpreadsheet aria-hidden size={15} />
            {say(text.excel)}
          </a>
          <Button look="quiet" title={say(text.close)} aria-label={say(text.close)} onClick={close}>
            <X aria-hidden size={16} />
          </Button>
        </div>
      </header>
      <List
        label={`${say(answer.records.label)} · ${name}`}
        from={items}
        {...(columns.length > 0 && items.data?.some((item) => item.link)
          ? { open: (item: Item) => item.link ?? '' }
          : {})}
        empty={<Empty title={say(text.noRecords)} />}
        columns={columns.map((column, index) => ({
          label: say(column.label),
          show: (item: Item) => cell(item.values[column.id] ?? null, column),
          end: column.kind === 'money' || column.kind === 'number',
          // On a phone: the first column and the amounts.
          wide: index > 0 && column.kind !== 'money',
        }))}
      />
    </section>
  );
}

/** The address of a report showing the same range, for a figure or a breakdown elsewhere to open it. */
export function reportLink(id: string, range: Range, extra: Record<string, string> = {}) {
  const query = new URLSearchParams(extra);
  if (range.period !== OPENS_WITH.period) query.set('period', range.period);
  if (range.period === 'custom') {
    if (range.from) query.set('from', range.from);
    if (range.to) query.set('to', range.to);
  }
  if (range.compare !== OPENS_WITH.compare) query.set('compare', range.compare);
  for (const [filter, values] of Object.entries(range.filters)) {
    if (values.length > 0) query.append('filter', `${filter}:${values.join(',')}`);
  }
  const rest = query.toString();
  return `/reports/${id}${rest ? `?${rest}` : ''}`;
}
