/** C17: a trust lead moves a published review to the right product of the same company; the reviewer is told. */
import { and, eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { statsFor } from '../../src/modules/discovery';
import { users } from '../../src/modules/identity/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let lead: Browser;
let books = '';
let sales = '';
let review = { id: '', publicId: '', authorId: '' };

const idOf = async (slug: string) => (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug)))[0]!.id;
const countOf = async (id: string) => (await statsFor(env.deps.db, [id])).get(id)?.reviewCount ?? 0;
const REASON = 'The review is about the invoicing app, not the sales one.';

beforeAll(async () => {
  env = await makeEnv();
  lead = await deskBrowser(env, 'farah', 'Farah Khan', 'trust_lead');
  [sales, books] = await Promise.all([idOf('saral-sales'), idOf('saral-books')]);
  const onBooks = new Set((await env.deps.db.select({ a: reviews.authorId }).from(reviews).where(and(eq(reviews.listingId, books), ne(reviews.status, 'withdrawn')))).map((r) => r.a));
  const live = await env.deps.db.select({ id: reviews.id, publicId: reviews.publicId, authorId: reviews.authorId }).from(reviews).where(and(eq(reviews.listingId, sales), eq(reviews.status, 'published')));
  review = live.find((r) => !onBooks.has(r.authorId))!;
});
afterAll(() => env.close());

describe('moving a review', () => {
  it('is for a trust lead only', async () => {
    const mod = await deskBrowser(env, 'omar', 'Omar Siddiqui', 'moderator');
    expect((await mod.get('/review-moves')).status).toBe(403);
    expect(await (await lead.get('/review-moves')).text()).toContain('href="/review-moves"');
  });

  it('checks the form and refuses another company’s product', async () => {
    const bad = await lead.post('/review-moves', { review: 'nope', to: '', reason: 'short' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Enter the review ID, like R-AB12CD34.');
    expect(html).toContain('Say why in at least 20 characters.');
    const other = await lead.post('/review-moves', { review: `R-${review.publicId.toUpperCase()}`, to: '/products/patang-crm', reason: REASON });
    expect(other.status).toBe(422);
    expect(await other.text()).toContain('That product is another company’s.');
  });

  it('moves it, updates both products, and emails the reviewer', async () => {
    const [salesBefore, booksBefore] = [await countOf(sales), await countOf(books)];
    const res = await lead.post('/review-moves', { review: `R-${review.publicId.toUpperCase()}`, to: 'https://naiview.com/products/saral-books/reviews', reason: REASON });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/review-moves?done=moved#move');
    expect((await env.deps.db.select({ l: reviews.listingId }).from(reviews).where(eq(reviews.id, review.id)))[0]!.l).toBe(books);
    await createEventBus().drainAll(env.deps);
    expect(await countOf(sales)).toBe(salesBefore - 1);
    expect(await countOf(books)).toBe(booksBefore + 1);
    const [author] = await env.deps.db.select({ emailEnc: users.emailEnc }).from(users).where(eq(users.id, review.authorId));
    const email = await env.deps.keys.decrypt(author!.emailEnc);
    const mail = env.mailer.sent.filter((m) => m.to === email && m.subject === 'We moved your review to Saral Books');
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text).toContain('your review was on the Saral Sales page but it’s about Saral Books');
    expect(mail[0]!.text).toContain(`/products/saral-books/reviews#r-${review.publicId}`);
    const page = await (await lead.get('/review-moves')).text();
    expect(page).toContain(`R-${review.publicId.toUpperCase()}: saral-sales to saral-books`);
    expect(page).toContain(REASON);
    const again = await lead.post('/review-moves', { review: `R-${review.publicId.toUpperCase()}`, to: 'saral-books', reason: REASON });
    expect(await again.text()).toContain('The review is already on that product.');
  });
});
