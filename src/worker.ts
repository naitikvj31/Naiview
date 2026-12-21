/**
 * Cloudflare Workers entry (section 12). Static files are served by Workers Assets before this runs.
 * PostgreSQL goes through Hyperdrive; a connection is opened per request, as Workers require.
 * Migrations run at deploy time, never here.
 */
import { createApp, runScheduled } from './app';
import { type AppConfig, loadConfig } from './platform/config';
import { Keyring } from './platform/crypto';
import { createPostgresDb } from './platform/db/client';
import { type Deps, jsonLogger, UnconfiguredMailer } from './platform/deps';

interface Env {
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

async function open(env: Env): Promise<{ deps: Deps; close: () => Promise<void> }> {
  const { config, keys } = await base(env);
  const handle = createPostgresDb(env.HYPERDRIVE.connectionString, { max: 1 });
  const deps: Deps = { db: handle.db, config, keys, mailer: new UnconfiguredMailer(), now: () => new Date(), log: jsonLogger('info') };
  return { deps, close: handle.close };
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const { deps, close } = await open(env);
    const pending: Promise<unknown>[] = [];
    const app = createApp(deps, { defer: (p) => void pending.push(p) });
    try {
      return await app.fetch(request, env, ctx);
    } finally {
      ctx.waitUntil(Promise.allSettled(pending).then(close));
    }
  },

  /** Every 5 minutes: deliver events a request didn't get to. Hourly: housekeeping (see CRONS in app.tsx). */
  async scheduled(event: { cron: string }, env: Env, ctx: Ctx): Promise<void> {
    const { deps, close } = await open(env);
    ctx.waitUntil(runScheduled(deps, event.cron).finally(close));
  },
};
