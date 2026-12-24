import {
  api,
  ApiError,
  Badge,
  Button,
  Choices,
  Dialog,
  Empty,
  Facts,
  Field,
  Form,
  Link,
  List,
  moneyFromInput,
  moneyToInput,
  Page,
  Panel,
  queryOf,
  Ready,
  SearchBox,
  Select,
  useApi,
  useDashboard,
  useList,
  type Text,
} from '@commerce/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { AdvanceDialog, AdvanceList, RecordAdvanceDialog, useAdvances, words as advanceWords } from './advances.js';
import {
  dayAfter,
  filled,
  KINDS,
  lineAmounts,
  SIDES,
  StateBadge,
  text,
  thousandthsOf,
  todayIn,
  useAccountName,
  useDay,
  type Account,
  type Advance,
  type Document,
  type DocumentRow,
  type Kind,
  type Side,
  type Registration,
  type Supplier,
  type Tax,
  TAX_NUMBER_WORDS,
} from './shared.js';

const words = {
  code: { en: 'HSN/SAC', ar: 'HSN/SAC' },
  badCode: { en: 'An HSN or SAC code is 4 to 8 digits', ar: 'رمز HSN أو SAC من 4 إلى 8 أرقام' },
  reverseCharge: { en: '{tax}, reverse charge: not in the total', ar: '{tax}، احتساب عكسي: ليست ضمن الإجمالي' },
  placeOfSupply: { en: 'Place of supply', ar: 'مكان التوريد' },
  noState: {
    en: 'No state yet: add it in the tax details, as the place of supply decides CGST and SGST or IGST',
    ar: 'لا توجد ولاية بعد: أضفها في البيانات الضريبية، فمكان التوريد يحدد CGST وSGST أو IGST',
  },
  taxDetails: { en: 'Tax details', ar: 'البيانات الضريبية' },
  taxDetailsNote: {
    en: 'The customer’s own tax number, if registered, and in India the state their supplies go to.',
    ar: 'الرقم الضريبي للعميل إن كان مسجلاً، وفي الهند الولاية التي تُورَّد إليها.',
  },
  state: { en: 'State', ar: 'الولاية' },
  noneState: { en: 'Not chosen', ar: 'غير محددة' },
  taxInvoice: { en: 'Tax invoice', ar: 'فاتورة ضريبية' },
  taxDetailsSaved: { en: 'Tax details saved', ar: 'تم حفظ البيانات الضريبية' },
  newInvoice: { en: 'New invoice', ar: 'فاتورة جديدة' },
  newBill: { en: 'New bill', ar: 'فاتورة مورد جديدة' },
  search: { en: 'Search by number, reference or name', ar: 'البحث بالرقم أو المرجع أو الاسم' },
  allKinds: { en: 'All kinds', ar: 'كل الأنواع' },
  owedState: { en: 'Owed', ar: 'مستحقة' },
  noneSales: { en: 'No invoices yet', ar: 'لا توجد فواتير بعد' },
  noneSalesNote: {
    en: 'Make an invoice for a customer. Posting it puts it in the ledger and shows what is owed.',
    ar: 'أنشئ فاتورة لعميل. ترحيلها يسجلها في الدفاتر ويُظهر المستحق.',
  },
  nonePurchases: { en: 'No bills yet', ar: 'لا توجد فواتير موردين بعد' },
  nonePurchasesNote: {
    en: 'Enter a bill from a supplier. Posting it puts it in the ledger and shows what you owe.',
    ar: 'أدخل فاتورة من مورد. ترحيلها يسجلها في الدفاتر ويُظهر ما عليك.',
  },
  noMatch: { en: 'Nothing matches', ar: 'لا يوجد ما يطابق' },
  noMatchNote: { en: 'Try another word, status or kind.', ar: 'جرّب كلمة أو حالة أو نوعاً آخر.' },
  terms: { en: 'Payment terms', ar: 'شروط الدفع' },
  onReceipt: { en: 'On receipt', ar: 'عند الاستلام' },
  inDays: { en: 'In {n} days', ar: 'خلال {n} يوماً' },
  ownDate: { en: 'Another day', ar: 'يوم آخر' },
  change: { en: 'Change', ar: 'تغيير' },
  choose: { en: 'Choose', ar: 'اختيار' },
  searchParty: { en: 'Search by name, email or phone', ar: 'البحث بالاسم أو البريد أو الهاتف' },
  nobody: { en: 'Nobody matches', ar: 'لا يوجد من يطابق' },
  noSuppliers: {
    en: 'Add suppliers under Suppliers first.',
    ar: 'أضف الموردين من شاشة الموردين أولاً.',
  },
  lines: { en: 'Lines', ar: 'البنود' },
  addLine: { en: 'Add line', ar: 'إضافة بند' },
  removeLine: { en: 'Remove line {n}', ar: 'حذف البند {n}' },
  removeColumn: { en: 'Remove', ar: 'حذف' },
  lineLabel: { en: '{field}, line {n}', ar: '{field}، البند {n}' },
  chooseAccount: { en: 'Choose an account', ar: 'اختر حساباً' },
  badAmount: { en: 'Enter an amount, such as 12.50', ar: 'أدخل مبلغاً، مثل 12.50' },
  badQuantity: { en: 'Enter a quantity, such as 1 or 2.5', ar: 'أدخل كمية، مثل 1 أو 2.5' },
  saveDraft: { en: 'Save draft', ar: 'حفظ كمسودة' },
  savedDraft: { en: 'Draft saved', ar: 'تم حفظ المسودة' },
  post: { en: 'Post', ar: 'ترحيل' },
  postedDone: { en: 'Posted', ar: 'تم الترحيل' },
  postNote: {
    en: 'Posting gives it its number and puts it in the ledger. After that it can only be cancelled or credited.',
    ar: 'الترحيل يمنحها رقمها ويسجلها في الدفاتر. بعد ذلك يمكن إلغاؤها أو إصدار إشعار دائن لها فقط.',
  },
  removeDraft: { en: 'Delete draft', ar: 'حذف المسودة' },
  removeDraftNote: { en: 'The draft is deleted for good.', ar: 'تُحذف المسودة نهائياً.' },
  removed: { en: 'Draft deleted', ar: 'تم حذف المسودة' },
  emptyTotal: { en: 'The total must be more than nothing.', ar: 'يجب أن يكون الإجمالي أكبر من صفر.' },
  against: { en: 'Against', ar: 'مقابل' },
  pay: { en: 'Record payment', ar: 'تسجيل دفعة' },
  refund: { en: 'Record refund', ar: 'تسجيل استرداد' },
  paidDone: { en: 'Payment recorded', ar: 'تم تسجيل الدفعة' },
  refundDone: { en: 'Refund recorded', ar: 'تم تسجيل الاسترداد' },
  moneyAccount: { en: 'Paid through', ar: 'الدفع عبر' },
  creditNote: { en: 'Credit note', ar: 'إشعار دائن' },
  supplierCredit: { en: 'Supplier credit', ar: 'إشعار دائن من المورد' },
  useCredit: { en: 'Use a credit', ar: 'استخدام رصيد دائن' },
  credit: { en: 'Credit or advance', ar: 'إشعار دائن أو دفعة مقدمة' },
  usedDone: { en: 'Credit taken off', ar: 'تم خصم الرصيد الدائن' },
  noCredits: {
    en: 'No credit notes or advances left to use.',
    ar: 'لا توجد إشعارات دائنة أو دفعات مقدمة متبقية.',
  },
  left: { en: '{amount} left', ar: 'المتبقي {amount}' },
  putBack: { en: 'Put back', ar: 'إرجاع' },
  putBackDone: { en: 'Credit put back', ar: 'تم إرجاع الرصيد الدائن' },
  cancelDocument: { en: 'Cancel', ar: 'إلغاء' },
  cancelTitle: { en: 'Cancel {number}', ar: 'إلغاء {number}' },
  cancelNote: {
    en: 'Its ledger entry is reversed on the day you choose, and nothing is owed on it any more. It keeps its number.',
    ar: 'يُعكس قيدها في اليوم الذي تختاره، ولا يعود عليها شيء مستحق. وتحتفظ برقمها.',
  },
  cancelledDone: { en: 'Cancelled', ar: 'تم الإلغاء' },
  keep: { en: 'Keep it', ar: 'الإبقاء عليها' },
  settledNote: {
    en: 'To cancel it, first cancel its payments and put its credits back.',
    ar: 'لإلغائها، ألغِ دفعاتها وأرجع أرصدتها الدائنة أولاً.',
  },
  payments: { en: 'Payments', ar: 'الدفعات' },
  refunds: { en: 'Refunds', ar: 'المبالغ المستردة' },
  noPayments: { en: 'Nothing paid yet.', ar: 'لم يُدفع شيء بعد.' },
  cancelPayment: { en: 'Cancel payment', ar: 'إلغاء الدفعة' },
  cancelPaymentNote: {
    en: 'Its ledger entry is reversed on the day you choose, and the amount is owed again.',
    ar: 'يُعكس قيدها في اليوم الذي تختاره، ويعود المبلغ مستحقاً.',
  },
  paymentCancelled: { en: 'Payment cancelled', ar: 'تم إلغاء الدفعة' },
  cancelledBadge: { en: 'Cancelled', ar: 'ملغاة' },
  credits: { en: 'Credits', ar: 'الأرصدة الدائنة' },
  usedOn: { en: 'Taken off', ar: 'خُصم من' },
  pdf: { en: 'PDF', ar: 'PDF' },
  pdfIn: { en: 'PDF in {language}', ar: 'PDF بـ{language}' },
  postedAt: { en: 'Posted', ar: 'تاريخ الترحيل' },
  cancelledAt: { en: 'Cancelled', ar: 'تاريخ الإلغاء' },
  cancelEntry: { en: 'Cancelling entry', ar: 'قيد الإلغاء' },
  readOnly: {
    en: 'People who may make these can change this draft.',
    ar: 'يمكن لمن يحق لهم إنشاؤها تعديل هذه المسودة.',
  },
} satisfies Record<string, Text>;

const LANGUAGE_NAMES = { en: 'English', ar: 'العربية' } as const;

type StateChoice = '' | 'draft' | 'open' | 'overdue' | 'paid' | 'cancelled' | 'advances';

export function Documents({ side, rest: [id] }: { side: Side; rest: string[] }) {
  if (id === 'new') return <DocumentEditor side={side} />;
  return id ? <ExistingDocument key={id} side={side} id={id} /> : <DocumentList side={side} />;
}

export const Invoices = ({ rest }: { rest: string[] }) => <Documents side="sales" rest={rest} />;
export const Bills = ({ rest }: { rest: string[] }) => <Documents side="purchases" rest={rest} />;

function DocumentList({ side }: { side: Side }) {
  const { say, go, query, can } = useDashboard();
  const info = SIDES[side];
  const search = query.get('search') ?? '';
  const state = (query.get('state') ?? '') as StateChoice;
  const kind = (query.get('kind') ?? '') as Kind | '';
  const advances = state === 'advances';
  const [recording, setRecording] = useState(false);
  const show = (change: object) =>
    go(`${info.path}${queryOf({ search, state, kind: advances ? '' : kind, ...change })}`, { replace: true });
  const add = !can(info.permission) ? undefined : advances ? (
    <Button look="main" onClick={() => setRecording(true)}>
      {say(advanceWords.record)}
    </Button>
  ) : (
    <Button look="main" onClick={() => go(`${info.path}/new`)}>
      {say(side === 'sales' ? words.newInvoice : words.newBill)}
    </Button>
  );
  return (
    <Page title={say(info.title)} actions={add}>
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(text.status)}
            value={state}
            onChange={(value) => show({ state: value, advance: '' })}
            options={[
              { value: '', label: say(text.all) },
              { value: 'draft', label: say({ en: 'Drafts', ar: 'المسودات' }) },
              { value: 'open', label: say(words.owedState) },
              { value: 'overdue', label: say({ en: 'Overdue', ar: 'متأخرة' }) },
              { value: 'paid', label: say({ en: 'Settled', ar: 'مسددة' }) },
              { value: 'cancelled', label: say({ en: 'Cancelled', ar: 'ملغاة' }) },
              { value: 'advances', label: say(advanceWords.advances) },
            ]}
          />
          <div className="toolbar-end">
            {advances ? null : (
              <Select aria-label={say(text.kind)} value={kind} onChange={(event) => show({ kind: event.target.value })}>
                <option value="">{say(words.allKinds)}</option>
                {info.kinds.map((each) => (
                  <option key={each} value={each}>
                    {say(KINDS[each].label)}
                  </option>
                ))}
              </Select>
            )}
            <SearchBox
              label={say(advances ? advanceWords.search : words.search)}
              value={search}
              onChange={(value) => show({ search: value })}
            />
          </div>
        </div>
        {advances ? (
          <AdvanceRows
            side={side}
            search={search}
            recording={recording}
            stopRecording={() => setRecording(false)}
            close={() => show({ advance: '' })}
          />
        ) : (
          <DocumentRows side={side} search={search} state={state} kind={kind} add={add} />
        )}
      </Panel>
    </Page>
  );
}

function DocumentRows({
  side,
  search,
  state,
  kind,
  add,
}: {
  side: Side;
  search: string;
  state: StateChoice;
  kind: Kind | '';
  add: ReactNode;
}) {
  const { say, at, money } = useDashboard();
  const day = useDay();
  const info = SIDES[side];
  const listed = useList<DocumentRow>(at(`${info.api}${queryOf({ search, state, kind })}`));
  return (
    <List
      label={say(info.title)}
      from={listed}
      open={(document) => `${info.path}/${document.id}`}
      columns={[
        {
          label: say(text.number),
          show: (document) =>
            document.number ? <bdi dir="ltr">{document.number}</bdi> : say({ en: 'Draft', ar: 'مسودة' }),
        },
        { label: say(info.party), show: (document) => <span className="memo">{document.party.name}</span> },
        { label: say(text.date), wide: true, show: (document) => day(document.date) },
        {
          label: say(text.kind),
          wide: true,
          show: (document) =>
            KINDS[document.kind].credit ? (
              <Badge>{say(KINDS[document.kind].label)}</Badge>
            ) : (
              say(KINDS[document.kind].label)
            ),
        },
        { label: say(text.status), show: (document) => <StateBadge document={document} /> },
        {
          label: say(text.total),
          end: true,
          wide: true,
          show: (document) => money(document.total, document.currency),
        },
        {
          label: say(text.owed),
          end: true,
          show: (document) =>
            document.open ? money(document.open, document.currency) : <span className="soft">–</span>,
        },
      ]}
      empty={
        search || state || kind ? (
          <Empty title={say(words.noMatch)}>{say(words.noMatchNote)}</Empty>
        ) : (
          <Empty title={say(side === 'sales' ? words.noneSales : words.nonePurchases)} action={add}>
            {say(side === 'sales' ? words.noneSalesNote : words.nonePurchasesNote)}
          </Empty>
        )
      }
    />
  );
}

/** "Paid in advance": the side's advances, the one open in the address, and recording a new one. */
function AdvanceRows({
  side,
  search,
  recording,
  stopRecording,
  close,
}: {
  side: Side;
  search: string;
  recording: boolean;
  stopRecording: () => void;
  close: () => void;
}) {
  const { query } = useDashboard();
  const info = SIDES[side];
  const listed = useAdvances(side, search);
  const advance = query.get('advance');
  const [picking, setPicking] = useState(false);
  const [party, setParty] = useState<{ id: string; name: string } | null>(null);
  return (
    <>
      <AdvanceList
        side={side}
        search={search}
        listed={listed}
        open={(row) => `${info.path}${queryOf({ state: 'advances', search, advance: row.id })}`}
      />
      {advance ? <AdvanceDialog side={side} id={advance} onClose={close} onDone={listed.reload} /> : null}
      {recording ? (
        <RecordAdvanceDialog
          side={side}
          party={party}
          choose={() => setPicking(true)}
          onClose={() => {
            setParty(null);
            stopRecording();
          }}
          onDone={listed.reload}
        />
      ) : null}
      {picking ? (
        <PartyDialog
          side={side}
          onChoose={(chosen) => {
            setParty(chosen);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}

function ExistingDocument({ side, id }: { side: Side; id: string }) {
  const { at, say, can } = useDashboard();
  const info = SIDES[side];
  const document = useApi<Document>(at(`${info.api}/${id}`));
  if (document.data) {
    return document.data.status === 'draft' && can(info.permission) ? (
      <DocumentEditor side={side} document={document.data} />
    ) : (
      <DocumentView side={side} document={document.data} reload={document.reload} />
    );
  }
  return (
    <Page title={say(info.title)} back={{ to: info.path, label: say(info.title) }}>
      <Ready from={document}>{() => null}</Ready>
    </Page>
  );
}

// The editor --------------------------------------------------------------------------------------------------------

/** Keeps each line's place in the grid while lines are added and removed. */
let lineKeys = 0;
const nextLineKey = () => ++lineKeys;

interface LineDraft {
  key: number;
  description: string;
  quantity: string;
  unitPrice: string;
  accountId: string;
  taxId: string;
  /** India: the HSN or SAC code. */
  code: string;
}

/** The customer or supplier on a document, with where they are, for the place of supply. */
interface PartyChoice {
  id: string;
  name: string;
  country?: string | null;
  region?: string | null;
}

/**
 * Whether a supply in India goes to another state, as the server decides it: a party abroad, or in another state. A
 * supplier with no country is at home; one with no state counts as in the store's own until one is chosen.
 */
function crossesStates(registration: Registration | undefined, party: PartyChoice | null) {
  const home = registration?.scheme === 'in_gst' ? registration.registered?.place : null;
  if (!home || !party) return false;
  if (party.country && party.country !== 'IN') return true;
  return !!party.region && party.region !== home;
}

const TERMS = [0, 15, 30, 45, 60];

function DocumentEditor({ side, document }: { side: Side; document?: Document }) {
  const { say, own, at, go, notify, store, money, reloadScreen, query, language } = useDashboard();
  const named = useAccountName();
  const info = SIDES[side];
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const taxes = useApi<Tax[]>(at('/invoicing/taxes'));
  const registration = useApi<Registration>(at('/invoicing/tax-registration'));
  const india = registration.data?.scheme === 'in_gst' && !!registration.data.registered;
  const currency = document?.currency ?? store.currency;
  const today = todayIn(store.timeZone);
  const askedKind = query.get('kind');

  const [kind, setKind] = useState<Kind>(
    document?.kind ?? (askedKind && info.kinds.includes(askedKind as Kind) ? (askedKind as Kind) : info.kinds[0]),
  );
  const [party, setParty] = useState<PartyChoice | null>(
    document
      ? {
          id: document.party.id,
          name: document.party.name,
          country: document.party.country,
          region: document.party.region,
        }
      : null,
  );
  const [details, setDetails] = useState(false);
  const [date, setDate] = useState(document?.date ?? today);
  const [dueDate, setDueDate] = useState(document?.dueDate ?? today);
  const [terms, setTerms] = useState<number | null>(() => {
    if (!document) return 0;
    const days = TERMS.find((n) => dayAfter(document.date, n) === document.dueDate);
    return days ?? null;
  });
  const [reference, setReference] = useState(document?.reference ?? '');
  const [notes, setNotes] = useState(document?.notes ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() =>
    document
      ? document.lines.map((line) => ({
          key: nextLineKey(),
          description: line.description,
          quantity: line.quantity,
          unitPrice: moneyToInput(line.unitPrice, currency),
          accountId: line.account.id,
          taxId: line.tax?.id ?? '',
          code: line.code ?? '',
        }))
      : [],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const defaultAccount =
    accounts.data?.find((account) => account.role === info.lineRole && !account.archived)?.id ?? '';
  const blank = (): LineDraft => ({
    key: nextLineKey(),
    description: '',
    quantity: '1',
    unitPrice: '',
    accountId: defaultAccount,
    taxId: '',
    code: '',
  });
  // A new document starts with one line, once the accounts are known.
  if (!document && lines.length === 0 && accounts.data) setLines([blank()]);

  const priceOf = (typed: string) => (typed.trim() === '' ? 0 : moneyFromInput(typed, currency));
  const usableTaxes = (taxes.data ?? []).filter((tax) => tax.applies === 'both' || tax.applies === side);
  // In India a supply to another state takes the rate's IGST parts, as the server will.
  const across = crossesStates(registration.data, party);
  const taxOf = (id: string) => {
    const tax = usableTaxes.find((each) => each.id === id);
    return tax && across && tax.interState ? { ...tax, parts: tax.interState } : tax;
  };
  const amounts = lines.map((line) =>
    lineAmounts(thousandthsOf(line.quantity), priceOf(line.unitPrice), taxOf(line.taxId)),
  );
  const subtotal = amounts.reduce((sum, each) => sum + each.net, 0);
  const taxTotals = new Map<string, { label: string; amount: number; reverse: boolean }>();
  lines.forEach((line, i) => {
    const tax = taxOf(line.taxId);
    const reverse = tax?.kind === 'reverse_charge';
    tax?.parts.forEach((part, p) => {
      const name = `${part.name} ${part.rate / 100}%`;
      const label = reverse ? filled(say(words.reverseCharge), { tax: name }) : name;
      const sum = taxTotals.get(label) ?? { label, amount: 0, reverse };
      sum.amount += amounts[i]!.parts[p] ?? 0;
      taxTotals.set(label, sum);
    });
  });
  // Reverse charge is the store's own to account for: shown, not added to what is owed.
  const taxTotal = [...taxTotals.values()].filter((each) => !each.reverse).reduce((sum, each) => sum + each.amount, 0);
  const totals: { label: string; value: ReactNode }[] = [
    { label: say(text.subtotal), value: money(subtotal, currency) },
    ...[...taxTotals.values()].map((each) => ({ label: each.label, value: money(each.amount, currency) })),
    { label: say(text.total), value: <strong>{money(subtotal + taxTotal, currency)}</strong> },
  ];
  const placeName = (code: string) =>
    registration.data?.places.find((each) => each.code === code)?.name[language === 'ar' ? 'ar' : 'en'] ?? code;

  const change = (key: number, patch: Partial<LineDraft>) =>
    setLines((all) => all.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const chooseTerms = (value: string) => {
    if (value === 'own') {
      setTerms(null);
      return;
    }
    const days = Number(value);
    setTerms(days);
    setDueDate(dayAfter(date, days));
  };
  const changeDate = (value: string) => {
    setDate(value);
    if (terms !== null && value) setDueDate(dayAfter(value, terms));
  };

  /** Marks the quantities and prices that are not numbers; true when there are none. */
  const linesRight = () => {
    const wrong: Record<string, string> = {};
    lines.forEach((line, i) => {
      if (thousandthsOf(line.quantity) === null) wrong[`lines.${i}.quantity`] = say(words.badQuantity);
      if (priceOf(line.unitPrice) === null) wrong[`lines.${i}.unitPrice`] = say(words.badAmount);
      if (india && line.code.trim() && !/^\d{4,8}$/.test(line.code.trim()))
        wrong[`lines.${i}.code`] = say(words.badCode);
    });
    if (!party) wrong[side === 'sales' ? 'customerId' : 'supplierId'] = say(info.choose);
    setErrors(wrong);
    setProblem(undefined);
    return Object.keys(wrong).length === 0;
  };
  const save = async (): Promise<Document | undefined> => {
    if (!linesRight()) return undefined;
    const body = {
      ...(document ? {} : { kind }),
      [side === 'sales' ? 'customerId' : 'supplierId']: party!.id,
      date,
      dueDate: KINDS[kind].credit ? date : dueDate,
      reference,
      notes,
      ...(document ? {} : { creditsId: query.get('credits') || null }),
      lines: lines.map((line) => ({
        description: line.description,
        quantity: line.quantity.trim(),
        unitPrice: priceOf(line.unitPrice) ?? 0,
        accountId: line.accountId,
        taxId: line.taxId || null,
        code: india ? line.code.trim() : '',
      })),
    };
    return document
      ? api<Document>('PATCH', at(`${info.api}/${document.id}`), body)
      : api<Document>('POST', at(info.api), body);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      const failed = error as ApiError;
      const fields = failed.fields ?? {};
      setErrors(fields);
      setProblem(Object.keys(fields).length === 0 || fields['lines'] ? (fields['lines'] ?? failed.message) : undefined);
    } finally {
      setBusy(false);
    }
  };
  const saveDraft = () =>
    run(async () => {
      const saved = await save();
      if (!saved) return;
      notify(say(words.savedDraft));
      if (!document) go(`${info.path}/${saved.id}`, { replace: true });
    });
  const post = () =>
    run(async () => {
      if (!linesRight()) return;
      if (subtotal + taxTotal <= 0) {
        setProblem(say(words.emptyTotal));
        return;
      }
      const saved = await save();
      if (!saved) return;
      try {
        await api<Document>('POST', at(`${info.api}/${saved.id}/post`));
      } catch (error) {
        if (document) throw error;
        // The new document is a draft now: show it, with what stopped it.
        notify((error as ApiError).message);
        go(`${info.path}/${saved.id}`, { replace: true });
        return;
      }
      notify(say(words.postedDone));
      if (document) reloadScreen();
      else go(`${info.path}/${saved.id}`, { replace: true });
    });
  const remove = async () => {
    await api('DELETE', at(`${info.api}/${document!.id}`));
    notify(say(words.removed));
    go(info.path, { replace: true });
  };

  const back = { to: info.path, label: say(info.title) };
  const title = document
    ? say(KINDS[document.kind].label)
    : say(
        side === 'sales'
          ? kind === 'invoice'
            ? words.newInvoice
            : words.creditNote
          : kind === 'bill'
            ? words.newBill
            : words.supplierCredit,
      );
  if (!accounts.data || !taxes.data) {
    return (
      <Page title={title} back={back}>
        {accounts.data ? <Ready from={taxes}>{() => null}</Ready> : <Ready from={accounts}>{() => null}</Ready>}
      </Page>
    );
  }
  const lineAccounts = accounts.data.filter(
    (account) =>
      !['receivable', 'payable', 'bank_cash'].includes(account.type) &&
      (!account.archived || lines.some((line) => line.accountId === account.id)),
  );
  const lineLabel = (field: Text, n: number) => filled(say(words.lineLabel), { field: say(field), n });
  const partyField = side === 'sales' ? 'customerId' : 'supplierId';
  const credit = KINDS[kind].credit;
  return (
    <Page
      title={
        <>
          {title} {document ? <Badge tone="waiting">{say({ en: 'Draft', ar: 'مسودة' })}</Badge> : null}
        </>
      }
      note={say(words.postNote)}
      back={back}
      actions={
        <>
          {document ? (
            <Button look="danger" disabled={busy} onClick={() => setRemoving(true)}>
              {say(words.removeDraft)}
            </Button>
          ) : null}
          <Button busy={busy} onClick={() => void saveDraft()}>
            {say(words.saveDraft)}
          </Button>
          <Button look="main" busy={busy} onClick={() => void post()}>
            {say(words.post)}
          </Button>
        </>
      }
    >
      <Panel>
        <form
          className="panel-body form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void saveDraft();
          }}
        >
          {!document ? (
            <Choices
              label={say(text.kind)}
              value={kind}
              onChange={(value) => setKind(value)}
              options={info.kinds.map((each) => ({ value: each, label: say(KINDS[each].label) }))}
            />
          ) : null}
          <Field label={say(info.party)} error={errors[partyField]}>
            {(props) => (
              <div className="party-field">
                <input
                  {...props}
                  readOnly
                  value={party?.name ?? ''}
                  placeholder={say(info.choose)}
                  onClick={() => setChoosing(true)}
                />
                <Button onClick={() => setChoosing(true)}>{say(party ? words.change : words.choose)}</Button>
              </div>
            )}
          </Field>
          {india && party && (!party.country || party.country === 'IN') ? (
            <p className="soft party-place">
              {party.region
                ? `${say(words.placeOfSupply)}: ${placeName(party.region)} (${party.region})`
                : say(words.noState)}
              {side === 'sales' ? (
                <>
                  {' · '}
                  <button type="button" className="link-button" onClick={() => setDetails(true)}>
                    {say(words.taxDetails)}
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          <div className="form-row">
            <Field label={say(text.date)} error={errors['date']}>
              {(props) => (
                <input
                  {...props}
                  type="date"
                  required
                  value={date}
                  onChange={(event) => changeDate(event.target.value)}
                />
              )}
            </Field>
            {!credit ? (
              <Field label={say(words.terms)}>
                {(props) => (
                  <Select
                    {...props}
                    value={terms === null ? 'own' : String(terms)}
                    onChange={(event) => chooseTerms(event.target.value)}
                  >
                    {TERMS.map((days) => (
                      <option key={days} value={days}>
                        {days === 0 ? say(words.onReceipt) : filled(say(words.inDays), { n: days })}
                      </option>
                    ))}
                    <option value="own">{say(words.ownDate)}</option>
                  </Select>
                )}
              </Field>
            ) : null}
            {!credit ? (
              <Field label={say(text.dueDate)} error={errors['dueDate']}>
                {(props) => (
                  <input
                    {...props}
                    type="date"
                    required
                    min={date}
                    value={dueDate}
                    onChange={(event) => {
                      setTerms(null);
                      setDueDate(event.target.value);
                    }}
                  />
                )}
              </Field>
            ) : null}
          </div>
          <div className="form-row">
            <Field label={say(text.reference)} error={errors['reference']}>
              {(props) => (
                <input
                  {...props}
                  maxLength={60}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              )}
            </Field>
            {document?.credits ? (
              <Field label={say(words.against)}>
                {(props) => <input {...props} readOnly value={document.credits!.number ?? ''} dir="ltr" />}
              </Field>
            ) : null}
          </div>
          {errors['creditsId'] ? (
            <p className="form-error" role="alert">
              {errors['creditsId']}
            </p>
          ) : null}
        </form>
      </Panel>
      <Panel
        title={say(words.lines)}
        action={
          <Button look="quiet" onClick={() => setLines((all) => [...all, blank()])} disabled={lines.length >= 200}>
            <Plus aria-hidden size={16} />
            {say(words.addLine)}
          </Button>
        }
      >
        <div className="table-scroll">
          <table className="table lines-table document-lines">
            <thead>
              <tr>
                <th scope="col">{say(text.description)}</th>
                {india ? <th scope="col">{say(words.code)}</th> : null}
                <th scope="col">{say(text.account)}</th>
                <th scope="col" className="end">
                  {say(text.quantity)}
                </th>
                <th scope="col" className="end">{`${say(text.price)} (${currency})`}</th>
                <th scope="col">{say(text.tax)}</th>
                <th scope="col" className="end">
                  {say(text.amount)}
                </th>
                <th scope="col">
                  <span className="visually-hidden">{say(words.removeColumn)}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => {
                const n = i + 1;
                const wrong = ['description', 'code', 'accountId', 'quantity', 'unitPrice', 'taxId']
                  .map((field) => errors[`lines.${i}.${field}`])
                  .filter(Boolean);
                return (
                  <LineRow key={line.key} wrong={wrong} columns={india ? 8 : 7}>
                    <td>
                      <input
                        className="cell-input cell-description"
                        aria-label={lineLabel(text.description, n)}
                        aria-invalid={!!errors[`lines.${i}.description`]}
                        maxLength={300}
                        value={line.description}
                        onChange={(event) => change(line.key, { description: event.target.value })}
                      />
                    </td>
                    {india ? (
                      <td>
                        <input
                          className="cell-input cell-code"
                          aria-label={lineLabel(words.code, n)}
                          aria-invalid={!!errors[`lines.${i}.code`]}
                          inputMode="numeric"
                          dir="ltr"
                          maxLength={8}
                          value={line.code}
                          onChange={(event) => change(line.key, { code: event.target.value })}
                        />
                      </td>
                    ) : null}
                    <td>
                      <Select
                        className="cell-input cell-account"
                        aria-label={lineLabel(text.account, n)}
                        aria-invalid={!!errors[`lines.${i}.accountId`]}
                        value={line.accountId}
                        onChange={(event) => change(line.key, { accountId: event.target.value })}
                      >
                        <option value="">{say(words.chooseAccount)}</option>
                        {lineAccounts.map((account) => (
                          <option key={account.id} value={account.id} disabled={account.archived}>
                            {named(account)}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="end">
                      <input
                        className="cell-input cell-quantity"
                        aria-label={lineLabel(text.quantity, n)}
                        aria-invalid={!!errors[`lines.${i}.quantity`]}
                        inputMode="decimal"
                        dir="ltr"
                        value={line.quantity}
                        onChange={(event) => change(line.key, { quantity: event.target.value })}
                      />
                    </td>
                    <td className="end">
                      <input
                        className="cell-input cell-money"
                        aria-label={lineLabel(text.price, n)}
                        aria-invalid={!!errors[`lines.${i}.unitPrice`]}
                        inputMode="decimal"
                        dir="ltr"
                        value={line.unitPrice}
                        onChange={(event) => change(line.key, { unitPrice: event.target.value })}
                      />
                    </td>
                    <td>
                      <Select
                        className="cell-input cell-tax"
                        aria-label={lineLabel(text.tax, n)}
                        aria-invalid={!!errors[`lines.${i}.taxId`]}
                        value={line.taxId}
                        onChange={(event) => change(line.key, { taxId: event.target.value })}
                      >
                        <option value="">{say(text.noTax)}</option>
                        {usableTaxes
                          .filter((tax) => !tax.archived || tax.id === line.taxId)
                          .map((tax) => (
                            <option key={tax.id} value={tax.id}>
                              {own(tax.name)}
                            </option>
                          ))}
                      </Select>
                    </td>
                    <td className="end amount-cell">{money(amounts[i]!.net, currency)}</td>
                    <td className="line-remove">
                      <Button
                        look="quiet"
                        aria-label={filled(say(words.removeLine), { n })}
                        disabled={lines.length <= 1}
                        onClick={() => {
                          setLines((all) => all.filter((each) => each.key !== line.key));
                          setErrors({});
                        }}
                      >
                        <Trash2 aria-hidden size={16} />
                      </Button>
                    </td>
                  </LineRow>
                );
              })}
            </tbody>
            <tfoot>
              {totals.map((each) => (
                <tr key={each.label}>
                  <th scope="row" colSpan={india ? 6 : 5}>
                    {each.label}
                  </th>
                  <td className="end">{each.value}</td>
                  <td />
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
        <PhoneTotals totals={totals} />
        {problem || errors['lines'] ? (
          <p className="panel-body form-error lines-error" role="alert">
            {problem ?? errors['lines']}
          </p>
        ) : null}
      </Panel>
      <Panel>
        <div className="panel-body form">
          <Field label={say(text.notes)} error={errors['notes']}>
            {(props) => (
              <textarea
                {...props}
                rows={3}
                maxLength={2000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            )}
          </Field>
        </div>
      </Panel>
      {choosing ? (
        <PartyDialog
          side={side}
          onChoose={(chosen) => {
            setParty(chosen);
            setChoosing(false);
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
      {details && party ? (
        <TaxDetailsDialog
          customerId={party.id}
          taxNumber={document?.party.taxNumber ?? null}
          region={party.region ?? null}
          registration={registration.data}
          onClose={() => setDetails(false)}
          onSaved={(saved) => {
            setParty({ ...party, region: saved.region });
            setDetails(false);
          }}
        />
      ) : null}
      {removing ? (
        <Dialog title={say(words.removeDraft)} onClose={() => setRemoving(false)}>
          <div className="dialog-body">
            <Form save={remove} saveLabel={say(words.removeDraft)} look="danger" onCancel={() => setRemoving(false)}>
              {() => <p>{say(words.removeDraftNote)}</p>}
            </Form>
          </div>
        </Dialog>
      ) : null}
    </Page>
  );
}

/** A line, and what is wrong with it below it. */
function LineRow({
  wrong,
  columns,
  children,
}: {
  wrong: (string | undefined)[];
  columns: number;
  children: ReactNode;
}) {
  return (
    <>
      <tr className={wrong.length ? 'line-wrong' : undefined}>{children}</tr>
      {wrong.length ? (
        <tr className="line-problem">
          <td colSpan={columns}>{wrong.join(' · ')}</td>
        </tr>
      ) : null}
    </>
  );
}

/** Finds the customer or supplier by name, email or phone. */
function PartyDialog({
  side,
  onChoose,
  onClose,
}: {
  side: Side;
  onChoose: (party: PartyChoice) => void;
  onClose: () => void;
}) {
  const { say, at, countryName } = useDashboardWithCountry();
  const [search, setSearch] = useState('');
  const found = useList<
    {
      id: string;
      name: string;
      email: string | null;
      city: string | null;
      country: string | null;
      region?: string | null;
    } & Partial<Supplier>
  >(at(`${side === 'sales' ? '/invoicing/customers' : '/invoicing/suppliers'}${queryOf({ search, limit: '20' })}`));
  const info = SIDES[side];
  return (
    <Dialog title={say(info.choose)} onClose={onClose}>
      <div className="dialog-body stack">
        <SearchBox label={say(words.searchParty)} value={search} onChange={setSearch} />
        <Ready from={{ ...found, set: () => undefined }}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="soft">{say(side === 'purchases' && !search ? words.noSuppliers : words.nobody)}</p>
            ) : (
              <ul className="pick-list">
                {rows.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() =>
                        onChoose({ id: row.id, name: row.name, country: row.country, region: row.region ?? null })
                      }
                    >
                      <strong>{row.name}</strong>
                      <span className="soft">
                        {[row.email, row.city, row.country ? countryName(row.country) : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          }
        </Ready>
      </div>
    </Dialog>
  );
}

/** The customer's own tax number, and in India their state. */
function TaxDetailsDialog({
  customerId,
  taxNumber,
  region,
  registration,
  onClose,
  onSaved,
}: {
  customerId: string;
  taxNumber: string | null;
  region: string | null;
  registration: Registration | undefined;
  onClose: () => void;
  onSaved: (saved: { taxNumber: string | null; region: string | null }) => void;
}) {
  const { say, at, notify } = useDashboard();
  const [number, setNumber] = useState(taxNumber ?? '');
  const [state, setState] = useState(region ?? '');
  const scheme = registration?.scheme ?? null;
  const india = scheme === 'in_gst';
  const save = async () => {
    const saved = await api<{ taxNumber: string | null; region: string | null }>(
      'PATCH',
      at(`/invoicing/customers/${customerId}/tax`),
      { taxNumber: number.trim() || null, region: india ? state || null : null },
    );
    notify(say(words.taxDetailsSaved));
    onSaved(saved);
  };
  return (
    <Dialog title={say(words.taxDetails)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(text.save)} onCancel={onClose}>
          {(errors) => (
            <>
              <p className="soft">{say(words.taxDetailsNote)}</p>
              <Field label={say(scheme ? TAX_NUMBER_WORDS[scheme] : text.taxNumber)} error={errors['taxNumber']}>
                {(props) => (
                  <input
                    {...props}
                    dir="ltr"
                    maxLength={40}
                    autoComplete="off"
                    value={number}
                    onChange={(event) => setNumber(event.target.value)}
                  />
                )}
              </Field>
              {india ? (
                <Field label={say(words.state)} error={errors['region']}>
                  {(props) => (
                    <Select {...props} value={state} onChange={(event) => setState(event.target.value)}>
                      <option value="">{say(words.noneState)}</option>
                      {registration!.places.map((each) => (
                        <option key={each.code} value={each.code}>
                          {`${each.code} · ${say(each.name)}`}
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

function useDashboardWithCountry() {
  const dashboard = useDashboard();
  const names = new Intl.DisplayNames([dashboard.language === 'ar' ? 'ar' : 'en-GB'], { type: 'region' });
  return { ...dashboard, countryName: (code: string) => names.of(code) ?? code };
}

// The document page -------------------------------------------------------------------------------------------------

function DocumentView({ side, document, reload }: { side: Side; document: Document; reload: () => void }) {
  const { say, own, can, money, time, at, go, notify, store, href } = useDashboard();
  const day = useDay();
  const info = SIDES[side];
  const kind = KINDS[document.kind];
  const allowed = can(info.permission);
  const posted = document.status === 'posted';
  const currency = document.currency;
  const totals: { label: string; value: ReactNode }[] = [
    { label: say(text.subtotal), value: money(document.subtotal, currency) },
    // Reverse charge is the store's own to account for: shown apart, not in the total.
    ...document.taxes.map((each) => ({
      label: each.reverseCharge
        ? filled(say(words.reverseCharge), { tax: `${each.name} ${each.rateText}` })
        : `${each.name} ${each.rateText}`,
      value: money(each.amount, currency),
    })),
    { label: say(text.total), value: <strong>{money(document.total, currency)}</strong> },
    ...(posted && document.settled > 0
      ? [
          { label: say(text.settled), value: money(document.settled, currency) },
          { label: say(text.owed), value: <strong>{money(document.open, currency)}</strong> },
        ]
      : []),
  ];
  const [dialog, setDialog] = useState<'pay' | 'cancel' | 'use' | { payment: Document['payments'][number] } | null>(
    null,
  );
  const makeCredit = async () => {
    const made = await api<Document>('POST', at(`${info.api}/${document.id}/credit`));
    go(`${info.path}/${made.id}`);
  };
  const putBack = async (useId: string) => {
    await api<Document>('DELETE', at(`${info.api}/${document.id}/credits/${useId}`));
    notify(say(words.putBackDone));
    reload();
  };
  const pdf = (language: 'en' | 'ar') => `/api${at(`${info.api}/${document.id}/pdf?language=${language}`)}`;
  const languages = store.languages.length ? store.languages : (['en'] as const);
  const refund = kind.credit;
  return (
    <Page
      title={
        <>
          {document.number ? <bdi dir="ltr">{document.number}</bdi> : say(kind.label)}{' '}
          <StateBadge document={document} />
          {kind.credit ? <Badge tone="moving">{say(kind.label)}</Badge> : null}
        </>
      }
      note={`${document.party.name} · ${day(document.date)}`}
      back={{ to: info.path, label: say(info.title) }}
      actions={
        <>
          {languages.map((language) => (
            <a key={language} className="button button-plain" href={pdf(language)} download>
              {languages.length > 1 ? filled(say(words.pdfIn), { language: LANGUAGE_NAMES[language] }) : say(words.pdf)}
            </a>
          ))}
          {allowed && posted && document.settled === 0 ? (
            <Button look="danger" onClick={() => setDialog('cancel')}>
              {say(words.cancelDocument)}
            </Button>
          ) : null}
          {allowed && posted && !kind.credit ? (
            <Button onClick={() => void makeCredit()}>
              {say(side === 'sales' ? words.creditNote : words.supplierCredit)}
            </Button>
          ) : null}
          {allowed && posted && !kind.credit && document.open > 0 ? (
            <Button onClick={() => setDialog('use')}>{say(words.useCredit)}</Button>
          ) : null}
          {allowed && posted && document.open > 0 ? (
            <Button look="main" onClick={() => setDialog('pay')}>
              {say(refund ? words.refund : words.pay)}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="split">
        <div className="stack">
          <Panel>
            <div className="table-scroll">
              <table className="table document-view">
                <thead>
                  <tr>
                    <th scope="col">{say(text.description)}</th>
                    <th scope="col" className="end wide">
                      {say(text.quantity)}
                    </th>
                    <th scope="col" className="end wide">
                      {say(text.price)}
                    </th>
                    <th scope="col" className="end">
                      {say(text.tax)}
                    </th>
                    <th scope="col" className="end">
                      {say(text.amount)}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {document.lines.map((line) => (
                    <tr key={line.id}>
                      <td className="wrap">
                        {line.description}
                        {line.code ? (
                          <span className="soft">
                            {' · '}
                            {say(words.code)} <bdi dir="ltr">{line.code}</bdi>
                          </span>
                        ) : null}
                        <br />
                        <Link to={`/chart-of-accounts/${line.account.id}`} className="soft">
                          <bdi>{`${line.account.code} ${own(line.account.name)}`}</bdi>
                        </Link>
                        {/* On a phone the quantity and price columns give way to this. */}
                        <span className="line-price">
                          <bdi dir="ltr">{line.quantity}</bdi> × {money(line.unitPrice, currency)}
                        </span>
                      </td>
                      <td className="end wide">
                        <bdi dir="ltr">{line.quantity}</bdi>
                      </td>
                      <td className="end wide">{money(line.unitPrice, currency)}</td>
                      <td className="end">{line.tax ? <bdi dir="ltr">{line.tax.rateText}</bdi> : '–'}</td>
                      <td className="end">{money(line.net, currency)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {totals.map((each) => (
                    <TotalRow key={each.label} label={each.label} value={each.value} />
                  ))}
                </tfoot>
              </table>
            </div>
            <PhoneTotals totals={totals} />
          </Panel>
          {document.status !== 'draft' ? (
            <Panel title={say(refund ? words.refunds : words.payments)}>
              {document.payments.length === 0 ? (
                <p className="panel-body soft">{say(words.noPayments)}</p>
              ) : (
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">{say(text.date)}</th>
                        <th scope="col" className="wide">
                          {say(words.moneyAccount)}
                        </th>
                        <th scope="col">{say(text.entry)}</th>
                        <th scope="col" className="end">
                          {say(text.amount)}
                        </th>
                        <th scope="col">
                          <span className="visually-hidden">{say(words.cancelPayment)}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {document.payments.map((payment) => (
                        <tr key={payment.id} className={payment.cancelled ? 'soft' : undefined}>
                          <td>{day(payment.date)}</td>
                          <td className="wide">
                            <bdi>{`${payment.account.code} ${own(payment.account.name)}`}</bdi>
                          </td>
                          <td>
                            <Link to={`/journal-entries/${payment.entry.id}`}>
                              <bdi dir="ltr">{payment.entry.number}</bdi>
                            </Link>
                          </td>
                          <td className="end">{money(payment.amount, currency)}</td>
                          <td className="end">
                            {payment.cancelled ? (
                              <Badge>{say(words.cancelledBadge)}</Badge>
                            ) : allowed && posted ? (
                              <Button look="quiet" onClick={() => setDialog({ payment })}>
                                {say(words.cancelPayment)}
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          ) : null}
          {document.creditUses.length > 0 ? (
            <Panel title={say(words.credits)}>
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col" className="wide">
                        {say(kind.credit ? words.usedOn : words.credit)}
                      </th>
                      <th scope="col" className="end">
                        {say(text.amount)}
                      </th>
                      <th scope="col">
                        <span className="visually-hidden">{say(words.putBack)}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {document.creditUses.map((use) => (
                      <tr key={use.id}>
                        <td className="wide">
                          {use.other.kind === 'advance' ? (
                            <Link to={`${info.path}${queryOf({ state: 'advances', advance: use.other.id })}`}>
                              {say(advanceWords.advance)} <bdi dir="ltr">{use.other.number}</bdi>
                            </Link>
                          ) : (
                            <Link to={`${info.path}/${use.other.id}`}>
                              <bdi dir="ltr">{use.other.number}</bdi>
                            </Link>
                          )}
                        </td>
                        <td className="end">{money(use.amount, currency)}</td>
                        <td className="end">
                          {allowed && posted ? (
                            <Button look="quiet" onClick={() => void putBack(use.id)}>
                              {say(words.putBack)}
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </div>
        <Panel title={say(kind.label)}>
          <div className="panel-body stack">
            <Facts
              items={[
                [
                  say(info.party),
                  side === 'sales' && can('customers.view') ? (
                    <a href={href(`/customers/${document.party.id}`)}>{document.party.name}</a>
                  ) : (
                    document.party.name
                  ),
                ],
                ...(document.party.email ? [[say(text.email), document.party.email] as [string, ReactNode]] : []),
                ...(document.party.taxNumber
                  ? [
                      [
                        say(document.seller ? TAX_NUMBER_WORDS[document.seller.scheme] : text.taxNumber),
                        <bdi key="t" dir="ltr">
                          {document.party.taxNumber}
                        </bdi>,
                      ] as [string, ReactNode],
                    ]
                  : []),
                ...(document.place
                  ? [
                      [say(words.placeOfSupply), `${document.place.name} (${document.place.code})`] as [
                        string,
                        ReactNode,
                      ],
                    ]
                  : []),
                ...(document.seller && side === 'sales'
                  ? [
                      [
                        say(words.taxInvoice),
                        <bdi key="s" dir="ltr">{`${document.seller.legalName} · ${document.seller.taxNumber}`}</bdi>,
                      ] as [string, ReactNode],
                    ]
                  : []),
                [say(text.date), day(document.date)],
                ...(!kind.credit ? [[say(text.dueDate), day(document.dueDate)] as [string, ReactNode]] : []),
                ...(document.reference ? [[say(text.reference), document.reference] as [string, ReactNode]] : []),
                ...(document.credits
                  ? [
                      [
                        say(words.against),
                        <Link key="c" to={`${info.path}/${document.credits.id}`}>
                          <bdi dir="ltr">{document.credits.number}</bdi>
                        </Link>,
                      ] as [string, ReactNode],
                    ]
                  : []),
                ...(document.entry
                  ? [
                      [
                        say(text.entry),
                        <Link key="e" to={`/journal-entries/${document.entry.id}`}>
                          <bdi dir="ltr">{document.entry.number}</bdi>
                        </Link>,
                      ] as [string, ReactNode],
                    ]
                  : []),
                ...(document.postedAt ? [[say(words.postedAt), time(document.postedAt)] as [string, ReactNode]] : []),
                ...(document.cancelEntry
                  ? [
                      [
                        say(words.cancelEntry),
                        <Link key="x" to={`/journal-entries/${document.cancelEntry.id}`}>
                          <bdi dir="ltr">{document.cancelEntry.number}</bdi>
                        </Link>,
                      ] as [string, ReactNode],
                    ]
                  : []),
              ]}
            />
            {document.notes ? <p className="notes">{document.notes}</p> : null}
            {document.status === 'draft' ? <p className="soft">{say(words.readOnly)}</p> : null}
            {allowed && posted && document.settled > 0 ? <p className="soft">{say(words.settledNote)}</p> : null}
          </div>
        </Panel>
      </div>
      {dialog === 'pay' ? (
        <PayDialog side={side} document={document} onClose={() => setDialog(null)} onDone={reload} />
      ) : null}
      {dialog === 'cancel' ? (
        <DateDialog
          title={filled(say(words.cancelTitle), { number: document.number ?? '' })}
          note={say(words.cancelNote)}
          action={say(words.cancelDocument)}
          min={document.date}
          today={document.today}
          danger
          send={(date) => api<Document>('POST', at(`${info.api}/${document.id}/cancel`), { date })}
          done={say(words.cancelledDone)}
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      ) : null}
      {dialog && typeof dialog === 'object' ? (
        <DateDialog
          title={say(words.cancelPayment)}
          note={say(words.cancelPaymentNote)}
          action={say(words.cancelPayment)}
          min={dialog.payment.date}
          today={document.today}
          danger
          send={(date) =>
            api<Document>('POST', at(`${info.api}/${document.id}/payments/${dialog.payment.id}/cancel`), { date })
          }
          done={say(words.paymentCancelled)}
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      ) : null}
      {dialog === 'use' ? (
        <UseCreditDialog side={side} document={document} onClose={() => setDialog(null)} onDone={reload} />
      ) : null}
    </Page>
  );
}

/** The totals as a list, shown on a phone in place of the table's foot. */
function PhoneTotals({ totals }: { totals: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="document-totals">
      {totals.map((each) => (
        <div key={each.label}>
          <dt>{each.label}</dt>
          <dd>{each.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function TotalRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <tr>
      <th scope="row" colSpan={4} className="end">
        {label}
      </th>
      <td className="end">{value}</td>
    </tr>
  );
}

function PayDialog({
  side,
  document,
  onClose,
  onDone,
}: {
  side: Side;
  document: Document;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, notify } = useDashboard();
  const named = useAccountName();
  const info = SIDES[side];
  const accounts = useApi<
    {
      id: string;
      code: string;
      name: Partial<Record<string, string>>;
      type: string;
      role: string | null;
      archived: boolean;
    }[]
  >(at('/accounting/accounts'));
  const refund = KINDS[document.kind].credit;
  const [date, setDate] = useState(document.today < document.date ? document.date : document.today);
  const [amount, setAmount] = useState(moneyToInput(document.open, document.currency));
  const [accountId, setAccountId] = useState('');
  const moneyAccounts = (accounts.data ?? []).filter((account) => account.type === 'bank_cash' && !account.archived);
  const chosen =
    accountId || moneyAccounts.find((account) => account.role === 'bank')?.id || moneyAccounts[0]?.id || '';
  const pay = async () => {
    const value = moneyFromInput(amount, document.currency);
    if (value === null || value <= 0)
      throw new ApiError(422, 'INVALID_INPUT', say(words.badAmount), { amount: say(words.badAmount) });
    await api<Document>('POST', at(`${info.api}/${document.id}/payments`), { date, amount: value, accountId: chosen });
    notify(say(refund ? words.refundDone : words.paidDone));
    onClose();
    onDone();
  };
  return (
    <Dialog title={say(refund ? words.refund : words.pay)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={pay} saveLabel={say(refund ? words.refund : words.pay)} onCancel={onClose}>
          {(errors) => (
            <>
              <Field label={`${say(text.amount)} (${document.currency})`} error={errors['amount']}>
                {(props) => (
                  <input
                    {...props}
                    inputMode="decimal"
                    dir="ltr"
                    required
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                )}
              </Field>
              <Field label={say(text.date)} error={errors['date']}>
                {(props) => (
                  <input
                    {...props}
                    type="date"
                    required
                    min={document.date}
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                )}
              </Field>
              <Field label={say(words.moneyAccount)} error={errors['accountId']}>
                {(props) => (
                  <Select {...props} value={chosen} onChange={(event) => setAccountId(event.target.value)}>
                    {moneyAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {named(account)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

function DateDialog({
  title,
  note,
  action,
  min,
  today,
  danger,
  send,
  done,
  onClose,
  onDone,
}: {
  title: string;
  note: string;
  action: string;
  min: string;
  today: string;
  danger?: boolean;
  send: (date: string) => Promise<unknown>;
  done: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, notify } = useDashboard();
  const [date, setDate] = useState(today < min ? min : today);
  const save = async () => {
    await send(date);
    notify(done);
    onClose();
    onDone();
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={action} look={danger ? 'danger' : 'main'} onCancel={onClose}>
          {(errors) => (
            <>
              <p>{note}</p>
              <Field label={say(text.date)} error={errors['date']}>
                {(props) => (
                  <input
                    {...props}
                    type="date"
                    required
                    min={min}
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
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

function UseCreditDialog({
  side,
  document,
  onClose,
  onDone,
}: {
  side: Side;
  document: Document;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, notify, money } = useDashboard();
  const day = useDay();
  const info = SIDES[side];
  const credits = useList<DocumentRow>(
    at(`${info.api}${queryOf({ kind: info.kinds[1], party: document.party.id, state: 'open', limit: '50' })}`),
  );
  const advances = useList<Advance>(
    at(`${info.advances}${queryOf({ party: document.party.id, state: 'open', limit: '50' })}`),
  );
  // Credit notes first, then money paid in advance; each kept apart by what it is.
  const options = [
    ...(credits.data ?? []).map((row) => ({
      key: `credit:${row.id}`,
      body: { creditId: row.id },
      left: row.open,
      label: `${row.number} · ${day(row.date)}`,
    })),
    ...(advances.data ?? []).map((row) => ({
      key: `advance:${row.id}`,
      body: { advanceId: row.id },
      left: row.left,
      label: `${say(advanceWords.advance)} ${row.entry.number} · ${day(row.date)}`,
    })),
  ];
  const [key, setKey] = useState('');
  const [amount, setAmount] = useState('');
  const chosen = options.find((each) => each.key === key) ?? options[0];
  const most = chosen ? Math.min(chosen.left, document.open) : 0;
  const typed = amount || (chosen ? moneyToInput(most, document.currency) : '');
  const use = async () => {
    const value = moneyFromInput(typed, document.currency);
    if (value === null || value <= 0)
      throw new ApiError(422, 'INVALID_INPUT', say(words.badAmount), { amount: say(words.badAmount) });
    await api<Document>('POST', at(`${info.api}/${document.id}/credits`), { ...chosen!.body, amount: value });
    notify(say(words.usedDone));
    onClose();
    onDone();
  };
  const loading = {
    data: credits.data && advances.data ? options : undefined,
    error: credits.error ?? advances.error,
    loading: credits.loading || advances.loading,
    reload: () => {
      credits.reload();
      advances.reload();
    },
    set: () => undefined,
  };
  return (
    <Dialog title={say(words.useCredit)} onClose={onClose}>
      <div className="dialog-body">
        <Ready from={loading}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="soft">{say(words.noCredits)}</p>
            ) : (
              <Form save={use} saveLabel={say(words.useCredit)} onCancel={onClose}>
                {(errors) => (
                  <>
                    <Field label={say(words.credit)} error={errors['creditId'] ?? errors['advanceId']}>
                      {(props) => (
                        <Select
                          {...props}
                          value={chosen?.key ?? ''}
                          onChange={(event) => {
                            setKey(event.target.value);
                            setAmount('');
                          }}
                        >
                          {rows.map((row) => (
                            <option key={row.key} value={row.key}>
                              {`${row.label} · ${filled(say(words.left), { amount: money(row.left, document.currency) })}`}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={`${say(text.amount)} (${document.currency})`} error={errors['amount']}>
                      {(props) => (
                        <input
                          {...props}
                          inputMode="decimal"
                          dir="ltr"
                          required
                          value={typed}
                          onChange={(event) => setAmount(event.target.value)}
                        />
                      )}
                    </Field>
                  </>
                )}
              </Form>
            )
          }
        </Ready>
      </div>
    </Dialog>
  );
}
