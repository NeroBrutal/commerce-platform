import {
  api,
  Button,
  Choices,
  Dialog,
  Field,
  Form,
  moneyFromInput,
  moneyToInput,
  Panel,
  PictureChooser,
  Select,
  sizeFor,
  Switch,
  useDashboard,
  type Picture,
  type Text,
} from '@commerce/ui';
import { Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';

/** What a product comes in, and what is really sold: see docs/variants.md. */
export interface OptionValue {
  id: string;
  name: Partial<Text>;
  swatch: string | null;
  pictureId: string | null;
  picture: Picture | null;
}
export interface ProductOption {
  id: string;
  name: Partial<Text>;
  kind: 'plain' | 'colour';
  values: OptionValue[];
}
export interface Variant {
  id: string;
  values: string[];
  title: Partial<Text>;
  sku: string | null;
  barcode: string | null;
  price: number | null;
  sellsFor: number;
  pictureId: string | null;
  picture: Picture | null;
  status: 'active' | 'archived';
}
export interface WithVariants {
  id: string;
  title: Partial<Text>;
  price: number;
  options: ProductOption[];
  variants: Variant[];
}

const MOST_OPTIONS = 3;
const MOST_VALUES = 100;
const MOST_VARIANTS = 500;

const text = {
  options: { en: 'Options', ar: 'الخيارات' },
  optionsNote: {
    en: 'Add options such as Colour or Size when this product comes in more than one kind. Each choice becomes a variant with its own SKU and price.',
    ar: 'أضف خيارات مثل اللون أو المقاس إذا كان المنتج يأتي بأكثر من نوع. يصبح كل اختيار نوعاً له رمزه وسعره.',
  },
  addOption: { en: 'Add option', ar: 'إضافة خيار' },
  editOption: { en: 'Edit option', ar: 'تعديل الخيار' },
  edit: { en: 'Edit', ar: 'تعديل' },
  optionName: { en: 'Option name', ar: 'اسم الخيار' },
  optionNameNote: { en: 'Such as Colour, Size or Material.', ar: 'مثل اللون أو المقاس أو الخامة.' },
  shownAs: { en: 'Shown as', ar: 'يُعرض بصورة' },
  plain: { en: 'Names', ar: 'أسماء' },
  colour: { en: 'Colours', ar: 'ألوان' },
  values: { en: 'Values', ar: 'القيم' },
  addValues: { en: 'Add values', ar: 'إضافة قيم' },
  addValuesNote: {
    en: 'Type a value and press Enter. Separate several with commas, such as S, M, L.',
    ar: 'اكتب قيمة واضغط Enter. افصل بين عدة قيم بفواصل، مثل S, M, L.',
  },
  add: { en: 'Add', ar: 'إضافة' },
  valueName: { en: 'Value', ar: 'القيمة' },
  swatch: { en: 'Swatch colour', ar: 'لون العيّنة' },
  colourPicture: { en: 'Picture for this colour', ar: 'صورة هذا اللون' },
  removeValue: { en: 'Remove value', ar: 'إزالة القيمة' },
  noValues: { en: 'Add at least one value.', ar: 'أضف قيمة واحدة على الأقل.' },
  makes: { en: 'Makes {n} variants', ar: 'ينتج {n} من الأنواع' },
  tooMany: {
    en: 'Makes {n} variants; a product has at most 500',
    ar: 'ينتج {n} من الأنواع، والحد الأقصى للمنتج 500',
  },
  removeOption: { en: 'Remove option', ar: 'إزالة الخيار' },
  removeNote: {
    en: 'Variants that differ only by this option become one. Variants already ordered are kept with their orders.',
    ar: 'تصبح الأنواع التي لا تختلف إلا بهذا الخيار نوعاً واحداً. تبقى الأنواع المطلوبة سابقاً مع طلباتها.',
  },
  removeSure: { en: 'Yes, remove it', ar: 'نعم، أزله' },
  keep: { en: 'Keep it', ar: 'إبقاؤه' },
  save: { en: 'Save', ar: 'حفظ' },
  optionsSaved: { en: 'Options saved', ar: 'تم حفظ الخيارات' },
  variants: { en: 'Variants', ar: 'الأنواع' },
  count: { en: '{n} variants', ar: '{n} من الأنواع' },
  all: { en: 'All', ar: 'الكل' },
  variant: { en: 'Variant', ar: 'النوع' },
  sku: { en: 'SKU', ar: 'رمز المنتج' },
  barcode: { en: 'Barcode', ar: 'الباركود' },
  price: { en: 'Price', ar: 'السعر' },
  onSale: { en: 'On sale', ar: 'معروض للبيع' },
  chooseAll: { en: 'Choose all shown', ar: 'اختيار كل المعروض' },
  choose: { en: 'Choose {name}', ar: 'اختيار {name}' },
  chosen: { en: '{n} chosen', ar: 'تم اختيار {n}' },
  setPrice: { en: 'Set price', ar: 'تحديد السعر' },
  pricePlaceholder: { en: 'Price', ar: 'السعر' },
  ownPrice: { en: 'Product’s price', ar: 'سعر المنتج' },
  pattern: { en: 'SKU pattern', ar: 'نمط الرمز' },
  fillSkus: { en: 'Fill SKUs', ar: 'تعبئة الرموز' },
  patternNote: {
    en: 'Option names in braces are replaced by each variant’s values, and {n} by a number.',
    ar: 'تُستبدل أسماء الخيارات بين الأقواس بقيم كل نوع، و{n} برقم.',
  },
  sell: { en: 'Sell', ar: 'عرض للبيع' },
  stopSelling: { en: 'Stop selling', ar: 'إيقاف البيع' },
  clear: { en: 'Clear', ar: 'إلغاء الاختيار' },
  picture: { en: 'Picture of {name}', ar: 'صورة {name}' },
  saveVariants: { en: 'Save variants', ar: 'حفظ الأنواع' },
  discard: { en: 'Discard', ar: 'تجاهل' },
  variantsSaved: { en: 'Variants saved', ar: 'تم حفظ الأنواع' },
  badPrices: {
    en: 'Enter amounts such as 49.00 in the prices marked.',
    ar: 'أدخل مبالغ مثل 49.00 في الأسعار المحددة.',
  },
  noneShown: { en: 'No variant has these values.', ar: 'لا يوجد نوع بهذه القيم.' },
} satisfies Record<string, Text>;

const languageNames: Text = { en: 'English', ar: 'العربية' };
const filled = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all));

/** A colour's swatch. Drawn, because the dashboard's security policy allows no inline styles. */
export function Swatch({ colour }: { colour: string }) {
  return (
    <svg className="swatch" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="7.5" fill={colour} />
    </svg>
  );
}

const asInput = (options: ProductOption[]) =>
  options.map((option) => ({
    id: option.id,
    name: option.name,
    kind: option.kind,
    values: option.values.map((value) => ({
      id: value.id,
      name: value.name,
      swatch: option.kind === 'colour' ? value.swatch : null,
      pictureId: option.kind === 'colour' ? value.pictureId : null,
    })),
  }));
type OptionInput = ReturnType<typeof asInput>[number];

/** The options panel: each option with its values as chips, edited one at a time in a window. */
export function OptionsPanel<P extends WithVariants>({
  product,
  readOnly,
  changed,
}: {
  product: P;
  readOnly: boolean;
  changed: (product: P) => void;
}) {
  const { say, own, at, notify } = useDashboard();
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const put = async (options: OptionInput[]) => {
    changed(await api<P>('PUT', at(`/products/${product.id}/options`), { options }));
    setEditing(null);
    notify(say(text.optionsSaved));
  };
  const others = (index: number | 'new') => product.options.filter((_, i) => i !== index);

  const add =
    !readOnly && product.options.length < MOST_OPTIONS ? (
      <Button onClick={() => setEditing('new')}>
        <Plus aria-hidden size={16} />
        {say(text.addOption)}
      </Button>
    ) : undefined;
  return (
    <Panel title={say(text.options)} action={add}>
      {product.options.length === 0 ? (
        <p className="panel-body soft">{say(text.optionsNote)}</p>
      ) : (
        <ul className="options">
          {product.options.map((option, index) => (
            <li key={option.id}>
              <div className="option-about">
                <strong>
                  <bdi>{own(option.name)}</bdi>
                </strong>
                <ul className="chips" aria-label={own(option.name)}>
                  {option.values.map((value) => (
                    <li key={value.id} className="chip">
                      {option.kind === 'colour' && value.swatch ? <Swatch colour={value.swatch} /> : null}
                      <bdi>{own(value.name)}</bdi>
                    </li>
                  ))}
                </ul>
              </div>
              {readOnly ? null : (
                <Button
                  look="quiet"
                  aria-label={`${say(text.edit)} ${own(option.name)}`}
                  onClick={() => setEditing(index)}
                >
                  <Pencil aria-hidden size={15} />
                  {say(text.edit)}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing !== null ? (
        <OptionDialog
          option={editing === 'new' ? undefined : product.options[editing]}
          others={others(editing)}
          close={() => setEditing(null)}
          save={(option) => {
            const kept = asInput(product.options);
            if (editing === 'new') return put([...kept, option]);
            return put(kept.map((each, i) => (i === editing ? option : each)));
          }}
          remove={editing === 'new' ? undefined : () => put(asInput(others(editing)))}
        />
      ) : null}
    </Panel>
  );
}

interface DraftValue {
  key: string;
  id?: string;
  name: Partial<Text>;
  swatch: string | null;
  picture: Picture | null;
}
/** A first swatch for a colour typed by its common name, in English or Arabic; grey when it is not known. */
const knownColours: [RegExp, string][] = [
  [/navy|كحلي/i, '#1f3a5f'],
  [/olive|زيتي/i, '#6b6b3a'],
  [/sand|beige|رملي|بيج/i, '#d9c7a7'],
  [/cream|ivory|كريمي/i, '#f3ead7'],
  [/black|أسود/i, '#1a1a1a'],
  [/white|أبيض/i, '#ffffff'],
  [/gr[ae]y|charcoal|رمادي/i, '#8a8a8a'],
  [/red|أحمر/i, '#c62828'],
  [/pink|وردي/i, '#ec8fb0'],
  [/orange|برتقالي/i, '#ef7d22'],
  [/yellow|mustard|أصفر/i, '#f2c230'],
  [/green|أخضر/i, '#2e7d32'],
  [/blue|أزرق/i, '#1e6fd9'],
  [/purple|violet|بنفسجي/i, '#6a4ce2'],
  [/brown|chocolate|بني/i, '#7a4e2d'],
  [/gold|ذهبي/i, '#c9a227'],
  [/silver|فضي/i, '#c0c0c0'],
];
const swatchFor = (name: string) => knownColours.find(([said]) => said.test(name))?.[1] ?? '#8a8a8a';

function OptionDialog({
  option,
  others,
  close,
  save,
  remove,
}: {
  option: ProductOption | undefined;
  others: ProductOption[];
  close: () => void;
  save: (option: OptionInput) => Promise<void>;
  remove: (() => Promise<void>) | undefined;
}) {
  const { say, store, number } = useDashboard();
  const [first] = store.languages;
  const [name, setName] = useState<Partial<Text>>(option?.name ?? {});
  const [kind, setKind] = useState<'plain' | 'colour'>(option?.kind ?? 'plain');
  const [values, setValues] = useState<DraftValue[]>(
    () =>
      option?.values.map((value) => ({
        key: value.id,
        id: value.id,
        name: value.name,
        swatch: value.swatch,
        picture: value.picture,
      })) ?? [],
  );
  const [typed, setTyped] = useState('');
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const makes = others.reduce((count, each) => count * each.values.length, Math.max(values.length, 1));

  const addTyped = () => {
    const names = typed
      .split(',')
      .map((each) => each.trim())
      .filter(Boolean)
      .filter((each) => !values.some((value) => value.name[first!] === each));
    if (names.length === 0) return;
    setValues([
      ...values,
      ...names.slice(0, MOST_VALUES - values.length).map((each) => ({
        key: crypto.randomUUID(),
        name: { [first!]: each },
        swatch: swatchFor(each),
        picture: null,
      })),
    ]);
    setTyped('');
  };
  const change = (key: string, to: Partial<DraftValue>) =>
    setValues(values.map((value) => (value.key === key ? { ...value, ...to } : value)));

  const submit = () =>
    save({
      ...(option ? { id: option.id } : {}),
      name,
      kind,
      values: values.map((value) => ({
        ...(value.id ? { id: value.id } : {}),
        name: value.name,
        swatch: kind === 'colour' ? (value.swatch ?? null) : null,
        pictureId: kind === 'colour' ? (value.picture?.id ?? null) : null,
      })),
    } as OptionInput);

  return (
    <Dialog title={say(option ? text.editOption : text.addOption)} onClose={close}>
      <div className="dialog-body">
        <Form save={submit} saveLabel={say(text.save)} onCancel={close}>
          {(errors) => {
            const problem = Object.entries(errors).find(([key]) => key.startsWith('options'))?.[1];
            return (
              <>
                {problem ? (
                  <p className="form-error" role="alert">
                    {problem}
                  </p>
                ) : null}
                <div className="form-row">
                  {store.languages.map((language) => (
                    <Field
                      key={language}
                      label={`${say(text.optionName)} (${languageNames[language]})`}
                      hint={language === first ? say(text.optionNameNote) : undefined}
                    >
                      {(props) => (
                        <input
                          {...props}
                          dir={language === 'ar' ? 'rtl' : 'ltr'}
                          lang={language}
                          maxLength={40}
                          value={name[language] ?? ''}
                          onChange={(event) => setName({ ...name, [language]: event.target.value })}
                        />
                      )}
                    </Field>
                  ))}
                </div>
                <div className="field" role="group" aria-label={say(text.shownAs)}>
                  <span className="legend">{say(text.shownAs)}</span>
                  <Choices
                    label={say(text.shownAs)}
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: 'plain', label: say(text.plain) },
                      { value: 'colour', label: say(text.colour) },
                    ]}
                  />
                </div>
                <div className="field" role="group" aria-label={say(text.values)}>
                  <span className="legend">{say(text.values)}</span>
                  {values.length === 0 ? <p className="soft">{say(text.noValues)}</p> : null}
                  <ul className="value-rows">
                    {values.map((value) => {
                      const called = value.name[first!] || '…';
                      return (
                        <li key={value.key} className={kind === 'colour' ? 'value-row value-row-colour' : 'value-row'}>
                          {kind === 'colour' ? (
                            <input
                              type="color"
                              className="swatch-input"
                              aria-label={`${say(text.swatch)}: ${called}`}
                              value={value.swatch ?? '#303030'}
                              onChange={(event) => change(value.key, { swatch: event.target.value })}
                            />
                          ) : null}
                          {store.languages.map((language) => (
                            <input
                              key={language}
                              aria-label={`${say(text.valueName)} (${languageNames[language]})`}
                              dir={language === 'ar' ? 'rtl' : 'ltr'}
                              lang={language}
                              maxLength={60}
                              placeholder={languageNames[language]}
                              value={value.name[language] ?? ''}
                              onChange={(event) =>
                                change(value.key, { name: { ...value.name, [language]: event.target.value } })
                              }
                            />
                          ))}
                          {kind === 'colour' ? (
                            <PictureChooser
                              compact
                              label={`${say(text.colourPicture)}: ${called}`}
                              value={value.picture}
                              onChange={(picture) => change(value.key, { picture })}
                            />
                          ) : null}
                          <button
                            type="button"
                            className="value-remove"
                            aria-label={`${say(text.removeValue)}: ${called}`}
                            onClick={() => setValues(values.filter((each) => each.key !== value.key))}
                          >
                            <X aria-hidden size={16} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                {values.length < MOST_VALUES ? (
                  <Field label={say(text.addValues)} hint={say(text.addValuesNote)}>
                    {(props) => (
                      <span className="value-add">
                        <input
                          {...props}
                          value={typed}
                          maxLength={600}
                          onChange={(event) => setTyped(event.target.value)}
                          onKeyDown={(event) => {
                            // Enter adds the value; it must not save the form.
                            if (event.key !== 'Enter') return;
                            event.preventDefault();
                            addTyped();
                          }}
                        />
                        <Button onClick={addTyped} disabled={!typed.trim()}>
                          {say(text.add)}
                        </Button>
                      </span>
                    )}
                  </Field>
                ) : null}
                <p className={makes > MOST_VARIANTS ? 'field-wrong-note' : 'soft'}>
                  {filled(say(makes > MOST_VARIANTS ? text.tooMany : text.makes), { n: number(makes) })}
                </p>
                {remove ? (
                  <div className="option-remove">
                    {removing ? (
                      <>
                        <p>{say(text.removeNote)}</p>
                        <span className="option-remove-actions">
                          <Button
                            look="danger"
                            busy={busy}
                            onClick={() => {
                              setBusy(true);
                              remove().catch(() => setBusy(false));
                            }}
                          >
                            {say(text.removeSure)}
                          </Button>
                          <Button look="quiet" onClick={() => setRemoving(false)}>
                            {say(text.keep)}
                          </Button>
                        </span>
                      </>
                    ) : (
                      <Button look="quiet" className="danger-text" onClick={() => setRemoving(true)}>
                        {say(text.removeOption)}
                      </Button>
                    )}
                  </div>
                ) : null}
              </>
            );
          }}
        </Form>
      </div>
    </Dialog>
  );
}

interface Edit {
  sku?: string;
  barcode?: string;
  price?: string;
  status?: Variant['status'];
  picture?: Picture | null;
}
const QUERY_KEY = 'values';

/** The variants: a filter by value, a grid to edit, and changes to many at once. Saved together. */
export function VariantsPanel<P extends WithVariants>({
  product,
  readOnly,
  changed,
}: {
  product: P;
  readOnly: boolean;
  changed: (product: P) => void;
}) {
  const { say, own, at, notify, store, query, path, go, number } = useDashboard();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [bulkPrice, setBulkPrice] = useState('');
  const [pattern, setPattern] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [wrongPrices, setWrongPrices] = useState<Set<string>>(new Set());

  // The filter is in the address, so a reload or a shared link shows the same variants.
  const filter = (query.get(QUERY_KEY) ?? '').split(',').filter(Boolean);
  const valueOf = (option: ProductOption) => option.values.find((value) => filter.includes(value.id))?.id ?? '';
  const show = (option: ProductOption, value: string) => {
    const next = new URLSearchParams(query);
    const kept = filter.filter((id) => !option.values.some((each) => each.id === id));
    const all = value ? [...kept, value] : kept;
    if (all.length) next.set(QUERY_KEY, all.join(','));
    else next.delete(QUERY_KEY);
    const rest = next.toString();
    go(`${path}${rest ? `?${rest}` : ''}`, { replace: true });
  };
  const valueById = new Map(
    product.options.flatMap((option) => option.values.map((value) => [value.id, { option, value }] as const)),
  );
  // A value in an older link that the product no longer has filters nothing.
  const shown = product.variants.filter((variant) =>
    filter.every((id) => variant.values.includes(id) || !valueById.has(id)),
  );

  const edit = (id: string, to: Edit) => setEdits((all) => ({ ...all, [id]: { ...all[id], ...to } }));
  const priceShown = (variant: Variant) =>
    edits[variant.id]?.price ?? (variant.price === null ? '' : moneyToInput(variant.price, store.currency));
  const dirty = Object.keys(edits).length > 0;
  const allChosen = shown.length > 0 && shown.every((variant) => chosen.has(variant.id));
  const chooseAll = () => setChosen(allChosen ? new Set() : new Set(shown.map((variant) => variant.id)));
  const toggle = (id: string) =>
    setChosen((all) => {
      const next = new Set(all);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const eachChosen = (to: (variant: Variant, index: number) => Edit) =>
    setEdits((all) => {
      const next = { ...all };
      product.variants
        .filter((variant) => chosen.has(variant.id))
        .forEach((variant, index) => (next[variant.id] = { ...next[variant.id], ...to(variant, index) }));
      return next;
    });

  /** "CUSH-{Colour}-{Size}": each option's name, in any language, becomes the variant's value. */
  const fromPattern = (variant: Variant, index: number) =>
    pattern.replace(/\{([^}]+)\}/g, (all, said: string) => {
      const wanted = said.trim().toLowerCase();
      if (wanted === 'n') return String(index + 1);
      const position = product.options.findIndex((option) =>
        Object.values(option.name).some((name) => name?.trim().toLowerCase() === wanted),
      );
      if (position < 0) return all;
      const value = valueById.get(variant.values[position]!)?.value;
      return value
        ? own(value.name)
            .replace(/[^\p{L}\p{N}\s-]/gu, '')
            .trim()
            .replace(/[\s-]+/g, '-')
            .toUpperCase()
        : '';
    });

  const save = async () => {
    const wrong = new Set<string>();
    const changes = Object.entries(edits).map(([id, change]) => {
      const variant = product.variants.find((each) => each.id === id)!;
      const out: Record<string, unknown> = { id };
      if (change.sku !== undefined && change.sku !== (variant.sku ?? '')) out['sku'] = change.sku;
      if (change.barcode !== undefined && change.barcode !== (variant.barcode ?? '')) out['barcode'] = change.barcode;
      if (change.price !== undefined) {
        const amount = change.price.trim() === '' ? null : moneyFromInput(change.price, store.currency);
        if (amount === null && change.price.trim() !== '') wrong.add(id);
        else if (amount !== variant.price) out['price'] = amount;
      }
      if (change.status && change.status !== variant.status) out['status'] = change.status;
      if (change.picture !== undefined && (change.picture?.id ?? null) !== variant.pictureId)
        out['pictureId'] = change.picture?.id ?? null;
      return out;
    });
    setWrongPrices(wrong);
    if (wrong.size) return setProblem(say(text.badPrices));
    const variants = changes.filter((change) => Object.keys(change).length > 1);
    setBusy(true);
    setProblem(null);
    try {
      if (variants.length) changed(await api<P>('PATCH', at(`/products/${product.id}/variants`), { variants }));
      setEdits({});
      setChosen(new Set());
      notify(say(text.variantsSaved));
    } catch (error) {
      const fields = (error as { fields?: Record<string, string>; message?: string }).fields;
      setProblem(Object.values(fields ?? {})[0] ?? (error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title={say(text.variants)}
      action={<span className="soft">{filled(say(text.count), { n: number(product.variants.length) })}</span>}
    >
      <div className="toolbar">
        <div className="toolbar-end">
          {product.options.map((option) => (
            <Select
              key={option.id}
              aria-label={own(option.name)}
              value={valueOf(option)}
              onChange={(event) => show(option, event.target.value)}
            >
              <option value="">{`${own(option.name)}: ${say(text.all)}`}</option>
              {option.values.map((value) => (
                <option key={value.id} value={value.id}>
                  {own(value.name)}
                </option>
              ))}
            </Select>
          ))}
        </div>
      </div>
      {chosen.size > 0 && !readOnly ? (
        <div className="bulk" role="group" aria-label={filled(say(text.chosen), { n: number(chosen.size) })}>
          <strong className="bulk-count">{filled(say(text.chosen), { n: number(chosen.size) })}</strong>
          <span className="bulk-tool">
            <input
              aria-label={say(text.setPrice)}
              placeholder={say(text.pricePlaceholder)}
              inputMode="decimal"
              dir="ltr"
              value={bulkPrice}
              onChange={(event) => setBulkPrice(event.target.value)}
            />
            <Button onClick={() => eachChosen(() => ({ price: bulkPrice }))}>{say(text.setPrice)}</Button>
          </span>
          <span className="bulk-tool">
            <input
              aria-label={say(text.pattern)}
              title={say(text.patternNote)}
              placeholder={`SKU-${product.options.map((option) => `{${own(option.name)}}`).join('-')}`}
              dir="ltr"
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
            />
            <Button
              disabled={!pattern.trim()}
              onClick={() => eachChosen((variant, i) => ({ sku: fromPattern(variant, i) }))}
            >
              {say(text.fillSkus)}
            </Button>
          </span>
          <span className="bulk-tool">
            <Button onClick={() => eachChosen(() => ({ status: 'active' }))}>{say(text.sell)}</Button>
            <Button onClick={() => eachChosen(() => ({ status: 'archived' }))}>{say(text.stopSelling)}</Button>
            <Button look="quiet" onClick={() => setChosen(new Set())}>
              {say(text.clear)}
            </Button>
          </span>
        </div>
      ) : null}
      <div className="table-scroll">
        <table className="table variants-table">
          <thead>
            <tr>
              {readOnly ? null : (
                <th className="pick">
                  <input type="checkbox" aria-label={say(text.chooseAll)} checked={allChosen} onChange={chooseAll} />
                </th>
              )}
              <th>{say(text.variant)}</th>
              <th>{say(text.sku)}</th>
              <th>{say(text.barcode)}</th>
              <th className="end">{`${say(text.price)} (${store.currency})`}</th>
              <th>{say(text.onSale)}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((variant) => {
              const change = edits[variant.id] ?? {};
              const called = own(variant.title);
              const colour = variant.values
                .map((id) => valueById.get(id))
                .find((found) => found?.option.kind === 'colour' && found.value.swatch)?.value;
              const ownPicture =
                change.picture !== undefined ? change.picture : variant.pictureId ? variant.picture : null;
              const fromColour = !ownPicture && colour?.picture ? sizeFor(colour.picture, 64) : null;
              const status = change.status ?? variant.status;
              return (
                <tr key={variant.id} className={chosen.has(variant.id) ? 'chosen' : undefined}>
                  {readOnly ? null : (
                    <td className="pick">
                      <input
                        type="checkbox"
                        aria-label={filled(say(text.choose), { name: called })}
                        checked={chosen.has(variant.id)}
                        onChange={() => toggle(variant.id)}
                      />
                    </td>
                  )}
                  <td>
                    <span className="variant-name">
                      <PictureChooser
                        compact
                        disabled={readOnly}
                        label={filled(say(text.picture), { name: called })}
                        value={ownPicture}
                        shownFrom={fromColour}
                        onChange={(picture) => edit(variant.id, { picture })}
                      />
                      {colour?.swatch ? <Swatch colour={colour.swatch} /> : null}
                      <bdi>{called}</bdi>
                    </span>
                  </td>
                  <td>
                    <input
                      className="cell-input"
                      aria-label={`${say(text.sku)}: ${called}`}
                      dir="ltr"
                      maxLength={64}
                      disabled={readOnly}
                      value={change.sku ?? variant.sku ?? ''}
                      onChange={(event) => edit(variant.id, { sku: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="cell-input"
                      aria-label={`${say(text.barcode)}: ${called}`}
                      dir="ltr"
                      inputMode="numeric"
                      maxLength={64}
                      disabled={readOnly}
                      value={change.barcode ?? variant.barcode ?? ''}
                      onChange={(event) => edit(variant.id, { barcode: event.target.value })}
                    />
                  </td>
                  <td className="end">
                    <input
                      className="cell-input cell-money"
                      aria-label={`${say(text.price)}: ${called}`}
                      aria-invalid={wrongPrices.has(variant.id)}
                      title={say(text.ownPrice)}
                      inputMode="decimal"
                      dir="ltr"
                      disabled={readOnly}
                      placeholder={moneyToInput(product.price, store.currency)}
                      value={priceShown(variant)}
                      onChange={(event) => edit(variant.id, { price: event.target.value })}
                    />
                  </td>
                  <td>
                    <Switch
                      label={`${say(text.onSale)}: ${called}`}
                      on={status === 'active'}
                      disabled={readOnly}
                      onChange={(on) => edit(variant.id, { status: on ? 'active' : 'archived' })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length === 0 ? <p className="panel-body soft">{say(text.noneShown)}</p> : null}
      {dirty || problem ? (
        <footer className="variants-foot">
          {problem ? (
            <p className="form-error" role="alert">
              {problem}
            </p>
          ) : null}
          <span className="variants-foot-actions">
            <Button busy={busy} disabled={!dirty} onClick={() => void save()}>
              {say(text.saveVariants)}
            </Button>
            <Button
              look="quiet"
              onClick={() => {
                setEdits({});
                setProblem(null);
                setWrongPrices(new Set());
              }}
            >
              {say(text.discard)}
            </Button>
          </span>
        </footer>
      ) : null}
    </Panel>
  );
}
