import {
  api,
  Badge,
  builtInRoles,
  Button,
  Choices,
  Dialog,
  Empty,
  Facts,
  Field,
  Form,
  Link,
  List,
  Page,
  Panel,
  Ready,
  Select,
  useApi,
  useDashboard,
  useList,
  type Column,
  type Text,
  type Tone,
} from '@commerce/ui';
import { Check, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Answer } from './assistant.js';

type Trigger =
  | { kind: 'hour'; minute: number }
  | { kind: 'day'; time: string }
  | { kind: 'week'; time: string; weekdays: number[] }
  | { kind: 'event'; event: string };
type Kind = Trigger['kind'];
type RunState = 'waiting' | 'running' | 'done' | 'failed';
interface Run {
  id: string;
  reason: 'schedule' | 'event' | 'now';
  startedBy: string | null;
  eventCount: number;
  state: RunState;
  runAt: string;
  startedAt: string | null;
  endedAt: string | null;
  code: string | null;
  message: string | null;
  summary: string | null;
}
interface FullRun extends Run {
  routineName: string;
  events: { id: string; type: string; payload: Record<string, unknown> }[];
  steps: { tool: string; title: string; failed?: boolean }[];
  answer: string | null;
}
interface Routine {
  id: string;
  name: string;
  instructions: string;
  roleId: string;
  roleName: string;
  timeZone: string;
  trigger: Trigger;
  paused: boolean;
  madeBy: string;
  key: { id: string; state: 'active' | 'expired' | 'cancelled'; expiresAt: string };
  nextAt: string | null;
  lastRun: Run | null;
  runsToday: number;
}
interface Role {
  id: string;
  name: string;
  builtIn: boolean;
  mayGive: boolean;
}
interface Routines {
  routines: Routine[];
  roles: Role[];
  events: { type: string; label: Text }[];
  limits: { routines: number; runsPerDay: number };
}

export const routineText = {
  title: { en: 'Routines', ar: 'المهام الروتينية' },
  note: {
    en: 'Instructions the AI carries out on its own, on a schedule or when something happens. Each works with its own key and role, like an agent.',
    ar: 'تعليمات ينفّذها الذكاء الاصطناعي وحده، حسب جدول أو عند حدوث أمر ما. لكل منها مفتاح ودور خاصان بها، مثل الوكيل.',
  },
  make: { en: 'New routine', ar: 'مهمة روتينية جديدة' },
  none: { en: 'No routines yet', ar: 'لا توجد مهام روتينية بعد' },
  noneNote: {
    en: 'Make one for work that comes round again: a summary every morning, a weekly stock check, or a follow-up whenever an order is placed.',
    ar: 'أنشئ واحدة لعمل يتكرر: ملخص كل صباح، أو مراجعة أسبوعية للمخزون، أو متابعة كلما وصل طلب.',
  },
  runNow: { en: 'Run now', ar: 'تشغيل الآن' },
  started: { en: 'Started. Its report shows under its runs.', ar: 'بدأت. يظهر تقريرها ضمن مرات التشغيل.' },
  edit: { en: 'Edit', ar: 'تعديل' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Routine saved', ar: 'تم حفظ المهمة' },
  pause: { en: 'Pause', ar: 'إيقاف مؤقت' },
  resume: { en: 'Resume', ar: 'استئناف' },
  paused: { en: 'Paused', ar: 'متوقفة مؤقتاً' },
  resumed: { en: 'Routine resumed', ar: 'تم استئناف المهمة' },
  pausedDone: { en: 'Routine paused', ar: 'تم إيقاف المهمة مؤقتاً' },
  on: { en: 'On', ar: 'تعمل' },
  keyStopped: { en: 'Key stopped', ar: 'المفتاح متوقف' },
  keyEnded: { en: 'Key ended', ar: 'انتهى المفتاح' },
  keyNote: {
    en: 'Its key was stopped or has ended, so it cannot run. Edit it and save to give it a new key.',
    ar: 'توقف مفتاحها أو انتهى، فلا يمكنها العمل. عدّلها واحفظها لتحصل على مفتاح جديد.',
  },
  remove: { en: 'Remove', ar: 'حذف' },
  removeNote: {
    en: 'stops at once, and its key with it. Its runs are removed; what it changed stays in Activity.',
    ar: 'تتوقف فوراً ومعها مفتاحها. تُحذف مرات تشغيلها، ويبقى ما غيّرته في سجل النشاط.',
  },
  removed: { en: 'Routine removed', ar: 'تم حذف المهمة' },
  next: { en: 'Next run', ar: 'التشغيل التالي' },
  last: { en: 'Last run', ar: 'آخر تشغيل' },
  never: { en: 'Not run yet', ar: 'لم تعمل بعد' },
  about: { en: 'What it does', ar: 'ما تقوم به' },
  when: { en: 'When it runs', ar: 'متى تعمل' },
  zone: { en: 'Time zone', ar: 'المنطقة الزمنية' },
  role: { en: 'Role', ar: 'الدور' },
  madeBy: { en: 'Made by', ar: 'أنشأها' },
  keyEnds: { en: 'Key ends', ar: 'ينتهي المفتاح' },
  runs: { en: 'Runs', ar: 'مرات التشغيل' },
  noRuns: { en: 'No runs yet', ar: 'لا توجد مرات تشغيل بعد' },
  noRunsNote: {
    en: 'Press Run now to try it. Each run’s report shows here.',
    ar: 'اضغط «تشغيل الآن» لتجربتها. يظهر هنا تقرير كل مرة.',
  },
  ranAt: { en: 'When', ar: 'الوقت' },
  why: { en: 'Why', ar: 'السبب' },
  result: { en: 'Result', ar: 'النتيجة' },
  took: { en: 'Took', ar: 'المدة' },
  onSchedule: { en: 'On schedule', ar: 'حسب الجدول' },
  byHand: { en: 'Run by', ar: 'شغّلها' },
  waiting: { en: 'Waiting', ar: 'بالانتظار' },
  running: { en: 'Running', ar: 'تعمل' },
  done: { en: 'Done', ar: 'تمت' },
  failed: { en: 'Failed', ar: 'فشلت' },
  run: { en: 'Run', ar: 'التشغيل' },
  startedBy: { en: 'Started by', ar: 'بدأت بسبب' },
  steps: { en: 'What it used', ar: 'ما استخدمته' },
  noSteps: { en: 'It used no tools.', ar: 'لم تستخدم أي أداة.' },
  report: { en: 'Report', ar: 'التقرير' },
  noReport: { en: 'No report yet.', ar: 'لا يوجد تقرير بعد.' },
  name: { en: 'Name', ar: 'الاسم' },
  nameHint: {
    en: 'Its key shows in Activity as “name (routine)”.',
    ar: 'يظهر مفتاحها في سجل النشاط بالشكل «الاسم (routine)».',
  },
  instructions: { en: 'Instructions', ar: 'التعليمات' },
  instructionsHint: {
    en: 'Write it as you would to a colleague: what to look at, what to do, and what to report.',
    ar: 'اكتبها كما تكتب لزميل: ما الذي يراجعه، وما الذي يفعله، وماذا يذكر في التقرير.',
  },
  everyHour: { en: 'Every hour', ar: 'كل ساعة' },
  everyDay: { en: 'Every day', ar: 'كل يوم' },
  someDays: { en: 'Some days', ar: 'أيام محددة' },
  onEvent: { en: 'When something happens', ar: 'عند حدوث أمر' },
  minute: { en: 'Minutes past the hour', ar: 'الدقيقة من كل ساعة' },
  time: { en: 'Time', ar: 'الوقت' },
  days: { en: 'Days', ar: 'الأيام' },
  event: { en: 'What happens', ar: 'ما الذي يحدث' },
  eventHint: {
    en: 'What happens in the same minute is handled in one run, at most once a minute.',
    ar: 'ما يحدث في الدقيقة نفسها يُعالج في تشغيل واحد، مرة واحدة في الدقيقة على الأكثر.',
  },
  roleHint: {
    en: 'What it may do. Moving money and anything that cannot be undone wait for a person under Agents → Waiting. You can only give a role that allows no more than your own.',
    ar: 'ما يُسمح لها به. تحريك المال وما لا يمكن التراجع عنه ينتظر موافقة شخص في «الوكلاء ← بانتظار الموافقة». يمكنك منح دور لا تتجاوز صلاحياته صلاحياتك فقط.',
  },
  hourly: { en: 'Every hour at :', ar: 'كل ساعة عند الدقيقة ' },
  daily: { en: 'Every day at', ar: 'كل يوم الساعة' },
  weekly: { en: 'at', ar: 'الساعة' },
  today: { en: 'runs in 24 hours', ar: 'مرة تشغيل خلال 24 ساعة' },
} satisfies Record<string, Text>;
const text = routineText;

const KINDS: Kind[] = ['hour', 'day', 'week', 'event'];
const kindLabel: Record<Kind, Text> = {
  hour: text.everyHour,
  day: text.everyDay,
  week: text.someDays,
  event: text.onEvent,
};
const runTones: Record<RunState, Tone> = { waiting: 'waiting', running: 'moving', done: 'good', failed: 'bad' };
/** 2023-01-01 was a Sunday: weekday names in the person's language. */
const weekday = (day: number, language: string) =>
  new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + day));

/** The Routines screen: the list at /routines, one routine and its runs at /routines/<id>. */
export function RoutinesScreen({ rest }: { rest: string[] }) {
  const { at } = useDashboard();
  const all = useApi<Routines>(at('/ai/routines'));
  return rest[0] ? <RoutinePage id={rest[0]} all={all} /> : <RoutineList all={all} />;
}

type Loaded = ReturnType<typeof useApi<Routines>>;

/** A built-in role in the person's language; a store's own roles keep their names. */
function useRoleName() {
  const { say } = useDashboard();
  return (name: string) => (builtInRoles[name] ? say(builtInRoles[name]) : name);
}

function useDescribe() {
  const { say, language } = useDashboard();
  return (routine: Pick<Routine, 'trigger' | 'timeZone'>, events: Routines['events']) => {
    const { trigger } = routine;
    if (trigger.kind === 'event') {
      const found = events.find((event) => event.type === trigger.event);
      return found ? say(found.label) : trigger.event;
    }
    const when =
      trigger.kind === 'hour'
        ? `${say(text.hourly)}${String(trigger.minute).padStart(2, '0')}`
        : trigger.kind === 'day'
          ? `${say(text.daily)} ${trigger.time}`
          : `${trigger.weekdays.map((day) => weekday(day, language)).join(language === 'ar' ? '، ' : ', ')} ${say(text.weekly)} ${trigger.time}`;
    return when;
  };
}

function stateOf(routine: Routine): { tone: Tone; label: Text } {
  if (routine.key.state === 'cancelled') return { tone: 'bad', label: text.keyStopped };
  if (routine.key.state === 'expired') return { tone: 'bad', label: text.keyEnded };
  return routine.paused ? { tone: 'neutral', label: text.paused } : { tone: 'good', label: text.on };
}

function RoutineList({ all }: { all: Loaded }) {
  const { say, time, go, notify, at } = useDashboard();
  const roleName = useRoleName();
  const describe = useDescribe();
  const [making, setMaking] = useState(false);
  const [starting, setStarting] = useState<string>();
  const runNow = async (routine: Routine) => {
    setStarting(routine.id);
    try {
      await api('POST', at(`/ai/routines/${routine.id}/run`));
      notify(say(text.started));
      go(`/routines/${routine.id}`);
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setStarting(undefined);
    }
  };
  return (
    <Page
      title={say(text.title)}
      note={say(text.note)}
      actions={
        <Button look="main" onClick={() => setMaking(true)}>
          <Plus aria-hidden size={16} />
          {say(text.make)}
        </Button>
      }
    >
      <Ready from={all}>
        {({ routines, events }) =>
          routines.length === 0 ? (
            <Panel>
              <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
            </Panel>
          ) : (
            <Panel>
              <ul className="rows">
                {routines.map((routine) => {
                  const state = stateOf(routine);
                  return (
                    <li key={routine.id}>
                      <div>
                        <div className="routine-name">
                          <strong>
                            <Link to={`/routines/${routine.id}`}>{routine.name}</Link>
                          </strong>
                          <Badge tone={state.tone}>{say(state.label)}</Badge>
                        </div>
                        <p className="soft">
                          {describe(routine, events)}
                          {routine.trigger.kind === 'event' ? null : (
                            <>
                              {' '}
                              (<bdi dir="ltr">{routine.timeZone}</bdi>)
                            </>
                          )}{' '}
                          · {roleName(routine.roleName)}
                        </p>
                        <p className="soft">
                          {routine.lastRun ? (
                            <>
                              {say(text.last)} {time(routine.lastRun.startedAt ?? routine.lastRun.runAt)} (
                              {say(text[routine.lastRun.state])})
                            </>
                          ) : (
                            say(text.never)
                          )}
                          {routine.nextAt ? (
                            <>
                              {' '}
                              · {say(text.next)} {time(routine.nextAt)}
                            </>
                          ) : null}
                        </p>
                      </div>
                      <div className="rows-actions">
                        <Button
                          look="quiet"
                          busy={starting === routine.id}
                          disabled={routine.key.state !== 'active'}
                          onClick={() => void runNow(routine)}
                        >
                          {say(text.runNow)}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )
        }
      </Ready>
      {making && all.data ? (
        <RoutineForm
          data={all.data}
          onClose={() => setMaking(false)}
          onSaved={(id) => {
            setMaking(false);
            notify(say(text.saved));
            all.reload();
            if (id) go(`/routines/${id}`);
          }}
        />
      ) : null}
    </Page>
  );
}

function RoutinePage({ id, all }: { id: string; all: Loaded }) {
  const { say, date, time, at, go, notify, query } = useDashboard();
  const roleName = useRoleName();
  const describe = useDescribe();
  const routine = all.data?.routines.find((each) => each.id === id);
  const runs = useList<Run>(at(`/ai/routines/${id}/runs`));
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<'run' | 'pause'>();
  const shown = query.get('run');

  // While a run waits or runs, look again every few seconds.
  const going = runs.data?.some((run) => run.state === 'waiting' || run.state === 'running');
  const { reload } = runs;
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [going, reload]);
  const reloadAll = all.reload;
  useEffect(() => {
    if (going === false) reloadAll();
  }, [going, reloadAll]);

  const back = { to: '/routines', label: say(text.title) };
  if (all.data && !routine) {
    return (
      <Page title={say(text.title)} back={back}>
        <Panel>
          <Empty title={say(text.none)} />
        </Panel>
      </Page>
    );
  }
  if (!routine || !all.data) {
    return (
      <Page title={say(text.title)} back={back}>
        <Ready from={all}>{() => null}</Ready>
      </Page>
    );
  }
  const data = all.data;
  const state = stateOf(routine);
  const works = routine.key.state === 'active';

  const runNow = async () => {
    setBusy('run');
    try {
      await api('POST', at(`/ai/routines/${id}/run`));
      notify(say(text.started));
      runs.reload();
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  const togglePause = async () => {
    setBusy('pause');
    try {
      await api('PUT', at(`/ai/routines/${id}`), { ...inputOf(routine), paused: !routine.paused });
      notify(say(routine.paused ? text.resumed : text.pausedDone));
      all.reload();
      runs.reload();
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const columns: Column<Run>[] = [
    { label: say(text.ranAt), show: (run) => time(run.startedAt ?? run.runAt) },
    {
      label: say(text.why),
      wide: true,
      show: (run) => <Reason run={run} routine={routine} events={data.events} />,
    },
    {
      label: say(text.result),
      show: (run) => (
        <div className="run-result">
          <Badge tone={runTones[run.state]}>{say(text[run.state])}</Badge>
          {run.summary || run.message ? (
            <span className="soft" dir="auto">
              {run.state === 'failed' ? run.message : run.summary}
            </span>
          ) : null}
        </div>
      ),
    },
    { label: say(text.took), end: true, wide: true, show: (run) => <Took run={run} /> },
  ];

  return (
    <Page
      title={routine.name}
      back={back}
      actions={
        <>
          <Button look="quiet" onClick={() => setRemoving(true)}>
            {say(text.remove)}
          </Button>
          <Button busy={busy === 'pause'} disabled={!works} onClick={() => void togglePause()}>
            {say(routine.paused ? text.resume : text.pause)}
          </Button>
          <Button onClick={() => setEditing(true)}>{say(text.edit)}</Button>
          <Button look="main" busy={busy === 'run'} disabled={!works} onClick={() => void runNow()}>
            {say(text.runNow)}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Panel title={say(text.about)} action={<Badge tone={state.tone}>{say(state.label)}</Badge>}>
          <div className="panel-body stack routine-about">
            {works ? null : (
              <p className="form-error" role="alert">
                {say(text.keyNote)}
              </p>
            )}
            <p className="routine-instructions" dir="auto">
              {routine.instructions}
            </p>
            <Facts
              items={[
                [say(text.when), describe(routine, data.events)],
                ...(routine.trigger.kind === 'event'
                  ? []
                  : [
                      [
                        say(text.zone),
                        <bdi key="z" dir="ltr">
                          {routine.timeZone}
                        </bdi>,
                      ] as [string, ReactNode],
                    ]),
                [say(text.next), routine.nextAt ? time(routine.nextAt) : '–'],
                [say(text.role), roleName(routine.roleName)],
                [say(text.madeBy), <bdi key="m">{routine.madeBy}</bdi>],
                [say(text.keyEnds), date(routine.key.expiresAt)],
              ]}
            />
          </div>
        </Panel>
        <Panel title={say(text.runs)}>
          <List
            label={say(text.runs)}
            from={runs}
            columns={columns}
            open={(run) => `/routines/${id}?run=${run.id}`}
            empty={<Empty title={say(text.noRuns)}>{say(text.noRunsNote)}</Empty>}
          />
        </Panel>
      </div>
      {shown ? (
        <RunDialog
          runId={shown}
          routine={routine}
          events={data.events}
          onClose={() => go(`/routines/${id}`, { replace: true })}
        />
      ) : null}
      {editing ? (
        <RoutineForm
          data={data}
          routine={routine}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            notify(say(text.saved));
            all.reload();
          }}
        />
      ) : null}
      {removing ? (
        <Dialog title={`${say(text.remove)}: ${routine.name}`} onClose={() => setRemoving(false)}>
          <Form
            look="danger"
            saveLabel={say(text.remove)}
            onCancel={() => setRemoving(false)}
            save={async () => {
              await api('DELETE', at(`/ai/routines/${id}`));
              notify(say(text.removed));
              all.reload();
              go('/routines', { replace: true });
            }}
          >
            {() => (
              <p>
                <bdi>{routine.name}</bdi> {say(text.removeNote)}
              </p>
            )}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}

function Reason({ run, routine, events }: { run: Run; routine: Routine; events: Routines['events'] }) {
  const { say, number } = useDashboard();
  const describe = useDescribe();
  if (run.reason === 'now') {
    return (
      <>
        {say(text.byHand)} <bdi>{run.startedBy}</bdi>
      </>
    );
  }
  if (run.reason === 'schedule') return <>{say(text.onSchedule)}</>;
  return (
    <>
      {describe(routine, events)}
      {run.eventCount > 1 ? ` × ${number(run.eventCount)}` : null}
    </>
  );
}

function Took({ run }: { run: Run }) {
  const { number, language } = useDashboard();
  if (!run.startedAt || !run.endedAt) return <>–</>;
  const seconds = Math.max(1, Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000));
  return (
    <span className="nowrap">
      {number(seconds)} {language === 'ar' ? 'ث' : 's'}
    </span>
  );
}

function RunDialog({
  runId,
  routine,
  events,
  onClose,
}: {
  runId: string;
  routine: Routine;
  events: Routines['events'];
  onClose: () => void;
}) {
  const { say, at, time } = useDashboard();
  const run = useApi<FullRun>(at(`/ai/routines/runs/${runId}`));
  return (
    <Dialog title={`${say(text.run)}: ${routine.name}`} onClose={onClose}>
      <div className="run-view">
        <Ready from={run}>
          {(found) => (
            <>
              <Facts
                items={[
                  [say(text.ranAt), time(found.startedAt ?? found.runAt)],
                  [say(text.why), <Reason key="r" run={found} routine={routine} events={events} />],
                  [
                    say(text.result),
                    <Badge key="b" tone={runTones[found.state]}>
                      {say(text[found.state])}
                    </Badge>,
                  ],
                  [say(text.took), <Took key="t" run={found} />],
                ]}
              />
              {found.events.length > 0 ? (
                <section>
                  <h3>{say(text.startedBy)}</h3>
                  <ul className="run-events" dir="ltr">
                    {found.events.map((event) => (
                      <li key={event.id}>
                        <code>{event.type}</code> {Object.values(event.payload).join(' · ')}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <section>
                <h3>{say(text.steps)}</h3>
                {found.steps.length === 0 ? (
                  <p className="soft">{say(text.noSteps)}</p>
                ) : (
                  <ol className="run-steps">
                    {found.steps.map((step, index) => (
                      <li key={index} data-failed={step.failed || undefined}>
                        {step.failed ? <X aria-hidden size={14} /> : <Check aria-hidden size={14} />}
                        <span dir="auto">{step.title}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <section>
                <h3>{say(text.report)}</h3>
                {found.state === 'failed' ? (
                  <p className="form-error" role="alert" dir="auto">
                    {found.message}
                  </p>
                ) : found.answer ? (
                  <Answer text={found.answer} />
                ) : (
                  <p className="soft">{say(text.noReport)}</p>
                )}
              </section>
            </>
          )}
        </Ready>
      </div>
    </Dialog>
  );
}

/** What the API takes to save a routine as it is. */
function inputOf(routine: Routine) {
  return {
    name: routine.name,
    instructions: routine.instructions,
    roleId: routine.roleId,
    timeZone: routine.timeZone,
    trigger: routine.trigger,
    paused: routine.paused,
  };
}

function RoutineForm({
  data,
  routine,
  onClose,
  onSaved,
}: {
  data: Routines;
  routine?: Routine;
  onClose: () => void;
  onSaved: (id?: string) => void;
}) {
  const { say, at, language, store } = useDashboard();
  const roleName = useRoleName();
  const given = data.roles.filter((role) => role.mayGive);
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone');
    return all.includes('UTC') ? all : ['UTC', ...all];
  }, []);
  const trigger = routine?.trigger;
  const [input, setInput] = useState({
    name: routine?.name ?? '',
    instructions: routine?.instructions ?? '',
    roleId: routine?.roleId ?? (given.find((role) => role.name === 'Viewer') ?? given[0])?.id ?? '',
    // A new routine runs on the store's clock; the person can pick another.
    timeZone: routine?.timeZone ?? store.timeZone,
    kind: (trigger?.kind ?? 'day') as Kind,
    minute: String(trigger?.kind === 'hour' ? trigger.minute : 0),
    time: trigger && 'time' in trigger ? trigger.time : '08:00',
    weekdays: trigger?.kind === 'week' ? trigger.weekdays : [1, 2, 3, 4, 5],
    event: trigger?.kind === 'event' ? trigger.event : (data.events[0]?.type ?? ''),
  });
  const set = (next: Partial<typeof input>) => setInput({ ...input, ...next });
  const triggerOf = (): Trigger =>
    input.kind === 'hour'
      ? { kind: 'hour', minute: Number(input.minute) }
      : input.kind === 'day'
        ? { kind: 'day', time: input.time }
        : input.kind === 'week'
          ? { kind: 'week', time: input.time, weekdays: input.weekdays }
          : { kind: 'event', event: input.event };
  const kinds = data.events.length > 0 ? KINDS : KINDS.filter((kind) => kind !== 'event');

  return (
    <Dialog title={routine ? `${say(text.edit)}: ${routine.name}` : say(text.make)} onClose={onClose}>
      <Form
        saveLabel={say(routine ? text.save : text.make)}
        onCancel={onClose}
        save={async () => {
          const body = {
            name: input.name,
            instructions: input.instructions,
            roleId: input.roleId,
            timeZone: input.timeZone,
            trigger: triggerOf(),
            paused: routine?.paused ?? false,
          };
          if (routine) {
            await api('PUT', at(`/ai/routines/${routine.id}`), body);
            onSaved();
          } else {
            onSaved((await api<{ id: string }>('POST', at('/ai/routines'), body)).id);
          }
        }}
      >
        {(errors) => (
          <>
            <Field label={say(text.name)} hint={say(text.nameHint)} error={errors['name']}>
              {(props) => (
                <input
                  {...props}
                  maxLength={48}
                  value={input.name}
                  onChange={(event) => set({ name: event.target.value })}
                />
              )}
            </Field>
            <Field label={say(text.instructions)} hint={say(text.instructionsHint)} error={errors['instructions']}>
              {(props) => (
                <textarea
                  {...props}
                  rows={5}
                  maxLength={2000}
                  dir="auto"
                  value={input.instructions}
                  onChange={(event) => set({ instructions: event.target.value })}
                />
              )}
            </Field>
            <fieldset className="plain">
              <legend className="legend">{say(text.when)}</legend>
              <Choices
                label={say(text.when)}
                value={input.kind}
                options={kinds.map((kind) => ({ value: kind, label: say(kindLabel[kind]) }))}
                onChange={(kind) => set({ kind })}
              />
            </fieldset>
            {input.kind === 'hour' ? (
              <Field label={say(text.minute)} error={errors['trigger.minute']}>
                {(props) => (
                  <input
                    {...props}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={59}
                    value={input.minute}
                    onChange={(event) => set({ minute: event.target.value })}
                  />
                )}
              </Field>
            ) : null}
            {input.kind === 'week' ? (
              <fieldset className="plain">
                <legend className="legend">{say(text.days)}</legend>
                <div className="weekdays">
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                    <label key={day} className="check">
                      <input
                        type="checkbox"
                        checked={input.weekdays.includes(day)}
                        onChange={(event) =>
                          set({
                            weekdays: event.target.checked
                              ? [...input.weekdays, day]
                              : input.weekdays.filter((each) => each !== day),
                          })
                        }
                      />
                      {weekday(day, language)}
                    </label>
                  ))}
                </div>
                {errors['trigger.weekdays'] ? (
                  <p className="form-error" role="alert">
                    {errors['trigger.weekdays']}
                  </p>
                ) : null}
              </fieldset>
            ) : null}
            {input.kind === 'day' || input.kind === 'week' ? (
              <Field label={say(text.time)} error={errors['trigger.time']}>
                {(props) => (
                  <input
                    {...props}
                    type="time"
                    dir="ltr"
                    value={input.time}
                    onChange={(event) => set({ time: event.target.value })}
                  />
                )}
              </Field>
            ) : null}
            {input.kind === 'event' ? (
              <Field label={say(text.event)} hint={say(text.eventHint)} error={errors['trigger.event']}>
                {(props) => (
                  <Select {...props} value={input.event} onChange={(event) => set({ event: event.target.value })}>
                    {data.events.map((event) => (
                      <option key={event.type} value={event.type}>
                        {say(event.label)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : (
              <Field label={say(text.zone)} error={errors['timeZone']}>
                {(props) => (
                  <Select {...props} value={input.timeZone} onChange={(event) => set({ timeZone: event.target.value })}>
                    {zones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <Field label={say(text.role)} hint={say(text.roleHint)} error={errors['roleId']}>
              {(props) => (
                <Select {...props} value={input.roleId} onChange={(event) => set({ roleId: event.target.value })}>
                  {data.roles.map((role) => (
                    <option key={role.id} value={role.id} disabled={!role.mayGive}>
                      {role.builtIn ? roleName(role.name) : role.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </>
        )}
      </Form>
    </Dialog>
  );
}
