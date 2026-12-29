/** Error pages (G03, Q01): where each leads, on the site and on the desk. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let staff: Browser;

beforeAll(async () => {
  env = await makeEnv();
  staff = await deskBrowser(env, 'erra', 'Erra Desk', 'moderator');
});
afterAll(() => env.close());

/** The page itself, without the header and footer every page has. */
const mainOf = (html: string) => html.split('<main')[1]!.split('</main>')[0]!;

describe('a page that isn’t there', () => {
  it('on the site, leads to the home page, search and help', async () => {
    const res = await new Browser(env).get('/no-such-page');
    expect(res.status).toBe(404);
    const main = mainOf(await res.text());
    expect(main).toContain('We couldn’t find that page');
    expect(main).toContain('href="/search"');
    expect(main).toContain('href="/help"');
    expect(main).toContain('Open search');
    expect(main).toContain('Help center');
  });

  it('on the desk, leads to the desk home, without the public header and its links', async () => {
    const res = await staff.get('/no-such-page');
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('Go to the desk home');
    expect(html).not.toContain('class="hdr"');
    expect(html).not.toContain('href="/categories"');
    expect(html).not.toContain('href="/search"');
  });
});

describe('a server error', () => {
  it('points to the status page', async () => {
    await env.deps.db.execute(sql`alter table catalog.listings rename to listings_away`);
    try {
      const res = await new Browser(env).get('/products/patang-crm/reviews');
      expect(res.status).toBe(500);
      const main = mainOf(await res.text());
      expect(main).toContain('href="/status"');
      expect(main).toContain('Status page');
    } finally {
      await env.deps.db.execute(sql`alter table catalog.listings_away rename to listings`);
    }
  });
});
