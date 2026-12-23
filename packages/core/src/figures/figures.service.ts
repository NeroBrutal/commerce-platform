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
import { COMPARES, PERIODS, PeriodError, spanOf, type Span } from './periods.js';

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

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Write a day as 2026-12-01');

/**
 * Filters as `filter=customers.country:AE,SA`, once for each filter: any of the values counts. Given twice, the last
 * wins.
 */
const filterList = z
  .union([z.string().max(2000), z.array(z.string().max(2000)).max(20)])
  .transform((given, context) => {
    const filters: Record<string, string[]> = {};
    for (const each of Array.isArray(given) ? given : [given]) {
      const at = each.indexOf(':');
      const values = [
        ...new Set(
          each
            .slice(at + 1)
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ];
      if (at < 1 || values.length === 0 || values.length > 50) {
        context.addIssue({ code: 'custom', message: 'Write a filter as customers.country:AE,SA' });
        return z.NEVER;
      }
      filters[each.slice(0, at).trim()] = values;
    }
    return filters;
  });

/** The period, what it is set beside, and the filters: the same for figures and breakdowns. */
export const rangeFields = {
  period: z.enum(PERIODS).default('30d'),
  /** For `custom`: the first and last day, both included, in the store's time zone. */
  from: day.optional(),
  to: day.optional(),
  compare: z.enum(COMPARES).default('earlier'),
  filter: filterList.optional(),
};

export const figuresQuery = z.object({
  ...rangeFields,
  /** Only these figures, such as `sales.sales,sales.orders`. Left out: every figure this person may see. */
  ids: ids.optional(),
  /** The figures to give a value of every day or month for, to draw. */
  points: ids.optional(),
});

export const breakdownQuery = z.object({
  ...rangeFields,
  /** Such as `sales.products`. */
  id: z.string().max(80),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export type RangeQuery = Pick<z.output<typeof figuresQuery>, 'period' | 'from' | 'to' | 'compare' | 'filter'>;

export const textView = z.object({ en: z.string(), ar: z.string() });
const measure = z.enum(['money', 'number', 'percent']);
export const periodView = {
  period: z.enum(PERIODS),
  compare: z.enum(COMPARES),
  timeZone: z.string(),
  currency: z.string(),
  step: z.enum(['day', 'month']),
  from: z.date(),
  to: z.date(),
  /** Null when it is set beside nothing. */
  earlierFrom: z.date().nullable(),
  earlierTo: z.date().nullable(),
  /** The filters used, by id. */
  filters: z.record(z.string(), z.array(z.string())),
};
/** The filters given that this one cannot be narrowed by: its number is for everything, whatever they say. */
const unfiltered = z.array(z.string());

export const figuresView = z.object({
  ...periodView,
  /** The date of each point of a chart ("2026-12-01", or "2026-12" by month), and of the earlier period's. */
  dates: z.array(z.string()),
  earlierDates: z.array(z.string()),
  figures: z.array(
    z.object({
      id: z.string(),
      label: textView,
      about: textView,
      measure,
      goodWhen: z.enum(['up', 'down', 'either']),
      kind: z.enum(['period', 'now']),
      value: z.number().nullable(),
      /** The same over the earlier period; null for a `now` figure. */
      earlier: z.number().nullable(),
      /** Only when asked for: a value for each of `dates` and of `earlierDates`. */
      points: z.object({ values: z.array(z.number().nullable()), earlier: z.array(z.number().nullable()) }).optional(),
      unfiltered,
    }),
  ),
});

export const breakdownView = z.object({
  ...periodView,
  id: z.string(),
  label: textView,
  about: textView,
  measure,
  parts: z.array(
    z.object({ key: z.string(), name: z.partialRecord(z.enum(['en', 'ar']), z.string()), value: z.number() }),
  ),
  /** The whole, parts left out included. */
  total: z.number(),
  unfiltered,
});

const choice = z.object({ key: z.string(), name: z.partialRecord(z.enum(['en', 'ar']), z.string()) });

/** Everything this person may put on a dashboard in this store, and what they may filter it by. */
export const figureCatalogView = z.object({
  figures: z.array(
    z.object({
      id: z.string(),
      label: textView,
      about: textView,
      measure,
      kind: z.enum(['period', 'now']),
      /** Whether it can be drawn over time. */
      chart: z.boolean(),
      filters: z.array(z.string()),
    }),
  ),
  breakdowns: z.array(
    z.object({ id: z.string(), label: textView, about: textView, measure, filters: z.array(z.string()) }),
  ),
  filters: z.array(z.object({ id: z.string(), label: textView, choices: z.array(choice) })),
});

/** How many choices a filter shows at most. */
const CHOICES = 200;

/** Works out the figures modules declare, for one store, in its own time zone, with only what the person may see. */
@Injectable()
export class Figures {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ModuleCatalog) private readonly modules: ModuleCatalog,
  ) {}

  list(staff: Staff, query: z.output<typeof figuresQuery>): Promise<z.input<typeof figuresView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const { span, currency, on } = await this.context(tx, staff, query);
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
        const { now, earlier, left } = narrowed(span, figure.filters);
        const value = await figure.value(tx, now);
        const before = kind === 'period' && earlier ? await figure.value(tx, earlier) : null;
        let points;
        if (drawn.has(id) && kind === 'period' && figure.points) {
          const empty = figure.missing === 'none' ? null : 0;
          const values = await figure.points(tx, now);
          const then = earlier ? await figure.points(tx, earlier) : new Map<string, number>();
          points = {
            values: span.dates.map((date) => values.get(date) ?? empty),
            earlier: span.earlierDates.map((date) => then.get(date) ?? empty),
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
          earlier: before,
          ...(points ? { points } : {}),
          unfiltered: left,
        });
      }
      return { ...periodOf(span, currency), dates: span.dates, earlierDates: span.earlierDates, figures };
    });
  }

  breakdown(staff: Staff, query: z.output<typeof breakdownQuery>): Promise<z.input<typeof breakdownView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const { span, currency, on } = await this.context(tx, staff, query);
      const found = this.modules.breakdowns.get(query.id);
      if (!found || !on.has(found.module.id) || !can(staff.permissions, found.breakdown.permission)) {
        throw notFound('breakdown');
      }
      const { breakdown } = found;
      const { now, left } = narrowed(span, breakdown.filters);
      return {
        ...periodOf(span, currency),
        id: query.id,
        label: breakdown.label,
        about: breakdown.about,
        measure: breakdown.measure,
        parts: await breakdown.parts(tx, now, query.limit),
        total: await breakdown.total(tx, now),
        unfiltered: left,
      };
    });
  }

  /** What this person may put on a dashboard, with the choices of every filter they may use. */
  catalog(staff: Staff): Promise<z.input<typeof figureCatalogView>> {
    return this.db.inStore(staff.storeId, async (tx) => {
      const on = await this.switchedOn(tx);
      const figures = [...this.modules.figures]
        .filter(([, { figure, module }]) => on.has(module.id) && can(staff.permissions, figure.permission))
        .map(([id, { figure }]) => ({
          id,
          label: figure.label,
          about: figure.about,
          measure: figure.measure,
          kind: figure.kind ?? 'period',
          chart: (figure.kind ?? 'period') === 'period' && !!figure.points,
          filters: figure.filters ?? [],
        }));
      const breakdowns = [...this.modules.breakdowns]
        .filter(([, { breakdown, module }]) => on.has(module.id) && can(staff.permissions, breakdown.permission))
        .map(([id, { breakdown }]) => ({
          id,
          label: breakdown.label,
          about: breakdown.about,
          measure: breakdown.measure,
          filters: breakdown.filters ?? [],
        }));
      const filters = [];
      for (const [id, { filter }] of this.usable(staff, on)) {
        filters.push({ id, label: filter.label, choices: await filter.choices(tx, CHOICES) });
      }
      return { figures, breakdowns, filters };
    });
  }

  /** The filters this person may use while these apps are on. */
  usable(staff: Staff, on: Set<string>) {
    return [...this.modules.filters].filter(([, { filter, module }]) => {
      const allowed = typeof filter.permission === 'string' ? [filter.permission] : filter.permission;
      return on.has(module.id) && allowed.some((permission) => can(staff.permissions, permission));
    });
  }

  async switchedOn(tx: StoreTx) {
    const apps = await tx
      .select({ module: storeModules.module })
      .from(storeModules)
      .where(eq(storeModules.enabled, true));
    return new Set(apps.map((app) => app.module));
  }

  /** The store's period, currency and apps switched on, with the filters checked: what reports share with figures. */
  async context(tx: StoreTx, staff: Staff, range: RangeQuery, at = new Date()) {
    const [store] = await tx
      .select({ zone: stores.timeZone, currency: stores.currency })
      .from(stores)
      .where(eq(stores.id, tx.storeId));
    if (!store) throw notFound('store');
    const on = await this.switchedOn(tx);
    const filters = range.filter ?? {};
    const usable = new Set(this.usable(staff, on).map(([id]) => id));
    const unknown = Object.keys(filters).find((id) => !usable.has(id));
    if (unknown) throw invalid({ filter: `There is no filter "${unknown}" you can use here` });
    let span: Span;
    try {
      span = spanOf(range, store.zone, at, filters);
    } catch (error) {
      if (error instanceof PeriodError) throw invalid({ from: error.message });
      throw error;
    }
    return { span, currency: store.currency, on };
  }
}

/** The span with only the filters a figure takes, and the ones it leaves out. */
export function narrowed(span: Span, takes: readonly string[] = []) {
  const all = span.now.filters;
  const kept = Object.fromEntries(Object.entries(all).filter(([id]) => takes.includes(id)));
  return {
    now: { ...span.now, filters: kept },
    earlier: span.earlier ? { ...span.earlier, filters: kept } : null,
    left: Object.keys(all).filter((id) => !takes.includes(id)),
  };
}

export const periodOf = (span: Span, currency: string) => ({
  period: span.period,
  compare: span.compare,
  timeZone: span.zone,
  currency,
  step: span.step,
  from: span.now.from,
  to: span.now.to,
  earlierFrom: span.earlier?.from ?? null,
  earlierTo: span.earlier?.to ?? null,
  filters: { ...span.now.filters } as Record<string, string[]>,
});

@ApiTags('Figures')
@Controller('stores/:storeId')
export class FiguresController {
  constructor(@Inject(Figures) private readonly figures: Figures) {}

  @Get('figures')
  @Endpoint({
    summary:
      "The store's headline numbers over a period (sales, orders, new customers…), each with the same over the earlier period of the same length, in the store's own time zone. Money is in the smallest unit of `currency`. Ask for `points` to get a value for every day or month. `period=custom` takes `from` and `to`; `compare` sets it beside the period before, the same dates last year, or nothing; `filter=customers.country:AE` narrows the figures that take that filter (`unfiltered` lists those that do not)",
    access: 'store-member',
    risk: 'read',
    query: figuresQuery,
    returns: figuresView,
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof figuresQuery>) {
    return this.figures.list(staff, query);
  }

  @Get('figures/catalog')
  @Endpoint({
    summary:
      'Every figure and breakdown you can see in this store, which of them can be drawn over time, and the filters you can narrow them by with their choices: what can go on a dashboard',
    access: 'store-member',
    risk: 'read',
    returns: figureCatalogView,
  })
  catalog(@CurrentStaff() staff: Staff) {
    return this.figures.catalog(staff);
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
