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
  List,
  moneyFromInput,
  queryOf,
  Ready,
  Select,
  useApi,
  useDashboard,
  useList,
  type Listed,
  type Text,
} from '@commerce/ui';
import { useState, type ReactNode } from 'react';
import {
  filled,
  SIDES,
  text,
  todayIn,
  useAccountName,
  useDay,
  type Account,
  type Advance,
  type Side,
} from './shared.js';

export const words = {
  advances: { en: 'Paid in advance', ar: 'مدفوعة مقدماً' },
  search: { en: 'Search by name', ar: 'البحث بالاسم' },
  record: { en: 'Record advance', ar: 'تسجيل دفعة مقدمة' },
  recorded: { en: 'Advance recorded', ar: 'تم تسجيل الدفعة المقدمة' },
  advance: { en: 'Advance', ar: 'دفعة مقدمة' },
  advanceOf: { en: 'Advance {number}', ar: 'الدفعة المقدمة {number}' },
  salesNote: {
    en: 'Money a customer paid before you invoiced them. It is taken off their invoices later, under Use a credit.',
    ar: 'مال دفعه العميل قبل أن تصدر له فاتورة. يُخصم من فواتيره لاحقاً، من استخدام رصيد دائن.',
  },
  purchasesNote: {
    en: 'Money you paid a supplier before their bill came. It is taken off their bills later, under Use a credit.',
    ar: 'مال دفعته لمورد قبل وصول فاتورته. يُخصم من فواتيره لاحقاً، من استخدام رصيد دائن.',
  },
  none: { en: 'Nothing paid in advance', ar: 'لا توجد دفعات مقدمة' },
  through: { en: 'Through', ar: 'عبر' },
  left: { en: 'Left', ar: 'المتبقي' },
  open: { en: 'To use', ar: 'للاستخدام' },
  used: { en: 'Used', ar: 'مستخدمة' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
  usedOn: { en: 'Used on', ar: 'استُخدمت في' },
  notUsed: { en: 'Not used on anything yet.', ar: 'لم تُستخدم في شيء بعد.' },
  entry: { en: 'Ledger entry', ar: 'القيد' },
  cancelEntry: { en: 'Cancelling entry', ar: 'قيد الإلغاء' },
  cancel: { en: 'Cancel advance', ar: 'إلغاء الدفعة المقدمة' },
  cancelNote: {
    en: 'Its ledger entry is reversed on the day you choose, as when the money is paid back.',
    ar: 'يُعكس قيدها في اليوم الذي تختاره، كما عند رد المال.',
  },
  cancelledDone: { en: 'Advance cancelled', ar: 'تم إلغاء الدفعة المقدمة' },
  usedNote: {
    en: 'To cancel it, first put it back from the invoices it was used on.',
    ar: 'لإلغائها، أرجعها أولاً من الفواتير التي استُخدمت فيها.',
  },
  badAmount: { en: 'Enter an amount, such as 12.50', ar: 'أدخل مبلغاً، مثل 12.50' },
  chooseParty: { en: 'Choose', ar: 'اختيار' },
  moneyAccount: { en: 'Paid through', ar: 'الدفع عبر' },
} satisfies Record<string, Text>;

type AdvanceState = '' | 'open' | 'used' | 'cancelled';

const STATE_OF = (advance: Advance): { label: Text; tone: 'neutral' | 'good' | 'moving' } =>
  advance.cancelled
    ? { label: words.cancelled, tone: 'neutral' }
    : advance.left === 0
      ? { label: words.used, tone: 'good' }
      : { label: words.open, tone: 'moving' };

/** The advances of one side, as the list of Invoices or Bills shows them under "Paid in advance". */
export function AdvanceList({
  side,
  search,
  listed,
  open,
}: {
  side: Side;
  search: string;
  listed: Listed<Advance>;
  open: (advance: Advance) => string;
}) {
  const { say, money, store } = useDashboard();
  const day = useDay();
  const info = SIDES[side];
  return (
    <List
      label={say(words.advances)}
      from={listed}
      open={open}
      columns={[
        { label: say(text.date), show: (advance) => day(advance.date) },
        { label: say(info.party), show: (advance) => <span className="memo">{advance.party.name}</span> },
        {
          label: say(words.entry),
          wide: true,
          show: (advance) => <bdi dir="ltr">{advance.entry.number}</bdi>,
        },
        {
          label: say(text.status),
          show: (advance) => {
            const state = STATE_OF(advance);
            return <Badge tone={state.tone}>{say(state.label)}</Badge>;
          },
        },
        { label: say(text.amount), end: true, wide: true, show: (advance) => money(advance.amount, store.currency) },
        {
          label: say(words.left),
          end: true,
          show: (advance) => (advance.left ? money(advance.left, store.currency) : <span className="soft">–</span>),
        },
      ]}
      empty={
        <Empty title={say(search ? { en: 'Nothing matches', ar: 'لا يوجد ما يطابق' } : words.none)}>
          {say(side === 'sales' ? words.salesNote : words.purchasesNote)}
        </Empty>
      }
    />
  );
}

/** Reads the advances of one side, by the list's search and the state chosen. */
export function useAdvances(side: Side, search: string, state: AdvanceState = '') {
  const { at } = useDashboard();
  return useList<Advance>(at(`${SIDES[side].advances}${queryOf({ search, state })}`));
}

/** One advance: what it was, where it went, and cancelling it while nothing has been used. */
export function AdvanceDialog({
  side,
  id,
  onClose,
  onDone,
}: {
  side: Side;
  id: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, money, store, can, notify } = useDashboard();
  const day = useDay();
  const named = useAccountName();
  const info = SIDES[side];
  const found = useApi<Advance>(at(`${info.advances}/${id}`));
  const [cancelling, setCancelling] = useState(false);
  const [date, setDate] = useState(todayIn(store.timeZone));
  const advance = found.data;
  const cancel = async () => {
    await api<Advance>('POST', at(`${info.advances}/${id}/cancel`), { date });
    notify(say(words.cancelledDone));
    onClose();
    onDone();
  };
  return (
    <Dialog
      title={advance ? filled(say(words.advanceOf), { number: advance.entry.number }) : say(words.advance)}
      onClose={onClose}
    >
      <div className="dialog-body stack">
        <Ready from={found}>
          {() =>
            !advance ? null : cancelling ? (
              <Form save={cancel} saveLabel={say(words.cancel)} look="danger" onCancel={() => setCancelling(false)}>
                {(errors) => (
                  <>
                    <p>{say(words.cancelNote)}</p>
                    <Field label={say(text.date)} error={errors['date']}>
                      {(props) => (
                        <input
                          {...props}
                          type="date"
                          required
                          min={advance.date}
                          value={date < advance.date ? advance.date : date}
                          onChange={(event) => setDate(event.target.value)}
                        />
                      )}
                    </Field>
                  </>
                )}
              </Form>
            ) : (
              <>
                <Facts
                  items={[
                    [say(info.party), advance.party.name],
                    [say(text.date), day(advance.date)],
                    [say(text.amount), money(advance.amount, store.currency)],
                    [say(words.left), money(advance.left, store.currency)],
                    [say(words.through), named(advance.account)],
                    [
                      say(words.entry),
                      <Link key="entry" to={`/journal-entries/${advance.entry.id}`}>
                        <bdi dir="ltr">{advance.entry.number}</bdi>
                      </Link>,
                    ],
                    ...(advance.cancelEntry
                      ? ([
                          [
                            say(words.cancelEntry),
                            <Link key="cancel" to={`/journal-entries/${advance.cancelEntry.id}`}>
                              <bdi dir="ltr">{advance.cancelEntry.number}</bdi>
                            </Link>,
                          ],
                        ] as [string, ReactNode][])
                      : []),
                  ]}
                />
                <div>
                  <h3 className="small-heading">{say(words.usedOn)}</h3>
                  {advance.uses.length === 0 ? (
                    <p className="soft">{say(words.notUsed)}</p>
                  ) : (
                    <ul className="amount-list">
                      {advance.uses.map((use) => (
                        <li key={use.id}>
                          <Link to={`${info.path}/${use.document.id}`}>
                            <bdi dir="ltr">{use.document.number}</bdi>
                          </Link>
                          <span>{money(use.amount, store.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {!advance.cancelled && can(info.permission) ? (
                  advance.used > 0 ? (
                    <p className="soft">{say(words.usedNote)}</p>
                  ) : (
                    <div className="button-row">
                      <Button look="danger" onClick={() => setCancelling(true)}>
                        {say(words.cancel)}
                      </Button>
                    </div>
                  )
                ) : null}
              </>
            )
          }
        </Ready>
      </div>
    </Dialog>
  );
}

/** Records money paid before an invoice or bill, from or to the party chosen. */
export function RecordAdvanceDialog({
  side,
  choose,
  party,
  onClose,
  onDone,
}: {
  side: Side;
  /** Opens the party picker, which hands the choice back through `party`. */
  choose: () => void;
  party: { id: string; name: string } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, notify, store } = useDashboard();
  const named = useAccountName();
  const info = SIDES[side];
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const [date, setDate] = useState(todayIn(store.timeZone));
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const moneyAccounts = (accounts.data ?? []).filter((account) => account.type === 'bank_cash' && !account.archived);
  const chosen =
    accountId || moneyAccounts.find((account) => account.role === 'bank')?.id || moneyAccounts[0]?.id || '';
  const save = async () => {
    const value = moneyFromInput(amount, store.currency);
    if (!party) throw new ApiError(422, 'INVALID_INPUT', say(info.choose), { partyId: say(info.choose) });
    if (value === null || value <= 0)
      throw new ApiError(422, 'INVALID_INPUT', say(words.badAmount), { amount: say(words.badAmount) });
    await api<Advance>('POST', at(info.advances), { partyId: party.id, date, amount: value, accountId: chosen });
    notify(say(words.recorded));
    onClose();
    onDone();
  };
  return (
    <Dialog title={say(words.record)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(words.record)} onCancel={onClose}>
          {(errors) => (
            <>
              <p className="soft">{say(side === 'sales' ? words.salesNote : words.purchasesNote)}</p>
              <Field label={say(info.party)} error={errors['partyId']}>
                {(props) => (
                  <div className="chosen-party">
                    <span {...props} className={party ? undefined : 'soft'}>
                      {party ? party.name : say(info.choose)}
                    </span>
                    <Button onClick={choose}>{say(words.chooseParty)}</Button>
                  </div>
                )}
              </Field>
              <Field label={`${say(text.amount)} (${store.currency})`} error={errors['amount']}>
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
