import {
  api,
  ApiError,
  Badge,
  Button,
  Dialog,
  Empty,
  Field,
  Form,
  Page,
  Panel,
  Ready,
  Select,
  Switch,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { filled, text, useAccountName, type Account, type Tax } from './shared.js';

const words = {
  add: { en: 'Add tax rate', ar: 'إضافة نسبة ضريبة' },
  edit: { en: 'Change tax rate', ar: 'تعديل نسبة الضريبة' },
  note: {
    en: 'The rates invoice and bill lines can carry. Add the ones your business charges and pays; nothing is filled in for you. A changed rate applies to what is saved after: posted documents keep their tax.',
    ar: 'النسب التي يمكن أن تحملها بنود الفواتير. أضف ما يفرضه نشاطك ويدفعه؛ لا يُعبأ شيء تلقائياً. النسبة المعدلة تسري على ما يُحفظ بعدها، وتحتفظ المستندات المرحّلة بضريبتها.',
  },
  none: { en: 'No tax rates yet', ar: 'لا توجد نسب ضريبة بعد' },
  noneNote: {
    en: 'Add a rate such as VAT 5%, with the account its tax goes to.',
    ar: 'أضف نسبة مثل ضريبة القيمة المضافة 5%، مع الحساب الذي تذهب إليه.',
  },
  rate: { en: 'Rate', ar: 'النسبة' },
  usedOn: { en: 'Used on', ar: 'تُستخدم في' },
  sales: { en: 'Sales', ar: 'المبيعات' },
  purchases: { en: 'Purchases', ar: 'المشتريات' },
  both: { en: 'Sales and purchases', ar: 'المبيعات والمشتريات' },
  parts: { en: 'Parts', ar: 'الأجزاء' },
  partsNote: {
    en: 'Most rates have one part. India’s GST 18% within a state has two: CGST 9% and SGST 9%.',
    ar: 'لمعظم النسب جزء واحد. لضريبة السلع والخدمات الهندية 18% داخل الولاية جزءان: CGST 9% وSGST 9%.',
  },
  partName: { en: 'Part name', ar: 'اسم الجزء' },
  partRate: { en: 'Rate (%)', ar: 'النسبة (%)' },
  salesAccount: { en: 'Account on sales', ar: 'الحساب في المبيعات' },
  purchasesAccount: { en: 'Account on purchases', ar: 'الحساب في المشتريات' },
  addPart: { en: 'Add part', ar: 'إضافة جزء' },
  removePart: { en: 'Remove part {n}', ar: 'حذف الجزء {n}' },
  partLabel: { en: 'Part {n}', ar: 'الجزء {n}' },
  chooseAccount: { en: 'Choose an account', ar: 'اختر حساباً' },
  badRate: { en: 'Enter a rate from 0 to 100, such as 5 or 2.5', ar: 'أدخل نسبة من 0 إلى 100، مثل 5 أو 2.5' },
  archive: { en: 'Archived: no new lines', ar: 'مؤرشفة: بلا بنود جديدة' },
  added: { en: 'Tax rate added', ar: 'تمت إضافة نسبة الضريبة' },
  nameIn: { en: 'Name in {language}', ar: 'الاسم بـ{language}' },
} satisfies Record<string, Text>;

const LANGUAGE_NAMES = { en: 'English', ar: 'العربية' } as const;
const USES = ['sales', 'purchases', 'both'] as const;

export function Taxes() {
  const { say, own, at, can } = useDashboard();
  const taxes = useApi<Tax[]>(at('/invoicing/taxes'));
  const [editing, setEditing] = useState<Tax | 'new' | null>(null);
  const canChange = can('invoicing.taxes');
  const add = canChange ? (
    <Button look="main" onClick={() => setEditing('new')}>
      {say(words.add)}
    </Button>
  ) : undefined;
  return (
    <Page title={say(text.taxes)} note={say(words.note)} actions={add}>
      <Panel>
        <Ready from={taxes}>
          {(rows) =>
            rows.length === 0 ? (
              <Empty title={say(words.none)} action={add}>
                {say(words.noneNote)}
              </Empty>
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">{say(text.name)}</th>
                      <th scope="col" className="end">
                        {say(words.rate)}
                      </th>
                      <th scope="col" className="wide">
                        {say(words.parts)}
                      </th>
                      <th scope="col">{say(words.usedOn)}</th>
                      <th scope="col">{say(text.status)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((tax) => (
                      <tr key={tax.id}>
                        <td>
                          {canChange ? (
                            <button type="button" className="link-button" onClick={() => setEditing(tax)}>
                              {own(tax.name)}
                            </button>
                          ) : (
                            own(tax.name)
                          )}
                        </td>
                        <td className="end">
                          <bdi dir="ltr">{tax.rateText}</bdi>
                        </td>
                        <td className="wide">
                          {tax.parts.map((part) => `${part.name} ${part.rate / 100}%`).join(' + ')}
                        </td>
                        <td>{say(words[tax.applies])}</td>
                        <td>
                          {tax.archived ? (
                            <Badge>{say(text.archived)}</Badge>
                          ) : (
                            <Badge tone="good">{say(text.active)}</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Ready>
      </Panel>
      {editing ? (
        <TaxDialog
          tax={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            taxes.reload();
          }}
        />
      ) : null}
    </Page>
  );
}

interface PartDraft {
  key: number;
  name: string;
  rate: string;
  salesAccountId: string;
  purchasesAccountId: string;
}

let partKeys = 0;
const nextPartKey = () => ++partKeys;

/** A percent as typed ("5", "2.5") in hundredths of a percent; null when it is not one. */
function rateOf(typed: string): number | null {
  const value = typed.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null;
  const hundredths = Math.round(Number(value) * 100);
  return hundredths <= 10_000 ? hundredths : null;
}

function TaxDialog({ tax, onClose, onSaved }: { tax?: Tax; onClose: () => void; onSaved: () => void }) {
  const { say, at, notify, store } = useDashboard();
  const named = useAccountName();
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const languages = store.languages.length ? store.languages : (['en'] as const);
  const [name, setName] = useState<Partial<Record<string, string>>>(tax?.name ?? {});
  const [applies, setApplies] = useState<Tax['applies']>(tax?.applies ?? 'both');
  const [archived, setArchived] = useState(tax?.archived ?? false);
  const roleId = (role: string) => accounts.data?.find((account) => account.role === role)?.id ?? '';
  const [parts, setParts] = useState<PartDraft[] | null>(
    tax
      ? tax.parts.map((part) => ({
          key: nextPartKey(),
          name: part.name,
          rate: String(part.rate / 100),
          salesAccountId: part.salesAccountId ?? '',
          purchasesAccountId: part.purchasesAccountId ?? '',
        }))
      : null,
  );
  // A new rate starts with one part on the chart's sales and purchase tax accounts, once they are known.
  const shown =
    parts ??
    (accounts.data
      ? [
          {
            key: 0,
            name: '',
            rate: '',
            salesAccountId: roleId('vat_out') || roleId('tax_out') || roleId('cgst_out'),
            purchasesAccountId: roleId('vat_in') || roleId('tax_in') || roleId('cgst_in'),
          },
        ]
      : []);
  const change = (key: number, patch: Partial<PartDraft>) =>
    setParts(shown.map((part) => (part.key === key ? { ...part, ...patch } : part)));

  const save = async () => {
    const wrong: Record<string, string> = {};
    shown.forEach((part, i) => {
      if (rateOf(part.rate) === null) wrong[`parts.${i}.rate`] = say(words.badRate);
    });
    if (Object.keys(wrong).length > 0) {
      throw new ApiError(422, 'INVALID_INPUT', say(words.badRate), wrong);
    }
    const body = {
      name,
      applies,
      parts: shown.map((part) => ({
        name: part.name,
        rate: rateOf(part.rate)!,
        salesAccountId: applies === 'purchases' ? null : part.salesAccountId || null,
        purchasesAccountId: applies === 'sales' ? null : part.purchasesAccountId || null,
      })),
    };
    if (tax) await api('PATCH', at(`/invoicing/taxes/${tax.id}`), { ...body, archived });
    else await api('POST', at('/invoicing/taxes'), body);
    notify(say(tax ? text.saved : words.added));
    onSaved();
  };
  const taxAccounts = (accounts.data ?? []).filter((account) => account.type === 'tax' && !account.archived);
  const otherAccounts = (accounts.data ?? []).filter((account) => account.type !== 'tax' && !account.archived);
  const accountOptions = (
    <>
      <option value="">{say(words.chooseAccount)}</option>
      <optgroup label={say(text.tax)}>
        {taxAccounts.map((account) => (
          <option key={account.id} value={account.id}>
            {named(account)}
          </option>
        ))}
      </optgroup>
      <optgroup label={say({ en: 'Other accounts', ar: 'حسابات أخرى' })}>
        {otherAccounts.map((account) => (
          <option key={account.id} value={account.id}>
            {named(account)}
          </option>
        ))}
      </optgroup>
    </>
  );
  return (
    <Dialog title={say(tax ? words.edit : words.add)} onClose={onClose}>
      <div className="dialog-body">
        <Ready from={accounts}>
          {() => (
            <Form save={save} saveLabel={say(text.save)} onCancel={onClose}>
              {(errors) => (
                <>
                  {languages.map((language) => (
                    <Field
                      key={language}
                      label={
                        languages.length > 1
                          ? filled(say(words.nameIn), { language: LANGUAGE_NAMES[language] })
                          : say(text.name)
                      }
                      error={errors['name'] ?? errors[`name.${language}`]}
                    >
                      {(props) => (
                        <input
                          {...props}
                          maxLength={60}
                          dir={language === 'ar' ? 'rtl' : 'ltr'}
                          value={name[language] ?? ''}
                          onChange={(event) => setName({ ...name, [language]: event.target.value })}
                        />
                      )}
                    </Field>
                  ))}
                  <Field label={say(words.usedOn)} error={errors['applies']}>
                    {(props) => (
                      <Select
                        {...props}
                        value={applies}
                        onChange={(event) => setApplies(event.target.value as Tax['applies'])}
                      >
                        {USES.map((use) => (
                          <option key={use} value={use}>
                            {say(words[use])}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <fieldset className="tax-parts">
                    <legend>{say(words.parts)}</legend>
                    <p className="soft">{say(words.partsNote)}</p>
                    {shown.map((part, i) => (
                      <div
                        key={part.key}
                        className="tax-part"
                        aria-label={filled(say(words.partLabel), { n: i + 1 })}
                        role="group"
                      >
                        <div className="form-row">
                          <Field label={say(words.partName)} error={errors[`parts.${i}.name`]}>
                            {(props) => (
                              <input
                                {...props}
                                maxLength={40}
                                value={part.name}
                                onChange={(event) => change(part.key, { name: event.target.value })}
                              />
                            )}
                          </Field>
                          <Field label={say(words.partRate)} error={errors[`parts.${i}.rate`]}>
                            {(props) => (
                              <input
                                {...props}
                                inputMode="decimal"
                                dir="ltr"
                                className="input-short"
                                value={part.rate}
                                onChange={(event) => change(part.key, { rate: event.target.value })}
                              />
                            )}
                          </Field>
                        </div>
                        {applies !== 'purchases' ? (
                          <Field label={say(words.salesAccount)} error={errors[`parts.${i}.salesAccountId`]}>
                            {(props) => (
                              <Select
                                {...props}
                                value={part.salesAccountId}
                                onChange={(event) => change(part.key, { salesAccountId: event.target.value })}
                              >
                                {accountOptions}
                              </Select>
                            )}
                          </Field>
                        ) : null}
                        {applies !== 'sales' ? (
                          <Field label={say(words.purchasesAccount)} error={errors[`parts.${i}.purchasesAccountId`]}>
                            {(props) => (
                              <Select
                                {...props}
                                value={part.purchasesAccountId}
                                onChange={(event) => change(part.key, { purchasesAccountId: event.target.value })}
                              >
                                {accountOptions}
                              </Select>
                            )}
                          </Field>
                        ) : null}
                        {shown.length > 1 ? (
                          <Button
                            look="quiet"
                            aria-label={filled(say(words.removePart), { n: i + 1 })}
                            onClick={() => setParts(shown.filter((each) => each.key !== part.key))}
                          >
                            <Trash2 aria-hidden size={16} />
                            {say({ en: 'Remove', ar: 'حذف' })}
                          </Button>
                        ) : null}
                      </div>
                    ))}
                    {shown.length < 4 ? (
                      <Button
                        look="quiet"
                        onClick={() =>
                          setParts([
                            ...shown,
                            {
                              key: nextPartKey(),
                              name: '',
                              rate: '',
                              salesAccountId: shown[0]?.salesAccountId ?? '',
                              purchasesAccountId: shown[0]?.purchasesAccountId ?? '',
                            },
                          ])
                        }
                      >
                        <Plus aria-hidden size={16} />
                        {say(words.addPart)}
                      </Button>
                    ) : null}
                    {errors['parts'] ? <p className="form-error">{errors['parts']}</p> : null}
                  </fieldset>
                  {tax ? (
                    <div className="switch-row">
                      <span className="legend">{say(words.archive)}</span>
                      <Switch label={say(words.archive)} on={archived} onChange={setArchived} />
                    </div>
                  ) : null}
                </>
              )}
            </Form>
          )}
        </Ready>
      </div>
    </Dialog>
  );
}
