/** Every site link in an email that real actions send opens a page the app has: no dead links in people's inboxes. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type EmailContext, type EmailSpec, renderEmail } from '../../src/views/email/layout';
import { createEventBus, createSite } from '../../src/app';
import { EMAILS, type EmailKey } from '../../src/views/email/templates';
import { makeEnv, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const ctx: EmailContext = { siteUrl: ORIGIN, adminUrl: 'https://admin.naiview.com', logoUrl: `${ORIGIN}/assets/email-logo.png`, address: 'NaiView, India' };

/** A route pattern as a regex: `:name` is one segment, `:name{re}` its own regex, `*` anything. */
const toRegex = (path: string) =>
  new RegExp(
    `^${path
      .split('/')
      .map((part) => {
        const own = /^:[A-Za-z]+\{(.+)\}\??$/.exec(part);
        if (own) return own[1]!;
        if (part.startsWith(':')) return '[^/]+';
        if (part === '*') return '.*';
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/')}$`,
  );

describe('links in emails', () => {
  it('each goes to a page the app serves', () => {
    const pages = createSite(env.deps, {}, createEventBus()).routes.filter((r) => r.method === 'GET' && r.path !== '*' && !r.path.endsWith('/*')).map((r) => toRegex(r.path));
    const missing: string[] = [];
    for (const k of Object.keys(EMAILS) as EmailKey[]) {
      const t = EMAILS[k] as unknown as { status: string; sample: object; build: (v: unknown, c: EmailContext) => EmailSpec };
      if (t.status === 'Later' || t.status === 'Off') continue;
      const mail = renderEmail(t.build(t.sample, ctx), ctx);
      for (const m of mail.html.matchAll(/href="http:\/\/localhost(\/[^"#?]*)/g)) {
        const path = m[1]!;
        if (path.startsWith('/assets/')) continue;
        if (!pages.some((re) => re.test(path))) missing.push(`${k}: ${path}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
