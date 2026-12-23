import {
  api,
  Badge,
  Button,
  Choices,
  defineDashboard,
  Empty,
  Field,
  Form,
  List,
  moneyFromInput,
  moneyToInput,
  Page,
  Panel,
  PictureChooser,
  queryOf,
  Ready,
  SearchBox,
  Select,
  sizeFor,
  useApi,
  useDashboard,
  useList,
  type Picture,
  type Text,
  type Tone,
} from '@commerce/ui';
import { Package, Plus } from 'lucide-react';
import { useState } from 'react';
import { OptionsPanel, VariantsPanel, type WithVariants } from './variants.js';

type Status = 'draft' | 'active' | 'archived';
interface Product {
  id: string;
  slug: string;
  title: Partial<Text>;
  description: Partial<Text>;
  price: number;
  status: Status;
  imageUrl: string | null;
  picture: Picture | null;
  pictureUrl: string | null;
  updatedAt: string;
}
/** One product as its page reads it: with what it comes in. */
type ProductDetail = Product & Omit<WithVariants, keyof Product>;

const text = {
  products: { en: 'Products', ar: 'المنتجات' },
  add: { en: 'Add product', ar: 'إضافة منتج' },
  search: { en: 'Search products', ar: 'البحث في المنتجات' },
  status: { en: 'Status', ar: 'الحالة' },
  all: { en: 'All', ar: 'الكل' },
  name: { en: 'Name', ar: 'الاسم' },
  description: { en: 'Description', ar: 'الوصف' },
  price: { en: 'Price', ar: 'السعر' },
  changed: { en: 'Changed', ar: 'آخر تعديل' },
  none: { en: 'No products yet', ar: 'لا توجد منتجات بعد' },
  noneNote: {
    en: 'Add the first thing you sell. It stays a draft until you make it active.',
    ar: 'أضف أول منتج تبيعه. يبقى مسودة حتى تفعّله.',
  },
  noMatch: { en: 'No product matches', ar: 'لا يوجد منتج مطابق' },
  noMatchNote: { en: 'Try another word or status.', ar: 'جرّب كلمة أو حالة أخرى.' },
  picture: { en: 'Picture', ar: 'الصورة' },
  pictureNote: {
    en: 'From the store’s pictures, or upload a new one. The website shows the right size on every screen.',
    ar: 'من صور المتجر، أو ارفع صورة جديدة. يعرض الموقع المقاس المناسب على كل شاشة.',
  },
  badPrice: { en: 'Enter an amount such as 49.00', ar: 'أدخل مبلغاً مثل 49.00' },
  priceNote: {
    en: 'Variants sell at this price unless they have their own.',
    ar: 'تُباع الأنواع بهذا السعر ما لم يكن لها سعر خاص.',
  },
  sku: { en: 'SKU', ar: 'رمز المنتج' },
  barcode: { en: 'Barcode', ar: 'الباركود' },
  statusNote: { en: 'Only active products are on the website.', ar: 'تظهر المنتجات المفعّلة فقط في الموقع.' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Product saved', ar: 'تم حفظ المنتج' },
  added: { en: 'Product added', ar: 'تمت إضافة المنتج' },
} satisfies Record<string, Text>;

const statuses: Record<Status, { label: Text; tone: Tone }> = {
  active: { label: { en: 'Active', ar: 'مفعّل' }, tone: 'good' },
  draft: { label: { en: 'Draft', ar: 'مسودة' }, tone: 'neutral' },
  archived: { label: { en: 'Archived', ar: 'مؤرشف' }, tone: 'neutral' },
};
const languageNames: Text = { en: 'English', ar: 'العربية' };

function Products({ rest: [id] }: { rest: string[] }) {
  if (id === 'new') return <ProductPage />;
  return id ? <ExistingProduct key={id} id={id} /> : <ProductList />;
}

function ProductList() {
  const { say, own, money, date, at, can, go, query } = useDashboard();
  const search = query.get('search') ?? '';
  const status = (query.get('status') ?? '') as Status | '';
  const products = useList<Product>(at(`/products${queryOf({ search, status })}`));
  const show = (change: object) => go(`/products${queryOf({ search, status, ...change })}`, { replace: true });
  const add = can('products.edit') ? (
    <Button look="main" onClick={() => go('/products/new')}>
      <Plus aria-hidden size={16} />
      {say(text.add)}
    </Button>
  ) : undefined;

  return (
    <Page title={say(text.products)} actions={add}>
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(text.status)}
            value={status}
            onChange={(value) => show({ status: value })}
            options={[
              { value: '', label: say(text.all) },
              ...Object.entries(statuses).map(([value, { label }]) => ({ value: value as Status, label: say(label) })),
            ]}
          />
          <SearchBox label={say(text.search)} value={search} onChange={(value) => show({ search: value })} />
        </div>
        <List
          label={say(text.products)}
          from={products}
          open={(product) => `/products/${product.id}`}
          columns={[
            {
              label: say(text.name),
              show: (product) => (
                <span className="thumb">
                  {product.picture || product.pictureUrl ? (
                    <img
                      src={product.picture ? sizeFor(product.picture, 40) : product.pictureUrl!}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <i />
                  )}
                  {own(product.title)}
                </span>
              ),
            },
            {
              label: say(text.status),
              show: ({ status: value }) => <Badge tone={statuses[value].tone}>{say(statuses[value].label)}</Badge>,
            },
            {
              label: say(text.changed),
              wide: true,
              show: (product) => <span className="soft">{date(product.updatedAt)}</span>,
            },
            { label: say(text.price), end: true, show: (product) => money(product.price) },
          ]}
          empty={
            search || status ? (
              <Empty title={say(text.noMatch)}>{say(text.noMatchNote)}</Empty>
            ) : (
              <Empty title={say(text.none)} action={add}>
                {say(text.noneNote)}
              </Empty>
            )
          }
        />
      </Panel>
    </Page>
  );
}

function ExistingProduct({ id }: { id: string }) {
  const { at, say } = useDashboard();
  const product = useApi<ProductDetail>(at(`/products/${id}`));
  if (product.data) return <ProductPage product={product.data} changed={product.set} />;
  return (
    <Page title={say(text.products)} back={{ to: '/products', label: say(text.products) }}>
      <Ready from={product}>{() => null}</Ready>
    </Page>
  );
}

function ProductPage({ product, changed }: { product?: ProductDetail; changed?: (product: ProductDetail) => void }) {
  const { say, own, at, can, go, notify, store } = useDashboard();
  const [title, setTitle] = useState(product?.title ?? {});
  const [description, setDescription] = useState(product?.description ?? {});
  const [price, setPrice] = useState(product ? moneyToInput(product.price, store.currency) : '');
  const [status, setStatus] = useState<Status>(product?.status ?? 'draft');
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? null);
  const [picture, setPicture] = useState(product?.picture ?? null);
  // An older product's picture, from its address, until a library picture replaces it.
  const shownFrom = imageUrl && product && !product.picture ? product.pictureUrl : null;
  const [badPrice, setBadPrice] = useState(false);
  const readOnly = !can('products.edit');
  // A product without options is sold as its one variant: its SKU and barcode are set here.
  const single = !product || product.options.length === 0 ? product?.variants[0] : undefined;
  const [sku, setSku] = useState(single?.sku ?? '');
  const [barcode, setBarcode] = useState(single?.barcode ?? '');
  const codes = async (saved: ProductDetail) => {
    const variant = saved.options.length === 0 ? saved.variants[0] : undefined;
    if (!variant || (sku.trim() === (variant.sku ?? '') && barcode.trim() === (variant.barcode ?? ''))) return saved;
    return api<ProductDetail>('PATCH', at(`/products/${saved.id}/variants`), {
      variants: [{ id: variant.id, sku, barcode }],
    });
  };

  const save = async () => {
    const amount = moneyFromInput(price, store.currency);
    setBadPrice(amount === null);
    if (amount === null) return;
    const input = { title, description, price: amount, status, imageUrl, pictureId: picture?.id ?? null };
    if (product) {
      changed?.(await codes(await api<ProductDetail>('PATCH', at(`/products/${product.id}`), input)));
      notify(say(text.saved));
    } else {
      const added = await codes(await api<ProductDetail>('POST', at('/products'), input));
      notify(say(text.added));
      go(`/products/${added.id}`, { replace: true });
    }
  };

  return (
    <Page title={product ? own(product.title) : say(text.add)} back={{ to: '/products', label: say(text.products) }}>
      <Panel>
        <fieldset className="panel-body plain" disabled={readOnly}>
          <Form save={save} saveLabel={say(text.save)} disabled={readOnly}>
            {(errors) => (
              <>
                {store.languages.map((language) => (
                  <div key={language} className="stack">
                    <Field
                      label={`${say(text.name)} (${languageNames[language]})`}
                      error={
                        language === store.languages[0]
                          ? (errors['title'] ?? errors[`title.${language}`])
                          : errors[`title.${language}`]
                      }
                    >
                      {(props) => (
                        <input
                          {...props}
                          dir={language === 'ar' ? 'rtl' : 'ltr'}
                          lang={language}
                          maxLength={120}
                          value={title[language] ?? ''}
                          onChange={(event) => setTitle({ ...title, [language]: event.target.value })}
                        />
                      )}
                    </Field>
                    <Field
                      label={`${say(text.description)} (${languageNames[language]})`}
                      error={errors[`description.${language}`]}
                    >
                      {(props) => (
                        <textarea
                          {...props}
                          dir={language === 'ar' ? 'rtl' : 'ltr'}
                          lang={language}
                          maxLength={2000}
                          value={description[language] ?? ''}
                          onChange={(event) => setDescription({ ...description, [language]: event.target.value })}
                        />
                      )}
                    </Field>
                  </div>
                ))}
                <div className="form-row">
                  <Field
                    label={`${say(text.price)} (${store.currency})`}
                    hint={product && product.options.length ? say(text.priceNote) : undefined}
                    error={badPrice ? say(text.badPrice) : errors['price']}
                  >
                    {(props) => (
                      <input
                        {...props}
                        inputMode="decimal"
                        dir="ltr"
                        value={price}
                        onChange={(event) => setPrice(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label={say(text.status)} hint={say(text.statusNote)} error={errors['status']}>
                    {(props) => (
                      <Select {...props} value={status} onChange={(event) => setStatus(event.target.value as Status)}>
                        {Object.entries(statuses).map(([value, { label }]) => (
                          <option key={value} value={value}>
                            {say(label)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>
                {!product || product.options.length === 0 ? (
                  <div className="form-row">
                    <Field label={say(text.sku)} error={errors['variants']}>
                      {(props) => (
                        <input
                          {...props}
                          dir="ltr"
                          maxLength={64}
                          value={sku}
                          onChange={(event) => setSku(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field label={say(text.barcode)}>
                      {(props) => (
                        <input
                          {...props}
                          dir="ltr"
                          inputMode="numeric"
                          maxLength={64}
                          value={barcode}
                          onChange={(event) => setBarcode(event.target.value)}
                        />
                      )}
                    </Field>
                  </div>
                ) : null}
                <PictureChooser
                  label={say(text.picture)}
                  hint={say(text.pictureNote)}
                  value={picture}
                  shownFrom={shownFrom}
                  disabled={readOnly}
                  error={errors['pictureId'] ?? errors['imageUrl']}
                  onChange={(chosen) => {
                    setPicture(chosen);
                    // Taking the picture off takes off an older address too.
                    if (!chosen) setImageUrl(null);
                  }}
                />
              </>
            )}
          </Form>
        </fieldset>
      </Panel>
      {product && changed ? (
        <>
          <OptionsPanel product={product} readOnly={readOnly} changed={changed} />
          {product.options.length ? (
            <VariantsPanel
              // A new set of options is a new grid: changes typed into the old one are gone with it.
              key={product.variants.map((variant) => variant.id).join()}
              product={product}
              readOnly={readOnly}
              changed={changed}
            />
          ) : null}
        </>
      ) : null}
    </Page>
  );
}

export default defineDashboard({
  screens: [
    { path: '/products', label: text.products, icon: Package, permission: 'products.view', component: Products },
  ],
  media: {
    link: (subject) => (subject.startsWith('product:') ? `/products/${subject.slice('product:'.length)}` : undefined),
    places: { main: { en: 'Main picture', ar: 'الصورة الرئيسية' } },
  },
  activity: {
    'product.added': { en: 'added the product', ar: 'أضاف المنتج' },
    'product.changed': { en: 'changed the product', ar: 'عدّل المنتج' },
    'product.options-changed': { en: 'changed the options of', ar: 'عدّل خيارات' },
    'product.variants-changed': { en: 'changed the variants of', ar: 'عدّل أنواع' },
  },
});
