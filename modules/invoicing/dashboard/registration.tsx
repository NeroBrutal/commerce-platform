import {
  api,
  ApiError,
  Button,
  countryName,
  Dialog,
  Empty,
  Facts,
  Field,
  Form,
  Panel,
  Select,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import { filled, text, TAX_NUMBER_WORDS, type Registration, type Scheme, type Tax } from './shared.js';

const words = {
  title: { en: 'Tax registration', ar: 'التسجيل الضريبي' },
  register: { en: 'Register', ar: 'تسجيل' },
  change: { en: 'Change', ar: 'تعديل' },
  notRegistered: { en: 'Not registered for tax', ar: 'غير مسجل ضريبياً' },
  notRegisteredNote: {
    en: 'Once registered, invoices print as tax invoices, every line needs a tax rate, and Tax works out the {return} for each period.',
    ar: 'بعد التسجيل تُطبع الفواتير فواتيرَ ضريبية، ويحتاج كل بند إلى نسبة ضريبة، ويُعدّ تطبيق الضرائب {return} لكل فترة.',
  },
  otherCountry: {
    en: 'Tax returns are built for the UAE, Saudi Arabia and India so far. For {country}, add the rates below; invoices print without a tax registration.',
    ar: 'الإقرارات الضريبية متاحة حتى الآن للإمارات والسعودية والهند. في {country} أضف النسب أدناه؛ وتُطبع الفواتير دون تسجيل ضريبي.',
  },
  legalName: { en: 'Name on the registration', ar: 'الاسم في التسجيل' },
  address: { en: 'Address', ar: 'العنوان' },
  periods: { en: 'Tax periods', ar: 'الفترات الضريبية' },
  monthly: { en: 'Monthly', ar: 'شهرية' },
  quarterly: { en: 'Quarterly', ar: 'ربع سنوية' },
  from: { en: '{period}, from {day}', ar: '{period}، من {day}' },
  startsOn: { en: 'First tax period starts', ar: 'بداية أول فترة ضريبية' },
  startsOnNote: {
    en: 'The first day of the month the registration took effect, or the first month to file here. Invoices from this day on are tax invoices.',
    ar: 'أول يوم من الشهر الذي سرى فيه التسجيل، أو أول شهر يُقدَّم إقراره من هنا. الفواتير من هذا اليوم فواتير ضريبية.',
  },
  filedThrough: { en: 'Returns filed through', ar: 'الإقرارات مقدَّمة حتى' },
  noneFiled: { en: 'None yet', ar: 'لا شيء بعد' },
  locked: {
    en: 'Returns are filed through {day}, so the periods stay as they are.',
    ar: 'الإقرارات مقدَّمة حتى {day}، لذا تبقى الفترات كما هي.',
  },
  choose: { en: 'Choose…', ar: 'اختر…' },
  saved: { en: 'Tax registration saved', ar: 'تم حفظ التسجيل الضريبي' },
  usual: { en: 'Add the usual rates', ar: 'إضافة النسب المعتادة' },
  usualNote: {
    en: 'These rates are added, each with the chart’s tax accounts. Any the store has by name already are left as they are.',
    ar: 'تُضاف هذه النسب، كل منها مع حسابات الضريبة في الدليل. وما يوجد منها بالاسم يبقى كما هو.',
  },
  gstRates: { en: 'GST rates the store charges (%)', ar: 'نسب ضريبة السلع والخدمات التي يفرضها المتجر (%)' },
  gstRatesNote: {
    en: 'Separated by commas, such as 5, 18. Each becomes CGST and SGST halves within the state, IGST to another state, and a reverse charge rate for purchases.',
    ar: 'مفصولة بفواصل، مثل 5، 18. تصبح كل نسبة نصفين CGST وSGST داخل الولاية، وIGST إلى ولاية أخرى، ونسبة احتساب عكسي للمشتريات.',
  },
  badRates: { en: 'Enter rates such as 5, 18', ar: 'أدخل نسباً مثل 5، 18' },
  add: { en: 'Add rates', ar: 'إضافة النسب' },
  added: { en: '{n} rates added', ar: 'تمت إضافة {n} من النسب' },
  addedNone: { en: 'The store has these rates already', ar: 'لدى المتجر هذه النسب بالفعل' },
} satisfies Record<string, Text>;

/** What the country's return is, and where the store is established in it. */
const SCHEME_WORDS: Record<Scheme, { name: Text; returnName: Text; place: Text | null; usual: Text[] }> = {
  ae_vat: {
    name: { en: 'UAE VAT', ar: 'ضريبة القيمة المضافة في الإمارات' },
    returnName: { en: 'VAT 201 return', ar: 'إقرار ضريبة القيمة المضافة 201' },
    place: { en: 'Emirate', ar: 'الإمارة' },
    usual: [
      { en: 'VAT 5%', ar: 'ضريبة القيمة المضافة 5%' },
      { en: 'Zero-rated', ar: 'خاضع لنسبة الصفر' },
      { en: 'Exempt', ar: 'معفى' },
      { en: 'Out of scope', ar: 'خارج نطاق الضريبة' },
      { en: 'Reverse charge 5%, on purchases', ar: 'احتساب عكسي 5%، على المشتريات' },
    ],
  },
  sa_vat: {
    name: { en: 'Saudi VAT', ar: 'ضريبة القيمة المضافة في السعودية' },
    returnName: { en: 'VAT return', ar: 'إقرار ضريبة القيمة المضافة' },
    place: null,
    usual: [
      { en: 'VAT 15%', ar: 'ضريبة القيمة المضافة 15%' },
      { en: 'Zero-rated', ar: 'خاضع لنسبة الصفر' },
      { en: 'Exempt', ar: 'معفى' },
      { en: 'Out of scope', ar: 'خارج نطاق الضريبة' },
      { en: 'Reverse charge 15%, on purchases', ar: 'احتساب عكسي 15%، على المشتريات' },
    ],
  },
  in_gst: {
    name: { en: 'India GST', ar: 'ضريبة السلع والخدمات في الهند' },
    returnName: { en: 'GSTR-3B', ar: 'GSTR-3B' },
    place: { en: 'State', ar: 'الولاية' },
    usual: [
      { en: 'GST 0%', ar: 'ضريبة السلع والخدمات 0%' },
      { en: 'Exempt', ar: 'معفى' },
      { en: 'Non-GST', ar: 'خارج ضريبة السلع والخدمات' },
    ],
  },
};

export function RegistrationPanel({
  registration,
  onChanged,
  onRatesAdded,
}: {
  registration: Registration;
  onChanged: () => void;
  onRatesAdded: () => void;
}) {
  const { say, date, can, language } = useDashboard();
  const [editing, setEditing] = useState(false);
  const [usual, setUsual] = useState(false);
  const canChange = can('invoicing.taxes');
  const { scheme, registered } = registration;
  if (!scheme) {
    return (
      <Panel title={say(words.title)}>
        <p className="panel-body soft">
          {filled(say(words.otherCountry), { country: countryName(registration.country, language) })}
        </p>
      </Panel>
    );
  }
  const about = SCHEME_WORDS[scheme];
  const actions = canChange ? (
    <div className="button-row">
      {registered ? <Button onClick={() => setUsual(true)}>{say(words.usual)}</Button> : null}
      <Button onClick={() => setEditing(true)}>{say(registered ? words.change : words.register)}</Button>
    </div>
  ) : undefined;
  return (
    <Panel title={`${say(words.title)} · ${say(about.name)}`} action={actions}>
      {registered ? (
        <div className="panel-body">
          <Facts
            className="registration-facts"
            items={[
              [say(TAX_NUMBER_WORDS[scheme]), <bdi dir="ltr">{registered.taxNumber}</bdi>],
              [say(words.legalName), registered.legalName],
              [say(words.address), <span className="pre-line">{registered.address}</span>],
              ...(about.place ? [[say(about.place), say(registered.placeName)] as [string, string]] : []),
              [
                say(words.periods),
                filled(say(words.from), {
                  period: say(words[registered.period]),
                  day: date(registered.startsOn),
                }),
              ],
              [
                say(words.filedThrough),
                registration.filedThrough ? date(registration.filedThrough) : say(words.noneFiled),
              ],
            ]}
          />
        </div>
      ) : (
        <Empty
          title={say(words.notRegistered)}
          action={
            canChange ? (
              <Button look="main" onClick={() => setEditing(true)}>
                {say(words.register)}
              </Button>
            ) : undefined
          }
        >
          {filled(say(words.notRegisteredNote), { return: say(about.returnName) })}
        </Empty>
      )}
      {editing ? (
        <RegistrationDialog
          registration={registration}
          scheme={scheme}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      ) : null}
      {usual ? (
        <UsualDialog
          scheme={scheme}
          onClose={() => setUsual(false)}
          onAdded={() => {
            setUsual(false);
            onRatesAdded();
          }}
        />
      ) : null}
    </Panel>
  );
}

function RegistrationDialog({
  registration,
  scheme,
  onClose,
  onSaved,
}: {
  registration: Registration;
  scheme: Scheme;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { say, at, notify, date } = useDashboard();
  const about = SCHEME_WORDS[scheme];
  const current = registration.registered;
  const [taxNumber, setTaxNumber] = useState(current?.taxNumber ?? '');
  const [legalName, setLegalName] = useState(current?.legalName ?? '');
  const [address, setAddress] = useState(current?.address ?? '');
  const [place, setPlace] = useState(current?.place ?? '');
  const [period, setPeriod] = useState<'monthly' | 'quarterly'>(current?.period ?? 'quarterly');
  const [month, setMonth] = useState(current?.startsOn.slice(0, 7) ?? '');
  const locked = !!registration.filedThrough;
  const save = async () => {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new ApiError(422, 'INVALID_INPUT', say(words.startsOn), { startsOn: say(words.startsOn) });
    }
    await api('PUT', at('/invoicing/tax-registration'), {
      taxNumber,
      legalName,
      address,
      place: about.place ? place || null : null,
      period,
      startsOn: `${month}-01`,
    });
    notify(say(words.saved));
    onSaved();
  };
  return (
    <Dialog title={say(words.title)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(text.save)} onCancel={onClose}>
          {(errors) => (
            <>
              <Field label={say(TAX_NUMBER_WORDS[scheme])} error={errors['taxNumber']}>
                {(props) => (
                  <input
                    {...props}
                    dir="ltr"
                    maxLength={40}
                    autoComplete="off"
                    value={taxNumber}
                    onChange={(event) => setTaxNumber(event.target.value)}
                  />
                )}
              </Field>
              <Field label={say(words.legalName)} error={errors['legalName']}>
                {(props) => (
                  <input
                    {...props}
                    maxLength={200}
                    value={legalName}
                    onChange={(event) => setLegalName(event.target.value)}
                  />
                )}
              </Field>
              <Field label={say(words.address)} error={errors['address']}>
                {(props) => (
                  <textarea
                    {...props}
                    rows={3}
                    maxLength={500}
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                  />
                )}
              </Field>
              {about.place ? (
                <Field label={say(about.place)} error={errors['place']}>
                  {(props) => (
                    <Select {...props} value={place} onChange={(event) => setPlace(event.target.value)}>
                      <option value="">{say(words.choose)}</option>
                      {registration.places.map((each) => (
                        <option key={each.code} value={each.code}>
                          {scheme === 'in_gst' ? `${each.code} · ${say(each.name)}` : say(each.name)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ) : null}
              <div className="form-row">
                <Field label={say(words.periods)} error={errors['period']}>
                  {(props) => (
                    <Select
                      {...props}
                      disabled={locked}
                      value={period}
                      onChange={(event) => setPeriod(event.target.value as 'monthly' | 'quarterly')}
                    >
                      <option value="monthly">{say(words.monthly)}</option>
                      <option value="quarterly">{say(words.quarterly)}</option>
                    </Select>
                  )}
                </Field>
                <Field label={say(words.startsOn)} error={errors['startsOn']}>
                  {(props) => (
                    <input
                      {...props}
                      type="month"
                      dir="ltr"
                      disabled={locked}
                      value={month}
                      onChange={(event) => setMonth(event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <p className="soft">
                {locked
                  ? filled(say(words.locked), { day: date(registration.filedThrough!) })
                  : say(words.startsOnNote)}
              </p>
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

function UsualDialog({ scheme, onClose, onAdded }: { scheme: Scheme; onClose: () => void; onAdded: () => void }) {
  const { say, at, notify } = useDashboard();
  const [typed, setTyped] = useState('');
  const india = scheme === 'in_gst';
  const save = async () => {
    const gst = india
      ? typed
          .split(/[,،\s]+/)
          .filter(Boolean)
          .map(Number)
      : [];
    if (india && (gst.length === 0 || gst.some((each) => !Number.isFinite(each) || each <= 0 || each > 100))) {
      throw new ApiError(422, 'INVALID_INPUT', say(words.badRates), { gst: say(words.badRates) });
    }
    const added = await api<Tax[]>('POST', at('/invoicing/tax-registration/usual-rates'), { gst });
    notify(added.length > 0 ? filled(say(words.added), { n: added.length }) : say(words.addedNone));
    onAdded();
  };
  return (
    <Dialog title={say(words.usual)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(words.add)} onCancel={onClose}>
          {(errors) => (
            <>
              <p className="soft">{say(words.usualNote)}</p>
              {india ? (
                <Field label={say(words.gstRates)} error={errors['gst']}>
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      inputMode="decimal"
                      placeholder="5, 18"
                      value={typed}
                      onChange={(event) => setTyped(event.target.value)}
                    />
                  )}
                </Field>
              ) : null}
              {india ? <p className="soft">{say(words.gstRatesNote)}</p> : null}
              <ul className="usual-rates">
                {SCHEME_WORDS[scheme].usual.map((each) => (
                  <li key={each.en}>{say(each)}</li>
                ))}
              </ul>
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}
