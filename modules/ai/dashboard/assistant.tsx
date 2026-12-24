import {
  api,
  ApiError,
  Badge,
  Button,
  Figures,
  Link,
  PinToDashboard,
  Ready,
  ReportChart,
  reportMeasure,
  stream,
  useApi,
  useDashboard,
  type Language,
  type ReportGroupInfo,
  type ReportMeasureInfo,
  type ReportRowData,
  type ScreenLink,
  type Text,
} from '@commerce/ui';
import { ArrowUp, ArrowUpRight, Check, ChevronDown, CircleAlert, Sparkles, Square, SquarePen, X } from 'lucide-react';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { fieldsOf, readAnswer, type Inline } from './answer.js';

const text = {
  open: { en: 'Ask about your store', ar: 'اسأل عن متجرك' },
  title: { en: 'Assistant', ar: 'المساعد' },
  newChat: { en: 'New chat', ar: 'محادثة جديدة' },
  close: { en: 'Close', ar: 'إغلاق' },
  hello: { en: 'Ask about your store', ar: 'اسأل عن متجرك' },
  helloNote: {
    en: 'It looks things up in this store with your own access. It changes nothing itself: a change it proposes is made only when you confirm it.',
    ar: 'يبحث في هذا المتجر بصلاحياتك أنت. لا يغيّر شيئاً بنفسه: أي تغيير يقترحه لا يتم إلا بعد تأكيدك.',
  },
  proposal: { en: 'Proposed change', ar: 'تغيير مقترح' },
  confirm: { en: 'Confirm', ar: 'تأكيد' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  money: { en: 'Moves money', ar: 'يحرّك المال' },
  final: { en: 'Cannot be undone', ar: 'لا يمكن التراجع عنه' },
  checked: { en: 'I checked this, and want it done', ar: 'راجعت هذا وأريد تنفيذه' },
  openIn: { en: 'Open in', ar: 'فتح في' },
  cancelled: { en: 'Cancelled', ar: 'أُلغي' },
  expired: {
    en: 'Not confirmed. Ask again to have it proposed anew.',
    ar: 'لم يُؤكَّد. اطلب ذلك مرة أخرى ليُقترح من جديد.',
  },
  doneNote: { en: 'Done, under your name in Activity.', ar: 'تم، باسمك في سجل النشاط.' },
  question: { en: 'Your question', ar: 'سؤالك' },
  placeholder: { en: 'Ask a question…', ar: 'اكتب سؤالك…' },
  send: { en: 'Ask', ar: 'إرسال' },
  stop: { en: 'Stop', ar: 'إيقاف' },
  stopped: { en: 'Stopped.', ar: 'تم الإيقاف.' },
  cutOff: { en: 'The answer was cut off. Try again.', ar: 'انقطعت الإجابة. حاول مرة أخرى.' },
  retry: { en: 'Try again', ar: 'إعادة المحاولة' },
  working: { en: 'Looking it up…', ar: 'جارٍ البحث…' },
  foot: { en: 'Answers can be wrong. Check what matters.', ar: 'قد تخطئ الإجابات. تحقّق مما يهمّ.' },
  notConnected: { en: 'No AI account is connected', ar: 'لا يوجد حساب ذكاء اصطناعي مربوط' },
  connectNote: {
    en: 'Connect your AI account once, and the assistant can answer.',
    ar: 'اربط حسابك مرة واحدة ليتمكن المساعد من الإجابة.',
  },
  askOwner: { en: 'Ask a store owner to connect one.', ar: 'اطلب من مالك المتجر ربط حساب.' },
  connect: { en: 'Connect an AI account', ar: 'ربط حساب' },
  openReport: { en: 'Open the report', ar: 'فتح التقرير' },
  vs: { en: 'vs', ar: 'مقارنة بـ' },
  biggest: { en: 'The biggest', ar: 'الأكبر' },
  by: { en: 'by', ar: 'حسب' },
  before: { en: 'vs the period before', ar: 'مقارنة بالفترة السابقة' },
  lastYear: { en: 'vs a year before', ar: 'مقارنة بالعام السابق' },
} satisfies Record<string, Text>;

const looked = (count: number): Text =>
  count === 1
    ? { en: 'Looked at 1 thing', ar: 'اطّلع على شيء واحد' }
    : { en: `Looked at ${count} things`, ar: `اطّلع على ${count} أشياء` };

/** Questions to start with, each for people who can see what it is about. */
const suggestions: { permission: string; question: Text }[] = [
  {
    permission: 'orders.view',
    question: {
      en: 'How many orders came in this week, and what did they bring in?',
      ar: 'كم طلباً وصل هذا الأسبوع، وكم كانت قيمتها؟',
    },
  },
  {
    permission: 'products.view',
    question: { en: 'Which products are running low on stock?', ar: 'ما المنتجات التي قارب مخزونها على النفاد؟' },
  },
  {
    permission: 'customers.view',
    question: { en: 'Who are our newest customers?', ar: 'من هم أحدث عملائنا؟' },
  },
];

type Risk = 'change' | 'money' | 'final';
/** A change the assistant proposed, exactly as it will be sent once the person confirms it. */
interface Proposal {
  id: string;
  action: string;
  summary: string;
  risk: Risk;
  method: string;
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  /** open until confirmed (sending, then done or failed) or cancelled; expired when the chat was left before. */
  state: 'open' | 'sending' | 'done' | 'failed' | 'cancelled' | 'expired';
  /** Why it failed. */
  result?: string;
}
/** A chart the store worked out for an answer: every number in it is the report's, never the AI's. */
interface Chart {
  id: string;
  report: { id: string; label: Text };
  measures: ReportMeasureInfo[];
  show: 'chart' | 'numbers';
  group: ReportGroupInfo;
  currency: string;
  timeZone: string;
  from: string;
  to: string;
  compare: 'earlier' | 'last-year' | 'none';
  earlierFrom: string | null;
  earlierTo: string | null;
  /** `keys` is left out by charts kept in the tab from before charts could be pinned. */
  filters: { id: string; label: Text; keys?: string[]; values: Text[] }[];
  rows: ReportRowData[];
  more: number;
  total: { values: Record<string, number | null>; earlier: Record<string, number | null> | null };
  link: string;
}
type Message =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; steps: string[]; proposals?: Proposal[]; charts?: Chart[] }
  | { role: 'failed'; text: string };
type Line =
  | { type: 'step'; tool: string; summary: string }
  | ({ type: 'proposal' } & Omit<Proposal, 'state' | 'result'>)
  | ({ type: 'chart' } & Chart)
  | { type: 'answer'; text: string }
  | { type: 'error'; code: string; message: string };

/** Earlier questions and answers kept with each question: enough for "and last month?". */
const PAIRS = 19;
const KEPT = 60;
const ANSWER_SENT = 8000;
const QUESTION_MAX = 4000;
const PHONE = '(max-width: 40rem)';

/** The conversation, kept in this tab only and never on the server: it is sent with each question. */
function useConversation(storeId: string) {
  const key = `assistant:${storeId}`;
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const kept: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
      // A proposal is confirmed in the chat it was made in: one left open is not confirmed any more.
      return Array.isArray(kept) ? (kept as Message[]).map(expire) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      if (messages.length > 0) sessionStorage.setItem(key, JSON.stringify(messages.slice(-KEPT)));
      else sessionStorage.removeItem(key);
    } catch {
      // A full or closed store keeps the conversation on screen only.
    }
  }, [key, messages]);
  return [messages, setMessages] as const;
}

const expire = (message: Message): Message =>
  message.role === 'assistant' && message.proposals
    ? {
        ...message,
        proposals: message.proposals.map((proposal) =>
          proposal.state === 'open' || proposal.state === 'sending' ? { ...proposal, state: 'expired' } : proposal,
        ),
      }
    : message;

/** What became of an answer's proposals, told to the AI with the answer, so it knows what was done. */
const outcomes = (proposals: Proposal[] = []) =>
  proposals
    .map((proposal) => {
      const what = firstSentence(proposal.summary);
      if (proposal.state === 'done') return `[The person confirmed it, and it is done: ${what}]`;
      if (proposal.state === 'failed') return `[The person confirmed it, but it failed: ${what}: ${proposal.result}]`;
      if (proposal.state === 'cancelled') return `[The person cancelled it: ${what}]`;
      return `[Not confirmed, so not done: ${what}]`;
    })
    .join('\n');

/** The charts an answer showed, told to the AI with the answer, so "and last year?" can follow on from them. */
const shown = (charts: Chart[] = []) =>
  charts
    .map((chart) => {
      const filters = chart.filters.map((filter) => `${filter.id}: ${filter.values.map((v) => v.en).join(', ')}`);
      const what = [
        `report ${chart.report.id}`,
        `numbers ${chart.measures.map((measure) => measure.id).join(', ')}`,
        `group ${chart.group.id}`,
        `from ${chart.from} to ${chart.to}`,
        ...(filters.length > 0 ? [`filters ${filters.join('; ')}`] : []),
      ];
      return `[Shown as a chart: ${what.join(', ')}]`;
    })
    .join('\n');

/** What is sent: questions that were answered, with their answers, then the new question. */
function turnsOf(messages: Message[], question: string) {
  const pairs: { role: 'user' | 'assistant'; text: string }[][] = [];
  messages.forEach((message, index) => {
    const next = messages[index + 1];
    if (message.role === 'user' && next?.role === 'assistant') {
      const after = [shown(next.charts), outcomes(next.proposals)].filter(Boolean).join('\n');
      pairs.push([
        { role: 'user', text: message.text },
        { role: 'assistant', text: (after ? `${next.text}\n\n${after}` : next.text).slice(0, ANSWER_SENT) },
      ]);
    }
  });
  return [...pairs.slice(-PAIRS).flat(), { role: 'user' as const, text: question }];
}

/** The bubble in the corner of every screen, and the conversation it opens. */
export function AssistantCorner({ screens }: { screens: ScreenLink[] }) {
  const { say } = useDashboard();
  const [open, setOpen] = useState(false);
  const bubble = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  useEffect(() => {
    if (!open && closed.current) bubble.current?.focus();
  }, [open]);
  const close = () => {
    closed.current = true;
    setOpen(false);
  };
  return open ? (
    <Chat screens={screens} onClose={close} />
  ) : (
    <button
      ref={bubble}
      type="button"
      className="assistant-bubble"
      aria-label={say(text.open)}
      title={say(text.open)}
      onClick={() => setOpen(true)}
    >
      <Sparkles aria-hidden size={22} strokeWidth={1.85} />
    </button>
  );
}

function Chat({ screens, onClose }: { screens: ScreenLink[]; onClose: () => void }) {
  const { say, at, can, store, reloadScreen } = useDashboard();
  const ai = useApi<{ connection: unknown }>(at('/ai'));
  const [messages, setMessages] = useConversation(store.id);
  const [question, setQuestion] = useState('');
  const [working, setWorking] = useState<{ steps: string[]; stop: AbortController }>();
  const title = useId();
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const asking = useRef<AbortController>(undefined);
  const connected = ai.data !== undefined && ai.data.connection !== null;

  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && !event.defaultPrevented && onClose();
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  useEffect(() => {
    if (connected) field.current?.focus();
  }, [connected]);
  useEffect(() => {
    // The newest message, or the newest step, stays in view.
    body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [messages, working?.steps.length]);
  // Stop asking when the chat closes.
  useEffect(() => () => asking.current?.abort(), []);

  const ask = async (asked: string, before: Message[]) => {
    const words = asked.trim();
    if (!words || working) return;
    const stop = new AbortController();
    asking.current = stop;
    const steps: string[] = [];
    const proposals: Proposal[] = [];
    const charts: Chart[] = [];
    setWorking({ steps, stop });
    setQuestion('');
    setMessages([...before, { role: 'user', text: words }]);
    let reply: Message | undefined;
    try {
      await stream<Line>(
        at('/ai/assistant'),
        { turns: turnsOf(before, words), screens: screens.map(({ path, label }) => ({ path, label: say(label) })) },
        (line) => {
          if (line.type === 'step') {
            steps.push(line.summary);
            setWorking({ steps: [...steps], stop });
          } else if (line.type === 'proposal') {
            const { type: _, ...proposal } = line;
            proposals.push({ ...proposal, state: 'open' });
          } else if (line.type === 'chart') {
            const { type: _, ...chart } = line;
            charts.push(chart);
          } else if (line.type === 'answer') {
            reply = {
              role: 'assistant',
              text: line.text,
              steps: [...steps],
              ...(charts.length > 0 ? { charts } : {}),
              ...(proposals.length > 0 ? { proposals } : {}),
            };
          } else reply = { role: 'failed', text: line.message };
        },
        stop.signal,
      );
    } catch (error) {
      reply = {
        role: 'failed',
        text: stop.signal.aborted ? say(text.stopped) : error instanceof ApiError ? error.message : say(text.cutOff),
      };
    }
    setMessages([...before, { role: 'user', text: words }, reply ?? { role: 'failed', text: say(text.cutOff) }]);
    setWorking(undefined);
    requestAnimationFrame(() => field.current?.focus());
  };

  /** Changes one proposal of one answer. */
  const change = (index: number, id: string, next: Partial<Proposal>) =>
    setMessages((all) =>
      all.map((message, at) =>
        at === index && message.role === 'assistant' && message.proposals
          ? {
              ...message,
              proposals: message.proposals.map((proposal) =>
                proposal.id === id ? { ...proposal, ...next } : proposal,
              ),
            }
          : message,
      ),
    );
  /** Sends the change as it was shown, as the person, marked as confirmed in the assistant for Activity. */
  const confirm = async (index: number, proposal: Proposal) => {
    change(index, proposal.id, { state: 'sending' });
    try {
      await api(proposal.method, addressOf(proposal), proposal.body, undefined, { 'x-through': 'assistant' });
      change(index, proposal.id, { state: 'done' });
      reloadScreen();
    } catch (error) {
      change(index, proposal.id, {
        state: 'failed',
        result: error instanceof ApiError ? error.message : say(text.cutOff),
      });
    }
  };

  const startAgain = () => {
    working?.stop.abort();
    setMessages([]);
    setQuestion('');
    field.current?.focus();
  };
  const send = () => void ask(question, messages);
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };
  // On a phone the chat covers the screen: a link opens its screen instead.
  const followed = () => window.matchMedia(PHONE).matches && onClose();
  const paths = screens.map((screen) => screen.path);
  const starters = suggestions.filter((suggestion) => can(suggestion.permission));

  return (
    <section className="assistant" role="dialog" aria-labelledby={title}>
      <header>
        <h2 id={title}>
          <Sparkles aria-hidden size={16} />
          {say(text.title)}
        </h2>
        <div>
          {messages.length > 0 ? (
            <button type="button" aria-label={say(text.newChat)} title={say(text.newChat)} onClick={startAgain}>
              <SquarePen aria-hidden size={16} />
            </button>
          ) : null}
          <button type="button" aria-label={say(text.close)} title={say(text.close)} onClick={onClose}>
            <X aria-hidden size={18} />
          </button>
        </div>
      </header>
      <div className="assistant-body" ref={body}>
        <Ready from={ai}>
          {({ connection }) =>
            connection === null ? (
              <div className="assistant-hello">
                <h3>{say(text.notConnected)}</h3>
                {can('ai.connect') ? (
                  <>
                    <p>{say(text.connectNote)}</p>
                    <Link to="/ai" className="button button-plain" onClick={followed}>
                      {say(text.connect)}
                    </Link>
                  </>
                ) : (
                  <p>{say(text.askOwner)}</p>
                )}
              </div>
            ) : messages.length === 0 ? (
              <div className="assistant-hello">
                <h3>{say(text.hello)}</h3>
                <p>{say(text.helloNote)}</p>
                {starters.length > 0 ? (
                  <ul className="assistant-starters">
                    {starters.map((starter) => (
                      <li key={starter.permission}>
                        <button type="button" onClick={() => void ask(say(starter.question), [])}>
                          {say(starter.question)}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <ol className="assistant-messages" aria-live="polite">
                {messages.map((message, index) => (
                  <li key={index} className={`assistant-${message.role}`}>
                    {message.role === 'user' ? (
                      <p dir="auto">{message.text}</p>
                    ) : message.role === 'assistant' ? (
                      <>
                        {message.steps.length > 0 ? (
                          <details className="assistant-steps">
                            <summary>
                              {say(looked(message.steps.length))}
                              <ChevronDown aria-hidden size={14} />
                            </summary>
                            <Steps steps={message.steps} />
                          </details>
                        ) : null}
                        <Answer text={message.text} paths={paths} onLink={followed} />
                        {message.charts?.map((chart) => (
                          <ChartCard key={chart.id} chart={chart} onLink={followed} />
                        ))}
                        {message.proposals?.map((proposal) => (
                          <ProposalCard
                            key={proposal.id}
                            proposal={proposal}
                            screens={screens}
                            onLink={followed}
                            onConfirm={() => void confirm(index, proposal)}
                            onCancel={() => change(index, proposal.id, { state: 'cancelled' })}
                          />
                        ))}
                      </>
                    ) : (
                      <div role="alert">
                        <p>{message.text}</p>
                        {index === messages.length - 1 && messages[index - 1]?.role === 'user' ? (
                          <Button
                            look="plain"
                            onClick={() => void ask(messages[index - 1]!.text, messages.slice(0, index - 1))}
                          >
                            {say(text.retry)}
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </li>
                ))}
                {working ? (
                  <li className="assistant-assistant" role="status">
                    <p className="assistant-working">
                      <i />
                      {say(text.working)}
                    </p>
                    <Steps steps={working.steps} />
                  </li>
                ) : null}
              </ol>
            )
          }
        </Ready>
      </div>
      {connected ? (
        <form
          className="assistant-ask"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <div>
            <textarea
              ref={field}
              rows={1}
              // Empty, it follows the page, so the hint sits where the words will start.
              dir={question ? 'auto' : undefined}
              aria-label={say(text.question)}
              placeholder={say(text.placeholder)}
              maxLength={QUESTION_MAX}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={keys}
            />
            {working ? (
              <button
                type="button"
                aria-label={say(text.stop)}
                title={say(text.stop)}
                onClick={() => working.stop.abort()}
              >
                <Square aria-hidden size={12} fill="currentColor" />
              </button>
            ) : (
              <button type="submit" aria-label={say(text.send)} title={say(text.send)} disabled={!question.trim()}>
                <ArrowUp aria-hidden size={16} strokeWidth={2.25} />
              </button>
            )}
          </div>
          <p>{say(text.foot)}</p>
        </form>
      ) : null}
    </section>
  );
}

/** The API address a proposal is sent to, with its query. */
function addressOf(proposal: Proposal): string {
  const query = Object.entries(proposal.query ?? {}).filter(([, value]) => value !== undefined && value !== null);
  return query.length > 0
    ? `${proposal.path}?${new URLSearchParams(query.map(([name, value]) => [name, String(value)]))}`
    : proposal.path;
}

/** The record a proposal is about, on its screen: `/stores/<id>/orders/<id>/move` → `/orders/<id>`. */
function recordOf(path: string, screens: ScreenLink[]): { to: string; screen: ScreenLink } | undefined {
  const [, , , screen, id] = path.split('/');
  const found = screens.find((each) => each.path === `/${screen}`);
  if (!found) return undefined;
  return { to: id ? `/${screen}/${id}` : `/${screen}`, screen: found };
}

/**
 * A change the assistant proposed: what it does, the record, and every value that will be sent, exactly. Only the
 * person's Confirm sends it. Moving money or what cannot be undone asks them to tick that they checked it first.
 */
function ProposalCard({
  proposal,
  screens,
  onLink,
  onConfirm,
  onCancel,
}: {
  proposal: Proposal;
  screens: ScreenLink[];
  onLink: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { say } = useDashboard();
  const [checked, setChecked] = useState(false);
  const careful = proposal.risk !== 'change';
  const record = recordOf(proposal.path, screens);
  const fields = [...fieldsOf(proposal.query), ...fieldsOf(proposal.body)];
  const open = proposal.state === 'open' || proposal.state === 'sending';
  return (
    <section className="proposal" data-careful={careful || undefined} data-state={proposal.state}>
      <header>
        <p className="proposal-kind">{say(text.proposal)}</p>
        <h3 dir="auto">{firstSentence(proposal.summary)}</h3>
        {careful ? (
          <Badge tone="bad">
            <CircleAlert aria-hidden size={12} />
            {say(proposal.risk === 'money' ? text.money : text.final)}
          </Badge>
        ) : null}
      </header>
      {record ? (
        <Link to={record.to} onClick={onLink}>
          {say(text.openIn)} {say(record.screen.label)}
        </Link>
      ) : null}
      {fields.length > 0 ? (
        <dl className="proposal-fields">
          {fields.map(([name, value]) => (
            <div key={name}>
              <dt dir="ltr">{name}</dt>
              <dd dir="auto">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {open ? (
        <>
          {careful ? (
            <label className="check">
              <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
              {say(text.checked)}
            </label>
          ) : null}
          <div className="proposal-actions">
            <Button
              look={careful ? 'danger' : 'main'}
              busy={proposal.state === 'sending'}
              disabled={careful && !checked}
              onClick={onConfirm}
            >
              {say(text.confirm)}
            </Button>
            <Button look="quiet" disabled={proposal.state === 'sending'} onClick={onCancel}>
              {say(text.cancel)}
            </Button>
          </div>
        </>
      ) : (
        <p
          className={`proposal-result proposal-${proposal.state}`}
          role={proposal.state === 'failed' ? 'alert' : 'status'}
        >
          {proposal.state === 'done' ? <Check aria-hidden size={14} strokeWidth={2.5} /> : null}
          {proposal.state === 'done'
            ? say(text.doneNote)
            : proposal.state === 'failed'
              ? proposal.result
              : say(proposal.state === 'cancelled' ? text.cancelled : text.expired)}
        </p>
      )}
    </section>
  );
}

/** The days a chart is about, on the store's clock: "1 – 30 Nov 2026". `to` is the moment after the last day. */
function daysOf(from: string, to: string, zone: string, language: Language) {
  const format = new Intl.DateTimeFormat(language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return format.formatRange(new Date(from), new Date(new Date(to).getTime() - 1));
}

/**
 * A chart in an answer: what it is about (period, the period it is set beside, filters), the totals of the numbers
 * asked for with their change, the first number drawn, and the report page showing the same.
 */
function ChartCard({ chart, onLink }: { chart: Chart; onLink: () => void }) {
  const { say, language } = useDashboard();
  const span = daysOf(chart.from, chart.to, chart.timeZone, language);
  const earlier =
    chart.compare !== 'none' && chart.earlierFrom && chart.earlierTo
      ? `${say(text.vs)} ${daysOf(chart.earlierFrom, chart.earlierTo, chart.timeZone, language)}`
      : undefined;
  const filters = chart.filters.map(
    (filter) => `${say(filter.label)}: ${filter.values.map(say).join(language === 'ar' ? '، ' : ', ')}`,
  );
  const first = chart.measures[0]!;
  const title = `${say(first.label)} ${say(text.by)} ${say(chart.group.label)}`;
  const note = !chart.group.time && chart.more > 0 ? `${say(text.biggest)} ${chart.rows.length}` : undefined;
  // Kept on a dashboard by its view, so its filters' keys are needed; charts from before they were sent have none.
  const pinnable = chart.filters.every((filter) => filter.keys && filter.keys.length > 0);
  return (
    <section className="assistant-chart">
      <header>
        <h3>{say(chart.report.label)}</h3>
        <p>
          <bdi>{span}</bdi>
          {earlier ? (
            <>
              {' · '}
              <bdi>{earlier}</bdi>
            </>
          ) : null}
        </p>
        {filters.length > 0 ? <p>{filters.join(' · ')}</p> : null}
      </header>
      <Figures
        {...(chart.compare === 'none'
          ? {}
          : { earlierLabel: say(chart.compare === 'last-year' ? text.lastYear : text.before) })}
        items={chart.measures.map((measure) => ({
          id: measure.id,
          label: say(measure.label),
          value: chart.total.values[measure.id] ?? null,
          measure: reportMeasure(measure.measure, chart.currency),
          goodWhen: measure.goodWhen,
          ...(chart.compare === 'none' ? {} : { earlier: chart.total.earlier?.[measure.id] ?? null }),
        }))}
      />
      {chart.show === 'chart' ? (
        <ReportChart data={chart} measure={first} title={title} {...(note ? { note } : {})} />
      ) : null}
      <footer className="assistant-chart-foot">
        <Link to={chart.link} className="assistant-chart-link" onClick={onLink}>
          {say(text.openReport)}
          <ArrowUpRight aria-hidden size={14} className="flip" />
        </Link>
        {pinnable ? (
          <PinToDashboard
            look="quiet"
            name={chart.show === 'chart' ? title : say(chart.report.label)}
            report={{
              id: chart.report.id,
              group: chart.group.id,
              measures: chart.measures.map((measure) => measure.id),
              filters: Object.fromEntries(chart.filters.map((filter) => [filter.id, filter.keys ?? []])),
              show: chart.show,
            }}
          />
        ) : null}
      </footer>
    </section>
  );
}

/** An action's summary can go on to explain more; a card shows what it does. */
const firstSentence = (summary: string) => summary.split(/\.\s/)[0]!.replace(/\.$/, '');

function Steps({ steps }: { steps: string[] }) {
  return steps.length > 0 ? (
    <ul className="assistant-step-list">
      {steps.map((step, index) => (
        <li key={index}>
          <Check aria-hidden size={12} strokeWidth={2.5} />
          <span dir="auto">{step}</span>
        </li>
      ))}
    </ul>
  ) : null;
}

/** An answer in the safe markdown the AI is asked for: also a routine's report. */
export function Answer({ text: answer, paths = [], onLink }: { text: string; paths?: string[]; onLink?: () => void }) {
  const screens = paths.join(' ');
  const blocks = useMemo(() => readAnswer(answer, screens.split(' ')), [answer, screens]);
  const words = (parts: Inline[]): ReactNode =>
    parts.map((part, index) => {
      const shown = part.bold ? <strong>{part.text}</strong> : part.text;
      return part.to ? (
        <Link key={index} to={part.to} onClick={onLink}>
          {shown}
        </Link>
      ) : (
        <Fragment key={index}>{shown}</Fragment>
      );
    });
  return (
    <div className="assistant-answer" dir="auto">
      {blocks.map((block, index) =>
        block.type === 'paragraph' ? (
          <p key={index}>
            {block.lines.map((line, at) => (
              <Fragment key={at}>
                {at > 0 ? <br /> : null}
                {words(line)}
              </Fragment>
            ))}
          </p>
        ) : block.type === 'list' ? (
          block.ordered ? (
            <ol key={index}>
              {block.items.map((item, at) => (
                <li key={at}>{words(item)}</li>
              ))}
            </ol>
          ) : (
            <ul key={index}>
              {block.items.map((item, at) => (
                <li key={at}>{words(item)}</li>
              ))}
            </ul>
          )
        ) : (
          <div key={index} className="assistant-table">
            <table>
              {block.head ? (
                <thead>
                  <tr>
                    {block.head.map((cell, at) => (
                      <th key={at}>{words(cell)}</th>
                    ))}
                  </tr>
                </thead>
              ) : null}
              <tbody>
                {block.rows.map((row, at) => (
                  <tr key={at}>
                    {row.map((cell, col) => (
                      <td key={col}>{words(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      )}
    </div>
  );
}
