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
import { customers, setCustomerTax } from '../../customers/public.js';
import { cleanTaxNumber, isIndianState, taxNumberProblem } from '../common/places.js';
import { rateText } from './amounts.js';
import { suppliers, TAX_KINDS, TAX_USES, TAXED_KINDS, taxes, type TaxKind, type TaxPart } from './tables.js';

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
  /** India: the state's GST code. */
  region: optional(2),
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
  region: z.string().nullable(),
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
  taxNumber: z.string().nullable(),
  region: z.string().nullable(),
});
/** A customer's details as a tax invoice shows them. Empty takes a value away. */
export const customerTaxInput = z.object({
  taxNumber: z
    .string()
    .trim()
    .max(40)
    .transform((value) => value || null)
    .nullable(),
  region: z
    .string()
    .trim()
    .max(2)
    .transform((value) => value || null)
    .nullable(),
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
  /** What it is for the tax return. A rate that charges no tax (zero, exempt, out of scope) has no parts. */
  kind: z.enum(TAX_KINDS).default('standard'),
  parts: z.array(partInput).max(4, 'At most four parts').default([]),
  /** India: the parts used instead when the supply crosses a state border, such as IGST 18%. */
  interState: z.array(partInput).max(4, 'At most four parts').nullable().default(null),
});
export const taxChange = taxInput.partial().extend({ archived: z.boolean().optional() });
const partView = z.object({
  name: z.string(),
  rate: z.number(),
  salesAccountId: z.string().nullable(),
  purchasesAccountId: z.string().nullable(),
});
export const taxView = z.object({
  id: z.string(),
  name: z.record(z.string(), z.string()),
  applies: z.enum(TAX_USES),
  kind: z.enum(TAX_KINDS),
  parts: z.array(partView),
  interState: z.array(partView).nullable(),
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
        .values({ storeId: by.storeId, ...cleanSupplier(checkSupplier(input, input)) })
        .returning();
      await audit(tx, by, { storeId: by.storeId, action: 'supplier.added', subject: made!.name });
      return supplierOf(made!);
    });
  }

  changeSupplier(by: Staff, id: string, input: z.output<typeof supplierChange>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const current = await findSupplier(tx, id);
      const { archived, ...rest } = input;
      const [changed] = await tx
        .update(suppliers)
        .set({
          ...cleanSupplier(checkSupplier(rest, { ...current, ...rest })),
          ...(archived === undefined ? {} : { archived }),
        })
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
          taxNumber: customers.taxNumber,
          region: customers.region,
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

  /** Sets the tax number and state a tax invoice shows for a customer, checked against their country. */
  customerTax(by: Staff, id: string, input: z.output<typeof customerTaxInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const [customer] = await tx.select().from(customers).where(eq(customers.id, id));
      if (!customer) throw notFound('customer');
      const details = checkTaxDetails(customer.country, input);
      await setCustomerTax(tx, id, details);
      await audit(tx, by, { storeId: by.storeId, action: 'customer.tax.changed', subject: customer.name });
      return {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        city: customer.city,
        country: customer.country,
        ...details,
      };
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
      const { parts, interState } = await checkRate(tx, input);
      const [made] = await tx
        .insert(taxes)
        .values({ storeId: by.storeId, name: input.name, applies: input.applies, kind: input.kind, parts, interState })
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
      const next = {
        applies: input.applies ?? current.applies,
        kind: input.kind ?? current.kind,
        parts: input.parts ?? current.parts,
        interState: input.interState === undefined ? current.interState : input.interState,
      };
      const { parts, interState } = await checkRate(tx, next);
      const [changed] = await tx
        .update(taxes)
        .set({
          ...(input.name ? { name: input.name } : {}),
          applies: next.applies,
          kind: next.kind,
          parts,
          interState,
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

/**
 * A rate fits its kind: one that charges tax has parts adding up to more than nothing, one that does not has none.
 * Reverse charge is for bills, and each of its parts names both the account the tax is owed on and the one it is
 * recovered on. Parts across state borders add up to the same rate as the parts within.
 */
async function checkRate(
  tx: StoreTx,
  rate: {
    applies: (typeof TAX_USES)[number];
    kind: TaxKind;
    parts: z.input<typeof partInput>[];
    interState: z.input<typeof partInput>[] | null;
  },
): Promise<{ parts: TaxPart[]; interState: TaxPart[] | null }> {
  const taxed = TAXED_KINDS.includes(rate.kind);
  if (!taxed) return { parts: [], interState: null };
  const reverse = rate.kind === 'reverse_charge';
  if (reverse && rate.applies !== 'purchases') throw invalid({ applies: 'Reverse charge is for bills only' });
  const total = (parts: { rate: number }[]) => parts.reduce((sum, part) => sum + part.rate, 0);
  if (rate.parts.length === 0) throw invalid({ parts: 'Add a part' });
  if (total(rate.parts) <= 0)
    throw invalid({ parts: 'The parts add up to nothing. Choose zero-rated or exempt instead' });
  const interState = rate.interState?.length ? rate.interState : null;
  if (interState && total(interState) !== total(rate.parts)) {
    throw invalid({ interState: 'The parts across states add up to a different rate' });
  }
  const parts = await checkParts(tx, rate.applies, rate.parts, reverse);
  return {
    parts,
    interState: interState ? await checkParts(tx, rate.applies, interState, reverse, 'interState') : null,
  };
}

/** Each part's accounts are the store's, in use, and there for each side the rate is used on. */
async function checkParts(
  tx: StoreTx,
  applies: (typeof TAX_USES)[number],
  input: z.input<typeof partInput>[],
  /** Reverse charge needs both accounts, whatever side it is used on. */
  both = false,
  field = 'parts',
): Promise<TaxPart[]> {
  const parts = input.map((part) => partInput.parse(part));
  const sales = both || applies !== 'purchases';
  const purchases = both || applies !== 'sales';
  const found = await accountsById(
    tx,
    parts.flatMap((part) => [part.salesAccountId, part.purchasesAccountId].filter((id): id is string => !!id)),
  );
  const wrong: Record<string, string> = {};
  const where = field;
  parts.forEach((part, i) => {
    for (const [field, needed] of [
      ['salesAccountId', sales],
      ['purchasesAccountId', purchases],
    ] as const) {
      const id = part[field];
      if (!needed) continue;
      const account = id ? found.get(id) : undefined;
      if (!account) wrong[`${where}.${i}.${field}`] = 'Choose an account';
      else if (account.archived) wrong[`${where}.${i}.${field}`] = 'This account is archived';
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
    kind: row.kind,
    parts: row.parts,
    interState: row.interState,
    rate,
    rateText: rateText(rate),
    archived: row.archived,
  };
};

/** A tax number and region that fit a customer's or supplier's country, cleaned up as they are kept. */
export function checkTaxDetails(country: string | null, input: { taxNumber?: string | null; region?: string | null }) {
  const wrong: Record<string, string> = {};
  const taxNumber = input.taxNumber ? cleanTaxNumber(input.taxNumber) : null;
  const problem = taxNumber ? taxNumberProblem(country, taxNumber) : null;
  if (problem) wrong['taxNumber'] = problem;
  let region = input.region ?? null;
  if (country === 'IN') {
    // A GSTIN starts with its state's code, so the state follows from it.
    if (!region && taxNumber && !problem) region = taxNumber.slice(0, 2);
    if (region && !isIndianState(region)) wrong['region'] = 'Choose the state';
    else if (region && taxNumber && !problem && taxNumber.slice(0, 2) !== region) {
      wrong['region'] = 'The GSTIN is from another state';
    }
  } else {
    region = null;
  }
  if (Object.keys(wrong).length > 0) throw invalid(wrong);
  return { taxNumber, region };
}

/** A supplier's tax number and region, checked against the country they will have. */
function checkSupplier<T extends { taxNumber?: string | null | undefined; region?: string | null | undefined }>(
  input: T,
  next: {
    country?: string | null | undefined;
    taxNumber?: string | null | undefined;
    region?: string | null | undefined;
  },
): T {
  if (input.taxNumber === undefined && input.region === undefined && !('country' in input)) return input;
  const details = checkTaxDetails(next.country ?? null, {
    taxNumber: next.taxNumber ?? null,
    region: next.region ?? null,
  });
  return { ...input, ...details };
}
