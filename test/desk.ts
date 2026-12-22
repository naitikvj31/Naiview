/** Signs a staff member in to the desk the real way: invitation, two passkeys, sign-in, role. */
import { inviteMember, type StaffRole } from '../src/modules/staff';
import { Browser, DESK, type TestEnv } from './helpers';
import { SoftPasskey } from './passkey';

/** Opens an onboarding link as the invited person, adds two passkeys and signs in. */
export async function onboard(env: TestEnv, email: string, url: string): Promise<Browser> {
  const link = new URL(url).pathname;
  const b = new Browser(env, {}, DESK);
  await b.post('/signin/account', { email, next: link });
  const options = async (path: string) => ((await (await b.postJson(path, {})).json()) as { options: never }).options;
  const keys = [new SoftPasskey(DESK), new SoftPasskey(DESK)];
  for (const key of keys) await b.postJson(`${link}/passkey`, { response: key.create(await options(`${link}/passkey/options`)) });
  const res = await b.postJson('/signin/passkey', { response: keys[0]!.get(await options('/signin/passkey/options')), next: '/' });
  if (res.status !== 200) throw new Error(`staff sign-in failed: ${res.status}`);
  return b;
}

export async function deskBrowser(env: TestEnv, user: string, name: string, role: StaffRole): Promise<Browser> {
  const email = `${user}@naiview.com`;
  const { url } = await inviteMember(env.deps, { email, name, roles: [role], invitedBy: null });
  return onboard(env, email, url);
}
