import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;

interface Account {
  id: string;
  code: string;
  role: string | null;
}
interface Rate {
  id: string;
  name: { en: string };
  kind: string;
}
interface Row {
  box: string;
  values: Record<string, number | null>;
  documents: number;
}
type EntryLine = { account: { code: string }; debit: number; credit: number };

/** A store of `country` with Tax on (which switches Accounting, Invoicing and Customers on), and a customer. */
async function openStore(slug: string, country: string, currency: string) {
  const made = await admin('POST', '/stores', {
    slug,
    name: `Tax ${country}`,
    country,
    currency,
    languages: ['en', 'ar'],
    brand: { logoUrl: null, color: '#222222', tagline: {} },
  });
  expect(made.status).toBe(201);
  const id = made.body.id as string;
  const path = `/stores/${id}`;
  expect((await admin('PUT', `${path}/apps/tax`, { enabled: true })).status).toBeLessThan(300);
  const accounts = (await admin('GET', `${path}/accounting/accounts`)).body as Account[];
  const customer = await platform.db.inStore(id, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`insert into customers (store_id, name, email, country, city) values (${id}, 'Layla Haddad', 'layla@example.com', ${country}, 'Capital') returning id`,
    );
    return rows[0]!.id;
  });
  return {
    id,
    path,
    customer,
    account: (code: string) => accounts.find((each) => each.code === code)!.id,
    role: (role: string) => accounts.find((each) => each.role === role)!.id,
    rates: async () => (await admin('GET', `${path}/invoicing/taxes`)).body as Rate[],
  };
}
type Store = Awaited<ReturnType<typeof openStore>>;

const rateNamed = async (store: Store, name: string) => (await store.rates()).find((each) => each.name.en === name)!.id;

async function entryShape(store: Store, id: string) {
  const found = await admin('GET', `${store.path}/accounting/entries/${id}`);
  expect(found.status).toBe(200);
  return (found.body.lines as EntryLine[]).map((line) => [line.account.code, line.debit, line.credit]);
}

async function post(store: Store, side: 'invoices' | 'bills', body: object) {
  const draft = await admin('POST', `${store.path}/invoicing/${side}`, body);
  expect(draft.status).toBe(201);
  return admin('POST', `${store.path}/invoicing/${side}/${draft.body.id}/post`);
}

/** A file the API sends, fetched as the browser would. */
async function download(path: string) {
  const reply = await fetch(`${platform.base}/v1${path}`, {
    headers: { authorization: `Bearer ${await platform.token(ADMIN.email)}` },
  });
  return {
    status: reply.status,
    type: reply.headers.get('content-type'),
    body: Buffer.from(await reply.arrayBuffer()),
  };
}

const cell = (sections: { rows: Row[] }[], box: string, column: string) =>
  sections.flatMap((section) => section.rows).find((row) => row.box === box)?.values[column];

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
});
afterAll(() => platform?.stop());

describe('a UAE store’s VAT', () => {
  let store: Store;
  let supplier: string;

  it('registers with its TRN and emirate, and adds the usual rates', async () => {
    store = await openStore('tax-ae', 'AE', 'AED');
    const before = await admin('GET', `${store.path}/invoicing/tax-registration`);
    expect(before.body).toMatchObject({ scheme: 'ae_vat', registered: null });
    const wrong = await admin('PUT', `${store.path}/invoicing/tax-registration`, {
      taxNumber: '12345',
      legalName: 'Tax AE LLC',
      address: 'Office 4, Dubai',
      place: 'dubai',
      period: 'monthly',
      startsOn: '2026-10-01',
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields).toHaveProperty('taxNumber');
    const saved = await admin('PUT', `${store.path}/invoicing/tax-registration`, {
      taxNumber: '100 1234 5670 0003',
      legalName: 'Tax AE LLC',
      address: 'Office 4, Dubai',
      place: 'dubai',
      period: 'monthly',
      startsOn: '2026-10-01',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.registered).toMatchObject({ taxNumber: '100123456700003', placeName: { en: 'Dubai' } });
    const usual = await admin('POST', `${store.path}/invoicing/tax-registration/usual-rates`, { gst: [] });
    expect(usual.status).toBe(201);
    expect((usual.body as Rate[]).map((each) => [each.name.en, each.kind])).toEqual([
      ['VAT 5%', 'standard'],
      ['Zero-rated', 'zero'],
      ['Exempt', 'exempt'],
      ['Out of scope', 'out_of_scope'],
      ['Reverse charge 5%', 'reverse_charge'],
    ]);
    // Again adds nothing: each is there by name.
    expect((await admin('POST', `${store.path}/invoicing/tax-registration/usual-rates`, { gst: [] })).body).toEqual([]);
    const made = await admin('POST', `${store.path}/invoicing/suppliers`, {
      name: 'Abroad Services Ltd',
      country: 'GB',
    });
    expect(made.status).toBe(201);
    supplier = made.body.id;
  });

  it('needs a rate on every line once registered, and posts reverse charge both ways', async () => {
    const line = { description: 'Cedar tray', quantity: 1, unitPrice: 10_000, accountId: store.account('4000') };
    const bare = await post(store, 'invoices', {
      customerId: store.customer,
      date: '2026-10-10',
      dueDate: '2026-11-10',
      lines: [line],
    });
    expect(bare.status).toBe(422);
    expect(JSON.stringify(bare.body.error.fields)).toContain('Choose a tax rate');
    const sale = await post(store, 'invoices', {
      customerId: store.customer,
      date: '2026-10-11',
      dueDate: '2026-11-10',
      lines: [{ ...line, taxId: await rateNamed(store, 'VAT 5%') }],
    });
    expect(sale.status).toBe(200);
    expect(sale.body).toMatchObject({
      tax: 500,
      total: 10_500,
      seller: { scheme: 'ae_vat', taxNumber: '100123456700003' },
    });
    const bill = await post(store, 'bills', {
      supplierId: supplier,
      date: '2026-10-12',
      dueDate: '2026-11-12',
      lines: [
        {
          description: 'Design work',
          quantity: 1,
          unitPrice: 20_000,
          accountId: store.account('6000'),
          taxId: await rateNamed(store, 'Reverse charge 5%'),
        },
      ],
    });
    expect(bill.status).toBe(200);
    // Not owed to the supplier: the store accounts for it, recovering it as it owes it.
    expect(bill.body).toMatchObject({ tax: 0, total: 20_000, taxes: [{ amount: 1_000, reverseCharge: true }] });
    expect(await entryShape(store, bill.body.entry.id)).toEqual(
      expect.arrayContaining([
        ['6000', 20_000, 0],
        ['2510', 1_000, 0],
        ['2500', 0, 1_000],
      ]),
    );
    const local = await post(store, 'bills', {
      supplierId: supplier,
      date: '2026-10-13',
      dueDate: '2026-11-13',
      lines: [
        {
          description: 'Packing',
          quantity: 1,
          unitPrice: 4_000,
          accountId: store.account('6000'),
          taxId: await rateNamed(store, 'VAT 5%'),
        },
      ],
    });
    expect(local.status).toBe(200);
  });

  it('works the return out box by box, with the documents behind each box', async () => {
    const periods = await admin('GET', `${store.path}/tax/returns`);
    expect(periods.status).toBe(200);
    const october = (periods.body as { startsOn: string }[]).find((each) => each.startsOn === '2026-10-01');
    expect(october).toMatchObject({ endsOn: '2026-10-31', state: 'due', dueOn: '2026-11-28', net: 300 });
    const found = await admin('GET', `${store.path}/tax/returns/2026-10-01`);
    expect(found.status).toBe(200);
    const sections = found.body.sections;
    expect(cell(sections, '1b', 'amount')).toBe(10_000);
    expect(cell(sections, '1b', 'vat')).toBe(500);
    expect(cell(sections, '3', 'vat')).toBe(1_000);
    expect(cell(sections, '10', 'vat')).toBe(1_000);
    expect(cell(sections, '9', 'vat')).toBe(200);
    expect(cell(sections, '14', 'vat')).toBe(300);
    expect(found.body).toMatchObject({ blockers: [], unplaced: 0, name: { en: 'VAT 201' } });
    const behind = await admin('GET', `${store.path}/tax/returns/2026-10-01/documents?box=1b`);
    expect(behind.body).toMatchObject([{ kind: 'invoice', values: { amount: 10_000, vat: 500 }, cancelled: false }]);
    expect((await admin('GET', `${store.path}/tax/returns/2026-10-15`)).status).toBe(404);
  });

  it('takes adjustments with a note where the form has them', async () => {
    const wrongBox = await admin('POST', `${store.path}/tax/returns/2026-10-01/adjustments`, {
      box: '14',
      column: 'vat',
      amount: 100,
      note: 'No',
    });
    expect(wrongBox.status).toBe(422);
    const noNote = await admin('POST', `${store.path}/tax/returns/2026-10-01/adjustments`, {
      box: '1b',
      column: 'adjustment',
      amount: -50,
      note: '',
    });
    expect(noNote.status).toBe(422);
    const added = await admin('POST', `${store.path}/tax/returns/2026-10-01/adjustments`, {
      box: '1b',
      column: 'adjustment',
      amount: -50,
      note: 'Bad debt relief on INV 7',
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ net: 250, adjustmentsNet: -50, adjustments: [{ amount: -50 }] });
  });

  it('files in order, moves the tax into what is due, and locks tax through the period', async () => {
    const early = await admin('POST', `${store.path}/tax/returns/2026-11-01/file`, {});
    expect(early.status).toBe(409);
    const noAccount = await admin('POST', `${store.path}/tax/returns/2026-10-01/file`, {});
    expect(noAccount.status).toBe(422);
    expect(noAccount.body.error.fields).toHaveProperty('accountId');
    const filed = await admin('POST', `${store.path}/tax/returns/2026-10-01/file`, {
      reference: 'ACK-2026-10',
      accountId: store.account('6000'),
    });
    expect(filed.status).toBe(200);
    expect(filed.body).toMatchObject({ state: 'filed', net: 250, canUndo: true, filed: { reference: 'ACK-2026-10' } });
    const shape = await entryShape(store, filed.body.filed.entry.id);
    expect(shape).toEqual(
      expect.arrayContaining([
        ['2500', 1_500, 0],
        ['2510', 0, 1_200],
        ['6000', 0, 50],
        ['2520', 0, 250],
      ]),
    );
    expect(shape).toHaveLength(4);
    // Tax on or before the 31st cannot change now; after it, it can.
    const late = await post(store, 'invoices', {
      customerId: store.customer,
      date: '2026-10-20',
      dueDate: '2026-11-20',
      lines: [
        {
          description: 'Tray',
          quantity: 1,
          unitPrice: 1_000,
          accountId: store.account('4000'),
          taxId: await rateNamed(store, 'VAT 5%'),
        },
      ],
    });
    expect(late.status).toBe(422);
    expect(JSON.stringify(late.body)).toContain('filed through 2026-10-31');
    const adjust = await admin('POST', `${store.path}/tax/returns/2026-10-01/adjustments`, {
      box: '1b',
      column: 'adjustment',
      amount: 10,
      note: 'Too late',
    });
    expect(adjust.status).toBe(409);
    const workbook = await download(`${store.path}/tax/returns/2026-10-01/xlsx?language=ar`);
    expect(workbook.status).toBe(200);
    expect(workbook.type).toContain('spreadsheetml');
    expect(workbook.body.subarray(0, 2).toString()).toBe('PK');
  });

  it('undoes only the latest filing, reversing its entry and the lock', async () => {
    const undone = await admin('POST', `${store.path}/tax/returns/2026-10-01/undo`);
    expect(undone.status).toBe(200);
    expect(undone.body).toMatchObject({ state: 'due', filed: null, net: 250 });
    const books = await admin('GET', `${store.path}/accounting/books`);
    expect(books.body.taxLockedThrough).toBeNull();
    const again = await admin('POST', `${store.path}/tax/returns/2026-10-01/undo`);
    expect(again.status).toBe(409);
  });

  it('keeps each store’s returns to itself', async () => {
    const other = await openStore('tax-ae-other', 'AE', 'AED');
    const unregistered = await admin('GET', `${other.path}/tax/returns`);
    expect(unregistered.status).toBe(409);
    const counts = await platform.db.inStore(other.id, async (tx) => {
      const { rows } = await tx.execute<{ count: number }>(sql`select count(*)::int as count from tax_returns`);
      return rows[0]!.count;
    });
    expect(counts).toBe(0);
    const mine = await platform.db.inStore(store.id, async (tx) => {
      const { rows } = await tx.execute<{ count: number }>(sql`select count(*)::int as count from tax_returns`);
      return rows[0]!.count;
    });
    expect(mine).toBe(1);
  });
});

describe('an Indian store’s GST', () => {
  it('charges CGST and SGST in its state and IGST to another, with the place of supply', async () => {
    const store = await openStore('tax-in', 'IN', 'INR');
    const mismatch = await admin('PUT', `${store.path}/invoicing/tax-registration`, {
      taxNumber: '29AAPFU0939F1ZV',
      legalName: 'Tax IN Pvt Ltd',
      address: 'Pune',
      place: '27',
      period: 'monthly',
      startsOn: '2026-10-01',
    });
    expect(mismatch.status).toBe(422);
    const saved = await admin('PUT', `${store.path}/invoicing/tax-registration`, {
      taxNumber: '27AAPFU0939F1ZV',
      legalName: 'Tax IN Pvt Ltd',
      address: 'Pune',
      place: '27',
      period: 'monthly',
      startsOn: '2026-10-01',
    });
    expect(saved.status).toBe(200);
    expect((await admin('POST', `${store.path}/invoicing/tax-registration/usual-rates`, { gst: [18] })).status).toBe(
      201,
    );
    const gst = await rateNamed(store, 'GST 18%');
    const sale = (date: string) => ({
      customerId: store.customer,
      date,
      dueDate: '2026-11-30',
      lines: [
        {
          description: 'Tray',
          quantity: 1,
          unitPrice: 10_000,
          accountId: store.account('4000'),
          taxId: gst,
          code: '4419',
        },
      ],
    });
    const stateless = await post(store, 'invoices', sale('2026-10-05'));
    expect(stateless.status).toBe(422);
    const elsewhere = await admin('PATCH', `${store.path}/invoicing/customers/${store.customer}/tax`, {
      taxNumber: null,
      region: '29',
    });
    expect(elsewhere.status).toBe(200);
    const across = await post(store, 'invoices', sale('2026-10-06'));
    expect(across.status).toBe(200);
    expect(across.body).toMatchObject({
      place: { code: '29', name: 'Karnataka' },
      taxes: [{ name: 'IGST', amount: 1_800 }],
      lines: [{ code: '4419' }],
    });
    await admin('PATCH', `${store.path}/invoicing/customers/${store.customer}/tax`, { taxNumber: null, region: '27' });
    const within = await post(store, 'invoices', sale('2026-10-07'));
    expect(within.body.taxes.map((each: { name: string }) => each.name)).toEqual(['CGST', 'SGST']);
    const found = (await admin('GET', `${store.path}/tax/returns/2026-10-01`)).body;
    expect(found).toMatchObject({ name: { en: 'GSTR-3B' }, unplaced: 0 });
    expect(cell(found.sections, '3.1(a)', 'value')).toBe(20_000);
    expect(cell(found.sections, '3.1(a)', 'igst')).toBe(1_800);
    expect(cell(found.sections, '3.1(a)', 'cgst')).toBe(900);
    expect(cell(found.sections, '3.2:29', 'igst')).toBe(1_800);
    expect(found.net).toBe(3_600);
    const workbook = await download(`${store.path}/tax/returns/2026-10-01/xlsx`);
    expect(workbook.status).toBe(200);
  });
});

describe('a Saudi store’s invoices', () => {
  it('prints a simplified tax invoice for a buyer with no VAT number', async () => {
    const store = await openStore('tax-sa', 'SA', 'SAR');
    expect(
      (
        await admin('PUT', `${store.path}/invoicing/tax-registration`, {
          taxNumber: '310122393500003',
          legalName: 'مؤسسة الاختبار',
          address: 'Riyadh',
          place: null,
          period: 'quarterly',
          startsOn: '2026-10-01',
        })
      ).status,
    ).toBe(200);
    await admin('POST', `${store.path}/invoicing/tax-registration/usual-rates`, { gst: [] });
    const sale = await post(store, 'invoices', {
      customerId: store.customer,
      date: '2026-10-05',
      dueDate: '2026-10-05',
      lines: [
        {
          description: 'Tray',
          quantity: 1,
          unitPrice: 10_000,
          accountId: store.account('4000'),
          taxId: await rateNamed(store, 'VAT 15%'),
        },
      ],
    });
    expect(sale.body).toMatchObject({ tax: 1_500, total: 11_500, seller: { scheme: 'sa_vat' } });
    const pdf = await download(`${store.path}/invoicing/invoices/${sale.body.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.type).toBe('application/pdf');
    const quarter = (await admin('GET', `${store.path}/tax/returns/2026-10-01`)).body;
    expect(cell(quarter.sections, '1', 'vat')).toBe(1_500);
    expect(quarter.dueOn).toBeNull();
  });
});
