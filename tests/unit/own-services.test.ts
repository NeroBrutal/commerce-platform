import {
  checkFields,
  readChange,
  withSettings,
  type SettingField,
  type SettingRow,
  type Shipment,
} from '@commerce/core';
import { describe, expect, it } from 'vitest';
import { bestRow, ownDelivery } from '../../modules/dist/own-services/server/delivery.js';
import { ownPayment } from '../../modules/dist/own-services/server/payment.js';

const words = (en: string) => ({ en, ar: en });
const fieldsOf = (fields: SettingField[] | undefined) => fields ?? [];

describe('a list setting', () => {
  const rates = fieldsOf(ownDelivery.settings);

  it('checks each row, and says which cell is wrong', () => {
    const wrong = (input: object) => {
      try {
        readChange(rates, input);
      } catch (error) {
        return (error as { fields: Record<string, string> }).fields;
      }
      return {};
    };
    expect(wrong({ rates: [{ country: 'AE', price: 1500 }, { country: 'UAE' }] })).toEqual({
      'rates.1.country': 'Choose a country',
      'rates.1.price': expect.any(String),
    });
    expect(wrong({ rates: [{ price: 1500, colour: 'red' }] })).toEqual({
      'rates.0.colour': 'There is no such setting',
    });
  });

  it('keeps rows without their empty cells', () => {
    expect(readChange(rates, { rates: [{ country: 'AE', city: '', price: 1500 }] })).toEqual({
      rates: [{ country: 'AE', price: 1500 }],
    });
  });

  it('cannot hold a secret or another list', () => {
    const list = (kind: 'secret' | 'list') =>
      [
        { key: 'rows', kind: 'list', label: words('Rows'), columns: [{ key: 'x', kind, label: words('X') }] },
      ] as unknown as SettingField[];
    expect(() => checkFields('x', list('secret'))).toThrow('cannot have a secret column');
    expect(() => checkFields('x', list('list'))).toThrow('cannot have a list column');
  });
});

describe('your own delivery', () => {
  const rows: SettingRow[] = [
    { price: 5000 },
    { country: 'AE', price: 1500, freeOver: 20000, days: 2 },
    { country: 'AE', city: 'Dubai', price: 1000, days: 1 },
    { country: 'AE', upToKg: 5, price: 1200 },
  ];
  const to = (country: string, city: string, kg: number): Pick<Shipment, 'to' | 'parcels'> => ({
    to: { country, city, lines: [] },
    parcels: [{ weightGrams: kg * 1000 }],
  });

  it('uses the most exact row: a city, then a country with the lowest weight band, then anywhere', () => {
    expect(bestRow(rows, to('AE', ' dubai ', 1))).toBe(rows[2]);
    expect(bestRow(rows, to('AE', 'Sharjah', 3))).toBe(rows[3]);
    expect(bestRow(rows, to('AE', 'Sharjah', 8))).toBe(rows[1]);
    expect(bestRow(rows, to('SA', 'Riyadh', 1))).toBe(rows[0]);
    expect(bestRow(rows.slice(1), to('SA', 'Riyadh', 1))).toBe(null);
  });

  it('is free from the amount the store set, and links to the courier’s tracking page', async () => {
    const delivery = withSettings(
      { ...ownDelivery, name: words('Our drivers') },
      {
        rates: rows,
        trackingLink: 'https://courier.test/track/{number}',
      },
    );
    const shipment = (amount: number): Shipment => ({
      from: { country: 'AE', city: 'Dubai', lines: [] },
      ...to('AE', 'Sharjah', 8),
      value: { amount, currency: 'AED' },
    });
    expect(await delivery.rates(shipment(10000))).toEqual([
      {
        service: 'standard',
        name: words('Our drivers'),
        price: { amount: 1500, currency: 'AED' },
        days: { min: 2, max: 2 },
      },
    ]);
    expect((await delivery.rates(shipment(20000)))[0]?.price.amount).toBe(0);
    expect(delivery.trackingLink?.('AB 12')).toBe('https://courier.test/track/AB%2012');
    expect(delivery.accepts?.({ country: 'KW' })).toBe(true);
  });

  it('refuses a tracking link without its place for the number', async () => {
    await expect(
      Promise.resolve().then(() => ownDelivery.check!({ trackingLink: 'https://x.test/' })),
    ).rejects.toMatchObject({ fields: { trackingLink: 'Put {number} where the number goes' } });
  });
});

describe('your own way to pay', () => {
  const cash = withSettings(ownPayment, {
    instructionsEn: 'Pay the driver in cash.',
    countries: [{ country: 'AE' }, { country: 'SA' }],
    maxAmount: 100000,
  });

  it('is offered only where and up to what the store said', () => {
    expect(cash.accepts?.({ country: 'AE', amount: { amount: 50000, currency: 'AED' } })).toBe(true);
    expect(cash.accepts?.({ country: 'KW' })).toBe(false);
    expect(cash.accepts?.({ country: 'AE', amount: { amount: 150000, currency: 'AED' } })).toBe(false);
  });

  it('tells the customer what to do, in the other language when one is missing', () => {
    expect(cash.instructions?.('ar')).toBe('Pay the driver in cash.');
  });

  it('waits for the store: nothing is charged here', async () => {
    const started = await cash.start({
      reference: '1042',
      amount: { amount: 8900, currency: 'AED' },
      returnUrl: 'https://shop.test/thanks',
      idempotencyKey: '1042',
    });
    expect(started.redirectUrl).toBe(`https://shop.test/thanks?payment=${started.id}`);
    expect(await cash.status(started.id)).toBe('pending');
  });
});
