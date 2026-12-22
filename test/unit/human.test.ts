/** Cloudflare's "are you a person" check (section 15): what we send, and when we refuse. */
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/platform/config';
import { humanCheckFor, turnstile } from '../../src/platform/human';

function fakeCloudflare(answer: unknown | Error) {
  const sent: { url: string; body: URLSearchParams }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: init.body as URLSearchParams });
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer));
  }) as unknown as typeof fetch;
  return { sent, fetcher };
}

describe('Turnstile', () => {
  it('sends the token, our secret and the visitor address to Cloudflare', async () => {
    const cf = fakeCloudflare({ success: true, hostname: 'naiview.com' });
    expect(await turnstile('site', 'secret', 'naiview.com', cf.fetcher).verify('tok', '203.0.113.9')).toBe(true);
    expect(cf.sent[0]!.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(Object.fromEntries(cf.sent[0]!.body)).toEqual({ secret: 'secret', response: 'tok', remoteip: '203.0.113.9' });
  });

  it('refuses a token made on another site', async () => {
    const cf = fakeCloudflare({ success: true, hostname: 'copycat.example' });
    expect(await turnstile('site', 'secret', 'naiview.com', cf.fetcher).verify('tok', '203.0.113.9')).toBe(false);
  });

  it('refuses when Cloudflare says no, or cannot be reached', async () => {
    expect(await turnstile('s', 'x', '', fakeCloudflare({ success: false }).fetcher).verify('tok', '1.2.3.4')).toBe(false);
    expect(await turnstile('s', 'x', '', fakeCloudflare(new Error('timeout')).fetcher).verify('tok', '1.2.3.4')).toBe(false);
  });

  it('never calls Cloudflare for an empty or oversized token', async () => {
    const cf = fakeCloudflare({ success: true });
    const check = turnstile('s', 'x', '', cf.fetcher);
    expect(await check.verify('', '1.2.3.4')).toBe(false);
    expect(await check.verify('a'.repeat(2049), '1.2.3.4')).toBe(false);
    expect(cf.sent).toHaveLength(0);
  });

  it('is off without keys', () => {
    expect(humanCheckFor(loadConfig({ APP_ENV: 'test', SITE_URL: 'http://localhost' }))).toBeUndefined();
    const on = humanCheckFor(loadConfig({ APP_ENV: 'test', SITE_URL: 'http://localhost', TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' }));
    expect(on?.siteKey).toBe('1x00000000000000000000AA');
  });
});
