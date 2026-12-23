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
  useApi,
  useDashboard,
  type Text,
  type Tone,
} from '@commerce/ui';
import { Copy, Plus } from 'lucide-react';
import { useState } from 'react';
import { builtInRoles } from '../text.js';
import { Calls } from './AgentCalls.js';
import { Requests } from './AgentRequests.js';
import { ConnectAgent, isAgent } from './ConnectAgent.js';

type State = 'active' | 'expired' | 'cancelled';
interface Key {
  id: string;
  name: string;
  roleName: string;
  madeBy: string;
  /** An app that signed in for this key, such as Claude or ChatGPT. */
  appName: string | null;
  state: State;
  expiresAt: string;
  cancelledAt: string | null;
  lastUsedAt: string | null;
  callsToday: number;
  withoutApproval: string[];
  callsPerHour: number;
}
interface Role {
  id: string;
  name: string;
  builtIn: boolean;
  mayGive: boolean;
}
interface Agents {
  address: string;
  keys: Key[];
  roles: Role[];
}

const DAYS = [7, 30, 90, 365] as const;
const SKIPPABLE = ['money', 'final'] as const;
type View = 'waiting' | 'past' | 'keys' | 'calls';

const text = {
  title: { en: 'Agents', ar: 'الوكلاء' },
  note: {
    en: 'Keys that let an AI agent, such as Claude or ChatGPT, work in this store with one of its roles.',
    ar: 'مفاتيح تتيح لوكيل ذكاء اصطناعي، مثل Claude أو ChatGPT، العمل في هذا المتجر بأحد أدواره.',
  },
  make: { en: 'Make a key', ar: 'إنشاء مفتاح' },
  where: { en: 'Connect an agent', ar: 'ربط وكيل' },
  address: { en: 'MCP address', ar: 'عنوان MCP' },
  addressHint: {
    en: 'Give an agent this address and one of the keys below. Claude and ChatGPT need only the address: they send you here to sign in and allow them.',
    ar: 'أعطِ الوكيل هذا العنوان وأحد المفاتيح أدناه. يحتاج Claude وChatGPT إلى العنوان فقط: يرسلانك إلى هنا لتسجيل الدخول والسماح لهما.',
  },
  copy: { en: 'Copy', ar: 'نسخ' },
  copied: { en: 'Copied', ar: 'تم النسخ' },
  keys: { en: 'Keys', ar: 'المفاتيح' },
  none: { en: 'No keys yet', ar: 'لا توجد مفاتيح بعد' },
  noneNote: {
    en: 'Make one for each agent, so its work shows under its own name.',
    ar: 'أنشئ مفتاحاً لكل وكيل، ليظهر عمله باسمه.',
  },
  rules: {
    en: 'An agent can read and change what its role allows. Moving money and anything that cannot be undone wait for a person’s approval. Giving access always needs a person.',
    ar: 'يستطيع الوكيل قراءة وتعديل ما يسمح به دوره. أما تحريك المال وما لا يمكن التراجع عنه فينتظر موافقة شخص، ومنح الصلاحيات يحتاج دائماً إلى شخص.',
  },
  views: { en: 'Show', ar: 'عرض' },
  waiting: { en: 'Waiting', ar: 'بانتظار الموافقة' },
  past: { en: 'Decided', ar: 'تم البت فيها' },
  // The list of every call agents made: the name `calls` is the hourly limit's.
  callsView: { en: 'Calls', ar: 'الطلبات' },
  callsToday: { en: 'calls in 24 hours', ar: 'طلب خلال 24 ساعة' },
  noCallsToday: { en: 'No calls in 24 hours', ar: 'لا طلبات خلال 24 ساعة' },
  perHour: { en: 'calls an hour', ar: 'طلب في الساعة' },
  calls: { en: 'Calls an hour', ar: 'الطلبات في الساعة' },
  callsHint: {
    en: 'Past this, the key is refused until the next hour. From 10 to 10,000.',
    ar: 'بعد هذا العدد يُرفض المفتاح حتى الساعة التالية. من 10 إلى 10,000.',
  },
  alone: { en: 'Without asking a person', ar: 'دون سؤال شخص' },
  aloneHint: {
    en: 'Off unless you choose: the agent then does these at once, with no approval.',
    ar: 'متوقف ما لم تختره: عندها ينفّذ الوكيل هذه فوراً دون موافقة.',
  },
  money: { en: 'Move money', ar: 'تحريك المال' },
  final: { en: 'Do what cannot be undone', ar: 'تنفيذ ما لا يمكن التراجع عنه' },
  skipsMoney: { en: 'Moves money without asking', ar: 'يحرّك المال دون سؤال' },
  skipsFinal: { en: 'Cannot-undo without asking', ar: 'ينفّذ ما لا يُتراجع عنه دون سؤال' },
  active: { en: 'Working', ar: 'يعمل' },
  expired: { en: 'Ended', ar: 'انتهى' },
  cancelled: { en: 'Stopped', ar: 'متوقف' },
  ends: { en: 'Ends', ar: 'ينتهي في' },
  ended: { en: 'Ended', ar: 'انتهى في' },
  stopped: { en: 'Stopped', ar: 'أُوقف في' },
  used: { en: 'Last used', ar: 'آخر استخدام' },
  neverUsed: { en: 'Not used yet', ar: 'لم يُستخدم بعد' },
  madeBy: { en: 'Made by', ar: 'أنشأه' },
  allowedBy: { en: 'allowed by', ar: 'بموافقة' },
  signedIn: { en: 'Signed in from', ar: 'دخل من' },
  cancel: { en: 'Stop key', ar: 'إيقاف المفتاح' },
  cancelNote: {
    en: 'stops working at once, for good. Its past activity stays.',
    ar: 'يتوقف عن العمل فوراً وبشكل نهائي، ويبقى سجل نشاطه.',
  },
  cancelledDone: { en: 'Key stopped', ar: 'تم إيقاف المفتاح' },
  name: { en: 'Name', ar: 'الاسم' },
  nameHint: {
    en: 'Shown in Activity next to everything the agent does, such as “Claude, stock”.',
    ar: 'يظهر في سجل النشاط بجانب كل ما يفعله الوكيل، مثل «Claude، المخزون».',
  },
  role: { en: 'Role', ar: 'الدور' },
  roleHint: {
    en: 'What the agent may do. You can only give a role that allows no more than your own.',
    ar: 'ما يُسمح للوكيل به. يمكنك منح دور لا تتجاوز صلاحياته صلاحياتك فقط.',
  },
  lasts: { en: 'Works for', ar: 'مدة العمل' },
  lastsHint: { en: 'After this the key stops. Make a new one then.', ar: 'بعدها يتوقف المفتاح، فأنشئ مفتاحاً جديداً.' },
  key: { en: 'The key', ar: 'المفتاح' },
  keyOnce: {
    en: 'Copy it now: it is shown only this once, and cannot be found again.',
    ar: 'انسخه الآن: يظهر هذه المرة فقط، ولا يمكن العثور عليه لاحقاً.',
  },
  keyNote: {
    en: 'Give the agent this key with the MCP address. Keep it like a password: anyone with it can act as this agent.',
    ar: 'أعطِ الوكيل هذا المفتاح مع عنوان MCP. احفظه ككلمة مرور: من يملكه يستطيع العمل بصفة هذا الوكيل.',
  },
  done: { en: 'Done', ar: 'تم' },
} satisfies Record<string, Text>;

const days: Record<(typeof DAYS)[number], Text> = {
  7: { en: '7 days', ar: '7 أيام' },
  30: { en: '30 days', ar: '30 يوماً' },
  90: { en: '90 days', ar: '90 يوماً' },
  365: { en: '1 year', ar: 'سنة واحدة' },
};
const tones: Record<State, Tone> = { active: 'good', expired: 'neutral', cancelled: 'neutral' };

/** Agents' keys, and what agents asked to do that waits for a person. Each part shows to whoever may use it. */
export function Agents() {
  const { say, can, query, go } = useDashboard();
  const views: View[] = [
    ...(can('agents.approve') ? (['waiting', 'past'] as const) : []),
    ...(can('agents.edit') ? (['keys', 'calls'] as const) : []),
  ];
  const asked = query.get('show') as View | null;
  const view = asked && views.includes(asked) ? asked : views[0]!;
  const [making, setMaking] = useState(false);
  return (
    <Page
      title={say(text.title)}
      note={say(text.note)}
      actions={
        can('agents.edit') ? (
          <Button
            look="main"
            onClick={() => {
              if (view !== 'keys') go('/agents?show=keys', { replace: true });
              setMaking(true);
            }}
          >
            <Plus aria-hidden size={16} />
            {say(text.make)}
          </Button>
        ) : undefined
      }
    >
      <div className="stack">
        {views.length > 1 ? (
          <Choices
            label={say(text.views)}
            value={view}
            options={views.map((each) => ({ value: each, label: say(text[each === 'calls' ? 'callsView' : each]) }))}
            onChange={(next) => go(`/agents?show=${next}`, { replace: true })}
          />
        ) : null}
        {view === 'keys' ? (
          <Keys making={making} onDone={() => setMaking(false)} />
        ) : view === 'calls' ? (
          <Calls />
        ) : (
          <Requests key={view} show={view} />
        )}
      </div>
    </Page>
  );
}

function Keys({ making, onDone }: { making: boolean; onDone: () => void }) {
  const { say, at, date, time, number, notify, can, query, go } = useDashboard();
  const agents = useApi<Agents>(at('/agents'));
  const asked = query.get('connect');
  const agent = isAgent(asked) ? asked : 'claude-ai';
  const showAgent = (next: string) => go(`/agents?show=keys&connect=${next}`, { replace: true });
  const [made, setMade] = useState<string>();
  const [cancelling, setCancelling] = useState<Key>();
  const roleName = (name: string) => (builtInRoles[name] ? say(builtInRoles[name]) : name);
  const copy = (value: string) =>
    void navigator.clipboard.writeText(value).then(
      () => notify(say(text.copied)),
      () => undefined,
    );

  const copyField = (label: string, value: string, hint: string) => (
    <Field label={label} hint={hint}>
      {(props) => (
        <div className="key-field">
          <input {...props} readOnly dir="ltr" value={value} onFocus={(event) => event.target.select()} />
          <Button onClick={() => copy(value)}>
            <Copy aria-hidden size={16} />
            {say(text.copy)}
          </Button>
        </div>
      )}
    </Field>
  );

  return (
    <>
      <Ready from={agents}>
        {({ address, keys }) => (
          <>
            <Panel title={say(text.where)}>
              <div className="panel-body stack">
                {copyField(say(text.address), address, say(text.addressHint))}
                <ConnectAgent address={address} agent={agent} onAgent={showAgent} />
              </div>
            </Panel>
            <Panel title={say(text.keys)}>
              {keys.length === 0 ? (
                <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
              ) : (
                <ul className="rows">
                  {keys.map((key) => (
                    <li key={key.id}>
                      <div>
                        <strong>{key.name}</strong>
                        <p className="soft">
                          {roleName(key.roleName)} ·{' '}
                          {key.appName ? (
                            <>
                              {say(text.signedIn)} <bdi>{key.appName}</bdi>, {say(text.allowedBy)}{' '}
                              <bdi>{key.madeBy}</bdi>
                            </>
                          ) : (
                            <>
                              {say(text.madeBy)} <bdi>{key.madeBy}</bdi>
                            </>
                          )}
                        </p>
                        <p className="soft">
                          {key.cancelledAt
                            ? `${say(text.stopped)} ${date(key.cancelledAt)}`
                            : `${say(key.state === 'active' ? text.ends : text.ended)} ${date(key.expiresAt)}`}{' '}
                          · {key.lastUsedAt ? `${say(text.used)} ${time(key.lastUsedAt)}` : say(text.neverUsed)} ·{' '}
                          {number(key.callsPerHour)} {say(text.perHour)}
                        </p>
                        <p className="soft">
                          {key.callsToday > 0 ? (
                            <Link to={`/agents?show=calls&key=${key.id}`}>
                              {number(key.callsToday)} {say(text.callsToday)}
                            </Link>
                          ) : (
                            say(text.noCallsToday)
                          )}
                        </p>
                        {key.withoutApproval.length > 0 ? (
                          <div className="badges">
                            {key.withoutApproval.includes('money') ? (
                              <Badge tone="waiting">{say(text.skipsMoney)}</Badge>
                            ) : null}
                            {key.withoutApproval.includes('final') ? (
                              <Badge tone="waiting">{say(text.skipsFinal)}</Badge>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <Badge tone={tones[key.state]}>{say(text[key.state])}</Badge>
                      {key.state === 'active' ? (
                        <div className="rows-actions">
                          <Button look="quiet" onClick={() => setCancelling(key)}>
                            {say(text.cancel)}
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </Ready>

      {making && agents.data ? (
        <MakeKey
          roles={agents.data.roles}
          roleName={roleName}
          mayLetSkip={can('agents.approve')}
          onClose={onDone}
          onMade={(key) => {
            onDone();
            setMade(key);
            agents.reload();
          }}
        />
      ) : null}
      {made && agents.data ? (
        <Dialog title={say(text.key)} onClose={() => setMade(undefined)}>
          <div className="form">
            <p>{say(text.keyNote)}</p>
            {copyField(say(text.key), made, say(text.keyOnce))}
            {copyField(say(text.address), agents.data.address, say(text.addressHint))}
            <ConnectAgent address={agents.data.address} agent={agent} onAgent={showAgent} agentKey={made} />
            <footer className="form-foot">
              <Button look="main" onClick={() => setMade(undefined)}>
                {say(text.done)}
              </Button>
            </footer>
          </div>
        </Dialog>
      ) : null}
      {cancelling ? (
        <Dialog title={`${say(text.cancel)}: ${cancelling.name}`} onClose={() => setCancelling(undefined)}>
          <Form
            look="danger"
            saveLabel={say(text.cancel)}
            onCancel={() => setCancelling(undefined)}
            save={async () => {
              await api('DELETE', at(`/agents/${cancelling.id}`));
              setCancelling(undefined);
              notify(say(text.cancelledDone));
              agents.reload();
            }}
          >
            {() => (
              <p>
                <bdi>{cancelling.name}</bdi> {say(text.cancelNote)}
              </p>
            )}
          </Form>
        </Dialog>
      ) : null}
    </>
  );
}

function MakeKey({
  roles,
  roleName,
  mayLetSkip,
  onClose,
  onMade,
}: {
  roles: Role[];
  roleName: (name: string) => string;
  mayLetSkip: boolean;
  onClose: () => void;
  onMade: (key: string) => void;
}) {
  const { say, at } = useDashboard();
  const given = roles.filter((role) => role.mayGive);
  const [input, setInput] = useState({
    name: '',
    roleId: (given.find((role) => role.name === 'Viewer') ?? given[0])?.id ?? '',
    days: 30 as (typeof DAYS)[number],
    callsPerHour: '600',
    withoutApproval: [] as (typeof SKIPPABLE)[number][],
  });
  return (
    <Dialog title={say(text.make)} onClose={onClose}>
      <Form
        saveLabel={say(text.make)}
        onCancel={onClose}
        save={async () =>
          onMade(
            (
              await api<{ key: string }>('POST', at('/agents'), {
                ...input,
                callsPerHour: Number(input.callsPerHour),
              })
            ).key,
          )
        }
      >
        {(errors) => (
          <>
            <p className="soft">{say(text.rules)}</p>
            <Field label={say(text.name)} hint={say(text.nameHint)} error={errors['name']}>
              {(props) => (
                <input
                  {...props}
                  maxLength={60}
                  value={input.name}
                  onChange={(event) => setInput({ ...input, name: event.target.value })}
                />
              )}
            </Field>
            <Field label={say(text.role)} hint={say(text.roleHint)} error={errors['roleId']}>
              {(props) => (
                <Select
                  {...props}
                  value={input.roleId}
                  onChange={(event) => setInput({ ...input, roleId: event.target.value })}
                >
                  {roles.map((role) => (
                    <option key={role.id} value={role.id} disabled={!role.mayGive}>
                      {role.builtIn ? roleName(role.name) : role.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={say(text.lasts)} hint={say(text.lastsHint)} error={errors['days']}>
              {(props) => (
                <Select
                  {...props}
                  value={String(input.days)}
                  onChange={(event) =>
                    setInput({ ...input, days: Number(event.target.value) as (typeof DAYS)[number] })
                  }
                >
                  {DAYS.map((count) => (
                    <option key={count} value={count}>
                      {say(days[count])}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={say(text.calls)} hint={say(text.callsHint)} error={errors['callsPerHour']}>
              {(props) => (
                <input
                  {...props}
                  type="number"
                  inputMode="numeric"
                  min={10}
                  max={10000}
                  step={10}
                  value={input.callsPerHour}
                  onChange={(event) => setInput({ ...input, callsPerHour: event.target.value })}
                />
              )}
            </Field>
            {mayLetSkip ? (
              <fieldset className="plain">
                <legend className="legend">{say(text.alone)}</legend>
                <p className="soft">{say(text.aloneHint)}</p>
                {SKIPPABLE.map((risk) => (
                  <label key={risk} className="check">
                    <input
                      type="checkbox"
                      checked={input.withoutApproval.includes(risk)}
                      onChange={(event) =>
                        setInput({
                          ...input,
                          withoutApproval: event.target.checked
                            ? [...input.withoutApproval, risk]
                            : input.withoutApproval.filter((each) => each !== risk),
                        })
                      }
                    />
                    {say(text[risk])}
                  </label>
                ))}
              </fieldset>
            ) : null}
          </>
        )}
      </Form>
    </Dialog>
  );
}
