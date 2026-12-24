import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Connectors,
  dateIn,
  Figures,
  ReportSender,
  Reports,
  shift,
  startOf,
  type OutgoingMessage,
} from '@commerce/core';
import { writeOrders } from './orders.js';
import { ADMIN, startPlatform, type Platform } from './platform.js';

let platform: Platform;
let admin: ReturnType<Platform['as']>;
let store: string;
let other: string;
const people: Record<string, string> = {};
let packer: string;

/** What the store's message service was given; `fail` makes the next sends on a channel throw. */
const sent: OutgoingMessage[] = [];
const fail = { whatsapp: 0, email: 0 };
const service = {
  id: 'fake-messages',
  channels: ['email', 'whatsapp'] as const,
  files: true,
  send: async (message: OutgoingMessage) => {
    if (fail[message.channel as 'email']-- > 0) throw new Error('The service is away');
    sent.push(message);
    return { id: `m${sent.length}` };
  },
};
let sender: ReportSender;
let second: ReportSender;

const STORE = {
  slug: 'schedules',
  name: 'Schedules store',
  country: 'AE',
  currency: 'AED',
  languages: ['en', 'ar'],
  brand: { logoUrl: null, color: '#222222', tagline: {} },
};
const DAILY = {
  reportId: 'sales.sales',
  name: 'Daily sales',
  view: { group: 'country', show: [], filters: {} },
  every: 'day',
  time: '08:00',
  channels: ['email', 'whatsapp'],
  language: 'en',
};
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

async function addPerson(storeId: string, name: string, roleId: string) {
  const email = `${name.toLowerCase()}@example.com`;
  await admin('POST', `${storeId}/members`, { name, email, roleId });
  const members = (await admin('GET', `${storeId}/members`)).body as { userId: string; email: string }[];
  return members.find((member) => member.email === email)!.userId;
}

beforeAll(async () => {
  platform = await startPlatform();
  admin = platform.as(ADMIN.email);
  store = `/stores/${(await admin('POST', '/stores', STORE)).body.id}`;
  other = `/stores/${(await admin('POST', '/stores', { ...STORE, slug: 'schedules-other' })).body.id}`;
  const roles = (await admin('GET', `${store}/roles`)).body as { id: string; name: string }[];
  const role = (name: string) => roles.find((each) => each.name === name)!.id;
  packer = (await admin('POST', `${store}/roles`, { name: 'Packer', permissions: ['customers.view'] })).body.id;
  people['admin'] = ((await admin('GET', `${store}/members`)).body as { userId: string; email: string }[]).find(
    (member) => member.email === ADMIN.email,
  )!.userId;
  people['rana'] = await addPerson(store, 'Rana', role('Viewer'));
  people['omar'] = await addPerson(store, 'Omar', packer);
  people['mona'] = await addPerson(store, 'Mona', role('Manager'));
  // Yesterday and the day before, on the store's clock: what a daily send is about, and what it is set beside.
  const today = dateIn(new Date(), 'Asia/Dubai');
  const noon = (back: number) =>
    new Date(startOf(shift(today, { days: -back }), 'Asia/Dubai').getTime() + 12 * 3600_000);
  await writeOrders(platform, store.slice(8), [
    { at: noon(1), total: 10000 },
    { at: noon(1), total: 5000, country: 'SA' },
    { at: noon(2), total: 4000 },
  ]);
  const tools = {
    db: platform.db,
    everyStore: platform.everyStore,
    modules: platform.modules,
    figures: platform.app.get(Figures),
    reports: platform.app.get(Reports),
    connectors: {
      use: (async () => [service]) as unknown as Connectors['use'],
    },
    dashboardUrl: 'https://dash.example',
  };
  sender = new ReportSender(tools);
  second = new ReportSender(tools);
});
afterAll(() => platform?.stop());

describe('your WhatsApp number', () => {
  it('is yours alone to set, with its country code', async () => {
    const rana = platform.as('rana@example.com');
    expect((await rana('PATCH', '/me', { whatsapp: '050 123 4567' })).status).toBe(422);
    expect((await rana('PATCH', '/me', { whatsapp: '+971 50 123-4567' })).status).toBe(204);
    expect((await rana('GET', '/me')).body.whatsapp).toBe('+971501234567');
    expect((await admin('GET', '/me')).body.whatsapp).toBeNull();
  });
});

describe('report schedules', () => {
  let daily: string;

  it('offers the team, saying who may read the report', async () => {
    const { body } = await admin('GET', `${store}/report-schedules/recipients?report=sales.sales`);
    const by = Object.fromEntries(body.map((each: { name: string; canRead: boolean }) => [each.name, each.canRead]));
    // The test sign-in names people after their email.
    expect(by).toMatchObject({ rana: true, Omar: false, Mona: true });
    expect(body.find((each: { name: string }) => each.name === 'rana').hasWhatsapp).toBe(true);
  });

  it('refuses what could not be sent as asked', async () => {
    const refused = async (change: Record<string, unknown>) =>
      (await admin('POST', `${store}/report-schedules`, { ...DAILY, recipients: [people['rana']], ...change })).body
        .error?.fields;
    expect(await refused({ recipients: [people['omar']] })).toMatchObject({
      recipients: expect.stringContaining('Omar'),
    });
    expect(await refused({ recipients: ['0190f000-0000-7000-8000-000000000000'] })).toHaveProperty('recipients');
    expect(await refused({ every: 'week' })).toHaveProperty('weekdays');
    expect(await refused({ view: { group: 'nope', show: [], filters: {} } })).toHaveProperty('group');
    expect(await refused({ view: { show: ['nope'], filters: {} } })).toHaveProperty(['view.show']);
    expect(await refused({ time: '25:00' })).toHaveProperty('time');
  });

  it('makes one, going next at its time on the store’s clock, kept in Activity', async () => {
    const made = await admin('POST', `${store}/report-schedules`, {
      ...DAILY,
      recipients: [people['admin'], people['rana']],
    });
    expect(made.status).toBe(201);
    daily = made.body.id;
    const next = new Date(made.body.nextAt);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', timeStyle: 'short' }).format(next)).toBe('08:00');
    const activity = (await admin('GET', `${store}/activity`)).body.items;
    expect(activity[0]).toMatchObject({ action: 'report.schedule.made', subject: 'Daily sales' });
  });

  it('is only for those who may schedule reports, and only in its own store', async () => {
    const rana = platform.as('rana@example.com');
    expect((await rana('GET', `${store}/report-schedules`)).status).toBe(403);
    expect((await admin('GET', `${other}/report-schedules/${daily}`)).status).toBe(404);
    expect((await admin('PATCH', `${other}/report-schedules/${daily}`, { paused: true })).status).toBe(404);
    // Someone of this store's team is nobody in the other one.
    const there = await admin('POST', `${other}/report-schedules`, { ...DAILY, recipients: [people['rana']] });
    expect(there.body.error.fields).toHaveProperty('recipients');
  });

  it('sends the report to each person, by email with the file and by WhatsApp, with the same numbers', async () => {
    expect((await admin('POST', `${store}/report-schedules/${daily}/send`)).status).toBe(201);
    expect((await admin('POST', `${store}/report-schedules/${daily}/send`)).status).toBe(409);
    await sender.round();
    expect(sent.map((message) => [message.channel, message.to])).toEqual([
      ['email', 'admin@example.com'],
      ['email', 'rana@example.com'],
      ['whatsapp', '+971501234567'],
    ]);
    const [email, , whatsapp] = sent;
    expect(email!.text).toContain('Sales: AED\u00a0150.00 (+275%, was AED\u00a040.00)');
    expect(email!.text).toContain('1. United Arab Emirates: AED\u00a0100.00');
    expect(email!.text).toContain('https://dash.example/schedules/reports/sales.sales?period=custom&from=');
    // The report as a PDF to read, and as an Excel file to work with.
    expect(email!.attachments!.map((file) => file.type)).toEqual([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ]);
    expect(email!.attachments![0]!.name).toMatch(/^sales\.sales-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(email!.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');
    const xlsx = email!.attachments![1]!.content;
    expect(xlsx.subarray(0, 2).toString()).toBe('PK');
    expect(whatsapp!.attachments).toBeUndefined();
    expect(whatsapp!.subject).toBeUndefined();
    const detail = (await admin('GET', `${store}/report-schedules/${daily}`)).body;
    expect(detail.last).toMatchObject({ state: 'sent', delivered: 3, reason: 'now' });
    expect(detail.last.skipped).toEqual([{ name: 'admin', channel: 'whatsapp', why: 'no-whatsapp' }]);
    const activity = (await admin('GET', `${store}/activity`)).body.items;
    expect(activity[0]).toMatchObject({ action: 'report.sent', subject: 'Daily sales' });
    // The number in the message is the report's own.
    const report = (
      await admin(
        'GET',
        `${store}/reports/sales.sales?period=custom&from=${detailDay(email!.text)}&to=${detailDay(email!.text)}&group=country`,
      )
    ).body;
    expect(report.total.values.sales).toBe(15000);
    // The attached file is the report's sheet.
    const sheet = sheetOf(xlsx);
    expect(sheet).toContain('Saudi Arabia');
    expect(sheet).toContain('<v>150</v>');
  });

  it('sends each due time once, however many workers look', async () => {
    sent.length = 0;
    // Both look a day ahead, when the daily send is due.
    await Promise.all([sender.round(later(24 * 60 + 1)), second.round(later(24 * 60 + 1))]);
    expect(sent).toHaveLength(3);
    const detail = (await admin('GET', `${store}/report-schedules/${daily}`)).body;
    expect(detail.sends.filter((send: { reason: string }) => send.reason === 'schedule')).toHaveLength(1);
    expect(new Date(detail.nextAt).getTime()).toBeGreaterThan(later(24 * 60 + 1).getTime());
  });

  it('tries again what failed, sending only what did not go, and gives up after three tries', async () => {
    sent.length = 0;
    fail.whatsapp = 1;
    await admin('POST', `${store}/report-schedules/${daily}/send`);
    await sender.round();
    let last = (await admin('GET', `${store}/report-schedules/${daily}`)).body.last;
    expect(last).toMatchObject({
      state: 'waiting',
      tries: 1,
      delivered: 2,
      error: 'WhatsApp: The service is away',
      problem: null,
    });
    // Five minutes later: only the WhatsApp message goes.
    await sender.round(later(6));
    expect(sent.map((message) => message.channel)).toEqual(['email', 'email', 'whatsapp']);
    last = (await admin('GET', `${store}/report-schedules/${daily}`)).body.last;
    expect(last).toMatchObject({ state: 'sent', tries: 2, delivered: 3 });

    fail.email = 9;
    sent.length = 0;
    await admin('POST', `${store}/report-schedules/${daily}/send`);
    await sender.round();
    await sender.round(later(6));
    await sender.round(later(40));
    last = (await admin('GET', `${store}/report-schedules/${daily}`)).body.last;
    expect(last).toMatchObject({ state: 'failed', tries: 3 });
    expect((await admin('GET', `${store}/activity`)).body.items[0]).toMatchObject({ action: 'report.send.failed' });
    fail.email = 0;
  });

  it('stops sending to someone whose role can no longer read it, or who left the team', async () => {
    await admin('PATCH', `${store}/members/${people['rana']}`, { roleId: packer });
    sent.length = 0;
    await admin('POST', `${store}/report-schedules/${daily}/send`);
    await sender.round();
    expect(sent.map((message) => message.to)).toEqual(['admin@example.com']);
    let last = (await admin('GET', `${store}/report-schedules/${daily}`)).body.last;
    expect(last.skipped).toContainEqual({ name: 'rana', why: 'cannot-read' });
    await admin('DELETE', `${store}/members/${people['rana']}`);
    await admin('POST', `${store}/report-schedules/${daily}/send`);
    await sender.round();
    last = (await admin('GET', `${store}/report-schedules/${daily}`)).body.last;
    expect(last.skipped).toContainEqual({ name: '', why: 'left-the-team' });
  });

  it('fails at once, without pausing, a send that reaches nobody', async () => {
    const made = await admin('POST', `${store}/report-schedules`, {
      ...DAILY,
      name: 'WhatsApp only',
      channels: ['whatsapp'],
      recipients: [people['admin']],
    });
    await admin('POST', `${store}/report-schedules/${made.body.id}/send`);
    await sender.round();
    const detail = (await admin('GET', `${store}/report-schedules/${made.body.id}`)).body;
    expect(detail.last).toMatchObject({
      state: 'failed',
      tries: 1,
      problem: 'reached-nobody',
      error: 'It reached nobody: see who was left out, and why.',
      skipped: [{ name: 'admin', channel: 'whatsapp', why: 'no-whatsapp' }],
    });
    expect(detail).toMatchObject({ paused: false, pausedProblem: null });
    await admin('DELETE', `${store}/report-schedules/${made.body.id}`);
  });

  it('lets an agent make a schedule, sends it with the key’s rights, and pauses it once the key is cancelled', async () => {
    const roles = (await admin('GET', `${store}/roles`)).body as { id: string; name: string }[];
    const key = await admin('POST', `${store}/agents`, {
      name: 'Report bot',
      roleId: roles.find((each) => each.name === 'Manager')!.id,
      days: 30,
    });
    expect(key.status).toBe(201);
    const bot = (method: string, path: string, body?: unknown) =>
      platform.call(method, path, { authorization: `Bearer ${key.body.key}` }, body);
    const made = await bot('POST', `${store}/report-schedules`, {
      ...DAILY,
      name: 'From the bot',
      recipients: [people['admin']],
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ madeByName: 'Report bot' });
    expect((await admin('GET', `${store}/activity`)).body.items[0]).toMatchObject({
      action: 'report.schedule.made',
    });
    sent.length = 0;
    expect((await bot('POST', `${store}/report-schedules/${made.body.id}/send`)).status).toBe(201);
    await sender.round();
    expect(sent.length).toBeGreaterThan(0);
    expect((await admin('GET', `${store}/report-schedules/${made.body.id}`)).body.last.state).toBe('sent');
    await admin('DELETE', `${store}/agents/${key.body.agent.id}`);
    await admin('POST', `${store}/report-schedules/${made.body.id}/send`);
    await sender.round();
    const detail = (await admin('GET', `${store}/report-schedules/${made.body.id}`)).body;
    expect(detail).toMatchObject({ paused: true, pausedProblem: 'maker-left', last: { state: 'failed' } });
    await admin('DELETE', `${store}/report-schedules/${made.body.id}`);
  });

  it('pauses, with the reason, a schedule whose maker has left the team', async () => {
    const mona = platform.as('mona@example.com');
    const made = await mona('POST', `${store}/report-schedules`, {
      ...DAILY,
      name: 'Mona’s',
      recipients: [people['admin']],
    });
    expect(made.status).toBe(201);
    await admin('DELETE', `${store}/members/${people['mona']}`);
    await admin('POST', `${store}/report-schedules/${made.body.id}/send`);
    await sender.round();
    const detail = (await admin('GET', `${store}/report-schedules/${made.body.id}`)).body;
    expect(detail.last.state).toBe('failed');
    expect(detail).toMatchObject({
      paused: true,
      nextAt: null,
      pausedWhy: expect.stringMatching(/^The person who made this schedule is no longer in the team/),
      pausedProblem: 'maker-left',
    });
    // Whoever changes it takes it over, and it goes again.
    const taken = await admin('PATCH', `${store}/report-schedules/${made.body.id}`, { paused: false });
    expect(taken.body).toMatchObject({ paused: false, pausedWhy: null, pausedProblem: null, madeByName: 'admin' });
  });

  it('is forgotten when deleted, with its sends', async () => {
    expect((await admin('DELETE', `${store}/report-schedules/${daily}`)).status).toBe(204);
    expect((await admin('GET', `${store}/report-schedules/${daily}`)).status).toBe(404);
    expect((await admin('GET', `${store}/activity`)).body.items[0]).toMatchObject({
      action: 'report.schedule.deleted',
    });
  });
});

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

/** The day in a message's link: what the send was about. */
function detailDay(text: string) {
  return /from=(\d{4}-\d{2}-\d{2})/.exec(text)![1]!;
}
