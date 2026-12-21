import type { CourierConnector, ParcelState } from '@commerce/core';

const STEPS: ParcelState[] = ['created', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'];

/** A courier with one price per parcel, set by the store. */
export const testCourier: CourierConnector = {
  id: 'test-courier',
  kind: 'courier',
  test: true,
  name: { en: 'Test courier', ar: 'شركة شحن تجريبية' },
  summary: {
    en: 'One price per parcel, anywhere. Nothing is shipped.',
    ar: 'سعر واحد لكل طرد إلى أي مكان. لا يُشحن شيء.',
  },
  settings: [
    { key: 'price', kind: 'money', default: 1500, label: { en: 'Price per parcel', ar: 'السعر لكل طرد' } },
    {
      key: 'days',
      kind: 'number',
      whole: true,
      min: 0,
      max: 30,
      default: 2,
      label: { en: 'Days to deliver', ar: 'أيام التوصيل' },
    },
  ],

  rates(settings, shipment) {
    const days = Number(settings['days']);
    return Promise.resolve([
      {
        service: 'standard',
        name: { en: 'Standard', ar: 'عادي' },
        price: { amount: Number(settings['price']) * shipment.parcels.length, currency: shipment.value.currency },
        days: { min: days, max: days + 1 },
      },
    ]);
  },

  /** The same number always gives the same steps: its last digit says how far the parcel got. */
  track(_settings, trackingNumber) {
    const reached = Number(/\d$/.exec(trackingNumber)?.[0] ?? 0) % STEPS.length;
    const start = Date.UTC(2026, 0, 1);
    const events = STEPS.slice(0, reached + 1).map((state, day) => ({ at: new Date(start + day * 86_400_000), state }));
    return Promise.resolve({ state: STEPS[reached]!, events });
  },
};
