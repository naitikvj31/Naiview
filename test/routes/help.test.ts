/** Help center (H01): articles, search, “Was this helpful?”, the desk's view, and comments kept 90 days. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepHelp } from '../../src/modules/help';
import { ARTICLES, HELP } from '../../src/modules/help/domain';
import { helpFeedback } from '../../src/modules/help/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, metaOf, type TestEnv } from '../helpers';

let env: TestEnv;
let support: Browser;

beforeAll(async () => {
  env = await makeEnv();
  support = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
});
afterAll(() => env.close());

const ARTICLE = '/help/edit-a-published-review';
const text = async (path: string, b = new Browser(env)) => (await b.get(path)).text();

describe('articles', () => {
  it('lists reviewer articles first, indexed once, and is linked from the footer and the sitemap', async () => {
    const res = await new Browser(env).get('/help');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(metaOf(html).robots).toBe('index, follow');
    expect(metaOf(html).canonical).toBe('http://localhost/help');
    for (const a of ARTICLES.filter((x) => x.role === 'reviewers')) expect(html).toContain(`href="/help/${a.slug}"`);
    expect(html).not.toContain('href="/help/invite-customers"');
    expect(html).toContain('never asks for your password');
    // Its button says what it searches: the footer's Search link finds products.
    expect(html).toContain('Search help</button>');
    expect(html).toContain('href="/support/cases">My tickets</a>');
    expect(await text('/')).toContain('href="/help"');
    const core = await text('/sitemaps/core.xml');
    expect(core).toContain('<loc>http://localhost/help</loc>');
    for (const a of ARTICLES) expect(core).toContain(`/help/${a.slug}</loc>`);
  });

  it('shows business articles on their own tab, kept out of search engines', async () => {
    const html = await text('/help?for=businesses');
    expect(html).toContain('href="/help/invite-customers"');
    expect(html).not.toContain('href="/help/edit-a-published-review"');
    expect(metaOf(html).robots).toBe('noindex, nofollow');
  });

  it('searches titles, keywords and steps, and needs 2 letters', async () => {
    const found = await text('/help?q=delete+account');
    expect(found).toContain('href="/help/download-or-delete-your-data"');
    expect(found).toMatch(/\d+ articles? for “delete account”/);
    expect(await text('/help?q=e')).toContain(`Type at least ${HELP.searchMin} letters.`);
    const none = await text('/help?q=zzqx');
    expect(none).toContain('No articles match “zzqx”');
    expect(none).toContain('href="/support/new"');
  });

  it('opens an article with numbered steps, the date, reading time and a button to the screen', async () => {
    const res = await new Browser(env).get(ARTICLE);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<ol class="steps-list">');
    expect(html).toContain('Updated 23 Dec 2026 · 1 minute read');
    expect(html).toContain('href="/account/reviews"');
    expect(metaOf(html).canonical).toBe(`http://localhost${ARTICLE}`);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await new Browser(env).get('/help/no-such-article')).status).toBe(404);
  });

  it('only sends people to pages that exist, signed in or not', async () => {
    const member = new Browser(env);
    await member.signIn('help.reader@example.com', 'member', 'Help Reader');
    for (const href of new Set(ARTICLES.map((a) => a.go.href))) {
      expect((await new Browser(env).get(href)).status, href).not.toBe(404);
      expect((await member.get(href)).status, href).not.toBe(404);
    }
  });
});

describe('was this helpful?', () => {
  it('counts a yes in one click', async () => {
    const b = new Browser(env);
    await b.get(ARTICLE);
    const res = await b.post(`${ARTICLE}/feedback`, { said: 'yes' });
    expect(res.headers.get('location')).toBe(`${ARTICLE}/feedback?done=yes`);
    expect(await text(res.headers.get('location')!, b)).toContain('Thanks, glad it helped.');
    const rows = await env.deps.db.select().from(helpFeedback).where(eq(helpFeedback.article, 'edit-a-published-review'));
    expect(rows.map((r) => r.helpful)).toEqual([true]);
  });

  it('asks what went wrong after a no, and saves nothing until it is answered', async () => {
    const b = new Browser(env);
    const first = await b.post(`${ARTICLE}/feedback`, { said: 'no' });
    expect(first.headers.get('location')).toBe(`${ARTICLE}/feedback`);
    expect(await text(`${ARTICLE}/feedback`, b)).toContain('What went wrong with “Edit a review after it’s published”?');
    const blank = await b.post(`${ARTICLE}/feedback`, { said: 'no', comment: '' });
    expect(blank.status).toBe(422);
    expect(await blank.text()).toContain('Choose what went wrong.');
    const secret = await b.post(`${ARTICLE}/feedback`, { said: 'no', why: 'unsolved', comment: 'My code 482913 did not work' });
    expect(secret.status).toBe(422);
    expect(await secret.text()).toContain('don’t share passwords, codes or card numbers');
    const contact = await b.post(`${ARTICLE}/feedback`, { said: 'no', why: 'unsolved', comment: 'Call me on +91 98765 43210' });
    expect(contact.status).toBe(422);
    const long = await b.post(`${ARTICLE}/feedback`, { said: 'no', why: 'other', comment: 'x'.repeat(HELP.commentMax + 1) });
    expect(long.status).toBe(422);
    expect(await env.deps.db.select().from(helpFeedback).where(eq(helpFeedback.helpful, false))).toHaveLength(0);
    const sent = await b.post(`${ARTICLE}/feedback`, { said: 'no', why: 'unclear', comment: 'Where is the Edit button on a phone?' });
    expect(sent.headers.get('location')).toBe(`${ARTICLE}/feedback?done=no`);
    expect(await text(sent.headers.get('location')!, b)).toContain('updates the article within a week');
  });

  it('refuses a form from another site', async () => {
    const res = await new Browser(env).post(`${ARTICLE}/feedback`, { said: 'yes' }, { csrf: 'wrong' });
    expect(res.status).toBe(403);
  });

  it('stops one network after 20 answers an hour', async () => {
    const b = new Browser(env);
    for (let i = 0; i < HELP.feedbackPerHour; i++) expect((await b.post('/help/reply-to-reviews/feedback', { said: 'yes' })).status).toBe(303);
    expect((await b.post('/help/reply-to-reviews/feedback', { said: 'yes' })).status).toBe(429);
  });
});

describe('the desk', () => {
  it('shows support every no and the counts, and marks one read', async () => {
    const html = await text('/help-feedback', support);
    expect(html).toContain('Where is the Edit button on a phone?');
    expect(html).toContain('Unclear');
    expect(html).toContain('href="http://localhost/help/edit-a-published-review"');
    const id = /action="\/help-feedback\/([0-9a-f-]{36})\/read"/.exec(html)![1]!;
    const done = await support.post(`/help-feedback/${id}/read`, {});
    expect(done.headers.get('location')).toBe('/help-feedback?done=read');
    expect(await text('/help-feedback?done=read', support)).toContain('Marked read.');
    const [row] = await env.deps.db.select().from(helpFeedback).where(eq(helpFeedback.id, id));
    expect(row!.read).toBe(true);
  });

  it('is not for moderators', async () => {
    const mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    expect((await mod.get('/help-feedback')).status).toBe(403);
  });
});

describe('keeping', () => {
  it('deletes comments after 90 days and keeps the counts', async () => {
    env.clock.advance((HELP.keepCommentDays + 1) * 86_400_000);
    expect((await sweepHelp(env.deps)).helpComments).toBe(1);
    const rows = await env.deps.db.select().from(helpFeedback).where(eq(helpFeedback.helpful, false));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.comment).toBeNull();
  });
});
