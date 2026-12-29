/** Awards (W02, W05, W07): a draft from the rules, a second person's approval, the announcement and badge checks. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { listings } from '../../src/modules/catalog/tables';
import { awardSeasons, awardWins } from '../../src/modules/discovery/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;
let admin: Browser;
let lead: Browser;
let listingId: string;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'arjun', 'Arjun Rao', 'admin');
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  listingId = (await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.id;
  // 60 verified five-star reviews before the 15 Dec cut-off: enough for Top rated.
  const [base] = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listingId), eq(reviews.status, 'published'))).limit(1);
  for (let i = 0; i < 60; i++) {
    const id = uuidv7(env.clock.now.getTime() - i);
    await env.deps.db
      .insert(reviews)
      .values({ ...base!, id, publicId: id.replace(/-/g, '').slice(-8), authorId: uuidv7(), rating: 5, verificationLevel: 2, publishedAt: new Date(env.clock.now.getTime() - (10 + i / 10) * DAY) });
  }
});
afterAll(() => env.close());

const say = async (res: Response | Promise<Response>) => {
  const r = await res;
  return { status: r.status, at: r.headers.get('location') ?? '' };
};

describe('awards', () => {
  it('shows the rules and the first season before anyone has won', async () => {
    const res = await new Browser(env).get('/awards');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Earned from verified reviews. Never sold.');
    expect(html).toContain('Rating in the top 10% of its category, from 50 or more verified reviews.');
    expect(html).toContain('No winners yet. The first season, Q1 2027, counts reviews until 15 Dec 2026 and is announced on 1 Jan 2027.');
    expect(html).toContain('Two people approve every winners list');
    expect(html).toContain('<meta name="robots" content="index, follow"');
    expect(await say(new Browser(env).get('/awards/rules'))).toEqual({ status: 301, at: '/awards#rules' });
    expect(html).toContain('href="/awards/badge-guidelines"');
  });

  it('publishes the badge guidelines, with example pictures for no real product', async () => {
    const res = await new Browser(env).get('/awards/badge-guidelines');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<h1 class="h1">Award badge guidelines</h1>');
    expect(html).toContain('src="/awards/example/top_rated.svg?style=mono&amp;shape=arch"');
    expect(html).toContain('Make your own “award” in this style');
    expect(html).toContain('Your product is Top rated in CRM software on NaiView for Q1 2027, based on 128 verified reviews.');
    expect(html).toContain('<code>#4246D2</code>');
    const mono = await new Browser(env).get('/awards/example/top_rated.svg?style=mono');
    expect(mono.headers.get('content-type')).toContain('image/svg+xml');
    expect(mono.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    const svg = await mono.text();
    expect(svg).toContain('Example product');
    expect(svg).not.toContain('#0F6B66');
    expect(await (await new Browser(env).get('/awards/example/customers_choice.svg?style=light&shape=pill')).text()).toContain('stroke="#4246D2"');
    expect((await new Browser(env).get('/awards/example/best_price.svg')).status).toBe(404);
    expect(await (await new Browser(env).get('/sitemaps/core.xml')).text()).toContain('/awards/badge-guidelines</loc>');
  });

  it('answers an unknown badge code as possibly fake, and keeps the page same-origin', async () => {
    const res = await new Browser(env).get('/badge/b_77ZZ22');
    expect(res.status).toBe(404);
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    const html = await res.text();
    expect(html).toContain('No NaiView award has this code');
    expect(html).toContain('href="/trust/is-this-naiview#report"');
  });

  it('is for admins and trust leads only', async () => {
    for (const [user, role] of [['meera', 'moderator'], ['sana', 'support']] as const) {
      const b = await deskBrowser(env, user, user, role);
      expect((await b.get('/awards')).status, role).toBe(403);
    }
    const html = await (await admin.get('/awards')).text();
    expect(html).toContain('<h1 class="h1">Award season Q1 2027</h1>');
    expect(html).toContain('href="/awards"');
    expect(html).toContain('Build the draft list');
  });

  it('needs a second person: whoever built or changed the draft can’t approve it', async () => {
    expect(await say(admin.post('/awards/build', {}))).toEqual({ status: 303, at: '/awards?done=built' });
    let html = await (await admin.get('/awards?category=crm&award=top_rated')).text();
    expect(html).toContain('Patang CRM');
    expect(html).toContain('>Wins<');
    expect(html).toContain('You built this list, so a second person approves it.');
    expect(await say(admin.post('/awards/approve', {}))).toEqual({ status: 303, at: '/awards?refused=same_person' });

    // A hold builds the draft again, by the person who held.
    expect(await say(lead.post('/awards/hold', { product: 'patang-crm', reason: 'Open case C-118 on its invites' }))).toEqual({ status: 303, at: '/awards?done=held' });
    html = await (await lead.get('/awards?category=crm&award=top_rated')).text();
    expect(html).toContain('>Held<');
    expect(html).toContain('Open case C-118 on its invites');
    expect(await say(lead.post('/awards/approve', {}))).toEqual({ status: 303, at: '/awards?refused=same_person' });

    const tooShort = await lead.post('/awards/hold', { product: 'patang-crm', reason: 'short' });
    expect(tooShort.status).toBe(422);
    expect(await tooShort.text()).toContain('Write a reason of at least 10 characters.');
    expect((await lead.post('/awards/hold', { product: 'no-such-product', reason: '' })).status).toBe(422);

    expect(await say(admin.post('/awards/hold', { product: 'patang-crm', reason: '' }))).toEqual({ status: 303, at: '/awards?done=released' });
    expect(await say(lead.post('/awards/approve', {}))).toEqual({ status: 303, at: '/awards?done=approved' });
    const [season] = await env.deps.db.select().from(awardSeasons).where(eq(awardSeasons.id, '2027-q1'));
    expect(season).toMatchObject({ state: 'approved' });
    expect(season!.approvedBy).not.toBe(season!.builtBy);
    // G10: the owners hear first, with the date to keep it private until.
    const won = env.mailer.sent.filter((m) => m.to === 'riya@patangcrm.example' && m.kind === 'G10');
    const patangWins = await env.deps.db.select().from(awardWins).where(eq(awardWins.listingId, listingId));
    expect(won).toHaveLength(patangWins.length);
    const top = won.find((m) => m.text.includes('Patang CRM is Top rated in CRM software, Q1 2027, based on'))!;
    expect(top.subject).toBe('Patang CRM won a NaiView award');
    expect(top.text).toContain('We announce it on 1 Jan 2027 (UTC). Please don’t share it before then.');
    expect(top.text).toContain('http://localhost/business/listings/patang-crm/badges');
    // The whole list as CSV: staff only, never cached, logged.
    expect((await new Browser(env).get('/awards.csv')).status).not.toBe(200);
    const csv = await admin.get('/awards.csv');
    expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csv.headers.get('content-disposition')).toBe('attachment; filename="naiview-awards-2027-q1.csv"');
    expect(csv.headers.get('cache-control')).toContain('no-store');
    const text = await csv.text();
    expect(text.split('\r\n')[0]).toBe('Season,Category,Award,Product,Score,Verified reviews,Rank,Result,Note');
    expect(text).toMatch(/\r\nQ1 2027,CRM software,Top rated,Patang CRM,\d\.\d,\d+,1,Wins,/);
    expect(await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'awards.exported'))).toHaveLength(1);
    expect(await say(admin.post('/awards/build', {}))).toEqual({ status: 303, at: '/awards?refused=approved' });
    expect(await say(admin.post('/awards/hold', { product: 'patang-crm', reason: 'Too late to hold now' }))).toEqual({ status: 303, at: '/awards?refused=approved' });
  });

  it('keeps every award under embargo until the announcement, then shows it with its check page', async () => {
    const wins = await env.deps.db.select().from(awardWins).where(eq(awardWins.listingId, listingId));
    const top = wins.find((w) => w.kind === 'top_rated')!;
    expect(top.code).toMatch(/^b_[2-9A-HJ-NP-Z]{6}$/);
    expect((await new Browser(env).get(`/badge/${top.code}`)).status).toBe(404);
    expect(await (await new Browser(env).get(`/badge/${top.code}.svg`)).text()).toContain('width="1"');
    expect(await (await new Browser(env).get('/awards')).text()).toContain('No winners yet');
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    const kit = await (await owner.get('/business/listings/patang-crm/awards')).text();
    expect(kit).toContain('No awards yet');
    expect(kit).toContain('href="/awards/badge-guidelines"');
    expect(kit).toContain('<h2 class="h2">Coming on 1 Jan 2027</h2>');
    expect(kit).toContain('<strong>Top rated, CRM software, Q1 2027.</strong>');
    expect(kit).toContain('Please keep it private until then.');
    expect(kit).not.toContain(top.code);
    expect(kit).toMatch(/Top rated:<\/strong> meets the minimum, \d+ verified reviews\./);
    expect(kit).toContain('Customers’ choice:</strong> ');
    const badges = await (await owner.get('/business/listings/patang-crm/badges')).text();
    expect(badges).toContain('Coming on 1 Jan 2027');
    expect(badges).not.toContain(top.code);

    env.clock.now = new Date('2027-01-01T01:00:00Z');
    expect(await (await owner.get('/business/listings/patang-crm/awards')).text()).not.toContain('Coming on');
    const page = await (await new Browser(env).get('/awards')).text();
    expect(page).toContain('Winners in CRM software · Q1 2027');
    expect(page).toContain(`href="/badge/${top.code}"`);
    expect(page).toContain(`Q1 2027: 1 winner`);
    const check = await new Browser(env).get(`/badge/${top.code.toLowerCase()}`);
    expect(check.status).toBe(200);
    const html = await check.text();
    expect(html).toContain('Real and current');
    expect(html).toContain('Top rated · CRM software · Q1 2027');
    expect(html).toContain('Shown until');
    expect(html).toContain('31 Dec 2027');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(check.headers.get('cache-control')).toContain('no-store');
  });

  it('gives the business its badge picture, in two styles and two shapes, and the code for its website', async () => {
    const [top] = await env.deps.db.select().from(awardWins).where(and(eq(awardWins.listingId, listingId), eq(awardWins.kind, 'top_rated')));
    const owner = new Browser(env);
    await owner.signIn('riya@patangcrm.example', 'business');
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain('href="/business/listings/patang-crm/badges"');
    const all = await (await owner.get(`/business/listings/patang-crm/badges?show=${top!.code}`)).text();
    expect(all).toContain(`Top rated · Q1 2027`);
    expect(all).toContain(`href="/badge/${top!.code}"`);
    expect(all).toContain(`src="/badge/${top!.code}.svg?style=colour&amp;shape=arch"`);
    const kit = await (await owner.get(`/business/listings/patang-crm/awards?award=${top!.code}`)).text();
    expect(kit).toContain('<h1 class="h1">Award badges</h1>');
    expect(kit).toContain(`/badge/${top!.code}.svg?style=colour&amp;shape=arch`);
    expect(kit).toContain('>Top rated, Q1 2027</option>');
    expect(kit).toContain(`href="/badge/${top!.code}"`);
    expect(kit).toContain('it shows until 31 Dec 2027');
    expect(kit).not.toContain('Top rated:</strong>');
    expect(kit).toContain('<label for="award-words">Suggested post</label>');
    expect(kit).toContain(`data-png="/badge/${top!.code.toLowerCase()}-wide.svg" data-w="1200" data-h="627"`);
    expect(kit).toContain('Download 1080 × 1080');
    expect(kit).toContain(`Top rated in CRM software on NaiView, Q1 2027. Check it: http://localhost/badge/${top!.code}`);
    expect(kit).toContain('href="/business/listings/patang-crm/badge"');
    expect(kit).toContain('Don’t show the badge for a product that didn’t win');
    expect(kit).toMatch(/Patang CRM is Top rated in CRM software on NaiView for Q1 2027, based on \d+ verified reviews\./);
    const pill = await (await owner.get(`/business/listings/patang-crm/awards?award=${top!.code}&style=light&shape=pill`)).text();
    expect(pill).toContain(`/badge/${top!.code}.svg?style=light&amp;shape=pill`);
    expect(pill).toContain('width="264" height="64"');
    expect((await owner.get('/business/listings/saral-sales/awards')).status).toBe(404);

    const res = await new Browser(env).get(`/badge/${top!.code}.svg?style=light&shape=pill`);
    expect(res.headers.get('content-type')).toContain('image/svg+xml');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    const svg = await res.text();
    expect(svg).toContain('>TOP RATED<');
    expect(svg).toContain('CRM software · Q1 2027 · NaiView');
    const tall = await (await new Browser(env).get(`/badge/${top!.code}.svg`)).text();
    expect(tall).toContain('NAIVIEW · Q1 2027');
    expect(tall).toContain('>Patang CRM<');
    expect(tall).toContain('aria-label="Top rated, CRM software, Patang CRM, Q1 2027. A NaiView award."');
    expect(await (await new Browser(env).get('/badge/b_77ZZ22.svg')).text()).toContain('width="1"');
  });

  it('draws the post pictures of a live award only, with its facts and check link', async () => {
    const [top] = await env.deps.db.select().from(awardWins).where(and(eq(awardWins.listingId, listingId), eq(awardWins.kind, 'top_rated')));
    const visitor = new Browser(env);
    const wide = await visitor.get(`/badge/${top!.code.toLowerCase()}-wide.svg`);
    expect(wide.status).toBe(200);
    expect(wide.headers.get('content-type')).toContain('image/svg+xml');
    const svg = await wide.text();
    expect(svg).toContain('width="1200" height="627"');
    expect(svg).toContain('>Patang CRM<');
    expect(svg).toContain('>is Top rated in CRM software<');
    expect(svg).toMatch(/>Q1 2027 · \d+ verified reviews</);
    expect(svg).toContain(`>Check it: localhost/badge/${top!.code}<`);
    expect(await (await visitor.get(`/badge/${top!.code.toLowerCase()}-square.svg`)).text()).toContain('width="1080" height="1080"');
    expect((await visitor.get(`/badge/${top!.code.toLowerCase()}-tall.svg`)).status).toBe(404);
    expect((await visitor.get('/badge/b_77zz22-wide.svg')).status).toBe(404);
  });

  it('takes an award away at once, after the announcement too, with the reason on its check page', async () => {
    const [top] = await env.deps.db.select().from(awardWins).where(and(eq(awardWins.listingId, listingId), eq(awardWins.kind, 'top_rated')));
    // Days have passed, so staff sign in again. The desk has moved on to the next season, and still lists this one's awards.
    admin = await deskBrowser(env, 'kabir', 'Kabir Shah', 'admin');
    const desk = await (await admin.get('/awards')).text();
    expect(desk).toContain('<h1 class="h1">Award season Q2 2027</h1>');
    expect(desk).toContain(`<code>${top!.code}</code>`);
    expect(desk).toContain('Top rated, Q1 2027');
    const refused = await admin.post('/awards/remove', { code: 'nonsense', reason: 'Review gating found in its invite lists' });
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain('Write the badge code, such as b_7K2QXM.');
    const noReason = await admin.post('/awards/remove', { code: top!.code, reason: '' });
    expect(noReason.status).toBe(422);
    expect(await say(admin.post('/awards/remove', { code: top!.code.toLowerCase(), reason: 'Review gating found in its invite lists' }))).toEqual({ status: 303, at: '/awards?done=removed' });
    expect((await admin.post('/awards/remove', { code: top!.code, reason: 'Review gating found in its invite lists' })).status).toBe(422);
    const res = await new Browser(env).get(`/badge/${top!.code}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Removed');
    expect(html).toContain('Review gating found in its invite lists. Copies of this badge aren’t valid.');
    expect(await (await new Browser(env).get('/awards')).text()).not.toContain(`href="/badge/${top!.code}"`);
    expect(await (await new Browser(env).get(`/badge/${top!.code}.svg`)).text()).toContain('width="1"');
    expect(env.edge.purged.flat()).toContain('awards');
    const actions = (await env.deps.db.select({ action: auditLog.action }).from(auditLog)).map((a) => a.action);
    for (const a of ['awards.draft_built', 'awards.held', 'awards.released', 'awards.approved', 'awards.removed']) expect(actions).toContain(a);
  });
});
