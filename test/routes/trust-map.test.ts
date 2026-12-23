/** Trust Map (G02): the public map, its views, the question form, the desk's answer and fix, and the quarterly build. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runHousekeeping } from '../../src/app';
import { categories, listings } from '../../src/modules/catalog/tables';
import { buildTrustMap } from '../../src/modules/discovery';
import { mapQuestions, trustMaps } from '../../src/modules/discovery/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const MAP = '/categories/crm/trust-map';
let env: TestEnv;
let crm: string;

beforeAll(async () => {
  env = await makeEnv();
  crm = (await env.deps.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, 'crm')))[0]!.id;
});
afterAll(() => env.close());

const html = async (path: string) => (await env.app.request(`http://localhost${path}`)).text();
const idOf = async (slug: string) => (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug)))[0]!.id;

/** Copies of a listing's first review, proof-verified and published in the last few months. */
async function addReviews(slug: string, n: number, rating: number, band = '51_200') {
  const listingId = await idOf(slug);
  const [base] = await env.deps.db.select().from(reviews).where(eq(reviews.listingId, listingId)).limit(1);
  for (let i = 0; i < n; i++) {
    const id = uuidv7();
    await env.deps.db.insert(reviews).values({
      ...base!, id, publicId: id.replace(/-/g, '').slice(-8), authorId: uuidv7(), status: 'published', rating, verificationLevel: 2, companySizeBand: band,
      publishedAt: new Date(env.clock.now.getTime() - (5 + i * 3) * DAY),
    });
  }
}

describe('the public map', () => {
  it('shows this quarter’s map from the sample data, with every other product and the rule it misses', async () => {
    const res = await env.app.request(`http://localhost${MAP}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('public');
    const page = await res.text();
    expect(page).toContain('<h1 class="h1">CRM software Trust Map, Q4 2026</h1>');
    expect(page).toContain('Updated 21 Dec 2026');
    expect(page).toContain('href="#p-patang-crm"');
    expect(page).toContain('id="p-patang-crm"');
    expect(page).toContain('10 from all company sizes, last 12 months');
    expect(page).toContain('8 published reviews in the last 12 months; needs 10');
    expect(page).toContain('No published reviews in the last 12 months; needs 10');
    expect(page).toContain('How the map is made');
    expect(page).toContain(`href="${MAP}/question"`);
    // One product on it is too thin for search engines.
    const meta = metaOf(page);
    expect(meta.robots).toBe('noindex, follow');
    expect(meta.canonical).toBe(`http://localhost${MAP}`);
    expect(await html('/categories/crm')).toContain(`<a href="${MAP}">CRM software Trust Map, Q4 2026</a>`);
  });

  it('filters by the reviewer’s company size and shows a table', async () => {
    const small = await html(`${MAP}?size=small`);
    expect(small).toContain('No product is on this map yet');
    expect(small).toContain('reviews from small businesses in the last 12 months; needs 10');
    expect(small).toContain('aria-current="page">Small business');
    expect(metaOf(small).robots).toBe('noindex, follow');
    const table = await html(`${MAP}?view=table`);
    expect(table).toContain('<table class="tbl">');
    expect(table).toContain('<a href="/products/patang-crm/reviews">Patang CRM</a>');
    expect(table).not.toContain('aria-labelledby="tm-title tm-desc"');
  });

  it('is listed in search once three products are on it, and keeps its built numbers until rebuilt', async () => {
    await addReviews('meghdoot-crm', 10, 5);
    await addReviews('saral-sales', 6, 3);
    expect(await html(MAP)).not.toContain('href="#p-meghdoot-crm"');
    await buildTrustMap(env.deps, crm);
    const page = await html(MAP);
    for (const slug of ['patang-crm', 'meghdoot-crm', 'saral-sales']) expect(page).toContain(`href="#p-${slug}"`);
    expect(metaOf(page).robots).toBe('index, follow');
    expect(await html('/sitemaps/categories.xml')).toContain(`<loc>http://localhost${MAP}</loc>`);
    const mid = await html(`${MAP}?size=mid`);
    expect(mid).toContain('href="#p-meghdoot-crm"');
    expect(metaOf(mid).robots).toBe('noindex, follow');
  });

  it('drops a product suspended since the build, and 404s without a map', async () => {
    const id = await idOf('saral-sales');
    const [{ state }] = (await env.deps.db.select({ state: listings.state }).from(listings).where(eq(listings.id, id))) as [{ state: typeof listings.$inferSelect.state }];
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.id, id));
    expect(await html(MAP)).not.toContain('Saral Sales');
    await env.deps.db.update(listings).set({ state }).where(eq(listings.id, id));
    expect((await env.app.request('http://localhost/categories/nope/trust-map')).status).toBe(404);
    const hr = (await env.deps.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, 'hr-payroll')))[0]!.id;
    await env.deps.db.delete(trustMaps).where(eq(trustMaps.categoryId, hr));
    expect((await env.app.request('http://localhost/categories/hr-payroll/trust-map')).status).toBe(404);
    expect((await env.app.request('http://localhost/categories/hr-payroll/trust-map/question')).status).toBe(404);
    expect(await html('/categories/hr-payroll')).not.toContain('Trust Map');
  });
});

describe('“Think a position is wrong?”', () => {
  const ask = { product: 'patang-crm', text: 'Patang shows 10 reviews here but its page lists 14 this year.', email: 'asha@firm.example' };

  it('checks the form, takes a work email and gives a number', async () => {
    const b = new Browser(env);
    const form = await b.get(`${MAP}/question`);
    expect(form.status).toBe(200);
    expect(form.headers.get('cache-control')).not.toContain('public');
    const page = await form.text();
    expect(metaOf(page).robots).toBe('noindex, nofollow');
    expect(page).toContain('<option value="neev-crm">Neev CRM</option>');

    const bad = await b.post(`${MAP}/question`, { product: 'saral-books', text: 'short', email: 'asha@gmail.com' });
    expect(bad.status).toBe(422);
    const errors = await bad.text();
    expect(errors).toContain('Fix 3 things to send:');
    expect(errors).toContain('Use your work email, so we can check who is asking.');

    const sent = await b.post(`${MAP}/question`, ask);
    expect(sent.status).toBe(303);
    const to = sent.headers.get('location')!;
    expect(to).toMatch(/^\/categories\/crm\/trust-map\/question\?sent=101&sig=/);
    expect(await (await b.get(to)).text()).toContain('Sent as TM-101');
    expect(await (await b.get(`${MAP}/question?sent=102&sig=forged`)).text()).not.toContain('Sent as');
    const [row] = await env.deps.db.select().from(mapQuestions).where(eq(mapQuestions.number, 101));
    expect(row!.emailEnc).not.toContain('asha');
    expect(await env.deps.keys.decrypt(row!.emailEnc)).toBe('asha@firm.example');
  });

  it('limits one connection to 5 an hour', async () => {
    const b = new Browser(env);
    for (let i = 0; i < 5; i++) expect((await b.post(`${MAP}/question`, ask)).status).toBe(303);
    const over = await b.post(`${MAP}/question`, ask);
    expect(over.status).toBe(429);
    expect(await over.text()).toContain('Too many questions from this connection');
  });
});

describe('the desk', () => {
  it('shows questions to trust leads and admins only, with the email to reply to', async () => {
    const lead = await deskBrowser(env, 'meera', 'Meera Rao', 'trust_lead');
    const page = await (await lead.get('/map-questions')).text();
    expect(page).toContain('<h1 class="h1">Trust Map questions</h1>');
    expect(page).toContain('TM-101');
    expect(page).toContain('asha@firm.example');
    expect(page).toContain('href="/map-questions"');
    const mod = await deskBrowser(env, 'kunal', 'Kunal Shah', 'moderator');
    expect((await mod.get('/map-questions')).status).toBe(403);
  });

  it('closes one with no change, or fixes the map with a public note', async () => {
    env.clock.advance(DAY);
    const lead = await deskBrowser(env, 'rohan', 'Rohan Iyer', 'trust_lead');
    const [first, second] = await env.deps.db.select().from(mapQuestions).where(eq(mapQuestions.status, 'open')).orderBy(mapQuestions.number).limit(2);
    expect((await lead.post(`/map-questions/${first!.id}/done`, {})).headers.get('location')).toBe('/map-questions?done=closed');
    expect((await lead.post(`/map-questions/${first!.id}/done`, {})).headers.get('location')).toBe('/map-questions?done=gone');

    const short = await lead.post(`/map-questions/${second!.id}/fix`, { note: 'Fixed.' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Write the public note in 10 to 200 characters. You have 6.');

    env.edge.purged.length = 0;
    const fixed = await lead.post(`/map-questions/${second!.id}/fix`, { note: 'Two Patang CRM reviews were counted twice. They now count once.' });
    expect(fixed.headers.get('location')).toBe('/map-questions?done=fixed');
    expect(env.edge.purged.flat()).toContain(`c-${crm}`);
    const page = await html(MAP);
    expect(page).toContain('Fixed this quarter');
    expect(page).toContain('22 Dec 2026: Two Patang CRM reviews were counted twice. They now count once.');
    expect(page).toContain('Updated 22 Dec 2026');
    const done = await env.deps.db.select({ outcome: mapQuestions.outcome }).from(mapQuestions).where(eq(mapQuestions.id, second!.id));
    expect(done[0]!.outcome).toBe('fixed');
    const trail = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'discovery.map_question_done'), eq(auditLog.target, `TM-${second!.number}`)));
    expect(trail[0]!.detail).toEqual({ outcome: 'fixed' });
    expect(await (await lead.get('/map-questions?show=done')).text()).toContain('Map fixed');
  });
});

describe('the quarterly build', () => {
  it('builds each category’s map once a quarter, and deletes questions after a year', async () => {
    const cats = await env.deps.db.select({ id: categories.id }).from(categories);
    // hr-payroll lost its map above, so this quarter is missing one.
    expect((await runHousekeeping(env.deps)).trustMaps).toBe(1);
    expect((await runHousekeeping(env.deps)).trustMaps).toBe(0);
    env.clock.advance(15 * DAY);
    const counts = await runHousekeeping(env.deps);
    expect(counts.trustMaps).toBe(cats.length);
    expect(await html(MAP)).toContain('CRM software Trust Map, Q1 2027');
    env.clock.advance(366 * DAY);
    expect((await runHousekeeping(env.deps)).mapQuestions).toBeGreaterThan(0);
    expect(await env.deps.db.select().from(mapQuestions)).toHaveLength(0);
  });
});
