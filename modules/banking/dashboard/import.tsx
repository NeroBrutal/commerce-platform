import {
  api,
  ApiError,
  Badge,
  Button,
  Dialog,
  Field,
  Form,
  Select,
  upload,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useRef, useState } from 'react';
import { filled, text, useCount, useDay, type Counted } from './shared.js';

interface Mapping {
  encoding: 'utf-8' | 'windows-1256' | 'windows-1252';
  delimiter: ',' | ';' | '\t' | '|';
  headerRow: number;
  date: number;
  dateOrder: 'dmy' | 'mdy' | 'ymd';
  description: number[];
  reference: number | null;
  amount: number | null;
  moneyIn: number | null;
  moneyOut: number | null;
  balance: number | null;
  decimal: '.' | ',';
}

interface Preview {
  uploadId: string;
  fileName: string;
  currency: string;
  columns: string[];
  rows: string[][];
  mapping: Mapping;
  saved: boolean;
  lines: {
    row: number;
    date: string;
    description: string;
    reference: string;
    amount: number;
    balance: number | null;
    duplicate: boolean;
  }[];
  count: number;
  duplicates: number;
  problems: { row: number; message: string }[];
  problemCount: number;
  from: string | null;
  to: string | null;
}

const words = {
  file: { en: 'Statement file (CSV)', ar: 'ملف كشف الحساب (CSV)' },
  fileHint: {
    en: "Download the statement from your bank's website as CSV, then choose it here. Up to 2 MB.",
    ar: 'نزّل كشف الحساب من موقع البنك بصيغة CSV، ثم اختره هنا. حتى 2 ميغابايت.',
  },
  reading: { en: 'Reading the file…', ar: 'جارٍ قراءة الملف…' },
  read: { en: 'How the file is read', ar: 'طريقة قراءة الملف' },
  savedNote: {
    en: 'Read the way the last file of this account was.',
    ar: 'تُقرأ بالطريقة التي قُرئ بها آخر ملف لهذا الحساب.',
  },
  guessNote: {
    en: 'A first guess. Check each column, then import; it is kept for the next file.',
    ar: 'تخمين أولي. تحقق من كل عمود، ثم استورد؛ وتُحفظ الطريقة للملف التالي.',
  },
  dateColumn: { en: 'Date column', ar: 'عمود التاريخ' },
  dateOrder: { en: 'Dates are written', ar: 'صيغة التاريخ' },
  descriptionColumn: { en: 'Description column', ar: 'عمود البيان' },
  moreDescription: { en: 'Added to the description', ar: 'يُضاف إلى البيان' },
  referenceColumn: { en: 'Reference column', ar: 'عمود المرجع' },
  amounts: { en: 'Amounts', ar: 'المبالغ' },
  oneColumn: { en: 'One column, minus for money out', ar: 'عمود واحد، بالسالب للصادر' },
  twoColumns: { en: 'A column for money in and one for money out', ar: 'عمود للوارد وعمود للصادر' },
  amountColumn: { en: 'Amount column', ar: 'عمود المبلغ' },
  inColumn: { en: 'Money in column', ar: 'عمود الوارد' },
  outColumn: { en: 'Money out column', ar: 'عمود الصادر' },
  balanceColumn: { en: 'Balance column', ar: 'عمود الرصيد' },
  decimal: { en: 'Numbers are written', ar: 'صيغة الأرقام' },
  headerRow: { en: 'Column names are on row', ar: 'أسماء الأعمدة في الصف' },
  encoding: { en: 'Text encoding', ar: 'ترميز النص' },
  delimiter: { en: 'Columns separated by', ar: 'الأعمدة مفصولة بـ' },
  none: { en: 'None', ar: 'لا يوجد' },
  fromTo: { en: 'from {from} to {to}', ar: 'من {from} إلى {to}' },
  duplicate: { en: 'Imported before', ar: 'مستورد من قبل' },

  row: { en: 'Row {row}', ar: 'الصف {row}' },
  skip: { en: 'Leave these rows out and import the rest', ar: 'استبعاد هذه الصفوف واستيراد الباقي' },
  firstLines: { en: 'The first lines', ar: 'البنود الأولى' },
  nothing: { en: 'No lines can be read with these columns.', ar: 'لا يمكن قراءة أي بند بهذه الأعمدة.' },

  another: { en: 'Choose another file', ar: 'اختيار ملف آخر' },
} satisfies Record<string, Text>;

const counted = {
  lines: { one: { en: '1 line', ar: 'بند واحد' }, other: { en: '{count} lines', ar: '{count} بنود' } },
  duplicates: {
    one: { en: '1 was imported before and will be skipped.', ar: 'بند واحد استُورد من قبل وسيُتخطى.' },
    other: { en: '{count} were imported before and will be skipped.', ar: '{count} بنود استُوردت من قبل وستُتخطى.' },
  },
  problems: {
    one: { en: '1 row cannot be read', ar: 'صف واحد لا يمكن قراءته' },
    other: { en: '{count} rows cannot be read', ar: '{count} صفوف لا يمكن قراءتها' },
  },
  importButton: {
    one: { en: 'Import 1 line', ar: 'استيراد بند واحد' },
    other: { en: 'Import {count} lines', ar: 'استيراد {count} بنود' },
  },
  imported: {
    one: { en: '1 line imported', ar: 'تم استيراد بند واحد' },
    other: { en: '{count} lines imported', ar: 'تم استيراد {count} بنود' },
  },
} satisfies Record<string, Counted>;

const DATE_ORDERS: { value: Mapping['dateOrder']; label: string }[] = [
  { value: 'dmy', label: '31/12/2026' },
  { value: 'mdy', label: '12/31/2026' },
  { value: 'ymd', label: '2026-12-31' },
];
const DELIMITERS: { value: Mapping['delimiter']; label: Text }[] = [
  { value: ',', label: { en: 'Commas ,', ar: 'فواصل ,' } },
  { value: ';', label: { en: 'Semicolons ;', ar: 'فواصل منقوطة ;' } },
  { value: '\t', label: { en: 'Tabs', ar: 'مسافات جدولة' } },
  { value: '|', label: { en: 'Bars |', ar: 'خطوط |' } },
];
const ENCODINGS: { value: Mapping['encoding']; label: Text }[] = [
  { value: 'utf-8', label: { en: 'UTF-8 (most files)', ar: 'UTF-8 (أغلب الملفات)' } },
  { value: 'windows-1256', label: { en: 'Arabic (Windows)', ar: 'العربية (ويندوز)' } },
  { value: 'windows-1252', label: { en: 'Western (Windows)', ar: 'الغربية (ويندوز)' } },
];

/** Reads a bank's CSV file into the account: choose the file, check how it is read, import. */
export function ImportDialog({
  bankAccountId,
  onClose,
  onDone,
}: {
  bankAccountId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at, notify } = useDashboard();
  const count = useCount();
  const [preview, setPreview] = useState<Preview>();
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const send = async (file: File) => {
    setReading(true);
    setProblem(undefined);
    try {
      setPreview(await upload<Preview>(at(`/banking/accounts/${bankAccountId}/uploads`), file));
    } catch (error) {
      setProblem(error instanceof ApiError ? (error.fields?.['file'] ?? error.message) : String(error));
      if (input.current) input.current.value = '';
    } finally {
      setReading(false);
    }
  };
  const read = async (mapping: Mapping) => {
    if (!preview) return;
    setPreview({ ...preview, mapping });
    try {
      const next = await api<Preview>('POST', at(`/banking/uploads/${preview.uploadId}/preview`), { mapping });
      setPreview(next);
      setFieldErrors({});
    } catch (error) {
      if (error instanceof ApiError && error.fields) setFieldErrors(error.fields);
      else setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  const importIt = async () => {
    const done = await api<{ lines: number; skipped: number }>(
      'POST',
      at(`/banking/uploads/${preview!.uploadId}/import`),
      { mapping: preview!.mapping, skipProblems: skip },
    );
    notify(count(done.lines, counted.imported));
    onClose();
    onDone();
  };

  return (
    <Dialog title={say(text.import)} onClose={onClose}>
      <div className="dialog-body stack">
        {!preview ? (
          <Field label={say(words.file)} hint={say(words.fileHint)} error={problem}>
            {(props) => (
              <input
                {...props}
                ref={input}
                type="file"
                accept=".csv,.txt,text/csv"
                disabled={reading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void send(file);
                }}
              />
            )}
          </Field>
        ) : (
          <PreviewForm
            preview={preview}
            errors={fieldErrors}
            skip={skip}
            setSkip={setSkip}
            change={(mapping) => void read(mapping)}
            save={importIt}
            again={() => {
              setPreview(undefined);
              setSkip(false);
            }}
            onCancel={onClose}
          />
        )}
        {reading ? <p className="soft">{say(words.reading)}</p> : null}
      </div>
    </Dialog>
  );
}

function PreviewForm({
  preview,
  errors: mappingErrors,
  skip,
  setSkip,
  change,
  save,
  again,
  onCancel,
}: {
  preview: Preview;
  errors: Record<string, string>;
  skip: boolean;
  setSkip: (skip: boolean) => void;
  change: (mapping: Mapping) => void;
  save: () => Promise<void>;
  again: () => void;
  onCancel: () => void;
}) {
  const { say, money } = useDashboard();
  const day = useDay();
  const count = useCount();
  const mapping = preview.mapping;
  const set = (part: Partial<Mapping>) => change({ ...mapping, ...part });
  const twoColumns = mapping.amount === null;
  const fresh = preview.count - preview.duplicates;
  const columnOptions = preview.columns.map((name, index) => (
    <option key={index} value={index}>
      {name || filled(say({ en: 'Column {n}', ar: 'العمود {n}' }), { n: index + 1 })}
    </option>
  ));
  const optional = (value: number | null, onChange: (value: number | null) => void, label: string, key: string) => (
    <Field label={label} error={mappingErrors[key]}>
      {(props) => (
        <Select
          {...props}
          value={value ?? ''}
          onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
        >
          <option value="">{say(words.none)}</option>
          {columnOptions}
        </Select>
      )}
    </Field>
  );
  return (
    <Form
      save={save}
      saveLabel={count(fresh, counted.importButton)}
      onCancel={onCancel}
      disabled={fresh === 0 || (preview.problemCount > 0 && !skip)}
    >
      {() => (
        <>
          <div className="import-file">
            <strong className="memo">{preview.fileName}</strong>
            <Button look="quiet" onClick={again}>
              {say(words.another)}
            </Button>
          </div>
          <details className="import-mapping" open={!preview.saved}>
            <summary>{say(words.read)}</summary>
            <p className="soft">{say(preview.saved ? words.savedNote : words.guessNote)}</p>
            <div className="form-row">
              <Field label={say(words.dateColumn)} error={mappingErrors['date']}>
                {(props) => (
                  <Select
                    {...props}
                    value={mapping.date}
                    onChange={(event) => set({ date: Number(event.target.value) })}
                  >
                    {columnOptions}
                  </Select>
                )}
              </Field>
              <Field label={say(words.dateOrder)} error={mappingErrors['dateOrder']}>
                {(props) => (
                  <Select
                    {...props}
                    value={mapping.dateOrder}
                    onChange={(event) => set({ dateOrder: event.target.value as Mapping['dateOrder'] })}
                  >
                    {DATE_ORDERS.map((each) => (
                      <option key={each.value} value={each.value}>
                        {each.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={say(words.descriptionColumn)} error={mappingErrors['description']}>
                {(props) => (
                  <Select
                    {...props}
                    value={mapping.description[0]}
                    onChange={(event) =>
                      set({ description: [Number(event.target.value), ...mapping.description.slice(1)] })
                    }
                  >
                    {columnOptions}
                  </Select>
                )}
              </Field>
              {optional(
                mapping.description[1] ?? null,
                (value) =>
                  set({
                    description: value === null ? mapping.description.slice(0, 1) : [mapping.description[0]!, value],
                  }),
                say(words.moreDescription),
                'description.1',
              )}
              {optional(
                mapping.reference,
                (value) => set({ reference: value }),
                say(words.referenceColumn),
                'reference',
              )}
              {optional(mapping.balance, (value) => set({ balance: value }), say(words.balanceColumn), 'balance')}
            </div>
            <fieldset className="import-amounts">
              <legend>{say(words.amounts)}</legend>
              <label className="check">
                <input
                  type="radio"
                  name="amounts"
                  checked={!twoColumns}
                  onChange={() => set({ amount: mapping.moneyIn ?? 0, moneyIn: null, moneyOut: null })}
                />
                {say(words.oneColumn)}
              </label>
              <label className="check">
                <input
                  type="radio"
                  name="amounts"
                  checked={twoColumns}
                  onChange={() => set({ amount: null, moneyIn: mapping.amount ?? 0, moneyOut: mapping.amount ?? 0 })}
                />
                {say(words.twoColumns)}
              </label>
              <div className="form-row">
                {twoColumns ? (
                  <>
                    <Field label={say(words.inColumn)} error={mappingErrors['moneyIn'] ?? mappingErrors['amount']}>
                      {(props) => (
                        <Select
                          {...props}
                          value={mapping.moneyIn ?? 0}
                          onChange={(event) => set({ moneyIn: Number(event.target.value) })}
                        >
                          {columnOptions}
                        </Select>
                      )}
                    </Field>
                    <Field label={say(words.outColumn)} error={mappingErrors['moneyOut']}>
                      {(props) => (
                        <Select
                          {...props}
                          value={mapping.moneyOut ?? 0}
                          onChange={(event) => set({ moneyOut: Number(event.target.value) })}
                        >
                          {columnOptions}
                        </Select>
                      )}
                    </Field>
                  </>
                ) : (
                  <Field label={say(words.amountColumn)} error={mappingErrors['amount']}>
                    {(props) => (
                      <Select
                        {...props}
                        value={mapping.amount ?? 0}
                        onChange={(event) => set({ amount: Number(event.target.value) })}
                      >
                        {columnOptions}
                      </Select>
                    )}
                  </Field>
                )}
                <Field label={say(words.decimal)} error={mappingErrors['decimal']}>
                  {(props) => (
                    <Select
                      {...props}
                      value={mapping.decimal}
                      onChange={(event) => set({ decimal: event.target.value as Mapping['decimal'] })}
                    >
                      <option value=".">1,234.50</option>
                      <option value=",">1.234,50</option>
                    </Select>
                  )}
                </Field>
              </div>
            </fieldset>
            <div className="form-row">
              <Field label={say(words.headerRow)} error={mappingErrors['headerRow']}>
                {(props) => (
                  <input
                    {...props}
                    type="number"
                    min={1}
                    max={51}
                    dir="ltr"
                    value={mapping.headerRow + 1}
                    onChange={(event) => {
                      const row = Number(event.target.value);
                      if (Number.isInteger(row) && row >= 1 && row <= 51) set({ headerRow: row - 1 });
                    }}
                  />
                )}
              </Field>
              <Field label={say(words.delimiter)} error={mappingErrors['delimiter']}>
                {(props) => (
                  <Select
                    {...props}
                    value={mapping.delimiter}
                    onChange={(event) => set({ delimiter: event.target.value as Mapping['delimiter'] })}
                  >
                    {DELIMITERS.map((each) => (
                      <option key={each.value} value={each.value}>
                        {say(each.label)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={say(words.encoding)} error={mappingErrors['encoding']}>
                {(props) => (
                  <Select
                    {...props}
                    value={mapping.encoding}
                    onChange={(event) => set({ encoding: event.target.value as Mapping['encoding'] })}
                  >
                    {ENCODINGS.map((each) => (
                      <option key={each.value} value={each.value}>
                        {say(each.label)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
          </details>

          {preview.count > 0 && preview.from && preview.to ? (
            <p>
              <strong>
                {`${count(preview.count, counted.lines)} ${filled(say(words.fromTo), { from: day(preview.from), to: day(preview.to) })}.`}
              </strong>
              {preview.duplicates ? ` ${count(preview.duplicates, counted.duplicates)}` : null}
            </p>
          ) : (
            <p className="form-error" role="alert">
              {say(words.nothing)}
            </p>
          )}

          {preview.problemCount > 0 ? (
            <div className="import-problems" role="alert">
              <strong>{count(preview.problemCount, counted.problems)}</strong>
              <ul>
                {preview.problems.slice(0, 5).map((each) => (
                  <li key={each.row}>
                    {filled(say(words.row), { row: each.row })}: {each.message}
                  </li>
                ))}
              </ul>
              <label className="check">
                <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />
                {say(words.skip)}
              </label>
            </div>
          ) : null}

          {preview.lines.length > 0 ? (
            <div className="table-scroll import-lines">
              <table className="table" aria-label={say(words.firstLines)}>
                <thead>
                  <tr>
                    <th scope="col">{say(text.date)}</th>
                    <th scope="col">{say(text.description)}</th>
                    <th scope="col" className="end">
                      {say(text.amount)}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map((line) => (
                    <tr key={line.row}>
                      <td className="nowrap">{day(line.date)}</td>
                      <td>
                        <span className="memo">{line.description}</span>
                        {line.duplicate ? (
                          <>
                            {' '}
                            <Badge>{say(words.duplicate)}</Badge>
                          </>
                        ) : null}
                      </td>
                      <td className="end nowrap">{money(line.amount, preview.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
    </Form>
  );
}
