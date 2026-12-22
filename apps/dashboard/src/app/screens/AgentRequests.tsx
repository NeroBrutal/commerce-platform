import {
  api,
  Badge,
  Button,
  Dialog,
  Empty,
  Form,
  Panel,
  Ready,
  useApi,
  useDashboard,
  type ApiError,
  type Text,
  type Tone,
} from '@commerce/ui';
import { useState } from 'react';

type State = 'waiting' | 'running' | 'done' | 'failed' | 'declined' | 'ended';
interface Request {
  id: string;
  keyName: string;
  summary: string;
  risk: 'money' | 'final';
  params: Record<string, string>;
  query: Record<string, unknown> | null;
  body: unknown;
  state: State;
  decidedBy: string | null;
  decidedAt: string | null;
  answerStatus: number | null;
  answer: string | null;
  expiresAt: string;
  createdAt: string;
  mayDecide: boolean;
}

const text = {
  waitingTitle: { en: 'Waiting for a person', ar: 'بانتظار شخص' },
  pastTitle: { en: 'Decided and ended', ar: 'ما تم البت فيه وما انتهى' },
  noneWaiting: { en: 'Nothing is waiting', ar: 'لا يوجد ما ينتظر' },
  noneWaitingNote: {
    en: 'When an agent asks to move money or do something that cannot be undone, it waits here for you.',
    ar: 'عندما يطلب وكيل تحريك المال أو تنفيذ ما لا يمكن التراجع عنه، ينتظرك الطلب هنا.',
  },
  nonePast: { en: 'Nothing decided yet', ar: 'لم يُبت في شيء بعد' },
  money: { en: 'Moves money', ar: 'يحرّك المال' },
  final: { en: 'Cannot be undone', ar: 'لا يمكن التراجع عنه' },
  asked: { en: 'asked', ar: 'طلب' },
  ends: { en: 'ends', ar: 'ينتهي' },
  approve: { en: 'Approve', ar: 'موافقة' },
  approveRun: { en: 'Approve and run', ar: 'الموافقة والتنفيذ' },
  approveNote: {
    en: 'It runs at once, exactly as asked, as the agent. It shows in Activity under the agent’s name, approved by you.',
    ar: 'يُنفَّذ فوراً كما طُلب تماماً، باسم الوكيل، ويظهر في سجل النشاط باسم الوكيل مع موافقتك.',
  },
  decline: { en: 'Decline', ar: 'رفض' },
  notYours: {
    en: 'Only someone who can do this themselves can decide.',
    ar: 'لا يبت فيه إلا من يستطيع تنفيذه بنفسه.',
  },
  done: { en: 'Done', ar: 'تم' },
  failed: { en: 'Failed', ar: 'فشل' },
  declined: { en: 'Declined', ar: 'مرفوض' },
  ended: { en: 'Ended', ar: 'انتهى' },
  running: { en: 'Running', ar: 'قيد التنفيذ' },
  waiting: { en: 'Waiting', ar: 'بانتظار' },
  approvedBy: { en: 'Approved by', ar: 'وافق عليه' },
  declinedBy: { en: 'Declined by', ar: 'رفضه' },
  endedNote: {
    en: 'Nobody answered in time, or its key was stopped.',
    ar: 'لم يُجب أحد في الوقت المحدد، أو أُوقف مفتاحه.',
  },
  ran: { en: 'Approved and done', ar: 'تمت الموافقة والتنفيذ' },
  ranFailed: { en: 'Approved, but it did not work', ar: 'تمت الموافقة لكنه لم ينجح' },
  wasDeclined: { en: 'Declined', ar: 'تم الرفض' },
} satisfies Record<string, Text>;

const tones: Record<State, Tone> = {
  waiting: 'waiting',
  running: 'moving',
  done: 'good',
  failed: 'bad',
  declined: 'neutral',
  ended: 'neutral',
};

/** What the agent asked, value by value: the path's ids, then the query and the body. */
function askedValues(request: Request): [string, string][] {
  const show = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
  const fields = (from: unknown): [string, string][] =>
    from && typeof from === 'object' && !Array.isArray(from)
      ? Object.entries(from).map(([name, value]) => [name, show(value)])
      : from === null || from === undefined
        ? []
        : [['body', show(from)]];
  return [...Object.entries(request.params), ...fields(request.query), ...fields(request.body)];
}

/** The reason a run did not work, from the action's answer. */
function reason(answer: string | null): string | undefined {
  if (!answer) return undefined;
  try {
    return (JSON.parse(answer) as { error?: { message?: string } }).error?.message ?? answer;
  } catch {
    return answer;
  }
}

export function Requests({ show }: { show: 'waiting' | 'past' }) {
  const { say, at, time, date, notify } = useDashboard();
  const requests = useApi<{ waiting: number; requests: Request[] }>(at(`/agents/requests?show=${show}`));
  const [approving, setApproving] = useState<Request>();
  const [declining, setDeclining] = useState<string>();

  const decline = async (request: Request) => {
    setDeclining(request.id);
    try {
      await api('POST', at(`/agents/requests/${request.id}/decline`));
      notify(say(text.wasDeclined));
    } catch (error) {
      notify((error as ApiError).message);
    } finally {
      setDeclining(undefined);
      requests.reload();
    }
  };

  return (
    <>
      <Ready from={requests}>
        {({ waiting, requests: list }) => (
          <Panel title={show === 'waiting' ? `${say(text.waitingTitle)} (${waiting})` : say(text.pastTitle)}>
            {list.length === 0 ? (
              show === 'waiting' ? (
                <Empty title={say(text.noneWaiting)}>{say(text.noneWaitingNote)}</Empty>
              ) : (
                <Empty title={say(text.nonePast)} />
              )
            ) : (
              <ul className="rows">
                {list.map((request) => (
                  <li key={request.id}>
                    <div>
                      <strong>{request.summary}</strong>
                      <p className="soft">
                        <bdi>{request.keyName}</bdi> {say(text.asked)} {time(request.createdAt)}
                        {request.state === 'waiting' ? ` · ${say(text.ends)} ${date(request.expiresAt)}` : null}
                      </p>
                      <dl className="asked">
                        {askedValues(request).map(([name, value]) => (
                          <div key={name}>
                            <dt>{name}</dt>
                            <dd dir="ltr">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      {request.decidedBy && request.decidedAt ? (
                        <p className="soft">
                          {say(request.state === 'declined' ? text.declinedBy : text.approvedBy)}{' '}
                          <bdi>{request.decidedBy}</bdi> · {time(request.decidedAt)}
                        </p>
                      ) : null}
                      {request.state === 'failed' ? (
                        <p className="list-error">
                          <bdi>{reason(request.answer)}</bdi>
                        </p>
                      ) : null}
                      {request.state === 'ended' ? <p className="soft">{say(text.endedNote)}</p> : null}
                      {request.state === 'waiting' && !request.mayDecide ? (
                        <p className="soft">{say(text.notYours)}</p>
                      ) : null}
                      <div className="badges">
                        <Badge tone="neutral">{say(text[request.risk])}</Badge>
                        {show === 'past' ? <Badge tone={tones[request.state]}>{say(text[request.state])}</Badge> : null}
                      </div>
                    </div>
                    {request.state === 'waiting' && request.mayDecide ? (
                      <div className="decide">
                        <Button look="quiet" busy={declining === request.id} onClick={() => void decline(request)}>
                          {say(text.decline)}
                        </Button>
                        <Button onClick={() => setApproving(request)}>{say(text.approve)}</Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </Ready>
      {approving ? (
        <Dialog title={`${say(text.approve)}: ${approving.summary}`} onClose={() => setApproving(undefined)}>
          <Form
            saveLabel={say(text.approveRun)}
            onCancel={() => setApproving(undefined)}
            save={async () => {
              try {
                const ran = await api<Request>('POST', at(`/agents/requests/${approving.id}/approve`));
                notify(say(ran.state === 'done' ? text.ran : text.ranFailed));
                setApproving(undefined);
              } finally {
                requests.reload();
              }
            }}
          >
            {() => (
              <>
                <p>{say(text.approveNote)}</p>
                <dl className="asked">
                  {askedValues(approving).map(([name, value]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd dir="ltr">{value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </Form>
        </Dialog>
      ) : null}
    </>
  );
}
