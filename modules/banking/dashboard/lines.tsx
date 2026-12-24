import {
  api,
  Badge,
  Button,
  Dialog,
  Empty,
  Facts,
  Link,
  queryOf,
  Ready,
  useApi,
  useDashboard,
  useList,
  type Text,
} from '@commerce/ui';
import { useState, type ReactNode } from 'react';
import { MatchDialog, useSuggestionText, words as matchWords } from './match.js';
import { useCount, useDay, type BankAccount, type Counted, type Line } from './shared.js';

const words = {
  confirmAllNote: {
    en: 'Look through the sure matches shown first. Each is matched as suggested.',
    ar: 'راجع المطابقات المؤكدة المعروضة أولاً. تُطابق كل منها كما اقتُرح.',
  },

  nothingToMatch: { en: 'Everything is matched', ar: 'كل البنود مطابقة' },
  nothingToMatchNote: {
    en: 'Import the next statement to match its lines.',
    ar: 'استورد كشف الحساب التالي لمطابقة بنوده.',
  },
  noStatements: { en: 'No statement imported yet', ar: 'لم يُستورد كشف حساب بعد' },
  noStatementsNote: {
    en: "Download the statement from your bank's website as CSV and import it. Each line is then matched to what it was.",
    ar: 'نزّل كشف الحساب من موقع البنك بصيغة CSV واستورده. ثم تُطابق كل بند بما كان.',
  },
  noneMatched: { en: 'Nothing matched yet', ar: 'لا توجد بنود مطابقة بعد' },
  more: { en: 'Show more', ar: 'عرض المزيد' },
  matchedTo: { en: 'Matched to', ar: 'مطابق مع' },
  unmatch: { en: 'Unmatch', ar: 'إلغاء المطابقة' },
  unmatchNote: {
    en: 'What the match recorded (payments, advances, entries) is reversed today. A payment that was already in the books stays.',
    ar: 'يُعكس اليوم ما سجلته المطابقة (دفعات، دفعات مقدمة، قيود). وتبقى الدفعة التي كانت في الدفاتر من قبل.',
  },
  unmatched: { en: 'Unmatched', ar: 'تم إلغاء المطابقة' },
  reversed: { en: 'Reversed since', ar: 'عُكس لاحقاً' },
  reversedNote: {
    en: 'An entry this line is matched to has been reversed since. Unmatch it and match it again.',
    ar: 'عُكس قيد مطابق لهذا البند لاحقاً. ألغِ المطابقة وطابقه من جديد.',
  },
  made: {
    ledger: { en: 'Already in the books', ar: 'مسجل في الدفاتر' },
    payment: { en: 'Payment recorded', ar: 'دفعة مسجلة' },
    advance: { en: 'Advance recorded', ar: 'دفعة مقدمة مسجلة' },
    entry: { en: 'Entry posted', ar: 'قيد مرحّل' },
  },
} satisfies Record<string, Text | Record<string, Text>>;

const counted = {
  confirmAll: {
    one: { en: 'Confirm 1 sure match', ar: 'تأكيد مطابقة مؤكدة واحدة' },
    other: { en: 'Confirm {count} sure matches', ar: 'تأكيد {count} مطابقات مؤكدة' },
  },
  confirmedAll: {
    one: { en: '1 line matched', ar: 'تمت مطابقة بند واحد' },
    other: { en: '{count} lines matched', ar: 'تمت مطابقة {count} بنود' },
  },
  someFailed: {
    one: { en: '1 could not be matched; it stays to match.', ar: 'تعذرت مطابقة بند واحد؛ ويبقى للمطابقة.' },
    other: {
      en: '{count} could not be matched; they stay to match.',
      ar: 'تعذرت مطابقة {count} بنود؛ وتبقى للمطابقة.',
    },
  },
} satisfies Record<string, Counted>;

/** The lines not matched yet, oldest first, each with what it most likely was. */
export function ToMatch({ account, reload }: { account: BankAccount; reload: () => void }) {
  const { say, at, money, can, notify, go, query } = useDashboard();
  const day = useDay();
  const describe = useSuggestionText();
  const count = useCount();
  const listed = useList<Line>(at(`/banking/accounts/${account.id}/lines${queryOf({ state: 'open' })}`));
  const open = query.get('line');
  const allowed = can('banking.match');
  const sure = (listed.data ?? []).filter((line) => line.suggestions[0]?.sure);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = () => {
    listed.reload();
    reload();
  };
  const confirm = async (line: Line) => {
    setBusy(line.id);
    try {
      await api('POST', at(`/banking/lines/${line.id}/match`), { items: line.suggestions[0]!.items });
      notify(say(matchWords.matchedDone));
      refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };
  const confirmAll = async () => {
    setBusy('all');
    try {
      const done = await api<{ matched: number; failed: { lineId: string; message: string }[] }>(
        'POST',
        at('/banking/lines/match'),
        { lines: sure.slice(0, 100).map((line) => ({ lineId: line.id, items: line.suggestions[0]!.items })) },
      );
      notify(
        [
          count(done.matched, counted.confirmedAll),
          done.failed.length ? count(done.failed.length, counted.someFailed) : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      refresh();
    } finally {
      setBusy(null);
    }
  };
  const openLine = (line: Line | null) =>
    go(`/bank-accounts/${account.id}${queryOf({ tab: '', line: line?.id ?? '' })}`, { replace: !line });
  // The line in the address, read on its own: it may be further down than the rows shown.
  const chosen = useApi<Line>(open && allowed ? at(`/banking/lines/${open}`) : null);

  if (listed.error || !listed.data) return <Ready from={{ ...listed, set: () => undefined }}>{() => null}</Ready>;
  if (listed.data.length === 0) {
    return account.lastImport ? (
      <Empty title={say(words.nothingToMatch)}>{say(words.nothingToMatchNote)}</Empty>
    ) : (
      <Empty title={say(words.noStatements)}>{say(words.noStatementsNote)}</Empty>
    );
  }
  return (
    <>
      {allowed && sure.length > 0 ? (
        <div className="confirm-all">
          <span className="soft">{say(words.confirmAllNote)}</span>
          <Button busy={busy === 'all'} disabled={busy !== null} onClick={() => void confirmAll()}>
            {count(Math.min(sure.length, 100), counted.confirmAll)}
          </Button>
        </div>
      ) : null}
      <div className="table-scroll">
        <table
          className={listed.loading ? 'table table-refreshing' : 'table'}
          aria-label={say({ en: 'Lines to match', ar: 'بنود للمطابقة' })}
        >
          <thead>
            <tr>
              <th scope="col" className="wide">
                {say({ en: 'Date', ar: 'التاريخ' })}
              </th>
              <th scope="col">{say({ en: 'Line', ar: 'البند' })}</th>
              <th scope="col" className="end">
                {say({ en: 'Amount', ar: 'المبلغ' })}
              </th>
              {allowed ? (
                <th scope="col">
                  <span className="visually-hidden">{say(matchWords.match)}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {listed.data.map((line) => {
              const top = line.suggestions[0];
              return (
                <tr key={line.id}>
                  <td className="wide nowrap">{day(line.date)}</td>
                  <td>
                    <div className="bank-line">
                      <span className="memo">{line.description}</span>
                      <span className="soft phone-only">{day(line.date)}</span>
                      {line.reference ? (
                        <span className="soft">
                          <bdi dir="ltr">{line.reference}</bdi>
                        </span>
                      ) : null}
                      {top ? (
                        <span className="bank-suggestion">
                          {top.sure ? (
                            <Badge tone="good">{say(matchWords.sure)}</Badge>
                          ) : (
                            <Badge>{say(matchWords.suggested)}</Badge>
                          )}
                          <span className="memo">{describe(top).join(' · ')}</span>
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className={`end nowrap ${line.amount > 0 ? 'money-in' : ''}`}>
                    {money(line.amount, account.currency)}
                  </td>
                  {allowed ? (
                    <td className="end">
                      <div className="row-actions">
                        {top ? (
                          <Button busy={busy === line.id} disabled={busy !== null} onClick={() => void confirm(line)}>
                            {say(matchWords.confirm)}
                          </Button>
                        ) : null}
                        <Button look={top ? 'quiet' : 'plain'} onClick={() => openLine(line)}>
                          {say(matchWords.match)}
                        </Button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {listed.more ? (
        <div className="panel-body">
          <Button busy={listed.loadingMore} onClick={listed.more}>
            {say(words.more)}
          </Button>
        </div>
      ) : null}
      {open && chosen.data && !chosen.data.matched ? (
        <MatchDialog
          key={chosen.data.id}
          line={chosen.data}
          bankLedgerAccountId={account.account.id}
          onClose={() => openLine(null)}
          onDone={refresh}
        />
      ) : null}
    </>
  );
}

/** The lines matched, newest first, and what each is matched to. */
export function Matched({ account, reload }: { account: BankAccount; reload: () => void }) {
  const { say, at, money, go, query } = useDashboard();
  const day = useDay();
  const listed = useList<Line>(at(`/banking/accounts/${account.id}/lines${queryOf({ state: 'matched' })}`));
  const open = query.get('line');
  const openLine = (id: string) => go(`/bank-accounts/${account.id}${queryOf({ tab: 'matched', line: id })}`);
  return (
    <>
      {listed.error || !listed.data ? (
        <Ready from={{ ...listed, set: () => undefined }}>{() => null}</Ready>
      ) : listed.data.length === 0 ? (
        <Empty title={say(words.noneMatched)} />
      ) : (
        <>
          <div className="table-scroll">
            <table className={listed.loading ? 'table table-refreshing' : 'table'} aria-label={say(words.matchedTo)}>
              <thead>
                <tr>
                  <th scope="col" className="wide">
                    {say({ en: 'Date', ar: 'التاريخ' })}
                  </th>
                  <th scope="col">{say({ en: 'Line', ar: 'البند' })}</th>
                  <th scope="col" className="wide">
                    {say(words.matchedTo)}
                  </th>
                  <th scope="col" className="end">
                    {say({ en: 'Amount', ar: 'المبلغ' })}
                  </th>
                </tr>
              </thead>
              <tbody>
                {listed.data.map((line) => (
                  <tr
                    key={line.id}
                    className="opens"
                    onClick={(event) => {
                      if (!(event.target as HTMLElement).closest('a, button')) openLine(line.id);
                    }}
                  >
                    <td className="wide nowrap">{day(line.date)}</td>
                    <td>
                      <div className="bank-line">
                        <Link
                          to={`/bank-accounts/${account.id}${queryOf({ tab: 'matched', line: line.id })}`}
                          className="memo"
                        >
                          {line.description}
                        </Link>
                        <span className="soft phone-only">{day(line.date)}</span>
                        {line.matches.some((each) => each.reversed) ? (
                          <span>
                            <Badge tone="bad">{say(words.reversed)}</Badge>
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="wide">
                      <span className="memo">
                        {line.matches
                          .map((each) => each.line.number)
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </td>
                    <td className={`end nowrap ${line.amount > 0 ? 'money-in' : ''}`}>
                      {money(line.amount, account.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {listed.more ? (
            <div className="panel-body">
              <Button busy={listed.loadingMore} onClick={listed.more}>
                {say(words.more)}
              </Button>
            </div>
          ) : null}
        </>
      )}
      {open ? (
        <MatchedDialog
          id={open}
          onClose={() => go(`/bank-accounts/${account.id}${queryOf({ tab: 'matched' })}`, { replace: true })}
          onDone={() => {
            listed.reload();
            reload();
          }}
        />
      ) : null}
    </>
  );
}

/** One matched line: what it is matched to, and taking the match back. */
function MatchedDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { say, own, at, money, store, can, notify } = useDashboard();
  const day = useDay();
  const found = useApi<Line>(at(`/banking/lines/${id}`));
  const [busy, setBusy] = useState(false);
  const unmatch = async () => {
    setBusy(true);
    try {
      await api('POST', at(`/banking/lines/${id}/unmatch`));
      notify(say(words.unmatched));
      onClose();
      onDone();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={found.data?.description ?? say(words.matchedTo)} onClose={onClose}>
      <div className="dialog-body stack">
        <Ready from={found}>
          {(line) => (
            <>
              <Facts
                items={[
                  [say({ en: 'Date', ar: 'التاريخ' }), day(line.date)],
                  [say({ en: 'Amount', ar: 'المبلغ' }), money(line.amount, store.currency)],
                  ...(line.reference
                    ? ([
                        [
                          say({ en: 'Reference', ar: 'المرجع' }),
                          <bdi key="ref" dir="ltr">
                            {line.reference}
                          </bdi>,
                        ],
                      ] as [string, ReactNode][])
                    : []),
                ]}
              />
              {line.matches.some((each) => each.reversed) ? (
                <p className="form-error" role="alert">
                  {say(words.reversedNote)}
                </p>
              ) : null}
              <div>
                <h3 className="small-heading">{say(words.matchedTo)}</h3>
                <ul className="amount-list">
                  {line.matches.map((each) => (
                    <li key={each.id}>
                      <span className="bank-line">
                        <Link to={`/journal-entries/${each.line.entryId}`}>
                          <bdi dir="ltr">{each.line.number}</bdi>
                        </Link>
                        <span className="soft">
                          {[say(words.made[each.made]), each.source ? own(each.source.label) : '', each.line.memo]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <span>{money(each.line.amount, store.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {line.matched && can('banking.match') ? (
                <>
                  <p className="soft">{say(words.unmatchNote)}</p>
                  <div className="button-row">
                    <Button look="danger" busy={busy} onClick={() => void unmatch()}>
                      {say(words.unmatch)}
                    </Button>
                  </div>
                </>
              ) : null}
            </>
          )}
        </Ready>
      </div>
    </Dialog>
  );
}
