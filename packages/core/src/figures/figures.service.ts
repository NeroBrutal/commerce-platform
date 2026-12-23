import { Controller, Get, Inject, Injectable } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { can } from '../access/permissions.js';
import { Database, type StoreTx } from '../db/database.js';
import { storeModules, stores } from '../db/schema.js';
import { invalid, notFound } from '../errors.js';
import { CurrentStaff, Endpoint, Input } from '../http/endpoint.js';
import { ModuleCatalog } from '../modules/catalog.js';
import { PERIODS, spanOf, type Span } from './periods.js';

const ids = z
  .string()
  .max(2000)
  .transform((list) => [
    ...new Set(
      list
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ]);

export const figuresQuery = z.object({
  period: z.enum(PERIODS).default('30d'),
  /** Only these figures, such as `sales.sales,sales.orders`. Left out: every figure this person may see. */
  ids: ids.optional(),
  /** The figures to give a value of every day or month for, to draw. */
  points: ids.optional(),
});

export const breakdownQuery = z.object({
  /** Such as `sales.products`. */
  id: z.string().max(80),
  period: z.enum(PERIODS).default('30d'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const text = z.object({ en: z.string(), ar: z.string() });
const measure = z.enum(['money', 'number', 'percent']);
const periodView = {
  period: z.enum(PERIODS),
  timeZone: z.string(),
  currency: z.string(),
  step: z.enum(['day', 'month']),
  from: z.date(),
  to: z.date(),
  earlierFrom: z.date(),
  earlierTo: z.date(),
};

export const figuresView = z.object({
  ...periodView,
  /** The date of each point of a chart ("2026-12-01", or "2026-12" by month), and of the earlier period's. */
  dates: z.array(z.string()),
  earlierDates: z.array(z.string()),
  figures: z.array(
    z.object({
      id: z.string(),
      label: text,
      about: text,
      measure,
      goodWhen: z.enum(['up', 'down', 'either']),
      kind: z.enum(['period', 'now']),
      value: z.number().nullable(),
      /** The same over the earlier period; null for a `now` figure. */
      earlier: z.number().nullable(),
      /** Only when asked for: a value for each of `dates` and of `earlierDates`. */
      points: z.object({ values: z.array(z.number().nullable()), earlier: z.array(z.number().nullable()) }).optional(),
    }),
  ),
});

export const breakdownView = z.object({
  ...periodView,
  id: z.string(),
  label: text,
  about: text,
  measure,
  parts: z.array(
    z.object({ key: z.string(), name: z.partialRecord(z.enum(['en', 'ar']), z.string()), value: z.number() }),
  ),
  /** The whole, parts left out included. */
  total: z.number(),
});

/** Works out the figures modules declare, for one store, in its own time zone, with only what the person may see. */
@Injectable()
export class Figures {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
  ) {}

  list(staff: Staff, query: z.output<typeof figuresQuery>): Promise<z.input<typeof figuresView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const { span, currency, on } = await this.context(tx, query.period);
      const open = [...this.modules.figures].filter(
        ([, { figure, module }]) => on.has(module.id) && can(staff.permissions, figure.permission),
      );
      const chosen = query.ids
        ? query.ids.map((id) => {
            const found = open.find(([each]) => each === id);
            if (!found) throw invalid({ ids: `There is no figure "${id}" you can see here` });
            return found;
          })
        : open;
      const drawn = new Set(query.points ?? []);
      const figures = [];
      for (const [id, { figure }] of chosen) {
        const kind = figure.kind ?? 'period';
        const value = await figure.value(tx, span.now);
        const earlier = kind === 'period' ? await figure.value(tx, span.earlier) : null;
        let points;
        if (drawn.has(id) && kind === 'period' && figure.points) {
          const empty = figure.missing === 'none' ? null : 0;
          const now = await figure.points(tx, span.now);
          const before = await figure.points(tx, span.earlier);
          points = {
            values: span.dates.map((date) => now.get(date) ?? empty),
            earlier: span.earlierDates.map((date) => before.get(date) ?? empty),
          };
        }
        figures.push({
          id,
          label: figure.label,
          about: figure.about,
          measure: figure.measure,
          goodWhen: figure.goodWhen ?? 'up',
          kind,
          value,
          earlier,
          ...(points ? { points } : {}),
        });
      }
      return { ...periodOf(span, currency), dates: span.dates, earlierDates: span.earlierDates, figures };
    });
  }

  breakdown(staff: Staff, query: z.output<typeof breakdownQuery>): Promise<z.input<typeof breakdownView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const { span, currency, on } = await this.context(tx, query.period);
      const found = this.modules.breakdowns.get(query.id);
      if (!found || !on.has(found.module.id) || !can(staff.permissions, found.breakdown.permission)) {
        throw notFound('breakdown');
      }
      const { breakdown } = found;
      return {
        ...periodOf(span, currency),
        id: query.id,
        label: breakdown.label,
        about: breakdown.about,
        measure: breakdown.measure,
        parts: await breakdown.parts(tx, span.now, query.limit),
        total: await breakdown.total(tx, span.now),
      };
    });
  }

  private async context(tx: StoreTx, period: z.output<typeof figuresQuery>['period']) {
    const [store] = await tx
      .select({ zone: stores.timeZone, currency: stores.currency })
      .from(stores)
      .where(eq(stores.id, tx.storeId));
    if (!store) throw notFound('store');
    const apps = await tx
      .select({ module: storeModules.module })
      .from(storeModules)
      .where(eq(storeModules.enabled, true));
    return { span: spanOf(period, store.zone), currency: store.currency, on: new Set(apps.map((app) => app.module)) };
  }
}

const periodOf = (span: Span, currency: string) => ({
  period: span.period,
  timeZone: span.zone,
  currency,
  step: span.step,
  from: span.now.from,
  to: span.now.to,
  earlierFrom: span.earlier.from,
  earlierTo: span.earlier.to,
});

@ApiTags('Figures')
@Controller('stores/:storeId')
export class FiguresController {
  constructor(@Inject(Figures) private readonly figures: Figures) {}

  @Get('figures')
  @Endpoint({
    summary:
      "The store's headline numbers over a period (sales, orders, new customers…), each with the same over the earlier period of the same length, in the store's own time zone. Money is in the smallest unit of `currency`. Ask for `points` to get a value for every day or month",
    access: 'store-member',
    risk: 'read',
    query: figuresQuery,
    returns: figuresView,
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof figuresQuery>) {
    return this.figures.list(staff, query);
  }

  @Get('breakdowns')
  @Endpoint({
    summary:
      'A total over a period split into its biggest parts, biggest first, such as sales by product (`sales.products`) or by country (`sales.countries`)',
    access: 'store-member',
    risk: 'read',
    query: breakdownQuery,
    returns: breakdownView,
  })
  breakdown(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof breakdownQuery>) {
    return this.figures.breakdown(staff, query);
  }
}
