import {
  api,
  Badge,
  Empty,
  Link,
  Page,
  Panel,
  Ready,
  Switch,
  useApi,
  useDashboard,
  type ApiError,
  type Text,
} from '@commerce/ui';
import { Settings2 } from 'lucide-react';
import { useState } from 'react';
import { areas } from '../text.js';
import { SettingsForm, type SettingsView } from './SettingsForm.js';

interface Installed {
  id: string;
  name: Text;
  summary: Text;
  area: string;
  requires: string[];
  enabled: boolean;
  hasSettings: boolean;
}

const text = {
  title: { en: 'Apps', ar: 'التطبيقات' },
  note: {
    en: 'Switch on what this store needs. Switching an app off hides it and keeps its data.',
    ar: 'شغّل ما يحتاجه المتجر. إيقاف التطبيق يخفيه ويحتفظ ببياناته.',
  },
  needs: { en: 'Needs', ar: 'يحتاج إلى' },
  neededBy: { en: 'Needed by', ar: 'مطلوب لـ' },
  on: { en: 'is on', ar: 'يعمل الآن' },
  off: { en: 'is off', ar: 'متوقف الآن' },
  settings: { en: 'Settings', ar: 'الإعدادات' },
  settingsOf: { en: 'Settings of', ar: 'إعدادات' },
  settingsNote: { en: 'These apply to this store only.', ar: 'تنطبق على هذا المتجر فقط.' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Settings saved', ar: 'تم حفظ الإعدادات' },
  noApp: { en: 'This app has no settings here', ar: 'لا توجد إعدادات لهذا التطبيق هنا' },
  noAppNote: {
    en: 'It may be switched off, or have nothing to set.',
    ar: 'ربما يكون متوقفاً، أو ليس له ما يُضبط.',
  },
} satisfies Record<string, Text>;

/** The list of apps, and at /apps/<id> the settings of one. */
export function Apps({ rest }: { rest: string[] }) {
  return rest[0] ? <AppSettings id={rest[0]} /> : <AppList />;
}

function AppList() {
  const { say, at, notify, refresh } = useDashboard();
  const apps = useApi<Installed[]>(at('/apps'));
  const [busy, setBusy] = useState(false);

  const change = async (app: Installed, enabled: boolean) => {
    setBusy(true);
    try {
      await api('PUT', at(`/apps/${app.id}`), { enabled });
      notify(`${say(app.name)} ${say(enabled ? text.on : text.off)}`);
      apps.reload();
      refresh();
    } catch (error) {
      notify((error as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title={say(text.title)} note={say(text.note)}>
      <Ready from={apps}>
        {(all) => {
          const names = (ids: Installed[]) => ids.map((app) => say(app.name)).join(say({ en: ', ', ar: '، ' }));
          return Object.entries(areas).map(([area, label]) => {
            const here = all.filter((app) => app.area === area);
            if (here.length === 0) return null;
            return (
              <Panel key={area} title={say(label)}>
                <ul className="rows">
                  {here.map((app) => {
                    const needing = all.filter((other) => other.enabled && other.requires.includes(app.id));
                    const needed = all.filter((other) => app.requires.includes(other.id));
                    return (
                      <li key={app.id}>
                        <div>
                          <strong>{say(app.name)}</strong>
                          <p className="soft">{say(app.summary)}</p>
                          {app.enabled && needing.length > 0 ? (
                            <Badge>
                              {say(text.neededBy)} {names(needing)}
                            </Badge>
                          ) : !app.enabled && needed.length > 0 ? (
                            <Badge>
                              {say(text.needs)} {names(needed)}
                            </Badge>
                          ) : null}
                        </div>
                        {app.enabled && app.hasSettings ? (
                          <Link to={`/apps/${app.id}`} className="button button-quiet">
                            <Settings2 aria-hidden size={16} />
                            {say(text.settings)}
                          </Link>
                        ) : null}
                        <Switch
                          label={say(app.name)}
                          on={app.enabled}
                          disabled={busy || (app.enabled && needing.length > 0)}
                          onChange={(on) => void change(app, on)}
                        />
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            );
          });
        }}
      </Ready>
    </Page>
  );
}

function AppSettings({ id }: { id: string }) {
  const { say, at, notify } = useDashboard();
  const apps = useApi<Installed[]>(at('/apps'));
  const app = apps.data?.find((each) => each.id === id);
  const settings = useApi<SettingsView>(app?.enabled && app.hasSettings ? at(`/apps/${id}/settings`) : null);
  const back = { to: '/apps', label: say(text.title) };
  if (apps.data && !(app?.enabled && app.hasSettings)) {
    return (
      <Page title={say(text.settings)} back={back}>
        <Empty title={say(text.noApp)}>{say(text.noAppNote)}</Empty>
      </Page>
    );
  }
  return (
    <Page
      title={app ? `${say(text.settingsOf)} ${say(app.name)}` : say(text.settings)}
      note={say(text.settingsNote)}
      back={back}
    >
      <Panel>
        <div className="panel-body">
          <Ready from={settings}>
            {(view) => (
              <SettingsForm
                view={view}
                saveLabel={say(text.save)}
                save={async (change) => {
                  settings.set(await api<SettingsView>('PUT', at(`/apps/${id}/settings`), change));
                  notify(say(text.saved));
                }}
              />
            )}
          </Ready>
        </div>
      </Panel>
    </Page>
  );
}
