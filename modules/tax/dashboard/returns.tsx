import {
  api,
  ApiError,
  Badge,
  Button,
  Dialog,
  Empty,
  Facts,
  Field,
  Form,
  Link,
  moneyFromInput,
  Page,
  Panel,
  Ready,
  Select,
  useApi,
  useDashboard,
  type Text,
  type Tone,
} from '@commerce/ui';
import { Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

type State = 'filed' | 'due' | 'open';

interface Period {
  startsOn: string;
  endsOn: string;
  state: State;
  dueOn: string | null;
  net: number;
}

interface Row {
  box: string;
  label: Text;
  values: Record<string, number | null>;
  source: 'documents' | 'authority' | 'total' | 'adjustments';
  adjustable: string[];
  documents: number;
  note?: Text;
}

interface Section {
  id: string;
  title: Text;
  columns: { id: string; label: Text }[];
  rows: Row[];
}

interface Adjustment {
  id: string;
  box: string;
  column: string;
  amount: number;
  note: string;
}

interface Return extends Period {
  scheme: 'ae_vat' | 'sa_vat' | 'in_gst';
  name: Text;
  taxName: Text;
  currency: string;
  seller: { taxNumber: string; legalName: string; placeName: Text };
  sections: Section[];
  adjustments: Adjustment[];
  unplaced: number;
  adjustmentsNet: number;
  filed: {
    reference: string;
    by: string;
    at: string;
    entry: { id: string; number: string | null } | null;
  } | null;
  blockers: Text[];
  canUndo: boolean;
}

interface BoxDocument {
  id: string;
  kind: 'invoice' | 'credit_note' | 'bill' | 'supplier_credit';
  number: string | null;
  date: string;
  party: string;
  cancelled: boolean;
  values: Record<string, number | null>;
  path: string;
}

interface Account {
  id: string;
  code: string;
  name: Partial<Record<string, string>>;
  type: string;
  archived: boolean;
}

const words = {
  title: { en: 'Tax returns', ar: 'الإقرارات الضريبية' },
  note: {
    en: 'Each period’s return, worked out from posted invoices and bills. File it with the authority, then mark it filed here: its tax moves into what is due and the period is locked for tax.',
    ar: 'إقرار كل فترة من الفواتير المرحّلة. قدّمه للجهة الضريبية ثم سجّل تقديمه هنا: تنتقل ضريبته إلى المستحق وتُقفل الفترة ضريبياً.',
  },
  notRegistered: { en: 'Not registered for tax yet', ar: 'غير مسجل ضريبياً بعد' },
  notRegisteredNote: {
    en: 'Save the store’s tax registration in Invoicing, Tax rates. Returns start from its first tax period.',
    ar: 'احفظ التسجيل الضريبي للمتجر في الفواتير، نسب الضريبة. تبدأ الإقرارات من أول فترة ضريبية فيه.',
  },
  openRegistration: { en: 'Open tax rates', ar: 'فتح نسب الضريبة' },
  noPeriods: { en: 'No tax periods yet', ar: 'لا توجد فترات ضريبية بعد' },
  noPeriodsNote: {
    en: 'The first period starts on the day the registration gives.',
    ar: 'تبدأ أول فترة في اليوم المحدد في التسجيل.',
  },
  period: { en: 'Period', ar: 'الفترة' },
  state: { en: 'Status', ar: 'الحالة' },
  dueOn: { en: 'File by', ar: 'آخر موعد للتقديم' },
  net: { en: 'Net tax', ar: 'صافي الضريبة' },
  filed: { en: 'Filed', ar: 'مقدَّم' },
  due: { en: 'To file', ar: 'للتقديم' },
  open: { en: 'Running', ar: 'جارية' },
  late: { en: 'Late', ar: 'متأخر' },
  toPay: { en: 'To pay', ar: 'للدفع' },
  toGetBack: { en: 'To get back', ar: 'للاسترداد' },
  box: { en: 'Box', ar: 'الخانة' },
  description: { en: 'Description', ar: 'الوصف' },
  fromAuthority: { en: 'From the authority', ar: 'من الجهة الضريبية' },
  documentsIn: { en: 'Documents in box {box}', ar: 'المستندات في الخانة {box}' },
  showDocuments: { en: 'Show the documents in box {box}', ar: 'عرض المستندات في الخانة {box}' },
  noDocuments: { en: 'No documents in this box', ar: 'لا توجد مستندات في هذه الخانة' },
  date: { en: 'Date', ar: 'التاريخ' },
  number: { en: 'Number', ar: 'الرقم' },
  party: { en: 'Customer or supplier', ar: 'العميل أو المورد' },
  cancelled: { en: 'cancelled', ar: 'ملغاة' },
  draft: { en: 'Draft', ar: 'مسودة' },
  adjustments: { en: 'Adjustments', ar: 'التعديلات' },
  noAdjustments: {
    en: 'None. Add one for what the documents do not show, such as bad debt relief or the figures the authority fills in, with a note saying why.',
    ar: 'لا شيء. أضف تعديلاً لما لا تُظهره المستندات، مثل إعفاء الديون المعدومة أو الأرقام التي تملؤها الجهة الضريبية، مع ملاحظة بالسبب.',
  },
  addAdjustment: { en: 'Add adjustment', ar: 'إضافة تعديل' },
  column: { en: 'Column', ar: 'العمود' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  amountHint: {
    en: 'Below nothing takes off, such as -150.',
    ar: 'القيمة السالبة تطرح، مثل ‎-150.',
  },
  why: { en: 'Why', ar: 'السبب' },
  remove: { en: 'Remove adjustment in box {box}', ar: 'حذف التعديل في الخانة {box}' },
  added: { en: 'Adjustment added', ar: 'تمت إضافة التعديل' },
  removed: { en: 'Adjustment removed', ar: 'تم حذف التعديل' },
  badAmount: { en: 'Enter an amount, such as 150 or -150', ar: 'أدخل مبلغاً، مثل 150 أو ‎-150' },
  notReady: { en: 'Not ready to file', ar: 'غير جاهز للتقديم' },
  unplaced: { en: 'Lines the return cannot place', ar: 'أسطر لا يعرف الإقرار مكانها' },
  file: { en: 'Mark filed', ar: 'تسجيل التقديم' },
  fileNote: {
    en: 'File this return with the authority first; nothing is sent from here. Marking it filed keeps its boxes as they are now, posts one entry dated {day} that moves the period’s tax into what is due, and locks tax through {day}.',
    ar: 'قدّم هذا الإقرار للجهة الضريبية أولاً؛ لا يُرسل شيء من هنا. تسجيل التقديم يحفظ خاناته كما هي، ويرحّل قيداً واحداً بتاريخ {day} ينقل ضريبة الفترة إلى المستحق، ويقفل الضريبة حتى {day}.',
  },
  reference: { en: 'Reference from the authority', ar: 'المرجع من الجهة الضريبية' },
  referenceHint: { en: 'Such as the acknowledgement number. Optional.', ar: 'مثل رقم الإشعار. اختياري.' },
  adjustmentAccount: { en: 'Account for the adjustments', ar: 'حساب التعديلات' },
  adjustmentAccountHint: {
    en: 'The adjustments change what is due by {amount}: the entry puts that against this account, such as bad debts.',
    ar: 'تغيّر التعديلات المستحق بمقدار {amount}: يقيّد القيد هذا المبلغ على هذا الحساب، مثل الديون المعدومة.',
  },
  chooseAccount: { en: 'Choose an account', ar: 'اختر حساباً' },
  filedNotice: { en: 'Return marked filed', ar: 'تم تسجيل تقديم الإقرار' },
  undo: { en: 'Undo filing', ar: 'التراجع عن التقديم' },
  undoNote: {
    en: 'Its entry is reversed and tax is unlocked back to the return before it, so the period can be corrected and marked filed again. The authority is not told: file any correction there too.',
    ar: 'يُعكس قيده ويُفتح قفل الضريبة حتى الإقرار السابق، لتصحيح الفترة وتسجيل تقديمها من جديد. لا تُبلَّغ الجهة الضريبية: قدّم أي تصحيح لديها أيضاً.',
  },
  undone: { en: 'Filing undone', ar: 'تم التراجع عن التقديم' },
  filedBy: { en: 'Marked filed by', ar: 'سجّل التقديم' },
  filedAt: { en: 'On', ar: 'في' },
  entry: { en: 'Entry', ar: 'القيد' },
  excel: { en: 'Excel', ar: 'Excel' },
  excelIn: { en: 'Excel ({language})', ar: 'Excel ‏({language})' },
  seller: { en: 'Registered as', ar: 'مسجل باسم' },
} satisfies Record<string, Text>;

const LANGUAGE_NAMES = { en: 'English', ar: 'العربية' } as const;
const STATE_TONES: Record<State, Tone> = { filed: 'good', due: 'waiting', open: 'neutral' };

const filled = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));

/** "October 2026", or "October – December 2026" for a quarter. */
function usePeriodName() {
  const { language } = useDashboard();
  const locale = language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB';
  const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const monthYear = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (period: { startsOn: string; endsOn: string }) => {
    const start = new Date(`${period.startsOn}T00:00:00Z`);
    const end = new Date(`${period.endsOn}T00:00:00Z`);
    if (period.startsOn.slice(0, 7) === period.endsOn.slice(0, 7)) return monthYear.format(start);
    const from = start.getUTCFullYear() === end.getUTCFullYear() ? month.format(start) : monthYear.format(start);
    return `${from} – ${monthYear.format(end)}`;
  };
}

export function Returns({ rest: [startsOn] }: { rest: string[] }) {
  return startsOn ? <ReturnPage startsOn={startsOn} /> : <ReturnList />;
}

function NetText({ net, currency }: { net: number; currency?: string }) {
  const { say, money } = useDashboard();
  return (
    <>
      {money(Math.abs(net), currency)}
      <span className="soft"> · {say(net >= 0 ? words.toPay : words.toGetBack)}</span>
    </>
  );
}

function StateBadge({ period, today }: { period: Period; today: string }) {
  const { say } = useDashboard();
  const late = period.state === 'due' && period.dueOn !== null && period.dueOn < today;
  return <Badge tone={late ? 'bad' : STATE_TONES[period.state]}>{say(late ? words.late : words[period.state])}</Badge>;
}

const todayIn = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

function ReturnList() {
  const { say, at, date, store } = useDashboard();
  const periods = useApi<Period[]>(at('/tax/returns'));
  const periodName = usePeriodName();
  const today = todayIn(store.timeZone);
  const notRegistered = periods.error?.code === 'TAX_NOT_REGISTERED';
  return (
    <Page title={say(words.title)} note={say(words.note)}>
      <Panel>
        {notRegistered ? (
          <Empty
            title={say(words.notRegistered)}
            action={
              <Link className="button button-plain" to="/tax-rates">
                {say(words.openRegistration)}
              </Link>
            }
          >
            {say(words.notRegisteredNote)}
          </Empty>
        ) : (
          <Ready from={periods}>
            {(rows) =>
              rows.length === 0 ? (
                <Empty title={say(words.noPeriods)}>{say(words.noPeriodsNote)}</Empty>
              ) : (
                <div className="table-scroll">
                  <table className="table" aria-label={say(words.title)}>
                    <thead>
                      <tr>
                        <th scope="col">{say(words.period)}</th>
                        <th scope="col">{say(words.state)}</th>
                        <th scope="col" className="wide">
                          {say(words.dueOn)}
                        </th>
                        <th scope="col" className="end">
                          {say(words.net)}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((period) => (
                        <tr key={period.startsOn}>
                          <td>
                            <Link to={`/tax-returns/${period.startsOn}`}>{periodName(period)}</Link>
                          </td>
                          <td>
                            <StateBadge period={period} today={today} />
                          </td>
                          <td className="wide">{period.dueOn ? date(period.dueOn) : '–'}</td>
                          <td className="end">
                            <NetText net={period.net} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            }
          </Ready>
        )}
      </Panel>
    </Page>
  );
}

function ReturnPage({ startsOn }: { startsOn: string }) {
  const { say, at, date, time, can, money, store, notify } = useDashboard();
  const found = useApi<Return>(at(`/tax/returns/${startsOn}`));
  const periodName = usePeriodName();
  const [dialog, setDialog] = useState<'file' | 'undo' | 'adjust' | { box: Row; section: Section } | null>(null);
  const canFile = can('tax.file');
  const today = todayIn(store.timeZone);
  const languages = store.languages.length ? store.languages : (['en'] as const);
  const title = found.data ? `${say(found.data.name)} · ${periodName(found.data)}` : say(words.title);
  const removeAdjustment = async (id: string) => {
    await api('DELETE', at(`/tax/returns/${startsOn}/adjustments/${id}`));
    notify(say(words.removed));
    found.reload();
  };
  const ret = found.data;
  const actions = ret ? (
    <>
      {languages.map((language) => (
        <a
          key={language}
          className="button button-plain"
          href={`/api${at(`/tax/returns/${startsOn}/xlsx?language=${language}`)}`}
          download
        >
          {languages.length > 1 ? filled(say(words.excelIn), { language: LANGUAGE_NAMES[language] }) : say(words.excel)}
        </a>
      ))}
      {canFile && ret.canUndo ? (
        <Button look="danger" onClick={() => setDialog('undo')}>
          {say(words.undo)}
        </Button>
      ) : null}
      {canFile && ret.state !== 'filed' && ret.blockers.length === 0 ? (
        <Button look="main" onClick={() => setDialog('file')}>
          {say(words.file)}
        </Button>
      ) : null}
    </>
  ) : undefined;
  return (
    <Page
      title={title}
      back={{ to: '/tax-returns', label: say(words.title) }}
      note={ret ? <StateBadge period={ret} today={today} /> : undefined}
      actions={actions}
    >
      <Ready from={found}>
        {(ret) => {
          const adjustable = ret.state !== 'filed' && canFile;
          const columnName = (box: string, column: string) => {
            const section = ret.sections.find((each) => each.rows.some((row) => row.box === box));
            return section?.columns.find((each) => each.id === column)?.label;
          };
          return (
            <div className="stack">
              {ret.state !== 'filed' && ret.blockers.length > 0 ? (
                <Panel title={say(words.notReady)}>
                  <ul className="panel-body tax-blockers">
                    {ret.blockers.map((each) => (
                      <li key={each.en}>{say(each)}</li>
                    ))}
                  </ul>
                </Panel>
              ) : null}
              <Panel>
                <div className="panel-body">
                  <Facts
                    className="registration-facts"
                    items={[
                      [say(words.net), <NetText key="n" net={ret.net} currency={ret.currency} />],
                      [say(words.seller), `${ret.seller.legalName} · ${ret.seller.taxNumber}`],
                      ...(ret.dueOn ? [[say(words.dueOn), date(ret.dueOn)] as [string, ReactNode]] : []),
                      ...(ret.filed
                        ? [
                            [say(words.filedBy), ret.filed.by] as [string, ReactNode],
                            [say(words.filedAt), time(ret.filed.at)] as [string, ReactNode],
                            ...(ret.filed.reference
                              ? [
                                  [say(words.reference), <bdi key="r">{ret.filed.reference}</bdi>] as [
                                    string,
                                    ReactNode,
                                  ],
                                ]
                              : []),
                            ...(ret.filed.entry
                              ? [
                                  [
                                    say(words.entry),
                                    <Link key="e" to={`/journal-entries/${ret.filed.entry.id}`}>
                                      <bdi dir="ltr">{ret.filed.entry.number}</bdi>
                                    </Link>,
                                  ] as [string, ReactNode],
                                ]
                              : []),
                          ]
                        : []),
                    ]}
                  />
                </div>
              </Panel>
              {ret.sections.map((section) => (
                <Panel key={section.id} title={say(section.title)}>
                  <div className="table-scroll">
                    <table className="table tax-boxes">
                      <thead>
                        <tr>
                          <th scope="col" className="tax-box">
                            {say(words.box)}
                          </th>
                          <th scope="col">{say(words.description)}</th>
                          {section.columns.map((column) => (
                            <th key={column.id} scope="col" className="end">
                              {say(column.label)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {section.rows.map((row) => (
                          <tr key={row.box} className={row.source === 'total' ? 'tax-total' : undefined}>
                            <td className="tax-box">
                              {row.documents > 0 ? (
                                <button
                                  type="button"
                                  className="link-button"
                                  aria-label={filled(say(words.showDocuments), { box: row.box })}
                                  onClick={() => setDialog({ box: row, section })}
                                >
                                  <bdi dir="ltr">{boxNumber(row.box)}</bdi>
                                </button>
                              ) : (
                                <bdi dir="ltr">{boxNumber(row.box)}</bdi>
                              )}
                            </td>
                            <td className="wrap">
                              {say(row.label)}
                              {row.note ? <span className="tax-note soft">{say(row.note)}</span> : null}
                            </td>
                            {section.columns.map((column) => {
                              const value = row.values[column.id];
                              return (
                                <td key={column.id} className="end">
                                  {value === null || value === undefined ? '' : money(value, ret.currency)}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              ))}
              <Panel
                title={say(words.adjustments)}
                action={
                  adjustable ? (
                    <Button onClick={() => setDialog('adjust')}>{say(words.addAdjustment)}</Button>
                  ) : undefined
                }
              >
                {ret.adjustments.length === 0 ? (
                  <p className="panel-body soft">{say(words.noAdjustments)}</p>
                ) : (
                  <div className="table-scroll">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">{say(words.box)}</th>
                          <th scope="col">{say(words.column)}</th>
                          <th scope="col" className="wide">
                            {say(words.why)}
                          </th>
                          <th scope="col" className="end">
                            {say(words.amount)}
                          </th>
                          {adjustable ? (
                            <th scope="col">
                              <span className="visually-hidden">{say({ en: 'Remove', ar: 'حذف' })}</span>
                            </th>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody>
                        {ret.adjustments.map((each) => {
                          const column = columnName(each.box, each.column);
                          return (
                            <tr key={each.id}>
                              <td>
                                {boxNumber(each.box) ? (
                                  <bdi dir="ltr">{boxNumber(each.box)}</bdi>
                                ) : (
                                  say(rowLabel(ret, each.box))
                                )}
                              </td>
                              <td>{column ? say(column) : each.column}</td>
                              <td className="wide wrap">{each.note}</td>
                              <td className="end">{money(each.amount, ret.currency)}</td>
                              {adjustable ? (
                                <td className="end">
                                  <Button
                                    look="quiet"
                                    aria-label={filled(say(words.remove), { box: each.box })}
                                    onClick={() => void removeAdjustment(each.id)}
                                  >
                                    <Trash2 aria-hidden size={16} />
                                  </Button>
                                </td>
                              ) : null}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
              {dialog === 'adjust' ? (
                <AdjustDialog
                  ret={ret}
                  onClose={() => setDialog(null)}
                  onSaved={() => {
                    setDialog(null);
                    found.reload();
                  }}
                />
              ) : null}
              {dialog === 'file' ? (
                <FileDialog
                  ret={ret}
                  onClose={() => setDialog(null)}
                  onSaved={() => {
                    setDialog(null);
                    found.reload();
                  }}
                />
              ) : null}
              {dialog === 'undo' ? (
                <UndoDialog
                  startsOn={ret.startsOn}
                  onClose={() => setDialog(null)}
                  onSaved={() => {
                    setDialog(null);
                    found.reload();
                  }}
                />
              ) : null}
              {dialog && typeof dialog === 'object' ? (
                <BoxDialog
                  startsOn={ret.startsOn}
                  currency={ret.currency}
                  row={dialog.box}
                  section={dialog.section}
                  onClose={() => setDialog(null)}
                />
              ) : null}
            </div>
          );
        }}
      </Ready>
    </Page>
  );
}

const KIND_WORDS: Record<BoxDocument['kind'], Text> = {
  invoice: { en: 'Invoice', ar: 'فاتورة' },
  credit_note: { en: 'Credit note', ar: 'إشعار دائن' },
  bill: { en: 'Bill', ar: 'فاتورة مورد' },
  supplier_credit: { en: 'Supplier credit', ar: 'إشعار دائن من مورد' },
};

function BoxDialog({
  startsOn,
  currency,
  row,
  section,
  onClose,
}: {
  startsOn: string;
  currency: string;
  row: Row;
  section: Section;
  onClose: () => void;
}) {
  const { say, at, date, money } = useDashboard();
  const documents = useApi<BoxDocument[]>(at(`/tax/returns/${startsOn}/documents?box=${encodeURIComponent(row.box)}`));
  const columns = section.columns.filter((column) => row.values[column.id] !== null);
  return (
    <Dialog title={filled(say(words.documentsIn), { box: row.box.split(':')[0]! })} onClose={onClose}>
      <div className="dialog-body stack">
        <p className="soft">{say(row.label)}</p>
        <Ready from={documents}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="soft">{say(words.noDocuments)}</p>
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">{say(words.date)}</th>
                      <th scope="col">{say(words.number)}</th>
                      <th scope="col" className="wide">
                        {say(words.party)}
                      </th>
                      {columns.map((column) => (
                        <th key={column.id} scope="col" className="end">
                          {say(column.label)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((each) => (
                      <tr key={`${each.id}-${each.cancelled}`}>
                        <td>{date(each.date)}</td>
                        <td>
                          <Link to={each.path} onClick={onClose}>
                            {say(KIND_WORDS[each.kind])} <bdi dir="ltr">{each.number ?? say(words.draft)}</bdi>
                          </Link>
                          {each.cancelled ? <span className="soft"> · {say(words.cancelled)}</span> : null}
                        </td>
                        <td className="wide">{each.party}</td>
                        {columns.map((column) => {
                          const value = each.values[column.id];
                          return (
                            <td key={column.id} className="end">
                              {value === null || value === undefined ? '' : money(value, currency)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Ready>
      </div>
    </Dialog>
  );
}

/** The number a box has on the form, or nothing for a total the form leaves unnumbered. */
function boxNumber(box: string) {
  return /^\d/.test(box) ? box.split(':')[0]! : '';
}

function rowLabel(ret: Return, box: string) {
  for (const section of ret.sections) {
    const row = section.rows.find((each) => each.box === box);
    if (row) return row.label;
  }
  return { en: box, ar: box };
}

function AdjustDialog({ ret, onClose, onSaved }: { ret: Return; onClose: () => void; onSaved: () => void }) {
  const { say, at, notify } = useDashboard();
  const choices = ret.sections.flatMap((section) =>
    section.rows.flatMap((row) =>
      row.adjustable.map((column) => ({
        key: `${row.box}|${column}`,
        box: row.box,
        column,
        label: `${boxNumber(row.box) ? `${boxNumber(row.box)} · ` : ''}${say(row.label)} · ${say(section.columns.find((each) => each.id === column)?.label ?? { en: column, ar: column })}`,
      })),
    ),
  );
  const [chosen, setChosen] = useState(choices[0]?.key ?? '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const save = async () => {
    const minor = moneyFromInput(amount.trim().replace(/^−/, '-').replace(/^-/, ''), ret.currency);
    if (minor === null || minor === 0) {
      throw new ApiError(422, 'INVALID_INPUT', say(words.badAmount), { amount: say(words.badAmount) });
    }
    const choice = choices.find((each) => each.key === chosen)!;
    const negative = /^[-−]/.test(amount.trim());
    await api('POST', at(`/tax/returns/${ret.startsOn}/adjustments`), {
      box: choice.box,
      column: choice.column,
      amount: negative ? -minor : minor,
      note,
    });
    notify(say(words.added));
    onSaved();
  };
  return (
    <Dialog title={say(words.addAdjustment)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(words.addAdjustment)} onCancel={onClose}>
          {(errors) => (
            <>
              <Field label={say(words.box)} error={errors['box'] ?? errors['column']}>
                {(props) => (
                  <Select {...props} value={chosen} onChange={(event) => setChosen(event.target.value)}>
                    {choices.map((each) => (
                      <option key={each.key} value={each.key}>
                        {each.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field
                label={`${say(words.amount)} (${ret.currency})`}
                hint={say(words.amountHint)}
                error={errors['amount']}
              >
                {(props) => (
                  <input
                    {...props}
                    inputMode="decimal"
                    dir="ltr"
                    className="input-short"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                )}
              </Field>
              <Field label={say(words.why)} error={errors['note']}>
                {(props) => (
                  <textarea
                    {...props}
                    rows={2}
                    maxLength={300}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                )}
              </Field>
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

function FileDialog({ ret, onClose, onSaved }: { ret: Return; onClose: () => void; onSaved: () => void }) {
  const { say, own, at, notify, date, money } = useDashboard();
  const needsAccount = ret.adjustmentsNet !== 0;
  const accounts = useApi<Account[]>(needsAccount ? at('/accounting/accounts') : null);
  const [reference, setReference] = useState('');
  const [accountId, setAccountId] = useState('');
  const save = async () => {
    await api('POST', at(`/tax/returns/${ret.startsOn}/file`), {
      reference,
      accountId: needsAccount ? accountId || null : null,
    });
    notify(say(words.filedNotice));
    onSaved();
  };
  return (
    <Dialog title={say(words.file)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(words.file)} onCancel={onClose}>
          {(errors) => (
            <>
              <p>{filled(say(words.fileNote), { day: date(ret.endsOn) })}</p>
              <p>
                <strong>
                  <NetText net={ret.net} currency={ret.currency} />
                </strong>
              </p>
              <Field label={say(words.reference)} hint={say(words.referenceHint)} error={errors['reference']}>
                {(props) => (
                  <input
                    {...props}
                    maxLength={60}
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                  />
                )}
              </Field>
              {needsAccount ? (
                <Field
                  label={say(words.adjustmentAccount)}
                  hint={filled(say(words.adjustmentAccountHint), { amount: money(ret.adjustmentsNet, ret.currency) })}
                  error={errors['accountId']}
                >
                  {(props) => (
                    <Select {...props} value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                      <option value="">{say(words.chooseAccount)}</option>
                      {(accounts.data ?? [])
                        .filter((account) => !account.archived && account.type !== 'tax')
                        .map((account) => (
                          <option key={account.id} value={account.id}>
                            {`${account.code} ${own(account.name)}`}
                          </option>
                        ))}
                    </Select>
                  )}
                </Field>
              ) : null}
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

function UndoDialog({ startsOn, onClose, onSaved }: { startsOn: string; onClose: () => void; onSaved: () => void }) {
  const { say, at, notify } = useDashboard();
  const save = async () => {
    await api('POST', at(`/tax/returns/${startsOn}/undo`));
    notify(say(words.undone));
    onSaved();
  };
  return (
    <Dialog title={say(words.undo)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(words.undo)} look="danger" onCancel={onClose}>
          {() => <p>{say(words.undoNote)}</p>}
        </Form>
      </div>
    </Dialog>
  );
}
