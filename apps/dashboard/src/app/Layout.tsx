import {
  api,
  Dialog,
  Empty,
  Field,
  Form,
  Link,
  sizeFor,
  useDashboard,
  type ModuleDashboard,
  type Screen,
  type StoreInfo,
  type Text,
} from '@commerce/ui';
import {
  Blocks,
  Bot,
  ChartColumn,
  Check,
  ClipboardList,
  ChevronsUpDown,
  LayoutDashboard,
  History,
  House,
  Images,
  LifeBuoy,
  LogOut,
  Menu,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  Settings2,
  UsersRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Preferences } from './preferences.js';
import { dashboards } from './modules.js';
import { Activity } from './screens/Activity.js';
import { Agents } from './screens/Agents.js';
import { AllowApp } from './screens/AllowApp.js';
import { Apps } from './screens/Apps.js';
import { ChartPreview } from './screens/ChartPreview.js';
import { Dashboards } from './screens/Dashboards.js';
import { Reports } from './screens/Reports.js';
import { Home } from './screens/Home.js';
import { Media } from './screens/Media.js';
import { NewStoreForm } from './screens/NewStore.js';
import { Services } from './screens/Services.js';
import { Settings } from './screens/Settings.js';
import { Team } from './screens/Team.js';
import { areas } from './text.js';

const text = {
  menu: { en: 'Menu', ar: 'القائمة' },
  close: { en: 'Close menu', ar: 'إغلاق القائمة' },
  fold: { en: 'Fold the menu', ar: 'طي القائمة' },
  unfold: { en: 'Open the menu', ar: 'فتح القائمة' },
  where: { en: 'You are here', ar: 'أنت هنا' },
  home: { en: 'Home', ar: 'الرئيسية' },
  dashboards: { en: 'Dashboards', ar: 'لوحات المعلومات' },
  reports: { en: 'Reports', ar: 'التقارير' },
  store: { en: 'Store', ar: 'المتجر' },
  team: { en: 'Team', ar: 'الفريق' },
  agents: { en: 'Agents', ar: 'الوكلاء' },
  allowApp: { en: 'Connect an app', ar: 'ربط تطبيق' },
  charts: { en: 'Chart preview', ar: 'معاينة الرسوم' },
  development: { en: 'Development', ar: 'التطوير' },
  activity: { en: 'Activity', ar: 'النشاط' },
  files: { en: 'Pictures & files', ar: 'الصور والملفات' },
  apps: { en: 'Apps', ar: 'التطبيقات' },
  services: { en: 'Services', ar: 'الخدمات' },
  settings: { en: 'Settings', ar: 'الإعدادات' },
  newStore: { en: 'New store', ar: 'متجر جديد' },
  stores: { en: 'Your stores', ar: 'متاجرك' },
  help: { en: 'Get help', ar: 'طلب المساعدة' },
  signOut: { en: 'Sign out', ar: 'تسجيل الخروج' },
  whatsapp: { en: 'Your WhatsApp number', ar: 'رقم واتساب الخاص بك' },
  whatsappNote: {
    en: 'Where reports sent to you on WhatsApp go. Only you can change it.',
    ar: 'تصل إليه التقارير المرسلة إليك عبر واتساب. لا يستطيع تغييره غيرك.',
  },
  whatsappHint: { en: 'With the country code, such as +971 50 123 4567', ar: 'مع رمز الدولة، مثل ‎+971 50 123 4567' },
  whatsappSaved: { en: 'WhatsApp number saved', ar: 'تم حفظ رقم واتساب' },
  none: { en: 'None', ar: 'لا يوجد' },
  save: { en: 'Save', ar: 'حفظ' },
  number: { en: 'Number', ar: 'الرقم' },
  theme: { en: 'Theme', ar: 'المظهر' },
  language: { en: 'Language', ar: 'اللغة' },
  system: { en: 'System', ar: 'النظام' },
  light: { en: 'Light', ar: 'فاتح' },
  dark: { en: 'Dark', ar: 'داكن' },
  skip: { en: 'Skip to the page', ar: 'الانتقال إلى المحتوى' },
  notHere: { en: 'There is nothing at this address', ar: 'لا يوجد شيء في هذا العنوان' },
  notHereNote: {
    en: 'It may have moved, or its app may be off, or your role may not include it.',
    ar: 'ربما نُقل، أو أُوقف تطبيقه، أو أن دورك لا يشمله.',
  },
} satisfies Record<string, Text>;

type Item = Pick<Screen, 'path' | 'label' | 'icon'> & { component: Screen['component'] };
type Group = { label: Text; items: Item[] };

/** The open store's screens this person may see, grouped the way a business is: sales, products, customers… */
function useScreens() {
  const { store, can } = useDashboard();
  const on = store.modules.flatMap(({ id, area }) => (dashboards[id] ? [{ area, dashboard: dashboards[id] }] : []));
  const groups: Group[] = Object.entries(areas).flatMap(([area, label]) => {
    const items: Item[] = on
      .filter((module) => module.area === area)
      .flatMap((module) => module.dashboard.screens)
      .filter((screen) => can(screen.permission));
    return items.length > 0 ? [{ label, items }] : [];
  });
  const core: Item[] = [
    ...(can('team.view') ? [{ path: '/team', label: text.team, icon: UsersRound, component: Team }] : []),
    ...(can('agents.edit') || can('agents.approve')
      ? [{ path: '/agents', label: text.agents, icon: Bot, component: Agents }]
      : []),
    ...(can('media.view') ? [{ path: '/files', label: text.files, icon: Images, component: Media }] : []),
    ...(can('activity.view') ? [{ path: '/activity', label: text.activity, icon: History, component: Activity }] : []),
    ...(can('store.edit') ? [{ path: '/apps', label: text.apps, icon: Blocks, component: Apps }] : []),
    ...(can('connectors.edit') ? [{ path: '/services', label: text.services, icon: Plug, component: Services }] : []),
    ...(can('store.edit') ? [{ path: '/settings', label: text.settings, icon: Settings2, component: Settings }] : []),
  ];
  if (core.length > 0) groups.push({ label: text.store, items: core });
  // In the menu's order too, so Home shows sales before customers.
  const order = Object.keys(areas);
  const byArea = [...on].sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area));
  return { groups, modules: byArea.map((module): ModuleDashboard => module.dashboard) };
}

const isUnder = (path: string, screen: string) => path === screen || path.startsWith(`${screen}/`);

/**
 * Pages reached by a link rather than the menu. An app that signs in to the store sends the person here (OAuth); the
 * page itself says when they may not allow it.
 */
const hidden: (Item & { area: Text })[] = [
  // In the menu under Home, beside it rather than in an area: open to everyone in the store.
  { path: '/dashboards', label: text.dashboards, icon: LayoutDashboard, component: Dashboards, area: text.dashboards },
  // Under it: each report checks its own role and app, so the list may be empty but the screen is everyone's.
  { path: '/reports', label: text.reports, icon: ClipboardList, component: Reports, area: text.reports },
  { path: '/agents/allow', label: text.allowApp, icon: Bot, component: AllowApp, area: text.agents },
  // Every chart in every state, for checking how they look. Left out of any build.
  ...(import.meta.env.DEV
    ? [{ path: '/charts', label: text.charts, icon: ChartColumn, component: ChartPreview, area: text.development }]
    : []),
];

export function Layout(preferences: Preferences) {
  const { say, path, store, language, can, screenRound } = useDashboard();
  const { groups, modules } = useScreens();
  const [menuOpen, setMenuOpen] = useState(false);
  const place = store.id + path;
  const [lastPlace, setLastPlace] = useState(place);
  if (place !== lastPlace) {
    // The menu has done its job once another screen opens.
    setLastPlace(place);
    setMenuOpen(false);
  }
  // Pages kept out of the menu, open to anyone in the store, come first.
  const screen = [...hidden, ...groups.flatMap((group) => group.items)].find((item) => isUnder(path, item.path));
  const area = screen
    ? 'area' in screen
      ? (screen.area as Text)
      : groups.find((group) => group.items.includes(screen))?.label
    : undefined;
  const folded = preferences.sidebar === 'folded';
  const title = path === '/' ? say(text.home) : screen ? say(screen.label) : say(text.notHere);

  useEffect(() => void (document.title = `${title} · ${store.name}`), [title, store.name, language]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  const link = (item: Pick<Item, 'path' | 'label' | 'icon'>, current: boolean) => (
    <li key={item.path}>
      <Link to={item.path} aria-current={current ? 'page' : undefined}>
        <item.icon aria-hidden size={16} strokeWidth={current ? 2.1 : 1.85} />
        <span>{say(item.label)}</span>
      </Link>
    </li>
  );
  const Component = screen?.component;
  const screens = groups.flatMap((group) => group.items.map(({ path, label }) => ({ path, label })));
  const corners = modules.flatMap((module) => (module.corner && can(module.corner.permission) ? [module.corner] : []));

  return (
    <div className="app" data-folded={folded || undefined}>
      <a className="skip" href="#content">
        {say(text.skip)}
      </a>
      <header className="topbar">
        <button type="button" aria-label={say(text.menu)} aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
          <Menu aria-hidden size={20} />
        </button>
        <strong>{title}</strong>
      </header>
      <aside className="side" data-open={menuOpen || undefined}>
        <div className="side-head">
          <StoreSwitcher {...preferences} />
          <button type="button" className="side-close" aria-label={say(text.close)} onClick={() => setMenuOpen(false)}>
            <X aria-hidden size={20} />
          </button>
        </div>
        <nav aria-label={say(text.menu)}>
          <ul>
            {link({ path: '/', label: text.home, icon: House }, path === '/')}
            {link(hidden[0]!, isUnder(path, '/dashboards'))}
            {link(hidden[1]!, isUnder(path, '/reports'))}
          </ul>
          {groups.map((group) => (
            <section key={group.label.en}>
              <h2>{say(group.label)}</h2>
              <ul>{group.items.map((item) => link(item, item === screen || item.path === screen?.path))}</ul>
            </section>
          ))}
        </nav>
        <Account {...preferences} />
      </aside>
      {menuOpen ? <div className="side-shade" onClick={() => setMenuOpen(false)} /> : null}
      <main id="content" tabIndex={-1}>
        <div className="crumbs">
          <button
            type="button"
            className="fold"
            aria-label={say(folded ? text.unfold : text.fold)}
            title={say(folded ? text.unfold : text.fold)}
            onClick={() => preferences.setSidebar(folded ? 'open' : 'folded')}
          >
            {folded ? (
              <PanelLeftOpen aria-hidden size={16} className="flip" />
            ) : (
              <PanelLeftClose aria-hidden size={16} className="flip" />
            )}
          </button>
          <nav aria-label={say(text.where)}>
            <ol>
              <li>{store.name}</li>
              {area && say(area) !== title ? <li>{say(area)}</li> : null}
              <li aria-current="page">{title}</li>
            </ol>
          </nav>
        </div>
        {path === '/' ? (
          <Home key={`${store.id} ${screenRound}`} modules={modules} />
        ) : Component ? (
          <Component
            key={`${store.id} ${screenRound}`}
            rest={path.slice(screen.path.length).split('/').filter(Boolean)}
          />
        ) : (
          <Empty title={say(text.notHere)}>{say(text.notHereNote)}</Empty>
        )}
      </main>
      {corners.map((corner, index) => (
        // A new store starts each corner afresh.
        <corner.component key={`${store.id} ${index}`} screens={screens} />
      ))}
    </div>
  );
}

/** A small menu that closes when something in it is chosen, on Escape, and on a click elsewhere. */
function Popup({ label, className, children }: { label: ReactNode; className: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const element = details.current!;
    const outside = (event: Event) => {
      if (!element.contains(event.target as Node)) element.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !element.open) return;
      element.open = false;
      element.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    element.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      element.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details ref={details} className={`popup ${className}`}>
      <summary>{label}</summary>
      <div
        className="popup-body"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('[data-closes]')) details.current!.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

/** The library logo, small, or else the logo's address. */
const logoOf = (store: Pick<StoreInfo, 'logo' | 'brand'>) =>
  store.logo ? sizeFor(store.logo, 32) : store.brand.logoUrl;

export function Mark({ name, color, logoUrl }: { name: string; color: string; logoUrl: string | null }) {
  if (logoUrl) return <img className="mark" src={logoUrl} alt="" />;
  // An SVG attribute, because the page's security policy allows no inline styles.
  return (
    <svg className="mark" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill={color} />
      <text x="16" y="21.5" textAnchor="middle" fontSize="15" fontWeight="600" fill="#fff">
        {[...name][0]?.toUpperCase()}
      </text>
    </svg>
  );
}

function StoreSwitcher({ me, openStore }: Preferences) {
  const { say, store } = useDashboard();
  const [adding, setAdding] = useState(false);
  const label = (
    <>
      <Mark name={store.name} color={store.brand.color} logoUrl={logoOf(store)} />
      <span>{store.name}</span>
    </>
  );
  if (me.stores.length === 1 && !me.isPlatformAdmin) return <div className="switcher switcher-alone">{label}</div>;
  return (
    <>
      <Popup
        className="switcher"
        label={
          <>
            {label}
            <ChevronsUpDown aria-hidden size={15} />
          </>
        }
      >
        <h2>{say(text.stores)}</h2>
        {me.stores.map((each) => (
          <button
            key={each.id}
            type="button"
            data-closes
            aria-current={each.id === store.id}
            onClick={() => openStore(each.slug)}
          >
            <Mark name={each.name} color={each.brand.color} logoUrl={logoOf(each)} />
            <span>{each.name}</span>
            {each.id === store.id ? <Check aria-hidden size={16} /> : null}
          </button>
        ))}
        {me.isPlatformAdmin ? (
          <button type="button" data-closes onClick={() => setAdding(true)}>
            <i className="mark mark-add">
              <Plus aria-hidden size={16} />
            </i>
            <span>{say(text.newStore)}</span>
          </button>
        ) : null}
      </Popup>
      {adding ? (
        <Dialog title={say(text.newStore)} onClose={() => setAdding(false)}>
          <NewStoreForm
            onCancel={() => setAdding(false)}
            // A full load, which reads the new store with it.
            onMade={(slug) => window.location.assign(`/${slug}`)}
          />
        </Dialog>
      ) : null}
    </>
  );
}

function Account({ me, theme, setTheme, setLanguage, branding }: Preferences) {
  const { say, language, refresh, notify } = useDashboard();
  const [askingNumber, setAskingNumber] = useState(false);
  const [number, setNumber] = useState('');
  const signOut = async () => {
    const response = await fetch('/auth/logout', { method: 'POST' });
    window.location.assign(((await response.json()) as { to: string }).to);
  };
  const choice = (label: Text, value: string, options: [string, string][], choose: (value: string) => void) => (
    <div className="popup-choice" role="group" aria-label={say(label)}>
      <span>{say(label)}</span>
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => choose(id)}>
          {name}
        </button>
      ))}
    </div>
  );
  return (
    <div className="side-foot">
      <Popup
        className="account"
        label={
          <>
            <Mark name={me.name} color="#5c6b67" logoUrl={null} />
            <span>
              <strong>{me.name}</strong>
              <small dir="ltr">{me.email}</small>
            </span>
            <ChevronsUpDown aria-hidden size={15} />
          </>
        }
      >
        {choice(
          text.language,
          language,
          [
            ['en', 'English'],
            ['ar', 'العربية'],
          ],
          (value) => setLanguage(value === 'ar' ? 'ar' : 'en'),
        )}
        {choice(
          text.theme,
          theme,
          [
            ['system', say(text.system)],
            ['light', say(text.light)],
            ['dark', say(text.dark)],
          ],
          setTheme,
        )}
        <button
          type="button"
          onClick={() => {
            setNumber(me.whatsapp ?? '');
            setAskingNumber(true);
          }}
        >
          <MessageCircle aria-hidden size={16} />
          <span>
            {say(text.whatsapp)}
            <small dir="ltr">{me.whatsapp ?? say(text.none)}</small>
          </span>
        </button>
        {branding.supportEmail ? (
          <a href={`mailto:${branding.supportEmail}`}>
            <LifeBuoy aria-hidden size={16} />
            <span>{say(text.help)}</span>
          </a>
        ) : null}
        <button type="button" onClick={() => void signOut()}>
          <LogOut aria-hidden size={16} className="flip" />
          <span>{say(text.signOut)}</span>
        </button>
      </Popup>
      {askingNumber ? (
        <Dialog title={say(text.whatsapp)} onClose={() => setAskingNumber(false)}>
          <Form
            saveLabel={say(text.save)}
            onCancel={() => setAskingNumber(false)}
            save={async () => {
              await api('PATCH', '/me', { whatsapp: number.trim() === '' ? null : number });
              refresh();
              notify(say(text.whatsappSaved));
              setAskingNumber(false);
            }}
          >
            {(errors) => (
              <>
                <p className="report-soft">{say(text.whatsappNote)}</p>
                <Field label={say(text.number)} hint={say(text.whatsappHint)} error={errors['whatsapp']}>
                  {(props) => (
                    <input
                      {...props}
                      type="tel"
                      dir="ltr"
                      autoComplete="tel"
                      maxLength={24}
                      value={number}
                      onChange={(event) => setNumber(event.target.value)}
                    />
                  )}
                </Field>
              </>
            )}
          </Form>
        </Dialog>
      ) : null}
      <p className="side-brand">
        {branding.logoUrl ? <img src={branding.logoUrl} alt="" height="20" /> : null}
        {branding.brandName}
      </p>
    </div>
  );
}
