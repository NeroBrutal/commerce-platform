import {
  api,
  Button,
  Empty,
  Field,
  Form,
  Page,
  Panel,
  Select,
  useDashboard,
  type Language,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import type { Preferences } from '../preferences.js';
import { firstZoneOf, StoreFields } from './StoreFields.js';

const text = {
  first: { en: 'Create your first store', ar: 'أنشئ متجرك الأول' },
  slug: { en: 'Address in the dashboard', ar: 'العنوان في لوحة التحكم' },
  slugNote: {
    en: 'Lower-case letters, digits and dashes, such as my-store.',
    ar: 'أحرف إنجليزية صغيرة وأرقام وشرطات، مثل my-store.',
  },
  currency: { en: 'Currency', ar: 'العملة' },
  currencyNote: {
    en: 'It cannot be changed later: every price and order uses it.',
    ar: 'لا يمكن تغييرها لاحقاً، فكل سعر وطلب يعتمد عليها.',
  },
  create: { en: 'Create store', ar: 'إنشاء المتجر' },
  none: { en: 'You are not part of a store yet', ar: 'لست ضمن أي متجر بعد' },
  noneNote: {
    en: 'Ask the person who runs the store to add you to its team with this email address:',
    ar: 'اطلب من مسؤول المتجر إضافتك إلى الفريق بهذا البريد:',
  },
  unknown: { en: 'You have no store at this address', ar: 'ليس لديك متجر في هذا العنوان' },
  yours: { en: 'Go to your store', ar: 'الانتقال إلى متجرك' },
  signOut: { en: 'Sign out', ar: 'تسجيل الخروج' },
} satisfies Record<string, Text>;

const CURRENCIES = 'AED SAR KWD QAR BHD OMR EGP JOD INR PKR USD EUR GBP TRY MAD CAD AUD SGD MYR ZAR'.split(' ');

export function NewStoreForm({
  onMade,
  onCancel,
}: {
  onMade: (slug: string) => void | Promise<void>;
  onCancel?: () => void;
}) {
  const { say, language } = useDashboard();
  const [value, setValue] = useState({
    name: '',
    slug: '',
    country: 'AE',
    timeZone: firstZoneOf('AE'),
    currency: 'AED',
    languages: [language] as Language[],
  });
  const names = new Intl.DisplayNames([language], { type: 'currency' });
  return (
    <Form
      saveLabel={say(text.create)}
      {...(onCancel ? { onCancel } : {})}
      save={async () => {
        await api('POST', '/stores', { ...value, brand: { logoUrl: null, color: '#1f5f5b', tagline: {} } });
        await onMade(value.slug);
      }}
    >
      {(errors) => (
        <>
          <StoreFields value={value} onChange={setValue} errors={errors} />
          <Field label={say(text.slug)} hint={say(text.slugNote)} error={errors['slug']}>
            {(props) => (
              <input
                {...props}
                dir="ltr"
                maxLength={60}
                value={value.slug}
                onChange={(event) => setValue({ ...value, slug: event.target.value.toLowerCase() })}
              />
            )}
          </Field>
          <Field label={say(text.currency)} hint={say(text.currencyNote)} error={errors['currency']}>
            {(props) => (
              <Select
                {...props}
                value={value.currency}
                onChange={(event) => setValue({ ...value, currency: event.target.value })}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {names.of(code)} ({code})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </>
      )}
    </Form>
  );
}

/** Shown instead of the dashboard while there is no store to open. */
export function NoStore({
  me,
  unknown,
  onMade,
}: Preferences & { unknown: boolean; onMade: (slug: string) => Promise<void> }) {
  const { say } = useDashboard();
  const signOut = async () => {
    const response = await fetch('/auth/logout', { method: 'POST' });
    window.location.assign(((await response.json()) as { to: string }).to);
  };
  if (unknown) {
    return (
      <main>
        <Empty
          title={say(text.unknown)}
          action={<Button onClick={() => window.location.assign('/')}>{say(text.yours)}</Button>}
        />
      </main>
    );
  }
  if (me.isPlatformAdmin) {
    return (
      <main className="narrow">
        <Page title={say(text.first)}>
          <Panel>
            <div className="panel-body">
              <NewStoreForm onMade={onMade} />
            </div>
          </Panel>
        </Page>
      </main>
    );
  }
  return (
    <main>
      <Empty title={say(text.none)} action={<Button onClick={() => void signOut()}>{say(text.signOut)}</Button>}>
        {say(text.noneNote)} <bdi dir="ltr">{me.email}</bdi>
      </Empty>
    </main>
  );
}
