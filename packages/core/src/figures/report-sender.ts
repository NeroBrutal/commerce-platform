import { and, asc, eq, gt, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import type { Connectors } from '../connectors/connectors.js';
import type { Channel, MessageConnector, Ready } from '../connectors/contracts.js';
import type { Database, StoreTx } from '../db/database.js';
import { agentKeys, reportSchedules, reportSends, roles, stores } from '../db/schema.js';
import { AppError } from '../errors.js';
import { toXlsx } from '../files/spreadsheets.js';
import type { ModuleCatalog } from '../modules/catalog.js';
import type { Figures } from './figures.service.js';
import {
  membersOf,
  nextSend,
  periodOfSend,
  SEND_PROBLEMS,
  type Member,
  type SendProblem,
  type Skipped,
} from './report-schedules.js';
import { sheetOf, type ReportAnswer, type Reports } from './reports.js';

type Language = 'en' | 'ar';
type Text = Record<Language, string>;
type Schedule = typeof reportSchedules.$inferSelect;
type Send = typeof reportSends.$inferSelect;

/** A send is tried this many times, waiting longer each time, before it is marked failed. */
export const SEND_TRIES = 3;
const RETRY_MINUTES = [5, 30];
/** A worker that takes a send has this long to finish it before another may take it again. */
const HOLD_MINUTES = 10;
const KEEP_DAYS = 90;
const TOP_ROWS = 5;

const words = {
  by: { en: 'by', ar: 'حسب' },
  vs: { en: 'against', ar: 'مقابل' },
  was: { en: 'was', ar: 'كان' },
  top: { en: 'Biggest by', ar: 'الأكبر حسب' },
  attached: { en: 'The whole report is in the attached Excel file.', ar: 'التقرير كاملًا في ملف Excel المرفق.' },
  open: { en: 'Open it in the dashboard:', ar: 'افتحه في لوحة التحكم:' },
  why: {
    en: 'You get this because {maker} added you to “{name}” in {store}. Ask them to take you off.',
    ar: 'تصلك هذه الرسالة لأن {maker} أضافك إلى «{name}» في {store}. اطلب منه إزالتك.',
  },
  nothing: { en: 'Nothing in this period.', ar: 'لا شيء في هذه الفترة.' },
} satisfies Record<string, Text>;

const localeOf = (language: Language) => (language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');
const said = (text: Partial<Text> | undefined, language: Language, fallback = '') =>
  text?.[language] || text?.en || text?.ar || fallback;

/** A number as people read it: money with its currency, counts with separators. */
function valueOf(value: number | null | undefined, measure: string, currency: string, language: Language) {
  if (value == null) return '–';
  if (measure === 'money') {
    const digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(localeOf(language), { style: 'currency', currency }).format(value / 10 ** digits);
  }
  if (measure === 'percent') return new Intl.NumberFormat(localeOf(language), { style: 'percent' }).format(value);
  return new Intl.NumberFormat(localeOf(language)).format(value);
}

const changeOf = (now: number | null | undefined, before: number | null | undefined, language: Language) =>
  now == null || before == null || before === 0
    ? undefined
    : new Intl.NumberFormat(localeOf(language), {
        style: 'percent',
        maximumFractionDigits: Math.abs((now - before) / before) < 0.1 ? 1 : 0,
        signDisplay: 'exceptZero',
      }).format((now - before) / Math.abs(before));

/** The days of a period on the store's clock, as "22 Dec 2026" or "1 – 7 Dec 2026". */
function daysOf(from: Date, to: Date, zone: string, language: Language) {
  const format = new Intl.DateTimeFormat(localeOf(language), {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const last = new Date(to.getTime() - 1);
  const first = format.format(from);
  const end = format.format(last);
  return first === end ? first : format.formatRange(from, last);
}

/**
 * What a scheduled report says in a message: the period, each total with its change, the biggest rows when it is
 * grouped by something other than dates, where the file is, and why the person gets it.
 */
export function reportMessage(
  answer: ReportAnswer,
  options: {
    language: Language;
    zone: string;
    show: string[];
    scheduleName: string;
    storeName: string;
    madeBy: string;
    link: string;
    attached: boolean;
  },
): { subject: string; text: string } {
  const { language, zone } = options;
  const measures = answer.report.measures.filter((each) => options.show.length === 0 || options.show.includes(each.id));
  const period = daysOf(answer.from, answer.to, zone, language);
  const title = said(answer.report.label, language);
  const lines = [`${title} · ${period}`];
  const earlier =
    answer.earlierFrom && answer.earlierTo ? daysOf(answer.earlierFrom, answer.earlierTo, zone, language) : undefined;
  lines.push(
    [
      options.storeName,
      `${said(words.by, language)} ${said(answer.group.label, language)}`,
      earlier && `${said(words.vs, language)} ${earlier}`,
    ]
      .filter(Boolean)
      .join(' · '),
    '',
  );
  for (const measure of measures) {
    const now = answer.total.values[measure.id];
    const before = answer.total.earlier?.[measure.id];
    const moved = changeOf(now, before, language);
    const was =
      before == null
        ? ''
        : `${said(words.was, language)} ${valueOf(before, measure.measure, answer.currency, language)}`;
    const beside = [moved, was].filter(Boolean).join(', ');
    lines.push(
      `${said(measure.label, language)}: ${valueOf(now, measure.measure, answer.currency, language)}${beside ? ` (${beside})` : ''}`,
    );
  }
  const first = measures[0];
  if (!answer.group.time && first) {
    const top = answer.rows.filter((row) => (row.values[first.id] ?? 0) !== 0).slice(0, TOP_ROWS);
    if (top.length > 0) {
      lines.push('', `${said(words.top, language)} ${said(first.label, language)}:`);
      top.forEach((row, index) => {
        const name = row.name ? said(row.name, language, row.key) : row.key;
        lines.push(`${index + 1}. ${name}: ${valueOf(row.values[first.id], first.measure, answer.currency, language)}`);
      });
    } else lines.push('', said(words.nothing, language));
  }
  lines.push('');
  if (options.attached) lines.push(said(words.attached, language));
  lines.push(`${said(words.open, language)} ${options.link}`, '');
  lines.push(
    said(words.why, language)
      .replace('{maker}', options.madeBy)
      .replace('{name}', options.scheduleName)
      .replace('{store}', options.storeName),
  );
  return { subject: `${title} · ${period}`, text: lines.join('\n') };
}

/** The report page showing the same as the send: its dates, group, numbers and filters. */
export function reportLink(
  dashboardUrl: string,
  slug: string,
  schedule: Pick<Schedule, 'reportId' | 'view'>,
  answer: ReportAnswer,
  zone: string,
) {
  const day = (at: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const query = new URLSearchParams({
    period: 'custom',
    from: day(answer.from),
    to: day(new Date(answer.to.getTime() - 1)),
  });
  if (schedule.view.group) query.set('group', schedule.view.group);
  if (schedule.view.show.length > 0) query.set('show', schedule.view.show.join(','));
  for (const [id, values] of Object.entries(schedule.view.filters)) query.append('filter', `${id}:${values.join(',')}`);
  return `${dashboardUrl.replace(/\/$/, '')}/${slug}/reports/${schedule.reportId}?${query}`;
}

/** A send that cannot go however often it is tried: it fails now, and the schedule is paused with the reason. */
/** A send that trying again cannot help: it fails for good, and the schedule pauses until someone changes it. */
class CannotSend extends Error {
  constructor(readonly problem: SendProblem) {
    super(SEND_PROBLEMS[problem]);
  }
}

/**
 * The worker's side of report schedules: queues what is due, sends what is waiting, and forgets sends after 90 days.
 * Everything in a store is done with the API's own rules (`db`); `everyStore` only finds what is due.
 */
export class ReportSender {
  constructor(
    private readonly tools: {
      db: Database;
      everyStore: Database;
      modules: ModuleCatalog;
      figures: Figures;
      reports: Reports;
      connectors: Pick<Connectors, 'use'>;
      dashboardUrl: string;
    },
  ) {}

  /** One round: what is due waits to be sent, then up to 20 waiting sends go. */
  async round(now = new Date()): Promise<void> {
    await this.queueDue(now);
    const waiting = await this.tools.everyStore.shared((tx) =>
      tx
        .select({ id: reportSends.id, storeId: reportSends.storeId })
        .from(reportSends)
        .where(and(eq(reportSends.state, 'waiting'), lte(reportSends.tryAt, now)))
        .orderBy(asc(reportSends.tryAt))
        .limit(20),
    );
    for (const { id, storeId } of waiting) await this.deliver(storeId, id, now);
  }

  async forgetOld(): Promise<void> {
    const before = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000);
    await this.tools.everyStore.shared((tx) => tx.delete(reportSends).where(lt(reportSends.createdAt, before)));
  }

  private async queueDue(now: Date): Promise<void> {
    const due = await this.tools.everyStore.shared((tx) =>
      tx
        .select({ id: reportSchedules.id, storeId: reportSchedules.storeId })
        .from(reportSchedules)
        .where(and(eq(reportSchedules.paused, false), lte(reportSchedules.nextAt, now)))
        .orderBy(asc(reportSchedules.nextAt))
        .limit(50),
    );
    for (const { id, storeId } of due) {
      await this.tools.db.inStore(storeId, async (tx) => {
        const [schedule] = await tx.select().from(reportSchedules).where(eq(reportSchedules.id, id));
        if (!schedule || schedule.paused || schedule.nextAt > now) return;
        const [store] = await tx.select({ zone: stores.timeZone }).from(stores).where(eq(stores.id, storeId));
        // Claimed by moving its time on: another worker doing the same finds it already moved.
        const moved = await tx
          .update(reportSchedules)
          .set({ nextAt: nextSend(schedule, store!.zone, now) })
          .where(and(eq(reportSchedules.id, id), eq(reportSchedules.nextAt, schedule.nextAt)))
          .returning({ id: reportSchedules.id });
        if (moved.length === 0) return;
        await tx
          .insert(reportSends)
          .values({ storeId, scheduleId: id, dueAt: schedule.nextAt, reason: 'schedule' })
          .onConflictDoNothing();
      });
    }
  }

  /** Takes one waiting send, if no other worker has, and sends what has not gone yet. */
  async deliver(storeId: string, sendId: string, now = new Date()): Promise<void> {
    const { db } = this.tools;
    const [send] = await db.inStore(storeId, (tx) =>
      tx
        .update(reportSends)
        .set({ tries: sql`${reportSends.tries} + 1`, tryAt: new Date(now.getTime() + HOLD_MINUTES * 60_000) })
        .where(and(eq(reportSends.id, sendId), eq(reportSends.state, 'waiting'), lte(reportSends.tryAt, now)))
        .returning(),
    );
    if (!send) return;
    let outcome: { delivered: string[]; skipped: Skipped[]; failures: string[] };
    let schedule: Schedule | undefined;
    try {
      const prepared = await db.inStore(storeId, (tx) => this.prepare(tx, send));
      schedule = prepared.schedule;
      outcome = await this.sendAll(storeId, send, prepared);
      if (outcome.delivered.length === 0 && outcome.failures.length === 0) {
        // Nobody to send to: trying again changes nothing until someone changes the schedule or the team.
        await this.finish(storeId, send, { ...outcome, failures: ['reached-nobody'] }, false, schedule, true, now);
        return;
      }
    } catch (error) {
      const final = error instanceof CannotSend;
      const message: SendProblem = final ? error.problem : 'not-worked-out';
      if (!final) console.error(`report send ${sendId}: ${(error as Error).stack ?? String(error)}`);
      await this.finish(
        storeId,
        send,
        { delivered: send.delivered, skipped: [], failures: [message] },
        final,
        schedule,
        false,
        now,
      );
      return;
    }
    await this.finish(storeId, send, outcome, false, schedule, false, now);
  }

  /** The schedule, the report as it stood when the send was due, the file, and who gets it. */
  private async prepare(tx: StoreTx, send: Send) {
    const [schedule] = await tx.select().from(reportSchedules).where(eq(reportSchedules.id, send.scheduleId));
    if (!schedule) throw new CannotSend('schedule-gone');
    const [store] = await tx
      .select({ name: stores.name, slug: stores.slug, zone: stores.timeZone })
      .from(stores)
      .where(eq(stores.id, tx.storeId));
    const maker = await this.makerOf(tx, schedule);
    if (!maker) {
      throw new CannotSend('maker-left');
    }
    let answer: ReportAnswer;
    try {
      answer = await this.tools.reports.readAt(
        tx,
        maker,
        schedule.reportId,
        {
          ...periodOfSend(schedule.every, send.dueAt, store!.zone),
          compare: 'earlier',
          group: schedule.view.group,
          filter: schedule.view.filters,
        },
        send.dueAt,
      );
    } catch (error) {
      if (error instanceof AppError && error.status < 500) {
        throw new CannotSend('maker-cannot-read');
      }
      throw error;
    }
    const members = await membersOf(tx, schedule.recipients);
    const on = await this.tools.figures.switchedOn(tx);
    return { schedule, store: store!, answer, maker, members, on };
  }

  /** The person or agent key who made the schedule, with their rights now: undefined once they have none here. */
  private async makerOf(tx: StoreTx, schedule: Schedule): Promise<Staff | undefined> {
    if (schedule.madeByAgent) {
      const [key] = await tx
        .select({ name: agentKeys.name, permissions: roles.permissions })
        .from(agentKeys)
        .innerJoin(roles, eq(roles.id, agentKeys.roleId))
        .where(
          and(eq(agentKeys.id, schedule.madeBy), isNull(agentKeys.cancelledAt), gt(agentKeys.expiresAt, new Date())),
        );
      return key
        ? {
            userId: schedule.madeBy,
            agentKeyId: schedule.madeBy,
            name: key.name,
            email: '',
            isPlatformAdmin: false,
            storeId: tx.storeId,
            permissions: key.permissions,
          }
        : undefined;
    }
    const [person] = await membersOf(tx, [schedule.madeBy]);
    return person
      ? {
          userId: person.userId,
          name: person.name,
          email: person.email,
          isPlatformAdmin: false,
          storeId: tx.storeId,
          permissions: person.permissions,
        }
      : undefined;
  }

  private mayRead(member: Member, schedule: Schedule, on: Set<string>) {
    const found = this.tools.modules.reports.get(schedule.reportId);
    if (!found || !on.has(found.module.id) || !can(member.permissions, found.report.permission)) return false;
    const usable = new Set(
      this.tools.figures.usable({ permissions: member.permissions } as Staff, on).map(([id]) => id),
    );
    return Object.keys(schedule.view.filters).every((id) => usable.has(id));
  }

  private async sendAll(
    storeId: string,
    send: Send,
    prepared: Awaited<ReturnType<ReportSender['prepare']>>,
  ): Promise<{ delivered: string[]; skipped: Skipped[]; failures: string[] }> {
    const { schedule, store, answer, members, on } = prepared;
    const services = await this.tools.connectors.use(storeId, 'messaging');
    const serviceFor = (channel: Channel) => services.find((service) => service.channels.includes(channel));
    const language = schedule.language;
    const sheet = sheetOf(answer, language, schedule.view.show);
    const file = {
      name: `${schedule.reportId}-${new Date(send.dueAt).toISOString().slice(0, 10)}.xlsx`,
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: toXlsx(sheet),
    };
    const link = reportLink(this.tools.dashboardUrl, store.slug, schedule, answer, store.zone);
    const delivered = [...send.delivered];
    const skipped: Skipped[] = [];
    const failures: string[] = [];
    for (const userId of schedule.recipients) {
      const member = members.find((each) => each.userId === userId);
      if (!member) {
        skipped.push({ name: '', why: 'left-the-team' });
        continue;
      }
      if (!this.mayRead(member, schedule, on)) {
        skipped.push({ name: member.name, why: 'cannot-read' });
        continue;
      }
      for (const channel of schedule.channels) {
        const key = `report-send:${send.id}:${userId}:${channel}`;
        if (delivered.includes(key)) continue;
        const to = channel === 'email' ? member.email : member.whatsapp;
        if (!to) {
          skipped.push({ name: member.name, channel, why: 'no-whatsapp' });
          continue;
        }
        const service: Ready<MessageConnector> | undefined = serviceFor(channel);
        if (!service) {
          skipped.push({ name: member.name, channel, why: 'no-service' });
          continue;
        }
        const attached = channel === 'email' && !!service.files;
        const message = reportMessage(answer, {
          language,
          zone: store.zone,
          show: schedule.view.show,
          scheduleName: schedule.name,
          storeName: store.name,
          madeBy: schedule.madeByName,
          link,
          attached,
        });
        try {
          await service.send({
            channel,
            to,
            ...(channel === 'email' ? { subject: message.subject } : {}),
            text: message.text,
            idempotencyKey: key,
            ...(attached ? { attachments: [file] } : {}),
          });
          delivered.push(key);
          // Kept at once: a worker that stops halfway sends only the rest next time.
          await this.tools.db.inStore(storeId, (tx) =>
            tx.update(reportSends).set({ delivered }).where(eq(reportSends.id, send.id)),
          );
        } catch (error) {
          // Never the address or the message: only which service and what it said.
          failures.push(`${channel === 'email' ? 'Email' : 'WhatsApp'}: ${(error as Error).message}`.slice(0, 300));
        }
      }
    }
    return { delivered, skipped, failures };
  }

  /** Sent, waiting to be tried again, or failed, with a line in Activity once it is over. */
  private async finish(
    storeId: string,
    send: Send,
    outcome: { delivered: string[]; skipped: Skipped[]; failures: string[] },
    final: boolean,
    schedule: Schedule | undefined,
    /** Failed for good, without pausing the schedule: the next send may reach someone. */
    over = false,
    now = new Date(),
  ): Promise<void> {
    // Counted when the send was taken.
    const tries = send.tries;
    const again = outcome.failures.length > 0 && !final && !over && tries < SEND_TRIES;
    const state = outcome.failures.length === 0 ? 'sent' : again ? 'waiting' : 'failed';
    await this.tools.db.inStore(storeId, async (tx) => {
      await tx
        .update(reportSends)
        .set({
          state,
          delivered: outcome.delivered,
          skipped: outcome.skipped,
          error: outcome.failures.length > 0 ? outcome.failures.join(' · ') : null,
          tryAt: again ? new Date(now.getTime() + RETRY_MINUTES[tries - 1]! * 60_000) : now,
          ...(state === 'sent' ? { sentAt: new Date() } : {}),
        })
        .where(eq(reportSends.id, send.id));
      if (final) {
        await tx
          .update(reportSchedules)
          .set({ paused: true, pausedWhy: outcome.failures[0] ?? null })
          .where(eq(reportSchedules.id, send.scheduleId));
      }
      if (state === 'waiting') return;
      const [row] = schedule
        ? [schedule]
        : await tx.select().from(reportSchedules).where(eq(reportSchedules.id, send.scheduleId));
      if (!row) return;
      await audit(
        tx,
        { userId: row.madeBy, name: row.madeByName, ...(row.madeByAgent ? { agentKeyId: row.madeBy } : {}) },
        {
          storeId,
          action: state === 'sent' ? 'report.sent' : 'report.send.failed',
          subject: row.name,
          details: {
            report: row.reportId,
            messages: outcome.delivered.length,
            skipped: outcome.skipped.length,
            ...(outcome.failures.length > 0
              ? {
                  error: outcome.failures
                    .map((failure) => (failure in SEND_PROBLEMS ? SEND_PROBLEMS[failure as SendProblem] : failure))
                    .join(' · '),
                }
              : {}),
          },
        },
      );
    });
  }
}
