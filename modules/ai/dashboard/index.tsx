import {
  api,
  Button,
  defineDashboard,
  Dialog,
  Facts,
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
import { Repeat, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { AssistantCorner } from './assistant.js';
import { RoutinesScreen } from './routines.js';

type Provider = 'anthropic' | 'openai';
interface Ai {
  connection: { provider: Provider; model: string; keyEnding: string } | null;
}

const providers: Record<Provider, { name: string; keys: string }> = {
  anthropic: { name: 'Anthropic', keys: 'https://platform.claude.com/settings/keys' },
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys' },
};

const text = {
  ai: { en: 'AI', ar: 'الذكاء الاصطناعي' },
  note: {
    en: 'Connect your own AI account once, and every app in this store can use it.',
    ar: 'اربط حسابك مرة واحدة لتستخدمه كل تطبيقات هذا المتجر.',
  },
  account: { en: 'AI account', ar: 'حساب الذكاء الاصطناعي' },
  service: { en: 'Service', ar: 'الخدمة' },
  key: { en: 'API key', ar: 'مفتاح API' },
  keyNote: {
    en: 'Stored encrypted and never shown again. The service bills your account for what is used.',
    ar: 'يُحفظ مشفّراً ولا يظهر مرة أخرى. تحاسبك الخدمة على ما تستهلكه.',
  },
  getKey: { en: 'Get a key', ar: 'الحصول على مفتاح' },
  check: { en: 'Check key', ar: 'التحقق من المفتاح' },
  model: { en: 'Model', ar: 'النموذج' },
  modelNote: {
    en: 'These are the models your key can use. Stronger models cost more.',
    ar: 'هذه هي النماذج التي يتيحها مفتاحك. النماذج الأقوى أعلى تكلفة.',
  },
  choose: { en: 'Choose a model', ar: 'اختر نموذجاً' },
  connect: { en: 'Connect', ar: 'ربط' },
  connected: { en: 'AI connected', ar: 'تم ربط الذكاء الاصطناعي' },
  change: { en: 'Change', ar: 'تغيير' },
  disconnect: { en: 'Disconnect', ar: 'إلغاء الربط' },
  disconnectNote: {
    en: 'The saved key is deleted. Apps that use AI stop until you connect again.',
    ar: 'سيُحذف المفتاح المحفوظ، وتتوقف التطبيقات التي تستخدم الذكاء الاصطناعي حتى تعيد الربط.',
  },
  disconnected: { en: 'AI disconnected', ar: 'تم إلغاء الربط' },
  notConnected: {
    en: 'No AI account is connected. Ask a store owner to connect one.',
    ar: 'لا يوجد حساب مربوط. اطلب من مالك المتجر ربط حساب.',
  },
  ask: { en: 'Ask a question', ar: 'اطرح سؤالاً' },
  askNote: {
    en: 'It answers from general knowledge and cannot see your orders or customers.',
    ar: 'يجيب من معرفته العامة ولا يرى طلباتك أو عملاءك.',
  },
  question: { en: 'Your question', ar: 'سؤالك' },
  send: { en: 'Ask', ar: 'إرسال' },
} satisfies Record<string, Text>;

function AiPage() {
  const { say, at, can } = useDashboard();
  const ai = useApi<Ai>(at('/ai'));
  const [changing, setChanging] = useState(false);
  return (
    <Page title={say(text.ai)} note={say(text.note)}>
      <Ready from={ai}>
        {({ connection }) => (
          <div className="stack">
            <Panel title={say(text.account)}>
              <div className="panel-body">
                {connection && !changing ? (
                  <Connected connection={connection} onChange={() => setChanging(true)} onGone={ai.reload} />
                ) : can('ai.connect') ? (
                  <Connect
                    saved={connection}
                    onDone={(next) => {
                      ai.set(next);
                      setChanging(false);
                    }}
                    {...(connection ? { onCancel: () => setChanging(false) } : {})}
                  />
                ) : (
                  <p className="soft">{say(text.notConnected)}</p>
                )}
              </div>
            </Panel>
            {connection ? <Ask /> : null}
          </div>
        )}
      </Ready>
    </Page>
  );
}

function Connected({
  connection,
  onChange,
  onGone,
}: {
  connection: NonNullable<Ai['connection']>;
  onChange: () => void;
  onGone: () => void;
}) {
  const { say, at, can, notify } = useDashboard();
  const [leaving, setLeaving] = useState(false);
  return (
    <div className="stack">
      <Facts
        items={[
          [say(text.service), providers[connection.provider].name],
          [
            say(text.model),
            <code key="m" dir="ltr">
              {connection.model}
            </code>,
          ],
          [
            say(text.key),
            <code key="k" dir="ltr">
              •••• {connection.keyEnding}
            </code>,
          ],
        ]}
      />
      {can('ai.connect') ? (
        <div className="form-foot">
          <Button onClick={onChange}>{say(text.change)}</Button>
          <Button look="quiet" onClick={() => setLeaving(true)}>
            {say(text.disconnect)}
          </Button>
        </div>
      ) : null}
      {leaving ? (
        <Dialog title={say(text.disconnect)} onClose={() => setLeaving(false)}>
          <Form
            look="danger"
            saveLabel={say(text.disconnect)}
            onCancel={() => setLeaving(false)}
            save={async () => {
              await api('DELETE', at('/ai'));
              notify(say(text.disconnected));
              onGone();
            }}
          >
            {() => <p>{say(text.disconnectNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
    </div>
  );
}

/** First the key, then a model that key can use. */
function Connect({
  saved,
  onDone,
  onCancel,
}: {
  saved: Ai['connection'];
  onDone: (ai: Ai) => void;
  onCancel?: () => void;
}) {
  const { say, at, notify } = useDashboard();
  const [provider, setProvider] = useState<Provider>(saved?.provider ?? 'anthropic');
  const [key, setKey] = useState('');
  const [found, setFound] = useState<string[]>();
  const [model, setModel] = useState('');
  const keepsKey = saved?.provider === provider;
  const input = { provider, ...(key ? { key } : {}) };

  const startAgain = () => setFound(undefined);
  const save = async () => {
    if (!found) {
      const { models, suggested } = await api<{ models: string[]; suggested: string | null }>(
        'POST',
        at('/ai/models'),
        input,
      );
      setFound(models);
      setModel(keepsKey && models.includes(saved.model) ? saved.model : (suggested ?? ''));
      return;
    }
    onDone(await api<Ai>('PUT', at('/ai'), { ...input, model }));
    notify(say(text.connected));
  };
  return (
    <Form
      save={save}
      saveLabel={say(found ? text.connect : text.check)}
      disabled={found !== undefined && !model}
      {...(onCancel ? { onCancel } : {})}
    >
      {(errors) => (
        <>
          <Field label={say(text.service)}>
            {(props) => (
              <Select
                {...props}
                value={provider}
                onChange={(event) => {
                  setProvider(event.target.value as Provider);
                  startAgain();
                }}
              >
                {Object.entries(providers).map(([id, { name }]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={say(text.key)} hint={say(text.keyNote)} error={errors['key']}>
            {(props) => (
              <input
                {...props}
                type="password"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                placeholder={keepsKey ? `•••• ${saved.keyEnding}` : ''}
                value={key}
                onChange={(event) => {
                  setKey(event.target.value.trim());
                  startAgain();
                }}
              />
            )}
          </Field>
          <p>
            <a href={providers[provider].keys} target="_blank" rel="noreferrer">
              {say(text.getKey)}
            </a>
          </p>
          {found ? (
            <Field label={say(text.model)} hint={say(text.modelNote)} error={errors['model']}>
              {(props) => (
                <Select {...props} value={model} onChange={(event) => setModel(event.target.value)}>
                  <option value="" disabled>
                    {say(text.choose)}
                  </option>
                  {found.map((id) => (
                    <option key={id}>{id}</option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
        </>
      )}
    </Form>
  );
}

function Ask() {
  const { say, at } = useDashboard();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string>();
  return (
    <Panel title={say(text.ask)}>
      <div className="panel-body stack">
        <Form
          saveLabel={say(text.send)}
          disabled={!question.trim()}
          save={async () => {
            setAnswer(undefined);
            setAnswer((await api<{ answer: string }>('POST', at('/ai/ask'), { question })).answer);
          }}
        >
          {(errors) => (
            <Field label={say(text.question)} hint={say(text.askNote)} error={errors['question']}>
              {(props) => (
                <textarea
                  {...props}
                  maxLength={4000}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                />
              )}
            </Field>
          )}
        </Form>
        {answer ? (
          <p className="answer" dir="auto" aria-live="polite">
            {answer}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

export default defineDashboard({
  screens: [
    { path: '/ai', label: text.ai, icon: Sparkles, permission: 'ai.use', component: AiPage },
    {
      path: '/routines',
      label: { en: 'Routines', ar: 'المهام الروتينية' },
      icon: Repeat,
      permission: 'ai.routines',
      component: RoutinesScreen,
    },
  ],
  corner: { permission: 'ai.use', component: AssistantCorner },
  activity: {
    'ai.connected': { en: 'connected AI', ar: 'ربط الذكاء الاصطناعي' },
    'ai.disconnected': { en: 'disconnected AI', ar: 'ألغى ربط الذكاء الاصطناعي' },
    'routine.made': { en: 'made the routine', ar: 'أنشأ المهمة الروتينية' },
    'routine.changed': { en: 'changed the routine', ar: 'عدّل المهمة الروتينية' },
    'routine.paused': { en: 'paused the routine', ar: 'أوقف مؤقتاً المهمة الروتينية' },
    'routine.removed': { en: 'removed the routine', ar: 'حذف المهمة الروتينية' },
    'routine.started': { en: 'ran the routine', ar: 'شغّل المهمة الروتينية' },
  },
});
