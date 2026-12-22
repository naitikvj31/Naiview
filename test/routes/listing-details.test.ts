/** Screen 20: a business edits the details buyers see. Access, rules, saving, a teammate's save in between, and the desk's history. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/business/listings/patang-crm/details';
let env: TestEnv;
let owner: Browser;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

const listing = async () => (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
const versionIn = (html: string) => /name="v" value="(\d+)"/.exec(html)![1]!;

interface Plan {
  name: string;
  price: string;
  unit: string;
  best: string;
  trial: string;
}

const STARTER: Plan = { name: 'Starter', price: '9.50', unit: 'per user / month', best: 'Two-person teams', trial: '7' };
const TEAM: Plan = { name: 'Team', price: '', unit: 'custom quote', best: 'Field sales', trial: '' };

/** The form as the page sends it: every plan field once per row, in row order. */
function form(v: string, o: { tagline?: string; plans?: Plan[]; features?: string; colour?: string; extra?: [string, string][] } = {}): [string, string][] {
  const plans = o.plans ?? [STARTER, TEAM];
  return [
    ['v', v],
    ['tagline', o.tagline ?? 'CRM for Indian sales teams that live on WhatsApp.'],
    ...plans.flatMap((p): [string, string][] => [
      ['plan_name', p.name],
      ['plan_price', p.price],
      ['plan_unit', p.unit],
      ['plan_best', p.best],
      ['plan_trial', p.trial],
    ]),
    ['features', o.features ?? 'Lead tracking\nWhatsApp follow-ups\n\nwhatsapp follow-ups\nGST-ready quotes'],
    ['integrations', 'WhatsApp\nTally'],
    ['founded', '2018'],
    ['team', '51-200'],
    ['languages', 'English, Hindi, Marathi'],
    ['support', 'Mon to Sat, 9 am to 7 pm IST'],
    ['colour', o.colour ?? 'teal'],
    ...(o.extra ?? [['op', 'save']]),
  ];
}

describe('who can open it', () => {
  it('shows the owner a card on the dashboard and the page with what the listing holds now', async () => {
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain(`href="${PAGE}"`);
    const res = await owner.get(PAGE);
    expect(res.status).toBe(200);
    const html = await res.text();
    const l = await listing();
    expect(html).toContain(`value="${l.tagline}"`);
    for (const p of l.pricing!.plans) expect(html).toContain(`value="${p.name}"`);
    expect(html).toContain('<option value="51-200" selected');
    expect(html).toMatch(new RegExp(`value="${l.logoColor}" checked`));
    // Enter in a field presses the first submit button in the form, and that one saves.
    const firstSubmit = html.slice(html.indexOf(`action="${PAGE}"`)).match(/<button[^>]*type="submit"[^>]*>/)![0];
    expect(firstSubmit).toContain('value="save"');
  });

  it('keeps out a teammate who can only read reports, another company and anyone signed out', async () => {
    const analyst = new Browser(env);
    await analyst.signIn('kiran@patangcrm.example', 'business');
    const l = await listing();
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'kiran@patangcrm.example')));
    await env.deps.db.insert(vendorMembers).values({ vendorId: l.vendorId!, userId: u!.id, role: 'analyst', status: 'active' });
    expect((await analyst.get('/business/listings/patang-crm')).status).toBe(200);
    expect(await (await analyst.get('/business/listings/patang-crm')).text()).not.toContain(`href="${PAGE}"`);
    expect((await analyst.get(PAGE)).status).toBe(404);
    expect((await analyst.post(PAGE, form(String(l.updatedAt.getTime())))).status).toBe(404);

    expect((await owner.get('/business/listings/meghdoot-crm/details')).status).toBe(404);
    expect((await owner.post('/business/listings/meghdoot-crm/details', form('1'))).status).toBe(404);
    const out = await new Browser(env).get(PAGE);
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toMatch(/^\/signin\?as=business/);
    expect((await listing()).updatedAt).toEqual(l.updatedAt);
  });

  it('refuses a save without the form’s token', async () => {
    const l = await listing();
    expect((await owner.post(PAGE, form(String(l.updatedAt.getTime())), { csrf: null })).status).toBe(403);
    expect((await listing()).updatedAt).toEqual(l.updatedAt);
  });
});

describe('the form', () => {
  it('adds and removes plan rows without saving anything', async () => {
    const l = await listing();
    const v = String(l.updatedAt.getTime());
    const added = await (await owner.post(PAGE, form(v, { extra: [['op', 'add']] }))).text();
    expect(added.match(/<fieldset class="plan">/g)).toHaveLength(3);
    const removed = await (await owner.post(PAGE, form(v, { extra: [['remove', '0']] }))).text();
    expect(removed.match(/<fieldset class="plan">/g)).toHaveLength(1);
    expect(removed).toContain('value="Team"');
    expect(removed).not.toContain('value="Starter"');
    const six = Array.from({ length: 6 }, (_, i) => ({ ...STARTER, name: `Plan ${i}` }));
    expect(await (await owner.post(PAGE, form(v, { plans: six, extra: [['op', 'add']] }))).text()).not.toContain('Add a plan');
    expect((await listing()).updatedAt).toEqual(l.updatedAt);
  });

  it('refuses what breaks a rule, says which field, and keeps what was typed', async () => {
    const l = await listing();
    const v = String(l.updatedAt.getTime());
    const res = await owner.post(PAGE, form(v, { tagline: 'Too short', plans: [{ ...STARTER, price: '12,5x' }, { ...TEAM, name: '', trial: '400' }], colour: 'gold' }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Short description: use 10 to 120 characters.');
    expect(html).toContain('Starter plan, price: use a number, like 12 or 12.50.');
    expect(html).toContain('Plan 2, name: name this plan.');
    expect(html).toContain('Plan 2, free trial: use 1 to 365 days.');
    expect(html).toContain('Logo colour: choose a colour.');
    expect(html).toContain('href="#f-plan-0-price"');
    expect(html).toContain('value="12,5x"');
    expect(html).toContain('value="Too short"');
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...STARTER, name: `Plan ${i}` }));
    expect(await (await owner.post(PAGE, form(v, { plans: seven }))).text()).toContain('Prices: up to 6 plans.');
    expect((await listing()).updatedAt).toEqual(l.updatedAt);
  });
});

describe('saving', () => {
  it('saves, dates the prices, keeps our own facts, purges the cached pages and logs who changed what', async () => {
    const before = await listing();
    // Prices 100 days old: the pricing page is out of search until someone saves them.
    await env.deps.db
      .update(listings)
      .set({ pricing: { ...before.pricing!, checkedAt: new Date(env.deps.now().getTime() - 100 * 86_400_000).toISOString() } })
      .where(eq(listings.id, before.id));
    expect(await (await new Browser(env).get('/products/patang-crm/pricing')).text()).toContain('noindex');
    const start = await (await owner.get(PAGE)).text();

    env.edge.purged.length = 0;
    const res = await owner.post(PAGE, form(versionIn(start)));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${PAGE}?done=saved`);
    expect(await (await owner.get(res.headers.get('location')!)).text()).toContain('Saved. Your public page shows it within a minute.');

    const l = await listing();
    expect(l.tagline).toBe('CRM for Indian sales teams that live on WhatsApp.');
    expect(l.logoColor).toBe('teal');
    expect(l.pricing!.checkedAt).toBe(env.deps.now().toISOString());
    expect(l.pricing!.plans).toEqual([
      { name: 'Starter', priceCents: 950, unit: 'per user / month', bestFor: 'Two-person teams', trialDays: 7 },
      { name: 'Team', priceCents: null, unit: 'custom quote', bestFor: 'Field sales', trialDays: null },
    ]);
    expect(l.attributes.features).toEqual(['Lead tracking', 'WhatsApp follow-ups', 'GST-ready quotes']);
    expect(l.attributes.languages).toEqual(['English', 'Hindi', 'Marathi']);
    expect(l.attributes.headOffice).toBe(before.attributes.headOffice);
    expect(env.edge.purged.some((tags) => tags.includes(`l-${l.id}`) && tags.includes('lists'))).toBe(true);

    const product = await (await new Browser(env).get('/products/patang-crm/reviews')).text();
    expect(product).toContain('CRM for Indian sales teams that live on WhatsApp.');
    expect(product).toContain('GST-ready quotes');
    expect(await (await new Browser(env).get('/products/patang-crm/pricing')).text()).not.toContain('noindex');

    const [row] = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.target, `listing:${l.id}`), eq(auditLog.action, 'listing.details')));
    expect(row!.detail).toEqual({ changed: ['description', 'prices', 'features', 'integrations', 'company facts', 'logo colour'] });
    expect(await verifyAuditChain(env.deps.db)).toBeNull();

    const lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
    expect(await (await lead.get('/listings/patang-crm')).text()).toContain(
      'Details changed by Patang Labs: description, prices, features, integrations, company facts, logo colour',
    );
  });

  it('never writes over a teammate who saved in between', async () => {
    const drawn = await (await owner.get(PAGE)).text();
    const mate = await owner.post(PAGE, form(versionIn(drawn), { colour: 'orange' }));
    expect(mate.status).toBe(303);
    const late = await owner.post(PAGE, form(versionIn(drawn), { colour: 'pink', tagline: 'A line typed over an older copy of the page.' }));
    expect(late.status).toBe(409);
    const html = await late.text();
    expect(html).toContain('Someone on your team saved this page while you were editing.');
    expect(html).toContain('value="A line typed over an older copy of the page."');
    const l = await listing();
    expect(l.logoColor).toBe('orange');
    // The redrawn form carries the new version, so saving again goes through.
    expect(versionIn(html)).toBe(String(l.updatedAt.getTime()));
    expect((await owner.post(PAGE, form(versionIn(html), { colour: 'pink' }))).status).toBe(303);
    expect((await listing()).logoColor).toBe('pink');
  });

  it('empties prices and features when they are cleared', async () => {
    const v = versionIn(await (await owner.get(PAGE)).text());
    const blank: Plan = { name: '', price: '', unit: '', best: '', trial: '' };
    expect((await owner.post(PAGE, form(v, { plans: [blank], features: '' }))).status).toBe(303);
    const l = await listing();
    expect(l.pricing).toBeNull();
    expect(l.attributes.features).toBeUndefined();
    expect((await new Browser(env).get('/products/patang-crm/pricing')).status).toBe(404);
  });
});
