import {
  api,
  Badge,
  Button,
  Choices,
  Dialog,
  Empty,
  Field,
  Form,
  Link,
  Page,
  Panel,
  Ready,
  Select,
  Switch,
  useApi,
  useDashboard,
  type ApiError,
  type Text,
} from '@commerce/ui';
import { ArrowDown, ArrowUp, Copy, Plus } from 'lucide-react';
import { useState } from 'react';
import { ApiServiceForm } from './ApiServiceForm.js';
import { SettingsForm, type SettingField, type SettingsView } from './SettingsForm.js';
import { FilesMoving, usePlaceName, useStorageState } from './StorageState.js';

const KINDS = ['payment', 'courier', 'messaging', 'storage'] as const;
export type Kind = (typeof KINDS)[number];
/** The kinds a service with an API, or on its own server, can be: not storage, which only the platform offers. */
export type ServiceKind = Exclude<Kind, 'storage'>;

export interface Service {
  id: string;
  kind: Kind;
  app: string | null;
  name: Text;
  summary: Text;
  test: boolean;
  own: boolean;
  /** A developer's service on its own server. */
  remote: { url: string } | null;
  /** A service with an API, connected without code: its steps. */
  recipe: Record<string, unknown> | null;
  enabled: boolean;
  ready: boolean;
  settings: SettingsView;
  /** For a storage: how many of the store's files it keeps. */
  files: number | null;
}

/** What a store can make its own services from. */
interface Template {
  id: string;
  name: Text;
  summary: Text;
  fields: SettingField[];
}

type Name = { en: string; ar: string };

/** A new service's form starts from the defaults its template declares, as a saved one shows them. */
const defaultsOf = (fields: SettingField[]) =>
  Object.fromEntries(fields.flatMap((field) => (field.default === undefined ? [] : [[field.key, field.default]])));
/** In the add form, beside the templates: a service on its own server, connected by its address. */
const ADDRESS = 'address';
/** Beside them: a service with an API, connected without code. */
const API = 'api';

const text = {
  title: { en: 'Services', ar: 'الخدمات' },
  note: {
    en: 'The payment, delivery, message and file storage services this store works with. Their keys are stored encrypted.',
    ar: 'خدمات الدفع والتوصيل والرسائل وتخزين الملفات التي يعمل بها هذا المتجر. تُحفظ مفاتيحها مشفّرة.',
  },
  kind: { en: 'Kind of service', ar: 'نوع الخدمة' },
  payment: { en: 'Payments', ar: 'الدفع' },
  courier: { en: 'Delivery', ar: 'التوصيل' },
  messaging: { en: 'Messages', ar: 'الرسائل' },
  storage: { en: 'Files', ar: 'الملفات' },
  keptIn: { en: 'Where files are kept', ar: 'مكان حفظ الملفات' },
  keptNote: {
    en: 'Pictures and files are kept in {place}. New ones go there, and switching another storage on moves them all.',
    ar: 'تُحفظ الصور والملفات في {place}. تذهب الجديدة إليه، وتشغيل تخزين آخر ينقلها كلها.',
  },
  platformNote: {
    en: 'Pictures and files are kept in the platform’s storage. Add a bucket of your own, such as Cloudflare R2 or AWS S3, to keep them in your own account.',
    ar: 'تُحفظ الصور والملفات في تخزين المنصة. أضف حاوية تخزين خاصة بك، مثل Cloudflare R2 أو AWS S3، لحفظها في حسابك.',
  },
  moveAgain: { en: 'Move again', ar: 'إعادة النقل' },
  movingAgain: { en: 'Moving the files again', ar: 'جارٍ نقل الملفات من جديد' },
  storageOn: { en: 'is on. Files are moving there.', ar: 'يعمل الآن. يجري نقل الملفات إليه.' },
  storageOff: {
    en: 'is off. Files are moving back to the platform’s storage.',
    ar: 'متوقف الآن. يجري نقل الملفات إلى تخزين المنصة.',
  },
  files: { en: 'Files: {count}', ar: 'الملفات: {count}' },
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
  addOwn: { en: 'Add your own', ar: 'إضافة خدمتك' },
  addAndOn: { en: 'Add and switch on', ar: 'إضافة وتشغيل' },
  added: { en: 'added and switched on', ar: 'أُضيفت وتعمل الآن' },
  noneOwn: {
    en: 'Add your own, such as your delivery prices or cash on delivery, or connect a service on its own server.',
    ar: 'أضف خدمتك، مثل أسعار التوصيل أو الدفع عند الاستلام، أو اربط خدمة على خادمها الخاص.',
  },
  yours: { en: 'Yours', ar: 'خاصة بك' },
  startFrom: { en: 'Kind', ar: 'النوع' },
  nameEn: { en: 'Name (English)', ar: 'الاسم (بالإنجليزية)' },
  nameAr: { en: 'Name (Arabic)', ar: 'الاسم (بالعربية)' },
  nameHint: {
    en: 'What staff and customers see.',
    ar: 'ما يراه الفريق والعملاء.',
  },

  remove: { en: 'Remove', ar: 'إزالة' },
  removeNote: {
    en: 'It stops being offered at once, and its settings are deleted.',
    ar: 'يتوقف عرضها فوراً وتُحذف إعداداتها.',
  },
  removed: { en: 'Service removed', ar: 'تمت إزالة الخدمة' },
  byAddress: { en: 'A service on its own server', ar: 'خدمة على خادمها الخاص' },
  byApi: { en: 'A service with an API', ar: 'خدمة لها واجهة برمجية' },
  apiSummary: {
    en: 'Any service that has an API, connected without code: for each step, the request and where the answer is.',
    ar: 'أي خدمة لها واجهة برمجية، تُربط دون برمجة: لكل خطوة الطلب ومكان الرد.',
  },
  addressSummary: {
    en: 'A developer’s service, connected by its address. It says what it is and what to fill in.',
    ar: 'خدمة من مطوّر تُربط بعنوانها، وتُعرّف بنفسها وبما يلزم تعبئته.',
  },
  address: { en: 'Address', ar: 'العنوان' },
  addressHint: {
    en: 'From the service’s developer, starting with https://',
    // The address is kept left to right inside the Arabic.
    ar: 'من مطوّر الخدمة، ويبدأ بـ \u2066https://\u2069',
  },
  connect: { en: 'Connect', ar: 'ربط' },
  keyTitle: { en: 'Signing key', ar: 'مفتاح التوقيع' },
  keyNote: {
    en: 'Give this key to the service’s developer. Every call the platform makes is signed with it, so the service knows it comes from this store. Then use Check connection under Set up.',
    ar: 'أعطِ هذا المفتاح لمطوّر الخدمة. يُوقَّع به كل طلب ترسله المنصة، فتعرف الخدمة أنه من هذا المتجر. ثم استخدم «فحص الاتصال» في الإعداد.',
  },
  keyOnce: {
    en: 'Shown only now. If it is lost, make a new one.',
    ar: 'يظهر الآن فقط. إن فُقد، أنشئ مفتاحاً جديداً.',
  },
  copy: { en: 'Copy', ar: 'نسخ' },
  copied: { en: 'Key copied', ar: 'تم نسخ المفتاح' },
  done: { en: 'Done', ar: 'تم' },
  connection: { en: 'Connection', ar: 'الاتصال' },
  check: { en: 'Check connection', ar: 'فحص الاتصال' },
  works: { en: 'The connection works', ar: 'الاتصال يعمل' },
  newKey: { en: 'Make a new key', ar: 'إنشاء مفتاح جديد' },
  newKeyNote: {
    en: 'The old key stops working at once: the service refuses calls until its developer has the new one.',
    ar: 'يتوقف المفتاح القديم فوراً، فترفض الخدمة الطلبات حتى يحصل مطوّرها على المفتاح الجديد.',
  },
} satisfies Record<string, Text>;

export function Services() {
  const { say, at, query, go, notify, number } = useDashboard();
  const asked = query.get('kind');
  const kind: Kind = KINDS.find((each) => each === asked) ?? 'payment';
  const storage = kind === 'storage';
  const kept = useStorageState(storage);
  const place = usePlaceName();
  const services = useApi<Service[]>(at(`/connectors?kind=${kind}`));
  const templates = useApi<Template[]>(at(`/connectors/templates?kind=${kind}`));
  const [busy, setBusy] = useState(false);
  const [setting, setSetting] = useState<{ service: Service; thenOn: boolean; name: Name }>();
  /** `from` is a template's id, or ADDRESS. */
  const [adding, setAdding] = useState<{ from: string; name: Name; url: string }>();
  const [removing, setRemoving] = useState<Service>();
  const [renewing, setRenewing] = useState<Service>();
  /** A service with an API being changed; `thenOn` switches it on once saved. */
  const [editingApi, setEditingApi] = useState<{ service: Service; thenOn: boolean }>();
  /** A signing key just made: shown once. */
  const [shown, setShown] = useState<{ service: Service; signingKey: string }>();
  const offered = templates.data ?? [];
  const template = offered.find((each) => each.id === adding?.from);
  const setUp = (service: Service, thenOn: boolean) =>
    service.recipe ? setEditingApi({ service, thenOn }) : setSetting({ service, thenOn, name: { ...service.name } });
  const addOwn = (
    <Button
      look="main"
      onClick={() => setAdding({ from: offered[0]?.id ?? ADDRESS, name: { en: '', ar: '' }, url: '' })}
    >
      <Plus aria-hidden size={16} />
      {say(text.addOwn)}
    </Button>
  );

  /** What to add: one of the templates, or a service on its own server. */
  const fromField = (current: { from: string; name: Name; url: string }) => {
    const summary = say(
      offered.find((each) => each.id === current.from)?.summary ??
        (current.from === API ? text.apiSummary : text.addressSummary),
    );
    return (
      <Field label={say(text.startFrom)} hint={summary}>
        {(props) => (
          <Select
            {...props}
            value={current.from}
            onChange={(event) => setAdding({ ...current, from: event.target.value })}
          >
            {offered.map((each) => (
              <option key={each.id} value={each.id}>
                {say(each.name)}
              </option>
            ))}
            {storage ? null : (
              <>
                <option value={API}>{say(text.byApi)}</option>
                <option value={ADDRESS}>{say(text.byAddress)}</option>
              </>
            )}
          </Select>
        )}
      </Field>
    );
  };

  /** Where a service on its own server is, and what can be done about its connection. */
  const connection = (service: Service) => (
    <div className="connection">
      <p className="legend">{say(text.connection)}</p>
      <p className="soft connection-address">
        <span dir="ltr">{service.remote?.url}</span>
      </p>
      <div className="connection-actions">
        <Button disabled={busy} onClick={() => void check(service)}>
          {say(text.check)}
        </Button>
        <Button
          look="quiet"
          onClick={() => {
            setSetting(undefined);
            setRenewing(service);
          }}
        >
          {say(text.newKey)}
        </Button>
      </div>
    </div>
  );

  /** The name of a service the store makes, in both languages. */
  const nameFields = (name: Name, onChange: (name: Name) => void, errors: Record<string, string>) => (
    <>
      <Field label={say(text.nameEn)} hint={say(text.nameHint)} error={errors['name.en'] ?? errors['name']}>
        {(props) => (
          <input
            {...props}
            dir="ltr"
            maxLength={60}
            value={name.en}
            onChange={(event) => onChange({ ...name, en: event.target.value })}
          />
        )}
      </Field>
      <Field label={say(text.nameAr)} error={errors['name.ar']}>
        {(props) => (
          <input
            {...props}
            dir="rtl"
            lang="ar"
            maxLength={60}
            value={name.ar}
            onChange={(event) => onChange({ ...name, ar: event.target.value })}
          />
        )}
      </Field>
    </>
  );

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
  /** What to say once a service is switched: a storage also moves the files. */
  const switched = (service: Service, on: boolean) =>
    `${say(service.name)} ${say(service.kind === 'storage' ? (on ? text.storageOn : text.storageOff) : on ? text.on : text.off)}`;
  const reloadAll = () => {
    services.reload();
    if (storage) kept.reload();
  };
  const switchTo = (service: Service, on: boolean) =>
    run(async () => {
      await api('PUT', at(`/connectors/${service.id}`), { enabled: on });
      notify(switched(service, on));
      reloadAll();
    });
  const moveAgain = () =>
    run(async () => {
      kept.set(await api('POST', at('/storage/move')));
      notify(say(text.movingAgain));
    });
  const check = (service: Service) =>
    run(async () => {
      await api('POST', at(`/connectors/${service.id}/check`));
      notify(say(text.works));
      services.reload();
    });
  const copy = (key: string) =>
    void navigator.clipboard.writeText(key).then(
      () => notify(say(text.copied)),
      () => undefined,
    );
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
        {service.test || service.own || !service.ready ? (
          <p className="badges">
            {service.own ? <Badge>{say(text.yours)}</Badge> : null}
            {service.files ? <Badge>{say(text.files).replace('{count}', number(service.files))}</Badge> : null}
            {service.remote ? <Badge>{new URL(service.remote.url).host}</Badge> : null}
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
        {service.settings.fields.length > 0 || service.remote || service.recipe ? (
          <Button look="quiet" onClick={() => setUp(service, false)}>
            {say(text.setUp)}
          </Button>
        ) : null}
        {service.own ? (
          <Button look="quiet" onClick={() => setRemoving(service)}>
            {say(text.remove)}
          </Button>
        ) : null}
      </div>
      <Switch
        label={say(service.name)}
        on={service.enabled}
        disabled={busy}
        onChange={(on) => (on && !service.ready ? setUp(service, true) : void switchTo(service, on))}
      />
    </li>
  );

  return (
    <Page title={say(text.title)} note={say(text.note)} actions={addOwn}>
      <div className="stack">
        <Choices
          label={say(text.kind)}
          value={kind}
          options={KINDS.map((each) => ({ value: each, label: say(text[each]) }))}
          onChange={(next) => go(`/services?kind=${next}`, { replace: true })}
        />
        {storage && kept.data ? (
          <Panel title={say(text.keptIn)}>
            <div className="panel-body files-kept">
              <p className="soft">
                {kept.data.storage ? say(text.keptNote).replace('{place}', place(kept.data)) : say(text.platformNote)}
              </p>
              <FilesMoving
                state={kept.data}
                action={
                  <Button look="quiet" disabled={busy} onClick={() => void moveAgain()}>
                    {say(text.moveAgain)}
                  </Button>
                }
              />
            </div>
          </Panel>
        ) : null}
        <Ready from={services}>
          {(list) => {
            const inUse = list.filter((service) => service.enabled);
            const rest = list.filter((service) => !service.enabled);
            if (list.length === 0) {
              // The platform's storage needs no panel of its own: the one above says where files are.
              if (storage) return null;
              return (
                <Panel>
                  <Empty
                    title={say(text.none)}
                    action={
                      <>
                        {addOwn}
                        <Link to="/apps" className="button button-plain">
                          {say(text.apps)}
                        </Link>
                      </>
                    }
                  >
                    {say(text.noneOwn)}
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
            {...(setting.service.own
              ? {
                  extra: (errors) => (
                    <>
                      {nameFields(setting.name, (name) => setSetting({ ...setting, name }), errors)}
                      {setting.service.remote ? connection(setting.service) : null}
                    </>
                  ),
                }
              : {})}
            save={async (change) => {
              const { service, thenOn, name } = setting;
              if (service.own && (name.en !== service.name.en || name.ar !== service.name.ar)) {
                await api('PUT', at(`/connectors/${service.id}`), { name });
              }
              await api('PUT', at(`/connectors/${service.id}/settings`), change);
              if (thenOn) await api('PUT', at(`/connectors/${service.id}`), { enabled: true });
              notify(thenOn ? switched(service, true) : say(text.saved));
              setSetting(undefined);
              reloadAll();
            }}
          />
        </Dialog>
      ) : null}
      {adding && template ? (
        <Dialog title={say(text.addOwn)} onClose={() => setAdding(undefined)}>
          <SettingsForm
            // A new form for each template: what was typed for another does not carry over.
            key={template.id}
            view={{ fields: template.fields, values: defaultsOf(template.fields), secrets: {} }}
            saveLabel={say(text.addAndOn)}
            onCancel={() => setAdding(undefined)}
            extra={(errors) => (
              <>
                {fromField(adding)}
                {nameFields(adding.name, (name) => setAdding({ ...adding, name }), errors)}
              </>
            )}
            save={async (change) => {
              const made = await api<Service>('POST', at('/connectors'), {
                template: template.id,
                name: adding.name,
                settings: change,
              });
              await api('PUT', at(`/connectors/${made.id}`), { enabled: true });
              notify(made.kind === 'storage' ? switched(made, true) : `${say(made.name)} ${say(text.added)}`);
              setAdding(undefined);
              reloadAll();
            }}
          />
        </Dialog>
      ) : null}
      {adding?.from === API && kind !== 'storage' ? (
        <Dialog title={say(text.addOwn)} onClose={() => setAdding(undefined)}>
          <ApiServiceForm
            kind={kind}
            picker={fromField(adding)}
            onCancel={() => setAdding(undefined)}
            onSaved={async (made) => {
              await api('PUT', at(`/connectors/${made.id}`), { enabled: true });
              notify(`${say(made.name)} ${say(text.added)}`);
              setAdding(undefined);
              services.reload();
            }}
          />
        </Dialog>
      ) : null}
      {editingApi && kind !== 'storage' ? (
        <Dialog title={`${say(text.setUp)}: ${say(editingApi.service.name)}`} onClose={() => setEditingApi(undefined)}>
          <ApiServiceForm
            kind={kind}
            service={editingApi.service}
            onCancel={() => setEditingApi(undefined)}
            onSaved={async (saved) => {
              if (editingApi.thenOn) await api('PUT', at(`/connectors/${saved.id}`), { enabled: true });
              notify(editingApi.thenOn ? `${say(saved.name)} ${say(text.on)}` : say(text.saved));
              setEditingApi(undefined);
              services.reload();
            }}
          />
        </Dialog>
      ) : null}
      {adding?.from === ADDRESS ? (
        <Dialog title={say(text.addOwn)} onClose={() => setAdding(undefined)}>
          <Form
            key={ADDRESS}
            saveLabel={say(text.connect)}
            onCancel={() => setAdding(undefined)}
            save={async () => {
              const made = await api<{ service: Service; signingKey: string }>('POST', at('/connectors/remote'), {
                kind,
                url: adding.url,
              });
              setAdding(undefined);
              setShown(made);
              services.reload();
            }}
          >
            {(errors) => (
              <>
                {fromField(adding)}
                <Field label={say(text.address)} hint={say(text.addressHint)} error={errors['url']}>
                  {(props) => (
                    <input
                      {...props}
                      type="url"
                      inputMode="url"
                      dir="ltr"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="https://"
                      maxLength={500}
                      value={adding.url}
                      onChange={(event) => setAdding({ ...adding, url: event.target.value })}
                    />
                  )}
                </Field>
              </>
            )}
          </Form>
        </Dialog>
      ) : null}
      {shown ? (
        <Dialog title={`${say(text.keyTitle)}: ${say(shown.service.name)}`} onClose={() => setShown(undefined)}>
          <div className="form">
            <p>{say(text.keyNote)}</p>
            <Field label={say(text.keyTitle)} hint={say(text.keyOnce)}>
              {(props) => (
                <div className="key-field">
                  <input
                    {...props}
                    readOnly
                    dir="ltr"
                    value={shown.signingKey}
                    onFocus={(event) => event.target.select()}
                  />
                  <Button onClick={() => copy(shown.signingKey)}>
                    <Copy aria-hidden size={16} />
                    {say(text.copy)}
                  </Button>
                </div>
              )}
            </Field>
            <footer className="form-foot">
              <Button look="main" onClick={() => setShown(undefined)}>
                {say(text.done)}
              </Button>
            </footer>
          </div>
        </Dialog>
      ) : null}
      {renewing ? (
        <Dialog title={`${say(text.newKey)}: ${say(renewing.name)}`} onClose={() => setRenewing(undefined)}>
          <Form
            look="danger"
            saveLabel={say(text.newKey)}
            onCancel={() => setRenewing(undefined)}
            save={async () => {
              const { signingKey } = await api<{ signingKey: string }>('POST', at(`/connectors/${renewing.id}/key`));
              setRenewing(undefined);
              setShown({ service: renewing, signingKey });
            }}
          >
            {() => <p>{say(text.newKeyNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
      {removing ? (
        <Dialog title={`${say(text.remove)}: ${say(removing.name)}`} onClose={() => setRemoving(undefined)}>
          <Form
            look="danger"
            saveLabel={say(text.remove)}
            onCancel={() => setRemoving(undefined)}
            save={async () => {
              await api('DELETE', at(`/connectors/${removing.id}`));
              notify(say(text.removed));
              setRemoving(undefined);
              reloadAll();
            }}
          >
            {() => <p>{say(text.removeNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}
