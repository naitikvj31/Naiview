/** A business's own invite message and reminder (K07): who can change it, the checks, and what each link sends. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { inviteMessages, reviewLinks } from '../../src/modules/invites/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const INVITES = '/business/listings/patang-crm/invites';
const PAGE = `${INVITES}/message`;
const DAY = 86_400_000;
const OWNER = 'riya@patangcrm.example';
let env: TestEnv;
let owner: Browser;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business');
  owner.cookies.set('nv_tz', 'UTC');
});
afterAll(() => env.close());

const words = (o: Record<string, string> = {}) => ({
  subject: '{first_name}, how is {product} working?',
  body: 'Hi {first_name}, {business} here. Would you review {product}? Good or bad, it helps other buyers.\nIt takes 4 minutes: {link}',
  sign_off: 'Arjun, Patang Labs',
  remind: 'yes',
  remind_days: '2',
  act: 'save',
  ...o,
});
const invite = (email: string, firstName: string) => owner.post(INVITES, { first_name: firstName, email, days: '30', consent: 'yes' });
const linkFor = async (email: string) =>
  (await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.emailHash, await env.deps.keys.hash('email', email))).orderBy(reviewLinks.createdAt)).at(-1)!;
const saved = async () => env.deps.db.select().from(inviteMessages);

/** The hourly job, then the delivery of what it queued. */
async function hourly() {
  await runHousekeeping(env.deps);
  await createEventBus().drainAll(env.deps);
}
/** Noon UTC, `days` whole days on: daytime for links sent from UTC. */
const toNoonAfter = (days: number) => env.clock.advance(days * DAY - (env.clock.now.getTime() % DAY) + 12 * 3_600_000);

describe('who can see and change it', () => {
  it('starts the team with NaiView’s words and a preview, linked from the invite page', async () => {
    expect(await (await owner.get(INVITES)).text()).toContain(`href="${PAGE}"`);
    const res = await owner.get(PAGE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    expect(html).toContain('New links use NaiView’s invite until you save your own.');
    expect(html).toContain('value="How’s {product} working for you?"');
    expect(html).toContain('The Patang Labs team');
    // The preview fills in the sample customer and the product.
    expect(html).toContain('<strong>How’s Patang CRM working for you?</strong>');
    expect(html).toContain('Hi Kabir, Patang Labs asked us to invite you to review Patang CRM.');
    expect(html).toContain('Day 0: link sent · day 4: reminder');
  });

  it('lets a read-only teammate look but not change it, and keeps other companies and strangers out', async () => {
    const analyst = new Browser(env);
    await analyst.signIn('kiran@patangcrm.example', 'business');
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'kiran@patangcrm.example')));
    const vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.v!;
    await env.deps.db.insert(vendorMembers).values({ vendorId, userId: u!.id, role: 'analyst', status: 'active' });
    const html = await (await analyst.get(PAGE)).text();
    expect(html).toContain('Your role can see the message but not change it.');
    expect(html).not.toContain(`action="${PAGE}"`);
    expect((await analyst.post(PAGE, words())).status).toBe(404);
    const rival = new Browser(env);
    await rival.signIn('arvind@meghdoot.example', 'business');
    expect((await rival.get(PAGE)).status).toBe(404);
    expect((await rival.post(PAGE, words())).status).toBe(404);
    expect((await new Browser(env).get(PAGE)).status).toBe(303);
    expect(await saved()).toEqual([]);
  });
});

describe('the checks', () => {
  it('names every problem and saves nothing until they’re fixed', async () => {
    const res = await owner.post(PAGE, words({ subject: 'Hi', body: 'Please review us at patang.example, it helps a lot: {link}', sign_off: 'x', remind_days: '40' }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Write a subject of 10 to 80 characters. You have 2.');
    expect(html).toContain('Only the review link can be in the message. Remove “patang.example”.');
    expect(html).toContain('Add a sign-off of 2 to 40 characters');
    expect(html).toContain('Choose 1 to 28 days for the reminder.');
    expect(html).toContain('value="Hi"');
    expect(await saved()).toEqual([]);
  });

  it('shows what was typed as text in the preview, never as markup', async () => {
    const res = await owner.post(PAGE, words({ body: 'Hi {first_name}, <script>alert(1)</script> would you review {product}? {link}', act: 'preview' }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(await saved()).toEqual([]);
  });
});

describe('what links send', () => {
  it('sends a test with unsaved words to the person who asked, and saves nothing', async () => {
    const res = await owner.post(PAGE, words({ subject: 'Draft: how is {product}?', act: 'test' }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Test sent to your email, with the words above.');
    const mail = env.mailer.lastTo(OWNER, 'E05')!;
    expect(mail.subject).toBe('Test: Draft: how is Patang CRM?');
    expect(mail.text).toContain('This is a test.');
    expect(mail.text).toContain('Patang Labs here. Would you review Patang CRM?');
    expect(await saved()).toEqual([]);
  });

  it('uses the saved message for new links, sends the one reminder on the chosen day, and keeps each link’s words after an edit', async () => {
    const res = await owner.post(PAGE, words());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${PAGE}?done=saved`);
    const html = await (await owner.get(res.headers.get('location')!)).text();
    expect(html).toContain('Saved. New links use this message from now.');
    expect(html).toContain('New links use your message, saved');

    expect((await invite('tara@lotus.example', 'Tara')).status).toBe(303);
    await createEventBus().drainAll(env.deps);
    const mail = env.mailer.lastTo('tara@lotus.example', 'E01')!;
    expect(mail.subject).toBe('Tara, how is Patang CRM working?');
    expect(mail.text).toMatch(/Hi Tara, Patang Labs here\. Would you review Patang CRM\? Good or bad, it helps other buyers\.\s+It takes 4 minutes: \S+\/r\/[A-Za-z0-9_-]{20} \(http\S+\/r\/[A-Za-z0-9_-]{20}\)/);
    expect(mail.text).toContain('Arjun, Patang Labs');
    expect(mail.text).toContain('Patang Labs asked us to invite you');
    const link = await linkFor('tara@lotus.example');
    expect(link.messageId).toBe((await saved())[0]!.id);
    expect(link.remindAt!.getTime() - link.createdAt.getTime()).toBe(2 * DAY);

    // A new version: Tara's link keeps the words it was sent with, a new link gets the new ones.
    expect((await owner.post(PAGE, words({ subject: 'A quick review of {product}?', remind: '' }))).status).toBe(303);
    expect((await invite('sam@lotus.example', 'Sam')).status).toBe(303);
    const sam = await linkFor('sam@lotus.example');
    expect(sam.remindAt).toBeNull();

    toNoonAfter(2);
    await hourly();
    const reminder = env.mailer.lastTo('tara@lotus.example', 'E03')!;
    expect(reminder.subject).toBe('Reminder: Tara, how is Patang CRM working?');
    expect(reminder.text).toContain('Hi Tara, Patang Labs here.');
    expect(env.mailer.lastTo('sam@lotus.example', 'E01')!.subject).toBe('A quick review of Patang CRM?');

    toNoonAfter(10);
    await hourly();
    expect(env.mailer.sent.filter((m) => m.to === 'tara@lotus.example' && m.kind === 'E03')).toHaveLength(1);
    expect(env.mailer.lastTo('sam@lotus.example', 'E03')).toBeUndefined();
  });
});
