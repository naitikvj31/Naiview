/** Categories on the desk (Z08): products and reviews per category, adding one and changing its words. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categories } from '../../src/modules/catalog/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let lead: Browser;
const NEW = { name: 'Fleet software', slug: 'fleet-software', list_name: '', description: 'Tools to track vehicles, drivers, fuel and deliveries for transport businesses.' };

beforeAll(async () => {
  env = await makeEnv();
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
});
afterAll(() => env.close());

describe('categories on the desk', () => {
  it('lists every category with its products and reviews, for trust leads and admins only', async () => {
    const html = await (await lead.get('/categories')).text();
    expect(html).toContain('<h1 class="h1">Categories</h1>');
    expect(html).toContain('href="/categories"');
    expect(html).toContain('CRM software');
    expect(html).toContain('href="/categories/crm/edit"');
    expect(html).toMatch(/CRM software<\/span><span class="small muted">\/categories\/crm<\/span><\/span><\/td><td class="num" data-label="Products">\d+<\/td><td class="num" data-label="Reviews">[\d,]+<\/td>/);
    const mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    expect((await mod.get('/categories')).status).toBe(403);
    expect((await mod.post('/categories', NEW)).status).toBe(403);
  });

  it('adds a category with a checked name, address and description, and logs it', async () => {
    const bad = await lead.post('/categories', { name: 'X', slug: 'Fleet Software!', list_name: '', description: 'short' });
    expect(bad.status).toBe(422);
    const text = await bad.text();
    expect(text).toContain('Name it in 3 to 40 characters');
    expect(text).toContain('Use lowercase letters, numbers and dashes, like fleet-software.');
    expect(text).toContain('Describe it in 20 to 200 characters.');
    expect((await lead.post('/categories', { ...NEW, slug: 'crm' })).status).toBe(422);

    env.edge.purged.length = 0;
    const ok = await lead.post('/categories', NEW);
    expect(ok.headers.get('location')).toBe('/categories?done=added');
    const [row] = await env.deps.db.select().from(categories).where(eq(categories.slug, 'fleet-software'));
    expect(row).toMatchObject({ name: 'Fleet software', listName: 'fleet software', description: NEW.description });
    expect((await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'category.added')))[0]).toMatchObject({ target: `category:${row!.id}` });
    expect(env.edge.purged).toContainEqual([`c-${row!.id}`, 'lists']);
    expect(await (await lead.get('/categories?done=added')).text()).toContain('Category added.');

    // The public page is there, out of search until it has reviewed products.
    const page = await new Browser(env).get('/categories/fleet-software');
    expect(page.status).toBe(200);
    const pub = await page.text();
    expect(pub).toContain('<meta name="robots" content="noindex, follow"');
    expect(pub).toContain('Best fleet software in India');
  });

  it('changes a category’s words but never its address', async () => {
    const res = await lead.post('/categories/fleet-software/edit', { name: 'Fleet management software', slug: 'other', list_name: 'fleet management software', description: NEW.description });
    expect(res.headers.get('location')).toBe('/categories?done=saved');
    const [row] = await env.deps.db.select().from(categories).where(eq(categories.slug, 'fleet-software'));
    expect(row).toMatchObject({ name: 'Fleet management software', listName: 'fleet management software' });
    expect((await lead.post('/categories/fleet-software/edit', { name: 'Fl', list_name: '', description: '' })).status).toBe(422);
    expect((await lead.get('/categories/nope/edit')).status).toBe(404);
  });
});
