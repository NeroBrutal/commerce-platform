/** A signed-in person, before any store. */
export interface Person {
  userId: string;
  name: string;
  email: string;
  isPlatformAdmin: boolean;
}

/**
 * A person working in one store, with what their role there allows. An agent with one of the store's keys is staff
 * too: its `userId` and `agentKeyId` are the key's id, its `name` the key's name, and its `email` is empty.
 */
export interface Staff extends Person {
  storeId: string;
  permissions: string[];
  agentKeyId?: string;
}

/** A store's website, proven by its key. */
export interface Shop {
  storeId: string;
  websiteId: string;
}
