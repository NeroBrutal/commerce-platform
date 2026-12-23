import type { StoreInfo } from '@commerce/ui';

export interface Branding {
  brandName: string;
  brandColor: string;
  logoUrl: string | null;
  supportEmail: string | null;
}
export interface Me {
  name: string;
  email: string;
  isPlatformAdmin: boolean;
  /** Their own WhatsApp number, for reports sent to them. */
  whatsapp: string | null;
  stores: StoreInfo[];
}
