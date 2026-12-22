import { ApiError, Button, Link, Ready, stream, useApi, useDashboard, type ScreenLink, type Text } from '@commerce/ui';
import { ArrowUp, Check, ChevronDown, Sparkles, Square, SquarePen, X } from 'lucide-react';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { readAnswer, type Inline } from './answer.js';

const text = {
  open: { en: 'Ask about your store', ar: 'اسأل عن متجرك' },
  title: { en: 'Assistant', ar: 'المساعد' },
  newChat: { en: 'New chat', ar: 'محادثة جديدة' },
  close: { en: 'Close', ar: 'إغلاق' },
  hello: { en: 'Ask about your store', ar: 'اسأل عن متجرك' },
  helloNote: {
    en: 'It looks things up in this store with your own access, and only reads: it never changes anything.',
    ar: 'يبحث في هذا المتجر بصلاحياتك أنت، ويقرأ فقط: لا يغيّر أي شيء.',
  },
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

type Message =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; steps: string[] }
  | { role: 'failed'; text: string };
type Line =
  | { type: 'step'; tool: string; summary: string }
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
      return Array.isArray(kept) ? (kept as Message[]) : [];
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

/** What is sent: questions that were answered, with their answers, then the new question. */
function turnsOf(messages: Message[], question: string) {
  const pairs: { role: 'user' | 'assistant'; text: string }[][] = [];
  messages.forEach((message, index) => {
    const next = messages[index + 1];
    if (message.role === 'user' && next?.role === 'assistant') {
      pairs.push([
        { role: 'user', text: message.text },
        { role: 'assistant', text: next.text.slice(0, ANSWER_SENT) },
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
  const { say, at, can, store } = useDashboard();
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
          } else if (line.type === 'answer') reply = { role: 'assistant', text: line.text, steps: [...steps] };
          else reply = { role: 'failed', text: line.message };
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

function Answer({ text: answer, paths, onLink }: { text: string; paths: string[]; onLink: () => void }) {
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
