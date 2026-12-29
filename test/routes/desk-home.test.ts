/** The desk's home (O01), my work (Z09) and “Go to anything”: real counts only, and only the work a role can do. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviewQueue, reviews } from '../../src/modules/reviews/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const valid = {
  relationship: 'use_now', role: 'manager', frequency: 'daily', duration: '1_2y', companySize: '11_50', industry: 'retail',
  rating: '4', part_ease_of_use: '4', part_support: '4', part_value: '4', part_features: '4', part_setup: 'na', recommend: '8',
  title: 'Follow-ups no longer slip',
  likes: 'The pipeline board shows every deal and its next step. Our team of six updates it from the phone after each call.',
  dislikes: 'Reports need the higher plan and exports lose some formatting.',
  problem: '', outsideReward: 'no', display: 'first_initial', honest: 'yes', intent: 'send',
};

let env: TestEnv;
let mod: Browser;
let mod2: Browser;
let support: Browser;
let lead: Browser;
let admin: Browser;
let people = 0;

beforeAll(async () => {
  env = await makeEnv();
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
  mod2 = await deskBrowser(env, 'kabir', 'Kabir Rao', 'moderator');
  support = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  lead = await deskBrowser(env, 'tara', 'Tara Menon', 'trust_lead');
  admin = await deskBrowser(env, 'dev', 'Dev Shah', 'admin');
});
afterAll(() => env.close());

async function send(slug: string) {
  const b = new Browser(env);
  await b.signIn(`writer${++people}@kirantraders.example`, 'member', 'Riya Sharma');
  const res = await b.postForm(`/products/${slug}/write`, { ...valid, likes: `${valid.likes} Person ${people} says so.`, title: `${valid.title} ${people}` });
  expect(res.status, await res.clone().text()).toBe(303);
  return res.headers.get('location')!.split('/').pop()!;
}

const html = async (b: Browser, path: string) => {
  const res = await b.get(path);
  expect(res.status, path).toBe(200);
  return (await res.text()).replace(/\s+/g, ' ');
};
const ref = (id: string) => `R-${id.toUpperCase()}`;

describe('the home page', () => {
  it('opens for every role, with real counts and only the areas that role works in', async () => {
    const id = await send('patang-crm');
    const home = await html(mod, '/');
    expect(home).toContain('<h1 class="h1">Trust desk</h1>');
    expect(home).toContain('href="/my-work"');
    expect(home).toMatch(/In queue<\/span> ?<span class="n">[1-9]/);
    expect(home).toContain('Decided today');
    expect(home).toContain('Reviews written, last 14 days');
    expect(home).toMatch(/On the desk now.*Meera Iyer.*Moderator · 0 decided today/);
    expect(home).toContain('Next up for you');
    expect(home).not.toContain('Scam reports open');

    const forSupport = await html(support, '/');
    expect(forSupport).toContain('Scam reports open');
    expect(forSupport).not.toContain('In queue');
    expect(forSupport).not.toContain(ref(id));
    expect(await html(admin, '/')).toContain('Decided within 24 h');
  });

  it('counts decisions today and the share decided within 24 hours', async () => {
    const id = await send('saral-sales');
    await mod.post(`/reviews/${id}/take`, {});
    const done = await mod.post(`/reviews/${id}/decide`, { intent: 'send', action: 'publish' });
    expect(done.status, await done.clone().text()).toBe(303);
    const home = await html(mod, '/');
    expect(home).toMatch(/Decided today<\/span> ?<span class="n">1<\/span> ?<span class="l">By you: 1/);
    expect(home).toMatch(/Decided within 24 h<\/span> ?<span class="n">[0-9.]+%/);
    expect(home).toContain('Moderator · 1 decided today');
  });
});

describe('my work', () => {
  it('puts the most urgent thing first, takes it in one click, and skips with “Not now”', async () => {
    await send('saral-books');
    const page = await html(mod, '/my-work');
    expect(page).toContain('<h1 class="h1">My work</h1>');
    const next = page.match(/Next up<\/h2>.*?<p class="strong">Review (R-[0-9A-Z]{8}) for/)![1]!;
    const id = next.slice(2).toLowerCase();
    expect(page).toContain(`action="/reviews/${id}/take"`);
    expect(page).toContain('Start deciding');
    const skipped = await html(mod, '/my-work?skip=1');
    expect(skipped).toContain('You skipped 1.');
    expect(skipped.match(/Next up<\/h2>.*?<p class="strong">([^<]+)</)![1]).not.toContain(next);

    // Taken by a colleague, it leaves my list; the colleague sees “Carry on deciding”.
    expect((await mod2.post(`/reviews/${id}/take`, {})).headers.get('location')).toBe(`/reviews/${id}`);
    expect(await html(mod, '/my-work')).not.toContain(next);
    expect(await html(mod2, '/my-work')).toContain(`href="/reviews/${id}"`);
    await mod2.post(`/reviews/${id}/back`, {});
  });

  it('shows support the public’s scam reports, and a trust lead the grievances', async () => {
    const b = new Browser(env);
    await b.post('/trust/is-this-naiview/report', [
      ['text', 'Someone from offers@naiveiw.com asked me to pay 5,000 rupees by UPI to remove a bad review.'],
      ['asked', 'pay'],
    ]);
    const forSupport = await html(support, '/my-work');
    expect(forSupport).toMatch(/Scam report SC-\d+/);
    expect(forSupport).toContain('Asked to: pay a person by upi, a gift card or crypto.');

    await new Browser(env).post('/trust/grievance', {
      topic: 'content', link: 'https://naiview.com/products/neev-crm/reviews', name: 'Asha Verma', email: 'asha@shop.example',
      body: 'A review of our shop names my brother and his phone number. Please take it down, it was posted without his consent.',
    });
    const forLead = await html(lead, '/my-work');
    expect(forLead).toMatch(/Grievance GR-[0-9A-Z]{6}/);
    expect(forLead).toContain('Due in');
    const forAdmin = await html(admin, '/my-work');
    expect(forAdmin).toMatch(/Scam report SC-\d+/);
    expect(forAdmin).not.toMatch(/Grievance GR-|Review R-/);
  });
});

describe('go to anything', () => {
  it('finds a review by its reference and says where it stands', async () => {
    const id = await send('patang-crm');
    const short = await mod.post('/go', { q: 'R-' });
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Type at least 3 characters.');
    const none = await mod.post('/go', { q: 'R-ZZZZZZZZ' });
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('No review has that reference.');

    const found = (await (await mod.post('/go', { q: ref(id).toLowerCase() })).text()).replace(/\s+/g, ' ');
    expect(found).toContain(`${ref(id)} for Patang CRM is in the queue.`);
    expect(found).toContain(`action="/reviews/${id}/take"`);
    await mod2.post(`/reviews/${id}/take`, {});
    expect(await (await mod.post('/go', { q: ref(id) })).text()).toContain(`${ref(id)} for Patang CRM is with Kabir Rao right now.`);
    expect((await mod2.post('/go', { q: ref(id) })).headers.get('location')).toBe(`/reviews/${id}`);
  });

  it('looks people up only for roles that may, and never puts the email in the log', async () => {
    const nope = await mod.post('/go', { q: 'writer1@kirantraders.example' });
    expect(nope.status).toBe(422);
    expect(await nope.text()).toContain('No match. You can look up a review, decision or appeal by its reference');

    const res = await support.post('/go', { q: 'writer1@kirantraders.example' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<h1 class="h1">People and accounts</h1>');
    const logged = JSON.stringify(await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'people.searched')));
    expect(logged).toContain('"by":"email"');
    expect(logged).not.toContain('kirantraders');
  });

  it('sends a business name to the listings search for admins', async () => {
    expect((await admin.post('/go', { q: 'Patang' })).headers.get('location')).toBe('/listings?q=Patang');
    expect((await support.post('/go', { q: 'Patang' })).status).toBe(422);
    expect((await mod.post('/go', { q: 'R-ABCDEFGH' }, { csrf: null })).status).toBe(403);
  });
});

describe('late work', () => {
  it('shows on the home page once it passes its due time', async () => {
    const id = await send('meghdoot-crm');
    const [row] = await env.deps.db.select({ due: reviewQueue.dueAt }).from(reviewQueue).innerJoin(reviews, eq(reviews.id, reviewQueue.reviewId)).where(eq(reviews.publicId, id));
    env.clock.advance(row!.due.getTime() + 3_600_000 - env.clock.now.getTime());
    // The jump outlives every desk session, so a colleague signs in fresh.
    const fresh = await deskBrowser(env, 'nina', 'Nina Das', 'moderator');
    const home = await html(fresh, '/');
    expect(home).toMatch(new RegExp(`Late</h2>.*${ref(id)}.*Late by`));
    expect(home).toMatch(/Late in queue<\/span> ?<span class="n">[1-9]/);
  });
});
