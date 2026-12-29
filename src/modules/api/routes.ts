/**
 * /v1 over HTTP. The key in the Authorization header is the only way in: cookies are never read or set here, so a
 * browser that is signed in gets nothing, and no form token is needed. Mounted before anything that reads a session.
 */
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { and, eq, lt } from 'drizzle-orm';
import type { z } from 'zod';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { type AppEnv, clientIp, clientNetwork, type Ctx, ipPrefix } from '../../platform/http/context';
import { hitLimit, pausedFor, startPause } from '../../platform/store';
import { looksPersonal } from '../commerce';
import { type Endpoint, ENDPOINTS, type EndpointId } from './contract';
import { API, IDEMPOTENCY_KEY, PROBLEMS, Refusal } from './domain';
import { HANDLERS } from './handlers';
import { type Caller, callerFor } from './keys';
import { apiRequests } from './tables';

type Json = Record<string, unknown>;

/** RFC 9457 problem details, with a code that never changes and the id support can look up. */
function answerProblem(c: Ctx, r: Refusal): Response {
  const p = PROBLEMS[r.code];
  const { detail, errors, retryAfterSec } = r.more;
  c.header('Content-Type', 'application/problem+json');
  if (p.status === 401) c.header('WWW-Authenticate', 'Bearer');
  if (retryAfterSec) c.header('Retry-After', String(retryAfterSec));
  return c.body(
    JSON.stringify({ type: `${c.var.deps.config.siteUrl}/developers#${r.code.replace(/_/g, '-')}`, title: p.title, status: p.status, detail: detail ?? p.fix, code: r.code, request_id: c.var.requestId, ...(errors ? { errors } : {}) }),
    p.status,
  );
}

async function signedIn(c: Ctx): Promise<Caller> {
  const { deps } = c.var;
  const sent = c.req.header('authorization');
  if (!sent) throw new Refusal('missing_key');
  const caller = await callerFor(deps, /^Bearer (\S+)$/i.exec(sent)?.[1] ?? '');
  if (caller) return caller;
  // Counted for wrong keys only, so a business behind a shared address is never slowed by someone else's guesses.
  const now = deps.now();
  const network = ipPrefix(clientIp(c));
  const wait = await pausedFor(deps.db, `api-slow:${network}`, API.slowdownSec, now);
  if (wait) throw new Refusal('too_many_bad_keys', { retryAfterSec: wait });
  const { count } = await hitLimit(deps.db, `api-miss:${network}`, API.badKeysPerMinute, 60, now);
  if (count >= API.badKeysPerMinute) await startPause(deps.db, `api-slow:${network}`, now);
  throw new Refusal('invalid_key');
}

async function countRequest(c: Ctx, keyId: string): Promise<void> {
  const { deps } = c.var;
  const hit = await hitLimit(deps.db, `api:${keyId}`, API.perMinute, 60, deps.now());
  c.header('RateLimit-Limit', String(API.perMinute));
  c.header('RateLimit-Remaining', String(Math.max(0, API.perMinute - hit.count)));
  c.header('RateLimit-Reset', String(hit.retryAfterSec));
  if (!hit.ok) throw new Refusal('rate_limited', { retryAfterSec: hit.retryAfterSec });
}

function check(schema: z.ZodObject, value: unknown): Json {
  const res = schema.safeParse(value);
  if (res.success) return res.data;
  const errors: FieldError[] = res.error.issues.flatMap((i) =>
    i.code === 'unrecognized_keys' ? i.keys.slice(0, 20).map((k) => ({ field: k.slice(0, 40), message: 'We don’t know this field. Remove it.' })) : [{ field: i.path.join('.') || 'body', message: i.path.length ? i.message : 'Send one JSON object.' }],
  );
  throw new Refusal('invalid_fields', { errors });
}

/** A field sent twice is refused rather than one of the two being picked quietly. */
function queryOf(c: Ctx): Json {
  const all = c.req.queries();
  const twice = Object.keys(all).filter((k) => all[k]!.length > 1);
  if (twice.length) throw new Refusal('invalid_fields', { errors: twice.map((k) => ({ field: k.slice(0, 40), message: 'Send this once.' })) });
  return c.req.query();
}

async function bodyOf(c: Ctx): Promise<string> {
  if (!/^application\/json\s*(;|$)/i.test(c.req.header('content-type') ?? '')) throw new Refusal('unsupported_media_type');
  return c.req.text();
}

function readJson(text: string): Json {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Refusal('invalid_json');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Refusal('invalid_json');
  return v as Json;
}

type Work = (id: string) => Promise<Json>;

/**
 * Runs a POST once for its Idempotency-Key. The first good answer is kept and given again; a refused request changed
 * nothing, so it isn't kept and can be fixed and sent again. One cut off half-way is finished under its first id.
 */
async function once(deps: Deps, o: { keyId: string; path: string; idempotencyKey: string; text: string; status: number; prepare: () => Work }): Promise<{ status: number; answer: Json; replayed: boolean }> {
  const { db } = deps;
  const now = deps.now();
  const requestHash = await deps.keys.hash('api-request', o.idempotencyKey);
  const bodyHash = await deps.keys.hash('api-body', `${o.path}\n${o.text}`);
  const mine = and(eq(apiRequests.keyId, o.keyId), eq(apiRequests.requestHash, requestHash));
  await db.delete(apiRequests).where(and(mine, lt(apiRequests.createdAt, new Date(now.getTime() - API.replayHours * 3_600_000))));
  const [before] = await db.select().from(apiRequests).where(mine);
  if (before && before.bodyHash !== bodyHash) throw new Refusal('idempotency_key_reused');
  if (before?.status && before.answer) return { status: before.status, answer: before.answer, replayed: true };

  const work = o.prepare();
  const busy = new Refusal('request_in_progress', { retryAfterSec: 5 });
  const stuck = new Date(now.getTime() - API.stuckSec * 1000);
  let id = uuidv7(now.getTime());
  if (before) {
    const [taken] = await db.update(apiRequests).set({ claimedAt: now }).where(and(mine, lt(apiRequests.claimedAt, stuck))).returning({ id: apiRequests.id });
    if (!taken) throw busy;
    id = taken.id;
  } else {
    const [added] = await db.insert(apiRequests).values({ keyId: o.keyId, requestHash, id, bodyHash, createdAt: now, claimedAt: now }).onConflictDoNothing().returning({ id: apiRequests.id });
    if (!added) throw busy;
  }
  try {
    const answer = await work(id);
    await db.update(apiRequests).set({ status: o.status, answer }).where(mine);
    return { status: o.status, answer, replayed: false };
  } catch (err) {
    if (err instanceof Refusal) await db.delete(apiRequests).where(mine);
    // Our own failure: free for a retry at once, under the same id, whatever was already done.
    else await db.update(apiRequests).set({ claimedAt: new Date(0) }).where(mine);
    throw err;
  }
}

async function serve(c: Ctx, name: EndpointId, e: Endpoint): Promise<Response> {
  const { deps } = c.var;
  const caller = await signedIn(c);
  await countRequest(c, caller.key.id);
  if (!caller.key.scopes.includes(e.scope)) throw new Refusal('missing_scope', { detail: `This needs the scope ${e.scope}.` });
  const run = (id: string, body: Json | null): Promise<Json> => {
    // Each handler gets what its own schemas gave back, which the types can't follow through a loop.
    const handler = HANDLERS[name] as unknown as (call: unknown, input: unknown) => Promise<Json>;
    return handler({ deps, caller, country: clientNetwork(c).country, id }, { params, query, body });
  };
  const paramsRead = e.params.safeParse(c.req.param());
  // An id of the wrong shape is simply not there.
  if (!paramsRead.success) throw new Refusal('not_found');
  const params = paramsRead.data;
  const query = check(e.query, queryOf(c));
  if (!e.body) return c.json(await run('', null), e.status);

  const schema = e.body;
  const idempotencyKey = c.req.header('idempotency-key') ?? '';
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) throw new Refusal('idempotency_key_required');
  const text = await bodyOf(c);
  const res = await once(deps, {
    keyId: caller.key.id,
    path: c.req.path,
    idempotencyKey,
    text,
    status: e.status,
    prepare: () => {
      const raw = readJson(text);
      if (name === 'post_conversion') {
        const known = Object.keys(e.body!.shape);
        const personal = Object.entries(raw).filter(([k, v]) => looksPersonal(known.includes(k) ? '' : k, v));
        // Named but never repeated: the value may be the person.
        if (personal.length) throw new Refusal('personal_data_not_allowed', { errors: personal.slice(0, 20).map(([k]) => ({ field: known.includes(k) || /^[a-z_ -]{1,40}$/i.test(k) ? k : 'body', message: PROBLEMS.personal_data_not_allowed.fix })) });
      }
      const body = check(schema, raw);
      return (id) => run(id, body);
    },
  });
  if (res.replayed) c.header('Idempotent-Replayed', 'true');
  return c.json(res.answer, res.status as 200 | 201);
}

/** `failed` notes a crash the way the rest of the site does. */
export function apiRoutes(o: { failed: (c: Ctx, err: unknown) => Promise<void> }) {
  const r = new Hono<AppEnv>();
  const all = Object.entries(ENDPOINTS) as [EndpointId, Endpoint][];
  const small = bodyLimit({ maxSize: API.bodyBytes, onError: (c: Context) => answerProblem(c as Ctx, new Refusal('body_too_large')) });
  for (const [name, e] of all) r.on(e.method.toUpperCase(), e.path.replace(/\{(\w+)\}/g, ':$1'), small, (c) => serve(c, name, e));
  for (const path of new Set(all.map(([, e]) => e.path))) {
    const methods = all.filter(([, e]) => e.path === path).map(([, e]) => (e.method === 'get' ? 'GET, HEAD' : 'POST'));
    r.all(path.replace(/\{(\w+)\}/g, ':$1'), (c) => {
      c.header('Allow', methods.join(', '));
      return answerProblem(c, new Refusal('method_not_allowed'));
    });
  }
  r.all('/v1', (c) => answerProblem(c, new Refusal('not_found')));
  r.all('/v1/*', (c) => answerProblem(c, new Refusal('not_found')));
  r.onError(async (err, c) => {
    if (err instanceof Refusal) return answerProblem(c, err);
    await o.failed(c, err);
    return answerProblem(c, new Refusal('server_error'));
  });
  return r;
}
