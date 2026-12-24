import { Controller, Delete, Get, Inject, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, desc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { audit } from '../audit/audit.js';
import { Database, type StoreTx } from '../db/database.js';
import { dashboards } from '../db/schema.js';
import { forbidden, invalid, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { COMPARES, parseDay, PERIODS } from './periods.js';

/** Who may make and change the dashboards everyone in the store sees. Anyone may keep dashboards of their own. */
export const SHARED_DASHBOARDS = 'dashboards.edit';
/** How many parts one dashboard holds at most. */
export const MOST_PARTS = 30;

const width = z.enum(['third', 'half', 'full']);
const key = z.string().regex(/^[A-Za-z0-9-]{1,40}$/, 'A part needs a short key of letters, digits and dashes');
const figureId = z.string().max(80);

/** One part of a dashboard. Its `key` stays the same when it moves, so the screen can follow it. */
export const dashboardPart = z.discriminatedUnion('kind', [
  /** A row of figures, each with the change since the period it is set beside. */
  z.object({ key, kind: z.literal('figures'), width, ids: z.array(figureId).min(1).max(6) }),
  /** One figure over time. */
  z.object({ key, kind: z.literal('chart'), width, id: figureId, look: z.enum(['line', 'area']).default('area') }),
  /** A breakdown's biggest parts. */
  z.object({
    key,
    kind: z.literal('breakdown'),
    width,
    id: figureId,
    as: z.enum(['bars', 'donut', 'table']).default('bars'),
    limit: z.number().int().min(3).max(20).default(8),
  }),
  /**
   * A report's view, such as a chart pinned from the assistant's answer: its group, the numbers to show (the first is
   * drawn), and filters of its own. It follows the dashboard's period; its own filters win over the dashboard's.
   */
  z.object({
    key,
    kind: z.literal('report'),
    width,
    id: figureId,
    group: z.string().max(40),
    measures: z.array(z.string().max(40)).min(1).max(4),
    filters: z.record(z.string().max(80), z.array(z.string().max(100)).min(1).max(50)).default({}),
    /** chart: the totals and a chart of the first number. numbers: the totals alone. */
    show: z.enum(['chart', 'numbers']).default('chart'),
  }),
]);
export type DashboardPart = z.output<typeof dashboardPart>;

/** What a dashboard opens with. Changing them while looking only changes the address, never the dashboard. */
export const dashboardView = z
  .object({
    period: z.enum(PERIODS).default('30d'),
    from: z.string().max(10).optional(),
    to: z.string().max(10).optional(),
    compare: z.enum(COMPARES).default('earlier'),
    /** Filter ids and the values any of which counts, as the figures endpoint takes them. */
    filters: z.record(z.string().max(80), z.array(z.string().max(100)).min(1).max(50)).default({}),
  })
  .superRefine((view, context) => {
    if (view.period !== 'custom') return;
    const from = view.from ? parseDay(view.from) : undefined;
    const to = view.to ? parseDay(view.to) : undefined;
    if (!from || !to || `${view.from}` > `${view.to}`) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'Give the first and last day, such as 2026-11-01' });
    }
  });
export type DashboardView = z.output<typeof dashboardView>;

const name = z.string().trim().min(1, 'Give it a name').max(80);

export const newDashboard = z.object({
  name,
  /** Shared with everyone in the store (needs `dashboards.edit`), or only for you. */
  shared: z.boolean().default(false),
  parts: z.array(dashboardPart).max(MOST_PARTS).default([]),
  view: dashboardView.default({ period: '30d', compare: 'earlier', filters: {} }),
});
export const dashboardChange = z.object({
  name: name.optional(),
  shared: z.boolean().optional(),
  parts: z.array(dashboardPart).max(MOST_PARTS).optional(),
  view: dashboardView.optional(),
});

/** One part to add at the end. */
export const newPart = z.object({ part: dashboardPart });

const summary = {
  id: z.string(),
  name: z.string(),
  shared: z.boolean(),
  /** You made it. */
  mine: z.boolean(),
  /** You may change and delete it. */
  canEdit: z.boolean(),
  updatedAt: z.date(),
};
export const dashboardSummary = z.object({ ...summary, parts: z.number() });
export const dashboardDetail = z.object({ ...summary, parts: z.array(dashboardPart), view: dashboardView });

type Row = typeof dashboards.$inferSelect;

/** The dashboards of a store: the shared ones, and each person's own. */
@Injectable()
export class Dashboards {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
  ) {}

  list(staff: Staff): Promise<z.input<typeof dashboardSummary>[]> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const rows = await tx
        .select()
        .from(dashboards)
        .where(seenBy(staff))
        .orderBy(desc(dashboards.shared), asc(dashboards.name), asc(dashboards.id));
      return rows.map((row) => ({ ...this.summaryOf(staff, row), parts: row.parts.length }));
    });
  }

  read(staff: Staff, id: string) {
    return this.db.inStore(staff.storeId, async (tx) => this.detailOf(staff, await this.find(tx, staff, id)));
  }

  make(staff: Staff, input: z.output<typeof newDashboard>) {
    if (input.shared && !can(staff.permissions, SHARED_DASHBOARDS)) {
      throw forbidden('Only people who may change shared dashboards can share one with the store.');
    }
    this.check(input.parts, input.view);
    return this.db.inStore(staff.storeId, async (tx) => {
      const [row] = await tx
        .insert(dashboards)
        .values({ storeId: tx.storeId, ownerId: staff.userId, ...input })
        .returning();
      if (row!.shared) await audit(tx, staff, { storeId: tx.storeId, action: 'dashboard.made', subject: row!.name });
      return this.detailOf(staff, row!);
    });
  }

  change(staff: Staff, id: string, input: z.output<typeof dashboardChange>) {
    this.check(input.parts, input.view);
    return this.db.inStore(staff.storeId, async (tx) => {
      const before = await this.find(tx, staff, id, true);
      if (!this.mayEdit(staff, before)) throw forbidden('Only people who may change shared dashboards can change it.');
      if (input.shared !== undefined && input.shared !== before.shared && !can(staff.permissions, SHARED_DASHBOARDS)) {
        throw forbidden('Only people who may change shared dashboards can share or unshare one.');
      }
      const [row] = await tx
        .update(dashboards)
        .set({
          ...input,
          // One taken back from the store becomes the own dashboard of whoever took it back.
          ...(input.shared === false && before.shared ? { ownerId: staff.userId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(dashboards.id, id))
        .returning();
      if (before.shared || row!.shared) {
        const action =
          before.shared === row!.shared ? 'dashboard.changed' : row!.shared ? 'dashboard.shared' : 'dashboard.unshared';
        const details = before.name === row!.name ? undefined : { name: { from: before.name, to: row!.name } };
        await audit(tx, staff, { storeId: tx.storeId, action, subject: row!.name, ...(details ? { details } : {}) });
      }
      return this.detailOf(staff, row!);
    });
  }

  /** Adds one part at the end, such as a chart pinned from the assistant, without sending the whole dashboard. */
  addPart(staff: Staff, id: string, part: DashboardPart) {
    this.check([part]);
    return this.db.inStore(staff.storeId, async (tx) => {
      const before = await this.find(tx, staff, id, true);
      if (!this.mayEdit(staff, before)) throw forbidden('Only people who may change shared dashboards can change it.');
      if (before.parts.length >= MOST_PARTS) {
        throw invalid({ part: `A dashboard holds at most ${MOST_PARTS} parts. Take one off first.` });
      }
      if (before.parts.some((each) => each.key === part.key)) throw invalid({ 'part.key': 'A part has this key' });
      const [row] = await tx
        .update(dashboards)
        .set({ parts: [...before.parts, part], updatedAt: new Date() })
        .where(eq(dashboards.id, id))
        .returning();
      if (row!.shared) {
        await audit(tx, staff, { storeId: tx.storeId, action: 'dashboard.changed', subject: row!.name });
      }
      return this.detailOf(staff, row!);
    });
  }

  remove(staff: Staff, id: string) {
    return this.db.inStore(staff.storeId, async (tx) => {
      const row = await this.find(tx, staff, id, true);
      if (!this.mayEdit(staff, row)) throw forbidden('Only people who may change shared dashboards can delete it.');
      await tx.delete(dashboards).where(eq(dashboards.id, id));
      if (row.shared) await audit(tx, staff, { storeId: tx.storeId, action: 'dashboard.deleted', subject: row.name });
    });
  }

  /** Refuses parts and filters no installed module offers. Ones the person may not see are kept: others may. */
  private check(parts?: DashboardPart[], view?: DashboardView) {
    const fields: Record<string, string> = {};
    const keys = new Set<string>();
    parts?.forEach((part, index) => {
      if (keys.has(part.key)) fields[`parts.${index}.key`] = 'Two parts have the same key';
      keys.add(part.key);
      if (part.kind === 'figures') {
        const unknown = part.ids.find((id) => !this.modules.figures.has(id));
        if (unknown) fields[`parts.${index}.ids`] = `There is no figure "${unknown}"`;
      } else if (part.kind === 'chart') {
        const figure = this.modules.figures.get(part.id)?.figure;
        if (!figure) fields[`parts.${index}.id`] = `There is no figure "${part.id}"`;
        else if ((figure.kind ?? 'period') !== 'period' || !figure.points) {
          fields[`parts.${index}.id`] = `"${part.id}" cannot be drawn over time`;
        }
      } else if (part.kind === 'report') {
        const problem = this.reportProblem(part);
        if (problem) fields[`parts.${index}.${problem.field}`] = problem.message;
      } else if (!this.modules.breakdowns.has(part.id)) {
        fields[`parts.${index}.id`] = `There is no breakdown "${part.id}"`;
      }
    });
    const filter = Object.keys(view?.filters ?? {}).find((id) => !this.modules.filters.has(id));
    if (filter) fields['view.filters'] = `There is no filter "${filter}"`;
    if (Object.keys(fields).length > 0) throw invalid(fields);
  }

  /** What is wrong with a report part: a report, group, number or filter its report does not have. */
  private reportProblem(part: Extract<DashboardPart, { kind: 'report' }>) {
    const report = this.modules.reports.get(part.id)?.report;
    if (!report) return { field: 'id', message: `There is no report "${part.id}"` };
    if (!report.groups.some((group) => group.id === part.group)) {
      const groups = report.groups.map((group) => group.id).join(', ');
      return { field: 'group', message: `The report has no group "${part.group}". Its groups are: ${groups}` };
    }
    const measure = part.measures.find((id) => !report.measures.some((each) => each.id === id));
    if (measure) {
      const measures = report.measures.map((each) => each.id).join(', ');
      return { field: 'measures', message: `The report has no number "${measure}". Its numbers are: ${measures}` };
    }
    const filter = Object.keys(part.filters).find((id) => !(report.filters ?? []).includes(id));
    if (filter) return { field: 'filters', message: `The report cannot be narrowed by "${filter}"` };
    return undefined;
  }

  private async find(tx: StoreTx, staff: Staff, id: string, hold = false): Promise<Row> {
    const query = tx
      .select()
      .from(dashboards)
      .where(and(eq(dashboards.id, id), seenBy(staff)));
    const [row] = hold ? await query.for('update') : await query;
    if (!row) throw notFound('dashboard');
    return row;
  }

  private mayEdit(staff: Staff, row: Row) {
    return row.shared ? can(staff.permissions, SHARED_DASHBOARDS) : row.ownerId === staff.userId;
  }

  private summaryOf(staff: Staff, row: Row) {
    return {
      id: row.id,
      name: row.name,
      shared: row.shared,
      mine: row.ownerId === staff.userId,
      canEdit: this.mayEdit(staff, row),
      updatedAt: row.updatedAt,
    };
  }

  private detailOf(staff: Staff, row: Row): z.input<typeof dashboardDetail> {
    return { ...this.summaryOf(staff, row), parts: row.parts, view: row.view };
  }
}

/** The shared dashboards, and the person's own. */
const seenBy = (staff: Staff) => or(eq(dashboards.shared, true), eq(dashboards.ownerId, staff.userId));

@ApiTags('Dashboards')
@Controller('stores/:storeId/dashboards')
export class DashboardsController {
  constructor(@Inject(Dashboards) private readonly dashboards: Dashboards) {}

  @Get()
  @Endpoint({
    summary: "The store's shared dashboards, then your own",
    access: 'store-member',
    risk: 'read',
    returns: z.array(dashboardSummary),
  })
  list(@CurrentStaff() staff: Staff) {
    return this.dashboards.list(staff);
  }

  @Get(':id')
  @Endpoint({
    summary:
      'One dashboard: its parts in order and the period and filters it opens with. Get the numbers from the figures and breakdowns endpoints',
    access: 'store-member',
    risk: 'read',
    returns: dashboardDetail,
  })
  read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.dashboards.read(staff, id);
  }

  @Post()
  @Endpoint({
    summary:
      'Make a dashboard from figures, breakdowns (see figures/catalog) and report views (see reports): only for you, or shared with the store with `dashboards.edit`',
    access: 'store-member',
    risk: 'change',
    status: 201,
    body: newDashboard,
    returns: dashboardDetail,
  })
  make(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof newDashboard>) {
    return this.dashboards.make(staff, input);
  }

  @Patch(':id')
  @Endpoint({
    summary: 'Rename a dashboard, change its parts or what it opens with, or share it with the store',
    access: 'store-member',
    risk: 'change',
    body: dashboardChange,
    returns: dashboardDetail,
  })
  change(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof dashboardChange>,
  ) {
    return this.dashboards.change(staff, id, input);
  }

  @Post(':id/parts')
  @Endpoint({
    summary:
      'Add one part at the end of a dashboard, such as a report view (`kind: report`) pinned from a chart: it follows the dashboard’s period',
    access: 'store-member',
    risk: 'change',
    status: 201,
    body: newPart,
    returns: dashboardDetail,
  })
  addPart(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof newPart>,
  ) {
    return this.dashboards.addPart(staff, id, input.part);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete a dashboard for good', access: 'store-member', risk: 'final' })
  remove(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.dashboards.remove(staff, id);
  }
}
