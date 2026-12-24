import {
  api,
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
  Page,
  Panel,
  queryOf,
  Ready,
  Select,
  Switch,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import { ImportDialog } from './import.js';
import { Matched, ToMatch } from './lines.js';
import {
  accountNote,
  filled,
  text,
  useAccountName,
  useCount,
  useDay,
  type BankAccount,
  type ChartAccount,
  type Statement,
} from './shared.js';

const words = {
  add: { en: 'Add bank account', ar: 'إضافة حساب بنكي' },
  added: { en: 'Bank account added', ar: 'تمت إضافة الحساب البنكي' },
  changed: { en: 'Saved', ar: 'تم الحفظ' },
  none: { en: 'No bank accounts yet', ar: 'لا توجد حسابات بنكية بعد' },
  noneNote: {
    en: 'Add each account the store banks with. Import its statements, then match each line to what it was, so the books agree with the bank.',
    ar: 'أضف كل حساب يتعامل به المتجر مع البنك. استورد كشوفه، ثم طابق كل بند بما كان، لتتفق الدفاتر مع البنك.',
  },
  chartAccount: { en: 'Account in the chart', ar: 'الحساب في الدليل' },
  newChartAccount: { en: 'A new account in the chart, named as above', ar: 'حساب جديد في الدليل، بالاسم أعلاه' },
  chartHint: {
    en: 'Its money is kept in this account of the books. Only bank and cash accounts not tied to another bank account are shown.',
    ar: 'تُسجل أمواله في هذا الحساب من الدفاتر. تظهر حسابات البنك والنقدية غير المرتبطة بحساب بنكي آخر فقط.',
  },
  numberHint: {
    en: 'Only the last four are kept, to tell accounts apart.',
    ar: 'تُحفظ آخر أربعة فقط، للتمييز بين الحسابات.',
  },
  difference: { en: 'Difference', ar: 'الفرق' },
  differenceNote: {
    en: 'What the books have that the statement does not yet, and the other way round.',
    ar: 'ما في الدفاتر وليس في الكشف بعد، والعكس.',
  },
  asOf: { en: 'on {day}', ar: 'في {day}' },
  noStatement: { en: 'No statement yet', ar: 'لا يوجد كشف بعد' },

  notOnStatement: { en: 'In the books, not on a statement', ar: 'في الدفاتر وليس في الكشف' },
  lastImport: { en: 'Last import', ar: 'آخر استيراد' },
  archived: { en: 'Archived', ar: 'مؤرشف' },
  archive: { en: 'Archived: no new statements', ar: 'مؤرشف: لا كشوف جديدة' },
  showArchived: { en: 'Show archived', ar: 'عرض المؤرشفة' },
  file: { en: 'File', ar: 'الملف' },
  dates: { en: 'Dates', ar: 'التواريخ' },
  lines: { en: 'Lines', ar: 'البنود' },
  imported: { en: 'Imported', ar: 'تاريخ الاستيراد' },
  takeBack: { en: 'Take back', ar: 'سحب' },
  takeBackTitle: { en: 'Take back {file}', ar: 'سحب {file}' },
  takeBackNote: {
    en: 'Its lines are removed, so the file can be imported again. Nothing in the books changes.',
    ar: 'تُحذف بنوده، ليمكن استيراد الملف من جديد. ولا يتغير شيء في الدفاتر.',
  },
  takenBack: { en: 'Statement taken back', ar: 'تم سحب الكشف' },
  matchedFirst: {
    en: 'Unmatch its lines first to take it back.',
    ar: 'ألغِ مطابقة بنوده أولاً لسحبه.',
  },
  skipped: { en: '{count} already there', ar: '{count} موجودة من قبل' },
  noStatements: { en: 'No statements imported yet', ar: 'لم تُستورد كشوف بعد' },
} satisfies Record<string, Text>;

type Tab = '' | 'matched' | 'statements';

export function BankAccounts({ rest: [id] }: { rest: string[] }) {
  return id ? <AccountPage key={id} id={id} /> : <AccountList />;
}

function AccountList() {
  const { say, at, money, can, go, query } = useDashboard();
  const archived = query.get('archived') === '1';
  const accounts = useApi<BankAccount[]>(at('/banking/accounts'));
  const [adding, setAdding] = useState(false);
  const shown = (accounts.data ?? []).filter((account) => archived || !account.archived);
  const add = can('banking.accounts') ? (
    <Button look="main" onClick={() => setAdding(true)}>
      {say(words.add)}
    </Button>
  ) : undefined;
  const hasArchived = (accounts.data ?? []).some((account) => account.archived);
  return (
    <Page title={say(text.bankAccounts)} actions={add}>
      <Panel>
        {hasArchived ? (
          <div className="toolbar">
            <span />
            <Switch
              label={say(words.showArchived)}
              on={archived}
              onChange={(on) => go(`/bank-accounts${queryOf({ archived: on ? '1' : '' })}`, { replace: true })}
            />
          </div>
        ) : null}
        <List
          label={say(text.bankAccounts)}
          from={{ ...accounts, data: accounts.data ? shown : undefined, more: undefined, loadingMore: false }}
          open={(account) => `/bank-accounts/${account.id}`}
          columns={[
            {
              label: say(text.name),
              show: (account) => (
                <span className="bank-line">
                  <strong>{account.name}</strong>
                  {accountNote(account) ? <span className="soft">{accountNote(account)}</span> : null}
                </span>
              ),
            },
            {
              label: say(text.bookBalance),
              end: true,
              show: (account) => money(account.bookBalance, account.currency),
            },
            {
              label: say(text.statementBalance),
              end: true,
              wide: true,
              show: (account) =>
                account.statementBalance === null ? (
                  <span className="soft">–</span>
                ) : (
                  money(account.statementBalance, account.currency)
                ),
            },
            {
              label: say(text.toMatch),
              end: true,
              show: (account) =>
                account.archived ? (
                  <Badge>{say(words.archived)}</Badge>
                ) : account.toMatch ? (
                  <Badge tone="waiting">{account.toMatch}</Badge>
                ) : (
                  <span className="soft">–</span>
                ),
            },
          ]}
          empty={
            <Empty title={say(words.none)} action={add}>
              {say(words.noneNote)}
            </Empty>
          }
        />
      </Panel>
      {adding ? (
        <AccountDialog onClose={() => setAdding(false)} onDone={(account) => go(`/bank-accounts/${account.id}`)} />
      ) : null}
    </Page>
  );
}

function AccountPage({ id }: { id: string }) {
  const { say, at, money, can, go, query, date } = useDashboard();
  const day = useDay();
  const named = useAccountName();
  const count = useCount();
  const found = useApi<BankAccount>(at(`/banking/accounts/${id}`));
  const tab = (query.get('tab') ?? '') as Tab;
  const [dialog, setDialog] = useState<'import' | 'change' | null>(null);
  const account = found.data;
  const actions = account ? (
    <>
      {can('banking.accounts') ? <Button onClick={() => setDialog('change')}>{say(text.change)}</Button> : null}
      {can('banking.import') && !account.archived ? (
        <Button look="main" onClick={() => setDialog('import')}>
          {say(text.import)}
        </Button>
      ) : null}
    </>
  ) : undefined;
  return (
    <Page
      title={account?.name ?? say(text.bankAccounts)}
      note={account ? accountNote(account) || undefined : undefined}
      back={{ to: '/bank-accounts', label: say(text.bankAccounts) }}
      actions={actions}
    >
      <Ready from={found}>
        {(account) => {
          const difference = account.statementBalance === null ? null : account.bookBalance - account.statementBalance;
          return (
            <div className="split bank-page">
              <Panel>
                <div className="toolbar">
                  <Choices
                    label={say({ en: 'Show', ar: 'عرض' })}
                    value={tab}
                    onChange={(value) => go(`/bank-accounts/${id}${queryOf({ tab: value })}`, { replace: true })}
                    options={[
                      {
                        value: '',
                        label: account.toMatch ? `${say(text.toMatch)} (${account.toMatch})` : say(text.toMatch),
                      },
                      { value: 'matched', label: say(text.matched) },
                      { value: 'statements', label: say(text.statements) },
                    ]}
                  />
                </div>
                {tab === 'matched' ? (
                  <Matched account={account} reload={found.reload} />
                ) : tab === 'statements' ? (
                  <Statements account={account} reload={found.reload} />
                ) : (
                  <ToMatch account={account} reload={found.reload} />
                )}
              </Panel>
              <Panel>
                <div className="panel-body">
                  <Facts
                    items={[
                      [say(text.bookBalance), money(account.bookBalance, account.currency)],
                      [
                        say(text.statementBalance),
                        account.statementBalance === null ? (
                          <span className="soft">{say(words.noStatement)}</span>
                        ) : (
                          <span>
                            {money(account.statementBalance, account.currency)}{' '}
                            <span className="soft">
                              {filled(say(words.asOf), { day: day(account.statementDate!) })}
                            </span>
                          </span>
                        ),
                      ],
                      ...(difference !== null
                        ? ([[say(words.difference), money(difference, account.currency)]] as [string, string][])
                        : []),
                      [
                        say(text.toMatch),
                        account.toMatch ? (
                          <span>
                            {count(account.toMatch, {
                              one: { en: '1 line', ar: 'بند واحد' },
                              other: { en: '{count} lines', ar: '{count} بنود' },
                            })}
                            <span className="soft bank-in-out">
                              {say(text.moneyIn)} {money(account.toMatchIn, account.currency)} · {say(text.moneyOut)}{' '}
                              {money(account.toMatchOut, account.currency)}
                            </span>
                          </span>
                        ) : (
                          '–'
                        ),
                      ],
                      [say(words.notOnStatement), String(account.notOnStatement)],
                      [
                        say(words.chartAccount),
                        can('accounting.view') ? (
                          <Link to={`/chart-of-accounts/${account.account.id}`}>{named(account.account)}</Link>
                        ) : (
                          named(account.account)
                        ),
                      ],
                      [say(words.lastImport), account.lastImport ? date(account.lastImport) : '–'],
                    ]}
                  />
                  {difference ? <p className="soft bank-difference-note">{say(words.differenceNote)}</p> : null}
                </div>
              </Panel>
              {dialog === 'import' ? (
                <ImportDialog
                  bankAccountId={id}
                  onClose={() => setDialog(null)}
                  onDone={() => {
                    found.reload();
                    if (tab) go(`/bank-accounts/${id}`, { replace: true });
                  }}
                />
              ) : null}
              {dialog === 'change' ? (
                <AccountDialog account={account} onClose={() => setDialog(null)} onDone={() => found.reload()} />
              ) : null}
            </div>
          );
        }}
      </Ready>
    </Page>
  );
}

/** Adds a bank account, or changes one. */
function AccountDialog({
  account,
  onClose,
  onDone,
}: {
  account?: BankAccount;
  onClose: () => void;
  onDone: (account: BankAccount) => void;
}) {
  const { say, at, notify } = useDashboard();
  const named = useAccountName();
  const chart = useApi<ChartAccount[]>(account ? null : at('/accounting/accounts'));
  const taken = useApi<BankAccount[]>(account ? null : at('/banking/accounts'));
  const [name, setName] = useState(account?.name ?? '');
  const [bank, setBank] = useState(account?.bank ?? '');
  const [numberEnd, setNumberEnd] = useState(account?.numberEnd ?? '');
  const [accountId, setAccountId] = useState('');
  const [archived, setArchived] = useState(account?.archived ?? false);
  const linked = new Set((taken.data ?? []).map((each) => each.account.id));
  const free = (chart.data ?? []).filter((each) => each.type === 'bank_cash' && !each.archived && !linked.has(each.id));
  const save = async () => {
    const saved = account
      ? await api<BankAccount>('PATCH', at(`/banking/accounts/${account.id}`), { name, bank, numberEnd, archived })
      : await api<BankAccount>('POST', at('/banking/accounts'), {
          name,
          bank,
          numberEnd,
          accountId: accountId || null,
        });
    notify(say(account ? words.changed : words.added));
    onClose();
    onDone(saved);
  };
  return (
    <Dialog title={account ? account.name : say(words.add)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(text.save)} onCancel={onClose}>
          {(errors) => (
            <>
              <Field label={say(text.name)} error={errors['name']}>
                {(props) => (
                  <input
                    {...props}
                    required
                    maxLength={80}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                )}
              </Field>
              <div className="form-row">
                <Field label={say(text.bank)} error={errors['bank']}>
                  {(props) => (
                    <input {...props} maxLength={80} value={bank} onChange={(event) => setBank(event.target.value)} />
                  )}
                </Field>
                <Field label={say(text.numberEnd)} hint={say(words.numberHint)} error={errors['numberEnd']}>
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      maxLength={4}
                      className="input-short"
                      value={numberEnd}
                      onChange={(event) => setNumberEnd(event.target.value.replace(/[^0-9A-Za-z]/g, ''))}
                    />
                  )}
                </Field>
              </div>
              {account ? (
                <Switch label={say(words.archive)} on={archived} onChange={setArchived} />
              ) : (
                <Field label={say(words.chartAccount)} hint={say(words.chartHint)} error={errors['accountId']}>
                  {(props) => (
                    <Select {...props} value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                      <option value="">{say(words.newChartAccount)}</option>
                      {free.map((each) => (
                        <option key={each.id} value={each.id}>
                          {named(each)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

/** The statements imported, and taking one back while none of its lines are matched. */
function Statements({ account, reload }: { account: BankAccount; reload: () => void }) {
  const { say, at, date, can } = useDashboard();
  const day = useDay();
  const found = useApi<Statement[]>(at(`/banking/accounts/${account.id}/statements`));
  const [taking, setTaking] = useState<Statement | null>(null);
  return (
    <>
      <Ready from={found}>
        {(statements) =>
          statements.length === 0 ? (
            <Empty title={say(words.noStatements)} />
          ) : (
            <div className="table-scroll">
              <table className="table" aria-label={say(text.statements)}>
                <thead>
                  <tr>
                    <th scope="col">{say(words.file)}</th>
                    <th scope="col">{say(words.dates)}</th>
                    <th scope="col" className="end">
                      {say(words.lines)}
                    </th>
                    <th scope="col" className="wide">
                      {say(words.imported)}
                    </th>
                    {can('banking.import') ? (
                      <th scope="col">
                        <span className="visually-hidden">{say(words.takeBack)}</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {statements.map((statement) => (
                    <tr key={statement.id}>
                      <td>
                        <span className="memo">{statement.fileName || '–'}</span>
                      </td>
                      <td className="nowrap">
                        {day(statement.firstDate)} – {day(statement.lastDate)}
                      </td>
                      <td className="end">
                        <span className="bank-line">
                          <span>{statement.lines}</span>
                          {statement.skipped ? (
                            <span className="soft">{filled(say(words.skipped), { count: statement.skipped })}</span>
                          ) : null}
                        </span>
                      </td>
                      <td className="wide nowrap">{date(statement.importedAt)}</td>
                      {can('banking.import') ? (
                        <td className="end">
                          {statement.matched === 0 ? (
                            <Button look="quiet" onClick={() => setTaking(statement)}>
                              {say(words.takeBack)}
                            </Button>
                          ) : (
                            <span className="soft" title={say(words.matchedFirst)}>
                              {filled(say({ en: '{count} matched', ar: '{count} مطابقة' }), {
                                count: statement.matched,
                              })}
                            </span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Ready>
      {taking ? (
        <TakeBackDialog
          statement={taking}
          onClose={() => setTaking(null)}
          onDone={() => {
            found.reload();
            reload();
          }}
        />
      ) : null}
    </>
  );
}

function TakeBackDialog({
  statement,
  onClose,
  onDone,
}: {
  statement: Statement;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, notify } = useDashboard();
  const take = async () => {
    await api('DELETE', at(`/banking/statements/${statement.id}`));
    notify(say(words.takenBack));
    onClose();
    onDone();
  };
  return (
    <Dialog
      title={filled(say(words.takeBackTitle), { file: statement.fileName || say(text.statements) })}
      onClose={onClose}
    >
      <div className="dialog-body">
        <Form save={take} saveLabel={say(words.takeBack)} look="danger" onCancel={onClose}>
          {() => <p>{say(words.takeBackNote)}</p>}
        </Form>
      </div>
    </Dialog>
  );
}
