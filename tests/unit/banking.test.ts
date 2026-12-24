import { describe, expect, it } from 'vitest';
import {
  amountOf,
  dayOf,
  decode,
  fingerprints,
  guessDelimiter,
  guessEncoding,
  guessMapping,
  mappingInput,
  readLines,
  rowsOf,
} from '../../modules/banking/server/csv.js';
import { suggest, type DocumentCandidate, type LedgerCandidate } from '../../modules/banking/server/suggest.js';

describe('reading a CSV file', () => {
  it('splits rows, with quotes, doubled quotes and line breaks inside quotes', () => {
    const text = 'Date,Details,Amount\r\n01/12/2026,"Coffee, beans",-12.50\n02/12/2026,"Say ""hi""\nthere",5\n\n';
    expect(rowsOf(text, ',')).toEqual([
      ['Date', 'Details', 'Amount'],
      ['01/12/2026', 'Coffee, beans', '-12.50'],
      ['02/12/2026', 'Say "hi"\nthere', '5'],
    ]);
  });

  it('finds the delimiter and the encoding', () => {
    expect(guessDelimiter('Date;Details;Amount\n01.12.2026;Rent;-100,00\n')).toBe(';');
    expect(guessDelimiter('Date\tDetails\tAmount\n01/12/2026\tRent\t-100\n')).toBe('\t');
    expect(guessDelimiter('Date,Details,Amount\n01/12/2026,Rent,-100\n')).toBe(',');
    const arabic = new Uint8Array([0xc7, 0xe1, 0xc8, 0xed, 0xc7, 0xe4]); // "البيان" in Windows-1256
    expect(guessEncoding(arabic, true)).toBe('windows-1256');
    expect(decode(arabic, 'windows-1256')).toBe('البيان');
    expect(guessEncoding(new TextEncoder().encode('\ufeffالبيان'), true)).toBe('utf-8');
    expect(decode(new TextEncoder().encode('\ufeffDate'), 'utf-8')).toBe('Date');
  });

  it('reads the days banks write', () => {
    expect(dayOf('31/12/2026', 'dmy')).toBe('2026-12-31');
    expect(dayOf('12/31/2026', 'mdy')).toBe('2026-12-31');
    expect(dayOf('2026-12-31', 'dmy')).toBe('2026-12-31');
    expect(dayOf('31.12.26', 'dmy')).toBe('2026-12-31');
    expect(dayOf('31-Dec-2026', 'dmy')).toBe('2026-12-31');
    expect(dayOf('31 December 2026', 'mdy')).toBe('2026-12-31');
    expect(dayOf('June 3, 2026', 'dmy')).toBe('2026-06-03');
    expect(dayOf('31/12/2026 14:05:00', 'dmy')).toBe('2026-12-31');
    expect(dayOf('2026-12-31T09:00:00Z', 'dmy')).toBe('2026-12-31');
    expect(dayOf('31/02/2026', 'dmy')).toBeNull();
    expect(dayOf('Opening balance', 'dmy')).toBeNull();
    expect(dayOf('', 'dmy')).toBeNull();
  });

  it('reads amounts in the smallest unit, signs and separators included', () => {
    expect(amountOf('1,234.50', '.', 2)).toBe(123450);
    expect(amountOf('-12.5', '.', 2)).toBe(-1250);
    expect(amountOf('(12.00)', '.', 2)).toBe(-1200);
    expect(amountOf('12.00-', '.', 2)).toBe(-1200);
    expect(amountOf('1.234,50', ',', 2)).toBe(123450);
    expect(amountOf('AED 50', '.', 2)).toBe(5000);
    expect(amountOf('50.00 DR', '.', 2)).toBe(-5000);
    expect(amountOf('50.00 CR', '.', 2)).toBe(5000);
    expect(amountOf('1.250', '.', 3)).toBe(1250);
    expect(amountOf('', '.', 2)).toBeNull();
    expect(amountOf('-', '.', 2)).toBeNull();
    expect(amountOf('1.234', '.', 2)).toBeNaN();
    expect(amountOf('abc', '.', 2)).toBeNaN();
  });

  it('reads lines the way the mapping says, oldest first, and names the rows it cannot read', () => {
    const text = [
      'Statement for account ending 4821',
      'Date,Description,Ref,Debit,Credit,Balance',
      '03/12/2026,Card payment Cafe,,12.50,,987.50',
      '02/12/2026,Transfer from Layla INV/2026/0001,FT991,,207.50,1000.00',
      'Total,,,12.50,207.50,',
      '01/12/2026,Fee,,abc,,',
      '01/12/2026,Opening balance,,,,1000.00',
      '01/12/2026,Nothing moved,,0.00,,1000.00',
    ].join('\n');
    const mapping = mappingInput.parse({
      headerRow: 1,
      date: 0,
      description: [1],
      reference: 2,
      moneyOut: 3,
      moneyIn: 4,
      balance: 5,
    });
    const { lines, problems } = readLines(rowsOf(text, ','), mapping, 2);
    expect(lines).toEqual([
      {
        row: 4,
        date: '2026-12-02',
        description: 'Transfer from Layla INV/2026/0001',
        reference: 'FT991',
        amount: 20750,
        balance: 100000,
      },
      { row: 3, date: '2026-12-03', description: 'Card payment Cafe', reference: '', amount: -1250, balance: 98750 },
    ]);
    expect(problems).toEqual([
      { row: 5, message: '"Total" is not a date' },
      { row: 6, message: 'The amount cannot be read' },
      { row: 7, message: 'There is no amount' },
    ]);
  });

  it('puts a row out of place on its day, keeping the order of each day', () => {
    const text = [
      'Date,Description,Amount',
      '02/01/2027,Salary,5000',
      '02/01/2027,Coffee,-12',
      '03/01/2027,Cash,-200',
      '06/12/2026,Late row,300',
    ].join('\n');
    const mapping = mappingInput.parse({ date: 0, description: [1], amount: 2 });
    const { lines } = readLines(rowsOf(text, ','), mapping, 2);
    expect(lines.map((line) => line.description)).toEqual(['Late row', 'Salary', 'Coffee', 'Cash']);
  });

  it('guesses the mapping from the column names and what is in them', () => {
    const text = [
      'Account: 1234',
      'Transaction Date,Value Date,Narration,Cheque No,Withdrawal,Deposit,Balance',
      '28/11/2026,28/11/2026,POS CAFE,,"1,250.00",,"98,750.00"',
      '29/11/2026,29/11/2026,SALARY,,,"5,000.00","103,750.00"',
    ].join('\n');
    const mapping = guessMapping(text, 'utf-8', 'AE');
    expect(mapping).toMatchObject({
      delimiter: ',',
      headerRow: 1,
      date: 0,
      dateOrder: 'dmy',
      description: [2],
      reference: 3,
      amount: null,
      moneyOut: 4,
      moneyIn: 5,
      balance: 6,
      decimal: '.',
    });
    const us = guessMapping('Date,Description,Amount\n12/01/2026,Rent,-100.00\n12/31/2026,Sale,50.00\n', 'utf-8', 'US');
    expect(us).toMatchObject({ headerRow: 0, date: 0, dateOrder: 'mdy', description: [1], amount: 2 });
    const european = guessMapping('Datum;Text;Betrag\n01.12.2026;Miete;-1.200,00\n', 'utf-8', 'DE');
    expect(european).toMatchObject({ delimiter: ';', decimal: ',' });
  });

  it('gives the same line the same fingerprint, and two equal lines in one file two', () => {
    const coffee = { date: '2026-12-01', amount: -1250, description: 'Cafe  ', reference: '' };
    const [a, b] = fingerprints([coffee, coffee]);
    expect(a).not.toBe(b);
    expect(fingerprints([{ ...coffee, description: 'CAFE' }])[0]).toBe(a);
    expect(fingerprints([{ ...coffee, amount: -1251 }])[0]).not.toBe(a);
  });
});

describe('suggestions', () => {
  const layla = { id: 'c1', name: 'Layla Haddad' };
  const invoice = (id: string, number: string, open: number, party = layla): DocumentCandidate => ({
    id,
    kind: 'invoice',
    number,
    reference: '',
    party,
    date: '2026-11-01',
    open,
  });
  const line = (amount: number, description: string, date = '2026-12-02') => ({
    date,
    description,
    reference: '',
    amount,
  });

  it('finds the same money in the books, a few days apart', () => {
    const ledger: LedgerCandidate[] = [
      { id: 'l1', entryId: 'e1', number: 'BNK/2026/0001', date: '2026-12-01', memo: 'Payment', amount: 20750 },
      { id: 'l2', entryId: 'e2', number: 'BNK/2026/0002', date: '2026-12-30', memo: 'Payment', amount: 20750 },
    ];
    const [first, ...rest] = suggest(line(20750, 'Transfer'), ledger, [], []);
    expect(first).toMatchObject({ kind: 'ledger', sure: true, items: [{ kind: 'ledger', lineId: 'l1' }] });
    expect(rest).toEqual([]);
  });

  it('pays the invoice the line names, and is sure when the amount is exact', () => {
    const found = suggest(
      line(20750, 'TRF FROM LAYLA HADDAD INV-2026-0001'),
      [],
      [invoice('d1', 'INV/2026/0001', 20750), invoice('d2', 'INV/2026/0002', 20750)],
      [],
    );
    expect(found[0]).toMatchObject({
      kind: 'documents',
      sure: true,
      items: [{ kind: 'document', documentId: 'd1', amount: 20750 }],
    });
    // Part of an invoice it names: a suggestion, not sure.
    const part = suggest(line(5000, 'INV/2026/0001 part'), [], [invoice('d1', 'INV/2026/0001', 20750)], []);
    expect(part[0]).toMatchObject({ sure: false, items: [{ documentId: 'd1', amount: 5000 }] });
  });

  it('is not sure when two invoices of the same amount could be it', () => {
    const found = suggest(
      line(20750, 'Transfer'),
      [],
      [invoice('d1', 'INV/2026/0001', 20750), invoice('d2', 'INV/2026/0002', 20750)],
      [],
    );
    expect(found.map((each) => each.sure)).toEqual([false, false]);
  });

  it('pays several invoices of one customer with one line', () => {
    const found = suggest(
      line(30000, 'Layla Haddad payment INV/2026/0001 INV/2026/0003'),
      [],
      [
        invoice('d1', 'INV/2026/0001', 10000),
        invoice('d2', 'INV/2026/0002', 5000),
        invoice('d3', 'INV/2026/0003', 20000),
      ],
      [],
    );
    expect(found[0]).toMatchObject({
      kind: 'documents',
      sure: true,
      items: [
        { documentId: 'd1', amount: 10000 },
        { documentId: 'd3', amount: 20000 },
      ],
    });
    const all = suggest(
      line(35000, 'Layla Haddad'),
      [],
      [
        invoice('d1', 'INV/2026/0001', 10000),
        invoice('d2', 'INV/2026/0002', 5000),
        invoice('d3', 'INV/2026/0003', 20000),
      ],
      [],
    );
    expect(all[0]).toMatchObject({ kind: 'documents', sure: false });
    expect(all[0]!.items).toHaveLength(3);
  });

  it('never pays a bill with money in', () => {
    const bill: DocumentCandidate = { ...invoice('b1', 'BILL/2026/0001', 20750), kind: 'bill' };
    expect(suggest(line(20750, 'BILL/2026/0001'), [], [bill], [])).toEqual([]);
    expect(suggest(line(-20750, 'BILL/2026/0001'), [], [bill], [])[0]).toMatchObject({ sure: true });
  });

  it('uses the first rule whose words and direction fit', () => {
    const rule = (id: string, contains: string, direction: 'in' | 'out' | 'both') => ({
      id,
      contains,
      direction,
      account: { id: `a-${id}`, code: '6100', name: { en: 'Utilities' } },
      memo: 'Electricity',
    });
    const found = suggest(
      line(-45000, 'DEWA BILL PAYMENT'),
      [],
      [],
      [rule('r1', 'dewa', 'in'), rule('r2', 'DEWA', 'out')],
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: 'rule',
      sure: true,
      items: [{ kind: 'account', accountId: 'a-r2', amount: -45000, memo: 'Electricity' }],
    });
  });
});
