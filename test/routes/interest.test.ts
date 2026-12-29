/**
 * Company interest (V03): companies, never people. Only signed-in buyers who said yes count, under their work email's
 * domain; a company shows from 3 visits by 3 people, and the visits go after 30 days.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { forgetInterest, interestExport } from '../../src/modules/commerce';
import { interestChoices, interestVisits } from '../../src/modules/commerce/tables';
import { users } from '../../src/modules/identity/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/business/listings/patang-crm/interest';
const ASK = 'Let businesses see that northwind.example is interested in their product?';
const DAY = 86_400_000;
let env: TestEnv;
let riya: Browser;
const team: Browser[] = [];

const visits = () => env.deps.db.select().from(interestVisits);
const seen = (b: Browser, path: string, headers: Record<string, string> = {}) => b.post('/account/interest/seen', { path }, { headers });
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
async function member(email: string) {
  const b = new Browser(env);
  await b.signIn(email, 'member', `${email.split('@')[0]} Shah`);
  return b;
}
const listed = async () => (await (await riya.get(PAGE)).text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeAll(async () => {
  env = await makeEnv();
  riya = new Browser(env);
  await riya.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
});
afterAll(() => env.close());

describe('company interest', () => {
  it('asks once, on My requests, only someone with a work email, and starts as No', async () => {
    const kavya = await member('kavya@northwind.example');
    team.push(kavya);
    expect((await seen(kavya, '/products/patang-crm/pricing')).status).toBe(204);
    expect(await (await kavya.get('/account/requests')).text()).toContain(ASK);
    expect(await (await kavya.get('/account/requests')).text()).not.toContain(ASK);
    expect(await env.deps.db.select({ share: interestChoices.share }).from(interestChoices)).toEqual([{ share: false }]);
    expect((await seen(kavya, '/products/patang-crm/pricing')).status).toBe(204);
    expect(await visits()).toHaveLength(0);
    expect((await kavya.post('/account/interest', { share: 'no' })).headers.get('location')).toBe('/account/interest?saved=no');
    const page = await (await kavya.get('/account/interest')).text();
    expect(page).toContain('If you’re the only one from your company here, we never list it.');
    expect(page).toContain('never by your IP address');

    const meera = await member('meera@gmail.com');
    expect(await (await meera.get('/account/requests')).text()).not.toContain('is interested in their product');
    expect((await meera.post('/account/interest', { share: 'yes' })).status).toBe(404);
  });

  it('notes the pages of someone who said yes, but not with Global Privacy Control, and not a business’s own people', async () => {
    expect((await team[0]!.post('/account/interest', { share: 'yes' })).headers.get('location')).toBe('/account/interest?saved=yes');
    for (const email of ['arjun@northwind.example', 'sana@northwind.example']) {
      const b = await member(email);
      await b.post('/account/interest', { share: 'yes' });
      team.push(b);
    }
    for (const b of team) expect((await seen(b, '/products/patang-crm/pricing')).status).toBe(204);
    await seen(team[0]!, '/products/patang-crm/pricing'); // the same page again the same day counts once
    await seen(team[0]!, '/account/requests');
    await seen(team[1]!, '/products/patang-crm/alternatives', { 'sec-gpc': '1' });
    expect((await visits()).map((v) => [v.kind, v.domain])).toEqual([['pricing', 'northwind.example'], ['pricing', 'northwind.example'], ['pricing', 'northwind.example']]);

    await riya.post('/account/interest', { share: 'yes' });
    await seen(riya, '/products/patang-crm/pricing');
    expect(await visits()).toHaveLength(3);
    expect((await env.deps.db.select().from(interestChoices)).length).toBe(4); // Meera's yes was refused
  });

  it('lists a company from 3 visits by 3 people, from the next day, with how strong it is', async () => {
    expect(await listed()).toContain('None yet.');
    env.clock.advance(DAY);
    expect(await listed()).toContain('northwind.example Medium');

    // Two people from one company never show, however much they look.
    for (const email of ['a@acme.example', 'b@acme.example']) {
      const b = await member(email);
      await b.post('/account/interest', { share: 'yes' });
      for (const p of ['/products/patang-crm/pricing', '/products/patang-crm/alternatives', '/compare/meghdoot-crm-vs-patang-crm']) await seen(b, p);
    }
    for (const b of team) await seen(b, '/compare/meghdoot-crm-vs-patang-crm');
    await team[2]!.post('/account/shortlist/add', { slug: 'patang-crm' });
    await createEventBus().drainAll(env.deps);
    expect((await visits()).filter((v) => v.kind === 'shortlist')).toHaveLength(1);
    env.clock.advance(DAY);
    const page = await listed();
    expect(page).toContain('northwind.example High');
    expect(page).not.toContain('acme.example');
    expect(page).not.toMatch(/arjun|sana|kavya/);
    expect(await (await riya.get(`${PAGE}?strength=Low`)).text()).toContain('No company at this strength.');
    const csv = await riya.get(`${PAGE}.csv`);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(await csv.text()).toBe('Company,Strength\r\nnorthwind.example,High\r\n');
    // Another business sees nothing of it.
    const arvind = new Browser(env);
    await arvind.signIn('arvind@meghdootcrm.example', 'business', 'Arvind Rao');
    expect((await arvind.get(PAGE)).status).toBe(404);
    expect((await arvind.get(`${PAGE}.csv`)).status).toBe(404);
  });

  it('is in the buyer’s download, and goes when they say no, with the account, and after 30 days', async () => {
    const kavya = await idOf('kavya@northwind.example');
    const copy = await interestExport(env.deps.db, kavya);
    expect(copy.shareMyCompanysInterest).toBe(true);
    expect(copy.visits.map((v) => `${v.page} ${v.product}`).sort()).toEqual(['compare Meghdoot CRM', 'compare Patang CRM', 'pricing Patang CRM']);

    await team[0]!.post('/account/interest', { share: 'no' });
    expect((await visits()).filter((v) => v.userId === kavya)).toHaveLength(0);
    const arjun = await idOf('arjun@northwind.example');
    await env.deps.db.transaction((tx) => forgetInterest(tx, arjun));
    expect((await visits()).filter((v) => v.userId === arjun)).toHaveLength(0);
    expect(await env.deps.db.select().from(interestChoices).where(eq(interestChoices.userId, arjun))).toHaveLength(0);

    env.clock.advance(31 * DAY);
    expect((await runHousekeeping(env.deps)).interestVisits).toBeGreaterThan(0);
    expect(await visits()).toHaveLength(0);
  });
});
