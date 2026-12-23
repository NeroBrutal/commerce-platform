import { api, DashboardContext, type Language, type StoreInfo } from '@commerce/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Layout } from './Layout.js';
import { NoStore } from './screens/NewStore.js';
import { PreferencesContext, type Preferences, type Sidebar } from './preferences.js';
import type { Branding, Me } from './types.js';

const remember = (name: string, value: string) => {
  const secure = location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax${secure}`;
};

const splitAddress = (address: string) => {
  const { pathname, search } = new URL(address, 'http://x');
  const [, slug = '', ...rest] = pathname.split('/');
  return {
    slug: decodeURIComponent(slug),
    path: `/${rest.join('/')}`.replace(/\/$/, '') || '/',
    query: new URLSearchParams(search),
  };
};

export function App(props: {
  me: Me;
  branding: Branding;
  language: Language;
  theme: string;
  sidebar: Sidebar;
  address: string;
  lastStore: string | null;
}) {
  const [me, setMe] = useState(props.me);
  const [branding, setBranding] = useState(props.branding);
  const [language, setLanguage] = useState(props.language);
  const [theme, setTheme] = useState(props.theme);
  const [sidebar, setSidebar] = useState(props.sidebar);
  const [address, setAddress] = useState(props.address);
  const [message, setMessage] = useState<{ text: string; id: number }>();

  const { slug, path, query } = useMemo(() => splitAddress(address), [address]);
  const store =
    me.stores.find((each) => each.slug === slug) ??
    (slug === '' ? (me.stores.find((each) => each.slug === props.lastStore) ?? me.stores[0]) : undefined);
  const base = store ? `/${store.slug}` : '';

  const open = useCallback((to: string, replace = false) => {
    window.history[replace ? 'replaceState' : 'pushState'](null, '', to);
    setAddress(to);
    if (!replace) window.scrollTo(0, 0);
  }, []);
  const go = useCallback(
    (to: string, options?: { replace?: boolean }) => open(base + to, options?.replace),
    [base, open],
  );
  const refresh = useCallback(() => void api<Me>('GET', '/me').then(setMe, () => undefined), []);
  const [screenRound, setScreenRound] = useState(0);
  const reloadScreen = useCallback(() => setScreenRound((round) => round + 1), []);

  useEffect(() => {
    const back = () => setAddress(window.location.pathname + window.location.search);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    // "/" shows the last store: give it its own address.
    if (store && slug === '') window.history.replaceState(null, '', `/${store.slug}`);
    if (store) remember('store', store.slug);
  }, [slug, store]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(undefined), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  const preferences: Preferences = {
    me,
    branding,
    theme,
    setBranding: (next) => {
      setBranding(next);
      document
        .querySelector('link[href^="/brand.css"]')
        ?.setAttribute('href', `/brand.css?color=${next.brandColor.slice(1)}`);
    },
    setTheme: (next) => {
      setTheme(next);
      remember('theme', next);
      if (next === 'system') delete document.documentElement.dataset['theme'];
      else document.documentElement.dataset['theme'] = next;
    },
    sidebar,
    setSidebar: (next) => {
      setSidebar(next);
      remember('sidebar', next);
    },
    setLanguage: (next) => {
      setLanguage(next);
      remember('language', next);
      document.documentElement.lang = next;
      document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
    },
    openStore: (next) => open(`/${next}`),
  };

  const dashboard = useMemo(
    () => ({
      store: store ?? NOWHERE,
      language,
      path,
      query,
      go,
      href: (to: string) => base + to,
      notify: (text: string) => setMessage({ text, id: Date.now() }),
      refresh,
      screenRound,
      reloadScreen,
    }),
    [base, go, language, path, query, refresh, reloadScreen, screenRound, store],
  );

  return (
    <PreferencesContext.Provider value={preferences}>
      <DashboardContext.Provider value={dashboard}>
        {store ? (
          <Layout {...preferences} />
        ) : (
          <NoStore
            {...preferences}
            unknown={slug !== '' && me.stores.length > 0}
            onMade={async (made) => {
              setMe(await api<Me>('GET', '/me'));
              open(`/${made}`);
            }}
          />
        )}
        <div className="toast" role="status">
          {message ? <p key={message.id}>{message.text}</p> : null}
        </div>
      </DashboardContext.Provider>
    </PreferencesContext.Provider>
  );
}

/** Stands in while no store is open, on the page that says so. */
const NOWHERE: StoreInfo = {
  id: '',
  slug: '',
  name: '',
  country: 'AE',
  currency: 'AED',
  timeZone: 'UTC',
  languages: ['en'],
  brand: { logoUrl: null, color: '#000000', tagline: {} },
  logo: null,
  role: '',
  permissions: [],
  modules: [],
};
