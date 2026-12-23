/** Suggestions for you (K06): products to review next, from the member's own activity only. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { reviewProofs, reviews } from '../../src/modules/reviews/tables';
import { suggestionHides } from '../../src/modules/shortlists/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/account/suggestions';
let env: TestEnv;
let b: Browser;
let userId: string;

const idOf = async (slug: string) => (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug)))[0]!.id;

beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
  // Works at Saral Sales: its own product must never be suggested.
  await b.signIn('nisha@saralsales.example', 'member', 'Nisha Rao');
  userId = (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'nisha@saralsales.example'))))[0]!.id;
  for (const slug of ['patang-crm', 'saral-sales', 'saral-books', 'meghdoot-crm']) expect((await b.post('/account/shortlist/add', { slug })).status).toBe(303);
});
afterAll(() => env.close());

describe('suggestions for you', () => {
  it('is linked from the account page and lists shortlisted products not yet reviewed, never one’s own company', async () => {
    expect(await (await b.get('/account')).text()).toContain(`href="${PAGE}"`);
    const res = await b.get(PAGE);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Suggestions for you');
    for (const slug of ['patang-crm', 'saral-books', 'meghdoot-crm']) expect(html).toContain(`href="/products/${slug}/write"`);
    expect(html).not.toContain('href="/products/saral-sales/write"');
    expect(html).toContain('On your shortlist');
  });

  it('puts proof added to an unsent review first, and drops products already reviewed or not taking reviews', async () => {
    await env.deps.db.insert(reviewProofs).values({ id: uuidv7(), authorId: userId, listingId: await idOf('neev-crm'), contentType: 'image/png', size: 10, storeKey: `t/${uuidv7()}`, keyBox: 'x', createdAt: env.clock.now });
    const [one] = await env.deps.db.select().from(reviews).limit(1);
    await env.deps.db.update(reviews).set({ authorId: userId }).where(eq(reviews.id, one!.id));
    const reviewedSlug = (await env.deps.db.select({ slug: listings.slug }).from(listings).where(eq(listings.id, one!.listingId)))[0]!.slug;
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.slug, 'meghdoot-crm'));
    const html = await (await b.get(PAGE)).text();
    expect(html.indexOf('href="/products/neev-crm/write"')).toBeGreaterThan(-1);
    expect(html.indexOf('href="/products/neev-crm/write"')).toBeLessThan(html.indexOf('href="/products/saral-books/write"'));
    expect(html).toContain('You added proof and didn’t send the review');
    expect(html).not.toContain(`href="/products/${reviewedSlug}/write"`);
    expect(html).not.toContain('href="/products/meghdoot-crm/write"');
    await env.deps.db.update(listings).set({ state: 'claimed' }).where(eq(listings.slug, 'meghdoot-crm'));
    await env.deps.db.update(reviews).set({ authorId: one!.authorId }).where(eq(reviews.id, one!.id));
  });

  it('hides a product the member doesn’t use, with undo', async () => {
    const hide = await b.post(`${PAGE}/saral-books/hide`, {});
    expect(hide.headers.get('location')).toBe(`${PAGE}?hidden=saral-books`);
    let html = await (await b.get(`${PAGE}?hidden=saral-books`)).text();
    expect(html).toContain('We won’t suggest Saral Books again.');
    expect(html).not.toContain('href="/products/saral-books/write"');
    expect((await env.deps.db.select().from(suggestionHides).where(eq(suggestionHides.userId, userId))).length).toBe(1);
    const show = await b.post(`${PAGE}/saral-books/show`, {});
    expect(show.headers.get('location')).toBe(`${PAGE}?done=back`);
    html = await (await b.get(`${PAGE}?done=back`)).text();
    expect(html).toContain('It’s back in your suggestions.');
    expect(html).toContain('href="/products/saral-books/write"');
    expect((await b.post(`${PAGE}/no-such-thing/hide`, {})).headers.get('location')).toBe(PAGE);
  });

  it('needs sign-in, and another member sees only their own', async () => {
    expect((await new Browser(env).get(PAGE)).headers.get('location')).toMatch(/^\/signin/);
    const other = new Browser(env);
    await other.signIn('omar@kirantraders.example', 'member', 'Omar Ali');
    expect(await (await other.get(PAGE)).text()).toContain('No suggestions for now.');
  });
});
