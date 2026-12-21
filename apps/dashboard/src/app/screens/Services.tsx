import {
  api,
  Badge,
  Button,
  Choices,
  Dialog,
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
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { SettingsForm, type SettingsView } from './SettingsForm.js';

const KINDS = ['payment', 'courier', 'messaging'] as const;
type Kind = (typeof KINDS)[number];

interface Service {
  id: string;
  kind: Kind;
  app: string;
  name: Text;
  summary: Text;
  test: boolean;
  enabled: boolean;
  ready: boolean;
  settings: SettingsView;
}

const text = {
  title: { en: 'Services', ar: 'الخدمات' },
  note: {
    en: 'The payment, delivery and message services this store works with. Their keys are stored encrypted.',
    ar: 'خدمات الدفع والتوصيل والرسائل التي يعمل بها هذا المتجر. تُحفظ مفاتيحها مشفّرة.',
  },
  kind: { en: 'Kind of service', ar: 'نوع الخدمة' },
  payment: { en: 'Payments', ar: 'الدفع' },
  courier: { en: 'Delivery', ar: 'التوصيل' },
  messaging: { en: 'Messages', ar: 'الرسائل' },
  inUse: { en: 'In use', ar: 'قيد الاستخدام' },
  inUseNote: {
    en: 'The first one that suits is used first, then the next.',
    ar: 'تُستخدم أول خدمة مناسبة أولاً، ثم التي تليها.',
  },
  available: { en: 'Available', ar: 'متاحة' },
  none: { en: 'No service of this kind is installed', ar: 'لا توجد خدمة من هذا النوع' },
  noneNote: { en: 'Switch on an app that brings one.', ar: 'شغّل تطبيقاً يوفّر خدمة منها.' },
  apps: { en: 'Go to Apps', ar: 'الانتقال إلى التطبيقات' },
  test: { en: 'Test', ar: 'تجريبية' },
  needsSetup: { en: 'Needs setting up', ar: 'تحتاج إلى إعداد' },
  setUp: { en: 'Set up', ar: 'إعداد' },
  save: { en: 'Save', ar: 'حفظ' },
  saveAndOn: { en: 'Save and switch on', ar: 'حفظ وتشغيل' },
  saved: { en: 'Settings saved', ar: 'تم حفظ الإعدادات' },
  on: { en: 'is on', ar: 'تعمل الآن' },
  off: { en: 'is off', ar: 'متوقفة الآن' },
  up: { en: 'Move up', ar: 'نقل للأعلى' },
  down: { en: 'Move down', ar: 'نقل للأسفل' },
} satisfies Record<string, Text>;

export function Services() {
  const { say, at, query, go, notify } = useDashboard();
  const asked = query.get('kind');
  const kind: Kind = KINDS.find((each) => each === asked) ?? 'payment';
  const services = useApi<Service[]>(at(`/connectors?kind=${kind}`));
  const [busy, setBusy] = useState(false);
  const [setting, setSetting] = useState<{ service: Service; thenOn: boolean }>();

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notify((error as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const switchTo = (service: Service, on: boolean) =>
    run(async () => {
      await api('PUT', at(`/connectors/${service.id}`), { enabled: on });
      notify(`${say(service.name)} ${say(on ? text.on : text.off)}`);
      services.reload();
    });
  const move = (list: Service[], from: number, to: number) =>
    run(async () => {
      const ids = list.map((service) => service.id);
      [ids[from], ids[to]] = [ids[to]!, ids[from]!];
      services.set(await api<Service[]>('PUT', at('/connectors'), { kind, ids }));
    });

  const row = (service: Service, place?: { index: number; of: Service[] }) => (
    <li key={service.id}>
      <div>
        <strong>{say(service.name)}</strong>
        <p className="soft">{say(service.summary)}</p>
        {service.test || !service.ready ? (
          <p className="badges">
            {service.test ? <Badge>{say(text.test)}</Badge> : null}
            {service.ready ? null : <Badge tone="waiting">{say(text.needsSetup)}</Badge>}
          </p>
        ) : null}
      </div>
      <div className="rows-actions">
        {place && place.of.length > 1 ? (
          <>
            <Button
              look="quiet"
              aria-label={`${say(text.up)}: ${say(service.name)}`}
              title={say(text.up)}
              disabled={busy || place.index === 0}
              onClick={() => void move(place.of, place.index, place.index - 1)}
            >
              <ArrowUp aria-hidden size={16} />
            </Button>
            <Button
              look="quiet"
              aria-label={`${say(text.down)}: ${say(service.name)}`}
              title={say(text.down)}
              disabled={busy || place.index === place.of.length - 1}
              onClick={() => void move(place.of, place.index, place.index + 1)}
            >
              <ArrowDown aria-hidden size={16} />
            </Button>
          </>
        ) : null}
        {service.settings.fields.length > 0 ? (
          <Button look="quiet" onClick={() => setSetting({ service, thenOn: false })}>
            {say(text.setUp)}
          </Button>
        ) : null}
      </div>
      <Switch
        label={say(service.name)}
        on={service.enabled}
        disabled={busy}
        onChange={(on) => (on && !service.ready ? setSetting({ service, thenOn: true }) : void switchTo(service, on))}
      />
    </li>
  );

  return (
    <Page title={say(text.title)} note={say(text.note)}>
      <div className="stack">
        <Choices
          label={say(text.kind)}
          value={kind}
          options={KINDS.map((each) => ({ value: each, label: say(text[each]) }))}
          onChange={(next) => go(`/services?kind=${next}`, { replace: true })}
        />
        <Ready from={services}>
          {(list) => {
            const inUse = list.filter((service) => service.enabled);
            const rest = list.filter((service) => !service.enabled);
            if (list.length === 0) {
              return (
                <Panel>
                  <Empty
                    title={say(text.none)}
                    action={
                      <Link to="/apps" className="button button-plain">
                        {say(text.apps)}
                      </Link>
                    }
                  >
                    {say(text.noneNote)}
                  </Empty>
                </Panel>
              );
            }
            return (
              <>
                {inUse.length > 0 ? (
                  <Panel title={say(text.inUse)}>
                    <ul className="rows">
                      {inUse.length > 1 ? (
                        <li>
                          <p className="soft">{say(text.inUseNote)}</p>
                        </li>
                      ) : null}
                      {inUse.map((service, index) => row(service, { index, of: inUse }))}
                    </ul>
                  </Panel>
                ) : null}
                {rest.length > 0 ? (
                  <Panel title={say(text.available)}>
                    <ul className="rows">{rest.map((service) => row(service))}</ul>
                  </Panel>
                ) : null}
              </>
            );
          }}
        </Ready>
      </div>
      {setting ? (
        <Dialog title={`${say(text.setUp)}: ${say(setting.service.name)}`} onClose={() => setSetting(undefined)}>
          <SettingsForm
            view={setting.service.settings}
            saveLabel={say(setting.thenOn ? text.saveAndOn : text.save)}
            onCancel={() => setSetting(undefined)}
            save={async (change) => {
              const { service, thenOn } = setting;
              await api('PUT', at(`/connectors/${service.id}/settings`), change);
              if (thenOn) await api('PUT', at(`/connectors/${service.id}`), { enabled: true });
              notify(thenOn ? `${say(service.name)} ${say(text.on)}` : say(text.saved));
              setSetting(undefined);
              services.reload();
            }}
          />
        </Dialog>
      ) : null}
    </Page>
  );
}
