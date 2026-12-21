import { api, Badge, Page, Panel, Ready, Switch, useApi, useDashboard, type ApiError, type Text } from '@commerce/ui';
import { useState } from 'react';
import { areas } from '../text.js';

interface Installed {
  id: string;
  name: Text;
  summary: Text;
  area: string;
  requires: string[];
  enabled: boolean;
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
} satisfies Record<string, Text>;

export function Apps() {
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
