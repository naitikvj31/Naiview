/**
 * Asking a visitor to show they are a person, only when there is a reason: one network asking for many codes, or
 * the whole site getting far more than usual. Everyone else never sees it, and the form keeps working without
 * JavaScript. The check is Cloudflare Turnstile (section 15); without its keys it is off.
 */
import type { AppConfig } from './config';
import type { Deps } from './deps';
import { hitLimit } from './store';

export interface HumanCheck {
  siteKey: string;
  verify(token: string, ip: string): Promise<boolean>;
}

export const HUMAN = {
  /** Tries one address may make in an hour before it is asked. An office shares one address, so this isn't 1. */
  perAddressHour: 5,
  /** Tries across the whole site in 10 minutes that mean an attack: then everyone is asked. */
  siteWideTenMin: 300,
  /** The field Turnstile adds to the form. */
  field: 'cf-turnstile-response',
};

/** Counts this try and says whether it must come with a passed check. */
export async function humanNeeded(deps: Deps, scope: string, ip: string): Promise<boolean> {
  if (!deps.human) return false;
  const now = deps.now();
  const address = await deps.keys.hash('ip', ip);
  const [mine, all] = await Promise.all([
    hitLimit(deps.db, `human:${scope}:${address}`, HUMAN.perAddressHour, 3600, now),
    hitLimit(deps.db, `human:${scope}:all`, HUMAN.siteWideTenMin, 600, now),
  ]);
  return !mine.ok || !all.ok;
}

/**
 * Cloudflare Turnstile. Fails closed: if Cloudflare can't answer, the check fails and the person tries again.
 * In production only tokens made on our own site count, so a token from another site using our key is refused.
 * Cloudflare's test keys answer with a made-up hostname, so locally `hostname` is left empty.
 */
export function turnstile(siteKey: string, secret: string, hostname: string, fetcher: typeof fetch = fetch): HumanCheck {
  return {
    siteKey,
    async verify(token, ip) {
      if (!token || token.length > 2048) return false;
      try {
        const res = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          body: new URLSearchParams({ secret, response: token, remoteip: ip }),
          signal: AbortSignal.timeout(5000),
        });
        const out = (await res.json()) as { success?: boolean; hostname?: string };
        return out.success === true && (!hostname || out.hostname === hostname);
      } catch {
        return false;
      }
    },
  };
}

/** The check this site uses, or none when its keys aren't set. */
export function humanCheckFor(config: AppConfig): HumanCheck | undefined {
  if (!config.turnstile) return undefined;
  return turnstile(config.turnstile.siteKey, config.turnstile.secret, config.env === 'production' ? new URL(config.siteUrl).hostname : '');
}
