import type { SettingField, SettingValues } from '../settings/fields.js';

type Text = Record<'en' | 'ar', string>;

/** An amount as the currency's smallest unit: { amount: 1050, currency: 'AED' } is AED 10.50. */
export interface Money {
  amount: number;
  currency: string;
}

/** The kinds business code calls: a service with an API or on a developer's own server can be one of these. */
export const SERVICE_KINDS = ['payment', 'courier', 'messaging'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
/** Every kind, with `storage`: a bucket of the store's own, which the platform keeps its files in (files/store-storage.ts). */
export const CONNECTOR_KINDS = [...SERVICE_KINDS, 'storage'] as const;
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number];

/** A store's own services are called own-<their row's id>. */
export const OWN_SERVICE = 'own-';
/** A service's settings live in the `settings` table beside the modules', under this owner. */
export const serviceSettings = (id: string) => `connector:${id}`;
/** The platform's own template for a bucket of the store's own: no app may use this id. */
export const BUCKET_TEMPLATE = 'storage-bucket';

/**
 * What every outside service has. Each method's first argument is the store's settings for the service, keys
 * included, filled in by the platform: business code never sees them (`Connectors.use`).
 */
interface ConnectorBase<K extends ConnectorKind> {
  /** Unique on the platform, such as `stripe` or `aramex`. */
  id: string;
  kind: K;
  name: Text;
  summary: Text;
  /** What a store fills in to use it: its keys, its account number. */
  settings?: SettingField[];
  /** Where it works. Left out: everywhere. */
  countries?: string[];
  currencies?: string[];
  /** Pretend: nothing is charged, shipped or sent. Shown as "Test" everywhere. */
  test?: boolean;
  /** Tries the settings before they are saved, and throws `invalid({ key: … })` when the service refuses them. */
  check?(settings: SettingValues): Promise<void>;
  /** Whether it can be offered here, beyond `countries` and `currencies`: an order too large for cash, say. */
  accepts?(settings: SettingValues, where: Where): boolean;
}

/** Where a service would be used: the customer's country, the currency, and the amount. */
export interface Where {
  country?: string;
  currency?: string;
  amount?: Money;
}

// Payments ----------------------------------------------------------------------------------------------------------

export type PaymentState = 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded';

export interface PaymentStart {
  /** Ours, such as the order number, shown to the customer by the service. */
  reference: string;
  amount: Money;
  /** Where the customer comes back to once they have paid, or given up. */
  returnUrl: string;
  /** The same key twice starts one payment, not two. */
  idempotencyKey: string;
  customer?: { name?: string; email?: string };
}

/**
 * A payment gateway. The customer pays on the service's own page, so card details never reach the platform; the
 * answer comes back by the return address and, to be sure, by a signed webhook.
 */
export interface PaymentConnector extends ConnectorBase<'payment'> {
  /** What the customer is told when they choose it, such as bank details. For payments made outside the platform. */
  instructions?(settings: SettingValues, language: 'en' | 'ar'): string;
  start(settings: SettingValues, payment: PaymentStart): Promise<{ id: string; redirectUrl: string }>;
  /** Where a payment stands now, asked of the service itself. */
  status(settings: SettingValues, id: string): Promise<PaymentState>;
  refund(
    settings: SettingValues,
    refund: { id: string; amount: Money; idempotencyKey: string },
  ): Promise<{ id: string; state: 'pending' | 'refunded' | 'failed' }>;
  /** Checks a webhook's signature and reads it. Null when the signature is wrong: the call is then ignored. */
  webhook(
    settings: SettingValues,
    request: { headers: Record<string, string | undefined>; body: string },
  ): Promise<{ id: string; state: PaymentState } | null>;
}

// Couriers ----------------------------------------------------------------------------------------------------------

export interface Address {
  /** Two letters, such as AE. */
  country: string;
  city: string;
  postalCode?: string;
  lines: string[];
}

export interface Shipment {
  from: Address;
  to: Address;
  parcels: { weightGrams: number; lengthCm?: number; widthCm?: number; heightCm?: number }[];
  /** What is inside, for insurance and customs. */
  value: Money;
}

export type ParcelState = 'created' | 'picked_up' | 'in_transit' | 'out_for_delivery' | 'delivered' | 'returned';

export interface CourierRate {
  /** The courier's own name for the service, used again to book it. */
  service: string;
  name: Text;
  price: Money;
  days?: { min: number; max: number };
}

/** A courier: what delivery costs, and where a parcel is. A courier without an API may only give a tracking link. */
export interface CourierConnector extends ConnectorBase<'courier'> {
  /** Empty when it does not deliver there. */
  rates(settings: SettingValues, shipment: Shipment): Promise<CourierRate[]>;
  /** The courier's own page for a parcel, for the customer. */
  trackingLink?(settings: SettingValues, trackingNumber: string): string | null;
  track?(
    settings: SettingValues,
    trackingNumber: string,
  ): Promise<{ state: ParcelState; events: { at: Date; state: ParcelState; place?: string }[] }>;
}

// Messages ----------------------------------------------------------------------------------------------------------

export type Channel = 'email' | 'sms' | 'whatsapp';

export interface OutgoingMessage {
  channel: Channel;
  /** An email address, or a phone number with its country code. */
  to: string;
  subject?: string;
  text: string;
  /** The same key twice sends one message, not two. */
  idempotencyKey: string;
  /** Files with an email, such as a report. Given only to a service that says it takes them (`files`). */
  attachments?: Attachment[];
}

export interface Attachment {
  name: string;
  /** Its media type, such as `text/csv`. */
  type: string;
  content: Buffer;
}

/** A message service: email, SMS or WhatsApp. */
export interface MessageConnector extends ConnectorBase<'messaging'> {
  channels: Channel[];
  /** It sends the files of an email. Without it, a message that has files goes with a link instead. */
  files?: boolean;
  send(settings: SettingValues, message: OutgoingMessage): Promise<{ id: string }>;
}

// Files -------------------------------------------------------------------------------------------------------------

/**
 * A bucket of the store's own, for its files. Only the platform uses it, through the store's files
 * (files/store-storage.ts): business code never calls it. At most one is switched on in a store.
 */
export type StorageConnector = ConnectorBase<'storage'>;

// ---------------------------------------------------------------------------------------------------------------------

export interface ConnectorOf {
  payment: PaymentConnector;
  courier: CourierConnector;
  messaging: MessageConnector;
  storage: StorageConnector;
}
export type Connector = ConnectorOf[ConnectorKind];

/** A service with the store's settings already in place: `start(payment)` instead of `start(settings, payment)`. */
export type Ready<C> = { readonly [P in keyof C]: WithoutSettings<C[P]> };
type WithoutSettings<T> = T extends (settings: SettingValues, ...rest: infer A) => infer R ? (...rest: A) => R : T;

/** Puts a store's settings in front of every call, so the code using the service never holds them. */
export function withSettings<C extends object>(connector: C, settings: SettingValues): Ready<C> {
  return new Proxy(connector, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function'
        ? (...rest: unknown[]) => (value as (...all: unknown[]) => unknown).call(target, settings, ...rest)
        : value;
    },
  }) as unknown as Ready<C>;
}
