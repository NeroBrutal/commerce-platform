import { z } from 'zod';
import { invalid } from '../errors.js';

type Text = Record<'en' | 'ar', string>;

interface FieldBase {
  /** How the module reads it: `values.firstNumber`. Letters and digits, starting with a small letter. */
  key: string;
  label: Text;
  hint?: Text;
  /** Must have a value before the settings can be saved, or a service switched on. */
  required?: boolean;
}

/**
 * One setting a module or a service declares. The dashboard builds the form from these, the API checks what is saved
 * against them, and an agent can read them: nobody writes a settings screen by hand.
 */
export type SettingField =
  | SimpleField
  /** A key or password: stored encrypted, never sent back, only "set" or "not set". */
  | (FieldBase & { kind: 'secret' })
  /** Rows the store adds, such as delivery prices by country: each row has the `columns`. */
  | (FieldBase & { kind: 'list'; columns: SimpleField[]; maxRows?: number });

/** The kinds that also work as a column of a list. */
export type SimpleField =
  | (FieldBase & { kind: 'text'; default?: string; max?: number; multiline?: boolean })
  | (FieldBase & { kind: 'number'; default?: number; min?: number; max?: number; whole?: boolean })
  /** An amount in the store's currency, as its smallest unit: 1500 is AED 15.00. */
  | (FieldBase & { kind: 'money'; default?: number })
  | (FieldBase & { kind: 'yes-no'; default?: boolean })
  | (FieldBase & { kind: 'choice'; options: { value: string; label: Text }[]; default?: string })
  /** Two letters, such as AE. */
  | (FieldBase & { kind: 'country'; default?: string });

export const FIELD_KINDS = ['text', 'number', 'money', 'yes-no', 'choice', 'country', 'secret', 'list'] as const;
export type Cell = string | number | boolean;
/** One row of a list. A cell left empty has no entry. */
export type SettingRow = Record<string, Cell>;
export type SettingValue = Cell | SettingRow[];
/** Saved values, with the defaults filled in. A field with neither has no entry. */
export type SettingValues = Readonly<Record<string, SettingValue>>;

const TEXT_MAX = 500;
const SECRET_MAX = 4000;
const MONEY_MAX = 1e13;
const ROWS_MAX = 200;

/** Stops the platform at start when a declaration is wrong, naming where. */
export function checkFields(owner: string, fields: readonly SettingField[]): void {
  const fail = (message: string): never => {
    throw new Error(`Settings of ${owner}: ${message}`);
  };
  const keys = new Set<string>();
  for (const field of fields) {
    if (!/^[a-z][a-zA-Z0-9]{0,39}$/.test(field.key)) fail(`"${field.key}" is not a key: use letters and digits`);
    if (keys.has(field.key)) fail(`"${field.key}" is declared twice`);
    keys.add(field.key);
    for (const text of [field.label, field.hint].filter((each) => each !== undefined)) {
      if (!text.en || !text.ar) fail(`"${field.key}" needs its texts in English and Arabic`);
    }
    if (field.kind === 'list') {
      if (field.columns.length === 0) fail(`"${field.key}" has no columns`);
      const inside = field.columns.find((column) => !SIMPLE_KINDS.includes(column.kind));
      if (inside) fail(`"${field.key}" cannot have a ${inside.kind} column`);
      checkFields(`${owner}, list "${field.key}"`, field.columns);
    }
    if (field.kind === 'choice') {
      if (field.options.length === 0) fail(`"${field.key}" has no options`);
      if (field.default !== undefined && !field.options.some((option) => option.value === field.default)) {
        fail(`"${field.key}" defaults to an option it does not have`);
      }
    }
    if ('default' in field && field.default !== undefined && !valueSchema(field).safeParse(field.default).success) {
      fail(`"${field.key}" has a default it would not accept`);
    }
  }
}

const SIMPLE_KINDS: readonly string[] = ['text', 'number', 'money', 'yes-no', 'choice', 'country'];

/** What one field accepts when it is saved. */
function valueSchema(field: SettingField): z.ZodType<SettingValue> {
  switch (field.kind) {
    case 'country':
      return z.string('Choose a country').regex(/^[A-Z]{2}$/, 'Choose a country');
    case 'list':
      return (
        z
          .array(
            z.strictObject(
              Object.fromEntries(
                field.columns.map((column) => {
                  const cell = valueSchema(column);
                  return [column.key, column.required ? required(cell) : cell.optional()];
                }),
              ),
            ),
            'Use a list',
          )
          .max(field.maxRows ?? ROWS_MAX, `Use at most ${field.maxRows ?? ROWS_MAX} rows`)
          // An empty cell is no value at all.
          .transform((rows) =>
            rows.map((row) =>
              Object.fromEntries(Object.entries(row).filter(([, cell]) => cell !== '' && cell != null)),
            ),
          ) as unknown as z.ZodType<SettingValue>
      );
    case 'text': {
      const max = field.max ?? TEXT_MAX;
      return z.string('Use text').trim().max(max, `Use at most ${max} characters`);
    }
    case 'secret':
      return z.string('Use text').trim().min(1, 'Fill this in').max(SECRET_MAX, 'This is too long to be a key');
    case 'number': {
      let number = z.number('Use a number');
      if (field.whole) number = number.int('Use a whole number');
      if (field.min !== undefined) number = number.min(field.min, `Use ${field.min} or more`);
      if (field.max !== undefined) number = number.max(field.max, `Use ${field.max} or less`);
      return number;
    }
    case 'money':
      return z
        .number('Use an amount')
        .int('Use the smallest unit of the currency')
        .min(0, 'Use an amount of 0 or more')
        .max(MONEY_MAX, 'This amount is too large');
    case 'yes-no':
      return z.boolean('Choose yes or no');
    case 'choice':
      return z.enum(field.options.map((option) => option.value) as [string, ...string[]], 'Choose one of the options');
  }
}

/** A required cell: an empty text does not count. */
const required = (cell: z.ZodType<SettingValue>) =>
  cell.refine((value) => value !== '', 'Fill this in') as z.ZodType<SettingValue>;

/**
 * A change: only the keys it names change. `null`, or an empty text, takes a value away, so the default shows again;
 * a secret left out keeps the saved one.
 */
export function changeSchema(fields: readonly SettingField[]) {
  return z.strictObject(
    Object.fromEntries(fields.map((field) => [field.key, valueSchema(field).nullable().optional()])),
  );
}

export type SettingChange = Record<string, SettingValue | null | undefined>;

/** Checks a change and gives it back, or throws with a message for each field that is wrong. */
export function readChange(fields: readonly SettingField[], input: unknown): SettingChange {
  const result = changeSchema(fields).safeParse(input ?? {});
  if (result.success) return result.data as SettingChange;
  const wrong: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = (issue.code === 'unrecognized_keys' ? [...issue.path, issue.keys[0]] : issue.path).join('.');
    wrong[key || 'input'] ??= issue.code === 'unrecognized_keys' ? 'There is no such setting' : issue.message;
  }
  throw invalid(wrong);
}

/** The saved values after a change, without defaults. Empty values are removed. */
export function applyChange(saved: Record<string, SettingValue>, change: SettingChange): Record<string, SettingValue> {
  const next = { ...saved };
  for (const [key, value] of Object.entries(change)) {
    if (value === undefined) continue;
    if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** Saved values over defaults. */
export function withDefaults(fields: readonly SettingField[], saved: Record<string, SettingValue>): SettingValues {
  const values: Record<string, SettingValue> = {};
  for (const field of fields) {
    const value = saved[field.key] ?? ('default' in field ? field.default : undefined);
    if (value !== undefined) values[field.key] = value;
  }
  return values;
}

/** The required fields that have no value: empty means ready. */
export function missing(fields: readonly SettingField[], values: SettingValues): string[] {
  return fields.filter((field) => field.required && values[field.key] === undefined).map((field) => field.key);
}

// What the API sends about settings, for the dashboard and agents. -------------------------------------------------------

const text = z.object({ en: z.string(), ar: z.string() });
const cell = z.union([z.string(), z.number(), z.boolean()]);
const value = z.union([cell, z.array(z.record(z.string(), cell))]);

const simpleFieldView = z.object({
  key: z.string(),
  kind: z.enum(FIELD_KINDS),
  label: text,
  hint: text.optional(),
  required: z.boolean().optional(),
  default: value.optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  whole: z.boolean().optional(),
  multiline: z.boolean().optional(),
  options: z.array(z.object({ value: z.string(), label: text })).optional(),
});
export const fieldView = simpleFieldView.extend({
  columns: z.array(simpleFieldView).optional(),
  maxRows: z.number().optional(),
});

/** Secrets are never in `values`: `secrets` says which are set. */
export const settingsView = z.object({
  fields: z.array(fieldView),
  values: z.record(z.string(), value),
  secrets: z.record(z.string(), z.boolean()),
});
export type SettingsView = z.output<typeof settingsView>;
