import {
  api,
  Badge,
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
  Problem,
  Select,
  useApi,
  useDashboard,
  type Language,
  type Text,
  type Tone,
} from '@commerce/ui';
import { Pause, Pencil, Play, Send, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ReportSummary } from './Reports.js';

const text = {
  scheduled: { en: 'Scheduled', ar: 'المجدولة' },
  schedule: { en: 'Send on a schedule', ar: 'إرسال حسب جدول' },
  scheduleNote: {
    en: 'This report, grouped and narrowed as it is now, sent to people in the team.',
    ar: 'هذا التقرير، بالتجميع والتصفية الحالية، يُرسل إلى أشخاص من الفريق.',
  },
  none: { en: 'No reports are sent on a schedule yet', ar: 'لا تُرسل أي تقارير حسب جدول بعد' },
  noneNote: {
    en: 'Open a report and choose Send on a schedule: every day, week or month, by email or WhatsApp.',
    ar: 'افتح تقريرًا واختر «إرسال حسب جدول»: كل يوم أو أسبوع أو شهر، بالبريد أو واتساب.',
  },
  name: { en: 'Name', ar: 'الاسم' },
  report: { en: 'Report', ar: 'التقرير' },
  groupedBy: { en: 'Grouped by', ar: 'مجمّع حسب' },
  when: { en: 'When', ar: 'متى' },
  next: { en: 'Next send', ar: 'الإرسال التالي' },
  last: { en: 'Last send', ar: 'آخر إرسال' },
  paused: { en: 'Paused', ar: 'متوقف' },
  sent: { en: 'Sent', ar: 'أُرسل' },
  failed: { en: 'Failed', ar: 'فشل' },
  waiting: { en: 'On its way', ar: 'قيد الإرسال' },
  never: { en: 'Not sent yet', ar: 'لم يُرسل بعد' },
  gone: { en: 'You can’t see this report', ar: 'لا يمكنك رؤية هذا التقرير' },
  every: { en: 'How often', ar: 'كم مرة' },
  day: { en: 'Every day', ar: 'كل يوم' },
  week: { en: 'Every week', ar: 'كل أسبوع' },
  month: { en: 'Every month', ar: 'كل شهر' },
  days: { en: 'On', ar: 'في' },
  time: { en: 'At', ar: 'الساعة' },
  timeNote: { en: 'On the store’s clock', ar: 'بتوقيت المتجر' },
  about: {
    day: {
      en: 'Each send is about yesterday, set beside the day before.',
      ar: 'كل إرسال عن أمس، مقارنة باليوم الذي قبله.',
    },
    week: {
      en: 'Each send is about last week, Monday to Sunday, set beside the week before.',
      ar: 'كل إرسال عن الأسبوع الماضي من الاثنين إلى الأحد، مقارنة بالأسبوع الذي قبله.',
    },
    month: {
      en: 'It goes on the 1st, about last month, set beside the month before.',
      ar: 'يُرسل في اليوم الأول عن الشهر الماضي، مقارنة بالشهر الذي قبله.',
    },
  },
  by: { en: 'Send by', ar: 'الإرسال عبر' },
  email: { en: 'Email, with the Excel file', ar: 'البريد، مع ملف Excel' },
  emailShort: { en: 'Email', ar: 'البريد' },
  whatsapp: { en: 'WhatsApp', ar: 'واتساب' },
  language: { en: 'Language', ar: 'اللغة' },
  people: { en: 'People', ar: 'الأشخاص' },
  peopleNote: {
    en: 'People in the team whose role may read this report.',
    ar: 'أشخاص من الفريق يسمح لهم دورهم بقراءة هذا التقرير.',
  },
  cannotRead: { en: 'Their role cannot read this report', ar: 'دوره لا يسمح بقراءة هذا التقرير' },
  noWhatsapp: { en: 'No WhatsApp number yet', ar: 'لا يوجد رقم واتساب بعد' },
  leftTeam: { en: 'No longer in the team', ar: 'لم يعد في الفريق' },
  make: { en: 'Start sending', ar: 'بدء الإرسال' },
  save: { en: 'Save', ar: 'حفظ' },
  made: { en: 'It will be sent as scheduled', ar: 'سيُرسل حسب الجدول' },
  saved: { en: 'Schedule saved', ar: 'تم حفظ الجدول' },
  edit: { en: 'Edit', ar: 'تعديل' },
  sendNow: { en: 'Send now', ar: 'إرسال الآن' },
  sending: { en: 'It goes in a moment', ar: 'سيُرسل بعد لحظات' },
  pause: { en: 'Pause', ar: 'إيقاف مؤقت' },
  resume: { en: 'Start again', ar: 'استئناف' },
  remove: { en: 'Delete', ar: 'حذف' },
  removeTitle: { en: 'Stop sending this report?', ar: 'إيقاف إرسال هذا التقرير؟' },
  removeNote: {
    en: 'Nobody gets it any more, and the schedule and its sends are forgotten. The report itself stays.',
    ar: 'لن يصل إلى أحد بعد الآن، وسيُحذف الجدول وسجل إرساله. يبقى التقرير نفسه.',
  },
  removed: { en: 'Schedule deleted', ar: 'تم حذف الجدول' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  madeBy: { en: 'Read with the rights of', ar: 'يُقرأ بصلاحيات' },
  sends: { en: 'Last sends', ar: 'آخر عمليات الإرسال' },
  noSends: { en: 'Nothing sent yet', ar: 'لم يُرسل شيء بعد' },
  due: { en: 'Due', ar: 'الموعد' },
  why: { en: 'Started', ar: 'البدء' },
  bySchedule: { en: 'On schedule', ar: 'حسب الجدول' },
  byHand: { en: 'Sent now', ar: 'إرسال يدوي' },
  state: { en: 'State', ar: 'الحالة' },
  messages: { en: 'Messages', ar: 'الرسائل' },
  leftOut: { en: 'Left out', ar: 'لم يصلهم' },
  someone: { en: 'Someone who left the team', ar: 'شخص غادر الفريق' },
  whys: {
    'left-the-team': { en: 'left the team', ar: 'غادر الفريق' },
    'cannot-read': { en: 'role cannot read it', ar: 'دوره لا يسمح بقراءته' },
    'no-whatsapp': { en: 'no WhatsApp number', ar: 'لا يوجد رقم واتساب' },
    'no-service': { en: 'no message service is on', ar: 'لا توجد خدمة رسائل مفعّلة' },
  },
  tries: { en: 'tries', ar: 'محاولات' },
  problems: {
    'schedule-gone': { en: 'The schedule is gone.', ar: 'لم يعد الجدول موجودًا.' },
    'maker-left': {
      en: 'The person who made this schedule is no longer in the team. Someone who may read the report can change it to take it over.',
      ar: 'من أنشأ هذا الجدول لم يعد في الفريق. يمكن لمن يحق له قراءة التقرير تعديله ليتولاه.',
    },
    'maker-cannot-read': {
      en: 'The role of whoever made this schedule can no longer read the report as it is set, or its app is off. Someone who may read it can change the schedule to take it over.',
      ar: 'دور من أنشأ هذا الجدول لم يعد يسمح بقراءة التقرير كما هو مضبوط، أو أن تطبيقه متوقف. يمكن لمن يحق له قراءته تعديل الجدول ليتولاه.',
    },
    'reached-nobody': {
      en: 'It reached nobody: see who was left out, and why.',
      ar: 'لم يصل إلى أحد: انظر من لم يصلهم ولماذا.',
    },
    'not-worked-out': {
      en: 'The report could not be worked out. It is tried again.',
      ar: 'تعذّر إعداد التقرير. ستُعاد المحاولة.',
    },
  },
  pausedBy: { en: 'Paused by the platform', ar: 'أوقفته المنصة' },
  back: { en: 'Scheduled reports', ar: 'التقارير المجدولة' },
  noService: {
    en: 'Messages go through the store’s message services, under Services.',
    ar: 'تُرسل الرسائل عبر خدمات الرسائل في المتجر، ضمن «الخدمات».',
  },
} satisfies Record<string, Text | Record<string, Text>>;

type Every = 'day' | 'week' | 'month';
type Channel = 'email' | 'whatsapp';
interface SendInfo {
  id: string;
  dueAt: string;
  reason: 'schedule' | 'now';
  state: 'waiting' | 'sent' | 'failed';
  tries: number;
  error: string | null;
  problem: keyof typeof text.problems | null;
  sentAt: string | null;
  delivered: number;
  skipped: { name: string; channel?: Channel; why: keyof typeof text.whys }[];
}
interface Recipient {
  userId: string;
  name: string;
  inTeam: boolean;
  canRead: boolean;
  hasWhatsapp: boolean;
}
export interface ScheduleInfo {
  id: string;
  name: string;
  reportId: string;
  reportLabel: Text | null;
  view: { group?: string; show: string[]; filters: Record<string, string[]> };
  every: Every;
  time: string;
  weekdays: number[];
  channels: Channel[];
  recipients: Recipient[];
  language: Language;
  paused: boolean;
  pausedWhy: string | null;
  pausedProblem: keyof typeof text.problems | null;
  timeZone: string;
  nextAt: string | null;
  madeByName: string;
  last: SendInfo | null;
}
interface Detail extends ScheduleInfo {
  sends: SendInfo[];
}

/** Monday first, as a working week reads. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const locale = (language: Language) => (language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');
const dayName = (day: number, language: Language, width: 'short' | 'long' = 'short') =>
  // 7 January 2024 was a Sunday.
  new Intl.DateTimeFormat(locale(language), { weekday: width, timeZone: 'UTC' }).format(Date.UTC(2024, 0, 7 + day));

/** "Every day at 08:00", "Every week on Sun, Thu at 08:00", "Every month on the 1st at 08:00". */
export function whenOf(schedule: Pick<ScheduleInfo, 'every' | 'time' | 'weekdays'>, language: Language) {
  const at = language === 'ar' ? `الساعة ${schedule.time}` : `at ${schedule.time}`;
  if (schedule.every === 'day') return language === 'ar' ? `كل يوم ${at}` : `Every day ${at}`;
  if (schedule.every === 'month') return language === 'ar' ? `أول كل شهر ${at}` : `On the 1st of every month ${at}`;
  const days = WEEK.filter((day) => schedule.weekdays.includes(day))
    .map((day) => dayName(day, language))
    .join(language === 'ar' ? '، ' : ', ');
  return language === 'ar' ? `كل أسبوع يوم ${days} ${at}` : `Every week on ${days} ${at}`;
}

/** A moment on the store's clock, as "24 Dec 2026, 08:00". */
const momentIn = (iso: string, zone: string, language: Language) =>
  new Intl.DateTimeFormat(locale(language), { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

const TONES: Record<SendInfo['state'], Tone> = { sent: 'good', failed: 'bad', waiting: 'moving' };

function SendBadge({ send }: { send: SendInfo | null }) {
  const { say } = useDashboard();
  if (!send) return <span className="report-soft">{say(text.never)}</span>;
  return <Badge tone={TONES[send.state]}>{say(text[send.state])}</Badge>;
}

/** The Scheduled tab of Reports: every schedule, when it goes next and how its last send went. */
export function ScheduleList() {
  const { say, at, language } = useDashboard();
  const list = useApi<ScheduleInfo[]>(at('/report-schedules'));
  return (
    <Panel>
      <List
        label={say(text.scheduled)}
        from={{ ...list, more: undefined, loadingMore: false }}
        open={(row) => `/reports/schedules/${row.id}`}
        empty={<Empty title={say(text.none)}>{say(text.noneNote)}</Empty>}
        columns={[
          { label: say(text.name), show: (row) => <bdi>{row.name}</bdi> },
          {
            label: say(text.report),
            show: (row) => (row.reportLabel ? say(row.reportLabel) : say(text.gone)),
            wide: true,
          },
          { label: say(text.when), show: (row) => <span className="wrap">{whenOf(row, language)}</span>, wide: true },
          {
            label: say(text.next),
            show: (row) =>
              row.nextAt ? momentIn(row.nextAt, row.timeZone, language) : <Badge>{say(text.paused)}</Badge>,
          },
          { label: say(text.last), show: (row) => <SendBadge send={row.last} />, end: true },
        ]}
      />
    </Panel>
  );
}

/** One schedule: what it sends, to whom and when, its last sends, and what can be done with it. */
export function OneSchedule({ id }: { id: string }) {
  const { say, at, language, can, go, notify } = useDashboard();
  const detail = useApi<Detail>(at(`/report-schedules/${id}`));
  const reports = useApi<ReportSummary[]>(at('/reports'));
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = { to: '/reports?tab=scheduled', label: say(text.back) };
  if (detail.error && !detail.data) {
    return (
      <Page title={say(text.scheduled)} back={back}>
        <Problem error={detail.error} retry={detail.reload} />
      </Page>
    );
  }
  const schedule = detail.data;
  if (!schedule) {
    return (
      <Page title={<span className="blank blank-title" />} back={back}>
        <div className="panel report-waiting" aria-busy />
      </Page>
    );
  }
  const report = reports.data?.find((each) => each.id === schedule.reportId);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      notify(done);
      detail.reload();
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const page = new URLSearchParams();
  if (schedule.view.group) page.set('group', schedule.view.group);
  if (schedule.view.show.length > 0) page.set('show', schedule.view.show.join(','));
  for (const [filter, values] of Object.entries(schedule.view.filters)) page.append('filter', `${filter}:${values}`);
  const people = schedule.recipients.map((person) => {
    const notes = [
      !person.inTeam ? say(text.leftTeam) : !person.canRead ? say(text.cannotRead) : undefined,
      person.inTeam && schedule.channels.includes('whatsapp') && !person.hasWhatsapp ? say(text.noWhatsapp) : undefined,
    ].filter(Boolean);
    return (
      <li key={person.userId}>
        <bdi>{person.inTeam ? person.name : say(text.someone)}</bdi>
        {notes.length > 0 ? <small> · {notes.join(' · ')}</small> : null}
      </li>
    );
  });
  const facts: [string, ReactNode][] = [
    [
      say(text.report),
      schedule.reportLabel ? (
        <Link to={`/reports/${schedule.reportId}?${page}`}>{say(schedule.reportLabel)}</Link>
      ) : (
        say(text.gone)
      ),
    ],
    ...(report
      ? ([
          [
            say(text.groupedBy),
            say((report.groups.find((each) => each.id === schedule.view.group) ?? report.groups[0]!).label),
          ],
        ] as [string, ReactNode][])
      : []),
    [say(text.when), `${whenOf(schedule, language)} (${schedule.timeZone})`],
    [say(text.next), schedule.nextAt ? momentIn(schedule.nextAt, schedule.timeZone, language) : say(text.paused)],
    [
      say(text.by),
      schedule.channels
        .map((channel) => say(text[channel === 'email' ? 'emailShort' : 'whatsapp']))
        .join(language === 'ar' ? '، ' : ', '),
    ],
    [say(text.language), schedule.language === 'ar' ? 'العربية' : 'English'],
    [say(text.people), <ul className="schedule-people">{people}</ul>],
    [say(text.madeBy), <bdi>{schedule.madeByName}</bdi>],
  ];
  return (
    <Page
      title={<bdi>{schedule.name}</bdi>}
      note={say(text.noService)}
      back={back}
      actions={
        can('reports.schedule') ? (
          <>
            <Button
              busy={busy}
              onClick={() => void run(() => api('POST', at(`/report-schedules/${id}/send`)), say(text.sending))}
            >
              <Send aria-hidden size={15} className="flip" />
              {say(text.sendNow)}
            </Button>
            <Button
              busy={busy}
              onClick={() =>
                void run(
                  () => api('PATCH', at(`/report-schedules/${id}`), { paused: !schedule.paused }),
                  say(text.saved),
                )
              }
            >
              {schedule.paused ? <Play aria-hidden size={15} className="flip" /> : <Pause aria-hidden size={15} />}
              {say(schedule.paused ? text.resume : text.pause)}
            </Button>
            {report ? (
              <Button onClick={() => setEditing(true)}>
                <Pencil aria-hidden size={15} />
                {say(text.edit)}
              </Button>
            ) : null}
            <Button
              look="quiet"
              aria-label={say(text.remove)}
              title={say(text.remove)}
              onClick={() => setRemoving(true)}
            >
              <Trash2 aria-hidden size={15} />
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="stack">
        {schedule.paused && schedule.pausedWhy ? (
          <div className="panel schedule-paused" role="status">
            <strong>{say(text.pausedBy)}</strong>
            <p>{schedule.pausedProblem ? say(text.problems[schedule.pausedProblem]) : schedule.pausedWhy}</p>
          </div>
        ) : null}
        <Panel>
          <div className="panel-body">
            <Facts items={facts} />
          </div>
        </Panel>
        <Panel title={say(text.sends)}>
          <List
            label={say(text.sends)}
            from={{
              data: schedule.sends,
              error: undefined,
              loading: detail.loading,
              reload: detail.reload,
              more: undefined,
              loadingMore: false,
            }}
            empty={<Empty title={say(text.noSends)} />}
            columns={[
              { label: say(text.due), show: (send) => momentIn(send.dueAt, schedule.timeZone, language) },
              {
                label: say(text.why),
                show: (send) => say(send.reason === 'now' ? text.byHand : text.bySchedule),
                wide: true,
              },
              {
                label: say(text.state),
                show: (send) => (
                  <span className="schedule-state">
                    <Badge tone={TONES[send.state]}>{say(text[send.state])}</Badge>
                    {send.tries > 1 ? (
                      <small>
                        {send.tries} {say(text.tries)}
                      </small>
                    ) : null}
                  </span>
                ),
              },
              { label: say(text.messages), show: (send) => send.delivered, end: true, wide: true },
              {
                label: say(text.leftOut),
                show: (send) => (
                  <span className="wrap">
                    {[
                      ...send.skipped.map(
                        (each) =>
                          `${each.name || say(text.someone)}${each.channel ? ` (${say(text[each.channel === 'email' ? 'emailShort' : 'whatsapp'])})` : ''}: ${say(text.whys[each.why])}`,
                      ),
                      ...(send.problem ? [say(text.problems[send.problem])] : send.error ? [send.error] : []),
                    ].join(' · ') || '–'}
                  </span>
                ),
              },
            ]}
          />
        </Panel>
      </div>
      {editing && report ? (
        <ScheduleDialog
          report={report}
          schedule={schedule}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            detail.reload();
          }}
        />
      ) : null}
      {removing ? (
        <Dialog title={say(text.removeTitle)} onClose={() => setRemoving(false)}>
          <Form
            saveLabel={say(text.remove)}
            look="danger"
            onCancel={() => setRemoving(false)}
            save={async () => {
              await api('DELETE', at(`/report-schedules/${id}`));
              notify(say(text.removed));
              go('/reports?tab=scheduled');
            }}
          >
            {() => <p>{say(text.removeNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}

/**
 * Making a schedule from a report as it is shown, or changing one: how often and when, by what, in which language and
 * to whom. People whose role cannot read the report are shown but cannot be chosen.
 */
export function ScheduleDialog({
  report,
  view,
  schedule,
  onClose,
  onSaved,
}: {
  report: ReportSummary;
  view?: ScheduleInfo['view'];
  schedule?: ScheduleInfo;
  onClose: () => void;
  onSaved: (saved: ScheduleInfo) => void;
}) {
  const { say, at, language, store, notify } = useDashboard();
  const team = useApi<Recipient[]>(at(`/report-schedules/recipients?report=${encodeURIComponent(report.id)}`));
  const [name, setName] = useState(schedule?.name ?? say(report.label));
  const [every, setEvery] = useState<Every>(schedule?.every ?? 'week');
  const [weekdays, setWeekdays] = useState<number[]>(schedule?.weekdays.length ? schedule.weekdays : [1]);
  const [time, setTime] = useState(schedule?.time ?? '08:00');
  const [channels, setChannels] = useState<Channel[]>(schedule?.channels ?? ['email']);
  const [sendIn, setSendIn] = useState<Language>(schedule?.language ?? language);
  const [chosen, setChosen] = useState<string[]>(schedule?.recipients.map((each) => each.userId) ?? []);
  const toggle = <T,>(list: T[], item: T) =>
    list.includes(item) ? list.filter((each) => each !== item) : [...list, item];
  return (
    <Dialog title={schedule ? say(text.edit) : say(text.schedule)} onClose={onClose}>
      <Form
        saveLabel={say(schedule ? text.save : text.make)}
        onCancel={onClose}
        save={async () => {
          const body = {
            name,
            every,
            weekdays: every === 'week' ? weekdays : [],
            time,
            channels,
            language: sendIn,
            recipients: chosen,
          };
          const saved = schedule
            ? await api<ScheduleInfo>('PATCH', at(`/report-schedules/${schedule.id}`), body)
            : await api<ScheduleInfo>('POST', at('/report-schedules'), { ...body, reportId: report.id, view });
          notify(say(schedule ? text.saved : text.made));
          onSaved(saved);
        }}
      >
        {(errors) => (
          <>
            {schedule ? null : <p className="report-soft">{say(text.scheduleNote)}</p>}
            <Field label={say(text.name)} error={errors['name']}>
              {(props) => (
                <input {...props} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
              )}
            </Field>
            <div className="field">
              <span className="legend">{say(text.every)}</span>
              <Choices
                label={say(text.every)}
                value={every}
                options={(['day', 'week', 'month'] as const).map((each) => ({ value: each, label: say(text[each]) }))}
                onChange={setEvery}
              />
              <p className="report-soft">{say(text.about[every])}</p>
            </div>
            {every === 'week' ? (
              <fieldset className="plain schedule-picks">
                <legend className="legend">{say(text.days)}</legend>
                <div className="picks-row">
                  {WEEK.map((day) => (
                    <label key={day} className="check">
                      <input
                        type="checkbox"
                        checked={weekdays.includes(day)}
                        onChange={() => setWeekdays(toggle(weekdays, day))}
                      />
                      {dayName(day, language, 'short')}
                    </label>
                  ))}
                </div>
                {errors['weekdays'] ? <p className="form-error">{errors['weekdays']}</p> : null}
              </fieldset>
            ) : null}
            <Field label={say(text.time)} hint={`${say(text.timeNote)} (${store.timeZone})`} error={errors['time']}>
              {(props) => (
                <input
                  {...props}
                  type="time"
                  step={60}
                  value={time}
                  onChange={(event) => event.target.value && setTime(event.target.value)}
                />
              )}
            </Field>
            <fieldset className="plain schedule-picks">
              <legend className="legend">{say(text.by)}</legend>
              <div className="picks-row">
                {(['email', 'whatsapp'] as const).map((channel) => (
                  <label key={channel} className="check">
                    <input
                      type="checkbox"
                      checked={channels.includes(channel)}
                      disabled={channels.length === 1 && channels.includes(channel)}
                      onChange={() => setChannels(toggle(channels, channel))}
                    />
                    {say(channel === 'email' ? text.email : text.whatsapp)}
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label={say(text.language)}>
              {(props) => (
                <Select
                  {...props}
                  value={sendIn}
                  onChange={(event) => setSendIn(event.target.value === 'ar' ? 'ar' : 'en')}
                >
                  <option value="en">English</option>
                  <option value="ar">العربية</option>
                </Select>
              )}
            </Field>
            <fieldset className="plain schedule-picks">
              <legend className="legend">{say(text.people)}</legend>
              <p className="report-soft">{say(text.peopleNote)}</p>
              {team.error ? <Problem error={team.error} retry={team.reload} /> : null}
              <div className="picks">
                {(team.data ?? []).map((person) => (
                  <label key={person.userId} className="check">
                    <input
                      type="checkbox"
                      checked={chosen.includes(person.userId)}
                      disabled={!person.canRead && !chosen.includes(person.userId)}
                      onChange={() => setChosen(toggle(chosen, person.userId))}
                    />
                    <span>
                      <bdi>{person.name}</bdi>
                      {!person.canRead ? (
                        <small>{say(text.cannotRead)}</small>
                      ) : channels.includes('whatsapp') && !person.hasWhatsapp ? (
                        <small>{say(text.noWhatsapp)}</small>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
              {errors['recipients'] ? <p className="form-error">{errors['recipients']}</p> : null}
            </fieldset>
          </>
        )}
      </Form>
    </Dialog>
  );
}
