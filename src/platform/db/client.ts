import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: Db;
  close(): Promise<void>;
}

/** Real PostgreSQL: production through Hyperdrive, or a local server. */
export function createPostgresDb(url: string, opts: { max?: number } = {}): DbHandle {
  const client = postgres(url, { max: opts.max ?? 5, prepare: false, idle_timeout: 20 });
  const db = drizzlePostgres(client, { schema }) as unknown as Db;
  return { db, close: () => client.end({ timeout: 5 }) };
}
