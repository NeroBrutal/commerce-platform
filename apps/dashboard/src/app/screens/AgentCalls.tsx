import {
  Badge,
  Choices,
  Empty,
  Link,
  List,
  Panel,
  queryOf,
  Select,
  useApi,
  useDashboard,
  useList,
  type Text,
  type Tone,
} from '@commerce/ui';
import { useState } from 'react';

type Result = 'done' | 'refused' | 'failed' | 'waiting';
interface Call {
  id: string;
  keyId: string;
  keyName: string;
  action: string;
  summary: string;
  risk: string;
  result: Result;
  status: number | null;
  code: string | null;
  requestId: string | null;
  agentRequestId: string | null;
  agentRequestStatus: string | null;
  ms: number;
  at: string;
}

const PERIODS = { day: 1, week: 7, month: 30, all: 90 } as const;
type Period = keyof typeof PERIODS;

const text = {
  calls: { en: 'Calls', ar: 'الطلبات' },
  result: { en: 'Result', ar: 'النتيجة' },
  all: { en: 'All', ar: 'الكل' },
  done: { en: 'Done', ar: 'تم' },
  refused: { en: 'Refused', ar: 'مرفوض' },
  failed: { en: 'Failed', ar: 'فشل' },
  waiting: { en: 'Waiting', ar: 'بانتظار الموافقة' },
  key: { en: 'Key', ar: 'المفتاح' },
  allKeys: { en: 'All keys', ar: 'كل المفاتيح' },
  period: { en: 'When', ar: 'الفترة' },
  day: { en: 'Last 24 hours', ar: 'آخر 24 ساعة' },
  week: { en: 'Last 7 days', ar: 'آخر 7 أيام' },
  month: { en: 'Last 30 days', ar: 'آخر 30 يوماً' },
  allTime: { en: 'Last 90 days', ar: 'آخر 90 يوماً' },
  when: { en: 'When', ar: 'الوقت' },
  action: { en: 'Action', ar: 'الإجراء' },
  took: { en: 'Took', ar: 'المدة' },
  changes: { en: 'See what changed', ar: 'عرض ما تغيّر' },
  askedPerson: { en: 'Asked a person', ar: 'طلب موافقة شخص' },
  approvedRun: { en: 'Approved by a person', ar: 'بموافقة شخص' },
  none: { en: 'No calls yet', ar: 'لا توجد طلبات بعد' },
  noneNote: {
    en: 'Every call an agent makes with one of this store’s keys shows here for 90 days: what it did, and how it ended.',
    ar: 'يظهر هنا لمدة 90 يوماً كل طلب يرسله وكيل بأحد مفاتيح هذا المتجر: ماذا فعل، وكيف انتهى.',
  },
  noMatch: { en: 'No calls match', ar: 'لا توجد طلبات مطابقة' },
  noMatchNote: { en: 'Try another key, result or time.', ar: 'جرّب مفتاحاً أو نتيجة أو فترة أخرى.' },
} satisfies Record<string, Text>;

const results: Record<Result, { label: Text; tone: Tone }> = {
  done: { label: text.done, tone: 'good' },
  refused: { label: text.refused, tone: 'bad' },
  failed: { label: text.failed, tone: 'bad' },
  waiting: { label: text.waiting, tone: 'waiting' },
};

/** Why a call did not go through, in words. Codes not listed here are shown as they are. */
const reasons: Record<string, Text> = {
  FORBIDDEN: { en: 'Its role does not allow this', ar: 'لا يسمح دوره بذلك' },
  PEOPLE_ONLY: { en: 'Only a person can do this', ar: 'لا يقوم بهذا إلا شخص' },
  NEEDS_APPROVAL: { en: 'Needs a person’s approval', ar: 'يحتاج إلى موافقة شخص' },
  APP_IS_OFF: { en: 'Its app is switched off', ar: 'تطبيقه متوقف' },
  TOO_MANY_CALLS: { en: 'Over its calls an hour', ar: 'تجاوز عدد طلباته في الساعة' },
  INVALID_INPUT: { en: 'What it sent was not right', ar: 'ما أرسله غير صحيح' },
  BAD_INPUT: { en: 'What it sent was not right', ar: 'ما أرسله غير صحيح' },
  NOT_FOUND: { en: 'Not found', ar: 'غير موجود' },
  UNEXPECTED: { en: 'Went wrong on our side', ar: 'حدث خطأ لدينا' },
};

/** Every call agents made with this store's keys, newest first, with how it ended. */
export function Calls() {
  const { say, at, query, go, time, number } = useDashboard();
  const result = (query.get('result') ?? '') as Result | '';
  const key = query.get('key') ?? '';
  const period = (query.get('period') ?? 'week') as Period;
  const days = PERIODS[period] ?? PERIODS.week;
  // The time is taken once, when the list opens, so it does not move while it is read page by page.
  const [opened] = useState(() => Date.now());
  const from = new Date(opened - days * 86_400_000).toISOString();
  const calls = useList<Call>(at(`/agents/calls${queryOf({ result, key, from })}`));
  const keys = useApi<{ keys: { id: string; name: string }[] }>(at('/agents'));
  const show = (change: object) =>
    go(`/agents${queryOf({ show: 'calls', result, key, period: period === 'week' ? '' : period, ...change })}`, {
      replace: true,
    });
  const filtered = result || key || period !== 'week';

  return (
    <Panel>
      <div className="toolbar">
        <Choices
          label={say(text.result)}
          value={result}
          onChange={(value) => show({ result: value })}
          options={[
            { value: '' as const, label: say(text.all) },
            ...(Object.keys(results) as Result[]).map((value) => ({ value, label: say(results[value].label) })),
          ]}
        />
        <div className="toolbar-end">
          <Select aria-label={say(text.key)} value={key} onChange={(event) => show({ key: event.target.value })}>
            <option value="">{say(text.allKeys)}</option>
            {keys.data?.keys.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label={say(text.period)}
            value={period}
            onChange={(event) => show({ period: event.target.value === 'week' ? '' : event.target.value })}
          >
            <option value="day">{say(text.day)}</option>
            <option value="week">{say(text.week)}</option>
            <option value="month">{say(text.month)}</option>
            <option value="all">{say(text.allTime)}</option>
          </Select>
        </div>
      </div>
      <List
        label={say(text.calls)}
        from={calls}
        columns={[
          { label: say(text.when), wide: true, show: (call) => <span className="soft nowrap">{time(call.at)}</span> },
          { label: say(text.key), wide: true, show: (call) => <bdi>{call.keyName}</bdi> },
          {
            label: say(text.action),
            show: (call) => (
              <div className="call">
                <span title={call.action} dir="auto">
                  {firstSentence(call.summary)}
                </span>
                <Detail call={call} />
                {/* On a phone, where the time has no column of its own. */}
                <span className="soft call-when">{time(call.at)}</span>
              </div>
            ),
          },
          {
            label: say(text.result),
            show: (call) => <Badge tone={results[call.result].tone}>{say(results[call.result].label)}</Badge>,
          },
          {
            label: say(text.took),
            end: true,
            wide: true,
            show: (call) => (
              <span className="soft nowrap" dir="ltr">
                {took(call.ms, number)}
              </span>
            ),
          },
        ]}
        empty={
          filtered ? (
            <Empty title={say(text.noMatch)}>{say(text.noMatchNote)}</Empty>
          ) : (
            <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
          )
        }
      />
    </Panel>
  );
}

function Detail({ call }: { call: Call }) {
  const { say } = useDashboard();
  const toRequest = `/agents?show=${call.agentRequestStatus === 'waiting' ? 'waiting' : 'past'}`;
  if (call.result === 'waiting') return <Link to={toRequest}>{say(text.askedPerson)}</Link>;
  if (call.result !== 'done') {
    return call.code ? <span className="soft">{reasons[call.code] ? say(reasons[call.code]!) : call.code}</span> : null;
  }
  const changed = call.risk !== 'read' && call.requestId;
  if (!changed && !call.agentRequestId) return null;
  return (
    <span className="detail-links">
      {changed ? <Link to={`/activity?request=${call.requestId}`}>{say(text.changes)}</Link> : null}
      {call.agentRequestId ? <Link to={toRequest}>{say(text.approvedRun)}</Link> : null}
    </span>
  );
}

/** An action's summary can go on to explain its search; the list shows what it does. */
const firstSentence = (summary: string) => summary.split(/\.\s/)[0]!.replace(/\.$/, '');

const took = (ms: number, number: (value: number) => string) =>
  ms < 1000 ? `${number(ms)} ms` : `${number(Math.round(ms / 100) / 10)} s`;
