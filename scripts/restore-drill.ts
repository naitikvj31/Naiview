/**
 * Restore drill (docs/BACKUPS.md). Restores a dump into a new database and proves the copy is whole: an unbroken
 * audit chain, keys that open its encrypted fields, and a page the site can serve from it. Then it drops the copy.
 *
 * Today's procedure: DATABASE_URL=postgres://… HMAC_KEY=… ENC_KEY=… npx tsx scripts/restore-drill.ts
 *   dumps that database the way the nightly backup does and also checks every table has the same rows.
 * A real backup:     DATABASE_URL=postgres://localhost/… … npx tsx scripts/restore-drill.ts --from naiview-….dump
 *   restores the (already decrypted) file onto that server instead.
 * Add --keep to leave the copy for a look. Needs pg_dump and pg_restore at least as new as the server.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { isNotNull, max } from 'drizzle-orm';
import postgres from 'postgres';
import drizzleConfig from '../drizzle.config';
import { createApp } from '../src/app';
import { auditLog, listings, users } from '../src/platform/db/schema';
import { loadConfig } from '../src/platform/config';
import { Keyring } from '../src/platform/crypto';
import { createPostgresDb } from '../src/platform/db/client';
import { jsonLogger, MemoryFiles, noEdgeCache, UnconfiguredMailer } from '../src/platform/deps';
import { verifyAuditChain } from '../src/platform/store';
import { leakCheckFor } from '../src/platform/password';

const source = process.env.DATABASE_URL;
if (!source) {
  console.error('Set DATABASE_URL to the database to drill.');
  process.exit(2);
}
const keep = process.argv.includes('--keep');
const from = process.argv.includes('--from') ? process.argv[process.argv.indexOf('--from') + 1] : undefined;
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const copyName = `naiview_drill_${stamp}`;
const at = (db: string) => Object.assign(new URL(source), { pathname: `/${db}` }).toString();
const schemas = [...[drizzleConfig.schemaFilter ?? []].flat(), 'drizzle'];
const file = from ?? `.data/drill/naiview-${stamp}.dump`;
const ms = (t: number) => `${((performance.now() - t) / 1000).toFixed(1)} s`;
const problems: string[] = [];

async function rowCounts(url: string): Promise<Map<string, number>> {
  const sql = postgres(url, { max: 1, prepare: false });
  try {
    const tables = await sql<{ s: string; t: string }[]>`
      select table_schema as s, table_name as t from information_schema.tables
      where table_type = 'BASE TABLE' and table_schema = any(${schemas}) order by 1, 2`;
    const out = new Map<string, number>();
    for (const { s, t } of tables) {
      const [row] = await sql<{ n: string }[]>`select count(*)::text as n from ${sql(s)}.${sql(t)}`;
      out.set(`${s}.${t}`, Number(row!.n));
    }
    return out;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

mkdirSync('.data/drill', { recursive: true });
let t = performance.now();
if (!from) execFileSync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', file, '--dbname', source]);
console.log(`${from ? 'Backup' : 'Dump'}: ${(statSync(file).size / 1048576).toFixed(1)} MB${from ? '' : ` in ${ms(t)}`}`);

const admin = postgres(at('postgres'), { max: 1, prepare: false });
await admin.unsafe(`create database ${copyName}`);
try {
  t = performance.now();
  execFileSync('pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', at(copyName), file]);
  console.log(`Restore into ${copyName}: ${ms(t)}`);

  const after = await rowCounts(at(copyName));
  const rows = [...after.values()].reduce((a, b) => a + b, 0);
  if (from) console.log(`Tables: ${after.size}, rows: ${rows.toLocaleString('en-IN')}`);
  else {
    const before = await rowCounts(source);
    for (const [table, n] of before) if (after.get(table) !== n) problems.push(`${table}: ${n} rows, the copy has ${after.get(table) ?? 'no table'}`);
    console.log(`Tables: ${before.size}, rows: ${rows.toLocaleString('en-IN')}, ${problems.length ? 'some differ' : 'all match the live database'}`);
  }
  if (after.size < schemas.length) problems.push(`only ${after.size} tables came back`);

  const copy = createPostgresDb(at(copyName), { max: 2 });
  try {
    const broken = await verifyAuditChain(copy.db);
    if (broken !== null) problems.push(`audit chain breaks at entry ${broken}`);
    const [last] = await copy.db.select({ at: max(auditLog.at) }).from(auditLog);
    console.log(`Audit chain: ${broken === null ? 'unbroken' : `broken at ${broken}`}; newest entry ${last?.at?.toISOString() ?? 'none'}`);

    const config = loadConfig({ ...process.env, APP_ENV: 'development', SITE_URL: 'http://localhost:8787' });
    const keys = await Keyring.create(config.hmacKey, config.encKey);
    const [someone] = await copy.db.select({ box: users.emailEnc }).from(users).where(isNotNull(users.emailEnc)).limit(1);
    if (someone) {
      const opened = await keys.decrypt(someone.box!).then((e) => e.includes('@'), () => false);
      if (!opened) problems.push('ENC_KEY does not open the copy: the keys and the backup must be kept together');
      console.log(`Keys open the copy: ${opened ? 'yes' : 'no'}`);
    }

    const [listing] = await copy.db.select({ slug: listings.slug }).from(listings).limit(1);
    if (listing) {
      const deps = { db: copy.db, config, keys, mailer: new UnconfiguredMailer(), zoneOf: async () => null, files: new MemoryFiles(), edge: noEdgeCache, leaks: leakCheckFor(config), now: () => new Date(), log: jsonLogger('error') };
      const res = await createApp(deps).request(`/products/${listing.slug}/reviews`);
      if (res.status !== 200) problems.push(`the site answered ${res.status} for /products/${listing.slug}/reviews from the copy`);
      console.log(`Site serves /products/${listing.slug}/reviews from the copy: ${res.status}`);
    }
  } finally {
    await copy.close();
  }
} finally {
  if (keep) console.log(`Kept ${copyName}${from ? '' : ` and ${file}`}.`);
  else {
    await admin.unsafe(`drop database if exists ${copyName} with (force)`);
    if (!from) rmSync(file, { force: true });
  }
  await admin.end({ timeout: 5 });
}

console.log(problems.length ? `Drill failed:\n- ${problems.join('\n- ')}` : 'Drill passed: the backup restores whole.');
process.exit(problems.length ? 1 : 0);
