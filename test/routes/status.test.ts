/** NaiView status (Q03): the public page and feed, what the team posts from the desk, and keeping 400 days. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepStatus } from '../../src/modules/status';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
let env: TestEnv;
let admin: Browser;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'meera', 'Meera Iyer', 'admin');
});
afterAll(() => env.close());

const page = async (path = '/status', headers: Record<string, string> = {}) => (await new Browser(env).get(path, headers)).text();
/** Moves the clock while the admin keeps working, so the desk's 30-minute idle limit doesn't sign them out. */
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 20 * 60_000) {
    env.clock.advance(Math.min(left, 20 * 60_000));
    await admin.get('/incidents');
  }
}
const idFrom = (res: Response) => /\/incidents\/([0-9a-f-]{36})/.exec(res.headers.get('location') ?? '')![1]!;

describe('the public page', () => {
  it('says all is working, is indexed, fresh on each visit, and linked from the footer, sitemap and help center', async () => {
    const res = await new Browser(env).get('/status');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    expect(metaOf(html).robots).toBe('index, follow');
    expect(metaOf(html).canonical).toBe('http://localhost/status');
    expect(html).toContain('All systems working');
    expect(html.match(/100% up/g)).toHaveLength(6);
    expect(html).toContain('No problems in 90 days.');
    expect(html).not.toContain('Payments');
    expect(await page('/')).toContain('href="/status"');
    expect(await page('/sitemaps/core.xml')).toContain('/status</loc>');
    expect(await page('/help')).toMatch(/All systems working<\/span> <a href="\/status">NaiView status<\/a>/);
  });

  it('shows times in the visitor’s zone, or the one they pick', async () => {
    expect(await page('/status', { 'cf-ipcountry': 'IN' })).toContain('<option value="Asia/Kolkata" selected="">India</option>');
    const picked = await page('/status?tz=Europe/London');
    expect(picked).toContain('<option value="Europe/London" selected="">United Kingdom</option>');
    expect(metaOf(picked).robots).toBe('noindex, follow');
    expect(await page('/status?tz=Not/AZone')).toContain('<option value="UTC" selected="">UTC</option>');
    // The older name of India's zone picks India on the list, and India shows once.
    const old = await page('/status?tz=Asia/Calcutta');
    expect(old).toContain('<option value="Asia/Kolkata" selected="">India</option>');
    expect(old.match(/>India<\/option>/g)).toHaveLength(1);
  });

  it('has a feed the edge can keep', async () => {
    const res = await new Browser(env).get('/status/feed.atom');
    expect(res.headers.get('content-type')).toBe('application/atom+xml; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    expect(res.headers.get('cache-tag')).toBe('site,status');
    expect(await res.text()).toContain('<title>NaiView status</title>');
  });
});

describe('a problem, from first post to review', () => {
  let id: string;

  it('is posted only by admins and trust leads, with every field checked', async () => {
    const mod = await deskBrowser(env, 'ravi', 'Ravi Kumar', 'moderator');
    expect((await mod.get('/incidents')).status).toBe(403);
    expect((await admin.get('/incidents')).status).toBe(200);
    const bad = await admin.post('/incidents/new', { title: 'Slow', impact: '', body: 'x' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Choose at least one part of NaiView.');
    expect(html).toContain('Choose how bad it is.');
  });

  it('goes on the page at once, clears the feed, and shows in the help center', async () => {
    env.edge.purged.length = 0;
    const res = await admin.post('/incidents/new', [
      ['title', 'Widgets are slower than usual'],
      ['parts', 'widgets'],
      ['parts', 'business'],
      ['impact', 'partial'],
      ['started', ''],
      ['body', 'Widgets take 6 seconds to load. Reviews and sign-in work.'],
    ]);
    expect(res.status).toBe(303);
    id = idFrom(res);
    expect(env.edge.purged).toContainEqual(['status']);
    const html = await page();
    expect(html).toContain('Widgets are slower than usual');
    expect(html).toContain('Affects Business dashboard and Widgets. Everything else is working.');
    expect(html).toContain('Looking into it');
    expect(html).toContain('Widgets take 6 seconds to load.');
    expect(html).toMatch(/Widgets<\/h3><span class="chip chip-bad">Partly down/);
    expect(await page('/help')).toContain('Widgets are slower than usual</span>');
    expect(await page('/status/feed.atom')).toContain('<title>Widgets are slower than usual: Looking into it</title>');
  });

  it('is updated, then fixed, and counts against uptime', async () => {
    await wait(HOUR);
    expect((await admin.post(`/incidents/${id}/update`, { state: 'identified', impact: 'slow', body: 'A database change slowed one query. Rolling it back.' })).status).toBe(303);
    await wait(HOUR);
    const fixed = await admin.post(`/incidents/${id}/update`, { state: 'resolved', impact: 'slow', body: 'Rolled back. Widgets load at normal speed again.' });
    expect(fixed.headers.get('location')).toBe(`/incidents/${id}?done=fixed`);
    expect((await admin.post(`/incidents/${id}/update`, { state: 'monitoring', impact: 'slow', body: 'This should not post after the fix.' })).headers.get('location')).toBe(`/incidents/${id}?done=gone`);
    const html = await page();
    expect(html).toContain('All systems working');
    // The impact ended as slower, so it doesn't count; the table and bars still show it.
    expect(html.match(/100% up/g)).toHaveLength(6);
    expect(html).toContain('Last problem: 21 Dec, slower than usual for 2 hours.');
    expect(html).toContain('<td>120 min</td>');
    const desk = await (await admin.get('/incidents')).text();
    expect(desk).toContain('Review due');
  });

  it('gets a written review that shows under Past incidents', async () => {
    const short = await admin.post(`/incidents/${id}/review`, { review: 'Fixed it.' });
    expect(short.status).toBe(422);
    const ok = await admin.post(`/incidents/${id}/review`, { review: 'Slower for 2 hours after a database change. Rolled back; changes now go to 5% of traffic first.' });
    expect(ok.headers.get('location')).toBe(`/incidents/${id}?done=review`);
    const html = await page();
    expect(html).toContain('Past incidents');
    expect(html).toContain('changes now go to 5% of traffic first');
    expect(await (await admin.get('/incidents')).text()).toContain('Review written');
  });

  it('counts down time against the part’s uptime', async () => {
    const res = await admin.post('/incidents/new', [['title', 'Emails are not going out'], ['parts', 'emails'], ['impact', 'down'], ['started', ''], ['body', 'Sign-in codes and invites are not being sent.']]);
    const down = idFrom(res);
    await wait(HOUR);
    await admin.post(`/incidents/${down}/update`, { state: 'resolved', impact: 'down', body: 'Emails are going out again, the late ones included.' });
    const html = await page();
    expect(html).toMatch(/Emails<\/h3>[\s\S]*?99\.9\d% up/);
    expect(html.match(/100% up/g)).toHaveLength(5);
  });
});

describe('planned maintenance', () => {
  it('must be posted a day ahead, shows as coming, then under way, and can end early', async () => {
    const soon = await admin.post('/incidents/new?kind=maintenance', [['title', 'Database upgrade'], ['parts', 'reviews'], ['starts', '2026-12-21T20:00'], ['ends', '2026-12-21T22:00'], ['body', 'Reading works. Writing reviews pauses.']]);
    expect(soon.status).toBe(422);
    expect(await soon.text()).toContain('Start at least 24 hours from now.');
    const res = await admin.post('/incidents/new?kind=maintenance', [
      ['title', 'Database upgrade'],
      ['parts', 'reviews'],
      ['parts', 'signin'],
      ['starts', '2026-12-23T20:00'],
      ['ends', '2026-12-23T22:00'],
      ['body', 'Reading reviews keeps working. Writing reviews and sign-in pause for up to 2 hours.'],
    ]);
    expect(res.status).toBe(303);
    const id = idFrom(res);
    let html = await page();
    expect(html).toContain('Planned maintenance');
    expect(html).toContain('Coming up');
    expect(html).toContain('All systems working');

    env.clock.now = new Date('2026-12-23T20:30:00Z');
    admin = await deskBrowser(env, 'tara', 'Tara Singh', 'trust_lead');
    html = await page();
    expect(html).toContain('Planned maintenance until 23 Dec 2026, 10:00 pm');
    expect(html).toContain('Writing and checking reviews and Sign-in and accounts are paused.');
    expect(await page('/help')).toContain('Planned maintenance under way');

    const early = await admin.post(`/incidents/${id}/close`, { body: 'Done early. Everything is back.' });
    expect(early.headers.get('location')).toBe(`/incidents/${id}?done=ended`);
    html = await page();
    expect(html).toContain('All systems working');
    expect(html.match(/100% up/g)).toHaveLength(5);
  });

  it('can be cancelled before it starts, and leaves the page', async () => {
    const res = await admin.post('/incidents/new?kind=maintenance', [['title', 'Search index rebuild'], ['parts', 'site'], ['starts', '2026-12-26T02:00'], ['ends', '2026-12-26T03:00'], ['body', 'Search may show older results for an hour.']]);
    const id = idFrom(res);
    expect(await page()).toContain('Search index rebuild');
    expect((await admin.post(`/incidents/${id}/close`, {})).headers.get('location')).toBe('/incidents?done=cancelled');
    expect(await page()).not.toContain('Search index rebuild');
    expect((await admin.get(`/incidents/${id}`)).status).toBe(404);
  });
});

describe('records', () => {
  it('audits every post, keeps the chain whole, and deletes 400 days after the end', async () => {
    const actions = (await env.deps.db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a).filter((a) => a.startsWith('status.'));
    expect(new Set(actions)).toEqual(new Set(['status.incident_posted', 'status.incident_update', 'status.incident_fixed', 'status.review_written', 'status.maintenance_planned', 'status.maintenance_done', 'status.maintenance_cancelled']));
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
    expect(await sweepStatus(env.deps)).toEqual({ incidents: 0 });
    env.clock.advance(401 * 24 * HOUR);
    expect(await sweepStatus(env.deps)).toEqual({ incidents: 3 });
    expect(await page()).toContain('No problems in 90 days.');
  });
});
