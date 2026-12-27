/** B09 and B10: a member asks from their privacy page, the desk answers within 15 days, and both steps are emailed. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const EMAIL = 'meher@privacyask.example';
let env: TestEnv;
let member: Browser;
let ref = '';

const drain = () => createEventBus().drainAll(env.deps);
const mailTo = (subject: RegExp) => env.mailer.sent.filter((m) => m.to === EMAIL && subject.test(m.subject));

beforeAll(async () => {
  env = await makeEnv();
  member = new Browser(env);
  await member.signIn(EMAIL, 'member', 'Meher Kapoor');
});
afterAll(() => env.close());

describe('privacy requests', () => {
  it('checks the form, then gives a number by email and on the page', async () => {
    const bad = await member.post('/account/privacy/ask', { kind: 'nope', body: 'short' });
    expect(bad.status).toBe(422);
    const badHtml = await bad.text();
    expect(badHtml).toContain('Choose what you’d like us to do.');
    expect(badHtml).toContain('Use 20 to 2,000 characters.');

    const res = await member.post('/account/privacy/ask', { kind: 'correct', body: 'My old job title still shows on two of my reviews. Please change it to Finance lead.' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account/privacy?done=asked#ask');
    await drain();
    const b09 = mailTo(/^We got your privacy request/);
    expect(b09).toHaveLength(1);
    ref = /PR-[0-9A-Z]{6}/.exec(b09[0]!.subject)![0];
    expect(b09[0]!.text).toContain('Asked for: Correct something you hold about me');
    expect(b09[0]!.text).toContain('Answer by: 5 Jan 2027');
    const page = await (await member.get('/account/privacy')).text();
    expect(page).toContain(`${ref} · Correct something you hold about me`);
    expect(page).toContain('We’ll answer by 5 Jan 2027.');
  });

  it('keeps it to 2 waiting at once', async () => {
    expect((await member.post('/account/privacy/ask', { kind: 'access', body: 'Who did you share my sign-in history with this year?' })).status).toBe(303);
    const third = await member.post('/account/privacy/ask', { kind: 'other', body: 'One more question about my data, please.' });
    expect(third.status).toBe(429);
    expect(await third.text()).toContain('You have 2 requests waiting. We’ll answer those first.');
  });

  it('lets support answer once, emails the answer word for word, and shows it on the page', async () => {
    const moderator = await deskBrowser(env, 'omar', 'Omar Siddiqui', 'moderator');
    expect((await moderator.get('/privacy-requests')).status).toBe(403);
    const support = await deskBrowser(env, 'lata', 'Lata Rao', 'support');
    const list = await (await support.get('/privacy-requests')).text();
    expect(list).toContain(`href="/privacy-requests/${ref}"`);
    expect(list).toContain('Privacy requests');
    const one = await (await support.get(`/privacy-requests/${ref}`)).text();
    expect(one).toContain('My old job title still shows on two of my reviews.');
    expect(one).not.toContain(EMAIL);

    expect((await support.post(`/privacy-requests/${ref}/answer`, { answer: 'Too short' })).status).toBe(422);
    const answer = 'Your job title now reads Finance lead on your profile and on both reviews.';
    const done = await support.post(`/privacy-requests/${ref}/answer`, { answer });
    expect(done.headers.get('location')).toBe('/privacy-requests?done=sent');
    expect((await support.post(`/privacy-requests/${ref}/answer`, { answer })).headers.get('location')).toBe('/privacy-requests?done=gone');
    await drain();
    const b10 = mailTo(/^We answered your privacy request/);
    expect(b10).toHaveLength(1);
    expect(b10[0]!.text).toContain(answer);
    expect(await (await member.get('/account/privacy')).text()).toContain(`Answered 21 Dec 2026: ${answer}`);
  });

  it('keeps answered requests a year, then deletes them', async () => {
    const later = new Date(env.deps.now().getTime() + 366 * 86_400_000);
    const sweep = await runHousekeeping({ ...env.deps, now: () => later });
    expect(sweep.privacyAsks).toBe(1);
  });
});
