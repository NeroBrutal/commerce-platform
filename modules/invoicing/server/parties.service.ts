import {
  audit,
  contains,
  Database,
  invalid,
  LANGUAGES,
  listQuery,
  notFound,
  page,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { accountsById } from '../../accounting/public.js';
import { customers } from '../../customers/public.js';
import { rateText } from './amounts.js';
import { suppliers, TAX_USES, taxes, type TaxPart } from './tables.js';

const optional = (most: number) =>
  z
    .string()
    .trim()
    .max(most)
    .transform((value) => value || null)
    .nullable()
    .optional();

export const supplierInput = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(200),
  email: z
    .email({ error: 'Enter an email address' })
    .max(200)
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  phone: optional(40),
  city: optional(100),
  country: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, 'Choose a country')
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  taxNumber: optional(40),
});
export const supplierChange = supplierInput.partial().extend({ archived: z.boolean().optional() });
export const supplierQuery = listQuery.extend({ archived: z.enum(['true', 'false', 'all']).default('false') });
export const supplierView = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  taxNumber: z.string().nullable(),
  archived: z.boolean(),
  createdAt: z.date(),
});

export const customerChoice = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string(),
});

const rate = z.int().min(0, 'Enter a rate from 0 to 100').max(10_000, 'Enter a rate from 0 to 100');
const partInput = z.object({
  name: z.string().trim().min(1, 'Name this part').max(40),
  rate,
  salesAccountId: z.uuid().nullable().default(null),
  purchasesAccountId: z.uuid().nullable().default(null),
});
export const taxInput = z.object({
  name: z
    .partialRecord(z.enum(LANGUAGES), z.string().trim().max(60))
    .refine((name) => Object.values(name).some(Boolean), 'Enter a name in at least one language'),
  applies: z.enum(TAX_USES),
  parts: z.array(partInput).min(1, 'Add a part').max(4, 'At most four parts'),
});
export const taxChange = taxInput.partial().extend({ archived: z.boolean().optional() });
export const taxView = z.object({
  id: z.string(),
  name: z.record(z.string(), z.string()),
  applies: z.enum(TAX_USES),
  parts: z.array(
    z.object({
      name: z.string(),
      rate: z.number(),
      salesAccountId: z.string().nullable(),
      purchasesAccountId: z.string().nullable(),
    }),
  ),
  /** All parts added up, such as 1800 for 18%. */
  rate: z.number(),
  /** The rate in words: "5%". */
  rateText: z.string(),
  archived: z.boolean(),
});

/** Most rates a store keeps: one for each rate and place it charges is a handful. */
const MOST_TAXES = 100;

@Injectable()
export class PartiesService {
  constructor(@Inject(Database) private readonly db: Database) {}

  suppliers(storeId: string, query: z.output<typeof supplierQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const like = query.search ? contains(query.search) : undefined;
      const rows = await tx
        .select()
        .from(suppliers)
        .where(
          and(
            query.archived === 'all' ? undefined : eq(suppliers.archived, query.archived === 'true'),
            like
              ? or(ilike(suppliers.name, like), ilike(suppliers.email, like), ilike(suppliers.phone, like))
              : undefined,
            query.after ? lt(suppliers.id, query.after) : undefined,
          ),
        )
        .orderBy(desc(suppliers.id))
        .limit(query.limit + 1);
      return page(rows.map(supplierOf), query.limit);
    });
  }

  supplier(storeId: string, id: string) {
    return this.db.inStore(storeId, async (tx) => supplierOf(await findSupplier(tx, id)));
  }

  addSupplier(by: Staff, input: z.output<typeof supplierInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [made] = await tx
        .insert(suppliers)
        .values({ storeId: by.storeId, ...cleanSupplier(input) })
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'supplier.added', subject: made!.name });
      return supplierOf(made!);
    });
  }

  changeSupplier(by: Staff, id: string, input: z.output<typeof supplierChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      await findSupplier(tx, id);
      const { archived, ...rest } = input;
      const [changed] = await tx
        .update(suppliers)
        .set({ ...cleanSupplier(rest), ...(archived === undefined ? {} : { archived }) })
        .where(eq(suppliers.id, id))
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'supplier.changed', subject: changed!.name });
      return supplierOf(changed!);
    });
  }

  /** The customers an invoice can be made out to, for people who make invoices but may not see the customers app. */
  customers(storeId: string, query: z.output<typeof listQuery>) {
    return this.db.inStore(storeId, async (tx) => {
      const like = query.search ? contains(query.search) : undefined;
      const rows = await tx
        .select({
          id: customers.id,
          name: customers.name,
          email: customers.email,
          city: customers.city,
          country: customers.country,
        })
        .from(customers)
        .where(
          and(
            like
              ? or(ilike(customers.name, like), ilike(customers.email, like), ilike(customers.phone, like))
              : undefined,
            query.after ? lt(customers.id, query.after) : undefined,
          ),
        )
        .orderBy(desc(customers.id))
        .limit(query.limit + 1);
      return page(rows, query.limit);
    });
  }

  taxes(storeId: string) {
    return this.db.inStore(storeId, async (tx) =>
      (await tx.select().from(taxes).orderBy(asc(taxes.archived), asc(taxes.createdAt))).map(taxOf),
    );
  }

  addTax(by: Staff, input: z.output<typeof taxInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(taxes);
      if ((count?.n ?? 0) >= MOST_TAXES) throw invalid({ name: `A store keeps at most ${MOST_TAXES} tax rates` });
      const parts = await checkParts(tx, input.applies, input.parts);
      const [made] = await tx
        .insert(taxes)
        .values({ storeId: by.storeId, name: input.name, applies: input.applies, parts })
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'tax.added', subject: nameOf(made!.name) });
      return taxOf(made!);
    });
  }

  /** Changing a rate changes only what is saved after: posted documents keep the tax they were posted with. */
  changeTax(by: Staff, id: string, input: z.output<typeof taxChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [current] = await tx.select().from(taxes).where(eq(taxes.id, id)).for('update');
      if (!current) throw notFound('tax');
      const applies = input.applies ?? current.applies;
      const parts =
        input.parts || input.applies ? await checkParts(tx, applies, input.parts ?? current.parts) : undefined;
      const [changed] = await tx
        .update(taxes)
        .set({
          ...(input.name ? { name: input.name } : {}),
          applies,
          ...(parts ? { parts } : {}),
          ...(input.archived === undefined ? {} : { archived: input.archived }),
        })
        .where(eq(taxes.id, id))
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'tax.changed', subject: nameOf(changed!.name) });
      return taxOf(changed!);
    });
  }
}

async function findSupplier(tx: StoreTx, id: string) {
  const [found] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
  if (!found) throw notFound('supplier');
  return found;
}

function cleanSupplier(input: Partial<z.output<typeof supplierInput>>) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as unknown as Partial<
    typeof suppliers.$inferInsert
  > & { name: string };
}

const supplierOf = (row: typeof suppliers.$inferSelect) => {
  const { storeId: _store, ...rest } = row;
  return rest;
};

/** Each part's accounts are the store's, in use, and there for each side the rate is used on. */
async function checkParts(
  tx: StoreTx,
  applies: (typeof TAX_USES)[number],
  parts: z.output<typeof partInput>[],
): Promise<TaxPart[]> {
  const sales = applies !== 'purchases';
  const purchases = applies !== 'sales';
  const found = await accountsById(
    tx,
    parts.flatMap((part) => [part.salesAccountId, part.purchasesAccountId].filter((id): id is string => !!id)),
  );
  const wrong: Record<string, string> = {};
  parts.forEach((part, i) => {
    for (const [field, needed] of [
      ['salesAccountId', sales],
      ['purchasesAccountId', purchases],
    ] as const) {
      const id = part[field];
      if (!needed) continue;
      const account = id ? found.get(id) : undefined;
      if (!account) wrong[`parts.${i}.${field}`] = 'Choose an account';
      else if (account.archived) wrong[`parts.${i}.${field}`] = 'This account is archived';
    }
  });
  if (Object.keys(wrong).length > 0) throw invalid(wrong);
  return parts.map((part) => ({
    name: part.name,
    rate: part.rate,
    salesAccountId: sales ? part.salesAccountId : null,
    purchasesAccountId: purchases ? part.purchasesAccountId : null,
  }));
}

const nameOf = (name: Record<string, string>) => name['en'] || Object.values(name).find(Boolean) || '';

export const taxOf = (row: typeof taxes.$inferSelect) => {
  const rate = row.parts.reduce((sum, part) => sum + part.rate, 0);
  return {
    id: row.id,
    name: row.name,
    applies: row.applies,
    parts: row.parts,
    rate,
    rateText: rateText(rate),
    archived: row.archived,
  };
};
