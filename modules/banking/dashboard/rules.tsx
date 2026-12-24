import {
  api,
  Button,
  Dialog,
  Empty,
  Field,
  Form,
  List,
  Page,
  Panel,
  Select,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import { text, useAccountName, type BankAccount, type ChartAccount, type Rule } from './shared.js';

const words = {
  add: { en: 'Add rule', ar: 'إضافة قاعدة' },
  note: {
    en: 'A rule suggests the account for lines whose description has the words given, such as DEWA → Utilities. A person still confirms each match.',
    ar: 'تقترح القاعدة الحساب للبنود التي يحتوي بيانها على الكلمات المحددة، مثل DEWA ← المرافق. ويؤكد شخص كل مطابقة.',
  },
  none: { en: 'No rules yet', ar: 'لا توجد قواعد بعد' },
  contains: { en: 'When the description has', ar: 'عندما يحتوي البيان على' },
  containsHint: { en: 'Capital letters do not matter.', ar: 'لا يهم حجم الأحرف.' },
  direction: { en: 'For', ar: 'لـ' },
  suggest: { en: 'Suggest the account', ar: 'اقتراح الحساب' },
  memoHint: { en: 'Written on the entry the match posts.', ar: 'يُكتب على القيد الذي تُرحّله المطابقة.' },
  bankAccount: { en: 'Bank account', ar: 'الحساب البنكي' },
  added: { en: 'Rule added', ar: 'تمت إضافة القاعدة' },
  saved: { en: 'Rule saved', ar: 'تم حفظ القاعدة' },
  removed: { en: 'Rule removed', ar: 'تم حذف القاعدة' },
  removeNote: {
    en: 'Lines already matched stay as they are.',
    ar: 'تبقى البنود المطابقة من قبل كما هي.',
  },
} satisfies Record<string, Text>;

const DIRECTION: Record<Rule['direction'], Text> = { in: text.moneyIn, out: text.moneyOut, both: text.both };

export function Rules({ rest: [id] }: { rest: string[] }) {
  const { say, at, can, go } = useDashboard();
  const named = useAccountName();
  const rules = useApi<Rule[]>(at('/banking/rules'));
  const [adding, setAdding] = useState(false);
  const allowed = can('banking.match');
  const add = allowed ? (
    <Button look="main" onClick={() => setAdding(true)}>
      {say(words.add)}
    </Button>
  ) : undefined;
  const open = id ? rules.data?.find((rule) => rule.id === id) : undefined;
  return (
    <Page title={say(text.rules)} note={say(words.note)} actions={add}>
      <Panel>
        <List
          label={say(text.rules)}
          from={{ ...rules, more: undefined, loadingMore: false }}
          open={allowed ? (rule) => `/bank-rules/${rule.id}` : undefined}
          columns={[
            { label: say(words.contains), show: (rule) => <strong className="memo">{rule.contains}</strong> },
            { label: say(words.direction), wide: true, show: (rule) => say(DIRECTION[rule.direction]) },
            { label: say(text.account), show: (rule) => <span className="memo">{named(rule.account)}</span> },
            {
              label: say(words.bankAccount),
              wide: true,
              show: (rule) => rule.bankAccount?.name ?? say(text.allAccounts),
            },
          ]}
          empty={
            <Empty title={say(words.none)} action={add}>
              {say(words.note)}
            </Empty>
          }
        />
      </Panel>
      {adding || open ? (
        <RuleDialog
          rule={open}
          onClose={() => (open ? go('/bank-rules', { replace: true }) : setAdding(false))}
          onDone={rules.reload}
        />
      ) : null}
    </Page>
  );
}

function RuleDialog({ rule, onClose, onDone }: { rule?: Rule | undefined; onClose: () => void; onDone: () => void }) {
  const { say, at, notify } = useDashboard();
  const named = useAccountName();
  const chart = useApi<ChartAccount[]>(at('/accounting/accounts'));
  const banks = useApi<BankAccount[]>(at('/banking/accounts'));
  const [contains, setContains] = useState(rule?.contains ?? '');
  const [direction, setDirection] = useState<Rule['direction']>(rule?.direction ?? 'out');
  const [accountId, setAccountId] = useState(rule?.account.id ?? '');
  const [memo, setMemo] = useState(rule?.memo ?? '');
  const [bankAccountId, setBankAccountId] = useState(rule?.bankAccount?.id ?? '');
  const [removing, setRemoving] = useState(false);
  const linked = new Set((banks.data ?? []).map((each) => each.account.id));
  const choosable = (chart.data ?? []).filter(
    (each) =>
      (!each.archived || each.id === accountId) &&
      each.type !== 'receivable' &&
      each.type !== 'payable' &&
      !linked.has(each.id),
  );
  const save = async () => {
    const body = { contains, direction, accountId, memo, bankAccountId: bankAccountId || null };
    if (rule) await api('PATCH', at(`/banking/rules/${rule.id}`), body);
    else await api('POST', at('/banking/rules'), body);
    notify(say(rule ? words.saved : words.added));
    onClose();
    onDone();
  };
  const remove = async () => {
    await api('DELETE', at(`/banking/rules/${rule!.id}`));
    notify(say(words.removed));
    onClose();
    onDone();
  };
  return (
    <Dialog title={rule ? rule.contains : say(words.add)} onClose={onClose}>
      <div className="dialog-body">
        {removing ? (
          <Form save={remove} saveLabel={say(text.remove)} look="danger" onCancel={() => setRemoving(false)}>
            {() => <p>{say(words.removeNote)}</p>}
          </Form>
        ) : (
          <Form save={save} saveLabel={say(text.save)} onCancel={onClose}>
            {(errors) => (
              <>
                <Field label={say(words.contains)} hint={say(words.containsHint)} error={errors['contains']}>
                  {(props) => (
                    <input
                      {...props}
                      required
                      maxLength={100}
                      value={contains}
                      onChange={(event) => setContains(event.target.value)}
                    />
                  )}
                </Field>
                <div className="form-row">
                  <Field label={say(words.direction)} error={errors['direction']}>
                    {(props) => (
                      <Select
                        {...props}
                        value={direction}
                        onChange={(event) => setDirection(event.target.value as Rule['direction'])}
                      >
                        {(['out', 'in', 'both'] as const).map((each) => (
                          <option key={each} value={each}>
                            {say(DIRECTION[each])}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label={say(words.bankAccount)} error={errors['bankAccountId']}>
                    {(props) => (
                      <Select
                        {...props}
                        value={bankAccountId}
                        onChange={(event) => setBankAccountId(event.target.value)}
                      >
                        <option value="">{say(text.allAccounts)}</option>
                        {(banks.data ?? []).map((each) => (
                          <option key={each.id} value={each.id}>
                            {each.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>
                <Field label={say(words.suggest)} error={errors['accountId']}>
                  {(props) => (
                    <Select
                      {...props}
                      required
                      value={accountId}
                      onChange={(event) => setAccountId(event.target.value)}
                    >
                      <option value="">{say({ en: 'Choose an account', ar: 'اختر حساباً' })}</option>
                      {choosable.map((each) => (
                        <option key={each.id} value={each.id}>
                          {named(each)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={say(text.memo)} hint={say(words.memoHint)} error={errors['memo']}>
                  {(props) => (
                    <input {...props} maxLength={200} value={memo} onChange={(event) => setMemo(event.target.value)} />
                  )}
                </Field>
                {rule ? (
                  <div className="button-row">
                    <Button look="quiet" onClick={() => setRemoving(true)}>
                      {say(text.remove)}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </Form>
        )}
      </div>
    </Dialog>
  );
}
