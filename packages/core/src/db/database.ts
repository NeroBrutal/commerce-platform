import { sql, type ExtractTablesWithRelations } from 'drizzle-orm';
import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as schema from './schema.js';

type Schema = typeof schema;
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

/** A transaction that can see one store and nothing else. */
export type StoreTx = Tx & { readonly storeId: string };

/**
 * The only way to the database. Every piece of work says who it is for; the database's own policies then decide which
 * rows it can reach (migrations/0001_store_separation.sql).
 */
export class Database {
  readonly pool: pg.Pool;
  private readonly db: NodePgDatabase<Schema>;

  constructor(url: string, options: { max?: number } = {}) {
    this.pool = new pg.Pool({ connectionString: url, max: options.max ?? 10 });
    // A dropped idle connection is replaced on next use; without a listener it would stop the process.
    this.pool.on('error', (error) => console.error('database connection lost', error.message));
    this.db = drizzle(this.pool, { schema, casing: 'snake_case' });
  }

  /** Work inside one store. */
  inStore<T>(storeId: string, work: (tx: StoreTx) => Promise<T>): Promise<T> {
    return this.scoped('app.store_id', storeId, (tx) => work(Object.assign(tx, { storeId })));
  }

  /** What a signed-in person can see before a store is chosen: themselves and their memberships. */
  asUser<T>(userId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.scoped('app.user_id', userId, work);
  }

  /** Finds the website a key belongs to. */
  asWebsite<T>(keyHash: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.scoped('app.website_key', keyHash, work);
  }

  /** Work on data that belongs to no store, such as the platform's own settings. Store tables look empty here. */
  shared<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private scoped<T>(setting: string, value: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      // `true`: the setting ends with the transaction, so a pooled connection never carries it to the next request.
      await tx.execute(sql`select set_config(${setting}, ${value}, true)`);
      return work(tx);
    });
  }
}
