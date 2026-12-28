/**
 * After a restore (docs/BACKUPS.md): puts back delete requests and "Keep my account" made after the restore point,
 * from the "privacy ledger" lines in the exported Worker logs. Shows what it would do; --apply does it.
 *
 * Usage: DATABASE_URL=postgres://… npx tsx scripts/privacy-replay.ts <logs file> --since <ISO time> [--apply]
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/platform/config';
import { Keyring } from '../src/platform/crypto';
import { createPostgresDb } from '../src/platform/db/client';
import { jsonLogger, MemoryFiles, noEdgeCache, UnconfiguredMailer } from '../src/platform/deps';
import { type LedgerEntry, replayLedger } from '../src/modules/privacy';
import { leakCheckFor } from '../src/platform/password';

const [file] = process.argv.slice(2);
const sinceArg = process.argv[process.argv.indexOf('--since') + 1];
const apply = process.argv.includes('--apply');
if (!file || !process.argv.includes('--since') || !sinceArg || Number.isNaN(Date.parse(sinceArg)) || !process.env.DATABASE_URL) {
  console.error('Usage: DATABASE_URL=… npx tsx scripts/privacy-replay.ts <logs file> --since <ISO time> [--apply]');
  process.exit(2);
}
const since = Date.parse(sinceArg);

// Log exports wrap each line differently, so every JSON object holding a ledger entry is picked out wherever it sits.
const found = new Map<string, LedgerEntry & { t: string }>();
for (const m of readFileSync(file, 'utf8').replace(/\\"/g, '"').matchAll(/\{[^{}]*"msg":"privacy ledger"[^{}]*\}/g)) {
  const line = JSON.parse(m[0]) as LedgerEntry & { t: string };
  if (Date.parse(line.t) >= since) found.set(`${line.t}|${line.event}|${line.userId}`, line);
}
const entries = [...found.values()].sort((a, b) => a.t.localeCompare(b.t));
for (const e of entries) console.log(`${e.t}  ${e.event.padEnd(17)} ${e.userId}${e.event === 'delete_scheduled' ? `  on ${e.at.slice(0, 10)}, reviews ${e.keepReviews ? 'kept' : 'deleted'}` : ''}`);
console.log(`${entries.length} entries since ${new Date(since).toISOString()}.`);
if (!apply) {
  console.log('Nothing changed. Run again with --apply to put them back.');
  process.exit(0);
}

const config = loadConfig({ APP_ENV: 'development', SITE_URL: 'http://localhost:8787', ...process.env });
// No migrations here: this only puts back rows, on whatever schema the restore brought.
const handle = createPostgresDb(process.env.DATABASE_URL, { max: 1 });
const deps = { db: handle.db, config, keys: await Keyring.create(config.hmacKey, config.encKey), mailer: new UnconfiguredMailer(), zoneOf: async () => null, files: new MemoryFiles(), edge: noEdgeCache, leaks: leakCheckFor(config), now: () => new Date(), log: jsonLogger('warn') };
const out = await replayLedger(deps, entries);
await handle.close();
console.log(`Applied ${out.applied}, already true ${out.already}, account no longer there ${out.gone}.`);
