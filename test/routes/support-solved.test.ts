/** “That solved it” on Contact support (H02): no case is opened, and the article counts as helpful. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { helpFeedback } from '../../src/modules/help/tables';
import { cases } from '../../src/modules/support/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const ARTICLE = 'why-is-my-review-being-checked';
let env: TestEnv;
let kavya: Browser;

beforeAll(async () => {
  env = await makeEnv();
  kavya = new Browser(env);
  await kavya.signIn('kavya@ankurtextiles.example', 'member', 'Kavya Nair');
});
afterAll(() => env.close());

describe('That solved it (H02)', () => {
  it('offers it beside each suggested article', async () => {
    const html = await (await kavya.get('/support/new?as=reviewer')).text();
    expect(html).toContain('If one does, press That solved it. No ticket needed.');
    expect(html).toContain('action="/support/new/solved"');
    expect(html).toContain(`value="${ARTICLE}"`);
    expect(html).toContain('aria-label="That solved it: ');
  });

  it('notes the article as helpful and opens no case', async () => {
    const res = await kavya.post('/support/new/solved', { article: ARTICLE, as: 'reviewer' });
    expect(res.headers.get('location')).toBe('/support/new?as=reviewer&solved=1');
    const rows = await env.deps.db.select().from(helpFeedback).where(eq(helpFeedback.article, ARTICLE));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ helpful: true, reason: null, comment: null });
    expect(await env.deps.db.select().from(cases)).toHaveLength(0);
    const html = await (await kavya.get('/support/new?as=reviewer&solved=1')).text();
    expect(html).toContain('Glad that helped');
    expect(html).toContain('We noted which article helped, so others find it faster.');
  });

  it('refuses an unknown article, a missing token, and anyone signed out', async () => {
    expect((await kavya.post('/support/new/solved', { article: 'no-such-article' })).status).toBe(404);
    expect((await kavya.post('/support/new/solved', { article: ARTICLE }, { csrf: null })).status).toBe(403);
    expect((await new Browser(env).post('/support/new/solved', { article: ARTICLE })).status).toBe(303);
    expect(await env.deps.db.select().from(helpFeedback)).toHaveLength(1);
  });
});
