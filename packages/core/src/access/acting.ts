import { AsyncLocalStorage } from 'node:async_hooks';

/** Who a request acts for, as far as work deep inside it needs to know without being handed a caller. */
export interface Acting {
  /** The agent key behind the request, once the gate has checked it. */
  agentKeyId?: string;
}

/**
 * Set for each request before it reaches the gate, which fills it in. An event announced while the request runs is
 * marked with the agent key behind it, so a routine is never started again by what it did itself.
 */
export const acting = new AsyncLocalStorage<Acting>();
