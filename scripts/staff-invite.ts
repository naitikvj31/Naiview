/**
 * Invites someone to the staff desk and prints their one-time onboarding link (valid 5 days).
 * This is how the first admin gets in; after that, admins add people on the desk’s Team page.
 *
 *   npm run staff:invite -- --email meera@naiview.com --name "Meera Iyer" --roles moderator,senior_moderator
 *
 * Repeat the three flags to invite several people at once.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/platform/config';
import { Keyring } from '../src/platform/crypto';
import { openDatabase } from '../src/platform/db/node';
import { type Deps, jsonLogger, MemoryFiles, noEdgeCache, UnconfiguredMailer } from '../src/platform/deps';
import { inviteMember, ROLES, type StaffRole } from '../src/modules/staff';
import { leakCheckFor } from '../src/platform/password';

const { values } = parseArgs({ options: { email: { type: 'string', multiple: true }, name: { type: 'string', multiple: true }, roles: { type: 'string', multiple: true } } });
const emails = values.email ?? [];
const people = emails.map((email, i) => ({ email, name: values.name?.[i], roles: (values.roles?.[i] ?? '').split(',').map((r) => r.trim()).filter(Boolean) }));
const unknown = people.flatMap((p) => p.roles.filter((r) => !(ROLES as readonly string[]).includes(r)));
if (!people.length || values.name?.length !== emails.length || values.roles?.length !== emails.length || people.some((p) => !p.name || !p.roles.length) || unknown.length) {
  console.error(`Usage: npm run staff:invite -- --email you@company --name "Full Name" --roles ${ROLES.join(',')}`);
  if (unknown.length) console.error(`Unknown roles: ${unknown.join(', ')}`);
  process.exit(1);
}

const config = loadConfig({ APP_ENV: 'development', SITE_URL: `http://localhost:${process.env.PORT ?? 8787}`, ...process.env });
const handle = await openDatabase(process.env.DATABASE_URL, process.env.PGLITE_DIR ?? '.data/pg');
const deps: Deps = {
  db: handle.db,
  config,
  keys: await Keyring.create(config.hmacKey, config.encKey),
  mailer: new UnconfiguredMailer(),
  zoneOf: async () => null,
  files: new MemoryFiles(),
  edge: noEdgeCache,
  leaks: leakCheckFor(config),
  now: () => new Date(),
  log: jsonLogger('warn'),
};
try {
  for (const p of people) {
    const { url } = await inviteMember(deps, { email: p.email, name: p.name!, roles: p.roles as StaffRole[], invitedBy: null });
    console.log(`Invitation for ${p.name}. Open this link once, signed in as ${p.email}; it works for 5 days:\n${url}`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  await handle.close();
}
