import { Controller, Delete, Get, Inject, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { audit, changes } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { memberships, reportSchedules, reportSends, roles, stores, users } from '../db/schema.js';
import { conflict, invalid, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { Figures, textView } from './figures.service.js';
import { dateIn, label, offsetAt, shift, type Day } from './periods.js';
import { Reports } from './reports.js';

export const SCHEDULE_REPORTS = 'reports.schedule';
/** The most schedules a store keeps, and the most people one goes to. */
export const MOST_SCHEDULES = 100;
export const MOST_RECIPIENTS = 50;

export type Every = 'day' | 'week' | 'month';

/** How a scheduled report is shown: as the report page shows it, without the period, which each send sets. */
export interface ScheduleView {
  group?: string | undefined;
  /** The numbers in it; empty for every one. */
  show: string[];
  filters: Record<string, string[]>;
}

/** Someone a send did not reach, and why. */
export interface Skipped {
  name: string;
  channel?: 'email' | 'whatsapp';
  why: 'left-the-team' | 'cannot-read' | 'no-whatsapp' | 'no-service';
}

// When ----------------------------------------------------------------------------------------------------------------

/** The moment a day's clock shows a time in a zone. Asked twice, so a change of the clocks that day is taken into account. */
function momentOf(day: Day, time: string, zone: string): Date {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(day.year, day.month - 1, day.day, hour, minute);
  let at = guess - offsetAt(new Date(guess), zone) * 60_000;
  at = guess - offsetAt(new Date(at), zone) * 60_000;
  return new Date(at);
}

const weekday = (day: Day) => new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();

/** The first moment after `after` a schedule goes: its time, on its days, on the store's clock. */
export function nextSend(schedule: { every: Every; time: string; weekdays: number[] }, zone: string, after: Date) {
  const today = dateIn(after, zone);
  for (let ahead = 0; ahead <= 62; ahead++) {
    const day = shift(today, { days: ahead });
    const goes =
      schedule.every === 'day' ||
      (schedule.every === 'week' && schedule.weekdays.includes(weekday(day))) ||
      (schedule.every === 'month' && day.day === 1);
    if (!goes) continue;
    const at = momentOf(day, schedule.time, zone);
    if (at > after) return at;
  }
  throw new Error('A schedule always goes within two months');
}

/**
 * The period a send is about: the one that ended before it was due. Yesterday for a daily one, last week (Monday to
 * Sunday) for a weekly one, last month for a monthly one, each set beside the one before it.
 */
export function periodOfSend(every: Every, dueAt: Date, zone: string) {
  const today = dateIn(dueAt, zone);
  if (every === 'month') return { period: 'last-month' as const };
  if (every === 'day') {
    const yesterday = label(shift(today, { days: -1 }), 'day');
    return { period: 'custom' as const, from: yesterday, to: yesterday };
  }
  const monday = shift(today, { days: -(((weekday(today) + 6) % 7) + 7) });
  return { period: 'custom' as const, from: label(monday, 'day'), to: label(shift(monday, { days: 6 }), 'day') };
}

// What it takes and gives --------------------------------------------------------------------------------------------

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHANNELS = ['email', 'whatsapp'] as const;

const viewInput = z.object({
  group: z.string().max(40).optional(),
  show: z.array(z.string().max(40)).max(20).default([]),
  filters: z.record(z.string().max(80), z.array(z.string().max(100)).min(1).max(50)).default({}),
});

const fields = {
  name: z.string().trim().min(1).max(80),
  view: viewInput,
  every: z.enum(['day', 'week', 'month']),
  /** On the store's clock, such as "08:00". */
  time: z.string().regex(TIME, 'Give a time such as 08:00'),
  /** For a weekly one: the days it goes, 0 for Sunday to 6 for Saturday. */
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  channels: z.array(z.enum(CHANNELS)).min(1).max(2),
  /** People in the team, by user id. */
  recipients: z.array(z.uuid()).min(1).max(MOST_RECIPIENTS),
  language: z.enum(['en', 'ar']),
  paused: z.boolean().default(false),
};

export const newSchedule = z.object({ reportId: z.string().max(80), ...fields });
export const scheduleChange = z.object(fields).partial().strict();

/**
 * Why the platform itself stopped a send or paused a schedule. The tables keep the code, so each person reads the reason
 * in their own language; the API gives the English sentence too, for agents and logs. Failures a message service gives
 * are kept as it wrote them.
 */
export const SEND_PROBLEMS = {
  'schedule-gone': 'The schedule is gone.',
  'maker-left':
    'The person who made this schedule is no longer in the team. Someone who may read the report can change it to take it over.',
  'maker-cannot-read':
    'The role of whoever made this schedule can no longer read the report as it is set, or its app is off. Someone who may read it can change the schedule to take it over.',
  'reached-nobody': 'It reached nobody: see who was left out, and why.',
  'not-worked-out': 'The report could not be worked out. It is tried again.',
} as const;
export type SendProblem = keyof typeof SEND_PROBLEMS;
const problemOf = (stored: string | null) => (stored && stored in SEND_PROBLEMS ? (stored as SendProblem) : null);
const sentenceOf = (stored: string | null) => {
  const problem = problemOf(stored);
  return problem ? SEND_PROBLEMS[problem] : stored;
};
const problemKind = z.enum(Object.keys(SEND_PROBLEMS) as [SendProblem, ...SendProblem[]]).nullable();

const sendView = z.object({
  id: z.string(),
  dueAt: z.date(),
  reason: z.enum(['schedule', 'now']),
  state: z.enum(['waiting', 'sent', 'failed']),
  tries: z.number(),
  error: z.string().nullable(),
  /** Set when the platform itself gave the error, so it can be told in any language. */
  problem: problemKind,
  sentAt: z.date().nullable(),
  /** How many messages went. */
  delivered: z.number(),
  skipped: z.array(
    z.object({
      name: z.string(),
      channel: z.enum(CHANNELS).optional(),
      why: z.enum(['left-the-team', 'cannot-read', 'no-whatsapp', 'no-service']),
    }),
  ),
});

const recipientView = z.object({
  userId: z.string(),
  name: z.string(),
  /** Still in the team, and their role may read the report: they get it. */
  inTeam: z.boolean(),
  canRead: z.boolean(),
  hasWhatsapp: z.boolean(),
});

export const scheduleView = z.object({
  id: z.string(),
  name: z.string(),
  reportId: z.string(),
  /** Null when the report is gone: its app is off, or the people who made it lost the right to read it. */
  reportLabel: textView.nullable(),
  view: z.object({
    group: z.string().optional(),
    show: z.array(z.string()),
    filters: z.record(z.string(), z.array(z.string())),
  }),
  every: z.enum(['day', 'week', 'month']),
  time: z.string(),
  weekdays: z.array(z.number()),
  channels: z.array(z.enum(CHANNELS)),
  recipients: z.array(recipientView),
  language: z.enum(['en', 'ar']),
  paused: z.boolean(),
  pausedWhy: z.string().nullable(),
  /** Set when the platform paused it, so the reason can be told in any language. */
  pausedProblem: problemKind,
  timeZone: z.string(),
  nextAt: z.date().nullable(),
  madeByName: z.string(),
  last: sendView.nullable(),
});

export const scheduleDetail = scheduleView.extend({ sends: z.array(sendView) });

type Row = typeof reportSchedules.$inferSelect;
type SendRow = typeof reportSends.$inferSelect;
type Input = z.output<typeof newSchedule>;

const sendOf = (send: SendRow): z.input<typeof sendView> => ({
  id: send.id,
  dueAt: send.dueAt,
  reason: send.reason,
  state: send.state,
  tries: send.tries,
  error: sentenceOf(send.error),
  problem: problemOf(send.error),
  sentAt: send.sentAt,
  delivered: send.delivered.length,
  skipped: send.skipped,
});

/** A person of the store's team, with what their role lets them do there. */
export interface Member {
  userId: string;
  name: string;
  email: string;
  whatsapp: string | null;
  permissions: string[];
}

/** The people of the store's team among these, with their roles' permissions. */
export async function membersOf(tx: StoreTx, ids: readonly string[]): Promise<Member[]> {
  if (ids.length === 0) return [];
  return tx
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      whatsapp: users.whatsapp,
      permissions: roles.permissions,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(inArray(memberships.userId, [...ids]));
}

/** Reports sent to people in the team on a schedule. The worker sends them (report-sender.ts). */
@Injectable()
export class ReportSchedules {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
    @Inject(Figures) private readonly figures: Figures,
    @Inject(Reports) private readonly reports: Reports,
  ) {}

  list(staff: Staff): Promise<z.input<typeof scheduleView>[]> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const rows = await tx.select().from(reportSchedules).orderBy(asc(reportSchedules.name), asc(reportSchedules.id));
      const lasts = rows.length
        ? await tx
            .selectDistinctOn([reportSends.scheduleId])
            .from(reportSends)
            .where(
              inArray(
                reportSends.scheduleId,
                rows.map((row) => row.id),
              ),
            )
            .orderBy(reportSends.scheduleId, desc(reportSends.createdAt))
        : [];
      const last = new Map(lasts.map((send) => [send.scheduleId, send]));
      const context = await this.contextOf(tx, rows);
      return rows.map((row) => this.viewOf(row, last.get(row.id) ?? null, context));
    });
  }

  read(staff: Staff, id: string): Promise<z.input<typeof scheduleDetail>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const row = await this.one(tx, id);
      const sends = await tx
        .select()
        .from(reportSends)
        .where(eq(reportSends.scheduleId, id))
        .orderBy(desc(reportSends.createdAt))
        .limit(20);
      return {
        ...this.viewOf(row, sends[0] ?? null, await this.contextOf(tx, [row])),
        sends: sends.map(sendOf),
      };
    });
  }

  /** The team, each saying whether their role may read the report: who a schedule of it can go to. */
  recipients(staff: Staff, reportId: string): Promise<z.input<typeof recipientView>[]> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const found = this.modules.reports.get(reportId);
      if (!found || !can(staff.permissions, found.report.permission)) throw notFound('report');
      const team = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .orderBy(asc(users.name));
      const members = await membersOf(
        tx,
        team.map((each) => each.userId),
      );
      const on = await this.figures.switchedOn(tx);
      const byId = new Map(members.map((member) => [member.userId, member]));
      return team.flatMap(({ userId }) => {
        const member = byId.get(userId);
        if (!member) return [];
        return [
          {
            userId,
            name: member.name,
            inTeam: true,
            canRead: this.mayRead(member.permissions, reportId, {}, on),
            hasWhatsapp: !!member.whatsapp,
          },
        ];
      });
    });
  }

  create(staff: Staff, input: Input): Promise<z.input<typeof scheduleView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const [count] = await tx.select({ count: sql<number>`count(*)::int` }).from(reportSchedules);
      if (count!.count >= MOST_SCHEDULES) {
        throw conflict('TOO_MANY_SCHEDULES', `A store keeps at most ${MOST_SCHEDULES} report schedules.`);
      }
      const zone = await this.checked(tx, staff, input);
      const [row] = await tx
        .insert(reportSchedules)
        .values({
          storeId: tx.storeId,
          name: input.name,
          reportId: input.reportId,
          view: input.view,
          every: input.every,
          time: input.time,
          weekdays: input.every === 'week' ? input.weekdays : [],
          channels: [...new Set(input.channels)],
          recipients: [...new Set(input.recipients)],
          language: input.language,
          paused: input.paused,
          nextAt: nextSend(input, zone, new Date()),
          madeBy: staff.userId,
          madeByName: staff.name,
          madeByAgent: !!staff.agentKeyId,
        })
        .returning();
      await audit(tx, staff, {
        storeId: tx.storeId,
        action: 'report.schedule.made',
        subject: input.name,
        details: { report: input.reportId, every: input.every, recipients: row!.recipients.length },
      });
      return this.viewOf(row!, null, await this.contextOf(tx, [row!]));
    });
  }

  change(staff: Staff, id: string, input: z.output<typeof scheduleChange>): Promise<z.input<typeof scheduleView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const before = await this.one(tx, id);
      const after: Input = {
        reportId: before.reportId,
        name: input.name ?? before.name,
        view: input.view ?? { show: before.view.show, filters: before.view.filters, group: before.view.group },
        every: input.every ?? before.every,
        time: input.time ?? before.time,
        weekdays: input.weekdays ?? before.weekdays,
        channels: input.channels ?? before.channels,
        recipients: input.recipients ?? before.recipients,
        language: input.language ?? before.language,
        paused: input.paused ?? before.paused,
      };
      const zone = await this.checked(
        tx,
        staff,
        after,
        after.recipients.filter((userId) => !before.recipients.includes(userId)),
      );
      const values = {
        name: after.name,
        view: after.view,
        every: after.every,
        time: after.time,
        weekdays: after.every === 'week' ? after.weekdays : [],
        channels: [...new Set(after.channels)],
        recipients: [...new Set(after.recipients)],
        language: after.language,
        paused: after.paused,
      };
      const [row] = await tx
        .update(reportSchedules)
        .set({
          ...values,
          // Whoever changes it reads the report from now on, with their own rights.
          madeBy: staff.userId,
          madeByName: staff.name,
          madeByAgent: !!staff.agentKeyId,
          pausedWhy: after.paused ? before.pausedWhy : null,
          nextAt: nextSend(after, zone, new Date()),
          updatedAt: new Date(),
        })
        .where(eq(reportSchedules.id, id))
        .returning();
      const changed = changes(
        {
          name: before.name,
          every: before.every,
          time: before.time,
          weekdays: before.weekdays,
          channels: before.channels,
          recipients: before.recipients.length,
          language: before.language,
          paused: before.paused,
        },
        { ...values, recipients: values.recipients.length },
      );
      if (JSON.stringify(before.view) !== JSON.stringify(values.view))
        changed['view'] = { from: before.view, to: values.view };
      await audit(tx, staff, {
        storeId: tx.storeId,
        action: 'report.schedule.changed',
        subject: row!.name,
        details: { report: row!.reportId, changes: changed },
      });
      const [last] = await tx
        .select()
        .from(reportSends)
        .where(eq(reportSends.scheduleId, id))
        .orderBy(desc(reportSends.createdAt))
        .limit(1);
      return this.viewOf(row!, last ?? null, await this.contextOf(tx, [row!]));
    });
  }

  remove(staff: Staff, id: string): Promise<void> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const row = await this.one(tx, id);
      await tx.delete(reportSchedules).where(eq(reportSchedules.id, id));
      await audit(tx, staff, {
        storeId: tx.storeId,
        action: 'report.schedule.deleted',
        subject: row.name,
        details: { report: row.reportId },
      });
    });
  }

  /** Sends it now, about the period that just ended (yesterday, last week or last month), leaving the next send as it is. */
  sendNow(staff: Staff, id: string): Promise<z.input<typeof sendView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const row = await this.one(tx, id);
      await this.checked(tx, staff, { ...row, view: { ...row.view } }, []);
      const [waiting] = await tx
        .select({ id: reportSends.id })
        .from(reportSends)
        .where(and(eq(reportSends.scheduleId, id), eq(reportSends.state, 'waiting')))
        .limit(1);
      if (waiting) throw conflict('SEND_WAITING', 'A send of this schedule is on its way. Wait for it to go.');
      const [send] = await tx
        .insert(reportSends)
        .values({ storeId: tx.storeId, scheduleId: id, dueAt: new Date(), reason: 'now' })
        .returning();
      return sendOf(send!);
    });
  }

  private async one(tx: StoreTx, id: string): Promise<Row> {
    const [row] = await tx.select().from(reportSchedules).where(eq(reportSchedules.id, id));
    if (!row) throw notFound('report schedule');
    return row;
  }

  /**
   * That the person may read the report as it will be sent, and that everyone it goes to may too. Gives the store's
   * time zone, which the schedule's times are in.
   */
  private async checked(tx: StoreTx, staff: Staff, input: Input, added = input.recipients): Promise<string> {
    if (input.every === 'week' && input.weekdays.length === 0) throw invalid({ weekdays: 'Choose the days it goes' });
    const [store] = await tx.select({ zone: stores.timeZone }).from(stores).where(eq(stores.id, tx.storeId));
    if (!store) throw notFound('store');
    // As the report page would show it: an unknown report, group, number or filter is refused here, not at 8 tomorrow.
    const answer = await this.reports.readAt(
      tx,
      staff,
      input.reportId,
      { period: '7d', compare: 'earlier', group: input.view.group, filter: input.view.filters },
      new Date(),
    );
    const unknown = input.view.show.find((each) => !answer.report.measures.some((measure) => measure.id === each));
    if (unknown) throw invalid({ 'view.show': `This report has no number "${unknown}"` });
    // Only the people added are checked: someone who lost the right since is left out when it is sent, and says so.
    const members = await membersOf(tx, added);
    const on = await this.figures.switchedOn(tx);
    for (const userId of added) {
      const member = members.find((each) => each.userId === userId);
      if (!member) throw invalid({ recipients: 'Everyone it goes to must be in the store’s team' });
      if (!this.mayRead(member.permissions, input.reportId, input.view.filters, on)) {
        throw invalid({ recipients: `${member.name}’s role cannot read this report` });
      }
    }
    return store.zone;
  }

  /** Whether a role may read the report with these filters: what the person would see on its page. */
  mayRead(permissions: string[], reportId: string, filters: Record<string, string[]>, on: Set<string>): boolean {
    const found = this.modules.reports.get(reportId);
    if (!found || !on.has(found.module.id) || !can(permissions, found.report.permission)) return false;
    const usable = new Set(this.figures.usable({ permissions } as Staff, on).map(([id]) => id));
    return Object.keys(filters).every((id) => usable.has(id));
  }

  private async contextOf(tx: StoreTx, rows: Row[]) {
    const [store] = await tx.select({ zone: stores.timeZone }).from(stores).where(eq(stores.id, tx.storeId));
    const members = await membersOf(tx, [...new Set(rows.flatMap((row) => row.recipients))]);
    return { zone: store?.zone ?? 'UTC', members, on: await this.figures.switchedOn(tx) };
  }

  private viewOf(
    row: Row,
    last: SendRow | null,
    context: { zone: string; members: Member[]; on: Set<string> },
  ): z.input<typeof scheduleView> {
    const found = this.modules.reports.get(row.reportId);
    return {
      id: row.id,
      name: row.name,
      reportId: row.reportId,
      reportLabel: found && context.on.has(found.module.id) ? found.report.label : null,
      view: { ...(row.view.group ? { group: row.view.group } : {}), show: row.view.show, filters: row.view.filters },
      every: row.every,
      time: row.time,
      weekdays: row.weekdays,
      channels: row.channels,
      recipients: row.recipients.map((userId) => {
        const member = context.members.find((each) => each.userId === userId);
        return {
          userId,
          name: member?.name ?? '',
          inTeam: !!member,
          canRead: !!member && this.mayRead(member.permissions, row.reportId, row.view.filters, context.on),
          hasWhatsapp: !!member?.whatsapp,
        };
      }),
      language: row.language,
      paused: row.paused,
      pausedWhy: sentenceOf(row.pausedWhy),
      pausedProblem: problemOf(row.pausedWhy),
      timeZone: context.zone,
      nextAt: row.paused ? null : row.nextAt,
      madeByName: row.madeByName,
      last: last ? sendOf(last) : null,
    };
  }
}

const access = { permission: SCHEDULE_REPORTS };

@ApiTags('Reports')
@Controller('stores/:storeId/report-schedules')
export class ReportSchedulesController {
  constructor(@Inject(ReportSchedules) private readonly schedules: ReportSchedules) {}

  @Get()
  @Endpoint({
    summary:
      'The reports sent to people in the team on a schedule: when each goes next, to whom, and how its last send went',
    access,
    risk: 'read',
    returns: z.array(scheduleView),
  })
  list(@CurrentStaff() staff: Staff) {
    return this.schedules.list(staff);
  }

  @Get('recipients')
  @Endpoint({
    summary: 'The people in the team a schedule of this report can go to: those whose role may read it',
    access,
    risk: 'read',
    query: z.object({ report: z.string().max(80) }),
    returns: z.array(recipientView),
  })
  recipients(@CurrentStaff() staff: Staff, @Input('query') query: { report: string }) {
    return this.schedules.recipients(staff, query.report);
  }

  @Get(':id')
  @Endpoint({ summary: 'A report schedule and its last sends', access, risk: 'read', returns: scheduleDetail })
  read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.read(staff, id);
  }

  @Post()
  @Endpoint({
    summary:
      'Send a report to people in the team every day, week or month, by email (with the Excel file) or WhatsApp. Each send is about the period that just ended: yesterday, last week or last month. Everyone it goes to must be in the team and their role able to read the report',
    access,
    risk: 'change',
    body: newSchedule,
    returns: scheduleView,
    status: 201,
  })
  create(@CurrentStaff() staff: Staff, @Input('body') input: Input) {
    return this.schedules.create(staff, input);
  }

  @Patch(':id')
  @Endpoint({
    summary: 'Change a report schedule, or pause it (`paused`). From then on it is read with your rights',
    access,
    risk: 'change',
    body: scheduleChange,
    returns: scheduleView,
  })
  change(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof scheduleChange>,
  ) {
    return this.schedules.change(staff, id, input);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Stop sending a report and forget the schedule', access, risk: 'final' })
  async remove(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    await this.schedules.remove(staff, id);
  }

  @Post(':id/send')
  @Endpoint({
    summary: 'Send a scheduled report now, about the period that just ended: yesterday, last week or last month',
    access,
    risk: 'change',
    returns: sendView,
    status: 201,
  })
  sendNow(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.sendNow(staff, id);
  }
}
