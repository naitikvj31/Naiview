/** Join NaiView (J01): only the roles that exist, with the sign-in facts the code enforces. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_DAYS } from '../../src/modules/identity/domain';
import { STAFF } from '../../src/modules/staff/domain';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

describe('/join', () => {
  it('is public, cached, indexed, and linked from sign-in and the sitemap', async () => {
    const b = new Browser(env);
    const res = await b.get('/join');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    const html = await res.text();
    const meta = metaOf(html);
    expect(meta.robots).toBe('index, follow');
    expect(meta.canonical).toBe('http://localhost/join');
    expect(await (await b.get('/signin')).text()).toContain('href="/join"');
    expect(await (await b.get('/sitemaps/core.xml')).text()).toContain('http://localhost/join');
  });

  it('offers only the roles that are built, each with a way in that works', async () => {
    const b = new Browser(env);
    const html = await (await b.get('/join')).text();
    for (const role of ['Buyer or reviewer', 'Business owner or marketer', 'Agency', 'Developer', 'NaiView team']) expect(html).toContain(role);
    for (const later of ['Sales rep', 'partner', 'Google', 'LinkedIn', 'GitHub', 'Microsoft']) expect(html).not.toContain(later);
    for (const href of ['/signin?as=member', '/business/claim', '/developers']) {
      expect(html).toContain(`href="${href}"`);
      expect((await b.get(href)).status).toBe(200);
    }
    // An agency signs in first, then sets up.
    expect(html).toContain('href="/business/agency"');
    expect((await b.get('/business/agency')).headers.get('location')).toMatch(/^\/signin\?.*agency/);
    // The team has no sign-up link on the public site.
    expect(html).not.toContain('href="/signin?as=team"');
  });

  it('states the session lengths the code uses', async () => {
    const html = await (await new Browser(env).get('/join')).text();
    expect(html).toContain(`After ${SESSION_DAYS} days`);
    expect(html).toContain(`After ${STAFF.maxHours} hours, or ${STAFF.idleMinutes} idle minutes`);
  });
});
