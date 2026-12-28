/** Loads the sample data into the local database (PGlite, or a local PostgreSQL in DATABASE_URL). Refuses to run in production. */
import { createEventBus, recipientZone } from '../src/app';
import { loadConfig } from '../src/platform/config';
import { Keyring } from '../src/platform/crypto';
import { openDatabase } from '../src/platform/db/node';
import { ConsoleMailer, type Deps, jsonLogger, MemoryFiles, noEdgeCache } from '../src/platform/deps';
import { maskEmail } from '../src/platform/text';
import { seedSampleData } from './sample-data';
import { leakCheckFor } from '../src/platform/password';

if ((process.env.APP_ENV ?? 'development') === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}
// Sample data must never reach a shared database, so only a server on this machine is accepted.
if (process.env.DATABASE_URL && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname)) {
  console.error('Refusing to seed a database on another machine.');
  process.exit(1);
}

const config = loadConfig({ APP_ENV: 'development', SITE_URL: 'http://localhost:8787', ...process.env });
const handle = await openDatabase(process.env.DATABASE_URL, process.env.PGLITE_DIR ?? '.data/pg');
const deps: Deps = {
  db: handle.db,
  config,
  keys: await Keyring.create(config.hmacKey, config.encKey),
  mailer: new ConsoleMailer(),
  zoneOf: recipientZone,
  files: new MemoryFiles(),
  edge: noEdgeCache,
  leaks: leakCheckFor(config),
  now: () => new Date(),
  log: jsonLogger('warn'),
};
const s = await seedSampleData(deps);
await createEventBus().drainAll(deps);
await handle.close();

console.log(`Seeded ${s.categories} categories, ${s.listings} listings, ${s.reviews} reviews, ${s.ownerEmails.length} claimed businesses.`);
console.log(`Business owners (the sign-in code is printed by "npm run dev"): ${s.ownerEmails.map(maskEmail).join(', ')}`);
console.log('Owner emails are first-name@domain, for example riya@patangcrm.example.');
