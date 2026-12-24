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
import {
  filled,
  text,
  TYPES,
  useAccountName,
  useDay,
  type Account,
  type Entry,
  type EntryRow,
  type Journal,
} from './shared.js';

const words = {
  add: { en: 'New entry', ar: 'قيد جديد' },
  search: { en: 'Search by number or memo', ar: 'البحث بالرقم أو البيان' },
  entry: { en: 'Entry', ar: 'القيد' },
  none: { en: 'No entries yet', ar: 'لا توجد قيود بعد' },
  noneNote: {
    en: 'Write an entry by hand. Sales, purchases and payments will post here on their own later.',
    ar: 'اكتب قيداً يدوياً. ستُرحَّل المبيعات والمشتريات والمدفوعات هنا تلقائياً لاحقاً.',
  },
  noMatch: { en: 'No entry matches', ar: 'لا يوجد قيد مطابق' },
  noMatchNote: { en: 'Try another word, status or journal.', ar: 'جرّب كلمة أو حالة أو يومية أخرى.' },
  allJournals: { en: 'All journals', ar: 'كل اليوميات' },
  lines: { en: 'Lines', ar: 'البنود' },
  addLine: { en: 'Add line', ar: 'إضافة بند' },
  removeLine: { en: 'Remove line {n}', ar: 'حذف البند {n}' },
  removeColumn: { en: 'Remove', ar: 'حذف' },
  unbalanced: {
    en: 'The debits and credits must be equal before the entry is posted.',
    ar: 'يجب أن يتساوى المدين والدائن قبل ترحيل القيد.',
  },
  twoLines: { en: 'An entry needs at least two lines.', ar: 'يحتاج القيد إلى بندين على الأقل.' },
  lineLabel: { en: '{field}, line {n}', ar: '{field}، البند {n}' },
  chooseAccount: { en: 'Choose an account', ar: 'اختر حساباً' },
  badAmount: { en: 'Enter an amount, such as 12.50', ar: 'أدخل مبلغاً، مثل 12.50' },
  saveDraft: { en: 'Save draft', ar: 'حفظ كمسودة' },
  savedDraft: { en: 'Draft saved', ar: 'تم حفظ المسودة' },
  post: { en: 'Post entry', ar: 'ترحيل القيد' },
  postedDone: { en: 'Entry posted', ar: 'تم ترحيل القيد' },
  postNote: {
    en: 'Posting gives the entry its number. It can never be changed after that, only reversed.',
    ar: 'يمنح الترحيل القيد رقمه، ولا يمكن تعديله بعد ذلك، بل عكسه فقط.',
  },
  removeDraft: { en: 'Delete draft', ar: 'حذف المسودة' },
  removeDraftNote: { en: 'The draft is deleted for good.', ar: 'تُحذف المسودة نهائياً.' },
  removed: { en: 'Draft deleted', ar: 'تم حذف المسودة' },
  balanced: { en: 'Balanced', ar: 'متوازن' },
  reverse: { en: 'Reverse', ar: 'عكس القيد' },
  reverseTitle: { en: 'Reverse {number}', ar: 'عكس {number}' },
  reverseNote: {
    en: 'A new entry is posted with every line on the other side, so together they come to nothing.',
    ar: 'يُرحَّل قيد جديد بكل بند في الجانب المقابل، فيصبح مجموعهما صفراً.',
  },
  reversedDone: { en: 'Entry reversed', ar: 'تم عكس القيد' },
  reverses: { en: 'Reverses', ar: 'يعكس' },
  reversedBy: { en: 'Reversed by', ar: 'عُكس بالقيد' },
  postedAt: { en: 'Posted', ar: 'تاريخ الترحيل' },
  lockedNote: {
    en: 'Dated on or before the lock date, so it can no longer be reversed.',
    ar: 'مؤرخ في تاريخ القفل أو قبله، لذا لا يمكن عكسه.',
  },
  reversal: { en: 'Reversal', ar: 'قيد عكسي' },
  from: { en: 'From', ar: 'المصدر' },
  documentNote: {
    en: 'Posted for a document. To undo it, cancel the document there.',
    ar: 'رُحّل لمستند. لإلغائه، ألغِ المستند من هناك.',
  },
  closing: { en: 'Year-end close', ar: 'إقفال السنة' },
  readOnly: {
    en: 'This draft can be changed by people who may post entries.',
    ar: 'يمكن تعديل هذه المسودة من قِبل من يحق لهم ترحيل القيود.',
  },
} satisfies Record<string, Text>;

type Status = '' | 'draft' | 'posted';

export function Entries({ rest: [id] }: { rest: string[] }) {
  if (id === 'new') return <EntryEditor />;
  return id ? <ExistingEntry key={id} id={id} /> : <EntryList />;
}

function StatusBadge({ entry }: { entry: Pick<EntryRow, 'status' | 'reversed' | 'kind'> }) {
  const { say } = useDashboard();
  if (entry.status === 'draft') return <Badge tone="waiting">{say(text.draft)}</Badge>;
  if (entry.reversed) return <Badge>{say(text.reversed)}</Badge>;
  return <Badge tone="good">{say(text.posted)}</Badge>;
}

function EntryList() {
  const { say, own, at, go, query, can, money } = useDashboard();
  const day = useDay();
  const search = query.get('search') ?? '';
  const status = (query.get('status') ?? '') as Status;
  const journal = query.get('journal') ?? '';
  const entries = useList<EntryRow>(at(`/accounting/entries${queryOf({ search, status, journal })}`));
  const journals = useApi<Journal[]>(at('/accounting/journals'));
  const show = (change: object) =>
    go(`/journal-entries${queryOf({ search, status, journal, ...change })}`, { replace: true });
  const add = can('accounting.post') ? (
    <Button look="main" onClick={() => go('/journal-entries/new')}>
      {say(words.add)}
    </Button>
  ) : undefined;
  return (
    <Page title={say(text.entries)} actions={add}>
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(text.status)}
            value={status}
            onChange={(value) => show({ status: value })}
            options={[
              { value: '', label: say(text.all) },
              { value: 'draft', label: say(text.draft) },
              { value: 'posted', label: say(text.posted) },
            ]}
          />
          <div className="toolbar-end">
            <Select
              aria-label={say(text.journal)}
              value={journal}
              onChange={(event) => show({ journal: event.target.value })}
            >
              <option value="">{say(words.allJournals)}</option>
              {(journals.data ?? []).map((each) => (
                <option key={each.id} value={each.id}>
                  {own(each.name)}
                </option>
              ))}
            </Select>
            <SearchBox label={say(words.search)} value={search} onChange={(value) => show({ search: value })} />
          </div>
        </div>
        <List
          label={say(text.entries)}
          from={entries}
          open={(entry) => `/journal-entries/${entry.id}`}
          columns={[
            {
              label: say(words.entry),
              show: (entry) => (entry.number ? <bdi dir="ltr">{entry.number}</bdi> : say(text.draft)),
            },
            { label: say(text.date), show: (entry) => day(entry.date) },
            { label: say(text.journal), wide: true, show: (entry) => own(entry.journal.name) },
            {
              label: say(text.memo),
              wide: true,
              show: (entry) => <span className="memo">{entry.memo || '–'}</span>,
            },
            { label: say(text.status), show: (entry) => <StatusBadge entry={entry} /> },
            { label: say(text.total), end: true, show: (entry) => money(entry.total, entry.currency) },
          ]}
          empty={
            search || status || journal ? (
              <Empty title={say(words.noMatch)}>{say(words.noMatchNote)}</Empty>
            ) : (
              <Empty title={say(words.none)} action={add}>
                {say(words.noneNote)}
              </Empty>
            )
          }
        />
      </Panel>
    </Page>
  );
}

function ExistingEntry({ id }: { id: string }) {
  const { at, say, can } = useDashboard();
  const entry = useApi<Entry>(at(`/accounting/entries/${id}`));
  if (entry.data) {
    return entry.data.status === 'draft' && can('accounting.post') ? (
      <EntryEditor entry={entry.data} />
    ) : (
      <EntryView entry={entry.data} />
    );
  }
  return (
    <Page title={say(words.entry)} back={{ to: '/journal-entries', label: say(text.entries) }}>
      <Ready from={entry}>{() => null}</Ready>
    </Page>
  );
}

/** Today on the store's clock, as "2026-12-24". */
const todayIn = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

/** Keeps each line's place in the grid while lines are added and removed. */
let lineKeys = 0;
const nextLineKey = () => ++lineKeys;
const blank = (): LineDraft => ({ key: nextLineKey(), accountId: '', debit: '', credit: '', description: '' });

interface LineDraft {
  key: number;
  accountId: string;
  debit: string;
  credit: string;
  description: string;
}

function EntryEditor({ entry }: { entry?: Entry }) {
  const { say, own, at, go, notify, store, money, reloadScreen } = useDashboard();
  const named = useAccountName();
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const journals = useApi<Journal[]>(at('/accounting/journals'));
  const currency = entry?.currency ?? store.currency;

  const [journalId, setJournalId] = useState(entry?.journal.id ?? '');
  const [date, setDate] = useState(entry?.date ?? todayIn(store.timeZone));
  const [memo, setMemo] = useState(entry?.memo ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() =>
    entry
      ? entry.lines.map((line) => ({
          key: nextLineKey(),
          accountId: line.account.id,
          debit: line.debit ? moneyToInput(line.debit, currency) : '',
          credit: line.credit ? moneyToInput(line.credit, currency) : '',
          description: line.description,
        }))
      : [blank(), blank()],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  const general = journals.data?.find((each) => each.role === 'general') ?? journals.data?.[0];
  const journalShown = journalId || general?.id || '';
  const amountOf = (typed: string) => (typed.trim() === '' ? 0 : moneyFromInput(typed, currency));
  const debits = lines.reduce((sum, line) => sum + (amountOf(line.debit) ?? 0), 0);
  const credits = lines.reduce((sum, line) => sum + (amountOf(line.credit) ?? 0), 0);
  const difference = debits - credits;

  const change = (key: number, patch: Partial<LineDraft>) =>
    setLines((all) => all.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  /** Marks the amounts that are not amounts; true when there are none. */
  const amountsRight = () => {
    const wrong: Record<string, string> = {};
    lines.forEach((line, i) => {
      for (const side of ['debit', 'credit'] as const) {
        if (amountOf(line[side]) === null) wrong[`lines.${i}.${side}`] = say(words.badAmount);
      }
    });
    setErrors(wrong);
    setProblem(undefined);
    return Object.keys(wrong).length === 0;
  };
  /** Saves the entry as it stands; gives its id, or nothing when something must be put right first. */
  const save = async (): Promise<Entry | undefined> => {
    if (!amountsRight()) return undefined;
    const body = {
      journalId: journalShown,
      date,
      memo,
      lines: lines.map((line) => ({
        accountId: line.accountId,
        debit: amountOf(line.debit) ?? 0,
        credit: amountOf(line.credit) ?? 0,
        description: line.description,
      })),
    };
    return entry
      ? api<Entry>('PATCH', at(`/accounting/entries/${entry.id}`), body)
      : api<Entry>('POST', at('/accounting/entries'), body);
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
      if (!entry) go(`/journal-entries/${saved.id}`, { replace: true });
    });
  const post = () =>
    run(async () => {
      // Said before anything is saved; the API checks it again.
      if (!amountsRight()) return;
      if (lines.length < 2 || difference !== 0) {
        setProblem(say(lines.length < 2 ? words.twoLines : words.unbalanced));
        return;
      }
      const saved = await save();
      if (!saved) return;
      try {
        await api<Entry>('POST', at(`/accounting/entries/${saved.id}/post`));
      } catch (error) {
        if (entry) throw error;
        // The new entry is a draft now: show it, with what stopped it.
        notify((error as ApiError).message);
        go(`/journal-entries/${saved.id}`, { replace: true });
        return;
      }
      notify(say(words.postedDone));
      // The same address shows the posted entry once it is read again.
      if (entry) reloadScreen();
      else go(`/journal-entries/${saved.id}`, { replace: true });
    });
  const remove = async () => {
    await api('DELETE', at(`/accounting/entries/${entry!.id}`));
    notify(say(words.removed));
    go('/journal-entries', { replace: true });
  };

  const back = { to: '/journal-entries', label: say(text.entries) };
  if (!accounts.data || !journals.data) {
    return (
      <Page title={say(entry ? words.entry : words.add)} back={back}>
        {accounts.data ? <Ready from={journals}>{() => null}</Ready> : <Ready from={accounts}>{() => null}</Ready>}
      </Page>
    );
  }
  const usable = accounts.data.filter((account) => !account.archived || lines.some((l) => l.accountId === account.id));
  const lineLabel = (field: Text, n: number) => filled(say(words.lineLabel), { field: say(field), n });
  return (
    <Page
      title={
        entry ? (
          <>
            {say(words.entry)} <Badge tone="waiting">{say(text.draft)}</Badge>
          </>
        ) : (
          say(words.add)
        )
      }
      note={say(words.postNote)}
      back={back}
      actions={
        <>
          {entry ? (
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
          className="panel-body form entry-head"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void saveDraft();
          }}
        >
          <div className="form-row">
            <Field label={say(text.journal)} error={errors['journalId']}>
              {(props) => (
                <Select {...props} value={journalShown} onChange={(event) => setJournalId(event.target.value)}>
                  {journals.data!.map((each) => (
                    <option key={each.id} value={each.id} disabled={each.archived && each.id !== journalShown}>
                      {own(each.name)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={say(text.date)} error={errors['date']}>
              {(props) => (
                <input {...props} type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
              )}
            </Field>
          </div>
          <Field label={say(text.memo)} error={errors['memo']}>
            {(props) => (
              <input {...props} maxLength={500} value={memo} onChange={(event) => setMemo(event.target.value)} />
            )}
          </Field>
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
          <table className="table lines-table">
            <thead>
              <tr>
                <th scope="col">{say(text.account)}</th>
                <th scope="col">{say(text.description)}</th>
                <th scope="col" className="end">{`${say(text.debit)} (${currency})`}</th>
                <th scope="col" className="end">{`${say(text.credit)} (${currency})`}</th>
                <th scope="col">
                  <span className="visually-hidden">{say(words.removeColumn)}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => {
                const n = i + 1;
                const wrong = [
                  errors[`lines.${i}.accountId`],
                  errors[`lines.${i}.debit`],
                  errors[`lines.${i}.credit`],
                  errors[`lines.${i}.description`],
                ].filter(Boolean);
                return (
                  <LineRow key={line.key} wrong={wrong}>
                    <td>
                      <Select
                        className="cell-input cell-account"
                        aria-label={lineLabel(text.account, n)}
                        aria-invalid={!!errors[`lines.${i}.accountId`]}
                        value={line.accountId}
                        onChange={(event) => change(line.key, { accountId: event.target.value })}
                      >
                        <option value="">{say(words.chooseAccount)}</option>
                        {TYPES.map(({ type, label }) => {
                          const ofType = usable.filter((account) => account.type === type);
                          return ofType.length ? (
                            <optgroup key={type} label={say(label)}>
                              {ofType.map((account) => (
                                <option key={account.id} value={account.id} disabled={account.archived}>
                                  {named(account)}
                                </option>
                              ))}
                            </optgroup>
                          ) : null;
                        })}
                      </Select>
                    </td>
                    <td>
                      <input
                        className="cell-input"
                        aria-label={lineLabel(text.description, n)}
                        maxLength={200}
                        value={line.description}
                        onChange={(event) => change(line.key, { description: event.target.value })}
                      />
                    </td>
                    <td className="end">
                      <input
                        className="cell-input cell-money"
                        aria-label={lineLabel(text.debit, n)}
                        aria-invalid={!!errors[`lines.${i}.debit`]}
                        inputMode="decimal"
                        dir="ltr"
                        value={line.debit}
                        onChange={(event) =>
                          change(line.key, {
                            debit: event.target.value,
                            ...(event.target.value ? { credit: '' } : {}),
                          })
                        }
                      />
                    </td>
                    <td className="end">
                      <input
                        className="cell-input cell-money"
                        aria-label={lineLabel(text.credit, n)}
                        aria-invalid={!!errors[`lines.${i}.credit`]}
                        inputMode="decimal"
                        dir="ltr"
                        value={line.credit}
                        onChange={(event) =>
                          change(line.key, {
                            credit: event.target.value,
                            ...(event.target.value ? { debit: '' } : {}),
                          })
                        }
                      />
                    </td>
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
              <tr>
                <th scope="row" colSpan={2}>
                  {say(text.total)}
                </th>
                <td className="end">
                  <strong>{money(debits, currency)}</strong>
                </td>
                <td className="end">
                  <strong>{money(credits, currency)}</strong>
                </td>
                <td />
              </tr>
              <tr>
                <th scope="row" colSpan={2}>
                  {say(text.difference)}
                </th>
                <td className="end" colSpan={2}>
                  {difference === 0 ? (
                    <Badge tone="good">{say(words.balanced)}</Badge>
                  ) : (
                    <span className="out-of-balance">
                      {money(Math.abs(difference), currency)} {say(difference > 0 ? text.dr : text.cr)}
                    </span>
                  )}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        {problem || errors['lines'] ? (
          <p className="panel-body form-error lines-error" role="alert">
            {problem ?? errors['lines']}
          </p>
        ) : null}
      </Panel>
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
function LineRow({ wrong, children }: { wrong: (string | undefined)[]; children: ReactNode }) {
  return (
    <>
      <tr className={wrong.length ? 'line-wrong' : undefined}>{children}</tr>
      {wrong.length ? (
        <tr className="line-problem">
          <td colSpan={5}>{wrong.join(' · ')}</td>
        </tr>
      ) : null}
    </>
  );
}

function EntryView({ entry }: { entry: Entry }) {
  const { say, own, can, money, time } = useDashboard();
  const day = useDay();
  const [reversing, setReversing] = useState(false);
  const canReverse =
    can('accounting.post') &&
    entry.status === 'posted' &&
    entry.kind === 'manual' &&
    !entry.reversedBy &&
    !entry.locked;
  const kind = entry.kind === 'reversal' ? words.reversal : entry.kind === 'closing' ? words.closing : null;
  return (
    <Page
      title={
        <>
          {entry.number ? <bdi dir="ltr">{entry.number}</bdi> : say(words.entry)} <StatusBadge entry={entry} />
          {kind ? <Badge tone="moving">{say(kind)}</Badge> : null}
        </>
      }
      note={day(entry.date)}
      back={{ to: '/journal-entries', label: say(text.entries) }}
      actions={canReverse ? <Button onClick={() => setReversing(true)}>{say(words.reverse)}</Button> : undefined}
    >
      <div className="split">
        <Panel>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{say(text.account)}</th>
                  <th scope="col" className="wide">
                    {say(text.description)}
                  </th>
                  <th scope="col" className="end">
                    {say(text.debit)}
                  </th>
                  <th scope="col" className="end">
                    {say(text.credit)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {entry.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="wrap">
                      <Link to={`/chart-of-accounts/${line.account.id}`}>
                        <bdi>{`${line.account.code} ${own(line.account.name)}`}</bdi>
                      </Link>
                    </td>
                    <td className="wrap wide">{line.description || <span className="soft">–</span>}</td>
                    <td className="end">{line.debit ? money(line.debit, entry.currency) : ''}</td>
                    <td className="end">{line.credit ? money(line.credit, entry.currency) : ''}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{say(text.total)}</th>
                  <td className="wide" />
                  <td className="end">
                    <strong>{money(entry.total, entry.currency)}</strong>
                  </td>
                  <td className="end">
                    <strong>{money(entry.credits, entry.currency)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
        <Panel title={say(words.entry)}>
          <div className="panel-body stack">
            <Facts
              items={[
                [say(text.journal), own(entry.journal.name)],
                [say(text.date), day(entry.date)],
                ...(entry.source
                  ? [
                      [
                        say(words.from),
                        <Link key="s" to={entry.source.path}>
                          <bdi>{own(entry.source.label)}</bdi>
                        </Link>,
                      ] as [string, ReactNode],
                    ]
                  : []),
                [say(text.memo), entry.memo || '–'],
                ...(entry.postedAt ? [[say(words.postedAt), time(entry.postedAt)] as [string, ReactNode]] : []),
                ...(entry.reverses
                  ? [[say(words.reverses), <EntryLink key="r" entry={entry.reverses} />] as [string, ReactNode]]
                  : []),
                ...(entry.reversedBy
                  ? [[say(words.reversedBy), <EntryLink key="b" entry={entry.reversedBy} />] as [string, ReactNode]]
                  : []),
              ]}
            />
            {entry.status === 'draft' ? <p className="soft">{say(words.readOnly)}</p> : null}
            {entry.kind === 'document' && !entry.reversedBy ? <p className="soft">{say(words.documentNote)}</p> : null}
            {entry.locked && entry.kind === 'manual' && !entry.reversedBy ? (
              <p className="soft">{say(words.lockedNote)}</p>
            ) : null}
          </div>
        </Panel>
      </div>
      {reversing ? <ReverseDialog entry={entry} onClose={() => setReversing(false)} /> : null}
    </Page>
  );
}

function EntryLink({ entry }: { entry: { id: string; number: string | null } }) {
  return (
    <Link to={`/journal-entries/${entry.id}`}>
      <bdi dir="ltr">{entry.number}</bdi>
    </Link>
  );
}

function ReverseDialog({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const { say, at, go, notify, store } = useDashboard();
  const today = todayIn(store.timeZone);
  const [date, setDate] = useState(today < entry.date ? entry.date : today);
  const reverse = async () => {
    const made = await api<Entry>('POST', at(`/accounting/entries/${entry.id}/reverse`), { date });
    notify(say(words.reversedDone));
    go(`/journal-entries/${made.id}`);
  };
  return (
    <Dialog title={filled(say(words.reverseTitle), { number: entry.number ?? '' })} onClose={onClose}>
      <div className="dialog-body">
        <Form save={reverse} saveLabel={say(words.reverse)} onCancel={onClose}>
          {(errors) => (
            <>
              <p>{say(words.reverseNote)}</p>
              <Field label={say(text.date)} error={errors['date']}>
                {(props) => (
                  <input
                    {...props}
                    type="date"
                    required
                    min={entry.date}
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
