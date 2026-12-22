/** Shortlists (B15): saving from public pages, notes, remove and undo, the limit, compare, and privacy. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isListed } from '../../src/modules/catalog';
import { listings } from '../../src/modules/catalog/tables';
import { SHORTLIST } from '../../src/modules/shortlists/domain';
import { shortlistItems } from '../../src/modules/shortlists/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/account/shortlist';
let env: TestEnv;
let me: Browser;

beforeAll(async () => {
  env = await makeEnv();
  me = new Browser(env);
  await me.signIn(env.sample.reviewerEmails[0]!);
});
afterAll(() => env.close());

const html = async (path = PAGE, b = me) => (await b.get(path)).text();
const save = (slug: string, b = me) => b.post(`${PAGE}/add`, { slug });
const count = async () => (await env.deps.db.select().from(shortlistItems)).length;

describe('saving', () => {
  it('links from product and compare pages, and asks a signed-out visitor to sign in', async () => {
    expect(await html('/products/patang-crm/reviews', new Browser(env))).toMatch(/<a href="\/account\/shortlist\?add=patang-crm"[^>]* rel="nofollow"/);
    expect(await html('/compare/patang-crm-vs-saral-sales', new Browser(env))).toMatch(/<a class="small" href="\/account\/shortlist\?add=saral-sales" rel="nofollow"/);
    const out = await new Browser(env).get(`${PAGE}?add=patang-crm`);
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toMatch(/^\/signin\?.*next=%2Faccount%2Fshortlist%3Fadd%3Dpatang-crm/);
  });

  it('asks before saving: opening the link changes nothing', async () => {
    const res = await me.get(`${PAGE}?add=patang-crm`);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const page = await res.text();
    expect(page).toContain('Save Patang CRM to your shortlist?');
    expect(await count()).toBe(0);

    const done = await save('patang-crm');
    expect(done.status).toBe(303);
    expect(done.headers.get('location')).toBe(`${PAGE}?done=added#s-patang-crm`);
    const after = await html(`${PAGE}?add=patang-crm`);
    expect(after).toContain('Patang CRM is on your shortlist.');
    expect(after).toContain('1 product saved');
    expect(after).toMatch(/\d\.\d stars · \d+ reviews/);
    expect((await save('patang-crm')).status).toBe(303);
    expect(await count()).toBe(1);
  });

  it('refuses a product that isn’t listed', async () => {
    expect((await save('no-such-product')).status).toBe(404);
  });
});

describe('notes, remove and undo', () => {
  it('keeps a note of up to 200 characters', async () => {
    expect((await me.post(`${PAGE}/note`, { slug: 'patang-crm', note: '  Ask about the   Hindi app  ' })).status).toBe(303);
    expect(await html()).toContain('value="Ask about the Hindi app"');
    const long = await me.post(`${PAGE}/note`, { slug: 'patang-crm', note: 'x'.repeat(SHORTLIST.noteMax + 1) });
    expect(long.status).toBe(422);
    expect(await long.text()).toContain('Keep the note to 200 characters.');
  });

  it('removes with a way back', async () => {
    const res = await me.post(`${PAGE}/remove`, { slug: 'patang-crm' });
    expect(res.headers.get('location')).toBe(`${PAGE}?removed=patang-crm`);
    const page = await html(`${PAGE}?removed=patang-crm`);
    expect(page).toContain('Removed Patang CRM.');
    expect(page).toContain('Nothing saved yet');
    expect((await save('patang-crm')).status).toBe(303);
    expect(await count()).toBe(1);
  });
});

describe('the list', () => {
  it('holds 10, compares 4 at a time, and stays private to its owner', async () => {
    const slugs = (await env.deps.db.select().from(listings)).filter(isListed).map((l) => l.slug).filter((s) => s !== 'patang-crm');
    for (const s of slugs.slice(0, SHORTLIST.max - 1)) expect((await save(s)).status).toBe(303);
    const full = await save(slugs[SHORTLIST.max - 1]!);
    expect(full.status).toBe(422);
    expect(await full.text()).toContain('Your shortlist has 10 products, the most it holds. Remove one first.');

    const page = await html();
    expect(page).toContain('<form method="get" action="/compare" id="compare">');
    expect(page.match(/name="p" value="[a-z0-9-]+" form="compare" checked=""/g)?.length).toBe(4);
    const compare = await me.get('/compare?p=patang-crm&p=' + slugs[0]);
    expect(compare.status).toBe(301);

    const other = new Browser(env);
    await other.signIn(env.sample.reviewerEmails[1]!);
    expect(await html(PAGE, other)).toContain('Nothing saved yet');
    expect((await other.post(`${PAGE}/remove`, { slug: 'patang-crm' })).status).toBe(303);
    expect(await count()).toBe(10);
  });

  it('deletes the whole list', async () => {
    expect((await me.post(`${PAGE}/clear`, {})).headers.get('location')).toBe(`${PAGE}?done=cleared`);
    expect(await count()).toBe(0);
  });
});
