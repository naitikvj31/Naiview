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
import { createApp, recipientZone, runScheduled } from './app';
import { type AppConfig, loadConfig } from './platform/config';
import { Keyring } from './platform/crypto';
import { createPostgresDb } from './platform/db/client';
import { type Deps, type EdgeCache, type FileStore, jsonLogger } from './platform/deps';
import { mailerFor } from './platform/mail';
import { humanCheckFor } from './platform/human';
import { dnsFor } from './platform/dns';
import { leakCheckFor } from './platform/password';
import { paymentsFor } from './platform/payments';
import { fetchHooks, ownHosts } from './platform/webhooks';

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
  readonly exports: { PublicSite: { fetch(request: Request): Promise<Response>; purge(tags: string[]): Promise<void> } };
}

/** Workers Cache: each entry point has its own, so only PublicSite can purge the copies kept in front of it. */
interface WorkerCache {
  purge(o: { tags: string[] }): Promise<{ success: boolean; errors?: { code: number; message: string }[] }>;
}

async function purgeCache(cache: WorkerCache, tags: string[]): Promise<void> {
  const result = await cache.purge({ tags });
  // Thrown, the event that asked for it is tried again later.
  if (!result.success) throw new Error(`cache purge failed: ${(result.errors ?? []).map((e) => e.code).join(', ')}`);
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

async function open(env: Env, edge: EdgeCache): Promise<{ deps: Deps; close: () => Promise<void> }> {
  const { config, keys } = await base(env);
  const handle = createPostgresDb(env.HYPERDRIVE.connectionString, { max: 1 });
  const deps: Deps = { db: handle.db, config, keys, mailer: mailerFor(config), zoneOf: recipientZone, files: bucketFiles(env.PROOFS), edge, human: humanCheckFor(config), leaks: leakCheckFor(config), dns: dnsFor(config), hooks: fetchHooks(ownHosts(config)), payments: paymentsFor(config), now: () => new Date(), log: jsonLogger('info') };
  return { deps, close: handle.close };
}

async function answer(request: Request, env: Env, ctx: Omit<Ctx, 'exports'>, edge: EdgeCache): Promise<Response> {
  const { deps, close } = await open(env, edge);
  const pending: Promise<unknown>[] = [];
  const app = createApp(deps, { defer: (p) => void pending.push(p) });
  try {
    return await app.fetch(request, env, ctx);
  } finally {
    ctx.waitUntil(Promise.allSettled(pending).then(close));
  }
}

export class PublicSite extends WorkerEntrypoint<Env> {
  private get edge(): EdgeCache {
    const cache = (this.ctx as unknown as { cache: WorkerCache }).cache;
    return { purge: (tags) => purgeCache(cache, tags) };
  }

  fetch(request: Request): Promise<Response> {
    return answer(request, this.env, this.ctx, this.edge);
  }

  /** Called by the default entry, which serves the desk and runs the crons, when a public page must change now. */
  purge(tags: string[]): Promise<void> {
    return this.edge.purge(tags);
  }
}

/** The desk and the crons reach PublicSite's copies through it. */
const viaPublicSite = (ctx: Ctx): EdgeCache => ({ purge: (tags) => ctx.exports.PublicSite.purge(tags) });

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const isDesk = new URL(request.url).host === new URL(env.ADMIN_URL).host;
    return isDesk ? answer(request, env, ctx, viaPublicSite(ctx)) : ctx.exports.PublicSite.fetch(request);
  },

  /** Every 5 minutes: deliver events a request didn't get to. Hourly: housekeeping (see CRONS in app.tsx). */
  async scheduled(event: { cron: string }, env: Env, ctx: Ctx): Promise<void> {
    const { deps, close } = await open(env, viaPublicSite(ctx));
    ctx.waitUntil(runScheduled(deps, event.cron).finally(close));
  },
};
