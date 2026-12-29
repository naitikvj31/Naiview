/** Error pages (G03, Q01): where each leads, on the site and on the desk. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inviteMember } from '../../src/modules/staff';
import { deskBrowser, onboard } from '../desk';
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

describe('a desk page the role can’t open', () => {
  it('says which role was refused, as a page of its own', async () => {
    const res = await staff.get('/audit');
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain('<h1 class="h1">You can’t open this page</h1>');
    expect(html).toContain('Moderator can’t open this page. If you need it, ask an admin.');
    expect(html).toContain('Go to the desk home');
    expect(html).toContain('noindex, nofollow');
    expect(html).not.toContain('class="hdr"');
    // One role only, so there is nothing to switch to.
    expect(html).not.toContain('Switch role');
  });

  it('offers to switch when the person holds a role that may', async () => {
    const { url } = await inviteMember(env.deps, { email: 'tavi@naiview.com', name: 'Tavi Desk', roles: ['moderator', 'support'], invitedBy: null });
    const both = await onboard(env, 'tavi@naiview.com', url);
    expect((await both.post('/signin/role', { role: 'support', next: '/' })).status).toBe(303);
    const res = await both.get('/audit');
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain('Support agent can’t open this page. Switch role if one of yours can.');
    expect(html).toContain('href="/signin/role?next=%2Faudit"');
  });
});

describe('a request that can’t be read', () => {
  it('on the site, is kept out of search and leads home', async () => {
    const res = await new Browser(env).get('/products/x%00');
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('We couldn’t read that request');
    expect(html).toContain('noindex, nofollow');
    expect(mainOf(html)).toContain('Go to the home page');
  });

  it('on the desk, leads to the desk home without the public header', async () => {
    const res = await staff.get('/reviews%00');
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Go to the desk home');
    expect(html).not.toContain('class="hdr"');
  });
});

describe('a form too big to read', () => {
  const long = 'x'.repeat(70 * 1024);

  it('on the site, says what to change, with a reference, and leads home', async () => {
    const res = await new Browser(env).postForm('/signin', { email: long });
    expect(res.status).toBe(413);
    const html = await res.text();
    expect(html).toContain('noindex, nofollow');
    const main = mainOf(html);
    expect(main).toContain('That was too much to send');
    expect(main).toContain('Go back and shorten what you wrote, or remove a file, then send it again.');
    expect(main).toContain('Go to the home page');
    expect(main).toMatch(/Reference <span class="ref">NV-/);
  });

  it('on the desk, leads to the desk home without the public header', async () => {
    const res = await staff.postForm('/reviews', { note: long });
    expect(res.status).toBe(413);
    const html = await res.text();
    expect(html).toContain('That was too much to send');
    expect(html).toContain('Go to the desk home');
    expect(html).not.toContain('class="hdr"');
  });

  it('answers anything but a form with the status alone', async () => {
    const res = await env.app.request('http://localhost/signin', { method: 'POST', body: JSON.stringify({ email: long }), headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(413);
    expect(await res.text()).toBe('Too large');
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
