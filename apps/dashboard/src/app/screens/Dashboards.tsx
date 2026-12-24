import {
  api,
  Badge,
  BreakdownChart,
  Button,
  Choices,
  Dialog,
  Empty,
  Field,
  FigureChart,
  FigureTiles,
  Form,
  List,
  Page,
  Panel,
  Problem,
  RangeDefaults,
  RangePicker,
  ReportPart,
  Select,
  Switch,
  useApi,
  useDashboard,
  useRange,
  type Loaded,
  type Range,
  type Text,
} from '@commerce/ui';
import { ArrowDown, ArrowUp, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { areas } from '../text.js';
import { reportLink, type ReportSummary } from './Reports.js';

const text = {
  title: { en: 'Dashboards', ar: 'لوحات المعلومات' },
  note: {
    en: 'The figures you look at most, arranged your way. Shared ones are the whole store’s; your own only you see.',
    ar: 'الأرقام التي تتابعها أكثر، مرتبة كما تريد. المشتركة للمتجر كله، والخاصة بك لا يراها غيرك.',
  },
  make: { en: 'New dashboard', ar: 'لوحة جديدة' },
  name: { en: 'Name', ar: 'الاسم' },
  nameNote: { en: 'Such as “Sales this week”', ar: 'مثل «مبيعات هذا الأسبوع»' },
  shared: { en: 'Shared with the store', ar: 'مشتركة مع المتجر' },
  sharedNote: {
    en: 'Everyone in the store can open it. People see only the figures their role includes.',
    ar: 'يستطيع كل من في المتجر فتحها، ويرى كل شخص ما يشمله دوره من الأرقام فقط.',
  },
  own: { en: 'Only you', ar: 'لك فقط' },
  seenBy: { en: 'Who sees it', ar: 'من يراها' },
  parts: { en: 'Parts', ar: 'الأجزاء' },
  changed: { en: 'Changed', ar: 'آخر تعديل' },
  none: { en: 'No dashboards yet', ar: 'لا توجد لوحات بعد' },
  noneNote: {
    en: 'Make one from the figures of the apps this store uses: sales, orders, customers and more.',
    ar: 'أنشئ لوحة من أرقام تطبيقات المتجر: المبيعات والطلبات والعملاء وغيرها.',
  },
  back: { en: 'Dashboards', ar: 'لوحات المعلومات' },
  edit: { en: 'Edit', ar: 'تعديل' },
  save: { en: 'Save', ar: 'حفظ' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  saved: { en: 'Dashboard saved', ar: 'تم حفظ اللوحة' },
  made: { en: 'Dashboard made', ar: 'تم إنشاء اللوحة' },
  remove: { en: 'Delete dashboard', ar: 'حذف اللوحة' },
  removeNote: {
    en: 'It goes for good, for everyone who could open it. The figures themselves stay.',
    ar: 'ستُحذف نهائيًا لكل من يستطيع فتحها، وتبقى الأرقام نفسها كما هي.',
  },
  removed: { en: 'Dashboard deleted', ar: 'تم حذف اللوحة' },
  opensWith: {
    en: 'It opens with the period and filters chosen above. Changing them while looking changes nothing for others.',
    ar: 'تُفتح بالفترة والتصفية المختارة أعلاه. تغييرها أثناء العرض لا يغير شيئًا للآخرين.',
  },
  empty: { en: 'Nothing on this dashboard yet', ar: 'لا شيء في هذه اللوحة بعد' },
  emptyNote: { en: 'Add figures, charts and breakdowns to it.', ar: 'أضف إليها أرقامًا ورسومًا وتقسيمات.' },
  emptyView: { en: 'Someone with the right to change it can add parts.', ar: 'يستطيع من يملك حق تعديلها إضافة أجزاء.' },
  add: { en: 'Add a part', ar: 'إضافة جزء' },
  kind: { en: 'Show', ar: 'المعروض' },
  figures: { en: 'Figures', ar: 'أرقام' },
  chart: { en: 'Over time', ar: 'عبر الزمن' },
  breakdown: { en: 'Parts of a total', ar: 'أجزاء من مجموع' },
  pick: { en: 'Which figures', ar: 'الأرقام' },
  pickNote: { en: 'Up to six, side by side.', ar: 'حتى ستة أرقام متجاورة.' },
  figure: { en: 'Figure', ar: 'الرقم' },
  total: { en: 'Total', ar: 'المجموع' },
  look: { en: 'Look', ar: 'الشكل' },
  area: { en: 'Area', ar: 'مساحة' },
  line: { en: 'Line', ar: 'خط' },
  bars: { en: 'Bars', ar: 'أشرطة' },
  donut: { en: 'Ring', ar: 'حلقة' },
  table: { en: 'Table', ar: 'جدول' },
  width: { en: 'Width', ar: 'العرض' },
  third: { en: 'Third', ar: 'الثلث' },
  half: { en: 'Half', ar: 'النصف' },
  full: { en: 'Full', ar: 'كامل' },
  move: { en: 'Drag to move', ar: 'اسحب للنقل' },
  earlier: { en: 'Move earlier', ar: 'نقل إلى الأمام' },
  later: { en: 'Move later', ar: 'نقل إلى الخلف' },
  takeOff: { en: 'Take off', ar: 'إزالة' },
  locked: { en: 'You can’t see this', ar: 'لا يمكنك رؤية هذا' },
  lockedNote: {
    en: 'Its app is off, or your role does not include it.',
    ar: 'تطبيقه متوقف، أو أن دورك لا يشمله.',
  },
  report: { en: 'Open the report', ar: 'فتح التقرير' },
  by: { en: 'by', ar: 'حسب' },
  ownFilter: { en: 'its own', ar: 'خاص به' },
  nothingToAdd: {
    en: 'There is nothing of this kind you can see yet.',
    ar: 'لا يوجد من هذا النوع ما يمكنك رؤيته بعد.',
  },
} satisfies Record<string, Text>;

type Width = 'third' | 'half' | 'full';
type Part =
  | { key: string; kind: 'figures'; width: Width; ids: string[] }
  | { key: string; kind: 'chart'; width: Width; id: string; look: 'line' | 'area' }
  | { key: string; kind: 'breakdown'; width: Width; id: string; as: 'bars' | 'donut' | 'table'; limit: number }
  | {
      key: string;
      kind: 'report';
      width: Width;
      id: string;
      group: string;
      measures: string[];
      filters: Record<string, string[]>;
      show: 'chart' | 'numbers';
    };

interface Summary {
  id: string;
  name: string;
  shared: boolean;
  mine: boolean;
  canEdit: boolean;
  updatedAt: string;
}
interface Detail extends Summary {
  parts: Part[];
  view: Range;
}
interface Catalog {
  figures: { id: string; label: Text; about: Text; kind: 'period' | 'now'; chart: boolean; filters: string[] }[];
  breakdowns: { id: string; label: Text; about: Text; filters: string[] }[];
  filters: { id: string; label: Text; choices: { key: string; name: Partial<Text> }[] }[];
}
/** The catalog with the reports the person may read, which report parts (pinned charts) show. */
type Known = Catalog & { reports: ReportSummary[] };

const WIDTHS: Width[] = ['third', 'half', 'full'];
/** The keys of the address that say the range; cleared once the range shown is the one saved. */
const RANGE_KEYS = ['period', 'from', 'to', 'compare', 'filter'];

export function Dashboards({ rest: [id] }: { rest: string[] }) {
  return id ? <OneDashboard key={id} id={id} /> : <AllDashboards />;
}

function AllDashboards() {
  const { say, at, go, can, date, notify } = useDashboard();
  const list = useApi<(Summary & { parts: number })[]>(at('/dashboards'));
  const [making, setMaking] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const make = () => {
    setName('');
    setShared(false);
    setMaking(true);
  };
  return (
    <Page
      title={say(text.title)}
      note={say(text.note)}
      actions={
        <Button look="main" onClick={make}>
          <Plus aria-hidden size={16} />
          {say(text.make)}
        </Button>
      }
    >
      <Panel>
        <List
          label={say(text.title)}
          from={{ ...list, more: undefined, loadingMore: false }}
          open={(row) => `/dashboards/${row.id}`}
          empty={
            <Empty title={say(text.none)} action={<Button onClick={make}>{say(text.make)}</Button>}>
              {say(text.noneNote)}
            </Empty>
          }
          columns={[
            { label: say(text.name), show: (row) => <bdi>{row.name}</bdi> },
            {
              label: say(text.seenBy),
              show: (row) =>
                row.shared ? <Badge tone="good">{say(text.shared)}</Badge> : <Badge>{say(text.own)}</Badge>,
            },
            { label: say(text.parts), show: (row) => row.parts, end: true, wide: true },
            { label: say(text.changed), show: (row) => date(row.updatedAt), end: true, wide: true },
          ]}
        />
      </Panel>
      {making ? (
        <Dialog title={say(text.make)} onClose={() => setMaking(false)}>
          <Form
            saveLabel={say(text.make)}
            onCancel={() => setMaking(false)}
            save={async () => {
              const made = await api<Detail>('POST', at('/dashboards'), { name, shared });
              notify(say(text.made));
              go(`/dashboards/${made.id}?edit=1`);
            }}
          >
            {(errors) => (
              <>
                <Field label={say(text.name)} hint={say(text.nameNote)} error={errors['name']}>
                  {(props) => (
                    <input {...props} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
                  )}
                </Field>
                {can('dashboards.edit') ? <SharedSwitch on={shared} onChange={setShared} /> : null}
              </>
            )}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}

/** Choices under a name, read out together. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="plain field">
      <legend className="legend">{label}</legend>
      {children}
    </fieldset>
  );
}

function SharedSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { say } = useDashboard();
  return (
    <div className="switch-row">
      <div>
        <strong>{say(text.shared)}</strong>
        <p>{say(text.sharedNote)}</p>
      </div>
      <Switch label={say(text.shared)} on={on} onChange={onChange} />
    </div>
  );
}

function OneDashboard({ id }: { id: string }) {
  const { say, at, query, path, go } = useDashboard();
  const detail = useApi<Detail>(at(`/dashboards/${id}`));
  const asked = useApi<Catalog>(at('/figures/catalog'));
  const sorted = useInMenuOrder(asked);
  const reports = useApi<ReportSummary[]>(at('/reports'));
  const catalog = {
    ...sorted,
    data: sorted.data && reports.data ? { ...sorted.data, reports: reports.data } : undefined,
    error: sorted.error ?? reports.error,
    reload: () => (sorted.error ? sorted.reload() : reports.reload()),
  };
  const filterNames = useMemo(
    () => Object.fromEntries((catalog.data?.filters ?? []).map((filter) => [filter.id, filter.label])),
    [catalog.data],
  );
  const range = detail.data?.view;
  const defaults = useMemo(() => (range ? { range, filterNames } : undefined), [range, filterNames]);

  if ((detail.error && !detail.data) || (catalog.error && !catalog.data)) {
    const error = (detail.error ?? catalog.error)!;
    return (
      <Page title={say(text.title)} back={{ to: '/dashboards', label: say(text.back) }}>
        <Problem error={error} retry={() => (detail.error ? detail.reload() : catalog.reload())} />
      </Page>
    );
  }
  if (!detail.data || !catalog.data || !defaults) {
    return (
      <Page title={<span className="blank blank-title" />} back={{ to: '/dashboards', label: say(text.back) }}>
        <div className="board" aria-busy>
          <div className="panel board-part board-full board-waiting" />
        </div>
      </Page>
    );
  }
  const editing = detail.data.canEdit && query.get('edit') === '1';
  const leave = (extra: string[] = []) => {
    const after = new URLSearchParams(query);
    for (const key of ['edit', ...extra]) after.delete(key);
    const rest = after.toString();
    go(rest ? `${path}?${rest}` : path, { replace: true });
  };
  return (
    <RangeDefaults.Provider value={defaults}>
      {editing ? (
        <Editing
          dashboard={detail.data}
          catalog={catalog.data}
          done={(saved) => {
            if (saved) detail.set(saved);
            // What was shown is now what it opens with, so the address need not say it any more.
            leave(saved ? RANGE_KEYS : []);
          }}
        />
      ) : (
        <Viewing dashboard={detail.data} catalog={catalog.data} />
      )}
    </RangeDefaults.Provider>
  );
}

/** What can be added, in the order of the menu's business areas, as Home shows them: sales before customers. */
function useInMenuOrder(asked: Loaded<Catalog>): Loaded<Catalog> {
  const { store } = useDashboard();
  const data = asked.data;
  const sorted = useMemo(() => {
    if (!data) return undefined;
    const order = Object.keys(areas);
    const place = (id: string) => {
      const area = store.modules.find((module) => module.id === id.split('.')[0])?.area ?? '';
      return order.includes(area) ? order.indexOf(area) : order.length;
    };
    const byArea = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => place(a.id) - place(b.id));
    return { figures: byArea(data.figures), breakdowns: byArea(data.breakdowns), filters: byArea(data.filters) };
  }, [data, store.modules]);
  return { ...asked, data: sorted };
}

/** The filters any part on the dashboard can be narrowed by. */
function filtersFor(parts: Part[], catalog: Known) {
  const taken = new Set(
    parts.flatMap((part) =>
      part.kind === 'figures'
        ? part.ids.flatMap((id) => catalog.figures.find((each) => each.id === id)?.filters ?? [])
        : part.kind === 'chart'
          ? (catalog.figures.find((each) => each.id === part.id)?.filters ?? [])
          : part.kind === 'report'
            ? (catalog.reports.find((each) => each.id === part.id)?.filters ?? [])
            : (catalog.breakdowns.find((each) => each.id === part.id)?.filters ?? []),
    ),
  );
  return catalog.filters.filter((filter) => taken.has(filter.id));
}

/** Where each figure and breakdown has its detail: the report, grouped the same way, over the same range. */
function useReportLinks(reports: ReportSummary[]) {
  const [range] = useRange();
  return useMemo(() => {
    const figures: Record<string, string> = {};
    const breakdowns: Record<string, string> = {};
    for (const report of reports) {
      for (const measure of report.measures) {
        if (measure.figure && !figures[measure.figure]) {
          figures[measure.figure] = reportLink(
            report.id,
            range,
            measure.id === report.measures[0]!.id ? {} : { chart: measure.id },
          );
        }
      }
      for (const group of report.groups) {
        if (group.breakdown && !breakdowns[group.breakdown]) {
          breakdowns[group.breakdown] = reportLink(report.id, range, { group: group.id });
        }
      }
    }
    return { figures, breakdowns };
  }, [reports, range]);
}

function Viewing({ dashboard, catalog }: { dashboard: Detail; catalog: Known }) {
  const { say, query, path, go } = useDashboard();
  const links = useReportLinks(catalog.reports);
  const edit = () => {
    const after = new URLSearchParams(query);
    after.set('edit', '1');
    go(`${path}?${after}`, { replace: true });
  };
  return (
    <Page
      title={<bdi>{dashboard.name}</bdi>}
      back={{ to: '/dashboards', label: say(text.back) }}
      actions={
        <>
          <Badge tone={dashboard.shared ? 'good' : 'neutral'}>{say(dashboard.shared ? text.shared : text.own)}</Badge>
          {dashboard.canEdit ? (
            <Button onClick={edit}>
              <Pencil aria-hidden size={15} />
              {say(text.edit)}
            </Button>
          ) : null}
        </>
      }
    >
      {dashboard.parts.length === 0 ? (
        <Panel>
          <Empty
            title={say(text.empty)}
            action={dashboard.canEdit ? <Button onClick={edit}>{say(text.add)}</Button> : undefined}
          >
            {say(dashboard.canEdit ? text.emptyNote : text.emptyView)}
          </Empty>
        </Panel>
      ) : (
        <div className="stack">
          <RangePicker filters={filtersFor(dashboard.parts, catalog)} />
          <div className="board">
            {dashboard.parts.map((part) => (
              <div key={part.key} className={`board-part board-${part.width}`}>
                <PartView part={part} catalog={catalog} links={links} />
              </div>
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}

/** One part, or a closed panel where the person may not see it. */
function PartView({
  part,
  catalog,
  links = { figures: {}, breakdowns: {} },
}: {
  part: Part;
  catalog: Known;
  links?: ReturnType<typeof useReportLinks>;
}) {
  const { say, language } = useDashboard();
  const [range] = useRange();
  const ids = part.kind === 'figures' ? part.ids : [part.id];
  const known =
    part.kind === 'breakdown' ? catalog.breakdowns : part.kind === 'report' ? catalog.reports : catalog.figures;
  const seen = ids.filter((id) => known.some((each) => each.id === id));
  if (seen.length === 0) {
    return (
      <Panel>
        <Empty title={say(text.locked)}>{say(text.lockedNote)}</Empty>
      </Panel>
    );
  }
  if (part.kind === 'figures') {
    return (
      <Panel>
        <FigureTiles ids={seen} to={links.figures} />
      </Panel>
    );
  }
  if (part.kind === 'report') {
    // Its own filters, named; one the dashboard also sets is this part's own, and says so.
    const own = Object.entries(part.filters).map(([id, keys]) => {
      const filter = catalog.filters.find((each) => each.id === id);
      const names = keys.map((key) => {
        const choice = filter?.choices.find((each) => each.key === key);
        return choice ? choice.name[language] || choice.name.en || choice.name.ar || key : key;
      });
      const clash = range.filters[id] !== undefined;
      return `${filter ? say(filter.label) : id}: ${names.join(language === 'ar' ? '، ' : ', ')}${clash ? ` (${say(text.ownFilter)})` : ''}`;
    });
    const view = { ...range, filters: { ...range.filters, ...part.filters } };
    return (
      <ReportPart
        id={part.id}
        group={part.group}
        measures={part.measures}
        filters={part.filters}
        show={part.show}
        {...(own.length > 0 ? { filterNote: own.join(' · ') } : {})}
        more={{
          to: reportLink(part.id, view, { group: part.group, show: part.measures.join(',') }),
          label: say(text.report),
        }}
      />
    );
  }
  const report = part.kind === 'chart' ? links.figures[part.id] : links.breakdowns[part.id];
  const more = report ? { more: { to: report, label: say(text.report) } } : {};
  if (part.kind === 'chart') return <FigureChart id={part.id} area={part.look === 'area'} {...more} />;
  return <BreakdownChart id={part.id} as={part.as} limit={part.limit} {...more} />;
}

/** The name of a part, as the edit bar shows it. */
function partName(part: Part, catalog: Known, say: (text: Text) => string) {
  const label = (id: string) => {
    const found = [...catalog.figures, ...catalog.breakdowns].find((each) => each.id === id);
    return found ? say(found.label) : say(text.locked);
  };
  if (part.kind === 'report') {
    const report = catalog.reports.find((each) => each.id === part.id);
    if (!report) return say(text.locked);
    const group = report.groups.find((each) => each.id === part.group);
    return group ? `${say(report.label)} ${say(text.by)} ${say(group.label)}` : say(report.label);
  }
  return part.kind === 'figures' ? part.ids.map(label).join(', ') : label(part.id);
}

function Editing({ dashboard, catalog, done }: { dashboard: Detail; catalog: Known; done: (saved?: Detail) => void }) {
  const { say, at, can, go, notify } = useDashboard();
  const [range] = useRange();
  const [name, setName] = useState(dashboard.name);
  const [shared, setShared] = useState(dashboard.shared);
  const [parts, setParts] = useState(dashboard.parts);
  const [dialog, setDialog] = useState<'add' | 'remove'>();
  const [dragging, setDragging] = useState<string>();

  const move = (key: string, to: number) => {
    const from = parts.findIndex((part) => part.key === key);
    if (from < 0 || to < 0 || to >= parts.length || from === to) return;
    const next = [...parts];
    const [part] = next.splice(from, 1);
    next.splice(to, 0, part!);
    setParts(next);
  };
  const change = (key: string, width: Width) =>
    setParts(parts.map((part) => (part.key === key ? { ...part, width } : part)));
  const over = (event: DragEvent, key: string) => {
    if (!dragging || dragging === key) return;
    event.preventDefault();
    move(
      dragging,
      parts.findIndex((part) => part.key === key),
    );
  };

  return (
    <Page
      title={<bdi>{name || dashboard.name}</bdi>}
      back={{ to: '/dashboards', label: say(text.back) }}
      actions={
        <Button look="danger" onClick={() => setDialog('remove')}>
          <Trash2 aria-hidden size={15} />
          {say(text.remove)}
        </Button>
      }
    >
      <div className="stack">
        <Panel>
          <div className="panel-body">
            <Form
              saveLabel={say(text.save)}
              onCancel={() => done()}
              save={async () => {
                const saved = await api<Detail>('PATCH', at(`/dashboards/${dashboard.id}`), {
                  name,
                  parts,
                  view: range,
                  ...(can('dashboards.edit') ? { shared } : {}),
                });
                notify(say(text.saved));
                done(saved);
              }}
            >
              {(errors) => (
                <>
                  <Field label={say(text.name)} error={errors['name']}>
                    {(props) => (
                      <input {...props} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
                    )}
                  </Field>
                  {can('dashboards.edit') ? <SharedSwitch on={shared} onChange={setShared} /> : null}
                  <RangePicker filters={filtersFor(parts, catalog)} />
                  <p className="form-note">{say(text.opensWith)}</p>
                </>
              )}
            </Form>
          </div>
        </Panel>
        <div className="board" data-editing>
          {parts.map((part, index) => (
            <div
              key={part.key}
              className={`board-part board-${part.width}`}
              data-dragging={dragging === part.key || undefined}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', part.key);
                setDragging(part.key);
              }}
              onDragOver={(event) => over(event, part.key)}
              onDrop={(event) => event.preventDefault()}
              onDragEnd={() => setDragging(undefined)}
            >
              <div className="part-edit">
                <span className="part-grip" title={say(text.move)}>
                  <GripVertical aria-hidden size={16} />
                </span>
                <strong>{partName(part, catalog, say)}</strong>
                <Select
                  aria-label={say(text.width)}
                  value={part.width}
                  onChange={(event) => change(part.key, event.target.value as Width)}
                >
                  {WIDTHS.map((width) => (
                    <option key={width} value={width}>
                      {say(text[width])}
                    </option>
                  ))}
                </Select>
                <Button
                  look="quiet"
                  aria-label={say(text.earlier)}
                  title={say(text.earlier)}
                  disabled={index === 0}
                  onClick={() => move(part.key, index - 1)}
                >
                  <ArrowUp aria-hidden size={15} />
                </Button>
                <Button
                  look="quiet"
                  aria-label={say(text.later)}
                  title={say(text.later)}
                  disabled={index === parts.length - 1}
                  onClick={() => move(part.key, index + 1)}
                >
                  <ArrowDown aria-hidden size={15} />
                </Button>
                <Button
                  look="quiet"
                  aria-label={say(text.takeOff)}
                  title={say(text.takeOff)}
                  onClick={() => setParts(parts.filter((other) => other.key !== part.key))}
                >
                  <Trash2 aria-hidden size={15} />
                </Button>
              </div>
              <PartView part={part} catalog={catalog} />
            </div>
          ))}
          <button type="button" className="board-part board-full board-add" onClick={() => setDialog('add')}>
            <Plus aria-hidden size={18} />
            {say(text.add)}
          </button>
        </div>
      </div>
      {dialog === 'add' ? (
        <AddPart
          catalog={catalog}
          close={() => setDialog(undefined)}
          add={(part) => {
            setParts([...parts, part]);
            setDialog(undefined);
          }}
        />
      ) : null}
      {dialog === 'remove' ? (
        <Dialog title={say(text.remove)} onClose={() => setDialog(undefined)}>
          <Form
            look="danger"
            saveLabel={say(text.remove)}
            onCancel={() => setDialog(undefined)}
            save={async () => {
              await api('DELETE', at(`/dashboards/${dashboard.id}`));
              notify(say(text.removed));
              go('/dashboards', { replace: true });
            }}
          >
            {() => <p>{say(text.removeNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}

function AddPart({ catalog, close, add }: { catalog: Catalog; close: () => void; add: (part: Part) => void }) {
  const { say } = useDashboard();
  const charts = catalog.figures.filter((figure) => figure.chart);
  const [kind, setKind] = useState<Exclude<Part['kind'], 'report'>>('figures');
  const [ids, setIds] = useState<string[]>([]);
  const [chart, setChart] = useState(charts[0]?.id ?? '');
  const [look, setLook] = useState<'area' | 'line'>('area');
  const [breakdown, setBreakdown] = useState(catalog.breakdowns[0]?.id ?? '');
  const [as, setAs] = useState<'bars' | 'donut' | 'table'>('bars');
  const [width, setWidth] = useState<Width>('full');
  const choose = (next: Exclude<Part['kind'], 'report'>) => {
    setKind(next);
    setWidth(next === 'figures' ? 'full' : 'half');
  };
  const nothing =
    (kind === 'figures' && catalog.figures.length === 0) ||
    (kind === 'chart' && charts.length === 0) ||
    (kind === 'breakdown' && catalog.breakdowns.length === 0);
  return (
    <Dialog title={say(text.add)} onClose={close}>
      <Form
        saveLabel={say(text.add)}
        onCancel={close}
        disabled={nothing || (kind === 'figures' && ids.length === 0)}
        save={async () => {
          const key = crypto.randomUUID();
          add(
            kind === 'figures'
              ? { key, kind, width, ids }
              : kind === 'chart'
                ? { key, kind, width, id: chart, look }
                : { key, kind, width, id: breakdown, as, limit: 8 },
          );
        }}
      >
        {() => (
          <>
            <Group label={say(text.kind)}>
              <Choices
                label={say(text.kind)}
                value={kind}
                onChange={choose}
                options={[
                  { value: 'figures', label: say(text.figures) },
                  { value: 'chart', label: say(text.chart) },
                  { value: 'breakdown', label: say(text.breakdown) },
                ]}
              />
            </Group>
            {nothing ? <p className="form-note">{say(text.nothingToAdd)}</p> : null}
            {kind === 'figures' && !nothing ? (
              <fieldset className="plain picks">
                <legend className="legend">{say(text.pick)}</legend>
                {catalog.figures.map((figure) => (
                  <label key={figure.id} className="check">
                    <input
                      type="checkbox"
                      checked={ids.includes(figure.id)}
                      disabled={!ids.includes(figure.id) && ids.length >= 6}
                      onChange={(event) =>
                        setIds(event.target.checked ? [...ids, figure.id] : ids.filter((id) => id !== figure.id))
                      }
                    />
                    <span>
                      {say(figure.label)}
                      <small>{say(figure.about)}</small>
                    </span>
                  </label>
                ))}
                <p>{say(text.pickNote)}</p>
              </fieldset>
            ) : null}
            {kind === 'chart' && !nothing ? (
              <>
                <Field
                  label={say(text.figure)}
                  hint={say(charts.find((each) => each.id === chart)?.about ?? text.figure)}
                >
                  {(props) => (
                    <Select {...props} value={chart} onChange={(event) => setChart(event.target.value)}>
                      {charts.map((figure) => (
                        <option key={figure.id} value={figure.id}>
                          {say(figure.label)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Group label={say(text.look)}>
                  <Choices
                    label={say(text.look)}
                    value={look}
                    onChange={setLook}
                    options={[
                      { value: 'area', label: say(text.area) },
                      { value: 'line', label: say(text.line) },
                    ]}
                  />
                </Group>
              </>
            ) : null}
            {kind === 'breakdown' && !nothing ? (
              <>
                <Field
                  label={say(text.total)}
                  hint={say(catalog.breakdowns.find((each) => each.id === breakdown)?.about ?? text.total)}
                >
                  {(props) => (
                    <Select {...props} value={breakdown} onChange={(event) => setBreakdown(event.target.value)}>
                      {catalog.breakdowns.map((each) => (
                        <option key={each.id} value={each.id}>
                          {say(each.label)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Group label={say(text.look)}>
                  <Choices
                    label={say(text.look)}
                    value={as}
                    onChange={setAs}
                    options={[
                      { value: 'bars', label: say(text.bars) },
                      { value: 'donut', label: say(text.donut) },
                      { value: 'table', label: say(text.table) },
                    ]}
                  />
                </Group>
              </>
            ) : null}
            {!nothing ? (
              <Group label={say(text.width)}>
                <Choices
                  label={say(text.width)}
                  value={width}
                  onChange={setWidth}
                  options={WIDTHS.map((each) => ({ value: each, label: say(text[each]) }))}
                />
              </Group>
            ) : null}
          </>
        )}
      </Form>
    </Dialog>
  );
}
