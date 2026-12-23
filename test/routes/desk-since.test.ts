/** Since you last looked (Z09): what others did in your areas since your last look at My work, never your own work. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffMembers } from '../../src/modules/staff/tables';
import { audit, verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

const MIN = 60_000;
let env: TestEnv;
let meera: Browser;
let sana: Browser;
let meeraId = '';
let ashaId = '';

const idOf = async (name: string) => (await env.deps.db.select({ id: staffMembers.id }).from(staffMembers).where(eq(staffMembers.name, name)))[0]!.id;
const log = (actorId: string | null, action: string, target: string) =>
  env.deps.db.transaction((tx) => audit(tx, { actorId, actorKind: actorId ? 'staff' : 'user', action, target }, env.deps.now()));
/** Moves the clock while both people work on other desk pages, so their sessions stay open. */
const pass = async (minutes: number) => {
  for (let left = minutes; left > 0; left -= 20) {
    env.clock.advance(Math.min(20, left) * MIN);
    for (const b of [meera, sana]) expect((await b.get('/')).status).toBe(200);
  }
};
const since = (html: string) => /<h2 class="h2">Since you last looked<\/h2>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? null;

beforeAll(async () => {
  env = await makeEnv();
  meera = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
  await deskBrowser(env, 'asha', 'Asha Nair', 'moderator');
  sana = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  meeraId = await idOf('Meera Iyer');
  ashaId = await idOf('Asha Nair');
});
afterAll(() => env.close());

describe('since you last looked', () => {
  it('says nothing on the first look', async () => {
    expect(since(await (await meera.get('/my-work')).text())).toBeNull();
    expect(since(await (await sana.get('/my-work')).text())).toBeNull();
  });

  it('counts what others did in your areas, and appeals on your own decisions', async () => {
    await log(ashaId, 'review.decided', 'review:one');
    await log(meeraId, 'review.decided', 'review:two');
    await log(null, 'review.appealed', 'review:two');
    await log(null, 'support.opened', 'C-100001');
    await pass(31);

    const card = since(await (await meera.get('/my-work')).text())!;
    expect(card).toContain('Your own work isn’t counted.');
    expect(card).toContain('<li>1 of your decisions was appealed</li>');
    expect(card).toContain('<li>1 review decided by others</li>');
    expect(card).toContain('<li>1 appeal sent by reviewers</li>');
    expect(card).not.toContain('support case');

    const desk = since(await (await sana.get('/my-work')).text())!;
    expect(desk).toContain('<li>1 new support case</li>');
    expect(desk).not.toContain('review');
  });

  it('shows the same news on a refresh soon after, then starts again from that look', async () => {
    await pass(5);
    expect(since(await (await meera.get('/my-work')).text())).toContain('1 review decided by others');
    await pass(31);
    const quiet = since(await (await meera.get('/my-work')).text())!;
    expect(quiet).toContain('Nothing new from others.');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
