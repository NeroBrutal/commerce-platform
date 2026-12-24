import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;

const STORE = {
  name: 'Invoices',
  currency: 'AED',
  languages: ['en', 'ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};

interface Account {
  id: string;
  code: string;
  role: string | null;
}
interface EntryLine {
  account: { code: string };
  debit: number;
  credit: number;
}

/** A store with Invoicing on (which switches Accounting and Customers on), a customer, and its accounts by code. */
async function openStore(slug: string, country = 'AE') {
  const made = await admin('POST', '/stores', { ...STORE, slug, country });
  expect(made.status).toBe(201);
  const id = made.body.id as string;
  const path = `/stores/${id}`;
  expect((await admin('PUT', `${path}/apps/invoicing`, { enabled: true })).status).toBeLessThan(300);
  const accounts = (await admin('GET', `${path}/accounting/accounts`)).body as Account[];
  const customer = await platform.db.inStore(id, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`insert into customers (store_id, name, email, country, city) values (${id}, 'Layla Haddad', 'layla@example.com', 'AE', 'Dubai') returning id`,
    );
    return rows[0]!.id;
  });
  return {
    id,
    path,
    customer,
    account: (code: string) => accounts.find((each) => each.code === code)!.id,
    role: (role: string) => accounts.find((each) => each.role === role)!.id,
  };
}
type Store = Awaited<ReturnType<typeof openStore>>;

async function addVat(store: Store) {
  const vat = await admin('POST', `${store.path}/invoicing/taxes`, {
    name: { en: 'VAT 5%', ar: 'ضريبة القيمة المضافة 5%' },
    applies: 'both',
    parts: [
      { name: 'VAT', rate: 500, salesAccountId: store.role('vat_out'), purchasesAccountId: store.role('vat_in') },
    ],
  });
  expect(vat.status).toBe(201);
  return vat.body.id as string;
}

async function entry(store: Store, id: string) {
  const found = await admin('GET', `${store.path}/accounting/entries/${id}`);
  expect(found.status).toBe(200);
  return {
    ...found.body,
    shape: (found.body.lines as EntryLine[]).map((line) => [line.account.code, line.debit, line.credit]),
  };
}

/** A posted invoice: 1.5 × 100.00 with VAT 5%, and 1 × 50.00 without. */
async function postedInvoice(store: Store, vat: string, date = '2026-11-02', dueDate = '2027-01-31') {
  const draft = await admin('POST', `${store.path}/invoicing/invoices`, {
    customerId: store.customer,
    date,
    dueDate,
    reference: 'PO-77',
    lines: [
      { description: 'Cedar tray', quantity: '1.5', unitPrice: 10000, accountId: store.account('4000'), taxId: vat },
      { description: 'Delivery', quantity: 1, unitPrice: 5000, accountId: store.account('4100') },
    ],
  });
  expect(draft.status).toBe(201);
  const posted = await admin('POST', `${store.path}/invoicing/invoices/${draft.body.id}/post`);
  expect(posted.status).toBe(200);
  return posted.body;
}

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
});
afterAll(() => platform?.stop());

describe('invoices', () => {
  it('works out each line and its tax, and posts a balanced entry in the sales journal', async () => {
    const store = await openStore('inv-post');
    const vat = await addVat(store);
    const invoice = await postedInvoice(store, vat);
    expect(invoice).toMatchObject({
      kind: 'invoice',
      number: 'INV/2026/0001',
      status: 'posted',
      state: 'unpaid',
      subtotal: 20000,
      tax: 750,
      total: 20750,
      open: 20750,
      party: { name: 'Layla Haddad', email: 'layla@example.com' },
      taxes: [{ name: 'VAT', rate: 500, rateText: '5%', amount: 750 }],
    });
    expect(invoice.lines.map((line: { quantity: string; net: number }) => [line.quantity, line.net])).toEqual([
      ['1.5', 15000],
      ['1', 5000],
    ]);
    const posted = await entry(store, invoice.entry.id);
    expect(posted).toMatchObject({
      number: 'SAL/2026/0001',
      kind: 'document',
      source: { label: { en: 'Invoice INV/2026/0001' }, path: `/invoices/${invoice.id}` },
    });
    expect(posted.shape).toEqual([
      ['1100', 20750, 0],
      ['4000', 0, 15000],
      ['4100', 0, 5000],
      ['2500', 0, 750],
    ]);
    // The ledger entry is the document's: it is undone by cancelling the invoice, not by hand.
    const reverse = await admin('POST', `${store.path}/accounting/entries/${invoice.entry.id}/reverse`, {});
    expect(reverse.status).toBe(409);
  });

  it('keeps a posted invoice as it is, in the API and in the database', async () => {
    const store = await openStore('inv-keep');
    const vat = await addVat(store);
    const invoice = await postedInvoice(store, vat);
    const change = await admin('PATCH', `${store.path}/invoicing/invoices/${invoice.id}`, { reference: 'other' });
    expect(change.status).toBe(409);
    expect((await admin('DELETE', `${store.path}/invoicing/invoices/${invoice.id}`)).status).toBe(409);
    await expect(
      platform.db.inStore(store.id, (tx) => tx.execute(sql`update documents set total = 1 where id = ${invoice.id}`)),
    ).rejects.toThrow();
    await expect(
      platform.db.inStore(store.id, (tx) =>
        tx.execute(sql`update document_lines set unit_price = 1 where document_id = ${invoice.id}`),
      ),
    ).rejects.toThrow();
    await expect(
      platform.db.inStore(store.id, (tx) => tx.execute(sql`delete from documents where id = ${invoice.id}`)),
    ).rejects.toThrow();
  });

  it('says what is wrong with a draft at its field', async () => {
    const store = await openStore('inv-wrong');
    const bad = await admin('POST', `${store.path}/invoicing/invoices`, {
      customerId: store.customer,
      date: '2026-11-02',
      dueDate: '2026-11-01',
      lines: [
        { description: 'Tray', quantity: '1.25', unitPrice: 100, accountId: store.account('4000') },
        { description: 'Bank', quantity: 1, unitPrice: 100, accountId: store.role('bank') },
      ],
    });
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['dueDate', 'lines.1.accountId']);
    const quantity = await admin('POST', `${store.path}/invoicing/invoices`, {
      customerId: store.customer,
      date: '2026-11-02',
      lines: [{ description: 'Tray', quantity: '1.2345', unitPrice: 100, accountId: store.account('4000') }],
    });
    expect(quantity.status).toBe(422);
    expect(Object.keys(quantity.body.error.fields)).toEqual(['lines.0.quantity']);
    const empty = await admin('POST', `${store.path}/invoicing/invoices`, {
      customerId: store.customer,
      date: '2026-11-02',
      lines: [{ description: 'Free sample', quantity: 1, unitPrice: 0, accountId: store.account('4000') }],
    });
    expect(empty.status).toBe(201);
    const post = await admin('POST', `${store.path}/invoicing/invoices/${empty.body.id}/post`);
    expect(post.status).toBe(422);
    expect(post.body.error.fields).toHaveProperty('lines');
  });

  it('numbers without gaps: a post the lock date refuses takes no number', async () => {
    const store = await openStore('inv-lock');
    const vat = await addVat(store);
    await postedInvoice(store, vat, '2026-10-05', '2026-10-05');
    expect((await admin('POST', `${store.path}/accounting/books/lock`, { through: '2026-10-31' })).status).toBe(200);
    const early = await admin('POST', `${store.path}/invoicing/invoices`, {
      customerId: store.customer,
      date: '2026-10-20',
      lines: [{ description: 'Tray', quantity: 1, unitPrice: 100, accountId: store.account('4000') }],
    });
    const refused = await admin('POST', `${store.path}/invoicing/invoices/${early.body.id}/post`);
    expect(refused.status).toBe(422);
    expect(refused.body.error.fields).toHaveProperty('date');
    const next = await postedInvoice(store, vat, '2026-11-03', '2026-11-03');
    expect(next.number).toBe('INV/2026/0002');
  });
});

describe('payments and credits', () => {
  it('records payments through the bank, part and then the rest, and cancels one made by mistake', async () => {
    const store = await openStore('inv-pay');
    const vat = await addVat(store);
    const invoice = await postedInvoice(store, vat);
    const pay = (body: object) => admin('POST', `${store.path}/invoicing/invoices/${invoice.id}/payments`, body);
    expect((await pay({ date: '2026-11-10', amount: 30000, accountId: store.role('bank') })).status).toBe(422);
    expect((await pay({ date: '2026-11-10', amount: 750, accountId: store.account('4000') })).status).toBe(422);
    const part = await pay({ date: '2026-11-10', amount: 10000, accountId: store.role('bank') });
    expect(part.status).toBe(201);
    expect(part.body).toMatchObject({ state: 'partly_paid', settled: 10000, open: 10750 });
    const paidEntry = await entry(store, part.body.payments[0].entry.id);
    expect(paidEntry.number).toBe('BNK/2026/0001');
    expect(paidEntry.shape).toEqual([
      ['1010', 10000, 0],
      ['1100', 0, 10000],
    ]);
    const rest = await pay({ date: '2026-11-12', amount: 10750, accountId: store.role('cash') });
    expect(rest.body).toMatchObject({ state: 'paid', open: 0 });
    expect((await entry(store, rest.body.payments[1].entry.id)).number).toBe('CSH/2026/0001');
    // A paid invoice cannot be cancelled; its payment can.
    expect((await admin('POST', `${store.path}/invoicing/invoices/${invoice.id}/cancel`, {})).status).toBe(409);
    const undone = await admin(
      'POST',
      `${store.path}/invoicing/invoices/${invoice.id}/payments/${rest.body.payments[1].id}/cancel`,
      { date: '2026-11-13' },
    );
    expect(undone.status).toBe(200);
    expect(undone.body).toMatchObject({ state: 'partly_paid', open: 10750 });
    expect(undone.body.payments[1]).toMatchObject({ cancelled: true, cancelEntry: { number: 'CSH/2026/0002' } });
  });

  it('takes a credit note off its invoice, and keeps what is left of it for later or a refund', async () => {
    const store = await openStore('inv-credit');
    const vat = await addVat(store);
    const invoice = await postedInvoice(store, vat);
    await admin('POST', `${store.path}/invoicing/invoices/${invoice.id}/payments`, {
      date: '2026-11-10',
      amount: 15000,
      accountId: store.role('bank'),
    });
    const draft = await admin('POST', `${store.path}/invoicing/invoices/${invoice.id}/credit`);
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({
      kind: 'credit_note',
      status: 'draft',
      credits: { id: invoice.id },
      total: 20750,
    });
    // The tray came back; the delivery stands.
    const trimmed = await admin('PATCH', `${store.path}/invoicing/invoices/${draft.body.id}`, {
      date: '2026-11-15',
      lines: [
        { description: 'Cedar tray', quantity: '1.5', unitPrice: 10000, accountId: store.account('4000'), taxId: vat },
      ],
    });
    expect(trimmed.body).toMatchObject({ total: 15750, reference: 'INV/2026/0001', credits: { id: invoice.id } });
    const credit = await admin('POST', `${store.path}/invoicing/invoices/${draft.body.id}/post`);
    expect(credit.body).toMatchObject({ number: 'CN/2026/0001', state: 'partly_paid', settled: 5750, open: 10000 });
    expect((await entry(store, credit.body.entry.id)).shape).toEqual([
      ['1100', 0, 15750],
      ['4000', 15000, 0],
      ['2500', 750, 0],
    ]);
    const after = (await admin('GET', `${store.path}/invoicing/invoices/${invoice.id}`)).body;
    expect(after).toMatchObject({ state: 'paid', open: 0 });
    expect(after.creditUses).toEqual([
      expect.objectContaining({ amount: 5750, other: expect.objectContaining({ number: 'CN/2026/0001' }) }),
    ]);
    // What is left of the credit is paid back.
    const refund = await admin('POST', `${store.path}/invoicing/invoices/${credit.body.id}/payments`, {
      date: '2026-11-16',
      amount: 10000,
      accountId: store.role('bank'),
    });
    expect(refund.body).toMatchObject({ state: 'paid', open: 0 });
    expect((await entry(store, refund.body.payments[0].entry.id)).shape).toEqual([
      ['1010', 0, 10000],
      ['1100', 10000, 0],
    ]);
  });

  it('uses a credit on another invoice of the same customer, and puts it back', async () => {
    const store = await openStore('inv-use');
    const vat = await addVat(store);
    const first = await postedInvoice(store, vat);
    const second = await postedInvoice(store, vat, '2026-11-20', '2027-01-20');
    const credit = await admin('POST', `${store.path}/invoicing/invoices`, {
      kind: 'credit_note',
      customerId: store.customer,
      date: '2026-11-21',
      lines: [{ description: 'Goodwill', quantity: 1, unitPrice: 2000, accountId: store.account('4200') }],
    });
    const posted = await admin('POST', `${store.path}/invoicing/invoices/${credit.body.id}/post`);
    expect(posted.body).toMatchObject({ number: 'CN/2026/0001', open: 2000 });
    const used = await admin('POST', `${store.path}/invoicing/invoices/${second.id}/credits`, {
      creditId: credit.body.id,
      amount: 2000,
    });
    expect(used.status).toBe(201);
    expect(used.body).toMatchObject({ open: 18750, state: 'partly_paid' });
    expect(
      (
        await admin('POST', `${store.path}/invoicing/invoices/${first.id}/credits`, {
          creditId: credit.body.id,
          amount: 1,
        })
      ).status,
    ).toBe(422);
    const back = await admin(
      'DELETE',
      `${store.path}/invoicing/invoices/${second.id}/credits/${used.body.creditUses[0].id}`,
    );
    expect(back.body).toMatchObject({ open: 20750, state: 'unpaid' });
    const open = await admin(
      'GET',
      `${store.path}/invoicing/invoices?kind=credit_note&state=open&party=${store.customer}`,
    );
    expect(open.body.items.map((each: { id: string }) => each.id)).toEqual([credit.body.id]);
  });

  it('cancels an invoice nothing was paid on by reversing its entry', async () => {
    const store = await openStore('inv-cancel');
    const vat = await addVat(store);
    const invoice = await postedInvoice(store, vat);
    const cancelled = await admin('POST', `${store.path}/invoicing/invoices/${invoice.id}/cancel`, {
      date: '2026-11-05',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      state: 'cancelled',
      open: 0,
      cancelEntry: { number: 'SAL/2026/0002' },
    });
    const reversal = await entry(store, cancelled.body.cancelEntry.id);
    expect(reversal.shape).toEqual([
      ['1100', 0, 20750],
      ['4000', 15000, 0],
      ['4100', 5000, 0],
      ['2500', 750, 0],
    ]);
    expect(
      (
        await admin('POST', `${store.path}/invoicing/invoices/${invoice.id}/payments`, {
          amount: 1,
          accountId: store.role('bank'),
        })
      ).status,
    ).toBe(409);
  });
});

describe('bills and suppliers', () => {
  it('posts a bill to what the store owes, with the input tax, and pays it', async () => {
    const store = await openStore('inv-bill');
    const vat = await addVat(store);
    const supplier = await admin('POST', `${store.path}/invoicing/suppliers`, {
      name: 'Cedar Workshop LLC',
      email: 'accounts@cedar.example',
      country: 'AE',
      taxNumber: '100000000000003',
    });
    expect(supplier.status).toBe(201);
    const draft = await admin('POST', `${store.path}/invoicing/bills`, {
      supplierId: supplier.body.id,
      date: '2026-11-04',
      dueDate: '2026-12-04',
      reference: 'CW-2231',
      lines: [
        { description: 'Trays, 20', quantity: 20, unitPrice: 4000, accountId: store.role('inventory'), taxId: vat },
      ],
    });
    expect(draft.status).toBe(201);
    const bill = await admin('POST', `${store.path}/invoicing/bills/${draft.body.id}/post`);
    expect(bill.body).toMatchObject({
      number: 'BILL/2026/0001',
      total: 84000,
      tax: 4000,
      party: { taxNumber: '100000000000003' },
    });
    const posted = await entry(store, bill.body.entry.id);
    expect(posted.number).toBe('PUR/2026/0001');
    expect(posted.shape).toEqual([
      ['2000', 0, 84000],
      ['1200', 80000, 0],
      ['2510', 4000, 0],
    ]);
    const paid = await admin('POST', `${store.path}/invoicing/bills/${bill.body.id}/payments`, {
      date: '2026-11-30',
      amount: 84000,
      accountId: store.role('bank'),
    });
    expect(paid.body.state).toBe('paid');
    expect((await entry(store, paid.body.payments[0].entry.id)).shape).toEqual([
      ['1010', 0, 84000],
      ['2000', 84000, 0],
    ]);
    // A bill is not an invoice: the sales side does not find it.
    expect((await admin('GET', `${store.path}/invoicing/invoices/${bill.body.id}`)).status).toBe(404);
    // An archived supplier takes no new bills.
    await admin('PATCH', `${store.path}/invoicing/suppliers/${supplier.body.id}`, { archived: true });
    const late = await admin('POST', `${store.path}/invoicing/bills`, {
      supplierId: supplier.body.id,
      date: '2026-12-01',
      lines: [{ description: 'Trays', quantity: 1, unitPrice: 4000, accountId: store.role('inventory') }],
    });
    expect(late.status).toBe(422);
    expect(late.body.error.fields).toHaveProperty('supplierId');
  });
});

describe('tax rates', () => {
  it('takes a rate in parts, each with its accounts, and keeps posted tax when the rate changes', async () => {
    const store = await openStore('inv-gst', 'IN');
    const account = (role: string) => store.role(role);
    const gst = await admin('POST', `${store.path}/invoicing/taxes`, {
      name: { en: 'GST 18%' },
      applies: 'both',
      parts: [
        { name: 'CGST', rate: 900, salesAccountId: account('cgst_out'), purchasesAccountId: account('cgst_in') },
        { name: 'SGST', rate: 900, salesAccountId: account('sgst_out'), purchasesAccountId: account('sgst_in') },
      ],
    });
    expect(gst.status).toBe(201);
    expect(gst.body).toMatchObject({ rate: 1800, rateText: '18%' });
    const missing = await admin('POST', `${store.path}/invoicing/taxes`, {
      name: { en: 'Half' },
      applies: 'sales',
      parts: [{ name: 'X', rate: 250 }],
    });
    expect(missing.status).toBe(422);
    expect(missing.body.error.fields).toHaveProperty(['parts.0.salesAccountId']);
    const invoice = await postedInvoice(store, gst.body.id);
    expect(invoice.taxes).toEqual([
      { name: 'CGST', rate: 900, rateText: '9%', amount: 1350, reverseCharge: false },
      { name: 'SGST', rate: 900, rateText: '9%', amount: 1350, reverseCharge: false },
    ]);
    expect((await entry(store, invoice.entry.id)).shape).toEqual([
      ['1100', 22700, 0],
      ['4000', 0, 15000],
      ['4100', 0, 5000],
      ['2500', 0, 1350],
      ['2501', 0, 1350],
    ]);
    await admin('PATCH', `${store.path}/invoicing/taxes/${gst.body.id}`, {
      parts: [
        { name: 'CGST', rate: 250, salesAccountId: account('cgst_out'), purchasesAccountId: account('cgst_in') },
        { name: 'SGST', rate: 250, salesAccountId: account('sgst_out'), purchasesAccountId: account('sgst_in') },
      ],
    });
    const again = (await admin('GET', `${store.path}/invoicing/invoices/${invoice.id}`)).body;
    expect(again).toMatchObject({ tax: 2700, total: 22700 });
    expect(again.lines[0].tax.rateText).toBe('18%');
  });
});

describe('who may do what', () => {
  it('records money paid to a supplier in advance, uses it on a bill, and cancels it only once put back', async () => {
    const store = await openStore('inv-advance');
    const supplier = await admin('POST', `${store.path}/invoicing/suppliers`, { name: 'Paper Co' });
    const paid = await admin('POST', `${store.path}/invoicing/supplier-advances`, {
      partyId: supplier.body.id,
      date: '2026-11-01',
      amount: 5000,
      accountId: store.role('bank'),
    });
    expect(paid.status).toBe(201);
    expect(paid.body).toMatchObject({ side: 'purchases', amount: 5000, used: 0, left: 5000, cancelled: false });
    expect((await entry(store, paid.body.entry.id)).shape).toEqual([
      ['1010', 0, 5000],
      ['2000', 5000, 0],
    ]);
    // A customer is not a supplier.
    expect(
      (
        await admin('POST', `${store.path}/invoicing/supplier-advances`, {
          partyId: store.customer,
          amount: 100,
          accountId: store.role('bank'),
        })
      ).body.error.fields.partyId,
    ).toBe('Choose a supplier');
    const bill = await admin('POST', `${store.path}/invoicing/bills`, {
      supplierId: supplier.body.id,
      date: '2026-11-05',
      lines: [{ description: 'Boxes', quantity: 1, unitPrice: 3000, accountId: store.account('6600') }],
    });
    await admin('POST', `${store.path}/invoicing/bills/${bill.body.id}/post`);
    const both = await admin('POST', `${store.path}/invoicing/bills/${bill.body.id}/credits`, {
      creditId: bill.body.id,
      advanceId: paid.body.id,
      amount: 100,
    });
    expect(both.body.error.fields.creditId).toBe('Choose a credit or an advance');
    const used = await admin('POST', `${store.path}/invoicing/bills/${bill.body.id}/credits`, {
      advanceId: paid.body.id,
      amount: 3000,
    });
    expect(used.body).toMatchObject({ state: 'paid', creditUses: [{ amount: 3000, other: { kind: 'advance' } }] });
    const open = await admin('GET', `${store.path}/invoicing/supplier-advances?state=open`);
    expect(open.body.items).toEqual([
      expect.objectContaining({ used: 3000, left: 2000, uses: [expect.objectContaining({ amount: 3000 })] }),
    ]);
    const refused = await admin('POST', `${store.path}/invoicing/supplier-advances/${paid.body.id}/cancel`, {});
    expect(refused.body.error.code).toBe('ADVANCE_USED');
    await admin('DELETE', `${store.path}/invoicing/bills/${bill.body.id}/credits/${used.body.creditUses[0].id}`);
    const cancelled = await admin('POST', `${store.path}/invoicing/supplier-advances/${paid.body.id}/cancel`, {
      date: '2026-11-10',
    });
    expect(cancelled.body).toMatchObject({ cancelled: true, left: 0, cancelEntry: { number: 'BNK/2026/0002' } });
    expect((await admin('GET', `${store.path}/invoicing/supplier-advances?search=paper`)).body.items).toHaveLength(1);
    expect((await admin('GET', `${store.path}/invoicing/supplier-advances?search=nobody`)).body.items).toEqual([]);
    expect((await admin('GET', `${store.path}/invoicing/supplier-advances/${paid.body.id}`)).body.cancelled).toBe(true);
    expect((await admin('GET', `${store.path}/invoicing/customer-advances/${paid.body.id}`)).status).toBe(404);
    // The other side's list does not have it.
    expect((await admin('GET', `${store.path}/invoicing/customer-advances`)).body.items).toEqual([]);
  });

  it('lets a manager invoice but not change tax rates, and a viewer only look', async () => {
    const store = await openStore('inv-people');
    const vat = await addVat(store);
    const invoice = await postedInvoice(store, vat);
    const roles = (await admin('GET', `${store.path}/roles`)).body as { id: string; name: string }[];
    const person = async (email: string, role: string) => {
      const added = await admin('POST', `${store.path}/members`, {
        name: email.split('@')[0],
        email,
        roleId: roles.find((each) => each.name === role)!.id,
      });
      expect(added.status).toBe(201);
      return platform.as(email);
    };
    const manager = await person('inv-manager@example.com', 'Manager');
    const viewer = await person('inv-viewer@example.com', 'Viewer');
    const rate = {
      name: { en: 'Zero' },
      applies: 'sales',
      parts: [{ name: 'VAT', rate: 0, salesAccountId: store.role('vat_out') }],
    };
    expect((await manager('POST', `${store.path}/invoicing/taxes`, rate)).status).toBe(403);
    expect(
      (
        await manager('POST', `${store.path}/invoicing/invoices/${invoice.id}/payments`, {
          date: '2026-11-10',
          amount: 100,
          accountId: store.role('bank'),
        })
      ).status,
    ).toBe(201);
    expect((await viewer('GET', `${store.path}/invoicing/invoices/${invoice.id}`)).status).toBe(200);
    expect(
      (
        await viewer('POST', `${store.path}/invoicing/invoices/${invoice.id}/payments`, {
          amount: 100,
          accountId: store.role('bank'),
        })
      ).status,
    ).toBe(403);
    expect((await viewer('POST', `${store.path}/invoicing/suppliers`, { name: 'X' })).status).toBe(403);
  });

  it('keeps each store’s invoices to itself', async () => {
    const first = await openStore('inv-store-a');
    const second = await openStore('inv-store-b');
    const vat = await addVat(first);
    const invoice = await postedInvoice(first, vat);
    expect((await admin('GET', `${second.path}/invoicing/invoices/${invoice.id}`)).status).toBe(404);
    expect((await admin('GET', `${second.path}/invoicing/invoices`)).body.items).toEqual([]);
    expect(
      (
        await admin('POST', `${second.path}/invoicing/invoices/${invoice.id}/payments`, {
          amount: 100,
          accountId: second.role('bank'),
        })
      ).status,
    ).toBe(404);
    // Another store's customer cannot be invoiced either.
    const stray = await admin('POST', `${second.path}/invoicing/invoices`, {
      customerId: first.customer,
      date: '2026-11-02',
      lines: [{ description: 'Tray', quantity: 1, unitPrice: 100, accountId: second.account('4000') }],
    });
    expect(stray.status).toBe(422);
    expect(stray.body.error.fields).toHaveProperty('customerId');
  });
});

describe('what it adds up to', () => {
  it('shows what is owed and overdue on Home, the Invoiced report, and the PDF', async () => {
    const store = await openStore('inv-figures');
    const vat = await addVat(store);
    const late = await postedInvoice(store, vat, '2026-10-01', '2026-10-31');
    await postedInvoice(store, vat, '2026-12-01', '2027-01-15');
    const supplier = await admin('POST', `${store.path}/invoicing/suppliers`, { name: 'Paper Co' });
    const bill = await admin('POST', `${store.path}/invoicing/bills`, {
      supplierId: supplier.body.id,
      date: '2026-11-04',
      lines: [{ description: 'Boxes', quantity: 1, unitPrice: 3000, accountId: store.account('6600') }],
    });
    await admin('POST', `${store.path}/invoicing/bills/${bill.body.id}/post`);
    await admin('POST', `${store.path}/invoicing/invoices/${late.id}/payments`, {
      date: '2026-11-01',
      amount: 750,
      accountId: store.role('bank'),
    });
    const figures = await admin(
      'GET',
      `${store.path}/figures?period=30d&ids=invoicing.owed-to-you,invoicing.you-owe,invoicing.overdue`,
    );
    const value = (id: string) =>
      (figures.body.figures as { id: string; value: number }[]).find((each) => each.id === id)!.value;
    expect(value('invoicing.owed-to-you')).toBe(20750 * 2 - 750);
    expect(value('invoicing.you-owe')).toBe(3000);
    expect(value('invoicing.overdue')).toBe(20000);

    const report = await admin(
      'GET',
      `${store.path}/reports/invoicing.invoiced?period=custom&from=2026-10-01&to=2026-12-31&compare=none&group=month`,
    );
    expect(report.status).toBe(200);
    expect(
      report.body.rows.map((row: { key: string; values: Record<string, number> }) => [
        row.key,
        row.values['total'],
        row.values['open'],
      ]),
    ).toEqual([
      ['2026-10', 20750, 20000],
      ['2026-11', 0, 0],
      ['2026-12', 20750, 20750],
    ]);

    for (const language of ['en', 'ar']) {
      const pdf = await fetch(
        `${platform.base}/v1${store.path}/invoicing/invoices/${late.id}/pdf?language=${language}`,
        {
          headers: { authorization: `Bearer ${await platform.token(ADMIN.email)}` },
        },
      );
      expect(pdf.status).toBe(200);
      expect(pdf.headers.get('content-type')).toBe('application/pdf');
      expect(
        Buffer.from(await pdf.arrayBuffer())
          .subarray(0, 5)
          .toString(),
      ).toBe('%PDF-');
    }
  });
});
