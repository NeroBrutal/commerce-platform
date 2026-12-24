import {
  api,
  Button,
  Dialog,
  Facts,
  Field,
  Form,
  Link,
  localeFor,
  Page,
  Panel,
  Ready,
  Select,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import { filled, text, useDay, type Books } from './shared.js';

const words = {
  year: { en: 'Financial year', ar: 'السنة المالية' },
  startsIn: { en: 'Starts in', ar: 'تبدأ في' },
  thisYear: { en: 'This year', ar: 'السنة الحالية' },
  chart: { en: 'Chart of accounts', ar: 'دليل الحسابات' },
  startedFrom: { en: 'Started from {chart}', ar: 'بدأ من {chart}' },
  yearFixed: {
    en: 'A year has been closed, so the financial year keeps its start.',
    ar: 'تم إقفال سنة، لذا تبقى بداية السنة المالية كما هي.',
  },
  range: { en: '{from} to {to}', ar: 'من {from} إلى {to}' },
  lock: { en: 'Lock date', ar: 'تاريخ القفل' },
  lockedThrough: { en: 'Locked through', ar: 'مقفلة حتى' },
  notLocked: { en: 'Not locked', ar: 'غير مقفلة' },
  lockNote: {
    en: 'Nothing dated on or before the lock date can be posted or reversed. The lock date only ever moves forward, so lock a month once its figures are final.',
    ar: 'لا يمكن ترحيل أو عكس أي قيد مؤرخ في تاريخ القفل أو قبله. لا يتقدم تاريخ القفل إلا إلى الأمام، فاقفل الشهر عندما تصبح أرقامه نهائية.',
  },
  lockThrough: { en: 'Lock through', ar: 'القفل حتى' },
  lockBooks: { en: 'Lock the books', ar: 'قفل الدفاتر' },
  lockConfirm: { en: 'Lock the books through {day}?', ar: 'قفل الدفاتر حتى {day}؟' },
  lockConfirmNote: {
    en: 'From then on nothing dated on or before {day} can be posted or reversed. This cannot be undone.',
    ar: 'بعد ذلك لا يمكن ترحيل أو عكس أي قيد مؤرخ في {day} أو قبله. لا يمكن التراجع عن ذلك.',
  },
  locked: { en: 'Books locked', ar: 'تم قفل الدفاتر' },
  close: { en: 'Year-end close', ar: 'إقفال السنة' },
  closeNote: {
    en: 'Closing a year posts one entry on its last day that moves every income, cost and expense balance into retained earnings, then locks the books through that day. Years close in order.',
    ar: 'يُرحِّل إقفال السنة قيداً واحداً في آخر يوم منها ينقل أرصدة الإيرادات والتكاليف والمصروفات إلى الأرباح المحتجزة، ثم يقفل الدفاتر حتى ذلك اليوم. تُقفَل السنوات بالترتيب.',
  },
  nextYear: { en: 'Next year to close', ar: 'السنة التالية للإقفال' },
  nothingPosted: {
    en: 'Nothing has been posted yet, so there is no year to close.',
    ar: 'لم يُرحَّل أي قيد بعد، لذا لا توجد سنة للإقفال.',
  },
  notEnded: { en: 'It can be closed after {day}.', ar: 'يمكن إقفالها بعد {day}.' },
  draftsLeft: {
    en: '{n} draft entries are dated in this year. Post or delete them before closing it.',
    ar: 'هناك {n} من مسودات القيود مؤرخة في هذه السنة. رحّلها أو احذفها قبل إقفالها.',
  },
  closeYear: { en: 'Close the year', ar: 'إقفال السنة' },
  closeConfirm: { en: 'Close {from} to {to}?', ar: 'إقفال الفترة من {from} إلى {to}؟' },
  closeConfirmNote: {
    en: 'The closing entry is posted, and the books lock through {day}. This cannot be undone.',
    ar: 'يُرحَّل قيد الإقفال وتُقفَل الدفاتر حتى {day}. لا يمكن التراجع عن ذلك.',
  },
  closed: { en: 'Year closed', ar: 'تم إقفال السنة' },
  closedYears: { en: 'Closed years', ar: 'السنوات المقفلة' },
  yearEnding: { en: 'Year ending', ar: 'السنة المنتهية في' },
  closingEntry: { en: 'Closing entry', ar: 'قيد الإقفال' },
  nothingToMove: { en: 'Nothing to move', ar: 'لا شيء للنقل' },
} satisfies Record<string, Text>;

/** The months by name in the person's language: 1 is January. */
function useMonths() {
  const { language } = useDashboard();
  const format = new Intl.DateTimeFormat(localeFor(language), { month: 'long', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(Date.UTC(2026, i, 1))));
}

export function Periods() {
  const { say, at } = useDashboard();
  const books = useApi<Books>(at('/accounting/books'));
  return (
    <Page title={say(text.periods)}>
      <Ready from={books}>{(data) => <PeriodPanels books={data} changed={books.set} />}</Ready>
    </Page>
  );
}

function PeriodPanels({ books, changed }: { books: Books; changed: (books: Books) => void }) {
  const { say, at, can, notify } = useDashboard();
  const day = useDay();
  const months = useMonths();
  const [yearStarts, setYearStarts] = useState(String(books.yearStarts));
  const [through, setThrough] = useState(books.lockedThrough && books.lockedThrough > books.today ? '' : books.today);
  const [asking, setAsking] = useState<'lock' | 'close' | null>(null);
  const may = can('accounting.close');
  const fixed = books.closings.length > 0;
  const next = books.nextClose;
  const range = (from: string, to: string) => filled(say(words.range), { from: day(from), to: day(to) });

  const saveYear = async () => {
    changed(await api<Books>('PATCH', at('/accounting/books'), { yearStarts: Number(yearStarts) }));
    notify(say(text.saved));
  };
  const lock = async () => {
    changed(await api<Books>('POST', at('/accounting/books/lock'), { through }));
    setAsking(null);
    notify(say(words.locked));
  };
  const close = async () => {
    changed(await api<Books>('POST', at('/accounting/books/close'), { yearEnds: next!.ends }));
    setAsking(null);
    notify(say(words.closed));
  };

  return (
    <>
      <div className="period-grid">
        <Panel title={say(words.year)}>
          <div className="panel-body stack">
            <Facts
              items={[
                [say(words.thisYear), range(books.thisYear.starts, books.thisYear.ends)],
                [say(words.chart), filled(say(words.startedFrom), { chart: say(books.chartLabel) })],
              ]}
            />
            {may && !fixed ? (
              <Form save={saveYear} saveLabel={say(text.save)} disabled={Number(yearStarts) === books.yearStarts}>
                {(errors) => (
                  <Field label={say(words.startsIn)} error={errors['yearStarts']}>
                    {(props) => (
                      <Select {...props} value={yearStarts} onChange={(event) => setYearStarts(event.target.value)}>
                        {months.map((month, i) => (
                          <option key={month} value={i + 1}>
                            {month}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
              </Form>
            ) : (
              <>
                <Facts items={[[say(words.startsIn), months[books.yearStarts - 1]]]} />
                {fixed ? <p className="soft">{say(words.yearFixed)}</p> : null}
              </>
            )}
          </div>
        </Panel>
        <Panel title={say(words.lock)}>
          <div className="panel-body stack">
            <Facts
              items={[
                [say(words.lockedThrough), books.lockedThrough ? day(books.lockedThrough) : say(words.notLocked)],
              ]}
            />
            <p className="soft">{say(words.lockNote)}</p>
            {may ? (
              <Form save={async () => setAsking('lock')} saveLabel={say(words.lockBooks)} disabled={!through}>
                {(errors) => (
                  <Field label={say(words.lockThrough)} error={errors['through']}>
                    {(props) => (
                      <input
                        {...props}
                        type="date"
                        required
                        max={books.today}
                        {...(books.lockedThrough ? { min: books.lockedThrough } : {})}
                        value={through}
                        onChange={(event) => setThrough(event.target.value)}
                      />
                    )}
                  </Field>
                )}
              </Form>
            ) : null}
          </div>
        </Panel>
      </div>
      <Panel title={say(words.close)}>
        <div className="panel-body stack">
          <p className="soft">{say(words.closeNote)}</p>
          {next ? (
            <>
              <Facts items={[[say(words.nextYear), range(next.starts, next.ends)]]} />
              {!next.ended ? <p>{filled(say(words.notEnded), { day: day(next.ends) })}</p> : null}
              {next.ended && next.drafts > 0 ? (
                <p className="form-error">{filled(say(words.draftsLeft), { n: next.drafts })}</p>
              ) : null}
              {may && next.ended ? (
                <div>
                  <Button look="main" disabled={next.drafts > 0} onClick={() => setAsking('close')}>
                    {say(words.closeYear)}
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <p>{say(words.nothingPosted)}</p>
          )}
        </div>
        {books.closings.length > 0 ? (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{say(words.yearEnding)}</th>
                  <th scope="col">{say(words.closingEntry)}</th>
                </tr>
              </thead>
              <tbody>
                {books.closings.map((closing) => (
                  <tr key={closing.yearEnds}>
                    <td>{day(closing.yearEnds)}</td>
                    <td>
                      {closing.entry ? (
                        <Link to={`/journal-entries/${closing.entry.id}`}>
                          <bdi dir="ltr">{closing.entry.number}</bdi>
                        </Link>
                      ) : (
                        <span className="soft">{say(words.nothingToMove)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Panel>
      {asking === 'lock' ? (
        <Dialog title={filled(say(words.lockConfirm), { day: day(through) })} onClose={() => setAsking(null)}>
          <div className="dialog-body">
            <Form save={lock} saveLabel={say(words.lockBooks)} look="danger" onCancel={() => setAsking(null)}>
              {(errors) => (
                <>
                  <p>{filled(say(words.lockConfirmNote), { day: day(through) })}</p>
                  {errors['through'] ? <p className="form-error">{errors['through']}</p> : null}
                </>
              )}
            </Form>
          </div>
        </Dialog>
      ) : null}
      {asking === 'close' && next ? (
        <Dialog
          title={filled(say(words.closeConfirm), { from: day(next.starts), to: day(next.ends) })}
          onClose={() => setAsking(null)}
        >
          <div className="dialog-body">
            <Form save={close} saveLabel={say(words.closeYear)} look="danger" onCancel={() => setAsking(null)}>
              {(errors) => (
                <>
                  <p>{filled(say(words.closeConfirmNote), { day: day(next.ends) })}</p>
                  {errors['yearEnds'] ? <p className="form-error">{errors['yearEnds']}</p> : null}
                </>
              )}
            </Form>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
