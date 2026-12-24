import {
  api,
  ApiError,
  Badge,
  Button,
  Choices,
  Dialog,
  Field,
  Form,
  moneyFromInput,
  moneyToInput,
  queryOf,
  Ready,
  SearchBox,
  Select,
  useApi,
  useDashboard,
  useList,
  type Text,
} from '@commerce/ui';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  filled,
  MONEY_IN_KINDS,
  text,
  useAccountName,
  useDay,
  type ChartAccount,
  type LedgerLine,
  type Line,
  type MatchItem,
  type Suggestion,
} from './shared.js';

export const words = {
  match: { en: 'Match', ar: 'مطابقة' },
  matchTitle: { en: 'What was this?', ar: 'ما هذا البند؟' },
  matchedDone: { en: 'Matched', ar: 'تمت المطابقة' },
  suggested: { en: 'Suggested', ar: 'مقترح' },
  sure: { en: 'Sure match', ar: 'مطابقة مؤكدة' },
  use: { en: 'Use', ar: 'استخدام' },
  confirm: { en: 'Confirm', ar: 'تأكيد' },
  itWas: { en: 'It was', ar: 'كان' },
  nothingYet: {
    en: 'Choose what this money was: a payment already in the books, invoices or bills it paid, money paid in advance, or another account such as bank charges.',
    ar: 'اختر ما كان هذا المال: دفعة مسجلة في الدفاتر، أو فواتير سددها، أو دفعة مقدمة، أو حساب آخر مثل الرسوم البنكية.',
  },
  addLedger: { en: 'Payment in the books', ar: 'دفعة في الدفاتر' },
  addDocument: { en: 'Invoice or bill', ar: 'فاتورة' },
  addAdvance: { en: 'Advance', ar: 'دفعة مقدمة' },
  addAccount: { en: 'Other account', ar: 'حساب آخر' },
  ledgerOf: { en: 'In the books: {number}', ar: 'في الدفاتر: {number}' },
  pays: { en: 'Pays {number} · {party}', ar: 'يسدد {number} · {party}' },
  advanceFrom: { en: 'Advance from {party}', ar: 'دفعة مقدمة من {party}' },
  advanceTo: { en: 'Advance to {party}', ar: 'دفعة مقدمة إلى {party}' },
  ruleSays: { en: 'Rule “{contains}”: {account}', ar: 'القاعدة «{contains}»: {account}' },
  owed: { en: '{amount} owed', ar: 'المستحق {amount}' },
  adds: { en: 'Adds up to {sum} of {amount}', ar: 'المجموع {sum} من {amount}' },
  short: { en: '{amount} still to place', ar: 'متبقٍ {amount} لتحديد مصدره' },
  removeItem: { en: 'Remove', ar: 'حذف' },
  direction: { en: 'Direction', ar: 'الاتجاه' },
  chooseLedger: { en: 'A payment in the books', ar: 'دفعة في الدفاتر' },
  sameAmount: { en: 'Same amount only', ar: 'المبلغ نفسه فقط' },
  anyAmount: { en: 'Any amount', ar: 'أي مبلغ' },
  noLedger: {
    en: 'Nothing in the books on this account is waiting for a statement line.',
    ar: 'لا يوجد في الدفاتر على هذا الحساب ما ينتظر بنداً من الكشف.',
  },
  chooseDocument: { en: 'An invoice or bill owed', ar: 'فاتورة مستحقة' },
  invoices: { en: 'Invoices', ar: 'الفواتير' },
  bills: { en: 'Bills', ar: 'فواتير الموردين' },
  noDocuments: { en: 'Nothing is owed.', ar: 'لا يوجد مستحق.' },
  chooseParty: { en: 'Who paid in advance', ar: 'من دفع مقدماً' },
  customers: { en: 'Customers', ar: 'العملاء' },
  suppliers: { en: 'Suppliers', ar: 'الموردون' },
  nobody: { en: 'Nobody matches', ar: 'لا يوجد من يطابق' },
  search: { en: 'Search', ar: 'بحث' },
  chooseAccount: { en: 'Choose an account', ar: 'اختر حساباً' },
} satisfies Record<string, Text>;

/** One thing the line is matched to, as the dialog edits it. */
type Row =
  | { key: string; kind: 'ledger'; lineId: string; amount: number; label: string }
  | { key: string; kind: 'document'; documentId: string; moneyIn: boolean; label: string; typed: string }
  | { key: string; kind: 'advance'; side: 'sales' | 'purchases'; partyId: string; label: string; typed: string }
  | { key: string; kind: 'account'; accountId: string; moneyIn: boolean; typed: string; memo: string };

let counter = 0;
const keyOf = () => `row-${++counter}`;

/** What a suggestion says, in a sentence or a few. */
export function useSuggestionText() {
  const { say, money, store } = useDashboard();
  const day = useDay();
  const named = useAccountName();
  return (suggestion: Suggestion) => {
    if (suggestion.kind === 'ledger' && suggestion.ledger) {
      const ledger = suggestion.ledger;
      return [
        `${filled(say(words.ledgerOf), { number: ledger.number ?? '' })} · ${day(ledger.date)}${ledger.memo ? ` · ${ledger.memo}` : ''}`,
      ];
    }
    if (suggestion.kind === 'documents' && suggestion.documents) {
      return suggestion.documents.map((document) => {
        const item = suggestion.items.find((each) => each.kind === 'document' && each.documentId === document.id) as
          Extract<MatchItem, { kind: 'document' }> | undefined;
        return `${filled(say(words.pays), { number: document.number, party: document.party.name })}${
          item && item.amount !== document.open ? ` · ${money(item.amount, store.currency)}` : ''
        }`;
      });
    }
    if (suggestion.kind === 'rule' && suggestion.rule) {
      return [
        filled(say(words.ruleSays), { contains: suggestion.rule.contains, account: named(suggestion.rule.account) }),
      ];
    }
    return [];
  };
}

/** Rows to edit, from a suggestion's items. */
function rowsOf(suggestion: Suggestion, currency: string, describe: (s: Suggestion) => string[]): Row[] {
  return suggestion.items.map((item, index) => {
    switch (item.kind) {
      case 'ledger':
        return {
          key: keyOf(),
          kind: 'ledger',
          lineId: item.lineId,
          amount: suggestion.ledger?.amount ?? 0,
          label: describe(suggestion)[0] ?? '',
        };
      case 'document': {
        const document = suggestion.documents?.find((each) => each.id === item.documentId);
        return {
          key: keyOf(),
          kind: 'document',
          documentId: item.documentId,
          moneyIn: MONEY_IN_KINDS.includes(document?.kind ?? 'invoice'),
          label: describe(suggestion)[index] ?? '',
          typed: moneyToInput(item.amount, currency),
        };
      }
      case 'advance':
        return {
          key: keyOf(),
          kind: 'advance',
          side: item.side,
          partyId: item.partyId,
          label: '',
          typed: moneyToInput(item.amount, currency),
        };
      case 'account':
        return {
          key: keyOf(),
          kind: 'account',
          accountId: item.accountId,
          moneyIn: item.amount > 0,
          typed: moneyToInput(Math.abs(item.amount), currency),
          memo: item.memo,
        };
    }
  });
}

/** What a row adds to the line, signed; null while its amount cannot be read. */
function signed(row: Row, currency: string): number | null {
  if (row.kind === 'ledger') return row.amount;
  const value = moneyFromInput(row.typed, currency);
  if (value === null || value <= 0) return null;
  const moneyIn = row.kind === 'advance' ? row.side === 'sales' : row.moneyIn;
  return moneyIn ? value : -value;
}

/** Matches a statement line to what it was. */
export function MatchDialog({
  line,
  bankLedgerAccountId,
  onClose,
  onDone,
}: {
  line: Line;
  /** The bank account's own account in the chart, which cannot be the other side of its own line. */
  bankLedgerAccountId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, money, store, can, notify } = useDashboard();
  const day = useDay();
  const describe = useSuggestionText();
  const currency = store.currency;
  const sure = line.suggestions.find((each) => each.sure);
  const [rows, setRows] = useState<Row[]>(() => (sure ? rowsOf(sure, currency, describe) : []));
  const [picking, setPicking] = useState<'ledger' | 'document' | 'advance' | null>(null);
  const moneyIn = line.amount > 0;
  const sum = rows.reduce((total, row) => total + (signed(row, currency) ?? 0), 0);
  const left = line.amount - sum;
  const change = (key: string, part: Partial<Row>) =>
    setRows((all) => all.map((row) => (row.key === key ? ({ ...row, ...part } as Row) : row)));
  const remove = (key: string) => setRows((all) => all.filter((row) => row.key !== key));
  const fill = (typed?: string) => typed ?? (left !== 0 ? moneyToInput(Math.abs(left), currency) : '');

  const save = async () => {
    const items: MatchItem[] = rows.map((row, index) => {
      if (row.kind === 'ledger') return { kind: 'ledger', lineId: row.lineId };
      const value = moneyFromInput(row.typed, currency);
      if (value === null || value <= 0) {
        throw new ApiError(422, 'INVALID_INPUT', say(text.badAmount), {
          [`items.${index}.amount`]: say(text.badAmount),
        });
      }
      if (row.kind === 'document') return { kind: 'document', documentId: row.documentId, amount: value };
      if (row.kind === 'advance') return { kind: 'advance', side: row.side, partyId: row.partyId, amount: value };
      if (!row.accountId) {
        throw new ApiError(422, 'INVALID_INPUT', say(words.chooseAccount), {
          [`items.${index}.accountId`]: say(words.chooseAccount),
        });
      }
      return { kind: 'account', accountId: row.accountId, amount: row.moneyIn ? value : -value, memo: row.memo };
    });
    await api<Line>('POST', at(`/banking/lines/${line.id}/match`), { items });
    notify(say(words.matchedDone));
    onClose();
    onDone();
  };

  return (
    <>
      <Dialog title={say(words.matchTitle)} onClose={onClose}>
        <div className="dialog-body stack">
          <div className="match-line">
            <div>
              <strong className="memo">{line.description}</strong>
              <span className="soft">{[day(line.date), line.reference].filter(Boolean).join(' · ')}</span>
            </div>
            <strong className={`nowrap ${moneyIn ? 'money-in' : ''}`}>{money(line.amount, currency)}</strong>
          </div>

          {line.suggestions.length > 0 ? (
            <div>
              <h3 className="small-heading">{say(words.suggested)}</h3>
              <ul className="suggestions">
                {line.suggestions.map((suggestion, index) => (
                  <li key={index}>
                    <div>
                      {describe(suggestion).map((sentence) => (
                        <span key={sentence} className="memo">
                          {sentence}
                        </span>
                      ))}
                      {suggestion.sure ? <Badge tone="good">{say(words.sure)}</Badge> : null}
                    </div>
                    <Button onClick={() => setRows(rowsOf(suggestion, currency, describe))}>{say(words.use)}</Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <Form save={save} saveLabel={say(words.match)} onCancel={onClose} disabled={rows.length === 0 || left !== 0}>
            {(errors) => (
              <>
                <h3 className="small-heading">{say(words.itWas)}</h3>
                {rows.length === 0 ? <p className="soft">{say(words.nothingYet)}</p> : null}
                {rows.map((row, index) => (
                  <MatchRow
                    key={row.key}
                    row={row}
                    index={index}
                    errors={errors}
                    bankLedgerAccountId={bankLedgerAccountId}
                    change={(part) => change(row.key, part)}
                    remove={() => remove(row.key)}
                  />
                ))}
                <div className="button-row">
                  <Button onClick={() => setPicking('ledger')}>+ {say(words.addLedger)}</Button>
                  {can('invoicing.view') ? (
                    <>
                      <Button onClick={() => setPicking('document')}>+ {say(words.addDocument)}</Button>
                      <Button onClick={() => setPicking('advance')}>+ {say(words.addAdvance)}</Button>
                    </>
                  ) : null}
                  <Button
                    onClick={() =>
                      setRows((all) => [
                        ...all,
                        {
                          key: keyOf(),
                          kind: 'account',
                          accountId: '',
                          moneyIn: left > 0 || (left === 0 && moneyIn),
                          typed: fill(),
                          memo: '',
                        },
                      ])
                    }
                  >
                    + {say(words.addAccount)}
                  </Button>
                </div>
                <p className={left === 0 ? 'match-total' : 'match-total match-short'} role="status">
                  {filled(say(words.adds), { sum: money(sum, currency), amount: money(line.amount, currency) })}
                  {left !== 0 && rows.length > 0
                    ? ` · ${filled(say(words.short), { amount: money(left, currency) })}`
                    : ''}
                </p>
                {errors['items'] ? (
                  <p className="form-error" role="alert">
                    {errors['items']}
                  </p>
                ) : null}
              </>
            )}
          </Form>
        </div>
      </Dialog>
      {picking === 'ledger' ? (
        <LedgerPicker
          bankAccountId={line.bankAccountId}
          amount={left !== 0 ? left : line.amount}
          taken={rows.flatMap((row) => (row.kind === 'ledger' ? [row.lineId] : []))}
          onClose={() => setPicking(null)}
          onChoose={(ledger) => {
            setRows((all) => [
              ...all,
              {
                key: keyOf(),
                kind: 'ledger',
                lineId: ledger.id,
                amount: ledger.amount,
                label: `${filled(say(words.ledgerOf), { number: ledger.number ?? '' })} · ${day(ledger.date)}${ledger.memo ? ` · ${ledger.memo}` : ''}`,
              },
            ]);
            setPicking(null);
          }}
        />
      ) : null}
      {picking === 'document' ? (
        <DocumentPicker
          moneyIn={moneyIn}
          onClose={() => setPicking(null)}
          onChoose={(document) => {
            const documentIn = MONEY_IN_KINDS.includes(document.kind);
            const wanted = Math.abs(left) || Math.abs(line.amount);
            setRows((all) => [
              ...all,
              {
                key: keyOf(),
                kind: 'document',
                documentId: document.id,
                moneyIn: documentIn,
                label: filled(say(words.pays), { number: document.number ?? '', party: document.party.name }),
                typed: moneyToInput(Math.min(document.open, wanted), currency),
              },
            ]);
            setPicking(null);
          }}
        />
      ) : null}
      {picking === 'advance' ? (
        <PartyPicker
          moneyIn={moneyIn}
          onClose={() => setPicking(null)}
          onChoose={(side, party) => {
            setRows((all) => [
              ...all,
              {
                key: keyOf(),
                kind: 'advance',
                side,
                partyId: party.id,
                label: filled(say(side === 'sales' ? words.advanceFrom : words.advanceTo), { party: party.name }),
                typed: fill(),
              },
            ]);
            setPicking(null);
          }}
        />
      ) : null}
    </>
  );
}

function MatchRow({
  row,
  index,
  errors,
  bankLedgerAccountId,
  change,
  remove,
}: {
  row: Row;
  index: number;
  errors: Record<string, string>;
  bankLedgerAccountId: string;
  change: (part: Partial<Row>) => void;
  remove: () => void;
}) {
  const { say, at, money, store } = useDashboard();
  const named = useAccountName();
  const accounts = useApi<ChartAccount[]>(row.kind === 'account' ? at('/accounting/accounts') : null);
  const error = (field: string) => errors[`items.${index}.${field}`];
  const removeButton = (
    <Button look="quiet" className="match-remove" aria-label={say(words.removeItem)} onClick={remove}>
      <Trash2 aria-hidden size={16} />
    </Button>
  );
  if (row.kind === 'ledger') {
    return (
      <div className="match-row">
        <span className="memo">{row.label}</span>
        <span className="nowrap">{money(row.amount, store.currency)}</span>
        {removeButton}
        {error('lineId') ? <p className="form-error">{error('lineId')}</p> : null}
      </div>
    );
  }
  const amountField = (
    <Field label={`${say(text.amount)} (${store.currency})`} error={error('amount')}>
      {(props) => (
        <input
          {...props}
          inputMode="decimal"
          dir="ltr"
          required
          className="input-short"
          value={row.typed}
          onChange={(event) => change({ typed: event.target.value })}
        />
      )}
    </Field>
  );
  if (row.kind === 'document' || row.kind === 'advance') {
    const problem = error(row.kind === 'document' ? 'documentId' : 'partyId');
    return (
      <div className="match-row match-row-edit">
        <span className="memo">{row.label}</span>
        {amountField}
        {removeButton}
        {problem ? <p className="form-error">{problem}</p> : null}
      </div>
    );
  }
  const choosable = (accounts.data ?? []).filter(
    (account) =>
      !account.archived &&
      account.id !== bankLedgerAccountId &&
      account.type !== 'receivable' &&
      account.type !== 'payable',
  );
  return (
    <div className="match-row match-row-account">
      <Field label={say(text.account)} error={error('accountId')}>
        {(props) => (
          <Select {...props} value={row.accountId} onChange={(event) => change({ accountId: event.target.value })}>
            <option value="">{say(words.chooseAccount)}</option>
            {choosable.map((account) => (
              <option key={account.id} value={account.id}>
                {named(account)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={say(words.direction)}>
        {(props) => (
          <Select
            {...props}
            value={row.moneyIn ? 'in' : 'out'}
            onChange={(event) => change({ moneyIn: event.target.value === 'in' })}
          >
            <option value="in">{say(text.moneyIn)}</option>
            <option value="out">{say(text.moneyOut)}</option>
          </Select>
        )}
      </Field>
      {amountField}
      <Field label={say(text.memo)} error={error('memo')}>
        {(props) => (
          <input
            {...props}
            maxLength={200}
            value={row.memo}
            onChange={(event) => change({ memo: event.target.value })}
          />
        )}
      </Field>
      {removeButton}
    </div>
  );
}

function LedgerPicker({
  bankAccountId,
  amount,
  taken,
  onClose,
  onChoose,
}: {
  bankAccountId: string;
  amount: number;
  taken: string[];
  onClose: () => void;
  onChoose: (line: LedgerLine) => void;
}) {
  const { say, at, money, store } = useDashboard();
  const day = useDay();
  const [search, setSearch] = useState('');
  const [same, setSame] = useState<'same' | 'any'>('same');
  const found = useApi<LedgerLine[]>(
    at(
      `/banking/accounts/${bankAccountId}/ledger-lines${queryOf({ search, amount: same === 'same' ? String(amount) : '' })}`,
    ),
  );
  return (
    <Dialog title={say(words.chooseLedger)} onClose={onClose}>
      <div className="dialog-body stack">
        <div className="toolbar">
          <Choices
            label={say(text.amount)}
            value={same}
            onChange={setSame}
            options={[
              { value: 'same', label: say(words.sameAmount) },
              { value: 'any', label: say(words.anyAmount) },
            ]}
          />
          <SearchBox label={say(words.search)} value={search} onChange={setSearch} />
        </div>
        <Ready from={found}>
          {(lines) => {
            const open = lines.filter((each) => !taken.includes(each.id));
            return open.length === 0 ? (
              <p className="soft">{say(search || same === 'same' ? text.noMatch : words.noLedger)}</p>
            ) : (
              <ul className="pick-list">
                {open.map((each) => (
                  <li key={each.id}>
                    <button type="button" onClick={() => onChoose(each)}>
                      <span className="pick-spread">
                        <strong>
                          <bdi dir="ltr">{each.number}</bdi> · {day(each.date)}
                        </strong>
                        <span className="nowrap">{money(each.amount, store.currency)}</span>
                      </span>
                      {each.memo ? <span className="soft">{each.memo}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            );
          }}
        </Ready>
      </div>
    </Dialog>
  );
}

interface OpenDocument {
  id: string;
  kind: string;
  number: string | null;
  date: string;
  party: { id: string; name: string };
  open: number;
  currency: string;
}

function DocumentPicker({
  moneyIn,
  onClose,
  onChoose,
}: {
  moneyIn: boolean;
  onClose: () => void;
  onChoose: (document: OpenDocument) => void;
}) {
  const { say, at, money } = useDashboard();
  const day = useDay();
  const [side, setSide] = useState<'sales' | 'purchases'>(moneyIn ? 'sales' : 'purchases');
  const [search, setSearch] = useState('');
  const found = useList<OpenDocument>(
    at(`/invoicing/${side === 'sales' ? 'invoices' : 'bills'}${queryOf({ state: 'open', search, limit: '50' })}`),
  );
  return (
    <Dialog title={say(words.chooseDocument)} onClose={onClose}>
      <div className="dialog-body stack">
        <div className="toolbar">
          <Choices
            label={say(words.chooseDocument)}
            value={side}
            onChange={setSide}
            options={[
              { value: 'sales', label: say(words.invoices) },
              { value: 'purchases', label: say(words.bills) },
            ]}
          />
          <SearchBox label={say(words.search)} value={search} onChange={setSearch} />
        </div>
        <Ready from={{ ...found, set: () => undefined }}>
          {(documents) =>
            documents.length === 0 ? (
              <p className="soft">{say(search ? text.noMatch : words.noDocuments)}</p>
            ) : (
              <ul className="pick-list">
                {documents.map((each) => (
                  <li key={each.id}>
                    <button type="button" onClick={() => onChoose(each)}>
                      <span className="pick-spread">
                        <strong>
                          <bdi dir="ltr">{each.number}</bdi> · {each.party.name}
                        </strong>
                        <span className="nowrap">{money(each.open, each.currency)}</span>
                      </span>
                      <span className="soft">{day(each.date)}</span>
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

function PartyPicker({
  moneyIn,
  onClose,
  onChoose,
}: {
  moneyIn: boolean;
  onClose: () => void;
  onChoose: (side: 'sales' | 'purchases', party: { id: string; name: string }) => void;
}) {
  const { say, at } = useDashboard();
  const [side, setSide] = useState<'sales' | 'purchases'>(moneyIn ? 'sales' : 'purchases');
  const [search, setSearch] = useState('');
  const found = useList<{ id: string; name: string; email: string | null }>(
    at(`/invoicing/${side === 'sales' ? 'customers' : 'suppliers'}${queryOf({ search, limit: '20' })}`),
  );
  return (
    <Dialog title={say(words.chooseParty)} onClose={onClose}>
      <div className="dialog-body stack">
        <div className="toolbar">
          <Choices
            label={say(words.chooseParty)}
            value={side}
            onChange={setSide}
            options={[
              { value: 'sales', label: say(words.customers) },
              { value: 'purchases', label: say(words.suppliers) },
            ]}
          />
          <SearchBox label={say(words.search)} value={search} onChange={setSearch} />
        </div>
        <Ready from={{ ...found, set: () => undefined }}>
          {(people) =>
            people.length === 0 ? (
              <p className="soft">{say(words.nobody)}</p>
            ) : (
              <ul className="pick-list">
                {people.map((each) => (
                  <li key={each.id}>
                    <button type="button" onClick={() => onChoose(side, each)}>
                      <strong>{each.name}</strong>
                      {each.email ? <span className="soft">{each.email}</span> : null}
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
