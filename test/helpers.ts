/** Test setup: in-memory PostgreSQL with the sample data, a fixed clock, and a cookie-keeping browser. */
import { seedSampleData, type SampleSummary } from '../scripts/sample-data';
import { createApp, createEventBus, recipientZone } from '../src/app';
import { loadConfig } from '../src/platform/config';
import { Keyring } from '../src/platform/crypto';
import { createPgliteDb } from '../src/platform/db/node';
import { type Deps, type LogLevel, MemoryEdge, MemoryFiles, MemoryMailer } from '../src/platform/deps';
import { LocalDns } from '../src/platform/dns';
import { localLeaks } from '../src/platform/password';
import { MemoryHooks } from '../src/platform/webhooks';

export const ORIGIN = 'http://localhost';
export const DESK = 'http://desk.localhost';

export interface TestEnv {
  app: ReturnType<typeof createApp>;
  deps: Deps;
  mailer: MemoryMailer;
  files: MemoryFiles;
  edge: MemoryEdge;
  hooks: MemoryHooks;
  clock: { now: Date; advance(ms: number): void };
  sample: SampleSummary;
  logs: { level: LogLevel; msg: string; fields?: Record<string, unknown> }[];
  close(): Promise<void>;
}

export async function makeEnv(env: Record<string, string> = {}): Promise<TestEnv> {
  const handle = await createPgliteDb();
  const config = loadConfig({ APP_ENV: 'test', SITE_URL: ORIGIN, ...env });
  const mailer = new MemoryMailer();
  const files = new MemoryFiles();
  const edge = new MemoryEdge();
  const hooks = new MemoryHooks();
  const clock = {
    now: new Date('2026-12-21T06:00:00.000Z'),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms);
    },
  };
  const logs: TestEnv['logs'] = [];
  const deps: Deps = {
    db: handle.db,
    config,
    keys: await Keyring.create(config.hmacKey, config.encKey),
    mailer,
    zoneOf: recipientZone,
    files,
    edge,
    leaks: localLeaks,
    dns: new LocalDns(),
    hooks,
    now: () => clock.now,
    log: (level, msg, fields) => void logs.push({ level, msg, fields }),
  };
  const sample = await seedSampleData(deps);
  const bus = createEventBus();
  await bus.drainAll(deps);
  const app = createApp(deps, { bus, defer: 'inline' });
  return { app, deps, mailer, files, edge, hooks, clock, sample, logs, close: () => handle.close() };
}

let ipCounter = 10;

/** Keeps cookies like a browser, sends Origin, and fills in the CSRF field for forms. */
export class Browser {
  readonly cookies = new Map<string, string>();
  // Each browser on its own /24, as people are: one shared network would look like a review farm to the checks.
  readonly ip = `198.18.${ipCounter % 250}.${1 + (Math.floor(ipCounter++ / 250) % 250)}`;

  constructor(
    private readonly env: TestEnv,
    private readonly headers: Record<string, string> = {},
    /** The site this browser is on. Each site keeps its own cookies, as in a real browser. */
    readonly origin: string = ORIGIN,
  ) {}

  private url(path: string): string {
    return new URL(path, this.origin).toString();
  }

  private cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private keep(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';');
      const eq = pair!.indexOf('=');
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      const expired = attrs.some((a) => /max-age=0/i.test(a) || /expires=thu, 01 jan 1970/i.test(a));
      if (expired || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async get(path: string, headers: Record<string, string> = {}): Promise<Response> {
    const res = await this.env.app.request(this.url(path), {
      headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130', 'cf-connecting-ip': this.ip, cookie: this.cookieHeader(), ...this.headers, ...headers },
    });
    this.keep(res);
    return res;
  }

  /** Posts a form like a browser would. Gets a CSRF cookie first if there isn't one. Pairs send a name more than once. */
  async post(path: string, form: Record<string, string> | [string, string][], opts: { headers?: Record<string, string>; csrf?: string | null } = {}): Promise<Response> {
    if (opts.csrf === undefined && !this.cookies.has('nv_csrf')) await this.get('/signin');
    const csrf: [string, string][] = opts.csrf === null ? [] : [['_csrf', opts.csrf ?? this.cookies.get('nv_csrf') ?? '']];
    const body = new URLSearchParams([...csrf, ...(Array.isArray(form) ? form : Object.entries(form))]);
    const res = await this.env.app.request(this.url(path), {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: this.origin,
        'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130',
        'cf-connecting-ip': this.ip,
        cookie: this.cookieHeader(),
        ...this.headers,
        ...opts.headers,
      },
    });
    this.keep(res);
    return res;
  }

  /** Posts a form that can carry a file, as a browser does for multipart forms. */
  async postForm(path: string, form: Record<string, string>, file?: File | File[], field = 'proof'): Promise<Response> {
    if (!this.cookies.has('nv_csrf')) await this.get('/signin');
    const body = new FormData();
    for (const [k, v] of Object.entries({ _csrf: this.cookies.get('nv_csrf') ?? '', ...form })) body.set(k, v);
    for (const f of [file ?? []].flat()) body.append(field, f);
    const res = await this.env.app.request(this.url(path), {
      method: 'POST',
      body,
      headers: { origin: this.origin, 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130', 'cf-connecting-ip': this.ip, cookie: this.cookieHeader(), ...this.headers },
    });
    this.keep(res);
    return res;
  }

  /** Posts JSON the way the desk's script does, with the CSRF token in a header. */
  async postJson(path: string, data: unknown): Promise<Response> {
    if (!this.cookies.has('nv_csrf')) await this.get('/signin');
    const res = await this.env.app.request(this.url(path), {
      method: 'POST',
      body: JSON.stringify(data),
      headers: {
        'content-type': 'application/json',
        origin: this.origin,
        'x-csrf-token': this.cookies.get('nv_csrf') ?? '',
        'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130',
        'cf-connecting-ip': this.ip,
        cookie: this.cookieHeader(),
        ...this.headers,
      },
    });
    this.keep(res);
    return res;
  }

  /** Full sign-in with the emailed code. New accounts fill in their details. */
  async signIn(email: string, as: 'member' | 'business' = 'member', name = 'Test Person'): Promise<void> {
    await this.get(`/signin?as=${as}`);
    const sent = await this.post('/signin', { email, as });
    if (sent.status !== 303) throw new Error(`sign-in request failed: ${sent.status}`);
    const code = /\b(\d{6})\b/.exec(this.env.mailer.lastTo(email, 'A01', 'F01')?.text ?? '')?.[1];
    if (!code) throw new Error('no code was emailed');
    const verified = await this.post('/signin/code', { code });
    const to = verified.headers.get('location') ?? '';
    if (to.startsWith('/account/details')) {
      const next = new URL(to, ORIGIN).searchParams.get('next') ?? '/account';
      const done = await this.post('/account/details', {
        name, display: 'first_initial', terms: 'yes', adult: 'yes', as, next,
        ...(as === 'business' ? { company: 'Test Company', website: email.split('@')[1]! } : {}),
      });
      if (done.status !== 303) throw new Error(`details failed: ${done.status} ${await done.text()}`);
    }
  }
}

export function metaOf(html: string) {
  const pick = (re: RegExp) => re.exec(html)?.[1] ?? null;
  const decode = (s: string | null) => s?.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>') ?? null;
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>);
  return {
    title: decode(pick(/<title>([^<]*)<\/title>/)),
    description: decode(pick(/<meta name="description" content="([^"]*)"/)),
    canonical: pick(/<link rel="canonical" href="([^"]*)"/),
    robots: pick(/<meta name="robots" content="([^"]*)"/),
    ld,
  };
}

/** The same deps, but the first email of this kind fails to send. */
export function failFirst(deps: Deps, kind: string): Deps {
  let failed = false;
  return {
    ...deps,
    mailer: {
      async send(m) {
        if (m.kind === kind && !failed) {
          failed = true;
          throw new Error('mail service refused it');
        }
        await deps.mailer.send(m);
      },
    },
  };
}
