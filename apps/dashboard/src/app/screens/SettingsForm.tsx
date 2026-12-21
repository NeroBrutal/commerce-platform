import {
  ApiError,
  Button,
  Field,
  Form,
  moneyFromInput,
  moneyToInput,
  Select,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';

type Value = string | number | boolean;

/** One setting as a module or service declares it (packages/core/src/settings/fields.ts). */
export interface SettingField {
  key: string;
  kind: 'text' | 'number' | 'money' | 'yes-no' | 'choice' | 'secret';
  label: Text;
  hint?: Text;
  required?: boolean;
  default?: Value;
  min?: number;
  max?: number;
  whole?: boolean;
  multiline?: boolean;
  options?: { value: string; label: Text }[];
}

export interface SettingsView {
  fields: SettingField[];
  values: Record<string, Value>;
  secrets: Record<string, boolean>;
}

const text = {
  yes: { en: 'Yes', ar: 'نعم' },
  no: { en: 'No', ar: 'لا' },
  saved: { en: 'Saved', ar: 'محفوظ' },
  remove: { en: 'Remove', ar: 'إزالة' },
  keep: { en: 'Keep it', ar: 'الإبقاء عليه' },
  removing: {
    en: 'It will be removed when you save.',
    ar: 'ستتم إزالته عند الحفظ.',
  },
  keepsSaved: { en: 'Leave it empty to keep the saved one.', ar: 'اتركه فارغاً للإبقاء على المحفوظ.' },
  notNumber: { en: 'Use a number', ar: 'أدخل رقماً' },
  notAmount: { en: 'Use an amount such as 15.00', ar: 'أدخل مبلغاً مثل 15.00' },
} satisfies Record<string, Text>;

/**
 * The form for any declared settings. What was typed stays as typed until saving; only the settings that changed are
 * sent, so a secret nobody touched is never sent at all.
 */
export function SettingsForm({
  view,
  save,
  saveLabel,
  onCancel,
}: {
  view: SettingsView;
  save: (change: Record<string, Value | null>) => Promise<void>;
  saveLabel: string;
  onCancel?: () => void;
}) {
  const { say, store } = useDashboard();
  const [typed, setTyped] = useState<Record<string, string | null>>({});
  const set = (key: string, value: string | null) => setTyped({ ...typed, [key]: value });

  const shown = (field: SettingField): string => {
    const value = view.values[field.key];
    if (value === undefined) return '';
    if (field.kind === 'money') return moneyToInput(Number(value), store.currency);
    if (field.kind === 'yes-no') return value ? 'yes' : 'no';
    return String(value);
  };

  const submit = async () => {
    const change: Record<string, Value | null> = {};
    const wrong: Record<string, string> = {};
    for (const field of view.fields) {
      const value = typed[field.key];
      if (value === undefined || (field.kind !== 'secret' && value === shown(field))) continue;
      if (value === null || value.trim() === '') {
        // An empty secret keeps the saved one, unless Remove was chosen.
        if (field.kind !== 'secret' || value === null) change[field.key] = null;
        continue;
      }
      if (field.kind === 'number') {
        const number = Number(value.trim());
        if (Number.isFinite(number)) change[field.key] = number;
        else wrong[field.key] = say(text.notNumber);
      } else if (field.kind === 'money') {
        const amount = moneyFromInput(value, store.currency);
        if (amount === null) wrong[field.key] = say(text.notAmount);
        else change[field.key] = amount;
      } else if (field.kind === 'yes-no') {
        change[field.key] = value === 'yes';
      } else {
        change[field.key] = value;
      }
    }
    if (Object.keys(wrong).length > 0) throw new ApiError(422, 'INVALID_INPUT', '', wrong);
    await save(change);
    setTyped({});
  };

  return (
    <Form save={submit} saveLabel={saveLabel} {...(onCancel ? { onCancel } : {})}>
      {(errors) =>
        view.fields.map((field) => {
          const value = typed[field.key];
          const current = value ?? shown(field);
          const isSet = !!view.secrets[field.key];
          const label = field.kind === 'money' ? `${say(field.label)} (${store.currency})` : say(field.label);
          const hint =
            field.kind === 'secret' && isSet
              ? value === null
                ? say(text.removing)
                : [field.hint ? say(field.hint) : '', say(text.keepsSaved)].filter(Boolean).join(' ')
              : field.hint
                ? say(field.hint)
                : undefined;
          return (
            <Field key={field.key} label={label} {...(hint ? { hint } : {})} error={errors[field.key]}>
              {(props) => {
                switch (field.kind) {
                  case 'yes-no':
                    return (
                      <Select {...props} value={current} onChange={(event) => set(field.key, event.target.value)}>
                        {current === '' ? <option value="" disabled /> : null}
                        <option value="yes">{say(text.yes)}</option>
                        <option value="no">{say(text.no)}</option>
                      </Select>
                    );
                  case 'choice':
                    return (
                      <Select {...props} value={current} onChange={(event) => set(field.key, event.target.value)}>
                        {current === '' ? <option value="" disabled /> : null}
                        {field.options?.map((option) => (
                          <option key={option.value} value={option.value}>
                            {say(option.label)}
                          </option>
                        ))}
                      </Select>
                    );
                  case 'secret':
                    return (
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
                    );
                  case 'text':
                    return field.multiline ? (
                      <textarea
                        {...props}
                        maxLength={field.max ?? 500}
                        value={current}
                        onChange={(event) => set(field.key, event.target.value)}
                      />
                    ) : (
                      <input
                        {...props}
                        maxLength={field.max ?? 500}
                        value={current}
                        onChange={(event) => set(field.key, event.target.value)}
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
                        value={current}
                        onChange={(event) => set(field.key, event.target.value)}
                      />
                    );
                }
              }}
            </Field>
          );
        })
      }
    </Form>
  );
}
