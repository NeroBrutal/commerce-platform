import { Button, Field, stream, useApi, useDashboard, type ApiError, type Text } from '@commerce/ui';
import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ServiceKind as Kind } from './Services.js';

export type StepName = 'rates' | 'track' | 'start' | 'status' | 'refund' | 'send';

export interface Trace {
  request: { method: string; url: string; headers: Record<string, string>; body?: string };
  answer?: { status: number; body: string };
  result?: unknown;
  problem?: string;
}

/** What the AI handed in: shown in the form for the person to check and save. */
export interface Filled {
  recipe: Record<string, unknown>;
  notes: { general: string; steps: Partial<Record<StepName, string>> };
  tried: Partial<Record<StepName, Trace>>;
  whole: boolean;
}

type Line =
  | { type: 'read'; characters: number; cut: boolean }
  | { type: 'trying'; step: StepName }
  | { type: 'tried'; step: StepName; trace: Trace }
  | ({ type: 'draft' } & Filled)
  | { type: 'error'; code: string; message: string };

/** Steps that start a payment, refund or send a message. */
const REAL: Record<Kind, boolean> = { payment: true, courier: false, messaging: true };

const text = {
  title: { en: 'Fill in from the documentation', ar: 'التعبئة من التوثيق' },
  note: {
    en: 'The AI reads the service’s API documentation, fills in the steps below and tries each one with the key you give under How it signs in. Nothing is saved: you check it, and save it.',
    ar: 'يقرأ الذكاء الاصطناعي توثيق واجهة الخدمة، ويعبّئ الخطوات أدناه ويجرّب كل خطوة بالمفتاح الذي تضعه في طريقة الدخول. لا يُحفظ شيء: أنت تراجعه وتحفظه.',
  },
  link: { en: 'Link to the documentation', ar: 'رابط التوثيق' },
  linkHint: {
    en: 'A page of the API’s documentation, or its OpenAPI file.',
    ar: 'صفحة من توثيق الواجهة، أو ملف OpenAPI الخاص بها.',
  },
  paste: { en: 'Or paste the documentation', ar: 'أو الصق التوثيق' },
  pasteHint: {
    en: 'The parts about signing in and the steps below are enough.',
    ar: 'تكفي الأجزاء الخاصة بالدخول والخطوات أدناه.',
  },
  mayAct: {
    en: 'It may also try starting a payment, refunding and sending a message. These are real calls: use the service’s test keys.',
    ar: 'يمكنه أيضاً تجربة بدء الدفع والاسترداد وإرسال رسالة. هذه طلبات حقيقية: استخدم مفاتيح التجربة لدى الخدمة.',
  },
  fill: { en: 'Fill in with AI', ar: 'التعبئة بالذكاء الاصطناعي' },
  stop: { en: 'Stop', ar: 'إيقاف' },
  reading: { en: 'Reading the documentation…', ar: 'جارٍ قراءة التوثيق…' },
  read: { en: 'Read the documentation', ar: 'تمت قراءة التوثيق' },
  characters: { en: 'characters', ar: 'حرفاً' },
  cut: { en: 'only the start: it is longer', ar: 'بدايته فقط: إنه أطول' },
  trying: { en: 'Trying…', ar: 'جارٍ التجربة…' },
  works: { en: 'It works', ar: 'تعمل' },
  drafting: { en: 'Filling in the steps…', ar: 'جارٍ تعبئة الخطوات…' },
  done: {
    en: 'Filled in. Check each step, try it again if you like, and save.',
    ar: 'تمت التعبئة. راجع كل خطوة، وجرّبها مجدداً إن شئت، ثم احفظ.',
  },
  notWhole: {
    en: 'Some steps a service of this kind needs are not filled in: the documentation did not have them.',
    ar: 'بعض الخطوات التي يحتاجها هذا النوع من الخدمات لم تُعبّأ: لم تكن في التوثيق.',
  },
  stopped: { en: 'Stopped. Nothing was changed.', ar: 'تم الإيقاف. لم يتغير شيء.' },
} satisfies Record<string, Text>;

/**
 * Drafts the form from the service's API documentation with the store's AI account (item 4.9). Shown only when the
 * store has one connected and the person may ask it. The draft fills the form; only the person's Save saves it.
 */
export function ApiFill({
  kind,
  serviceId,
  current,
  settings,
  samples,
  stepName,
  onFilled,
}: {
  kind: Kind;
  serviceId?: string;
  /** The form's draft now, for the AI to start from, once the person has begun it. */
  current?: Record<string, unknown>;
  /** The key typed into the form, for trying the steps. */
  settings: Record<string, unknown>;
  /** The person's own test values, step by step. */
  samples: Partial<Record<StepName, Record<string, unknown>>>;
  stepName: (step: StepName) => string;
  onFilled: (filled: Filled) => void;
}) {
  const { say, at, can, store, number } = useDashboard();
  const allowed = can('ai.use') && store.modules.some((module) => module.id === 'ai');
  const ai = useApi<{ connection: unknown }>(allowed ? at('/ai') : null);
  const [docsUrl, setDocsUrl] = useState('');
  const [docsText, setDocsText] = useState('');
  const [mayAct, setMayAct] = useState(false);
  const [running, setRunning] = useState<AbortController>();
  const [read, setRead] = useState<{ characters: number; cut: boolean }>();
  const [steps, setSteps] = useState<[StepName, Trace | 'trying'][]>([]);
  const [outcome, setOutcome] = useState<{ done?: Filled; problem?: string }>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);

  if (!allowed || !ai.data?.connection) return null;

  const fill = async () => {
    const controller = new AbortController();
    stop.current = controller;
    setRunning(controller);
    setRead(undefined);
    setSteps([]);
    setOutcome(undefined);
    setErrors({});
    try {
      await stream<Line>(
        at('/ai/api-draft'),
        {
          kind,
          docsUrl: docsUrl.trim(),
          docsText,
          ...(serviceId ? { id: serviceId } : {}),
          ...(current ? { recipe: current } : {}),
          settings,
          samples,
          mayAct: REAL[kind] && mayAct,
        },
        (line) => {
          if (line.type === 'read') setRead(line);
          else if (line.type === 'trying') setSteps((all) => [...all, [line.step, 'trying']]);
          else if (line.type === 'tried') {
            setSteps((all) => {
              const at = all.findLastIndex(([step, state]) => step === line.step && state === 'trying');
              return at < 0 ? [...all, [line.step, line.trace]] : all.with(at, [line.step, line.trace]);
            });
          } else if (line.type === 'draft') {
            onFilled(line);
            setOutcome({ done: line });
          } else setOutcome({ problem: line.message });
        },
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) setOutcome({ problem: say(text.stopped) });
      else {
        // A link or paste the API refused shows at its field; anything else, as the outcome.
        const problem = error as ApiError;
        const own = Object.entries(problem.fields).filter(([field]) => field === 'docsUrl' || field === 'docsText');
        if (own.length > 0) setErrors(Object.fromEntries(own));
        else setOutcome({ problem: problem.message });
      }
    } finally {
      setRunning(undefined);
    }
  };

  return (
    <section className="api-fill" aria-label={say(text.title)}>
      <div>
        <strong>{say(text.title)}</strong>
        <p className="soft">{say(text.note)}</p>
      </div>
      <Field label={say(text.link)} hint={say(text.linkHint)} error={errors['docsUrl']}>
        {(props) => (
          <input
            {...props}
            type="url"
            inputMode="url"
            dir="ltr"
            spellCheck={false}
            placeholder="https://"
            maxLength={500}
            value={docsUrl}
            disabled={Boolean(running)}
            onChange={(event) => setDocsUrl(event.target.value)}
            onKeyDown={(event) => {
              // Enter here fills in, rather than saving the form.
              if (event.key === 'Enter') {
                event.preventDefault();
                if (!running) void fill();
              }
            }}
          />
        )}
      </Field>
      <Field label={say(text.paste)} hint={say(text.pasteHint)} error={errors['docsText']}>
        {(props) => (
          <textarea
            {...props}
            dir="ltr"
            rows={3}
            spellCheck={false}
            maxLength={160_000}
            value={docsText}
            disabled={Boolean(running)}
            onChange={(event) => setDocsText(event.target.value)}
          />
        )}
      </Field>
      {REAL[kind] ? (
        <label className="check">
          <input
            type="checkbox"
            checked={mayAct}
            disabled={Boolean(running)}
            onChange={(event) => setMayAct(event.target.checked)}
          />
          {say(text.mayAct)}
        </label>
      ) : null}
      <div className="api-fill-actions">
        <Button busy={Boolean(running)} onClick={() => void fill()}>
          <Sparkles aria-hidden size={16} />
          {say(text.fill)}
        </Button>
        {running ? (
          <Button look="quiet" onClick={() => running.abort()}>
            {say(text.stop)}
          </Button>
        ) : null}
      </div>
      {running || read || steps.length > 0 || outcome ? (
        <ol className="api-fill-progress" role="status" aria-live="polite">
          {read ? (
            <li>
              {`${say(text.read)}: ${number(read.characters)} ${say(text.characters)}${read.cut ? ` (${say(text.cut)})` : ''}`}
            </li>
          ) : running ? (
            <li className="soft">{say(text.reading)}</li>
          ) : null}
          {steps.map(([step, state], index) => (
            <li key={index} className={state !== 'trying' && state.problem ? 'api-fill-failed' : undefined}>
              {stepName(step)}:{' '}
              {state === 'trying' ? say(text.trying) : state.problem ? <bdi>{state.problem}</bdi> : say(text.works)}
            </li>
          ))}
          {running && read ? <li className="soft">{say(text.drafting)}</li> : null}
          {outcome?.done ? (
            <li className="api-fill-done">
              <strong>{say(text.done)}</strong>
              {outcome.done.whole ? null : <span>{say(text.notWhole)}</span>}
              {outcome.done.notes.general ? <span dir="auto">{outcome.done.notes.general}</span> : null}
            </li>
          ) : null}
          {outcome?.problem ? (
            <li className="api-fill-failed">
              <bdi>{outcome.problem}</bdi>
            </li>
          ) : null}
        </ol>
      ) : null}
    </section>
  );
}
