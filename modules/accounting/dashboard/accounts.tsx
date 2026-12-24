import {
  api,
  ApiError,
  Badge,
  Button,
  Choices,
  Empty,
  Facts,
  Field,
  Form,
  Link,
  Page,
  Panel,
  queryOf,
  Ready,
  SearchBox,
  Select,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import {
  Balance,
  languageNames,
  text,
  TYPES,
  typeLabel,
  useAccountName,
  type Account,
  type AccountType,
} from './shared.js';

const words = {
  add: { en: 'Add account', ar: 'إضافة حساب' },
  added: { en: 'Account added', ar: 'تمت إضافة الحساب' },
  search: { en: 'Search by code or name', ar: 'البحث بالرمز أو الاسم' },
  shown: { en: 'Shown', ar: 'المعروض' },
  noMatch: { en: 'No account matches', ar: 'لا يوجد حساب مطابق' },
  noMatchNote: { en: 'Try another word, or show archived accounts.', ar: 'جرّب كلمة أخرى، أو اعرض الحسابات المؤرشفة.' },
  archive: { en: 'Archive', ar: 'أرشفة' },
  restore: { en: 'Restore', ar: 'استعادة' },
  archivedDone: { en: 'Account archived', ar: 'تمت أرشفة الحساب' },
  restoredDone: { en: 'Account restored', ar: 'تمت استعادة الحساب' },
  remove: { en: 'Delete', ar: 'حذف' },
  removed: { en: 'Account deleted', ar: 'تم حذف الحساب' },
  removeNote: {
    en: 'No entry uses this account, so it can be deleted.',
    ar: 'لا يستخدم أي قيد هذا الحساب، لذا يمكن حذفه.',
  },
  usedNote: {
    en: 'Entries use this account, so it keeps its type. It can be archived once its balance is nothing.',
    ar: 'تستخدم القيود هذا الحساب، لذا يبقى نوعه كما هو. يمكن أرشفته عندما يصبح رصيده صفراً.',
  },
  roleNote: {
    en: 'The platform relies on this account, so it cannot be deleted.',
    ar: 'تعتمد المنصة على هذا الحساب، لذا لا يمكن حذفه.',
  },
  details: { en: 'Account', ar: 'الحساب' },
  change: { en: 'Change account', ar: 'تعديل الحساب' },
  noAccounts: { en: 'No accounts yet', ar: 'لا توجد حسابات بعد' },
  missing: { en: 'This account does not exist', ar: 'هذا الحساب غير موجود' },
} satisfies Record<string, Text>;

type Shown = 'active' | 'archived' | 'all';

export function Accounts({ rest: [id] }: { rest: string[] }) {
  if (id === 'new') return <AccountPage />;
  return id ? <ExistingAccount key={id} id={id} /> : <AccountList />;
}

function AccountList() {
  const { say, own, at, go, query, can } = useDashboard();
  const named = useAccountName();
  const search = query.get('search') ?? '';
  const shown = (query.get('shown') ?? 'active') as Shown;
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const show = (change: object) =>
    go(`/chart-of-accounts${queryOf({ search, shown: shown === 'active' ? undefined : shown, ...change })}`, {
      replace: true,
    });
  const needle = search.trim().toLowerCase();
  return (
    <Page
      title={say(text.accounts)}
      actions={
        can('accounting.accounts') ? (
          <Button look="main" onClick={() => go('/chart-of-accounts/new')}>
            {say(words.add)}
          </Button>
        ) : undefined
      }
    >
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(words.shown)}
            value={shown}
            onChange={(value) => show({ shown: value === 'active' ? undefined : value })}
            options={[
              { value: 'active', label: say(text.active) },
              { value: 'archived', label: say(text.archived) },
              { value: 'all', label: say(text.all) },
            ]}
          />
          <SearchBox label={say(words.search)} value={search} onChange={(value) => show({ search: value })} />
        </div>
        <Ready from={accounts}>
          {(all) => {
            const matching = all.filter(
              (account) =>
                (shown === 'all' || account.archived === (shown === 'archived')) &&
                (!needle || named(account).toLowerCase().includes(needle)),
            );
            if (all.length === 0) return <Empty title={say(words.noAccounts)} />;
            if (matching.length === 0) {
              return <Empty title={say(words.noMatch)}>{say(words.noMatchNote)}</Empty>;
            }
            return (
              <div className="table-scroll">
                <table className="table accounts-table">
                  <thead>
                    <tr>
                      <th scope="col">{say(text.code)}</th>
                      <th scope="col">{say(text.name)}</th>
                      <th scope="col" className="end">
                        {say(text.balance)}
                      </th>
                    </tr>
                  </thead>
                  {TYPES.map(({ type, label }) => {
                    const ofType = matching.filter((account) => account.type === type);
                    if (ofType.length === 0) return null;
                    return (
                      <tbody key={type}>
                        <tr className="table-group">
                          <th scope="rowgroup" colSpan={3}>
                            {say(label)}
                          </th>
                        </tr>
                        {ofType.map((account) => (
                          <tr key={account.id}>
                            <td>
                              <Link to={`/chart-of-accounts/${account.id}`}>
                                <bdi dir="ltr">{account.code}</bdi>
                              </Link>
                            </td>
                            <td className="wrap">
                              {own(account.name)} {account.archived ? <Badge>{say(text.archived)}</Badge> : null}
                            </td>
                            <td className="end">
                              <Balance debit={account.debit} credit={account.credit} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    );
                  })}
                </table>
              </div>
            );
          }}
        </Ready>
      </Panel>
    </Page>
  );
}

function ExistingAccount({ id }: { id: string }) {
  const { at, say } = useDashboard();
  // The list carries the balances, and it is short.
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const account = accounts.data?.find((each) => each.id === id);
  if (account) return <AccountPage account={account} changed={() => accounts.reload()} />;
  return (
    <Page title={say(text.accounts)} back={{ to: '/chart-of-accounts', label: say(text.accounts) }}>
      <Ready from={accounts}>{() => <Empty title={say(words.missing)} />}</Ready>
    </Page>
  );
}

function AccountPage({ account, changed }: { account?: Account; changed?: () => void }) {
  const { say, at, can, go, notify, store, money } = useDashboard();
  const named = useAccountName();
  const [code, setCode] = useState(account?.code ?? '');
  const [name, setName] = useState<Partial<Record<string, string>>>(account?.name ?? {});
  const [type, setType] = useState<AccountType>(account?.type ?? 'expense');
  const [busy, setBusy] = useState(false);
  const editable = can('accounting.accounts');
  const back = { to: '/chart-of-accounts', label: say(text.accounts) };

  const save = async () => {
    if (account) {
      await api('PATCH', at(`/accounting/accounts/${account.id}`), { code, name, type });
      notify(say(text.saved));
      changed?.();
    } else {
      const added = await api<Account>('POST', at('/accounting/accounts'), { code, name, type });
      notify(say(words.added));
      go(`/chart-of-accounts/${added.id}`, { replace: true });
    }
  };
  const act = async (work: () => Promise<unknown>, done: Text) => {
    setBusy(true);
    try {
      await work();
      notify(say(done));
    } catch (error) {
      const problem = error as ApiError;
      notify(Object.values(problem.fields ?? {})[0] ?? problem.message);
    } finally {
      setBusy(false);
    }
  };
  const archive = (archived: boolean) =>
    act(
      async () => {
        await api('PATCH', at(`/accounting/accounts/${account!.id}`), { archived });
        changed?.();
      },
      archived ? words.archivedDone : words.restoredDone,
    );
  const remove = () =>
    act(async () => {
      await api('DELETE', at(`/accounting/accounts/${account!.id}`));
      go('/chart-of-accounts', { replace: true });
    }, words.removed);

  const ledger = account
    ? `/reports/accounting.general-ledger${queryOf({ period: 'year', compare: 'none', group: 'month', filter: `accounting.account:${account.id}` })}`
    : '';
  return (
    <Page
      title={
        account ? (
          <>
            <bdi>{named(account)}</bdi> {account.archived ? <Badge>{say(text.archived)}</Badge> : null}
          </>
        ) : (
          say(words.add)
        )
      }
      back={back}
      actions={
        account && editable ? (
          <>
            {!account.used && !account.role ? (
              <Button look="danger" busy={busy} onClick={() => void remove()}>
                {say(words.remove)}
              </Button>
            ) : null}
            <Button busy={busy} onClick={() => void archive(!account.archived)}>
              {say(account.archived ? words.restore : words.archive)}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className={account ? 'split' : undefined}>
        <Panel title={account ? say(words.change) : undefined}>
          <fieldset className="panel-body plain" disabled={!editable}>
            <Form save={save} saveLabel={say(account ? text.save : words.add)} disabled={!editable}>
              {(errors) => (
                <>
                  <div className="form-row">
                    <Field label={say(text.code)} error={errors['code']}>
                      {(props) => (
                        <input
                          {...props}
                          dir="ltr"
                          maxLength={16}
                          value={code}
                          onChange={(event) => setCode(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field
                      label={say(text.type)}
                      error={errors['type']}
                      hint={account?.used ? say(words.usedNote) : undefined}
                    >
                      {(props) => (
                        <Select
                          {...props}
                          value={type}
                          disabled={account?.used}
                          onChange={(event) => setType(event.target.value as AccountType)}
                        >
                          {TYPES.map((each) => (
                            <option key={each.type} value={each.type}>
                              {say(each.label)}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                  </div>
                  {store.languages.map((language) => (
                    <Field
                      key={language}
                      label={`${say(text.name)} (${languageNames[language]})`}
                      error={
                        language === store.languages[0]
                          ? (errors['name'] ?? errors[`name.${language}`])
                          : errors[`name.${language}`]
                      }
                    >
                      {(props) => (
                        <input
                          {...props}
                          dir={language === 'ar' ? 'rtl' : 'ltr'}
                          lang={language}
                          maxLength={120}
                          value={name[language] ?? ''}
                          onChange={(event) => setName({ ...name, [language]: event.target.value })}
                        />
                      )}
                    </Field>
                  ))}
                </>
              )}
            </Form>
          </fieldset>
        </Panel>
        {account ? (
          <Panel title={say(words.details)}>
            <div className="panel-body stack">
              <Facts
                items={[
                  [say(text.type), say(typeLabel(account.type))],
                  [say(text.balance), <Balance key="b" debit={account.debit} credit={account.credit} />],
                  [say(text.debits), money(account.debit)],
                  [say(text.credits), money(account.credit)],
                ]}
              />
              <p className="soft">
                {say(account.role ? words.roleNote : account.used ? words.usedNote : words.removeNote)}
              </p>
              <p>
                <Link to={ledger}>{say(text.ledger)}</Link>
              </p>
            </div>
          </Panel>
        ) : null}
      </div>
    </Page>
  );
}
