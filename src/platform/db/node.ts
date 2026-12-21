/** Node-only database helpers: in-process PostgreSQL (PGlite) and migrations. Never bundled into the Worker. */
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';
import { createPostgresDb, type Db, type DbHandle } from './client';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../migrations', import.meta.url));

export async function createPgliteDb(dataDir?: string): Promise<DbHandle> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  await client.waitReady;
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db: db as unknown as Db, close: () => client.close() };
}

export async function openDatabase(url: string | undefined, dataDir: string): Promise<DbHandle> {
  if (!url) return createPgliteDb(dataDir);
  const handle = createPostgresDb(url);
  await migratePostgres(handle.db as never, { migrationsFolder: MIGRATIONS_DIR });
  return handle;
}
