/** Fraud signals: clusters (F02) on the desk: who sees them, the list and one cluster, and marking one normal. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { sweepTrust } from '../../src/modules/trust';
import { clusterNotes } from '../../src/modules/trust/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

const NET = 'f'.repeat(64);
const DAY = 86_400_000;
const PAGE = `/clusters/network/${NET}`;
let env: TestEnv;
let mod: Browser;
let senior: Browser;
const ids: Record<string, string> = {};

async function addReview(slug: string, daysAgo: number, status: 'published' | 'in_review' = 'published') {
  const [base] = await env.deps.db.select().from(reviews).where(eq(reviews.listingId, ids[slug]!)).limit(1);
  const id = uuidv7();
  const publicId = id.replace(/-/g, '').slice(-8);
  const at = new Date(env.clock.now.getTime() - daysAgo * DAY);
  await env.deps.db.insert(reviews).values({ ...base!, id, publicId, authorId: uuidv7(), status, ipPrefixHash: NET, deviceHash: null, createdAt: at, publishedAt: status === 'published' ? at : null });
  return publicId;
}

beforeAll(async () => {
  env = await makeEnv();
  for (const l of await env.deps.db.select({ id: listings.id, slug: listings.slug }).from(listings)) ids[l.slug] = l.id;
  await addReview('patang-crm', 2);
  await addReview('patang-crm', 4, 'in_review');
  await addReview('saral-sales', 3);
  mod = await deskBrowser(env, 'kunal', 'Kunal Shah', 'moderator');
  senior = await deskBrowser(env, 'meera', 'Meera Rao', 'senior_moderator');
});
afterAll(() => env.close());

describe('fraud-signal clusters', () => {
  it('lists a network three accounts used, with the same product first', async () => {
    const page = await (await mod.get('/clusters')).text();
    expect(page).toContain(`href="${PAGE}">N-FFFFFF</a>`);
    expect(page).toContain('Patang CRM (2), Saral Sales (1)');
    expect(page).toContain('Same product within 7 days');
    expect(page).toMatch(/Fraud signals<\/span>\s*<span[^>]*>1</);
    expect(page).toMatch(/Reviews waiting<\/span><span class="n">1</);
  });

  it('shows one cluster’s reviews; a moderator reads but cannot mark it normal', async () => {
    const page = await (await mod.get(PAGE)).text();
    expect(page).toContain('Cluster N-FFFFFF');
    expect(page).toContain('1 waiting, 2 live, 0 not published');
    expect(page).toContain('All 3 accounts used one network');
    expect(page).toContain('3 reviews written within 2 days');
    expect(page).toMatch(/2 reviews of Patang CRM[,:]/);
    expect(page).not.toContain('also used one device');
    expect(page).toContain('Senior moderators and trust leads mark a cluster normal or ask to act on a ring.');
    expect(page).not.toContain('Act on this ring');
    expect(page).not.toContain('Mark normal</button>');
    expect((await mod.post(`${PAGE}/normal`, { reason: 'office', note: 'Colleagues at one office.' })).status).toBe(403);
    expect((await mod.get(`/clusters/network/${'0'.repeat(64)}`)).headers.get('location')).toBe('/clusters?done=gone');
    expect((await mod.get('/clusters/network/nothex')).status).toBe(404);
  });

  it('asks a senior for a reason and a note, then audits it and moves it to Marked normal', async () => {
    const bad = await senior.post(`${PAGE}/normal`, { reason: '', note: 'short' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Choose what this network or device is.');
    expect(html).toContain('You have 5.');
    const ok = await senior.post(`${PAGE}/normal`, { reason: 'office', note: 'One company’s office network; the reviews read differently.' });
    expect(ok.headers.get('location')).toBe('/clusters?done=normal');
    const list = await (await senior.get('/clusters?done=normal')).text();
    expect(list).toContain('Marked normal. A review from it after now opens it again.');
    expect(list).toContain('No open clusters.');
    expect(await (await senior.get('/clusters?show=normal')).text()).toContain('Normal: an office or co-working space');
    const trail = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'trust.cluster_normal'), eq(auditLog.target, 'N-FFFFFF')));
    expect(trail.map((t) => t.detail)).toEqual([{ reason: 'office' }]);
  });

  it('opens again when a newer review comes from it, and the note goes after 60 days', async () => {
    env.clock.advance(60_000);
    await addReview('saral-sales', 0);
    expect(await (await mod.get('/clusters')).text()).toContain(`href="${PAGE}">N-FFFFFF</a>`);
    env.clock.advance(61 * DAY);
    expect((await sweepTrust(env.deps)).clusterNotes).toBe(1);
    expect(await env.deps.db.select().from(clusterNotes)).toEqual([]);
  });

  it('is not for support', async () => {
    const support = await deskBrowser(env, 'asha', 'Asha Menon', 'support');
    expect((await support.get('/clusters')).status).toBe(403);
  });
});
