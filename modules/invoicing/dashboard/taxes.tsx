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
import { useState, type ReactNode } from 'react';
import { RegistrationPanel } from './registration.js';
import {
  filled,
  TAX_KIND_WORDS,
  text,
  useAccountName,
  type Account,
  type Registration,
  type Tax,
  type TaxKind,
  type TaxPart,
} from './shared.js';

const words = {
  add: { en: 'Add tax rate', ar: 'إضافة نسبة ضريبة' },
  edit: { en: 'Change tax rate', ar: 'تعديل نسبة الضريبة' },
  note: {
    en: 'The store’s tax registration, and the rates invoice and bill lines can carry. A changed rate applies to what is saved after: posted documents keep their tax.',
    ar: 'التسجيل الضريبي للمتجر، والنسب التي يمكن أن تحملها بنود الفواتير. النسبة المعدلة تسري على ما يُحفظ بعدها، وتحتفظ المستندات المرحّلة بضريبتها.',
  },
  rates: { en: 'Tax rates', ar: 'نسب الضريبة' },
  kind: { en: 'Kind', ar: 'النوع' },
  kindNote: {
    en: 'How the return counts its lines. Zero-rated, exempt and out of scope rates carry no tax. Reverse charge is on purchases: the store owes the tax and takes it back.',
    ar: 'كيف يحتسب الإقرار بنودها. لا ضريبة على النسب الصفرية والمعفاة وخارج النطاق. الاحتساب العكسي على المشتريات: يدين المتجر بالضريبة ويستردها.',
  },
  interState: { en: 'To another state', ar: 'إلى ولاية أخرى' },
  interStateNote: {
    en: 'India: the parts on a supply to another state, such as IGST 18%, with the same total. Leave empty for a rate used only within the state.',
    ar: 'الهند: الأجزاء على التوريد إلى ولاية أخرى، مثل IGST 18%، بالإجمالي نفسه. اتركها فارغة لنسبة تُستخدم داخل الولاية فقط.',
  },
  addInterState: { en: 'Add parts for another state', ar: 'إضافة أجزاء لولاية أخرى' },
  removeInterState: { en: 'Use only within the state', ar: 'للاستخدام داخل الولاية فقط' },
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
  const registration = useApi<Registration>(at('/invoicing/tax-registration'));
  const [editing, setEditing] = useState<Tax | 'new' | null>(null);
  const canChange = can('invoicing.taxes');
  const add = canChange ? (
    <Button look="main" onClick={() => setEditing('new')}>
      {say(words.add)}
    </Button>
  ) : undefined;
  return (
    <Page title={say(text.taxes)} note={say(words.note)} actions={add}>
      <Ready from={registration}>
        {(found) => (
          <RegistrationPanel registration={found} onChanged={registration.reload} onRatesAdded={taxes.reload} />
        )}
      </Ready>
      <Panel title={say(words.rates)}>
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
                      <th scope="col">{say(words.kind)}</th>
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
                        <td>{say(TAX_KIND_WORDS[tax.kind])}</td>
                        <td className="end">
                          <bdi dir="ltr">{tax.rateText}</bdi>
                        </td>
                        <td className="wide">
                          <bdi>
                            {tax.parts.map((part) => `${part.name} ${part.rate / 100}%`).join(' + ') || '–'}
                            {tax.interState
                              ? ` · ${say(words.interState)}: ${tax.interState.map((part) => `${part.name} ${part.rate / 100}%`).join(' + ')}`
                              : ''}
                          </bdi>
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
          india={registration.data?.scheme === 'in_gst'}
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

const KINDS: TaxKind[] = ['standard', 'zero', 'exempt', 'out_of_scope', 'reverse_charge'];
const TAXED: TaxKind[] = ['standard', 'reverse_charge'];

const draftsOf = (parts: TaxPart[]): PartDraft[] =>
  parts.map((part) => ({
    key: nextPartKey(),
    name: part.name,
    rate: String(part.rate / 100),
    salesAccountId: part.salesAccountId ?? '',
    purchasesAccountId: part.purchasesAccountId ?? '',
  }));

function TaxDialog({
  tax,
  india,
  onClose,
  onSaved,
}: {
  tax?: Tax;
  india: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { say, at, notify, store } = useDashboard();
  const named = useAccountName();
  const accounts = useApi<Account[]>(at('/accounting/accounts'));
  const languages = store.languages.length ? store.languages : (['en'] as const);
  const [name, setName] = useState<Partial<Record<string, string>>>(tax?.name ?? {});
  const [kind, setKind] = useState<TaxKind>(tax?.kind ?? 'standard');
  const [chosenUse, setApplies] = useState<Tax['applies']>(tax?.applies ?? 'both');
  const [archived, setArchived] = useState(tax?.archived ?? false);
  const roleId = (role: string) => accounts.data?.find((account) => account.role === role)?.id ?? '';
  const [parts, setParts] = useState<PartDraft[] | null>(tax ? draftsOf(tax.parts) : null);
  const [across, setAcross] = useState<PartDraft[] | null>(tax?.interState ? draftsOf(tax.interState) : null);
  const taxed = TAXED.includes(kind);
  // Reverse charge is the store's own tax on what it buys.
  const applies = kind === 'reverse_charge' ? 'purchases' : chosenUse;
  // A new rate starts with one part on the chart's sales and purchase tax accounts, once they are known.
  const firstPart = (out: string[], into: string[]): PartDraft => ({
    key: nextPartKey(),
    name: '',
    rate: '',
    salesAccountId: out.map(roleId).find(Boolean) ?? '',
    purchasesAccountId: into.map(roleId).find(Boolean) ?? '',
  });
  const shown =
    parts ??
    (accounts.data
      ? [{ ...firstPart(['vat_out', 'tax_out', 'cgst_out'], ['vat_in', 'tax_in', 'cgst_in']), key: 0 }]
      : []);

  const save = async () => {
    const wrong: Record<string, string> = {};
    const check = (drafts: PartDraft[], field: string) =>
      drafts.forEach((part, i) => {
        if (rateOf(part.rate) === null) wrong[`${field}.${i}.rate`] = say(words.badRate);
      });
    if (taxed) {
      check(shown, 'parts');
      if (across) check(across, 'interState');
    }
    if (Object.keys(wrong).length > 0) {
      throw new ApiError(422, 'INVALID_INPUT', say(words.badRate), wrong);
    }
    const sent = (drafts: PartDraft[]) =>
      drafts.map((part) => ({
        name: part.name,
        rate: rateOf(part.rate)!,
        salesAccountId: applies === 'purchases' ? null : part.salesAccountId || null,
        purchasesAccountId: applies === 'sales' ? null : part.purchasesAccountId || null,
      }));
    const body = {
      name,
      applies,
      kind,
      parts: taxed ? sent(shown) : [],
      interState: taxed && india && across && across.length > 0 ? sent(across) : null,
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
                  <div className="form-row">
                    <Field label={say(words.kind)} error={errors['kind']}>
                      {(props) => (
                        <Select {...props} value={kind} onChange={(event) => setKind(event.target.value as TaxKind)}>
                          {KINDS.map((each) => (
                            <option key={each} value={each}>
                              {say(TAX_KIND_WORDS[each])}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={say(words.usedOn)} error={errors['applies']}>
                      {(props) => (
                        <Select
                          {...props}
                          disabled={kind === 'reverse_charge'}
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
                  </div>
                  <p className="soft">{say(words.kindNote)}</p>
                  {taxed ? (
                    <PartsEditor
                      legend={say(words.parts)}
                      note={say(words.partsNote)}
                      field="parts"
                      drafts={shown}
                      onChange={setParts}
                      applies={applies}
                      errors={errors}
                      accountOptions={accountOptions}
                      newPart={() => ({
                        key: nextPartKey(),
                        name: '',
                        rate: '',
                        salesAccountId: shown[0]?.salesAccountId ?? '',
                        purchasesAccountId: shown[0]?.purchasesAccountId ?? '',
                      })}
                    />
                  ) : null}
                  {taxed && india ? (
                    across ? (
                      <>
                        <PartsEditor
                          legend={say(words.interState)}
                          note={say(words.interStateNote)}
                          field="interState"
                          drafts={across}
                          onChange={setAcross}
                          applies={applies}
                          errors={errors}
                          accountOptions={accountOptions}
                          newPart={() => firstPart(['igst_out'], ['igst_in'])}
                        />
                        <Button look="quiet" onClick={() => setAcross(null)}>
                          {say(words.removeInterState)}
                        </Button>
                      </>
                    ) : (
                      <Button
                        look="quiet"
                        onClick={() => {
                          const total = shown.reduce((sum, part) => sum + (rateOf(part.rate) ?? 0), 0);
                          setAcross([
                            {
                              ...firstPart(['igst_out'], ['igst_in']),
                              name: 'IGST',
                              rate: total ? String(total / 100) : '',
                            },
                          ]);
                        }}
                      >
                        <Plus aria-hidden size={16} />
                        {say(words.addInterState)}
                      </Button>
                    )
                  ) : null}
                  {errors['interState'] ? <p className="form-error">{errors['interState']}</p> : null}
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

/** A rate's parts, each with its name, its percent and its accounts. */
function PartsEditor({
  legend,
  note,
  field,
  drafts,
  onChange,
  applies,
  errors,
  accountOptions,
  newPart,
}: {
  legend: string;
  note: string;
  field: 'parts' | 'interState';
  drafts: PartDraft[];
  onChange: (drafts: PartDraft[]) => void;
  applies: Tax['applies'];
  errors: Record<string, string>;
  accountOptions: ReactNode;
  newPart: () => PartDraft;
}) {
  const { say } = useDashboard();
  const change = (key: number, patch: Partial<PartDraft>) =>
    onChange(drafts.map((part) => (part.key === key ? { ...part, ...patch } : part)));
  return (
    <fieldset className="tax-parts">
      <legend>{legend}</legend>
      <p className="soft">{note}</p>
      {drafts.map((part, i) => (
        <div
          key={part.key}
          className="tax-part"
          aria-label={`${legend}: ${filled(say(words.partLabel), { n: i + 1 })}`}
          role="group"
        >
          <div className="form-row">
            <Field label={say(words.partName)} error={errors[`${field}.${i}.name`]}>
              {(props) => (
                <input
                  {...props}
                  maxLength={40}
                  value={part.name}
                  onChange={(event) => change(part.key, { name: event.target.value })}
                />
              )}
            </Field>
            <Field label={say(words.partRate)} error={errors[`${field}.${i}.rate`]}>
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
            <Field label={say(words.salesAccount)} error={errors[`${field}.${i}.salesAccountId`]}>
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
            <Field label={say(words.purchasesAccount)} error={errors[`${field}.${i}.purchasesAccountId`]}>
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
          {drafts.length > 1 ? (
            <Button
              look="quiet"
              aria-label={filled(say(words.removePart), { n: i + 1 })}
              onClick={() => onChange(drafts.filter((each) => each.key !== part.key))}
            >
              <Trash2 aria-hidden size={16} />
              {say({ en: 'Remove', ar: 'حذف' })}
            </Button>
          ) : null}
        </div>
      ))}
      {drafts.length < 4 ? (
        <Button look="quiet" onClick={() => onChange([...drafts, newPart()])}>
          <Plus aria-hidden size={16} />
          {say(words.addPart)}
        </Button>
      ) : null}
      {errors[field] ? <p className="form-error">{errors[field]}</p> : null}
    </fieldset>
  );
}
