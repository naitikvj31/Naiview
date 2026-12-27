/** K05 asks the admins once a quarter to confirm everyone's access; K10 tells them when someone's access is removed. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { staffMembers } from '../../src/modules/staff/tables';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let admin: Browser;

const idOf = async (name: string) => (await env.deps.db.select({ id: staffMembers.id }).from(staffMembers).where(eq(staffMembers.name, name)))[0]!.id;
const mailTo = (email: string, subject: RegExp) => env.mailer.sent.filter((m) => m.to === email && subject.test(m.subject));

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'kiran', 'Kiran Joshi', 'admin');
});
afterAll(() => env.close());

describe('team emails', () => {
  it('waits for a second person, then asks each admin once a quarter about the others', async () => {
    expect((await runHousekeeping(env.deps)).accessReviewNotices).toBe(0);
    await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    await deskBrowser(env, 'tara', 'Tara Menon', 'admin');
    expect((await runHousekeeping(env.deps)).accessReviewNotices).toBe(1);
    await createEventBus().drainAll(env.deps);
    const kiran = mailTo('kiran@naiview.com', /^Access review/);
    expect(kiran).toHaveLength(1);
    expect(kiran[0]!.subject).toBe('Access review for October to December 2026: 2 people to check');
    expect(kiran[0]!.text).toContain('Finish by 31 Dec 2026');
    expect(kiran[0]!.text).toContain('/team');
    expect(mailTo('tara@naiview.com', /^Access review/)).toHaveLength(1);
    expect(mailTo('meera@naiview.com', /^Access review/)).toHaveLength(0);
    // The same quarter isn't asked again.
    expect((await runHousekeeping(env.deps)).accessReviewNotices).toBe(0);
  });

  it('tells every admin who removed whose access, and what was done', async () => {
    const meera = await idOf('Meera Iyer');
    const res = await admin.post(`/team/${meera}/remove`, { confirm: 'yes' });
    expect(res.status).toBe(303);
    await createEventBus().drainAll(env.deps);
    const kiran = mailTo('kiran@naiview.com', /access is removed/);
    expect(kiran).toHaveLength(1);
    expect(kiran[0]!.subject).toBe('Meera Iyer’s access is removed');
    expect(kiran[0]!.text).toContain('you removed Meera Iyer’s access to the staff console on 21 Dec 2026');
    expect(kiran[0]!.text).toContain('Passkeys deleted, so they can’t sign back in');
    expect(mailTo('tara@naiview.com', /access is removed/)[0]!.text).toContain('Kiran Joshi removed Meera Iyer’s access');
    expect(mailTo('meera@naiview.com', /access is removed/)).toHaveLength(0);
  });
});
