import {
  ApiError,
  Button,
  countryName,
  Field,
  Form,
  moneyFromInput,
  moneyToInput,
  Select,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { COUNTRIES } from './StoreFields.js';

type Cell = string | number | boolean;
type Row = Record<string, Cell>;
type Value = Cell | Row[];

/** One setting as a module or service declares it (packages/core/src/settings/fields.ts). */
export interface SettingField {
  key: string;
  kind: 'text' | 'number' | 'money' | 'yes-no' | 'choice' | 'country' | 'secret' | 'list';
  label: Text;
  hint?: Text;
  required?: boolean;
  default?: Cell;
  min?: number;
  max?: number;
  whole?: boolean;
  multiline?: boolean;
  options?: { value: string; label: Text }[];
  columns?: SettingField[];
  maxRows?: number;
}

export interface SettingsView {
  fields: SettingField[];
  values: Record<string, Value>;
  secrets: Record<string, boolean>;
}

const text = {
  yes: { en: 'Yes', ar: 'نعم' },
  no: { en: 'No', ar: 'لا' },
  any: { en: 'Anywhere', ar: 'أي مكان' },
  saved: { en: 'Saved', ar: 'محفوظ' },
  remove: { en: 'Remove', ar: 'إزالة' },
  row: { en: 'Row', ar: 'الصف' },
  removeRow: { en: 'Remove row', ar: 'حذف الصف' },
  addRow: { en: 'Add a row', ar: 'إضافة صف' },
  keep: { en: 'Keep it', ar: 'الإبقاء عليه' },
  removing: { en: 'It will be removed when you save.', ar: 'ستتم إزالته عند الحفظ.' },
  keepsSaved: { en: 'Leave it empty to keep the saved one.', ar: 'اتركه فارغاً للإبقاء على المحفوظ.' },
  notNumber: { en: 'Use a number', ar: 'أدخل رقماً' },
  notAmount: { en: 'Use an amount such as 15.00', ar: 'أدخل مبلغاً مثل 15.00' },
  fill: { en: 'Fill this in', ar: 'أكمل هذا الحقل' },
} satisfies Record<string, Text>;

/** A row being typed: each cell as text, and a key of its own so React keeps the right inputs. */
type Draft = { id: number; cells: Record<string, string> };
let nextDraft = 0;

/**
 * The form for any declared settings. What was typed stays as typed until saving; only the settings that changed are
 * sent, so a secret nobody touched is never sent at all. `extra` adds fields of the caller's own above them.
 */
export function SettingsForm({
  view,
  save,
  saveLabel,
  onCancel,
  extra,
}: {
  view: SettingsView;
  save: (change: Record<string, Value | null>) => Promise<void>;
  saveLabel: string;
  onCancel?: () => void;
  extra?: (errors: Record<string, string>) => ReactNode;
}) {
  const { say, store, language } = useDashboard();
  const [typed, setTyped] = useState<Record<string, string | null>>({});
  const [lists, setLists] = useState<Record<string, Draft[]>>({});
  const set = (key: string, value: string | null) => setTyped({ ...typed, [key]: value });

  const asText = (field: SettingField, value: Cell | undefined): string => {
    if (value === undefined) return '';
    if (field.kind === 'money') return moneyToInput(Number(value), store.currency);
    if (field.kind === 'yes-no') return value ? 'yes' : 'no';
    return String(value);
  };
  const shown = (field: SettingField) => asText(field, view.values[field.key] as Cell | undefined);
  const draftsOf = (field: SettingField): Draft[] =>
    lists[field.key] ??
    ((view.values[field.key] ?? []) as Row[]).map((row) => ({
      id: nextDraft++,
      cells: Object.fromEntries((field.columns ?? []).map((column) => [column.key, asText(column, row[column.key])])),
    }));
  const setDrafts = (field: SettingField, drafts: Draft[]) => setLists({ ...lists, [field.key]: drafts });

  /** What was typed, as the value the API takes; undefined when it is empty. */
  const read = (field: SettingField, value: string): { value?: Cell; wrong?: string } => {
    const trimmed = value.trim();
    if (trimmed === '') return {};
    if (field.kind === 'number') {
      const number = Number(trimmed);
      return Number.isFinite(number) ? { value: number } : { wrong: say(text.notNumber) };
    }
    if (field.kind === 'money') {
      const amount = moneyFromInput(trimmed, store.currency);
      return amount === null ? { wrong: say(text.notAmount) } : { value: amount };
    }
    if (field.kind === 'yes-no') return { value: value === 'yes' };
    return { value: field.kind === 'secret' ? trimmed : value };
  };

  const submit = async () => {
    const change: Record<string, Value | null> = {};
    const wrong: Record<string, string> = {};
    for (const field of view.fields) {
      if (field.kind === 'list') {
        const drafts = lists[field.key];
        if (!drafts) continue;
        const rows: Row[] = [];
        drafts.forEach((draft, index) => {
          const row: Row = {};
          for (const column of field.columns ?? []) {
            const { value, wrong: problem } = read(column, draft.cells[column.key] ?? '');
            const at = `${field.key}.${index}.${column.key}`;
            if (problem) wrong[at] = problem;
            else if (value !== undefined) row[column.key] = value;
            else if (column.required) wrong[at] = say(text.fill);
          }
          rows.push(row);
        });
        change[field.key] = rows.length > 0 ? rows : null;
        continue;
      }
      const value = typed[field.key];
      if (value === undefined || (field.kind !== 'secret' && value === shown(field))) continue;
      if (value === null) {
        change[field.key] = null;
        continue;
      }
      const { value: read_, wrong: problem } = read(field, value);
      if (problem) wrong[field.key] = problem;
      // An empty secret keeps the saved one; anything else empty goes back to its default.
      else if (read_ !== undefined) change[field.key] = read_;
      else if (field.kind !== 'secret') change[field.key] = null;
    }
    if (Object.keys(wrong).length > 0) throw new ApiError(422, 'INVALID_INPUT', '', wrong);
    await save(change);
    setTyped({});
    setLists({});
  };

  return (
    <Form save={submit} saveLabel={saveLabel} {...(onCancel ? { onCancel } : {})}>
      {(errors) => (
        <>
          {extra?.(errors)}
          {view.fields.map((field) => {
            if (field.kind === 'list') {
              return listField(field, draftsOf(field), (drafts) => setDrafts(field, drafts), errors);
            }
            const value = typed[field.key];
            const isSet = !!view.secrets[field.key];
            const hint =
              field.kind === 'secret' && isSet
                ? value === null
                  ? say(text.removing)
                  : [field.hint ? say(field.hint) : '', say(text.keepsSaved)].filter(Boolean).join(' ')
                : field.hint
                  ? say(field.hint)
                  : undefined;
            return (
              <Field key={field.key} label={labelOf(field)} {...(hint ? { hint } : {})} error={errors[field.key]}>
                {(props) =>
                  field.kind === 'secret' ? (
                    <div className="secret-field">
                      <input
                        {...props}
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={value === null}
                        placeholder={isSet ? `•••••••• ${say(text.saved)}` : ''}
                        value={value ?? ''}
                        onChange={(event) => set(field.key, event.target.value)}
                      />
                      {isSet && !field.required ? (
                        <Button look="quiet" onClick={() => set(field.key, value === null ? '' : null)}>
                          {say(value === null ? text.keep : text.remove)}
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    cellInput(field, props, value ?? shown(field), (next) => set(field.key, next))
                  )
                }
              </Field>
            );
          })}
        </>
      )}
    </Form>
  );

  function labelOf(field: SettingField) {
    return field.kind === 'money' ? `${say(field.label)} (${store.currency})` : say(field.label);
  }

  /** Rows the store adds: each one a small group of fields, with a button to take it away. */
  function listField(
    field: SettingField,
    drafts: Draft[],
    onChange: (drafts: Draft[]) => void,
    errors: Record<string, string>,
  ) {
    const full = drafts.length >= (field.maxRows ?? 200);
    return (
      <fieldset key={field.key} className="list-field" aria-invalid={errors[field.key] !== undefined}>
        <legend className="legend">{say(field.label)}</legend>
        {field.hint ? <p className="soft">{say(field.hint)}</p> : null}
        {drafts.map((draft, index) => (
          <div key={draft.id} className="list-row">
            <div className="list-row-head">
              <span className="soft">
                {say(text.row)} {index + 1}
              </span>
              <Button
                look="quiet"
                className="list-remove"
                aria-label={`${say(text.removeRow)} ${index + 1}`}
                title={say(text.removeRow)}
                onClick={() => onChange(drafts.filter((each) => each !== draft))}
              >
                <Trash2 aria-hidden size={16} />
              </Button>
            </div>
            <div className="list-cells">
              {(field.columns ?? []).map((column) => (
                <Field key={column.key} label={labelOf(column)} error={errors[`${field.key}.${index}.${column.key}`]}>
                  {(props) =>
                    cellInput(column, props, draft.cells[column.key] ?? '', (next) =>
                      onChange(
                        drafts.map((each) =>
                          each === draft ? { ...each, cells: { ...each.cells, [column.key]: next } } : each,
                        ),
                      ),
                    )
                  }
                </Field>
              ))}
            </div>
          </div>
        ))}
        {errors[field.key] ? <p className="list-error">{errors[field.key]}</p> : null}
        <div>
          <Button disabled={full} onClick={() => onChange([...drafts, { id: nextDraft++, cells: {} }])}>
            <Plus aria-hidden size={16} />
            {say(text.addRow)}
          </Button>
        </div>
      </fieldset>
    );
  }

  /** One input for a field or a column, by its kind. */
  function cellInput(
    field: SettingField,
    props: { id: string; 'aria-describedby': string | undefined; 'aria-invalid': boolean },
    value: string,
    onChange: (value: string) => void,
  ) {
    switch (field.kind) {
      case 'yes-no':
        return (
          <Select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
            {value === '' ? <option value="" disabled /> : null}
            <option value="yes">{say(text.yes)}</option>
            <option value="no">{say(text.no)}</option>
          </Select>
        );
      case 'choice':
        return (
          <Select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
            {value === '' ? <option value="" disabled /> : null}
            {field.options?.map((option) => (
              <option key={option.value} value={option.value}>
                {say(option.label)}
              </option>
            ))}
          </Select>
        );
      case 'country':
        return (
          <Select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="" disabled={field.required}>
              {field.required ? '' : say(text.any)}
            </option>
            {countries(value).map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
        );
      case 'text':
        return field.multiline ? (
          <textarea
            {...props}
            maxLength={field.max ?? 500}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        ) : (
          <input
            {...props}
            maxLength={field.max ?? 500}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        );
      default:
        return (
          <input
            {...props}
            dir="ltr"
            inputMode={field.kind === 'number' && field.whole ? 'numeric' : 'decimal'}
            placeholder={
              field.default === undefined
                ? ''
                : field.kind === 'money'
                  ? moneyToInput(Number(field.default), store.currency)
                  : String(field.default)
            }
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        );
    }
  }

  function countries(current: string) {
    const codes = current && !COUNTRIES.includes(current) ? [current, ...COUNTRIES] : COUNTRIES;
    return codes
      .map((code) => ({ code, name: countryName(code, language) }))
      .sort((a, b) => a.name.localeCompare(b.name, language));
  }
}
