import {
  api,
  Button,
  Dialog,
  Field,
  Form,
  Page,
  Panel,
  PictureChooser,
  Ready,
  useApi,
  useDashboard,
  type Picture,
  type Text,
} from '@commerce/ui';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { usePreferences } from '../preferences.js';
import { languageNames } from '../text.js';
import type { Branding } from '../types.js';
import { StoreFields } from './StoreFields.js';

interface Website {
  id: string;
  name: string;
  url: string;
  createdAt: string;
}

const text = {
  title: { en: 'Settings', ar: 'الإعدادات' },
  store: { en: 'Store', ar: 'المتجر' },
  tagline: { en: 'Tagline', ar: 'الشعار النصي' },
  color: { en: 'Colour', ar: 'اللون' },
  logo: { en: 'Logo address', ar: 'رابط الشعار' },
  storeLogo: { en: 'Logo', ar: 'الشعار' },
  storeLogoNote: {
    en: 'Shown in the dashboard and on the store’s websites. Without one, the first letter of the name is shown.',
    ar: 'يظهر في لوحة التحكم وفي مواقع المتجر. بدونه يظهر الحرف الأول من الاسم.',
  },
  logoNote: {
    en: 'An https address of a picture. Leave it empty to show the first letter of the name.',
    ar: 'رابط https لصورة. اتركه فارغاً لعرض الحرف الأول من الاسم.',
  },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Settings saved', ar: 'تم حفظ الإعدادات' },
  websites: { en: 'Websites', ar: 'المواقع' },
  websitesNote: {
    en: 'A website reads products and store details with its own key. The key belongs on the website’s server.',
    ar: 'يقرأ الموقع المنتجات وبيانات المتجر بمفتاحه الخاص. مكان المفتاح هو خادم الموقع.',
  },
  noWebsites: { en: 'No website is connected.', ar: 'لا يوجد موقع مربوط.' },
  add: { en: 'Add website', ar: 'إضافة موقع' },
  name: { en: 'Name', ar: 'الاسم' },
  address: { en: 'Address', ar: 'العنوان' },
  key: { en: 'Website key', ar: 'مفتاح الموقع' },
  keyNote: {
    en: 'Copy it to the website’s settings as WEBSITE_KEY. It is shown only now.',
    ar: 'انسخه إلى إعدادات الموقع باسم WEBSITE_KEY. يظهر الآن فقط.',
  },
  done: { en: 'Done', ar: 'تم' },
  remove: { en: 'Remove', ar: 'إزالة' },
  removeNote: {
    en: 'Its key stops working at once, and the website can no longer show this store.',
    ar: 'يتوقف مفتاحه فوراً، ولن يتمكن الموقع من عرض هذا المتجر.',
  },
  removed: { en: 'Website removed', ar: 'تمت إزالة الموقع' },
  platform: { en: 'Platform', ar: 'المنصة' },
  platformNote: {
    en: 'The name and colour everyone sees, in every store. Only platform admins can change them.',
    ar: 'الاسم واللون اللذان يراهما الجميع في كل المتاجر. لا يغيرهما إلا مسؤولو المنصة.',
  },
  brandName: { en: 'Platform name', ar: 'اسم المنصة' },
  email: { en: 'Support email', ar: 'بريد الدعم' },
} satisfies Record<string, Text>;

export function Settings() {
  const { say } = useDashboard();
  const { me } = usePreferences();
  return (
    <Page title={say(text.title)}>
      <StoreSettings />
      <Websites />
      {me.isPlatformAdmin ? <PlatformSettings /> : null}
    </Page>
  );
}

function StoreSettings() {
  const { say, at, store, notify, refresh } = useDashboard();
  const { name, country, timeZone, languages, brand } = store;
  const [value, setValue] = useState({ name, country, timeZone, languages, brand });
  const [logo, setLogo] = useState<Picture | null>(store.logo);
  const setBrand = (change: Partial<typeof brand>) => setValue({ ...value, brand: { ...value.brand, ...change } });
  return (
    <Panel title={say(text.store)}>
      <div className="panel-body">
        <Form
          saveLabel={say(text.save)}
          save={async () => {
            await api('PATCH', at(''), { ...value, logoPictureId: logo?.id ?? null });
            notify(say(text.saved));
            refresh();
          }}
        >
          {(errors) => (
            <>
              <StoreFields value={value} onChange={setValue} errors={errors} />
              {value.languages.map((language) => (
                <Field
                  key={language}
                  label={`${say(text.tagline)} (${languageNames[language]})`}
                  error={errors[`brand.tagline.${language}`]}
                >
                  {(props) => (
                    <input
                      {...props}
                      lang={language}
                      dir={language === 'ar' ? 'rtl' : 'ltr'}
                      maxLength={160}
                      value={value.brand.tagline[language] ?? ''}
                      onChange={(event) =>
                        setBrand({ tagline: { ...value.brand.tagline, [language]: event.target.value } })
                      }
                    />
                  )}
                </Field>
              ))}
              <LookFields
                color={value.brand.color}
                logoUrl={value.brand.logoUrl}
                onChange={setBrand}
                errors={{ color: errors['brand.color'], logoUrl: errors['brand.logoUrl'] }}
                chooser={
                  <PictureChooser
                    label={say(text.storeLogo)}
                    hint={say(text.storeLogoNote)}
                    value={logo}
                    shownFrom={value.brand.logoUrl}
                    error={errors['logoPictureId'] ?? errors['brand.logoUrl']}
                    onChange={(picture) => {
                      setLogo(picture);
                      // Taking the logo off takes off an older address too.
                      if (!picture) setBrand({ logoUrl: null });
                    }}
                  />
                }
              />
            </>
          )}
        </Form>
      </div>
    </Panel>
  );
}

function LookFields({
  color,
  logoUrl,
  onChange,
  errors,
  chooser,
}: {
  color: string;
  logoUrl: string | null;
  onChange: (change: { color?: string; logoUrl?: string | null }) => void;
  errors: { color: string | undefined; logoUrl: string | undefined };
  /** Shown in place of the address field: the store's logo comes from its media library. */
  chooser?: ReactNode;
}) {
  const { say } = useDashboard();
  return (
    <>
      <Field label={say(text.color)} error={errors.color}>
        {(props) => (
          <input {...props} type="color" value={color} onChange={(event) => onChange({ color: event.target.value })} />
        )}
      </Field>
      {chooser ?? (
        <Field label={say(text.logo)} hint={say(text.logoNote)} error={errors.logoUrl}>
          {(props) => (
            <input
              {...props}
              dir="ltr"
              value={logoUrl ?? ''}
              onChange={(event) => onChange({ logoUrl: event.target.value.trim() || null })}
            />
          )}
        </Field>
      )}
    </>
  );
}

function Websites() {
  const { say, at, notify } = useDashboard();
  const websites = useApi<Website[]>(at('/websites'));
  const [open, setOpen] = useState<'add' | Website>();
  const close = () => setOpen(undefined);
  return (
    <Panel
      title={say(text.websites)}
      action={
        <Button onClick={() => setOpen('add')}>
          <Plus aria-hidden size={16} />
          {say(text.add)}
        </Button>
      }
    >
      <Ready from={websites}>
        {(list) => (
          <ul className="rows">
            <li>
              <p className="soft">{list.length > 0 ? say(text.websitesNote) : say(text.noWebsites)}</p>
            </li>
            {list.map((website) => (
              <li key={website.id}>
                <div>
                  <strong>{website.name}</strong>
                  <p>
                    <a href={website.url} target="_blank" rel="noreferrer" dir="ltr">
                      {website.url}
                    </a>
                  </p>
                </div>
                <Button look="quiet" onClick={() => setOpen(website)}>
                  {say(text.remove)}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Ready>
      {open === 'add' ? <AddWebsite onClose={close} onAdded={websites.reload} /> : null}
      {open && open !== 'add' ? (
        <Dialog title={`${say(text.remove)}: ${open.name}`} onClose={close}>
          <Form
            look="danger"
            saveLabel={say(text.remove)}
            onCancel={close}
            save={async () => {
              await api('DELETE', at(`/websites/${open.id}`));
              notify(say(text.removed));
              websites.reload();
              close();
            }}
          >
            {() => <p>{say(text.removeNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
    </Panel>
  );
}

function AddWebsite({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { say, at } = useDashboard();
  const [input, setInput] = useState({ name: '', url: 'https://' });
  const [key, setKey] = useState<string>();
  return (
    <Dialog title={say(text.add)} onClose={onClose}>
      {key ? (
        <div className="stack">
          <p className="legend">{say(text.key)}</p>
          <code className="secret" dir="ltr">
            {key}
          </code>
          <p className="soft">{say(text.keyNote)}</p>
          <Button look="main" onClick={onClose}>
            {say(text.done)}
          </Button>
        </div>
      ) : (
        <Form
          saveLabel={say(text.add)}
          onCancel={onClose}
          save={async () => {
            setKey((await api<{ key: string }>('POST', at('/websites'), input)).key);
            onAdded();
          }}
        >
          {(errors) => (
            <>
              <Field label={say(text.name)} error={errors['name']}>
                {(props) => (
                  <input
                    {...props}
                    maxLength={60}
                    value={input.name}
                    onChange={(event) => setInput({ ...input, name: event.target.value })}
                  />
                )}
              </Field>
              <Field label={say(text.address)} error={errors['url']}>
                {(props) => (
                  <input
                    {...props}
                    dir="ltr"
                    value={input.url}
                    onChange={(event) => setInput({ ...input, url: event.target.value.trim() })}
                  />
                )}
              </Field>
            </>
          )}
        </Form>
      )}
    </Dialog>
  );
}

function PlatformSettings() {
  const { branding, setBranding } = usePreferences();
  const { say, notify } = useDashboard();
  const [value, setValue] = useState(branding);
  return (
    <Panel title={say(text.platform)}>
      <div className="panel-body">
        <Form
          saveLabel={say(text.save)}
          save={async () => {
            setBranding(await api<Branding>('PATCH', '/platform/branding', value));
            notify(say(text.saved));
          }}
        >
          {(errors) => (
            <>
              <p className="soft">{say(text.platformNote)}</p>
              <Field label={say(text.brandName)} error={errors['brandName']}>
                {(props) => (
                  <input
                    {...props}
                    maxLength={60}
                    value={value.brandName}
                    onChange={(event) => setValue({ ...value, brandName: event.target.value })}
                  />
                )}
              </Field>
              <LookFields
                color={value.brandColor}
                logoUrl={value.logoUrl}
                onChange={({ color, ...change }) =>
                  setValue({ ...value, ...change, ...(color ? { brandColor: color } : {}) })
                }
                errors={{ color: errors['brandColor'], logoUrl: errors['logoUrl'] }}
              />
              <Field label={say(text.email)} error={errors['supportEmail']}>
                {(props) => (
                  <input
                    {...props}
                    type="email"
                    dir="ltr"
                    value={value.supportEmail ?? ''}
                    onChange={(event) => setValue({ ...value, supportEmail: event.target.value.trim() || null })}
                  />
                )}
              </Field>
            </>
          )}
        </Form>
      </div>
    </Panel>
  );
}
