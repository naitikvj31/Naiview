/** Files on a support case (H02): checked by their bytes, opened only by the person and support, deleted when the case closes. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { users } from '../../src/modules/identity/tables';
import { casesForExport, forgetRequester } from '../../src/modules/support';
import { caseFiles, cases } from '../../src/modules/support/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, DESK, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (n = 2000) => new File([new Uint8Array([...PNG, ...Array.from({ length: n }, () => 7)])], 'my-invoice-ravi.png', { type: 'image/png' });
const txt = (s = 'Error 502 at 10:41 on the widget page.') => new File([s], 'log.txt', { type: 'text/plain' });
const ask = {
  as: 'reviewer',
  topic: 'my_review',
  subject: 'My review is still waiting',
  body: 'I wrote a review of Patang CRM two days ago and it still says it is being checked. Is something missing?',
  urgent: '',
};

let env: TestEnv;
let kavya: Browser;
let other: Browser;
let sana: Browser;
let mod: Browser;

beforeAll(async () => {
  env = await makeEnv();
  kavya = new Browser(env);
  await kavya.signIn('kavya.files@ankurtextiles.example', 'member', 'Kavya Nair');
  other = new Browser(env);
  await other.signIn('rohan.files@ankurtextiles.example', 'member', 'Rohan Das');
  sana = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
});
afterAll(() => env.close());

const deliver = () => createEventBus().drainAll(env.deps);
const refFrom = (res: Response) => /\/support\/cases\/(C-\d{6})\?sent=1$/.exec(res.headers.get('location') ?? '')?.[1] ?? '';
const filesOf = async (ref: string) => {
  const c = (await env.deps.db.select().from(cases).where(eq(cases.ref, ref)))[0]!;
  return env.deps.db.select().from(caseFiles).where(eq(caseFiles.caseId, c.id));
};
const linksOn = (html: string, ref: string) => [...html.matchAll(new RegExp(`/support/cases/${ref}/files/([0-9a-f-]{36})`, 'g'))].map((m) => m[0]);

describe('files on a support case (H02)', () => {
  it('stores up to 3 files encrypted, without their names, and shows what they are', async () => {
    const form = await (await kavya.get('/support/new')).text();
    expect(form).toContain('enctype="multipart/form-data"');
    expect(form).toContain('Up to 3. PDF, PNG, JPG or TXT, 10 MB each.');

    const res = await kavya.postForm('/support/new', ask, [png(), txt()], 'files');
    expect(res.status, await res.clone().text()).toBe(303);
    const ref = refFrom(res);
    const rows = await filesOf(ref);
    expect(rows.map((r) => r.kind).sort()).toEqual(['png', 'txt']);
    for (const r of rows) {
      const stored = await env.deps.files.get(r.storeKey);
      expect(stored).not.toBeNull();
      expect(new TextDecoder().decode(stored!)).not.toContain('Error 502');
    }
    expect(JSON.stringify(rows)).not.toContain('invoice');

    const page = await (await kavya.get(`/support/cases/${ref}`)).text();
    expect(page).toContain('Files you sent');
    expect(page).toContain('PNG picture, 2 KB');
    expect(page).toContain('Text file, 1 KB');
    expect(page).not.toContain('my-invoice-ravi');
    const links = linksOn(page, ref);
    expect(links).toHaveLength(2);

    const mine = await kavya.get(links[1]!);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    expect(mine.headers.get('content-disposition')).toBe('inline');
    expect(mine.headers.get('x-content-type-options')).toBe('nosniff');
    expect(['image/png', 'text/plain; charset=utf-8']).toContain(mine.headers.get('content-type'));

    expect((await other.get(links[0]!)).status).toBe(404);
    expect((await new Browser(env).get(links[0]!)).status).toBe(303);
    expect((await kavya.get(`/support/cases/${ref}/files/not-a-file`)).status).toBe(404);
  });

  it('lets support open them, and logs each opening; other staff cannot', async () => {
    const ref = refFrom(await kavya.postForm('/support/new', { ...ask, subject: 'The widget shows an error' }, png(), 'files'));
    const page = await (await sana.get(`${DESK}/support/cases/${ref}`)).text();
    expect(page).toContain('Files the customer sent');
    const [link] = linksOn(page, ref);
    const file = await sana.get(`${DESK}${link}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer()).slice(0, 8)).toEqual(new Uint8Array(PNG));
    const logged = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'support.file_opened'));
    expect(logged.map((l) => l.target)).toContain(ref);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();

    expect((await mod.get(`${DESK}${link}`)).status).not.toBe(200);
  });

  it('refuses too many files, wrong kinds and locked PDFs, and asks for files again after any error', async () => {
    const four = await kavya.postForm('/support/new', ask, [txt('a1'), txt('b2'), txt('c3'), txt('d4')], 'files');
    expect(four.status).toBe(422);
    expect(await four.text()).toContain('Attach up to 3 files.');

    const zip = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 1, 2])], 'notes.txt', { type: 'text/plain' });
    const wrong = await kavya.postForm('/support/new', ask, zip, 'files');
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('We can open only PDF, PNG, JPG and TXT files.');

    const locked = new File(['%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj'], 'statement.pdf', { type: 'application/pdf' });
    expect(await (await kavya.postForm('/support/new', ask, locked, 'files')).text()).toContain('A PDF asks for a password');

    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1).fill(65)], 'big.txt', { type: 'text/plain' });
    expect(await (await kavya.postForm('/support/new', ask, big, 'files')).text()).toContain('Each file must be under 10 MB.');

    const short = await kavya.postForm('/support/new', { ...ask, subject: 'Help' }, png(), 'files');
    expect(short.status).toBe(422);
    expect(await short.text()).toContain('Attach the files again. Browsers clear them when a form comes back.');
  });

  it('deletes files when the case closes, lists them in the data download, and erases them with the account', async () => {
    const ref = refFrom(await kavya.postForm('/support/new', { ...ask, subject: 'Please close this one later' }, txt(), 'files'));
    const me = (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'kavya.files@ankurtextiles.example'))))[0]!;
    const exported = await casesForExport(env.deps, me.id);
    expect(exported.find((x) => x.case === ref)?.files).toEqual(['Text file, 1 KB']);

    const [row] = await filesOf(ref);
    await env.deps.db.update(cases).set({ status: 'closed', statusAt: env.deps.now(), dueAt: null }).where(eq(cases.ref, ref));
    const counts = await runHousekeeping(env.deps);
    expect(counts.supportFilesDeleted).toBeGreaterThanOrEqual(1);
    expect(await filesOf(ref)).toHaveLength(0);
    await deliver();
    expect(await env.deps.files.get(row!.storeKey)).toBeNull();

    // Open cases keep their files for 90 days at most.
    const old = refFrom(await kavya.postForm('/support/new', { ...ask, subject: 'An old open case with a file' }, txt(), 'files'));
    env.clock.advance(91 * DAY);
    await runHousekeeping(env.deps);
    expect(await filesOf(old)).toHaveLength(0);

    // Sessions don't last 91 days.
    await other.signIn('rohan.files@ankurtextiles.example', 'member', 'Rohan Das');
    const last = refFrom(await other.postForm('/support/new', { ...ask, subject: 'Rohan is leaving NaiView' }, png(), 'files'));
    const [kept] = await filesOf(last);
    const rohan = (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'rohan.files@ankurtextiles.example'))))[0]!;
    await env.deps.db.transaction((tx) => forgetRequester(tx, rohan.id, env.deps.now()));
    await deliver();
    expect(await env.deps.files.get(kept!.storeKey)).toBeNull();
  });
});
