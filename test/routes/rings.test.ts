/** Acting on a review ring (O04): asking, the second trust lead's approval, sending back, and what approving does, invites paused included (G16). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../../src/modules/identity/tables';
import { listings } from '../../src/modules/catalog/tables';
import { sweepInvites } from '../../src/modules/invites';
import { invitePauses, reviewLinks } from '../../src/modules/invites/tables';
import { reviewDecisions, reviewQueue, reviews } from '../../src/modules/reviews/tables';
import { ringCases } from '../../src/modules/trust/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const NET = 'e'.repeat(64);
const DAY = 86_400_000;
const PAGE = `/clusters/network/${NET}`;
const NOTE = 'Three new accounts, one office network, five stars for one product within two days.';
let env: TestEnv;
let senior: Browser;
let otherSenior: Browser;
let lead: Browser;
let lead2: Browser;
let admin: Browser;
const people: { email: string; id: string; b: Browser }[] = [];
const written: Record<string, string> = {};
const OWNER = 'riya@patangcrm.example';
let patang: typeof listings.$inferSelect;

async function addReview(key: string, authorId: string, slug: string, status: 'published' | 'in_review' | 'needs_info') {
  const [l] = await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug));
  const [base] = await env.deps.db.select().from(reviews).where(eq(reviews.listingId, l!.id)).limit(1);
  const id = uuidv7();
  const publicId = id.replace(/-/g, '').slice(-8);
  const at = new Date(env.clock.now.getTime() - DAY);
  await env.deps.db
    .insert(reviews)
    .values({ ...base!, id, publicId, authorId, status, rating: 5, ipPrefixHash: NET, deviceHash: null, createdAt: at, publishedAt: status === 'published' ? at : null, publicNote: null });
  written[key] = publicId;
  return id;
}

const statusOf = async (key: string) => (await env.deps.db.select().from(reviews).where(eq(reviews.publicId, written[key]!)))[0]!;
const ask = (b: Browser, form: Record<string, string> = { lock: 'yes', takeDown: 'yes', ringNote: NOTE }) => b.post(`${PAGE}/ring`, form);

beforeAll(async () => {
  env = await makeEnv();
  patang = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
  for (const [i, name] of ['Ring One', 'Ring Two', 'Ring Three'].entries()) {
    const email = `ring${i}@ringtest.example`;
    const b = new Browser(env);
    await b.signIn(email, 'member', name);
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
    people.push({ email, id: u!.id, b });
  }
  await addReview('held', people[0]!.id, 'patang-crm', 'in_review');
  await addReview('live1', people[1]!.id, 'patang-crm', 'published');
  await addReview('live2', people[2]!.id, 'patang-crm', 'published');
  // Waiting for its writer's fix, with an appeal against that decision in the queue: the appeal decides it.
  const appealed = await addReview('appealed', people[2]!.id, 'saral-sales', 'needs_info');
  await env.deps.db.insert(reviewQueue).values({ reviewId: appealed, kind: 'appeal', dueAt: new Date(env.clock.now.getTime() + DAY), createdAt: env.clock.now });
  senior = await deskBrowser(env, 'meera', 'Meera Rao', 'senior_moderator');
  otherSenior = await deskBrowser(env, 'dev', 'Dev Menon', 'senior_moderator');
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  lead2 = await deskBrowser(env, 'lata', 'Lata Menon', 'trust_lead');
  admin = await deskBrowser(env, 'arjun', 'Arjun Das', 'admin');
});
afterAll(() => env.close());

describe('acting on a review ring', () => {
  it('asks for an action and a reason before anything waits', async () => {
    const page = await (await senior.get(PAGE)).text();
    expect(page).toContain('Act on this ring');
    expect(page).toContain('Lock 3 accounts');
    expect(page).toContain('Take down 3 reviews');
    expect(page).toContain('1 waiting won’t be published; 2 published come down with a note on the page; 1 with an appeal waiting is left to the appeal.');
    // The ring praised Patang CRM, which has a business: its invites can pause, and the asker sees the email's subject.
    expect(page).toContain(`Pause ${patang.companyName}’s review invites for 30 days`);
    expect(page).toContain(`“Review invites for ${patang.companyName} are paused until 20 Jan 2027 (UTC)”`);
    const bad = await ask(senior, { ringNote: 'Looks bad.' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Not asked yet');
    expect(html).toContain('Choose at least one action.');
    expect(html).toContain('Write 20 to 1,000 characters on why this is a ring. You have 10.');
    expect(await env.deps.db.select().from(ringCases)).toEqual([]);
  });

  it('lets the asker or a trust lead send it back, and no one else', async () => {
    expect((await ask(senior)).headers.get('location')).toBe(`${PAGE}?done=asked`);
    expect((await ask(senior)).headers.get('location')).toBe(`${PAGE}?done=waiting`);
    expect((await otherSenior.post(`${PAGE}/ring/send-back`, {})).headers.get('location')).toBe(`${PAGE}?done=none`);
    expect((await lead2.post(`${PAGE}/ring/send-back`, {})).headers.get('location')).toBe(`${PAGE}?done=sent_back`);
    expect(await (await senior.get(PAGE)).text()).toContain('Sent back by Lata Menon');
    await ask(senior);
    expect(await (await senior.get(PAGE)).text()).toContain('Take it back</button>');
    expect((await senior.post(`${PAGE}/ring/send-back`, {})).headers.get('location')).toBe(`${PAGE}?done=sent_back`);
    const states = (await env.deps.db.select({ state: ringCases.state }).from(ringCases)).map((r) => r.state);
    expect(states).toEqual(['sent_back', 'sent_back']);
    expect(await statusOf('held')).toMatchObject({ status: 'in_review' });
  });

  it('never lets the asker approve, on screen or in the database', async () => {
    expect((await ask(lead2, { lock: 'yes', takeDown: 'yes', pause: 'yes', ringNote: NOTE })).headers.get('location')).toBe(`${PAGE}?done=asked`);
    const page = await (await lead2.get(PAGE)).text();
    expect(page).toContain('You asked, so a trust lead other than you approves it.');
    expect(page).not.toContain('Approve: ');
    expect((await lead2.post(`${PAGE}/ring/approve`, {})).headers.get('location')).toBe(`${PAGE}?done=own`);
    expect((await senior.post(`${PAGE}/ring/approve`, {})).status).toBe(403);
    const [c] = await env.deps.db.select().from(ringCases).where(eq(ringCases.state, 'waiting'));
    await expect(env.deps.db.update(ringCases).set({ state: 'approved', decidedBy: c!.askedBy, decidedAt: env.clock.now }).where(eq(ringCases.id, c!.id))).rejects.toThrow();
    // While it waits, the cluster can't be marked normal instead.
    expect((await senior.post(`${PAGE}/normal`, { reason: 'office', note: 'One company’s office network.' })).headers.get('location')).toBe(`${PAGE}?done=waiting`);
  });

  it('lists it in Approvals for trust leads, not for admins', async () => {
    const list = await (await lead.get('/approvals')).text();
    expect(list).toContain('Review ring');
    expect(list).toContain('Cluster N-EEEEEE');
    expect(list).toContain('Lock 3 accounts, take down their reviews and pause a business’s review invites');
    expect(list).toContain(`href="${PAGE}"`);
    expect(list).toMatch(/Approvals<\/span>\s*<span[^>]*>1</);
    expect(await (await admin.get('/approvals')).text()).not.toContain('Review ring');
    expect(await (await lead2.get('/approvals')).text()).toContain('You asked');
  });

  it('locks the accounts and takes the reviews down once a second trust lead approves', async () => {
    const page = await (await lead.get(PAGE)).text();
    expect(page).toContain('Waiting for a second approver');
    expect(page).toContain(NOTE);
    expect(page).toContain(`Approve: lock 3 accounts, take down 3 reviews and pause ${patang.companyName}’s review invites for 30 days</button>`);
    expect((await lead.post(`${PAGE}/ring/approve`, {})).headers.get('location')).toBe(`${PAGE}?done=approved`);

    expect(await statusOf('held')).toMatchObject({ status: 'rejected', publicNote: null });
    const live = await statusOf('live1');
    expect(live.status).toBe('removed');
    expect(live.publicNote).toMatch(/^A review was removed here on .+ because the writer didn’t use Patang CRM\.$/);
    expect(await statusOf('appealed')).toMatchObject({ status: 'needs_info' });
    const decided = await env.deps.db.select().from(reviewDecisions).where(eq(reviewDecisions.teamNote, 'Review ring N-EEEEEE'));
    expect(decided.map((d) => `${d.action}:${d.reason}`).sort()).toEqual(['reject:fake', 'remove:fake', 'remove:fake']);
    expect(await env.deps.db.select().from(reviewQueue).where(eq(reviewQueue.kind, 'appeal'))).toHaveLength(1);

    for (const p of people) {
      const [u] = await env.deps.db.select().from(users).where(eq(users.id, p.id));
      expect(u).toMatchObject({ state: 'suspended', lockReason: 'it was one of several accounts on one network writing reviews together.' });
      expect(env.mailer.lastTo(p.email, 'B13')?.text).toContain('one of several accounts on one network writing reviews together');
      expect((await p.b.get('/account/reviews')).status).toBe(303);
    }
    expect(env.mailer.lastTo(people[0]!.email, 'C07')?.subject).toBe('We can’t publish your review of Patang CRM');
    const removed = env.mailer.lastTo(people[1]!.email, 'C19')!;
    expect(removed.subject).toBe('We’ve removed your review of Patang CRM');
    expect(removed.text).toContain('because the writer didn’t use Patang CRM');
    expect(removed.text).toContain('/appeals/new?d=D-');

    const [c] = await env.deps.db.select().from(ringCases).where(eq(ringCases.state, 'approved'));
    expect(c!.result).toEqual({ locked: 3, rejected: 1, removed: 2, left: 1, pausedUntil: '2027-01-20T06:00:00.000Z' });
    const [pause] = await env.deps.db.select().from(invitePauses).where(eq(invitePauses.vendorId, patang.vendorId!));
    expect(pause).toMatchObject({ listingId: patang.id, until: new Date('2027-01-20T06:00:00.000Z') });
    expect(pause!.caseId).toMatch(/^S-[0-9A-Z]{6}$/);
    const g16 = env.mailer.lastTo(OWNER, 'G16')!;
    expect(g16.subject).toBe(`Review invites for ${patang.companyName} are paused until 20 Jan 2027 (UTC)`);
    expect(g16.text).toContain(`Reply to this email within 30 days with case ${pause!.caseId}`);
    const trail = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'trust.ring_approved'), eq(auditLog.target, 'N-EEEEEE')));
    expect(trail).toHaveLength(1);

    const after = await (await lead.get(`${PAGE}?done=approved`)).text();
    expect(after).toContain('Approved and done. Each person is told by email and can appeal.');
    expect(after).toContain('Ring acted on');
    expect(after).toContain(
      `3 accounts locked; 1 waiting review not published; 2 published reviews removed, with a note on the page; 1 review left to its appeal; review invites for ${patang.companyName} paused until 20 Jan 2027.`,
    );
    expect(after).not.toContain('Act on this ring');
    expect(after).not.toContain('Mark normal</button>');
    expect(await (await lead.get('/clusters')).text()).toContain('No open clusters.');
    expect(await (await lead.get('/clusters?show=ring')).text()).toContain('Ring: acted on');
    expect((await lead.post(`${PAGE}/ring/approve`, {})).headers.get('location')).toBe(`${PAGE}?done=none`);
    expect(await (await lead.get('/approvals')).text()).toContain('Nothing waits for a second person.');
  });

  it('holds the business’s invites, resends and reminders until the pause ends', async () => {
    const owner = new Browser(env);
    await owner.signIn(OWNER, 'business');
    const base = '/business/listings/patang-crm/invites';
    expect(await (await owner.get(base)).text()).toContain('Review invites are paused until 20 Jan 2027: our checks linked a group of fake accounts');
    const refused = await owner.post(base, { first_name: 'Asha', email: 'asha@buyer.example', days: '14', consent: 'yes' });
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain('Review invites are paused until 20 Jan 2027');
    // A reminder that falls due while paused is dropped.
    const id = uuidv7();
    await env.deps.db.insert(reviewLinks).values({
      id, listingId: patang.id, vendorId: patang.vendorId!, createdBy: uuidv7(), codeHash: `h-${id}`, emailHash: `e-${id}`, emailEnc: await env.deps.keys.encrypt('old@buyer.example'),
      firstNameEnc: await env.deps.keys.encrypt('Old'), zone: 'Asia/Kolkata', createdAt: new Date(env.clock.now.getTime() - 5 * DAY), expiresAt: new Date(env.clock.now.getTime() + 9 * DAY), remindAt: new Date(env.clock.now.getTime() - 60_000),
    });
    const before = env.mailer.sent.length;
    await sweepInvites(env.deps);
    expect(env.mailer.sent.slice(before).filter((m) => m.kind === 'E03')).toEqual([]);
    expect((await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, id)))[0]!.remindedAt).not.toBeNull();
    env.clock.advance(31 * DAY);
    expect(await (await owner.get(base)).text()).not.toContain('Review invites are paused');
  });
});
