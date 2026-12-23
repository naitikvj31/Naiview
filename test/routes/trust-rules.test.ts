/** Trust rules (O02) on the desk: every rule, how the score decides, and what became of the reviews each rule hit. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { RULES } from '../../src/modules/trust';
import { riskScores } from '../../src/modules/trust/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { deskBrowser } from '../desk';
import { makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;

async function scored(status: 'published' | 'rejected' | 'in_review', codes: string[], daysAgo = 1, decision = 'in_review') {
  const [l] = await env.deps.db.select({ id: listings.id }).from(listings).where(eq(listings.slug, 'patang-crm'));
  const [base] = await env.deps.db.select().from(reviews).where(eq(reviews.listingId, l!.id)).limit(1);
  const id = uuidv7();
  const at = new Date(env.clock.now.getTime() - daysAgo * DAY);
  await env.deps.db.insert(reviews).values({ ...base!, id, publicId: id.replace(/-/g, '').slice(-8), authorId: uuidv7(), status, createdAt: at });
  await env.deps.db.insert(riskScores).values({ id: uuidv7(), reviewId: id, score: 30, modelVersion: 'rules-v0', reasonCodes: codes.map((code) => ({ code, points: 10 })), decision, at });
}

beforeAll(async () => {
  env = await makeEnv();
  await env.deps.db.delete(riskScores);
  await scored('rejected', ['R204_NEAR_DUPLICATE', 'R120_NEW_ACCOUNT']);
  await scored('published', ['R120_NEW_ACCOUNT']);
  await scored('in_review', ['R120_NEW_ACCOUNT']);
  await scored('rejected', ['R342_OWN_TEAM_NETWORK'], 9); // before the 7 days
});
afterAll(() => env.close());

describe('trust rules', () => {
  it('lists every rule with its points, and how the score decides at this stage', async () => {
    const mod = await deskBrowser(env, 'kunal', 'Kunal Shah', 'moderator');
    const page = await (await mod.get('/trust-rules')).text();
    for (const r of RULES) expect(page).toContain(`<code>${r.code.split('_')[0]}</code>`);
    expect(page).toContain('Launch stage: a person reads every review, whatever its score.');
    expect(page).toContain('+14, or +22 when two or more did');
    expect(page).toContain('Rejects at once');
    expect(page).toMatch(/Trust rules<\/span>/);
    expect(page).toMatch(/Reviews scored, 7 days<\/span><span class="n">3</);
  });

  it('counts each rule’s reviews in 7 days and what became of them', async () => {
    const mod = await deskBrowser(env, 'ritu', 'Ritu Das', 'senior_moderator');
    const page = await (await mod.get('/trust-rules')).text();
    const row = (code: string) => new RegExp(`<code>${code}</code>[\\s\\S]*?</tr>`).exec(page)![0];
    expect(row('R120')).toContain('<td class="num">3</td>');
    expect(row('R120')).toContain('1 of 2 decided reviews not published; 1 waiting');
    expect(row('R204')).toContain('1 of 1 decided review not published');
    expect(row('R342')).toContain('<td class="num">0</td>');
  });

  it('is not for support', async () => {
    const support = await deskBrowser(env, 'asha', 'Asha Menon', 'support');
    expect((await support.get('/trust-rules')).status).toBe(403);
  });
});
