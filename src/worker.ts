/**
 * Cloudflare Workers entry (section 12). Static files are served by Workers Assets before this runs.
 * PostgreSQL goes through Hyperdrive; a connection is opened per request, as Workers require.
 * Migrations run at deploy time, never here.
 *
 * Cloudflare keeps copies of public pages in front of PublicSite, so most visits never reach the database. Those copies
 * are found by path alone, not by host, so the staff desk must never pass through them: the default entry has no cache
 * and picks the site first.
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { createApp, runScheduled } from './app';
import { type AppConfig, loadConfig } from './platform/config';
import { Keyring } from './platform/crypto';
import { createPostgresDb } from './platform/db/client';
import { type Deps, type FileStore, jsonLogger, UnconfiguredMailer } from './platform/deps';

interface Bucket {
  put(key: string, value: Uint8Array): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string): Promise<void>;
}

interface Env {
  ADMIN_URL: string;
  PROOFS: Bucket;
  HYPERDRIVE: { connectionString: string };
  APP_ENV?: string;
  SITE_URL?: string;
  HMAC_KEY?: string;
  ENC_KEY?: string;
  TRUST_STAGE?: string;
  ASSET_VERSION?: string;
}

interface Ctx {
  waitUntil(p: Promise<unknown>): void;
  passThroughOnException(): void;
  readonly props: unknown;
  readonly exports: { PublicSite: { fetch(request: Request): Promise<Response> } };
}

// Config and keys depend only on secrets, so they are built once per isolate.
let cached: { config: AppConfig; keys: Keyring } | null = null;
async function base(env: Env) {
  if (!cached) {
    const config = loadConfig(env as unknown as Record<string, string | undefined>);
    cached = { config, keys: await Keyring.create(config.hmacKey, config.encKey) };
  }
  return cached;
}

const bucketFiles = (bucket: Bucket): FileStore => ({
  put: async (key, bytes) => void (await bucket.put(key, bytes)),
  get: async (key) => {
    const file = await bucket.get(key);
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  },
  delete: (key) => bucket.delete(key),
});

async function open(env: Env): Promise<{ deps: Deps; close: () => Promise<void> }> {
  const { config, keys } = await base(env);
  const handle = createPostgresDb(env.HYPERDRIVE.connectionString, { max: 1 });
  const deps: Deps = { db: handle.db, config, keys, mailer: new UnconfiguredMailer(), files: bucketFiles(env.PROOFS), now: () => new Date(), log: jsonLogger('info') };
  return { deps, close: handle.close };
}

async function answer(request: Request, env: Env, ctx: Omit<Ctx, 'exports'>): Promise<Response> {
  const { deps, close } = await open(env);
  const pending: Promise<unknown>[] = [];
  const app = createApp(deps, { defer: (p) => void pending.push(p) });
  try {
    return await app.fetch(request, env, ctx);
  } finally {
    ctx.waitUntil(Promise.allSettled(pending).then(close));
  }
}

export class PublicSite extends WorkerEntrypoint<Env> {
  fetch(request: Request): Promise<Response> {
    return answer(request, this.env, this.ctx);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const isDesk = new URL(request.url).host === new URL(env.ADMIN_URL).host;
    return isDesk ? answer(request, env, ctx) : ctx.exports.PublicSite.fetch(request);
  },

  /** Every 5 minutes: deliver events a request didn't get to. Hourly: housekeeping (see CRONS in app.tsx). */
  async scheduled(event: { cron: string }, env: Env, ctx: Ctx): Promise<void> {
    const { deps, close } = await open(env);
    ctx.waitUntil(runScheduled(deps, event.cron).finally(close));
  },
};
