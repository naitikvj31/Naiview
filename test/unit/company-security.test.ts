/** Company security rules (Y04) and the DNS lookup behind domain proof. */
import { describe, expect, it } from 'vitest';
import { checkNewDomain, checkSecurityForm, securityChanges, strictest } from '../../src/modules/vendors/security-rules';
import { dohLookup, joinTxt } from '../../src/platform/dns';

describe('a new company domain', () => {
  it('is a real domain the company owns, not yet on NaiView', () => {
    expect(checkNewDomain(' PatangLabs.co.in. ', null)).toEqual({ ok: true, domain: 'patanglabs.co.in' });
    expect(checkNewDomain('', null)).toMatchObject({ ok: false, error: 'Enter a domain your company owns, like patanglabs.co.in.' });
    expect(checkNewDomain('rediffmail.com', null)).toMatchObject({ ok: false, error: 'rediffmail.com is a public email service. Add a domain your company owns.' });
    expect(checkNewDomain('mailinator.com', null).ok).toBe(false);
    expect(checkNewDomain('a@b.com', null).ok).toBe(false);
    expect(checkNewDomain('localhost', null).ok).toBe(false);
    expect(checkNewDomain('-bad.com', null).ok).toBe(false);
    expect(checkNewDomain('saralsales.example', 'other')).toMatchObject({ ok: false, error: 'saralsales.example belongs to another business on NaiView. If it’s yours, contact support.' });
    expect(checkNewDomain('patanglabs.example', 'ours')).toMatchObject({ ok: false, error: 'patanglabs.example is already added.' });
  });
});

describe('the security form', () => {
  it('takes 1 to 30 days and 15 to 240 minutes, or empty for the usual', () => {
    expect(checkSecurityForm({ everyoneStep: true, days: '', idle: '' })).toEqual({ ok: true, value: { everyoneStep: true, days: null, idle: null } });
    expect(checkSecurityForm({ everyoneStep: false, days: '1', idle: '240' })).toEqual({ ok: true, value: { everyoneStep: false, days: 1, idle: 240 } });
    for (const days of ['0', '31', '1.5', 'x', '-2']) expect(checkSecurityForm({ everyoneStep: false, days, idle: '' }).ok, days).toBe(false);
    for (const idle of ['14', '241', '1e2']) expect(checkSecurityForm({ everyoneStep: false, days: '', idle }).ok, idle).toBe(false);
  });

  it('says only what changed', () => {
    const usual = { everyoneStep: false, days: null, idle: null };
    expect(securityChanges(usual, usual)).toEqual([]);
    expect(securityChanges(usual, { everyoneStep: true, days: 1, idle: 60 })).toEqual([
      'Two-step sign-in is now required for everyone',
      'People stay signed in for at most 1 day',
      'People are signed out after 60 minutes without activity',
    ]);
    expect(securityChanges({ everyoneStep: true, days: 7, idle: 60 }, usual)).toEqual([
      'Two-step sign-in is no longer required for everyone',
      'People stay signed in for NaiView’s usual 30 days',
      'No sign-out for inactivity',
    ]);
  });

  it('picks the strictest limits across teams', () => {
    expect(strictest([])).toEqual({ days: null, idle: null });
    expect(strictest([{ days: 14, idle: null }, { days: 7, idle: 60 }, { days: null, idle: 30 }])).toEqual({ days: 7, idle: 30 });
  });
});

describe('DNS over HTTPS', () => {
  const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('joins long records and keeps only TXT answers', async () => {
    expect(joinTxt('"naiview-verify=" "7c21e9a4b0"')).toBe('naiview-verify=7c21e9a4b0');
    expect(joinTxt('"say \\"hi\\""')).toBe('say "hi"');
    const dns = dohLookup(answer({ Status: 0, Answer: [{ type: 16, data: '"naiview-verify=abc"' }, { type: 5, data: 'cname.example.' }] }));
    expect(await dns.txt('patanglabs.example')).toEqual(['naiview-verify=abc']);
  });

  it('tells "no such name" apart from a failed lookup', async () => {
    expect(await dohLookup(answer({ Status: 3 })).txt('nope.example')).toEqual([]);
    expect(await dohLookup(answer({ Status: 2 })).txt('x.example')).toBeNull();
    expect(await dohLookup(answer({}, 500)).txt('x.example')).toBeNull();
    expect(await dohLookup((async () => { throw new Error('offline'); }) as unknown as typeof fetch).txt('x.example')).toBeNull();
  });
});
