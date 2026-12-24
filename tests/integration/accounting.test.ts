import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;

const STORE = {
  name: 'Ledger',
  currency: 'AED',
  languages: ['en', 'ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};

interface Account {
  id: string;
  code: string;
  name: Record<string, string>;
  type: string;
  role: string | null;
  debit: number;
  credit: number;
  used: boolean;
  archived: boolean;
}
interface Journal {
  id: string;
  code: string;
  role: string | null;
}

/** A store with the Accounting app on, and its accounts by code and journals by code. */
async function openStore(slug: string, country: string, currency = 'AED') {
  const made = await admin('POST', '/stores', { ...STORE, slug, country, currency });
  expect(made.status).toBe(201);
  const store = `/stores/${made.body.id}`;
  expect((await admin('PUT', `${store}/apps/accounting`, { enabled: true })).status).toBeLessThan(300);
  return { id: made.body.id as string, path: store, ...(await chartOf(store)) };
}

async function chartOf(store: string) {
  const accounts = (await admin('GET', `${store}/accounting/accounts`)).body as Account[];
  const journals = (await admin('GET', `${store}/accounting/journals`)).body as Journal[];
  return {
    account: (code: string) => accounts.find((each) => each.code === code)!.id,
    journal: (code: string) => journals.find((each) => each.code === code)!.id,
    accounts,
    journals,
  };
}

type Store = Awaited<ReturnType<typeof openStore>>;
const line = (accountId: string, debit: number, credit = 0, description = '') => ({
  accountId,
  debit,
  credit,
  description,
});

/** Writes a draft and posts it. */
async function postEntry(store: Store, date: string, lines: ReturnType<typeof line>[], journal = 'GEN') {
  const draft = await admin('POST', `${store.path}/accounting/entries`, {
    journalId: store.journal(journal),
    date,
    memo: 'Test',
    lines,
  });
  expect(draft.status).toBe(201);
  const posted = await admin('POST', `${store.path}/accounting/entries/${draft.body.id}/post`);
  expect(posted.status).toBe(200);
  return posted.body;
}

async function addPerson(store: Store, email: string, role: 'Manager' | 'Viewer') {
  const roles = (await admin('GET', `${store.path}/roles`)).body as { id: string; name: string }[];
  const added = await admin('POST', `${store.path}/members`, {
    name: email.split('@')[0],
    email,
    roleId: roles.find((each) => each.name === role)!.id,
  });
  expect(added.status).toBe(201);
  return platform.as(email);
}

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
});
afterAll(() => platform?.stop());

describe('the chart of accounts', () => {
  it('starts from the country’s chart, differing only in tax accounts', async () => {
    const uae = await openStore('ledger-ae', 'AE');
    const india = await openStore('ledger-in', 'IN', 'INR');
    const kuwait = await openStore('ledger-kw', 'KW', 'KWD');
    const elsewhere = await openStore('ledger-gb', 'GB', 'GBP');
    const taxNames = (store: Store) =>
      store.accounts.filter((each) => each.type === 'tax').map((each) => each.name['en']);
    expect(taxNames(uae)).toEqual(['Output VAT', 'Input VAT']);
    expect(taxNames(india)).toEqual([
      'Output CGST',
      'Output SGST',
      'Output IGST',
      'Input CGST',
      'Input SGST',
      'Input IGST',
    ]);
    expect(taxNames(kuwait)).toEqual([]);
    expect(taxNames(elsewhere)).toEqual(['Sales tax collected', 'Sales tax paid']);
    const others = (store: Store) => store.accounts.filter((each) => each.type !== 'tax').map((each) => each.code);
    expect(others(india)).toEqual(others(uae));
    expect(uae.journals.map((each) => each.code)).toEqual(['SAL', 'PUR', 'BNK', 'CSH', 'GEN']);
    expect((await admin('GET', `${uae.path}/accounting/books`)).body).toMatchObject({
      chart: 'vat',
      yearStarts: 1,
      lockedThrough: null,
      nextClose: null,
    });
  });

  it('keeps what staff changed when the app is switched off and on again', async () => {
    const store = await openStore('ledger-again', 'AE');
    const rent = store.account('6100');
    const renamed = await admin('PATCH', `${store.path}/accounting/accounts/${rent}`, {
      name: { en: 'Shop rent', ar: 'إيجار المحل' },
    });
    expect(renamed.status).toBe(200);
    const added = await admin('POST', `${store.path}/accounting/accounts`, {
      code: '6150',
      name: { en: 'Warehouse rent' },
      type: 'expense',
    });
    expect(added.status).toBe(201);
    expect((await admin('PUT', `${store.path}/apps/accounting`, { enabled: false })).status).toBeLessThan(300);
    expect((await admin('GET', `${store.path}/accounting/accounts`)).status).toBe(403);
    expect((await admin('PUT', `${store.path}/apps/accounting`, { enabled: true })).status).toBeLessThan(300);
    const again = await chartOf(store.path);
    expect(again.accounts).toHaveLength(store.accounts.length + 1);
    expect(again.accounts.find((each) => each.id === rent)!.name).toEqual({ en: 'Shop rent', ar: 'إيجار المحل' });
  });

  it('refuses a code twice, and keeps what the books rely on', async () => {
    const store = await openStore('ledger-rules', 'AE');
    const taken = await admin('POST', `${store.path}/accounting/accounts`, {
      code: '1000',
      name: { en: 'x' },
      type: 'expense',
    });
    expect(taken.body.error.fields).toHaveProperty('code');
    const retained = store.accounts.find((each) => each.role === 'retained_earnings')!;
    const archive = await admin('PATCH', `${store.path}/accounting/accounts/${retained.id}`, { archived: true });
    expect(archive.body.error.fields).toHaveProperty('archived');
    expect((await admin('DELETE', `${store.path}/accounting/accounts/${retained.id}`)).status).toBe(409);
    await postEntry(store, '2026-03-01', [line(store.account('1010'), 5000), line(store.account('3000'), 0, 5000)]);
    const bank = store.account('1010');
    expect((await admin('DELETE', `${store.path}/accounting/accounts/${bank}`)).status).toBe(409);
    const withBalance = await admin('PATCH', `${store.path}/accounting/accounts/${bank}`, { archived: true });
    expect(withBalance.body.error.fields.archived).toContain('balance');
    const retype = await admin('PATCH', `${store.path}/accounting/accounts/${bank}`, { type: 'expense' });
    expect(retype.body.error.fields).toHaveProperty('type');
    const unused = store.account('6600');
    expect((await admin('DELETE', `${store.path}/accounting/accounts/${unused}`)).status).toBeLessThan(300);
    const general = await admin('PATCH', `${store.path}/accounting/journals/${store.journal('GEN')}`, {
      code: 'GJ',
    });
    expect(general.status, JSON.stringify(general.body)).toBe(422);
    expect(general.body.error.fields).toHaveProperty('code');
  });
});

describe('journal entries', () => {
  let store: Store;
  beforeAll(async () => {
    store = await openStore('ledger-entries', 'AE');
  });

  it('numbers posted entries per journal and year, with no gaps', async () => {
    const lines = [line(store.account('1010'), 10_000), line(store.account('3000'), 0, 10_000)];
    const first = await postEntry(store, '2026-01-05', lines);
    const draft = await admin('POST', `${store.path}/accounting/entries`, {
      journalId: store.journal('GEN'),
      date: '2026-01-06',
      lines,
    });
    expect(draft.body).toMatchObject({ status: 'draft', number: null, total: 10_000 });
    const second = await postEntry(store, '2026-01-07', lines);
    const lastYear = await postEntry(store, '2025-12-31', lines);
    const bank = await postEntry(store, '2026-01-08', lines, 'BNK');
    expect([first.number, second.number, lastYear.number, bank.number]).toEqual([
      'GEN/2026/0001',
      'GEN/2026/0002',
      'GEN/2025/0001',
      'BNK/2026/0001',
    ]);
    // A deleted draft never had a number, so none is missing.
    expect((await admin('DELETE', `${store.path}/accounting/entries/${draft.body.id}`)).status).toBeLessThan(300);
    expect((await postEntry(store, '2026-01-09', lines)).number).toBe('GEN/2026/0003');
  });

  it('posts only an entry whose debits and credits are equal', async () => {
    const draft = await admin('POST', `${store.path}/accounting/entries`, {
      journalId: store.journal('GEN'),
      date: '2026-02-01',
      lines: [line(store.account('1010'), 10_000), line(store.account('3000'), 0, 9_999)],
    });
    expect(draft.status).toBe(201);
    const refused = await admin('POST', `${store.path}/accounting/entries/${draft.body.id}/post`);
    expect(refused.status).toBe(422);
    expect(refused.body.error.fields.lines).toContain('equal');
    const one = await admin('PATCH', `${store.path}/accounting/entries/${draft.body.id}`, {
      lines: [line(store.account('1010'), 10_000)],
    });
    expect(one.status).toBe(200);
    expect(
      (await admin('POST', `${store.path}/accounting/entries/${draft.body.id}/post`)).body.error.fields.lines,
    ).toContain('two lines');
    const both = await admin('PATCH', `${store.path}/accounting/entries/${draft.body.id}`, {
      lines: [line(store.account('1010'), 5, 5), line(store.account('3000'), 0, 0)],
    });
    expect(both.body.error.fields).toMatchObject({
      'lines.0.credit': expect.any(String),
      'lines.1.debit': expect.any(String),
    });
  });

  it('never changes a posted entry: it is reversed instead, once', async () => {
    const entry = await postEntry(store, '2026-02-02', [
      line(store.account('6100'), 7_500, 0, 'February rent'),
      line(store.account('1010'), 0, 7_500),
    ]);
    expect((await admin('PATCH', `${store.path}/accounting/entries/${entry.id}`, { memo: 'x' })).status).toBe(409);
    expect((await admin('DELETE', `${store.path}/accounting/entries/${entry.id}`)).status).toBe(409);
    const reversed = await admin('POST', `${store.path}/accounting/entries/${entry.id}/reverse`, {
      date: '2026-02-03',
    });
    expect(reversed.status).toBe(201);
    expect(reversed.body).toMatchObject({
      kind: 'reversal',
      status: 'posted',
      reverses: { id: entry.id, number: entry.number },
      memo: `Reverses ${entry.number}`,
    });
    expect(reversed.body.lines.map((each: { debit: number; credit: number }) => [each.debit, each.credit])).toEqual([
      [0, 7_500],
      [7_500, 0],
    ]);
    const original = (await admin('GET', `${store.path}/accounting/entries/${entry.id}`)).body;
    expect(original.reversedBy).toEqual({ id: reversed.body.id, number: reversed.body.number });
    expect((await admin('POST', `${store.path}/accounting/entries/${entry.id}/reverse`, {})).status).toBe(409);
    expect((await admin('POST', `${store.path}/accounting/entries/${reversed.body.id}/reverse`, {})).status).toBe(409);
    const rent = (await chartOf(store.path)).accounts.find((each) => each.code === '6100')!;
    expect(rent.debit - rent.credit).toBe(0);
  });

  it('refuses in the database what the service would refuse', async () => {
    const entry = await postEntry(store, '2026-02-04', [
      line(store.account('1010'), 100),
      line(store.account('3000'), 0, 100),
    ]);
    const inStore = (statement: string) => platform.db.inStore(store.id, (tx) => tx.execute(sql.raw(statement)));
    await expect(inStore(`update journal_entries set memo = 'x' where id = '${entry.id}'`)).rejects.toThrow();
    await expect(inStore(`delete from journal_entries where id = '${entry.id}'`)).rejects.toThrow();
    await expect(inStore(`update journal_lines set debit = 200 where entry_id = '${entry.id}'`)).rejects.toThrow();
    const draft = await admin('POST', `${store.path}/accounting/entries`, {
      journalId: store.journal('GEN'),
      date: '2026-02-05',
      lines: [line(store.account('1010'), 100), line(store.account('3000'), 0, 99)],
    });
    await expect(
      inStore(
        `update journal_entries set status = 'posted', number = 'GEN/2026/9999', posted_at = now() where id = '${draft.body.id}'`,
      ),
    ).rejects.toThrow();
  });

  it('lists entries by date with search, and keeps them to the store', async () => {
    const page = (await admin('GET', `${store.path}/accounting/entries?limit=2`)).body;
    expect(page.items).toHaveLength(2);
    expect(page.items[0].date >= page.items[1].date).toBe(true);
    const next = (await admin('GET', `${store.path}/accounting/entries?limit=2&after=${page.nextCursor}`)).body;
    expect(next.items[0].date <= page.items[1].date).toBe(true);
    expect(next.items.map((each: { id: string }) => each.id)).not.toContain(page.items[1].id);
    const found = (await admin('GET', `${store.path}/accounting/entries?search=GEN/2025`)).body.items;
    expect(found.map((each: { number: string }) => each.number)).toEqual(['GEN/2025/0001']);

    const other = await openStore('ledger-other', 'AE');
    const entry = page.items[0];
    expect((await admin('GET', `${other.path}/accounting/entries/${entry.id}`)).status).toBe(404);
    expect((await admin('POST', `${other.path}/accounting/entries/${entry.id}/reverse`, {})).status).toBe(404);
    const borrowed = await admin('POST', `${other.path}/accounting/entries`, {
      journalId: other.journal('GEN'),
      date: '2026-02-01',
      lines: [line(store.account('1010'), 100), line(other.account('3000'), 0, 100)],
    });
    expect(borrowed.body.error.fields).toHaveProperty(['lines.0.accountId']);
    const theirJournal = await admin('POST', `${other.path}/accounting/entries`, {
      journalId: store.journal('GEN'),
      date: '2026-02-01',
      lines: [line(other.account('1010'), 100), line(other.account('3000'), 0, 100)],
    });
    expect(theirJournal.body.error.fields).toHaveProperty('journalId');
    expect((await admin('GET', `${other.path}/accounting/entries`)).body.items).toEqual([]);
  });

  it('lets a manager post but not change the chart or close, and a viewer only read', async () => {
    const manager = await addPerson(store, 'ledger-manager@example.com', 'Manager');
    const viewer = await addPerson(store, 'ledger-viewer@example.com', 'Viewer');
    const entry = {
      journalId: store.journal('GEN'),
      date: '2026-03-01',
      lines: [line(store.account('1010'), 100), line(store.account('3000'), 0, 100)],
    };
    const drafted = await manager('POST', `${store.path}/accounting/entries`, entry);
    expect(drafted.status).toBe(201);
    expect((await manager('POST', `${store.path}/accounting/entries/${drafted.body.id}/post`)).status).toBe(200);
    const account = { code: '9999', name: { en: 'x' }, type: 'expense' };
    expect((await manager('POST', `${store.path}/accounting/accounts`, account)).status).toBe(403);
    expect((await manager('POST', `${store.path}/accounting/books/lock`, { through: '2026-01-01' })).status).toBe(403);
    expect((await viewer('GET', `${store.path}/accounting/entries`)).status).toBe(200);
    expect((await viewer('POST', `${store.path}/accounting/entries`, entry)).status).toBe(403);
  });
});

describe('periods and closing', () => {
  let store: Store;
  beforeAll(async () => {
    store = await openStore('ledger-close', 'SA', 'SAR');
  });

  it('closes a year into retained earnings and locks it', async () => {
    const sales = store.account('4000');
    const rent = store.account('6100');
    const bank = store.account('1010');
    await postEntry(store, '2025-03-10', [line(bank, 120_000), line(sales, 0, 120_000)]);
    await postEntry(store, '2025-06-30', [line(rent, 45_000), line(bank, 0, 45_000)]);
    await postEntry(store, '2026-01-10', [line(bank, 9_000), line(sales, 0, 9_000)]);
    const draft = await admin('POST', `${store.path}/accounting/entries`, {
      journalId: store.journal('GEN'),
      date: '2025-12-01',
      lines: [line(rent, 1)],
    });
    const books = (await admin('GET', `${store.path}/accounting/books`)).body;
    expect(books.nextClose).toEqual({ starts: '2025-01-01', ends: '2025-12-31', ended: true, drafts: 1 });
    expect((await admin('POST', `${store.path}/accounting/books/close`, { yearEnds: '2026-12-31' })).status).toBe(422);
    const blocked = await admin('POST', `${store.path}/accounting/books/close`, { yearEnds: '2025-12-31' });
    expect(blocked.status).toBe(409);
    await admin('DELETE', `${store.path}/accounting/entries/${draft.body.id}`);

    const closed = await admin('POST', `${store.path}/accounting/books/close`, { yearEnds: '2025-12-31' });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({
      lockedThrough: '2025-12-31',
      nextClose: { starts: '2026-01-01', ends: '2026-12-31' },
    });
    expect(closed.body.closings[0]).toMatchObject({ yearEnds: '2025-12-31', entry: { number: 'GEN/2025/0003' } });
    const after = await chartOf(store.path);
    const balance = (code: string) => {
      const found = after.accounts.find((each) => each.code === code)!;
      return found.debit - found.credit;
    };
    // The 2026 sale is still in Sales; 2025's profit of 750.00 is in retained earnings.
    expect(balance('4000')).toBe(-9_000);
    expect(balance('6100')).toBe(0);
    expect(balance('3200')).toBe(-75_000);
    expect((await admin('POST', `${store.path}/accounting/books/close`, { yearEnds: '2025-12-31' })).status).toBe(422);
    expect(
      (await admin('PATCH', `${store.path}/accounting/books`, { yearStarts: 4 })).body.error.fields,
    ).toHaveProperty('yearStarts');
    const late = await admin('POST', `${store.path}/accounting/entries`, {
      journalId: store.journal('GEN'),
      date: '2025-12-31',
      lines: [line(rent, 1), line(bank, 0, 1)],
    });
    expect(late.body.error.fields).toHaveProperty('date');
  });

  it('moves the lock date only forward, and never past today', async () => {
    expect((await admin('POST', `${store.path}/accounting/books/lock`, { through: '2025-06-30' })).status).toBe(422);
    expect((await admin('POST', `${store.path}/accounting/books/lock`, { through: '2999-01-01' })).status).toBe(422);
    const locked = await admin('POST', `${store.path}/accounting/books/lock`, { through: '2026-01-31' });
    expect(locked.body.lockedThrough).toBe('2026-01-31');
    const entries = (await admin('GET', `${store.path}/accounting/entries?search=GEN/2026`)).body.items;
    const reversed = await admin('POST', `${store.path}/accounting/entries/${entries[0].id}/reverse`, {
      date: '2026-01-15',
    });
    expect(reversed.body.error.fields).toHaveProperty('date');
    const activity = (await admin('GET', `${store.path}/activity`)).body.items.map(
      (item: { action: string }) => item.action,
    );
    expect(activity).toEqual(expect.arrayContaining(['entry.posted', 'year.closed', 'books.locked']));
  });

  it('starts the financial year in the month the store chooses', async () => {
    const april = await openStore('ledger-april', 'IN', 'INR');
    const changed = await admin('PATCH', `${april.path}/accounting/books`, { yearStarts: 4 });
    expect(changed.body).toMatchObject({ yearStarts: 4 });
    await postEntry(april, '2025-02-10', [line(april.account('1010'), 100), line(april.account('4000'), 0, 100)]);
    const books = (await admin('GET', `${april.path}/accounting/books`)).body;
    expect(books.nextClose).toMatchObject({ starts: '2024-04-01', ends: '2025-03-31' });
  });
});

describe('reports', () => {
  it('gives a trial balance by account code that balances, and each account’s ledger', async () => {
    const store = await openStore('ledger-reports', 'AE');
    const bank = store.account('1010');
    await postEntry(store, '2026-04-01', [line(bank, 50_000), line(store.account('3000'), 0, 50_000)]);
    await postEntry(store, '2026-05-02', [line(store.account('6300'), 2_000), line(bank, 0, 2_000)]);
    const range = 'period=custom&from=2026-05-01&to=2026-05-31&compare=none';
    const trial = (await admin('GET', `${store.path}/reports/accounting.trial-balance?${range}`)).body;
    expect(trial.rows.map((row: { name: { en: string } }) => row.name.en)).toEqual([
      '1010 Bank',
      '3000 Owner’s capital',
      '6300 Marketing and advertising',
    ]);
    expect(trial.rows[0].values).toEqual({ opening: 50_000, debit: 0, credit: 2_000, closing: 48_000 });
    expect(trial.total.values).toEqual({ opening: 0, debit: 2_000, credit: 2_000, closing: 0 });
    const ledger = (
      await admin(
        'GET',
        `${store.path}/reports/accounting.general-ledger?period=custom&from=2026-01-01&to=2026-12-31&compare=none&group=month&filter=accounting.account:${bank}`,
      )
    ).body;
    const months = Object.fromEntries(
      ledger.rows.map((row: { key: string; values: { net: number } }) => [row.key, row.values.net]),
    );
    expect(months).toMatchObject({ '2026-04': 50_000, '2026-05': -2_000, '2026-06': 0 });
    const records = (
      await admin(
        'GET',
        `${store.path}/reports/accounting.general-ledger/records?period=custom&from=2026-01-01&to=2026-12-31&group=account&key=${bank}`,
      )
    ).body;
    expect(records.items.map((item: { values: { date: string } }) => item.values.date)).toEqual([
      '2026-05-02',
      '2026-04-01',
    ]);
    expect(records.items[0].link).toMatch(/^\/journal-entries\//);
  });
});
