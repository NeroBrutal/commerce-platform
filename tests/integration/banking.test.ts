import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;

const STORE = {
  name: 'Banking',
  currency: 'AED',
  languages: ['en', 'ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};

interface Account {
  id: string;
  code: string;
  role: string | null;
}
interface Line {
  id: string;
  date: string;
  description: string;
  amount: number;
  matched: boolean;
  suggestions: { kind: string; sure: boolean; items: unknown[] }[];
  matches: { made: string; line: { amount: number; entryId: string; number: string } }[];
}

/** A store with Banking on (which switches Accounting, Invoicing and Customers on), a customer, and a bank account. */
async function openStore(slug: string) {
  const made = await admin('POST', '/stores', { ...STORE, slug, country: 'AE' });
  expect(made.status).toBe(201);
  const id = made.body.id as string;
  const path = `/stores/${id}`;
  expect((await admin('PUT', `${path}/apps/banking`, { enabled: true })).status).toBeLessThan(300);
  const accounts = (await admin('GET', `${path}/accounting/accounts`)).body as Account[];
  const customer = await platform.db.inStore(id, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`insert into customers (store_id, name, email, country, city) values (${id}, 'Layla Haddad', 'layla@example.com', 'AE', 'Dubai') returning id`,
    );
    return rows[0]!.id;
  });
  const bank = await admin('POST', `${path}/banking/accounts`, {
    name: 'Main account',
    bank: 'Gulf Bank',
    numberEnd: '4821',
    accountId: accounts.find((each) => each.role === 'bank')!.id,
  });
  expect(bank.status).toBe(201);
  return {
    id,
    path,
    customer,
    bank: bank.body.id as string,
    account: (code: string) => accounts.find((each) => each.code === code)!.id,
    role: (role: string) => accounts.find((each) => each.role === role)!.id,
  };
}
type Store = Awaited<ReturnType<typeof openStore>>;

/** A posted invoice of `amount`, with no tax. */
async function invoice(store: Store, amount: number, date = '2026-12-01') {
  const draft = await admin('POST', `${store.path}/invoicing/invoices`, {
    customerId: store.customer,
    date,
    dueDate: '2027-01-31',
    lines: [{ description: 'Trays', quantity: 1, unitPrice: amount, accountId: store.account('4000') }],
  });
  expect(draft.status).toBe(201);
  const posted = await admin('POST', `${store.path}/invoicing/invoices/${draft.body.id}/post`);
  expect(posted.status).toBe(200);
  return posted.body as { id: string; number: string; total: number };
}

/** Sends a statement and imports it as the preview read it. */
async function importText(store: Store, text: string, extra: object = {}) {
  const preview = await admin('POST', `${store.path}/banking/accounts/${store.bank}/uploads/text`, {
    fileName: 'statement.csv',
    text,
  });
  expect(preview.status).toBe(201);
  const imported = await admin('POST', `${store.path}/banking/uploads/${preview.body.uploadId}/import`, {
    mapping: preview.body.mapping,
    ...extra,
  });
  return { preview: preview.body, imported };
}

async function openLines(store: Store) {
  const found = await admin('GET', `${store.path}/banking/accounts/${store.bank}/lines?state=open`);
  expect(found.status).toBe(200);
  return found.body.items as Line[];
}

const statement = (...rows: string[]) => ['Date,Description,Reference,Amount,Balance', ...rows].join('\n');

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
});
afterAll(() => platform?.stop());

describe('bank accounts', () => {
  it('adds one with its own account in the chart, or ties one to a bank account the chart has', async () => {
    const store = await openStore('bank-accounts');
    const own = await admin('POST', `${store.path}/banking/accounts`, { name: 'Savings', numberEnd: '0099' });
    expect(own.status).toBe(201);
    expect(own.body).toMatchObject({
      name: 'Savings',
      numberEnd: '0099',
      account: { code: '1011', name: { en: 'Savings', ar: 'Savings' } },
      bookBalance: 0,
      statementBalance: null,
      toMatch: 0,
    });
    const taken = await admin('POST', `${store.path}/banking/accounts`, {
      name: 'Again',
      accountId: store.role('bank'),
    });
    expect(taken.status).toBe(422);
    expect(taken.body.error.fields.accountId).toMatch(/already/);
    const sales = await admin('POST', `${store.path}/banking/accounts`, {
      name: 'Sales?',
      accountId: store.account('4000'),
    });
    expect(sales.body.error.fields.accountId).toBe('Choose a bank or cash account');
    expect(
      (
        await admin('POST', `${store.path}/banking/accounts`, {
          name: 'Full number',
          numberEnd: 'AE070331234567890123456',
        })
      ).status,
    ).toBe(422);
    const list = await admin('GET', `${store.path}/banking/accounts`);
    expect(list.body.map((each: { name: string }) => each.name)).toEqual(['Main account', 'Savings']);
  });
});

describe('importing statements', () => {
  it('reads a file as guessed, imports it once, and skips what a later file repeats', async () => {
    const store = await openStore('bank-import');
    const first = await importText(
      store,
      [
        'Gulf Bank statement',
        'Transaction Date,Value Date,Narration,Cheque No,Withdrawal,Deposit,Balance',
        '03/12/2026,03/12/2026,POS CAFE,,12.50,,"1,187.50"',
        '02/12/2026,02/12/2026,SALARY,,,"1,200.00","1,200.00"',
      ].join('\n'),
    );
    expect(first.preview).toMatchObject({
      saved: false,
      count: 2,
      duplicates: 0,
      problemCount: 0,
      from: '2026-12-02',
      to: '2026-12-03',
      mapping: { headerRow: 1, date: 0, description: [2], moneyOut: 4, moneyIn: 5, balance: 6 },
    });
    expect(first.imported.status).toBe(201);
    expect(first.imported.body).toMatchObject({
      lines: 2,
      skipped: 0,
      firstDate: '2026-12-02',
      lastDate: '2026-12-03',
    });

    // The next file from the same bank is read the same way, and overlaps the first.
    const next = await admin('POST', `${store.path}/banking/accounts/${store.bank}/uploads/text`, {
      text: [
        'Gulf Bank statement',
        'Transaction Date,Value Date,Narration,Cheque No,Withdrawal,Deposit,Balance',
        '04/12/2026,04/12/2026,DEWA,,450.00,,737.50',
        '03/12/2026,03/12/2026,POS CAFE,,12.50,,"1,187.50"',
      ].join('\n'),
    });
    expect(next.body).toMatchObject({ saved: true, count: 2, duplicates: 1 });
    const second = await admin('POST', `${store.path}/banking/uploads/${next.body.uploadId}/import`, {
      mapping: next.body.mapping,
    });
    expect(second.body).toMatchObject({ lines: 1, skipped: 1 });
    // A file with other columns is not read the old way, and a dated row with no amount is never dropped unseen.
    const other = await admin('POST', `${store.path}/banking/accounts/${store.bank}/uploads/text`, {
      text: statement('05/12/2026,RENT,,-3000.00,', '05/12/2026,Balance brought forward,,,737.50'),
    });
    expect(other.body).toMatchObject({
      saved: false,
      mapping: { headerRow: 0, date: 0, amount: 3 },
      count: 1,
      problems: [{ row: 3, message: 'There is no amount' }],
    });
    // A row out of place in a later file is put on its day.
    const late = await importText(store, statement('06/12/2026,SALES,,50.00,', '01/12/2026,OPENING FEE,,-5.00,'));
    expect(late.imported.body).toMatchObject({ lines: 2, firstDate: '2026-12-01', lastDate: '2026-12-06' });
    const again = await importText(store, statement('04/12/2026,DEWA,,-450.00,737.50'));
    expect(again.imported.status).toBe(409);

    const account = await admin('GET', `${store.path}/banking/accounts/${store.bank}`);
    expect(account.body).toMatchObject({
      statementBalance: 73750,
      statementDate: '2026-12-04',
      toMatch: 5,
      toMatchIn: 125000,
      toMatchOut: 46750,
    });
    const lines = await openLines(store);
    expect(lines.map((line) => [line.date, line.description, line.amount])).toEqual([
      ['2026-12-01', 'OPENING FEE', -500],
      ['2026-12-02', 'SALARY', 120000],
      ['2026-12-03', 'POS CAFE', -1250],
      ['2026-12-04', 'DEWA', -45000],
      ['2026-12-06', 'SALES', 5000],
    ]);
  });

  it('stops at rows it cannot read, unless told to leave them out, and takes an import back', async () => {
    const store = await openStore('bank-problems');
    const text = statement('01/12/2026,Rent,,-5000.00,', '02/12/2026,Fee,,abc,', 'Total,,,-5000.00,');
    const { preview, imported } = await importText(store, text);
    expect(preview.problems).toEqual([
      { row: 3, message: 'The amount cannot be read' },
      { row: 4, message: '"Total" is not a date' },
    ]);
    expect(imported.status).toBe(409);
    expect(imported.body.error.code).toBe('STATEMENT_UNREADABLE');
    const skipped = await importText(store, text, { skipProblems: true });
    expect(skipped.imported.body.lines).toBe(1);
    const statements = await admin('GET', `${store.path}/banking/accounts/${store.bank}/statements`);
    expect(statements.body).toHaveLength(1);
    expect((await admin('DELETE', `${store.path}/banking/statements/${statements.body[0].id}`)).status).toBe(204);
    expect(await openLines(store)).toEqual([]);
    // Taken back, it can be imported again.
    expect((await importText(store, text, { skipProblems: true })).imported.status).toBe(201);
  });

  it('takes a file sent as the file itself, in Arabic Windows encoding', async () => {
    const store = await openStore('bank-file');
    const body = Buffer.concat([
      Buffer.from('Date,'),
      Buffer.from([0xc7, 0xe1, 0xc8, 0xed, 0xc7, 0xe4]), // البيان
      Buffer.from(',Amount\n01/12/2026,'),
      Buffer.from([0xd1, 0xc7, 0xca, 0xc8]), // راتب
      Buffer.from(',100.00\n'),
    ]);
    const response = await fetch(
      `${platform.base}/v1/stores/${store.id}/banking/accounts/${store.bank}/uploads?name=dec.csv`,
      {
        method: 'POST',
        headers: { 'content-type': 'text/csv', authorization: `Bearer ${await platform.token(ADMIN.email)}` },
        body,
      },
    );
    expect(response.status).toBe(201);
    const preview = await response.json();
    expect(preview).toMatchObject({
      fileName: 'dec.csv',
      columns: ['Date', 'البيان', 'Amount'],
      mapping: { encoding: 'windows-1256', description: [1], amount: 2 },
      lines: [{ date: '2026-12-01', description: 'راتب', amount: 10000 }],
    });
  });
});

describe('matching', () => {
  it('matches a payment already in the books, and pays the invoice a line names', async () => {
    const store = await openStore('bank-match');
    const paidByHand = await invoice(store, 30000);
    const named = await invoice(store, 20750);
    await admin('POST', `${store.path}/invoicing/invoices/${paidByHand.id}/payments`, {
      date: '2026-12-05',
      amount: 30000,
      accountId: store.role('bank'),
    });
    await importText(
      store,
      statement(`06/12/2026,TRANSFER LAYLA,,300.00,`, `07/12/2026,LAYLA HADDAD ${named.number},FT1,207.50,`),
    );
    const [first, second] = await openLines(store);
    expect(first!.suggestions[0]).toMatchObject({ kind: 'ledger', sure: true });
    expect(second!.suggestions[0]).toMatchObject({
      kind: 'documents',
      sure: true,
      items: [{ kind: 'document', documentId: named.id, amount: 20750 }],
    });

    const many = await admin('POST', `${store.path}/banking/lines/match`, {
      lines: [first, second].map((line) => ({ lineId: line!.id, items: line!.suggestions[0]!.items })),
    });
    expect(many.body).toEqual({ matched: 2, failed: [] });
    // A statement with matched lines says so, and cannot be taken back.
    const [taken] = (await admin('GET', `${store.path}/banking/accounts/${store.bank}/statements`)).body;
    expect(taken).toMatchObject({ lines: 2, matched: 2 });
    const refused = await admin('DELETE', `${store.path}/banking/statements/${taken.id}`);
    expect(refused.body.error.code).toBe('STATEMENT_MATCHED');
    expect(await openLines(store)).toEqual([]);
    const paid = await admin('GET', `${store.path}/invoicing/invoices/${named.id}`);
    expect(paid.body).toMatchObject({ state: 'paid', payments: [{ date: '2026-12-07', amount: 20750 }] });
    const matched = await admin('GET', `${store.path}/banking/accounts/${store.bank}/lines?state=matched`);
    expect(matched.body.items.map((line: Line) => line.matches.map((each) => [each.made, each.line.amount]))).toEqual([
      [['payment', 20750]],
      [['ledger', 30000]],
    ]);

    // Unmatching undoes the payment the match made, and leaves the one recorded by hand.
    const undone = await admin('POST', `${store.path}/banking/lines/${second!.id}/unmatch`);
    expect(undone.status).toBe(200);
    expect(undone.body.matched).toBe(false);
    expect((await admin('GET', `${store.path}/invoicing/invoices/${named.id}`)).body.state).toBe('unpaid');
    await admin('POST', `${store.path}/banking/lines/${first!.id}/unmatch`);
    expect((await admin('GET', `${store.path}/invoicing/invoices/${paidByHand.id}`)).body.state).toBe('paid');
    const account = await admin('GET', `${store.path}/banking/accounts/${store.bank}`);
    // The payment by hand is dated before the statement's first line; the cancelled one and its reversal cancel out.
    expect(account.body).toMatchObject({ bookBalance: 30000, toMatch: 2, matched: 0, notOnStatement: 0 });
  });

  it('pays two invoices and a bank fee from one line, when they add up to it', async () => {
    const store = await openStore('bank-split');
    const a = await invoice(store, 10000);
    const b = await invoice(store, 25000);
    await importText(store, statement('08/12/2026,BULK TRANSFER,,345.00,'));
    const [line] = await openLines(store);
    const fees = store.account('6700');
    const wrong = await admin('POST', `${store.path}/banking/lines/${line!.id}/match`, {
      items: [
        { kind: 'document', documentId: a.id, amount: 10000 },
        { kind: 'document', documentId: b.id, amount: 25000 },
      ],
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields.items).toBe("These add up to AED 350.00, not the line's AED 345.00");
    const right = await admin('POST', `${store.path}/banking/lines/${line!.id}/match`, {
      items: [
        { kind: 'document', documentId: a.id, amount: 10000 },
        { kind: 'document', documentId: b.id, amount: 25000 },
        { kind: 'account', accountId: fees, amount: -500, memo: 'Transfer fee' },
      ],
    });
    expect(right.status).toBe(200);
    expect(right.body.matches.map((each: Line['matches'][number]) => [each.made, each.line.amount])).toEqual([
      ['payment', 10000],
      ['payment', 25000],
      ['entry', -500],
    ]);
    for (const id of [a.id, b.id]) {
      expect((await admin('GET', `${store.path}/invoicing/invoices/${id}`)).body.state).toBe('paid');
    }
    const fee = await admin('GET', `${store.path}/accounting/entries/${right.body.matches[2].line.entryId}`);
    expect(fee.body).toMatchObject({
      kind: 'document',
      date: '2026-12-08',
      memo: 'Transfer fee',
      source: { path: `/bank-accounts/${store.bank}?tab=matched&line=${line!.id}` },
    });
    // A receivable can only be reached through invoices and advances.
    await admin('POST', `${store.path}/banking/lines/${line!.id}/unmatch`);
    const reversedFee = await admin('GET', `${store.path}/accounting/entries/${right.body.matches[2].line.entryId}`);
    expect(reversedFee.body.reversedBy).not.toBeNull();
    const receivable = await admin('POST', `${store.path}/banking/lines/${line!.id}/match`, {
      items: [{ kind: 'account', accountId: store.role('receivable'), amount: 34500 }],
    });
    expect(receivable.body.error.fields['items.0.accountId']).toMatch(/invoices, bills or advances/);
  });

  it('keeps money paid before an invoice as an advance, used on the invoice later', async () => {
    const store = await openStore('bank-advance');
    await importText(store, statement('10/12/2026,LAYLA HADDAD DEPOSIT,,500.00,'));
    const [line] = await openLines(store);
    const matched = await admin('POST', `${store.path}/banking/lines/${line!.id}/match`, {
      items: [{ kind: 'advance', side: 'sales', partyId: store.customer, amount: 50000 }],
    });
    expect(matched.status).toBe(200);
    const advances = await admin('GET', `${store.path}/invoicing/customer-advances?state=open`);
    expect(advances.body.items).toEqual([
      expect.objectContaining({ party: { id: store.customer, name: 'Layla Haddad' }, amount: 50000, left: 50000 }),
    ]);
    const owed = async () =>
      (await admin('GET', `${store.path}/figures?period=30d&ids=invoicing.owed-to-you`)).body.figures[0]
        .value as number;
    expect(await owed()).toBe(-50000);

    const later = await invoice(store, 30000, '2026-12-15');
    const used = await admin('POST', `${store.path}/invoicing/invoices/${later.id}/credits`, {
      advanceId: advances.body.items[0].id,
      amount: 30000,
    });
    expect(used.status).toBe(201);
    expect(used.body).toMatchObject({
      state: 'paid',
      creditUses: [{ amount: 30000, other: { kind: 'advance', number: matched.body.matches[0].line.number } }],
    });
    expect(await owed()).toBe(-20000);
    // An advance that has been used is put back before its line is unmatched.
    const refused = await admin('POST', `${store.path}/banking/lines/${line!.id}/unmatch`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('ADVANCE_USED');
    const back = await admin(
      'DELETE',
      `${store.path}/invoicing/invoices/${later.id}/credits/${used.body.creditUses[0].id}`,
    );
    expect(back.body.state).toBe('unpaid');
    expect((await admin('POST', `${store.path}/banking/lines/${line!.id}/unmatch`)).status).toBe(200);
    const after = await admin('GET', `${store.path}/invoicing/customer-advances`);
    expect(after.body.items[0]).toMatchObject({ cancelled: true, left: 0 });
    expect(await owed()).toBe(30000);
  });

  it('suggests what the store’s rules say, and never matches by itself', async () => {
    const store = await openStore('bank-rules');
    const rule = await admin('POST', `${store.path}/banking/rules`, {
      contains: 'dewa',
      direction: 'out',
      accountId: store.account('6200'),
      memo: 'Electricity and water',
    });
    expect(rule.status).toBe(201);
    expect(
      (await admin('POST', `${store.path}/banking/rules`, { contains: 'x', accountId: store.account('6200') })).status,
    ).toBe(422);
    await importText(store, statement('11/12/2026,DEWA 2231,,-450.00,', '12/12/2026,DEWA REFUND,,50.00,'));
    const [out, back] = await openLines(store);
    expect(out!.suggestions).toEqual([
      expect.objectContaining({
        kind: 'rule',
        sure: true,
        items: [{ kind: 'account', accountId: store.account('6200'), amount: -45000, memo: 'Electricity and water' }],
      }),
    ]);
    expect(back!.suggestions).toEqual([]);
    expect(out!.matched).toBe(false);
  });

  it('lets a manager import and match, keeps bank accounts to the owner, and a viewer only looks', async () => {
    const store = await openStore('bank-people');
    const named = await invoice(store, 20000);
    await importText(store, statement(`12/12/2026,${named.number},,200.00,`));
    const [line] = await openLines(store);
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
    const manager = await person('bank-manager@example.com', 'Manager');
    const viewer = await person('bank-viewer@example.com', 'Viewer');
    expect((await manager('POST', `${store.path}/banking/accounts`, { name: 'Mine' })).status).toBe(403);
    expect((await viewer('GET', `${store.path}/banking/accounts/${store.bank}/lines`)).status).toBe(200);
    expect(
      (await viewer('POST', `${store.path}/banking/lines/${line!.id}/match`, { items: line!.suggestions[0]!.items }))
        .status,
    ).toBe(403);
    expect(
      (await viewer('POST', `${store.path}/banking/accounts/${store.bank}/uploads/text`, { text: 'a,b' })).status,
    ).toBe(403);
    const matched = await manager('POST', `${store.path}/banking/lines/${line!.id}/match`, {
      items: line!.suggestions[0]!.items,
    });
    expect(matched.status).toBe(200);
  });

  it('keeps each store’s bank accounts and lines to itself', async () => {
    const a = await openStore('bank-store-a');
    const b = await openStore('bank-store-b');
    await importText(a, statement('13/12/2026,A ONLY,,10.00,'));
    const [line] = await openLines(a);
    expect((await admin('GET', `${b.path}/banking/accounts/${a.bank}`)).status).toBe(404);
    expect((await admin('GET', `${b.path}/banking/lines/${line!.id}`)).status).toBe(404);
    expect((await admin('POST', `${b.path}/banking/lines/${line!.id}/unmatch`)).status).toBe(404);
    // Store A's line in the books cannot be matched from store B.
    const paid = await invoice(a, 1000);
    const payment = await admin('POST', `${a.path}/invoicing/invoices/${paid.id}/payments`, {
      date: '2026-12-13',
      amount: 1000,
      accountId: a.role('bank'),
    });
    const ledgerLine = (await admin('GET', `${a.path}/banking/accounts/${a.bank}/ledger-lines?amount=1000`)).body[0];
    expect(ledgerLine.entryId).toBe(payment.body.payments[0].entry.id);
    await importText(b, statement('13/12/2026,B LINE,,10.00,'));
    const [bLine] = await openLines(b);
    const stolen = await admin('POST', `${b.path}/banking/lines/${bLine!.id}/match`, {
      items: [{ kind: 'ledger', lineId: ledgerLine.id }],
    });
    expect(stolen.status).toBe(422);
    const rows = await platform.db.inStore(b.id, (tx) => tx.execute(sql`select id from bank_lines`));
    expect(rows.rows).toHaveLength(1);
  });

  it('shows cash in bank and lines to match on Home, and cash movements as a report', async () => {
    const store = await openStore('bank-figures');
    const paid = await invoice(store, 40000);
    await admin('POST', `${store.path}/invoicing/invoices/${paid.id}/payments`, {
      date: '2026-12-02',
      amount: 40000,
      accountId: store.role('bank'),
    });
    await importText(store, statement('14/12/2026,CAFE,,-12.50,', '15/12/2026,CAFE,,-12.50,'));
    const figures = await admin('GET', `${store.path}/figures?period=30d&ids=banking.cash-in-bank,banking.to-match`);
    const value = (id: string) =>
      (figures.body.figures as { id: string; value: number }[]).find((each) => each.id === id)!.value;
    expect(value('banking.cash-in-bank')).toBe(40000);
    expect(value('banking.to-match')).toBe(2);
    const report = await admin(
      'GET',
      `${store.path}/reports/banking.cash-movements?period=custom&from=2026-12-01&to=2026-12-31&compare=none&group=account`,
    );
    expect(report.status).toBe(200);
    expect(report.body.total.values).toMatchObject({ in: 40000, out: 0, net: 40000, count: 1 });
  });
});
