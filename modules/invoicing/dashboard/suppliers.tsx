import {
  api,
  Button,
  Choices,
  Dialog,
  Empty,
  Field,
  Form,
  List,
  Page,
  Panel,
  queryOf,
  SearchBox,
  Select,
  Switch,
  useApi,
  useDashboard,
  useList,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import { text, type Registration, type Supplier } from './shared.js';

const words = {
  add: { en: 'Add supplier', ar: 'إضافة مورد' },
  edit: { en: 'Change supplier', ar: 'تعديل المورد' },
  search: { en: 'Search by name, email or phone', ar: 'البحث بالاسم أو البريد أو الهاتف' },
  none: { en: 'No suppliers yet', ar: 'لا يوجد موردون بعد' },
  noneNote: {
    en: 'Add the businesses you buy from, to enter their bills.',
    ar: 'أضف الجهات التي تشتري منها لإدخال فواتيرها.',
  },
  noMatch: { en: 'No supplier matches', ar: 'لا يوجد مورد مطابق' },
  noMatchNote: { en: 'Try another word.', ar: 'جرّب كلمة أخرى.' },
  added: { en: 'Supplier added', ar: 'تمت إضافة المورد' },
  state: { en: 'State', ar: 'الولاية' },
  stateHint: {
    en: 'Where the supplier is: the same state as the store means CGST and SGST, another means IGST. Taken from the GSTIN when there is one.',
    ar: 'مكان المورد: الولاية نفسها تعني CGST وSGST، وولاية أخرى تعني IGST. يؤخذ من رقم GSTIN إن وُجد.',
  },
  noState: { en: 'Not chosen', ar: 'غير محددة' },
  archive: { en: 'Archived: no new bills', ar: 'مؤرشف: بلا فواتير جديدة' },
  countryHint: { en: 'Two letters, such as AE', ar: 'حرفان، مثل AE' },
  bills: { en: 'See bills', ar: 'عرض الفواتير' },
} satisfies Record<string, Text>;

type Show = 'false' | 'true' | 'all';

export function Suppliers() {
  const { say, at, go, query, can } = useDashboard();
  const search = query.get('search') ?? '';
  const archived = (query.get('archived') ?? 'false') as Show;
  const listed = useList<Supplier>(at(`/invoicing/suppliers${queryOf({ search, archived })}`));
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const show = (change: object) => go(`/suppliers${queryOf({ search, archived, ...change })}`, { replace: true });
  const canChange = can('invoicing.purchases');
  const add = canChange ? (
    <Button look="main" onClick={() => setEditing('new')}>
      {say(words.add)}
    </Button>
  ) : undefined;
  return (
    <Page title={say(text.suppliers)} actions={add}>
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(text.status)}
            value={archived}
            onChange={(value) => show({ archived: value === 'false' ? '' : value })}
            options={[
              { value: 'false', label: say(text.active) },
              { value: 'true', label: say(text.archived) },
              { value: 'all', label: say(text.all) },
            ]}
          />
          <div className="toolbar-end">
            <SearchBox label={say(words.search)} value={search} onChange={(value) => show({ search: value })} />
          </div>
        </div>
        <List
          label={say(text.suppliers)}
          from={listed}
          columns={[
            {
              label: say(text.name),
              show: (supplier) =>
                canChange ? (
                  <button type="button" className="link-button" onClick={() => setEditing(supplier)}>
                    {supplier.name}
                  </button>
                ) : (
                  supplier.name
                ),
            },
            { label: say(text.email), wide: true, show: (supplier) => supplier.email ?? '–' },
            { label: say(text.phone), wide: true, show: (supplier) => <bdi dir="ltr">{supplier.phone ?? '–'}</bdi> },
            { label: say(text.taxNumber), wide: true, show: (supplier) => supplier.taxNumber ?? '–' },
            {
              label: say(words.bills),
              end: true,
              show: (supplier) => (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => go(`/bills?search=${encodeURIComponent(supplier.name)}`)}
                >
                  {say(words.bills)}
                </button>
              ),
            },
          ]}
          empty={
            search || archived !== 'false' ? (
              <Empty title={say(words.noMatch)}>{say(words.noMatchNote)}</Empty>
            ) : (
              <Empty title={say(words.none)} action={add}>
                {say(words.noneNote)}
              </Empty>
            )
          }
        />
      </Panel>
      {editing ? (
        <SupplierDialog
          supplier={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            listed.reload();
          }}
        />
      ) : null}
    </Page>
  );
}

function SupplierDialog({
  supplier,
  onClose,
  onSaved,
}: {
  supplier?: Supplier;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { say, at, notify } = useDashboard();
  const registration = useApi<Registration>(at('/invoicing/tax-registration'));
  const india = registration.data?.scheme === 'in_gst';
  const [form, setForm] = useState({
    region: supplier?.region ?? '',
    name: supplier?.name ?? '',
    email: supplier?.email ?? '',
    phone: supplier?.phone ?? '',
    city: supplier?.city ?? '',
    country: supplier?.country ?? '',
    taxNumber: supplier?.taxNumber ?? '',
    archived: supplier?.archived ?? false,
  });
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const save = async () => {
    const { archived, ...rest } = form;
    const country = rest.country.trim().toUpperCase();
    // A state is kept only for a supplier in India (or with no country), where it is the place of supply.
    const body = { ...rest, country, region: india && (!country || country === 'IN') ? rest.region || null : null };
    if (supplier) await api('PATCH', at(`/invoicing/suppliers/${supplier.id}`), { ...body, archived });
    else await api('POST', at('/invoicing/suppliers'), body);
    notify(say(supplier ? text.saved : words.added));
    onSaved();
  };
  const fields: [keyof typeof form, Text, number, string?][] = [
    ['email', text.email, 200, 'email'],
    ['phone', text.phone, 40, 'tel'],
    ['city', text.city, 100],
    ['taxNumber', text.taxNumber, 40],
  ];
  return (
    <Dialog title={say(supplier ? words.edit : words.add)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(text.save)} onCancel={onClose}>
          {(errors) => (
            <>
              <Field label={say(text.name)} error={errors['name']}>
                {(props) => (
                  <input
                    {...props}
                    required
                    maxLength={200}
                    value={form.name}
                    onChange={(event) => set({ name: event.target.value })}
                  />
                )}
              </Field>
              {fields.map(([key, label, most, type]) => (
                <Field key={key} label={say(label)} error={errors[key]}>
                  {(props) => (
                    <input
                      {...props}
                      type={type ?? 'text'}
                      maxLength={most}
                      dir={type ? 'ltr' : undefined}
                      value={String(form[key])}
                      onChange={(event) => set({ [key]: event.target.value })}
                    />
                  )}
                </Field>
              ))}
              <Field label={say(text.country)} hint={say(words.countryHint)} error={errors['country']}>
                {(props) => (
                  <input
                    {...props}
                    maxLength={2}
                    dir="ltr"
                    className="input-short"
                    value={form.country}
                    onChange={(event) => set({ country: event.target.value.toUpperCase() })}
                  />
                )}
              </Field>
              {india && (!form.country || form.country === 'IN') ? (
                <Field label={say(words.state)} hint={say(words.stateHint)} error={errors['region']}>
                  {(props) => (
                    <Select {...props} value={form.region} onChange={(event) => set({ region: event.target.value })}>
                      <option value="">{say(words.noState)}</option>
                      {registration.data!.places.map((each) => (
                        <option key={each.code} value={each.code}>
                          {`${each.code} · ${say(each.name)}`}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ) : null}
              {supplier ? (
                <div className="switch-row">
                  <span className="legend">{say(words.archive)}</span>
                  <Switch label={say(words.archive)} on={form.archived} onChange={(archived) => set({ archived })} />
                </div>
              ) : null}
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}
