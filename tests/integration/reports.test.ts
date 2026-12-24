import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { samples } from '../pictures.js';
import { writeOrders } from './orders.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let store: string;
let other: string;

const STORE = {
  slug: 'reports',
  name: 'Reports store',
  country: 'AE',
  currency: 'AED',
  languages: ['en', 'ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};
const day = 24 * 60 * 60 * 1000;

interface Row {
  key: string;
  name?: { en: string };
  values: Record<string, number | null>;
  earlier: Record<string, number | null> | null;
}

/** The sheet of an Excel file, read from the zip's local headers. */
function sheetOf(file: Buffer): string {
  let at = 0;
  while (file.readUInt32LE(at) === 0x04034b50) {
    const size = file.readUInt32LE(at + 18);
    const nameLength = file.readUInt16LE(at + 26);
    const start = at + 30 + nameLength + file.readUInt16LE(at + 28);
    if (file.subarray(at + 30, at + 30 + nameLength).toString('utf8') === 'xl/worksheets/sheet1.xml') {
      return inflateRawSync(file.subarray(start, start + size)).toString('utf8');
    }
    at = start + size;
  }
  throw new Error('No sheet in the file');
}

/** Reads a file the way the dashboard does: through fetch, as bytes. */
async function download(path: string) {
  const response = await fetch(`${platform.base}/v1${path}`, {
    headers: { authorization: `Bearer ${await platform.token(ADMIN.email)}` },
  });
  return { response, bytes: Buffer.from(await response.arrayBuffer()) };
}

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  store = `/stores/${(await admin('POST', '/stores', STORE)).body.id}`;
  other = `/stores/${(await admin('POST', '/stores', { ...STORE, slug: 'reports-other' })).body.id}`;
  const now = Date.now();
  // Lines take turns: Tray, Mug, Tray, Mug.
  await writeOrders(platform, store.slice(8), [
    { at: new Date(now - 1 * day), total: 10000 },
    { at: new Date(now - 2 * day), total: 5000, country: 'SA', payment: 'cash_on_delivery' },
    { at: new Date(now - 3 * day), total: 99900, status: 'cancelled' },
    { at: new Date(now - 4 * day), total: 2500, status: 'new' },
    { at: new Date(now - 9 * day), total: 4000 },
  ]);
  await writeOrders(platform, other.slice(8), [{ at: new Date(now - 1 * day), total: 777700 }]);
});
afterAll(() => platform?.stop());

describe('reports', () => {
  it('lists the reports the person may read', async () => {
    const { body } = await admin('GET', `${store}/reports`);
    expect(body.map((each: { id: string }) => each.id)).toEqual(['customers.new', 'sales.sales']);
    expect(body[1].groups.map((group: { id: string }) => group.id)).toContain('product');
  });

  it('gives a row for every day, with what happened beside the period before, adding up to the total', async () => {
    const { status, body } = await admin('GET', `${store}/reports/sales.sales?period=7d`);
    expect(status).toBe(200);
    expect(body.group).toMatchObject({ id: 'day', time: 'day' });
    expect(body.rows).toHaveLength(7);
    const sum = (key: string) => body.rows.reduce((all: number, row: Row) => all + (row.values[key] ?? 0), 0);
    expect(sum('sales')).toBe(17500);
    expect(sum('orders')).toBe(3);
    expect(body.total.values).toEqual({ sales: 17500, orders: 3, average: 5833, items: 3 });
    expect(body.total.earlier).toMatchObject({ sales: 4000, orders: 1 });
    // The same numbers as the figures.
    const figures = (await admin('GET', `${store}/figures?period=7d&ids=sales.sales,sales.orders,sales.average`)).body;
    expect(figures.figures.map((figure: { value: number }) => figure.value)).toEqual([17500, 3, 5833]);
    // A day with nothing has no average.
    expect(body.rows.some((row: Row) => row.values['orders'] === 0 && row.values['average'] === null)).toBe(true);
  });

  it('groups by product, country, payment, status and customer, biggest first, with names', async () => {
    const group = async (by: string) =>
      (await admin('GET', `${store}/reports/sales.sales?period=7d&group=${by}`)).body.rows.map((row: Row) => [
        row.name?.en ?? row.key,
        row.values['sales'],
      ]);
    expect(await group('product')).toEqual([
      ['Tray', 10000],
      ['Mug', 7500],
    ]);
    expect(await group('country')).toEqual([
      ['United Arab Emirates', 12500],
      ['Saudi Arabia', 5000],
    ]);
    expect(await group('payment')).toEqual([
      ['Card', 12500],
      ['Cash on delivery', 5000],
    ]);
    expect(await group('status')).toEqual([
      ['Confirmed', 15000],
      ['New', 2500],
    ]);
    expect((await group('customer')).map((row: unknown[]) => row[0])).toEqual(['Buyer 0', 'Buyer 1', 'Buyer 3']);
    expect((await admin('GET', `${store}/reports/sales.sales?group=nope`)).status).toBe(422);
  });

  it('lists the records behind a row, adding up to its number, a page at a time', async () => {
    const report = (await admin('GET', `${store}/reports/sales.sales?period=7d&group=country`)).body;
    const uae = report.rows.find((row: Row) => row.key === 'AE');
    const first = await admin('GET', `${store}/reports/sales.sales/records?period=7d&group=country&key=AE&limit=1`);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.items[0]).toMatchObject({ link: expect.stringMatching(/^\/orders\//) });
    const second = await admin(
      'GET',
      `${store}/reports/sales.sales/records?period=7d&group=country&key=AE&limit=1&after=${encodeURIComponent(first.body.nextCursor)}`,
    );
    expect(second.body.nextCursor).toBeNull();
    const counted = [...first.body.items, ...second.body.items].reduce(
      (all: number, item: { values: { counted: number } }) => all + item.values.counted,
      0,
    );
    expect(counted).toBe(uae.values.sales);
    // A product's row counts only what the product sold for.
    const products = (await admin('GET', `${store}/reports/sales.sales?period=7d&group=product`)).body.rows;
    const mug = products.find((row: Row) => row.name?.en === 'Mug');
    const lines = await admin('GET', `${store}/reports/sales.sales/records?period=7d&group=product&key=${mug.key}`);
    expect(lines.body.items.map((item: { values: { counted: number } }) => item.values.counted)).toEqual([5000, 2500]);
    expect((await admin('GET', `${store}/reports/sales.sales/records?after=nope`)).status).toBe(422);
  });

  it('narrows by the filters it takes', async () => {
    const { body } = await admin(
      'GET',
      `${store}/reports/sales.sales?period=7d&group=product&filter=customers.country:SA`,
    );
    expect(body.total.values['sales']).toBe(5000);
    expect(body.rows.map((row: Row) => row.name?.en)).toEqual(['Mug']);
  });

  it('never shows one store’s report or records in another', async () => {
    const theirs = (await admin('GET', `${other}/reports/sales.sales?period=7d`)).body;
    expect(theirs.total.values['sales']).toBe(777700);
    const records = (await admin('GET', `${other}/reports/sales.sales/records?period=7d`)).body;
    expect(records.items).toHaveLength(1);
    const role = await admin('POST', `${other}/roles`, { name: 'Report reader', permissions: ['orders.view'] });
    await admin('POST', `${other}/members`, { name: 'Rana', email: 'rana@example.com', roleId: role.body.id });
    const rana = platform.as('rana@example.com');
    expect((await rana('GET', `${store}/reports/sales.sales`)).status).toBe(404);
    expect((await rana('GET', `${store}/reports/sales.sales/records`)).status).toBe(404);
  });

  it('shows a report only with its permission and while its app is on', async () => {
    const rana = platform.as('rana@example.com');
    expect((await rana('GET', `${other}/reports`)).body.map((each: { id: string }) => each.id)).toEqual([
      'sales.sales',
    ]);
    expect((await rana('GET', `${other}/reports/customers.new`)).status).toBe(404);
    await admin('PUT', `${other}/apps/sales`, { enabled: false });
    expect((await admin('GET', `${other}/reports/sales.sales`)).status).toBe(404);
    await admin('PUT', `${other}/apps/sales`, { enabled: true });
  });

  it('counts new customers by country', async () => {
    const { body } = await admin('GET', `${store}/reports/customers.new?period=7d&group=country`);
    expect(body.rows.map((row: Row) => [row.key, row.values['customers']])).toEqual([
      ['AE', 3],
      ['SA', 1],
    ]);
    const records = await admin('GET', `${store}/reports/customers.new/records?period=7d&group=country&key=SA`);
    expect(records.body.items.map((item: { values: { name: string } }) => item.values.name)).toEqual(['Buyer 1']);
  });
});

describe('exports', () => {
  it('gives the report as a CSV, in the language asked, and keeps it in Activity', async () => {
    const { response, bytes } = await download(
      `${store}/reports/sales.sales/export?format=csv&period=7d&group=country&language=ar`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="sales\.sales-country-.*\.csv"$/,
    );
    const lines = bytes.toString('utf8').slice(1).trim().split('\r\n');
    expect(lines[0]!.split(',')[0]).toBe('البلد');
    expect(lines[1]).toMatch(/^الإمارات العربية المتحدة,125\.00,/);
    expect(lines.at(-1)).toMatch(/^المجموع,175\.00,/);
    const activity = (await admin('GET', `${store}/activity`)).body.items;
    expect(activity[0]).toMatchObject({ action: 'report.exported', subject: 'Sales' });
  });

  it('gives the report as a PDF with the store’s logo, and keeps it in Activity', async () => {
    const picture = await fetch(`${platform.base}/v1${store}/pictures?name=logo.png`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', authorization: `Bearer ${await platform.token(ADMIN.email)}` },
      body: new Uint8Array(await samples.photo()),
    });
    expect(picture.status).toBe(201);
    const { id } = (await picture.json()) as { id: string };
    expect((await admin('PATCH', store, { logoPictureId: id })).status).toBe(200);
    const { response, bytes } = await download(
      `${store}/reports/sales.sales/export?format=pdf&period=7d&group=country&language=ar`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="sales\.sales-country-.*\.pdf"$/,
    );
    const pdf = bytes.toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('NotoSansArabic');
    expect(pdf).toContain('/Subtype /Image');
    const activity = (await admin('GET', `${store}/activity`)).body.items;
    expect(activity[0]).toMatchObject({ action: 'report.exported', subject: 'Sales' });
    await admin('PATCH', store, { logoPictureId: null });
  });

  it('holds only the numbers asked for', async () => {
    const { bytes } = await download(
      `${store}/reports/sales.sales/export?format=csv&period=7d&group=status&show=orders`,
    );
    expect(bytes.toString('utf8').slice(1).split('\r\n')[0]).toBe('Status,Orders,Orders (before),Orders (change)');
    const { response } = await download(`${store}/reports/sales.sales/export?format=csv&show=nope`);
    expect(response.status).toBe(422);
  });

  it('gives the records behind a row as an Excel file', async () => {
    const { response, bytes } = await download(
      `${store}/reports/sales.sales/records/export?format=xlsx&period=7d&group=country&key=SA`,
    );
    expect(response.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const sheet = sheetOf(bytes);
    expect(sheet).toContain('Buyer 1');
    expect(sheet).toContain('<v>50</v>');
  });
});
