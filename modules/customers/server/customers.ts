import {
  contains,
  CurrentStaff,
  Database,
  Endpoint,
  Input,
  listQuery,
  page,
  pageOf,
  type ListQuery,
  type Staff,
  type StoreTx,
} from '@commerce/core';
import { Controller, Get, Inject, Injectable } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, desc, eq, ilike, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import { customers } from './tables.js';

const customerView = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string(),
  taxNumber: z.string().nullable(),
  region: z.string().nullable(),
  orderCount: z.number(),
  totalSpent: z.number(),
  createdAt: z.date(),
});

@Injectable()
export class CustomersService {
  constructor(@Inject(Database) private readonly db: Database) {}

  list(storeId: string, { search, limit, after }: ListQuery) {
    return this.db.inStore(storeId, async (tx) => {
      const like = search ? contains(search) : undefined;
      const rows = await tx
        .select()
        .from(customers)
        .where(
          and(
            like
              ? or(ilike(customers.name, like), ilike(customers.email, like), ilike(customers.phone, like))
              : undefined,
            after ? lt(customers.id, after) : undefined,
          ),
        )
        .orderBy(desc(customers.id))
        .limit(limit + 1);
      return page(rows, limit);
    });
  }
}

/** For the invoicing app: a customer's tax number and region, as a tax invoice shows them. */
export async function setCustomerTax(
  tx: StoreTx,
  id: string,
  details: { taxNumber: string | null; region: string | null },
) {
  const [changed] = await tx.update(customers).set(details).where(eq(customers.id, id)).returning({ id: customers.id });
  return !!changed;
}

/** For the module that knows the orders: records what a customer has bought so far. */
export async function setCustomerTotals(tx: StoreTx, id: string, totals: { orderCount: number; totalSpent: number }) {
  await tx.update(customers).set(totals).where(eq(customers.id, id));
}

@ApiTags('Customers')
@Controller('stores/:storeId/customers')
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly service: CustomersService) {}

  @Get()
  @Endpoint({
    summary: 'Customers, newest first. Search looks at name, email and phone',
    access: { permission: 'customers.view' },
    risk: 'read',
    query: listQuery,
    returns: pageOf(customerView),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: ListQuery) {
    return this.service.list(staff.storeId, query);
  }
}

/** Invented people. The addresses use example.com and the numbers are not real ones. */
export async function demoCustomers(tx: StoreTx): Promise<void> {
  const people: [string, string, string][] = [
    ['Layla Haddad', 'Dubai', 'AE'],
    ['Omar Nasser', 'Abu Dhabi', 'AE'],
    ['Priya Menon', 'Dubai', 'AE'],
    ['Yousef Karam', 'Sharjah', 'AE'],
    ['Hana Saleh', 'Riyadh', 'SA'],
    ['Daniel Costa', 'Dubai', 'AE'],
    ['Noura Aziz', 'Jeddah', 'SA'],
    ['Arjun Rao', 'Ajman', 'AE'],
    ['Mariam Fares', 'Kuwait City', 'KW'],
    ['Sara Lindqvist', 'Dubai', 'AE'],
  ];
  await tx.insert(customers).values(
    people.map(([name, city, country], i) => ({
      storeId: tx.storeId,
      name,
      email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
      phone: `+000 555 01${String(i + 10)}`,
      city,
      country,
    })),
  );
}
