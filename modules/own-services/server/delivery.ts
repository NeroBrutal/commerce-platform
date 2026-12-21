import { invalid, type CourierConnector, type SettingRow, type SettingValues, type Shipment } from '@commerce/core';

const plain = (city: string) => city.trim().toLocaleLowerCase();
const rowsOf = (settings: SettingValues) => (settings['rates'] ?? []) as SettingRow[];

/** The most exact row that fits: a city before its country, a country before everywhere, the lowest weight band. */
export function bestRow(rows: readonly SettingRow[], shipment: Pick<Shipment, 'to' | 'parcels'>): SettingRow | null {
  const kg = shipment.parcels.reduce((total, parcel) => total + parcel.weightGrams, 0) / 1000;
  const fitting = rows.filter(
    (row) =>
      (row['country'] === undefined || row['country'] === shipment.to.country) &&
      (row['city'] === undefined || plain(String(row['city'])) === plain(shipment.to.city)) &&
      (row['upToKg'] === undefined || kg <= Number(row['upToKg'])),
  );
  const exactness = (row: SettingRow) => (row['city'] === undefined ? 0 : 2) + (row['country'] === undefined ? 0 : 1);
  const band = (row: SettingRow) => (row['upToKg'] === undefined ? Infinity : Number(row['upToKg']));
  return fitting.sort((a, b) => exactness(b) - exactness(a) || band(a) - band(b))[0] ?? null;
}

/**
 * Delivery by the store's own drivers, or by a courier the platform has no connection to: prices by country, city and
 * weight that the store types in, and the courier's tracking page.
 */
export const ownDelivery: CourierConnector = {
  id: 'delivery-prices',
  kind: 'courier',
  name: { en: 'Your own delivery', ar: 'التوصيل الخاص بك' },
  summary: {
    en: 'Your own prices by country, city and weight, for your own drivers or a courier without a connection.',
    ar: 'أسعارك الخاصة حسب الدولة والمدينة والوزن، لسائقيك أو لشركة شحن غير مربوطة.',
  },
  settings: [
    {
      key: 'rates',
      kind: 'list',
      required: true,
      label: { en: 'Prices', ar: 'الأسعار' },
      hint: {
        en: 'The most exact row is used: a city before its country, a country before everywhere. Leave the country empty for everywhere.',
        ar: 'يُستخدم الصف الأدق: المدينة قبل دولتها، والدولة قبل كل مكان. اترك الدولة فارغة ليشمل كل مكان.',
      },
      columns: [
        { key: 'country', kind: 'country', label: { en: 'Country', ar: 'الدولة' } },
        { key: 'city', kind: 'text', max: 80, label: { en: 'City', ar: 'المدينة' } },
        {
          key: 'upToKg',
          kind: 'number',
          min: 0,
          max: 100_000,
          label: { en: 'Up to (kg)', ar: 'حتى (كغ)' },
        },
        { key: 'price', kind: 'money', required: true, label: { en: 'Price', ar: 'السعر' } },
        { key: 'freeOver', kind: 'money', label: { en: 'Free from', ar: 'مجاني من' } },
        { key: 'days', kind: 'number', whole: true, min: 0, max: 60, label: { en: 'Days', ar: 'الأيام' } },
      ],
    },
    {
      key: 'trackingLink',
      kind: 'text',
      max: 300,
      label: { en: 'Tracking link', ar: 'رابط التتبع' },
      hint: {
        en: 'The courier’s tracking page, with {number} where the tracking number goes.',
        ar: 'صفحة التتبع لدى شركة الشحن، مع {number} مكان رقم التتبع.',
      },
    },
  ],

  check(settings) {
    const link = settings['trackingLink'];
    if (link === undefined) return Promise.resolve();
    if (!/^https:\/\/\S+$/.test(String(link))) throw invalid({ trackingLink: 'Use an https address' });
    if (!String(link).includes('{number}')) throw invalid({ trackingLink: 'Put {number} where the number goes' });
    return Promise.resolve();
  },

  accepts(settings, where) {
    return (
      !where.country || rowsOf(settings).some((row) => [undefined, where.country].includes(row['country'] as string))
    );
  },

  rates(settings, shipment) {
    const row = bestRow(rowsOf(settings), shipment);
    if (!row) return Promise.resolve([]);
    const free = row['freeOver'] !== undefined && shipment.value.amount >= Number(row['freeOver']);
    const days = row['days'] === undefined ? undefined : Number(row['days']);
    return Promise.resolve([
      {
        service: 'standard',
        name: this.name,
        price: { amount: free ? 0 : Number(row['price']), currency: shipment.value.currency },
        ...(days === undefined ? {} : { days: { min: days, max: days } }),
      },
    ]);
  },

  trackingLink(settings, trackingNumber) {
    const link = settings['trackingLink'];
    return link === undefined ? null : String(link).replaceAll('{number}', encodeURIComponent(trackingNumber));
  },
};
