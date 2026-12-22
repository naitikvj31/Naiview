/** Applies the migrations in migrations/ to DATABASE_URL: at deploy time, and after a restore (docs/BACKUPS.md). */
import { openDatabase } from '../src/platform/db/node';

if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to the database to migrate.');
  process.exit(2);
}
const handle = await openDatabase(process.env.DATABASE_URL, '');
await handle.close();
console.log('Migrations applied.');
