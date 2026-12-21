import { Connectors, type StoreTx } from '@commerce/core';
import type { Type } from '@nestjs/common';

/** The demo store ships with the courier and messages on. The card payment waits for a key, to show how setting up goes. */
export async function demoServices(tx: StoreTx, get: <T>(service: Type<T>) => T): Promise<void> {
  const connectors = get(Connectors);
  await connectors.turnOn(tx, 'test-courier');
  await connectors.turnOn(tx, 'test-messages');
}
