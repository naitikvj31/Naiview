/** Sign-in (section 28), CSRF and redirects (section 15), writing a review (section 48). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviews } from '../../src/modules/reviews/tables';
import { users } from '../../src/modules/identity/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

describe('sign-in with an emailed code', () => {
  it('creates an account, asks for details, then signs in', async () => {
    const b = new Browser(env);
    await b.signIn('meera@kirantraders.example', 'member', 'Meera Iyer');
    expect(b.cookies.get('nv_sid')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b.cookies.get('nv_signed_in')).toBe('1');
    const account = await b.get('/account');
    expect(account.status).toBe(200);
    expect(await account.text()).toContain('Meera');
    const row = (await env.deps.db.select().from(users).where(eq(users.emailDomain, 'kirantraders.example'))).find((u) => u.displayName === 'Meera Iyer')!;
    expect(row.emailEnc).not.toContain('meera');
    expect(row.emailHash).not.toContain('meera');
  });

  it('sets the session cookie HttpOnly and SameSite', async () => {
    const b = new Browser(env);
    await b.get('/signin');
    await b.post('/signin', { email: 'rohit@kirantraders.example', as: 'member' });
    const code = /\b(\d{6})\b/.exec(env.mailer.last()!.text)![1]!;
    const res = await b.post('/signin/code', { code });
    const sid = res.headers.getSetCookie().find((c) => c.startsWith('nv_sid='))!;
    expect(sid).toMatch(/HttpOnly/i);
    expect(sid).toMatch(/SameSite=Lax/i);
  });

  it('answers the same way whether or not an account exists', async () => {
    const known = await new Browser(env).post('/signin', { email: 'ananya@kirantraders.example', as: 'member' });
    const unknown = await new Browser(env).post('/signin', { email: 'nobody-here@kirantraders.example', as: 'member' });
    expect(known.status).toBe(unknown.status);
    expect(known.headers.get('location')).toBe(unknown.headers.get('location'));
  });

  it('pauses sign-in after 5 wrong codes', async () => {
    const b = new Browser(env);
    await b.post('/signin', { email: 'pause-test@kirantraders.example', as: 'member' });
    const real = /\b(\d{6})\b/.exec(env.mailer.last()!.text)![1]!;
    const wrong = real === '000000' ? '111111' : '000000';
    let last = '';
    for (let i = 0; i < 5; i++) last = await (await b.post('/signin/code', { code: wrong })).text();
    expect(last).toMatch(/paused for 15 minutes/);
    const after = await b.post('/signin/code', { code: real });
    expect(after.headers.get('location') ?? '').not.toMatch(/^\/account/);
    expect(b.cookies.has('nv_sid')).toBe(false);
  });

  it('never redirects off-site after signing in', async () => {
    for (const next of ['https://evil.example/x', '//evil.example', '/\\evil.example']) {
      const b = new Browser(env);
      await b.get(`/signin?next=${encodeURIComponent(next)}`);
      await b.post('/signin', { email: 'ananya@kirantraders.example', as: 'member', next });
      const code = /\b(\d{6})\b/.exec(env.mailer.last()!.text)![1]!;
      const res = await b.post('/signin/code', { code });
      expect(res.headers.get('location'), next).toMatch(/^\/(?!\/)/);
      expect(res.headers.get('location'), next).not.toContain('evil.example');
    }
  });

  it('ends the session on sign-out so the old cookie stops working', async () => {
    const b = new Browser(env);
    await b.signIn('vikram@kirantraders.example');
    const token = b.cookies.get('nv_sid')!;
    await b.post('/signout', {});
    const stale = new Browser(env);
    stale.cookies.set('nv_sid', token);
    const res = await stale.get('/account');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/signin/);
  });
});

describe('CSRF protection', () => {
  it('refuses a form from another site', async () => {
    const b = new Browser(env);
    const res = await b.post('/signin', { email: 'x@kirantraders.example' }, { headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });
  it('refuses a form without the token, or with a wrong one', async () => {
    const b = new Browser(env);
    await b.get('/signin');
    expect((await b.post('/signin', { email: 'x@kirantraders.example' }, { csrf: null })).status).toBe(403);
    expect((await b.post('/signin', { email: 'x@kirantraders.example' }, { csrf: 'A'.repeat(43) })).status).toBe(403);
  });
});

describe('writing a review', () => {
  const valid = {
    relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
    rating: '4', part_ease_of_use: '4', part_support: '5', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
    title: 'Good pipeline view for a small team',
    likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
    dislikes: 'Reports need the higher plan and exports lose some formatting.',
    problem: 'We were losing enquiries that came in by phone. Now every enquiry has an owner and a reminder.',
    proof: 'none', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
  };
  const startToken = async (b: Browser, slug: string) => {
    const page = await (await b.get(`/products/${slug}/write`)).text();
    return /name="t" value="([^"]+)"/.exec(page)?.[1] ?? '';
  };

  it('asks for sign-in first, then comes back to the form', async () => {
    const res = await new Browser(env).get('/products/saral-sales/write');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/signin?as=member&next=%2Fproducts%2Fsaral-sales%2Fwrite');
  });

  it('shows every problem at once and keeps what was typed', async () => {
    const b = new Browser(env);
    await b.signIn('kavya@kirantraders.example');
    const t = await startToken(b, 'saral-sales');
    const res = await b.post('/products/saral-sales/write', { ...valid, t, likes: 'Too short', title: '' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('id="error-summary"');
    expect(body).toContain('Too short');
  });

  it('sends a valid review for checking and shows its reference to the writer only', async () => {
    const b = new Browser(env);
    await b.signIn('sneha@kirantraders.example');
    env.clock.advance(5 * 60_000);
    const t = await startToken(b, 'taara-crm');
    env.clock.advance(6 * 60_000);
    const res = await b.post('/products/taara-crm/write', { ...valid, t });
    expect(res.status).toBe(303);
    const sent = res.headers.get('location')!;
    expect(sent).toMatch(/^\/reviews\/sent\/[0-9a-z]{8}$/);
    expect((await b.get(sent)).status).toBe(200);
    const publicId = sent.split('/').pop()!;
    const row = (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, publicId)))[0]!;
    expect(row.status).toBe('in_review'); // launch stage: a person checks every review
    expect((await new Browser(env).get(sent)).status).toBe(303);
    const other = new Browser(env);
    await other.signIn('rahul@kirantraders.example');
    expect((await other.get(sent)).status).toBe(404);
    // A second review of the same product goes back to the first one.
    const again = await b.get('/products/taara-crm/write');
    expect(again.status).toBe(303);
  });

  it('refuses reviews of your own company', async () => {
    const b = new Browser(env);
    await b.signIn('riya@patangcrm.example');
    const res = await b.get('/products/patang-crm/write');
    expect(res.status).toBe(403);
  });
});
