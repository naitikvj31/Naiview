/** Loads the sample data into the local database. Refuses to run in production. */
import { createEventBus } from '../src/app';
import { loadConfig } from '../src/platform/config';
import { Keyring } from '../src/platform/crypto';
import { createPgliteDb } from '../src/platform/db/node';
import { ConsoleMailer, type Deps, jsonLogger, MemoryFiles, noEdgeCache } from '../src/platform/deps';
import { maskEmail } from '../src/platform/text';
import { seedSampleData } from './sample-data';

if ((process.env.APP_ENV ?? 'development') === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}

const config = loadConfig({ APP_ENV: 'development', SITE_URL: 'http://localhost:8787', ...process.env });
const handle = await createPgliteDb(process.env.PGLITE_DIR ?? '.data/pg');
const deps: Deps = {
  db: handle.db,
  config,
  keys: await Keyring.create(config.hmacKey, config.encKey),
  mailer: new ConsoleMailer(),
  files: new MemoryFiles(),
  edge: noEdgeCache,
  now: () => new Date(),
  log: jsonLogger('warn'),
};
const s = await seedSampleData(deps);
await createEventBus().drainAll(deps);
await handle.close();

console.log(`Seeded ${s.categories} categories, ${s.listings} listings, ${s.reviews} reviews, ${s.ownerEmails.length} claimed businesses.`);
console.log(`Business owners (the sign-in code is printed by "npm run dev"): ${s.ownerEmails.map(maskEmail).join(', ')}`);
console.log('Owner emails are first-name@domain, for example riya@patangcrm.example.');
