/**
 * Cloudflare Access sits in front of the staff desk and signs every request it lets through (section 35).
 * The desk checks that signature itself, so a request that reaches the Worker some other way still gets nowhere.
 */
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import type { Deps } from './deps';

const remoteKeys = new Map<string, JWTVerifyGetKey>();

/** The company email Access vouches for, lower-cased, or null for a missing, forged, expired or foreign token. */
export async function accessEmail(deps: Pick<Deps, 'config' | 'accessKeys'>, token: string | undefined): Promise<string | null> {
  const access = deps.config.access;
  if (!access || !token) return null;
  const issuer = `https://${access.teamDomain}`;
  let keys = deps.accessKeys ?? remoteKeys.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    remoteKeys.set(issuer, keys);
  }
  try {
    const { payload } = await jwtVerify(token, keys, { issuer, audience: access.aud, algorithms: ['RS256'] });
    return typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}
