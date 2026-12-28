/** Local server: Node + PGlite (or DATABASE_URL), console email, files from public/. */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createMiddleware } from 'hono/factory';
import { createApp, recipientZone } from './app';
import { loadConfig } from './platform/config';
import { Keyring } from './platform/crypto';
import { openDatabase } from './platform/db/node';
import { ConsoleMailer, type Deps, type FileStore, jsonLogger, type Mailer, noEdgeCache } from './platform/deps';
import { mailerFor } from './platform/mail';
import type { AppEnv } from './platform/http/context';
import { humanCheckFor } from './platform/human';
import { dnsFor } from './platform/dns';
import { leakCheckFor } from './platform/password';
import { MemoryHooks, ownHosts } from './platform/webhooks';
import { nodeHooks } from './platform/webhooks-node';
import { startCrons } from './crons';

// The asset version follows the file contents, so a changed stylesheet is never served from a stale cache.
const assetHash = createHash('sha256')
  .update(readFileSync('public/assets/app.css'))
  .update(readFileSync('public/assets/app.js'))
  .update(readFileSync('public/assets/passkey.js'))
  .update(readFileSync('public/assets/votes.js'))
  .update(readFileSync('public/assets/business.css'))
  .update(readFileSync('public/assets/business.js'))
  .update(readFileSync('public/assets/zone.js'))
  .update(readFileSync('public/assets/hi.css'))
  .update(readFileSync('public/assets/hi.js'))
  .digest('hex')
  .slice(0, 10);
const config = loadConfig({ APP_ENV: 'development', SITE_URL: `http://localhost:${process.env.PORT ?? 8787}`, ASSET_VERSION: assetHash, ...process.env });
const handle = await openDatabase(process.env.DATABASE_URL, process.env.PGLITE_DIR ?? '.data/pg');
/** End-to-end tests read sign-in codes from this file. Development only: production never prints mail. */
function devMailer(): Mailer {
  const printer = new ConsoleMailer();
  const file = process.env.MAIL_LOG;
  return {
    async send(m) {
      await printer.send(m);
      if (file) appendFileSync(file, `${JSON.stringify({ to: m.to, kind: m.kind, subject: m.subject, text: m.text })}\n`);
    },
  };
}

/** Proof files, already encrypted, in a folder next to the local database. */
function folderFiles(dir: string): FileStore {
  return {
    put: async (key, bytes) => {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, key), bytes);
    },
    get: (key) => readFile(join(dir, key)).then((b) => new Uint8Array(b), () => null),
    delete: (key) => rm(join(dir, key), { force: true }),
  };
}

const log = jsonLogger(process.env.LOG_LEVEL === 'debug' ? 'debug' : 'info');
const deps: Deps = {
  db: handle.db,
  config,
  keys: await Keyring.create(config.hmacKey, config.encKey),
  // Codes are printed to the terminal in development; production must configure a real provider.
  mailer: config.env === 'production' ? mailerFor(config) : devMailer(),
  zoneOf: recipientZone,
  files: folderFiles(`${process.env.PGLITE_DIR ?? '.data/pg'}-proofs`),
  edge: noEdgeCache,
  human: humanCheckFor(config),
  leaks: leakCheckFor(config),
  dns: dnsFor(config),
  hooks: config.env === 'production' ? nodeHooks(ownHosts(config)) : new MemoryHooks(),
  now: () => new Date(),
  log,
};

// Versioned files (?v=…) never change, so browsers may keep them for a year.
const staticFiles = serveStatic({ root: './public' });
const assets = createMiddleware<AppEnv>(async (c, next) => {
  const versioned = new URL(c.req.url).searchParams.has('v') || c.req.path.startsWith('/assets/fonts/');
  const res = await staticFiles(c, next);
  if (res instanceof Response && res.ok) {
    res.headers.set('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    return res;
  }
  return res;
});

const app = createApp(deps, { assets, defer: (p) => void p });
const crons = startCrons(deps);
const port = Number(process.env.PORT ?? 8787);
const server = serve({ fetch: app.fetch, port }, () => log('info', 'NaiView is running', { url: config.siteUrl }));

let stopping = false;
const stop = async () => {
  // Ctrl-C can reach this process twice: from the terminal and from the runner above it.
  if (stopping) return;
  stopping = true;
  server.close();
  await crons.stop();
  await handle.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
