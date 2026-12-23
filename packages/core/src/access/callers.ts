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
  /** For an agent: the risks its key may take without a person's approval (`money`, `final`). */
  withoutApproval?: string[];
  /** For an agent: the calls its key may make in an hour. */
  callsPerHour?: number;
  /** For an action a person approved for an agent: that person's name, kept with the action in Activity. */
  approvedBy?: string;
  /** The API request this is part of, kept with every change it makes in Activity. */
  requestId?: string;
  /**
   * A person confirmed this change in the dashboard's assistant, which proposed it (header `X-Through: assistant`).
   * Only a label in Activity: it gives nothing, and an agent never has it.
   */
  throughAssistant?: boolean;
}

/** A store's website, proven by its key. */
export interface Shop {
  storeId: string;
  websiteId: string;
}
