/**
 * Passkeys for members (P05): sign in with the device's screen lock instead of a code. A new passkey works only after an
 * email code, like a first password, so a stolen session can't leave a way back in. Email codes always keep working.
 */
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { zoneFor } from '../../platform/zone';
import { emailDate, sendEmail } from '../../views/email/send';
import type { Where } from './passwords';
import { notify } from './notes';
import * as repo from './repo';
import { placeOf, recipientOf, securePath, startConfirmation, summariseAgent } from './service';

export const PASSKEY = {
  /** Enough for every phone, laptop and security key someone owns. */
  max: 10,
  challengeMin: 5,
  /** Sign-in tries from one network in 15 minutes: each try costs real work. */
  triesPerNetwork: 30,
} as const;

const MIN = 60_000;
const CHECK_FAILED = 'That passkey could not be checked. Try again.';
const TOO_SLOW = 'That took too long. Try again.';

type Signed = Pick<Viewer, 'id' | 'sessionId'>;
type Fail = { kind: 'error'; message: string };

function rp(deps: Pick<Deps, 'config'>) {
  const u = new URL(deps.config.siteUrl);
  return { id: u.hostname, origin: u.origin };
}

export interface PasskeyView {
  id: string;
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export async function passkeyList(deps: Pick<Deps, 'db'>, userId: string): Promise<PasskeyView[]> {
  return (await repo.passkeysOf(deps.db, userId)).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt }));
}

export async function addOptions(deps: Deps, viewer: Signed): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON } | Fail> {
  const now = deps.now();
  const user = await repo.findUserById(deps.db, viewer.id);
  if (!user) return { kind: 'error', message: 'Sign in again, then add your passkey.' };
  const existing = await repo.passkeysOf(deps.db, user.id);
  if (existing.length >= PASSKEY.max) return { kind: 'error', message: `You have ${PASSKEY.max} passkeys. Remove one you no longer use first.` };
  const email = await deps.keys.decrypt(user.emailEnc);
  const options = await generateRegistrationOptions({
    rpName: 'NaiView',
    rpID: rp(deps).id,
    userName: email,
    userDisplayName: user.displayName ?? email,
    userID: isoBase64URL.toBuffer(isoBase64URL.fromUTF8String(user.id)),
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports as never })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    timeout: 120_000,
  });
  const challengeId = uuidv7(now.getTime());
  await repo.insertPasskeyChallenge(deps.db, { id: challengeId, userId: user.id, purpose: 'register', challenge: options.challenge, expiresAt: new Date(now.getTime() + PASSKEY.challengeMin * MIN) });
  return { challengeId, options };
}

/** Checks the new passkey, then holds it in a confirmation until the email code comes back. */
export async function startAddPasskey(deps: Deps, viewer: Signed, challengeId: string, response: unknown, where: Where): Promise<{ kind: 'sent'; id: string } | Fail> {
  const now = deps.now();
  const challenge = await repo.takePasskeyChallenge(deps.db, challengeId, viewer.id, 'register', now);
  if (!challenge) return { kind: 'error', message: TOO_SLOW };
  const { id: rpID, origin } = rp(deps);
  let info;
  try {
    const v = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!v.verified) return { kind: 'error', message: CHECK_FAILED };
    info = v.registrationInfo;
  } catch {
    return { kind: 'error', message: CHECK_FAILED };
  }
  if (await repo.passkeyByCredential(deps.db, info.credential.id)) return { kind: 'error', message: 'That passkey is already set up. Use another device.' };
  return startConfirmation(deps, viewer, 'passkey.add', {
    credentialId: info.credential.id,
    publicKey: isoBase64URL.fromBuffer(info.credential.publicKey),
    counter: info.credential.counter,
    transports: info.credential.transports ?? [],
    backedUp: info.credentialBackedUp,
    name: summariseAgent(where.userAgent),
  });
}

const told = (userId: string, name: string, where: Where, at: Date) => ({
  userId,
  passkey: name,
  at: at.toISOString(),
  device: summariseAgent(where.userAgent),
  country: where.country,
});

/** Runs inside the confirmation's transaction, once the code is right. */
export async function addConfirmedPasskey(tx: Deps['db'], userId: string, detail: Record<string, unknown>, where: Where, now: Date): Promise<boolean> {
  const { credentialId, publicKey, counter, transports, backedUp, name } = detail;
  if (typeof credentialId !== 'string' || typeof publicKey !== 'string' || typeof name !== 'string') throw new Error('passkey confirmation without a key');
  if ((await repo.passkeysOf(tx, userId)).length >= PASSKEY.max || (await repo.passkeyByCredential(tx, credentialId))) return false;
  await repo.insertPasskey(tx, {
    id: uuidv7(now.getTime()),
    userId,
    credentialId,
    publicKey,
    counter: typeof counter === 'number' ? counter : 0,
    transports: Array.isArray(transports) ? transports.filter((t): t is string => typeof t === 'string') : [],
    backedUp: backedUp === true,
    name,
    createdAt: now,
  });
  await audit(tx, { actorId: userId, actorKind: 'user', action: 'passkey.added', target: `user:${userId}` }, now);
  await emit(tx, 'account.passkey_added', told(userId, name, where, now), now);
  return true;
}

export async function removePasskey(deps: Deps, viewer: Signed, id: string, where: Where): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const name = await repo.deletePasskey(tx, id, viewer.id);
    if (!name) return false;
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'passkey.removed', target: `user:${viewer.id}` }, now);
    await emit(tx, 'account.passkey_removed', told(viewer.id, name, where, now), now);
    return true;
  });
}

/** No list of allowed passkeys: the device offers the ones it holds for NaiView, and the one picked says whose it is. */
export async function signinOptions(deps: Deps): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
  const now = deps.now();
  const options = await generateAuthenticationOptions({ rpID: rp(deps).id, userVerification: 'required', timeout: 120_000 });
  const challengeId = uuidv7(now.getTime());
  await repo.insertPasskeyChallenge(deps.db, { id: challengeId, userId: null, purpose: 'signin', challenge: options.challenge, expiresAt: new Date(now.getTime() + PASSKEY.challengeMin * MIN) });
  return { challengeId, options };
}

export type PasskeySignIn = { kind: 'ok'; userId: string; needsDetails: boolean } | Fail;

export async function signInWithPasskey(deps: Deps, challengeId: string, response: unknown, network: string): Promise<PasskeySignIn> {
  const now = deps.now();
  const limit = await hitLimit(deps.db, `passkey-try-net:${await deps.keys.hash('ip-prefix', network)}`, PASSKEY.triesPerNetwork, 900, now);
  if (!limit.ok) return { kind: 'error', message: `Too many tries from your network. Wait ${Math.ceil(limit.retryAfterSec / 60)} minutes, or sign in with a code.` };
  const challenge = await repo.takePasskeyChallenge(deps.db, challengeId, null, 'signin', now);
  if (!challenge) return { kind: 'error', message: TOO_SLOW };
  const resp = response as AuthenticationResponseJSON;
  const key = typeof resp?.id === 'string' ? await repo.passkeyByCredential(deps.db, resp.id) : undefined;
  if (!key) return { kind: 'error', message: 'That passkey isn’t on a NaiView account. Sign in with a code, then add it in your account.' };
  const { id: rpID, origin } = rp(deps);
  let counter: number;
  try {
    const v = await verifyAuthenticationResponse({
      response: resp,
      expectedChallenge: challenge.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: { id: key.credentialId, publicKey: isoBase64URL.toBuffer(key.publicKey), counter: key.counter, transports: key.transports as never },
      requireUserVerification: true,
    });
    if (!v.verified) return { kind: 'error', message: CHECK_FAILED };
    counter = v.authenticationInfo.newCounter;
  } catch {
    return { kind: 'error', message: CHECK_FAILED };
  }
  const user = await repo.findUserById(deps.db, key.userId);
  if (!user) return { kind: 'error', message: CHECK_FAILED };
  await repo.usePasskey(deps.db, key.id, counter, now);
  return { kind: 'ok', userId: user.id, needsDetails: user.state === 'pending_details' };
}

async function tell(deps: Deps, p: Record<string, unknown>, kind: 'A15' | 'A16'): Promise<void> {
  const userId = String(p.userId);
  const text = kind === 'A15' ? `A passkey was added: ${String(p.passkey)}.` : `A passkey was removed: ${String(p.passkey)}.`;
  await notify(deps.db, userId, { key: `${kind}:${p.at}`, kind: 'account', text, href: '/account#passkeys' }, deps.now());
  const to = await recipientOf(deps, userId);
  if (!to) return;
  const at = new Date(String(p.at));
  const country = typeof p.country === 'string' ? p.country : null;
  await sendEmail(deps, to.email, kind, {
    firstName: to.firstName,
    passkey: String(p.passkey),
    when: emailDate(at, zoneFor(country)),
    device: String(p.device),
    place: placeOf(p.country),
    securePath: await securePath(deps, userId, at),
  });
}

export const passkeyEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'account.passkey_added': (deps, p) => tell(deps, p, 'A15'),
  'account.passkey_removed': (deps, p) => tell(deps, p, 'A16'),
};
