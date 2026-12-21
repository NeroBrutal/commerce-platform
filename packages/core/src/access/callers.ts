/** A signed-in person, before any store. */
export interface Person {
  userId: string;
  name: string;
  email: string;
  isPlatformAdmin: boolean;
}

/** A person working in one store, with what their role there allows. */
export interface Staff extends Person {
  storeId: string;
  permissions: string[];
}

/** A store's website, proven by its key. */
export interface Shop {
  storeId: string;
  websiteId: string;
}
