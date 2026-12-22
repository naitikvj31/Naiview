/** “Is this really NaiView?” (Y06): reading what was pasted, and judging it. */
import { describe, expect, it } from 'vitest';
import { checkReport, DOMAIN, judgeHost, readPasted, verdictOf } from '../../src/modules/safety/domain';

describe('readPasted', () => {
  it('reads emails, phone numbers and links', () => {
    expect(readPasted(' mailto:Account@NaiView.com ')).toEqual({ kind: 'email', email: 'account@naiview.com', host: 'naiview.com' });
    expect(readPasted('+91 98765 43210')).toEqual({ kind: 'phone' });
    expect(readPasted('(022) 1234-5678')).toEqual({ kind: 'phone' });
    expect(readPasted('https://naiview.com/r/abc')).toEqual({ kind: 'link', host: 'naiview.com', https: true });
    expect(readPasted('naiview.com/r/abc')).toEqual({ kind: 'link', host: 'naiview.com', https: false });
    expect(readPasted('http://naiview.com.')).toEqual({ kind: 'link', host: 'naiview.com', https: false });
    expect(readPasted('192.0.2.10')).toEqual({ kind: 'link', host: '192.0.2.10', https: false });
  });

  it('gives up on anything else', () => {
    for (const s of ['', '   ', 'hello there', '12345', 'javascript:alert(1)', 'ftp://naiview.com', 'a@b@c']) expect(readPasted(s).kind).toBe('unclear');
  });
});

describe('judgeHost', () => {
  it('knows our own domain and its subdomains', () => {
    for (const h of ['naiview.com', 'invite.naiview.com', 'NAIVIEW.COM']) expect(judgeHost(h, DOMAIN)).toBe('ours');
  });

  it('catches lookalikes', () => {
    for (const h of ['naiveiw.com', 'nai-view.co', 'naiview-support.com', 'naiview.com.evil.example', 'naiviev.in', 'xn--niview-9ra.com', 'reviews.naiview.co']) {
      expect(judgeHost(h, DOMAIN), h).toBe('lookalike');
    }
  });

  it('leaves other sites alone', () => {
    for (const h of ['gmail.com', 'review.com', 'example.com', 'google.co.in']) expect(judgeHost(h, DOMAIN), h).toBe('other');
  });
});

describe('verdictOf', () => {
  const v = (s: string) => verdictOf(readPasted(s), DOMAIN);
  it('names what each real address sends', () => {
    expect(v('account@naiview.com')).toMatchObject({ kind: 'sender', address: 'account@naiview.com' });
    expect(v('invites@invite.naiview.com')).toMatchObject({ kind: 'sender' });
  });
  it('asks the staff list about other @naiview.com addresses', () => {
    expect(v('riya@naiview.com')).toEqual({ kind: 'ask-staff', email: 'riya@naiview.com' });
  });
  it('judges links and lookalike senders', () => {
    expect(v('https://naiview.com/x')).toEqual({ kind: 'ours-link', https: true });
    expect(v('http://naiview.com/x')).toEqual({ kind: 'ours-link', https: false });
    expect(v('offers@naiveiw.com')).toEqual({ kind: 'lookalike', host: 'naiveiw.com' });
    expect(v('someone@gmail.com')).toEqual({ kind: 'other', host: 'gmail.com' });
    expect(v('+91 98765 43210')).toEqual({ kind: 'phone' });
  });
});

describe('checkReport', () => {
  it('needs enough words and a real email, if any', () => {
    expect(checkReport({ text: 'too short', email: '', asked: [] }).ok).toBe(false);
    expect(checkReport({ text: 'x'.repeat(1001), email: '', asked: [] }).ok).toBe(false);
    const bad = checkReport({ text: 'They asked me to pay to remove a review.', email: 'not-an-email', asked: [] });
    expect(bad.ok ? [] : bad.errors.map((e) => e.field)).toEqual(['email']);
  });
  it('keeps only known asks, and no email when none was given', () => {
    expect(checkReport({ text: 'They asked me to pay to remove a review.', email: ' ', asked: ['remove', 'hack', 'pay'] })).toEqual({
      ok: true,
      text: 'They asked me to pay to remove a review.',
      email: null,
      asked: ['remove', 'pay'],
    });
  });
});
