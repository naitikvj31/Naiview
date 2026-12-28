/** G25 and G26: the owners hear once a month at 80% and at 100% of the plan's review invites. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { INVITE } from '../../src/modules/invites/domain';
import { reviewLinks } from '../../src/modules/invites/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/business/listings/saral-books/invites';
let env: TestEnv;
let team: Browser;
let n = 0;

const drain = () => createEventBus().drainAll(env.deps);
const one = (email: string) => ({ first_name: 'Riya', email, days: '30', consent: 'yes' });
const sent = (kind: string) => env.mailer.sent.filter((m) => m.kind === kind);
/** Invites already used this month, as rows: the count is all that matters here. */
const fill = async (count: number) => {
  const l = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'saral-books')))[0]!;
  const now = env.clock.now;
  await env.deps.db.insert(reviewLinks).values(
    Array.from({ length: count }, () => ({ id: crypto.randomUUID(), listingId: l.id, vendorId: l.vendorId!, createdBy: l.vendorId!, codeHash: `filler-${n++}`, status: 'cancelled' as const, createdAt: now, expiresAt: now })),
  );
};

beforeAll(async () => {
  env = await makeEnv();
  team = new Browser(env);
  await team.signIn('jatin@saralbooks.example', 'business');
});
afterAll(() => env.close());

describe('the month’s review invites', () => {
  it('says nothing below 80%', async () => {
    await fill(INVITE.perMonth * 0.8 - 2);
    expect((await team.post(PAGE, one('first@person.example'))).status).toBe(303);
    await drain();
    expect(sent('G25')).toHaveLength(0);
  });

  it('sends G25 to the owners once, at 80%', async () => {
    expect((await team.post(PAGE, one('second@person.example'))).status).toBe(303);
    await drain();
    expect(sent('G25').length).toBeGreaterThanOrEqual(1);
    const mail = sent('G25')[0]!;
    expect(mail.subject).toBe('Saral Software has used 80% of this month’s review invites');
    expect(mail.text).toContain(`you’ve sent ${INVITE.perMonth * 0.8} of the ${INVITE.perMonth} review invites in your plan this month`);
    expect(mail.text).toContain('http://localhost/for-businesses#plans');
    expect(await (await new Browser(env).get('/for-businesses')).text()).toContain(`send ${INVITE.perMonth} review invites a month`);
    const before = sent('G25').length;
    expect((await team.post(PAGE, one('third@person.example'))).status).toBe(303);
    await drain();
    expect(sent('G25')).toHaveLength(before);
  });

  it('sends G26 at 100%, then the form says when invites start again', async () => {
    await fill(INVITE.perMonth - INVITE.perMonth * 0.8 - 2);
    expect((await team.post(PAGE, one('last@person.example'))).status).toBe(303);
    await drain();
    const mail = sent('G26')[0]!;
    expect(mail.subject).toBe('Review invites for Saral Software are paused until 1 Jan 2027 (UTC)');
    expect(mail.text).toContain(`you’ve sent all ${INVITE.perMonth} review invites in your plan this month, so new ones wait until 1 Jan 2027 (UTC)`);
    const refused = await team.post(PAGE, one('more@person.example'));
    expect(refused.status).toBe(422);
  });

  it('forgets last month’s notes when a new month starts', async () => {
    env.clock.advance(62 * 86_400_000);
    expect((await runHousekeeping(env.deps)).usageNotices).toBe(2);
  });
});
