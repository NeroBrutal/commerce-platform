import {
  api,
  builtInRoles,
  Field,
  Form,
  Page,
  Panel,
  Ready,
  Select,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';

/** What the app sent to sign in, passed on to the API as it came. */
const PASSED = [
  'client_id',
  'redirect_uri',
  'response_type',
  'code_challenge',
  'code_challenge_method',
  'resource',
  'state',
  'scope',
] as const;

interface Asking {
  app: { name: string; id: string; described: boolean; returnsTo: string };
  mayAllow: boolean;
  roles: { id: string; name: string }[];
  days: number[];
  defaultDays: number;
}

const text = {
  title: { en: 'Connect an app', ar: 'ربط تطبيق' },
  note: {
    en: 'An app is asking to work in this store as an agent. Nothing happens until you allow it.',
    ar: 'يطلب تطبيق العمل في هذا المتجر كوكيل. لا يحدث شيء حتى تسمح له.',
  },
  wants: { en: 'wants to work in', ar: 'يريد العمل في' },
  returnsTo: { en: 'Sends you back to', ar: 'يعيدك إلى' },
  thisComputer: {
    en: 'This is an app on this computer. Allow it only if you started connecting it here.',
    ar: 'هذا تطبيق على هذا الجهاز. اسمح له فقط إن بدأت ربطه هنا.',
  },
  named: { en: 'Its name', ar: 'اسمه' },
  registered: {
    en: 'Given by the app when it registered itself. Nobody has checked it.',
    ar: 'أعطاه التطبيق لنفسه عند تسجيله. لم يتحقق منه أحد.',
  },
  describedAt: { en: 'From its own description at', ar: 'من وصفه الخاص في' },
  rules: {
    en: 'It will be an agent with the role you choose: it reads and changes what that role allows. Moving money and anything that cannot be undone wait for a person’s approval. You can stop it at any time under Agents.',
    ar: 'سيكون وكيلاً بالدور الذي تختاره: يقرأ ويعدّل ما يسمح به هذا الدور. أما تحريك المال وما لا يمكن التراجع عنه فينتظر موافقة شخص. يمكنك إيقافه في أي وقت من صفحة الوكلاء.',
  },
  role: { en: 'Role', ar: 'الدور' },
  roleHint: {
    en: 'What the app may do. You can only give a role that allows no more than your own.',
    ar: 'ما يُسمح للتطبيق به. يمكنك منح دور لا تتجاوز صلاحياته صلاحياتك فقط.',
  },
  lasts: { en: 'Works for', ar: 'مدة العمل' },
  lastsHint: {
    en: 'After this the app must be connected again.',
    ar: 'بعدها يجب ربط التطبيق من جديد.',
  },
  allow: { en: 'Allow', ar: 'السماح' },
  notYours: {
    en: 'Only someone who may manage agents in this store can connect an app. Ask the store’s owner.',
    ar: 'لا يستطيع ربط تطبيق إلا من يملك صلاحية إدارة الوكلاء في هذا المتجر. اسأل مالك المتجر.',
  },
  back: { en: 'Go back to the app', ar: 'العودة إلى التطبيق' },
  noRoles: {
    en: 'None of this store’s roles allows no more than your own, so you cannot give one to an app.',
    ar: 'لا يوجد في هذا المتجر دور لا تتجاوز صلاحياته صلاحياتك، فلا يمكنك منح دور لتطبيق.',
  },
} satisfies Record<string, Text>;

const daysText: Record<number, Text> = {
  7: { en: '7 days', ar: '7 أيام' },
  30: { en: '30 days', ar: '30 يوماً' },
  90: { en: '90 days', ar: '90 يوماً' },
  365: { en: '1 year', ar: 'سنة واحدة' },
};

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Where an app such as Claude or ChatGPT is sent to sign in to the store (OAuth): the person sees which app asks and
 * where it goes back to, and allows it with one of the store's roles, or does not. Either way the app hears the answer.
 */
export function AllowApp() {
  const { say, at, query, store } = useDashboard();
  const request = Object.fromEntries(PASSED.flatMap((name) => (query.has(name) ? [[name, query.get(name)!]] : [])));
  const asking = useApi<Asking>(at(`/agents/sign-in?${new URLSearchParams(request)}`));
  const answer = async (decision: 'allow' | 'deny', choice: Record<string, unknown> = {}) => {
    const { to } = await api<{ to: string }>('POST', at('/agents/sign-in'), { ...request, decision, ...choice });
    window.location.assign(to);
  };

  return (
    <Page title={say(text.title)} note={say(text.note)}>
      <Ready from={asking}>
        {(asked) => (
          <Panel>
            <div className="panel-body stack allow-app">
              <p className="allow-app-who">
                <strong>
                  <bdi>{asked.app.name}</bdi>
                </strong>{' '}
                {say(text.wants)} <strong>{store.name}</strong>
              </p>
              <dl className="facts">
                <div>
                  <dt>{say(text.returnsTo)}</dt>
                  <dd>
                    <code dir="ltr">{asked.app.returnsTo}</code>
                  </dd>
                </div>
                <div>
                  <dt>{say(text.named)}</dt>
                  <dd>
                    {asked.app.described ? (
                      <>
                        {say(text.describedAt)} <code dir="ltr">{asked.app.id}</code>
                      </>
                    ) : (
                      say(text.registered)
                    )}
                  </dd>
                </div>
              </dl>
              {LOCAL.test(asked.app.returnsTo) ? <p className="allow-app-warn">{say(text.thisComputer)}</p> : null}
              {asked.mayAllow && asked.roles.length > 0 ? (
                <Choose asked={asked} onAllow={(choice) => answer('allow', choice)} onDeny={() => answer('deny')} />
              ) : (
                <Form saveLabel={say(text.back)} look="main" save={() => answer('deny')}>
                  {() => <p className="soft">{say(asked.mayAllow ? text.noRoles : text.notYours)}</p>}
                </Form>
              )}
            </div>
          </Panel>
        )}
      </Ready>
    </Page>
  );
}

function Choose({
  asked,
  onAllow,
  onDeny,
}: {
  asked: Asking;
  onAllow: (choice: { roleId: string; days: number }) => Promise<void>;
  onDeny: () => Promise<void>;
}) {
  const { say } = useDashboard();
  const roleName = (name: string) => (builtInRoles[name] ? say(builtInRoles[name]) : name);
  const [choice, setChoice] = useState({
    roleId: (asked.roles.find((role) => role.name === 'Viewer') ?? asked.roles[0])!.id,
    days: asked.defaultDays,
  });
  return (
    <Form saveLabel={say(text.allow)} save={() => onAllow(choice)} onCancel={() => void onDeny()}>
      {(errors) => (
        <>
          <p className="soft">{say(text.rules)}</p>
          <Field label={say(text.role)} hint={say(text.roleHint)} error={errors['roleId']}>
            {(props) => (
              <Select
                {...props}
                value={choice.roleId}
                onChange={(event) => setChoice({ ...choice, roleId: event.target.value })}
              >
                {asked.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {roleName(role.name)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={say(text.lasts)} hint={say(text.lastsHint)} error={errors['days']}>
            {(props) => (
              <Select
                {...props}
                value={String(choice.days)}
                onChange={(event) => setChoice({ ...choice, days: Number(event.target.value) })}
              >
                {asked.days.map((count) => (
                  <option key={count} value={count}>
                    {daysText[count] ? say(daysText[count]) : count}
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
