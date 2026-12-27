/** Nominees (B07, B08): naming one, saying no, and a nominee's request, acted on only after the desk checks proof. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { dataExports, nominees } from '../../src/modules/privacy/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const AARAV = 'aarav@nominee.example';
const KABIR = 'kabir@nominee.example';
let env: TestEnv;
let aarav: Browser;
let kabir: Browser;
let support: Browser;
let ref = '';

const drain = () => createEventBus().drainAll(env.deps);
const pdf = () => new File([new TextEncoder().encode('%PDF-1.4\n% certificate\n')], 'certificate.pdf', { type: 'application/pdf' });
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const member = async (email: string, name: string) => {
  const b = new Browser(env);
  await b.signIn(email, 'member', name);
  return b;
};

beforeAll(async () => {
  env = await makeEnv();
  aarav = await member(AARAV, 'Aarav Shah');
  kabir = await member(KABIR, 'Kabir Mehta');
  support = await deskBrowser(env, 'lata', 'Lata Rao', 'support');
});
afterAll(() => env.close());

describe('a nominee', () => {
  it('is named from the privacy page and told once by email, with a way to say no', async () => {
    const bad = await aarav.post('/account/privacy/nominee', { nomineeName: 'K', nomineeEmail: 'nope' });
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Enter their full name.');
    expect(html).toContain('Enter an email address like name@example.com.');
    expect(await (await aarav.post('/account/privacy/nominee', { nomineeName: 'Aarav Shah', nomineeEmail: AARAV })).text()).toContain('Name someone else');

    const res = await aarav.post('/account/privacy/nominee', { nomineeName: 'Kabir Mehta', nomineeEmail: KABIR });
    expect(res.headers.get('location')).toBe('/account/privacy?done=nominee#nominee');
    await drain();
    const b07 = env.mailer.lastTo(KABIR, 'B07')!;
    expect(b07.subject).toBe('Aarav Shah named you as their nominee on NaiView');
    expect(b07.text).toContain('Hi Kabir, Aarav Shah named you as their nominee.');
    expect(b07.text).toContain('http://localhost/account/privacy/act-as-nominee');
    expect(b07.text).toMatch(/\/privacy\/nominee\/decline\?t=[0-9a-f-]{36}\.[0-9a-f]{32}/);
    const page = await (await aarav.get('/account/privacy?done=nominee')).text();
    expect(page).toContain('Nominee saved. We’ve emailed them to say so.');
    expect(page).toContain('Kabir Mehta');
    expect(page).toContain('k****@nominee.example');
    expect(page).toContain('Remove nominee');
  });

  it('never says whether an account exists or named someone', async () => {
    const zoya = await member('zoya@nominee.example', 'Zoya Khan');
    const stranger = await zoya.post('/account/privacy/act-as-nominee', { theirEmail: AARAV, kind: 'nominee_delete', body: '' });
    expect(stranger.status).toBe(200);
    expect(await stranger.text()).toContain(`If ${AARAV} named you as its nominee`);
    const nobody = await kabir.post('/account/privacy/act-as-nominee', { theirEmail: 'nobody@nominee.example', kind: 'nominee_delete', body: '' });
    expect(await nobody.text()).toContain('If nobody@nominee.example named you as its nominee');
    await drain();
    expect(env.mailer.sent.filter((m) => m.kind === 'B08')).toHaveLength(0);
  });

  it('sends the real nominee B08, and takes proof only from them', async () => {
    expect((await kabir.post('/account/privacy/act-as-nominee', { theirEmail: AARAV, kind: '', body: '' })).status).toBe(422);
    expect((await kabir.post('/account/privacy/act-as-nominee', { theirEmail: AARAV, kind: 'nominee_delete', body: 'Aarav died on 20 December.' })).status).toBe(200);
    await drain();
    const b08 = env.mailer.lastTo(KABIR, 'B08')!;
    expect(b08.subject).toBe('We got your request about Aarav’s NaiView account');
    ref = /PR-[0-9A-Z]{6}/.exec(b08.text)![0];
    expect(b08.text).toContain(`http://localhost/account/privacy/requests/${ref}/proof`);
    expect(await (await kabir.get('/account/privacy')).text()).toContain(`${ref} · As a nominee: Delete their account`);

    const zoya = await member('zoya2@nominee.example', 'Zoya Ali');
    expect((await zoya.get(`/account/privacy/requests/${ref}/proof`)).status).toBe(404);
    const wrong = await kabir.postForm(`/account/privacy/requests/${ref}/proof`, {}, new File([new TextEncoder().encode('hello')], 'a.txt'));
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('We can open only PDF, JPG and PNG files.');
    const ok = await kabir.postForm(`/account/privacy/requests/${ref}/proof`, {}, pdf());
    expect(ok.headers.get('location')).toBe('/account/privacy?done=proof#ask');
  });

  it('is acted on by the desk only with proof; the owner is emailed and can keep the account; the proof goes', async () => {
    const one = await (await support.get(`/privacy-requests/${ref}`)).text();
    expect(one).toContain('We checked that this account named their email.');
    expect(one).toContain('Download the proof');
    const file = await support.get(`/privacy-requests/${ref}/proof`);
    expect(file.headers.get('content-disposition')).toBe(`attachment; filename="proof-${ref}.pdf"`);
    expect(await file.text()).toContain('%PDF-1.4');

    const answer = 'We checked the certificate and set the account to be deleted in 30 days.';
    const noAct = await support.post(`/privacy-requests/${ref}/answer`, { answer });
    expect(noAct.status).toBe(422);
    expect(await noAct.text()).toContain('Choose what you did.');
    expect((await support.post(`/privacy-requests/${ref}/answer`, { act: 'delete', answer })).headers.get('location')).toBe('/privacy-requests?done=sent');
    await drain();
    expect(env.mailer.lastTo(AARAV, 'B03')).toBeDefined();
    expect(env.mailer.lastTo(KABIR, 'B10')!.text).toContain(answer);
    expect((await support.get(`/privacy-requests/${ref}/proof`)).status).toBe(404);
  });

  it('can get a copy that only the nominee downloads', async () => {
    const ira = await member('ira@nominee.example', 'Ira Sen');
    const dev = await member('dev@nominee.example', 'Dev Rao');
    await ira.post('/account/privacy/nominee', { nomineeName: 'Dev Rao', nomineeEmail: 'dev@nominee.example' });
    await dev.post('/account/privacy/act-as-nominee', { theirEmail: 'ira@nominee.example', kind: 'nominee_copy', body: '' });
    await drain();
    const copyRef = /PR-[0-9A-Z]{6}/.exec(env.mailer.lastTo('dev@nominee.example', 'B08')!.text)![0];
    // No proof yet: the desk can't act.
    const early = await support.post(`/privacy-requests/${copyRef}/answer`, { act: 'copy', answer: 'We made a copy of the data for you to download.' });
    expect(await early.text()).toContain('No proof has come yet, so we can’t act.');
    await dev.postForm(`/account/privacy/requests/${copyRef}/proof`, {}, pdf());
    await support.post(`/privacy-requests/${copyRef}/answer`, { act: 'copy', answer: 'We made a copy of the data. It is on your privacy page for 7 days.' });
    await drain();
    const [copy] = await env.deps.db.select().from(dataExports).where(eq(dataExports.toUserId, await idOf('dev@nominee.example')));
    expect(copy!.status).toBe('ready');
    expect(await (await dev.get('/account/privacy')).text()).toContain('Copies for you as a nominee');
    const zip = await dev.get(`/account/privacy/copies/${copy!.id}`);
    expect(zip.headers.get('content-type')).toBe('application/zip');
    expect((await ira.get(`/account/privacy/copies/${copy!.id}`)).status).toBe(303);
    expect(await (await ira.get('/account/privacy')).text()).toContain('Made for your nominee');
  });

  it('can say no from the email link, and the person is told on NaiView', async () => {
    const t = /decline\?t=([^\s)]+)/.exec(env.mailer.lastTo(KABIR, 'B07')!.text)![1]!;
    const anon = new Browser(env);
    expect(await (await anon.get(`/privacy/nominee/decline?t=${t}`)).text()).toContain('Stop being a nominee?');
    expect((await anon.get('/privacy/nominee/decline?t=nonsense')).status).toBe(404);
    expect((await anon.post('/privacy/nominee/decline', { t })).status).toBe(200);
    const [row] = await env.deps.db.select().from(nominees).where(eq(nominees.userId, await idOf(AARAV)));
    expect(row!.endedAt).not.toBeNull();
    expect(row!.name).toBeNull();
    expect(row!.emailEnc).toBeNull();
    expect(await (await aarav.get('/account/notifications')).text()).toContain('Kabir Mehta doesn’t want to be your nominee.');
    expect(await (await anon.get(`/privacy/nominee/decline?t=${t}`)).text()).toContain('You’re not their nominee');
  });

  it('can be changed 3 times in 30 days', async () => {
    const neel = await member('neel@nominee.example', 'Neel Das');
    for (const n of ['one', 'two', 'three']) {
      expect((await neel.post('/account/privacy/nominee', { nomineeName: `Person ${n}`, nomineeEmail: `${n}@nominee.example` })).status).toBe(303);
    }
    expect((await neel.post('/account/privacy/nominee/remove', {})).status).toBe(303);
    const fourth = await neel.post('/account/privacy/nominee', { nomineeName: 'Person four', nomineeEmail: 'four@nominee.example' });
    expect(fourth.status).toBe(422);
    expect(await fourth.text()).toContain('You can name a nominee 3 times in 30 days. Try again later.');
  });

  it('goes with the account', async () => {
    const id = await idOf(AARAV);
    env.clock.advance(32 * DAY);
    const swept = await runHousekeeping(env.deps);
    expect(swept.erased).toBeGreaterThanOrEqual(1);
    expect(swept.nominees).toBeGreaterThanOrEqual(1);
    expect(await env.deps.db.select().from(nominees).where(eq(nominees.userId, id))).toHaveLength(0);
  });
});
