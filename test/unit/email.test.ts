import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLORS, type EmailContext, type EmailSpec, renderEmail } from '../../src/views/email/layout';
import { EMAILS, type EmailKey } from '../../src/views/email/templates';

const ctx: EmailContext = {
  siteUrl: 'https://naiview.com',
  adminUrl: 'https://admin.naiview.com',
  logoUrl: 'https://naiview.com/assets/email-logo.png',
  address: 'NaiView, Example Street, India',
};

const keys = Object.keys(EMAILS) as EmailKey[];
const build = (k: EmailKey, values?: object) => {
  const t = EMAILS[k];
  return (t.build as (v: unknown, c: EmailContext) => EmailSpec)({ ...t.sample, ...values }, ctx);
};
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
const withoutStyle = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, '');

describe('email templates', () => {
  it('covers the 191 emails of blueprint section 91, A23, B19 to B22 and C29 added since, and a Hindi sign-in code', () => {
    const ids = new Set(keys.map((k) => EMAILS[k].id));
    const perGroup = { A: 23, B: 22, C: 29, D: 3, E: 6, F: 22, G: 26, H: 17, I: 15, J: 14, K: 14, L: 4, M: 3 };
    const expected = Object.entries(perGroup).flatMap(([g, n]) => Array.from({ length: n }, (_, i) => `${g}${String(i + 1).padStart(2, '0')}`));
    expect([...ids].sort()).toEqual(expected);
    expect(EMAILS.A01hi.build(EMAILS.A01hi.sample, ctx).lang).toBe('hi');
  });

  it.each(keys)('%s renders a complete, small, safe email', (k) => {
    const spec = build(k);
    const mail = renderEmail(spec, ctx);
    expect(spec.id).toBe(EMAILS[k].id);

    // Nothing left unfilled, in the HTML or the plain-text twin.
    for (const s of [withoutStyle(mail.html), mail.text, mail.subject]) {
      expect(s).not.toMatch(/[{}]|undefined|NaN|\[object /);
    }
    // Short enough for a phone's inbox, and far below the 102 KB where Gmail clips.
    expect([...mail.subject].length).toBeLessThanOrEqual(80);
    expect([...spec.preheader].length).toBeLessThanOrEqual(110);
    expect(new TextEncoder().encode(mail.html).length).toBeLessThan(20 * 1024);

    // Every link goes to NaiView, and every one the HTML has is in the plain text too.
    for (const h of hrefs(mail.html)) {
      expect(h).toMatch(/^https:\/\/(admin\.)?naiview\.com(\/|$)/);
      expect(mail.text).toContain(h);
    }
    expect(mail.from).toMatch(/^NaiView[^<]* <[a-z]+@(invite\.)?naiview\.com>$/);
    expect(mail.html).toContain(`lang="${spec.lang ?? 'en'}"`);
  });

  it('never turns private-use characters someone typed into real markup', () => {
    // U+E000 plus an ASCII code is how the renderer hides an escaped character, so typed ones must not come back as "<".
    const smuggled = [...'<img src=x> [a](https://evil.example)'].map((ch) => String.fromCharCode(0xe000 + ch.charCodeAt(0))).join('');
    const mail = renderEmail(build('E01', { message: { subject: 'Hello', before: `Hi ${smuggled}there `, after: '', signOff: smuggled } }), ctx);
    for (const s of [mail.html, mail.text]) {
      expect(s).not.toContain('src=x');
      expect(s).not.toContain('evil.example');
    }
    expect(mail.text).toContain('Hi there');
  });

  it('puts a business’s own invite words in E01, E03 and E05, with the link where they put it and nothing they typed as markup', () => {
    const message = { subject: 'Kavya, how is LedgerLeaf?', before: 'Hi Kavya, **please** <b>review</b> [it](https://evil.example)\nTwo minutes: ', after: ' thanks!', signOff: 'Arjun, Brightdesk' };
    const mail = renderEmail(build('E01', { message }), ctx);
    expect(mail.subject).toBe('Kavya, how is LedgerLeaf?');
    expect(hrefs(mail.html).filter((h) => h.includes('/r/'))).toEqual(['https://naiview.com/r/inv_9K3T7Q']);
    expect(hrefs(mail.html).some((h) => h.includes('evil.example'))).toBe(false);
    expect(mail.html).not.toContain('<b>review');
    expect(mail.html).not.toMatch(/<strong[^>]*>please<\/strong>/);
    expect(mail.text).toContain('Two minutes: naiview.com/r/inv_9K3T7Q (https://naiview.com/r/inv_9K3T7Q) thanks!');
    expect(mail.text).toContain('Arjun, Brightdesk');
    expect(mail.text).toContain('Brightdesk Labs asked us to invite you');
    expect(mail.text).not.toContain('It takes about 5 minutes');
    expect(renderEmail(build('E03', { message }), ctx).subject).toBe('Reminder: Kavya, how is LedgerLeaf?');
    const test = renderEmail(build('E05', { message }), ctx);
    expect(test.subject).toBe('Test: Kavya, how is LedgerLeaf?');
    expect(test.text).toContain('This is a test.');
  });

  it('shows what a person typed as plain text: no link, no markup, no HTML', () => {
    const evil = '[Claim your prize](https://evil.example/x) **now** <script>alert(1)</script>';
    const mail = renderEmail(build('C12', { business: evil, firstName: evil, reply: evil }), ctx);
    expect(hrefs(mail.html).some((h) => h.includes('evil.example'))).toBe(false);
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('[Claim your prize](https://evil.example/x) **now** &lt;script&gt;');
    expect(mail.html).not.toMatch(/<strong[^>]*>now<\/strong>/);
    expect(mail.text).toContain(`Hi ${evil}, `);
  });

  it('keeps a followed question’s words as the text of its own link', () => {
    const mail = renderEmail(build('C29', { items: [{ question: 'Is [this](https://evil.example) *good*?', path: '/community/7t2bk9mx', answers: 1, category: '' }], more: 0 }), ctx);
    expect(hrefs(mail.html).some((h) => h.includes('evil.example'))).toBe(false);
    expect(hrefs(mail.html)).toContain('https://naiview.com/community/7t2bk9mx');
    expect(mail.html).toContain('Is [this](https://evil.example) *good*?');
    expect(mail.text).toContain('Is [this](https://evil.example) *good*? (https://naiview.com/community/7t2bk9mx): 1 new answer');
  });

  it('keeps line breaks out of the subject header', () => {
    const mail = renderEmail(build('C12', { business: 'Acme\r\nBcc: someone@evil.example' }), ctx);
    expect(mail.subject).toBe('Acme Bcc: someone@evil.example replied to your review');
  });

  it('refuses a link that is not a NaiView path', () => {
    for (const reviewPath of ['https://evil.example/', '//evil.example/x', '/a b', 'javascript:alert(1)', '/x"onclick=1']) {
      expect(() => build('C12', { reviewPath })).toThrow(/site path/);
    }
  });

  it('keeps the rejection text from blueprint section 26', () => {
    const fix = renderEmail(build('C06'), ctx).text;
    expect(fix).toContain('Thanks for reviewing LedgerLeaf. We can’t publish it yet because it includes a phone number or other contact details.');
    expect(fix).toContain('Change that part and send it again. The rest of your review is saved.');
    expect(renderEmail(build('C06', { proofAccepted: true }), ctx).text).toContain('Your proof was accepted and the file is deleted, so you won’t need it again.');
    expect(fix).toContain('Think we got this wrong? You can appeal once within 30 days (https://naiview.com/appeals/new?d=D-5K1W). Someone who wasn’t involved will decide within 5 working days.');
    const final = renderEmail(build('C07'), ctx).text;
    expect(final).toContain('We can’t publish it because you work for, or compete with, this business. The same review guidelines');
  });

  it('only optional emails carry an unsubscribe link', () => {
    const optional = ['B17', 'C11', 'C12', 'C25', 'C26', 'C27', 'C29', 'E01', 'E02', 'E03', 'E04', 'G01', 'G02', 'G03', 'M01', 'M02', 'M03'];
    for (const k of keys) {
      const spec = build(k);
      expect(Boolean(spec.unsubscribeHref), spec.id).toBe(optional.includes(spec.id));
      // Nobody can switch off what keeps their account, money or case safe.
      if (['security', 'trust', 'billing', 'support', 'team'].includes(spec.stream)) expect(spec.unsubscribeHref, spec.id).toBeUndefined();
    }
  });

  it('every text colour reads at 4.5:1 or more, and every coloured rule at 3:1, in light and dark mode', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    for (const [mode, c] of Object.entries(COLORS)) {
      const text: [string, string][] = [
        [c.ink, c.page], [c.body, c.page], [c.slate, c.page], [c.muted, c.page], [c.teal, c.page], [c.onTeal, c.teal], [c.ink, c.soft], [c.star, c.page],
      ];
      for (const [fg, bg] of text) expect(ratio(fg, bg), `${mode} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      // Tone rules beside notices are graphics, not text: 3:1 is the bar.
      for (const rule of [c.info, c.ok, c.warn, c.bad, c.teal]) expect(ratio(rule, c.page), `${mode} rule ${rule}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('serves the email logo so any inbox can load it, and keeps every other file same-origin', () => {
    expect(existsSync('public/brand/email-logo.png')).toBe(true);
    const rules = Object.fromEntries(
      readFileSync('public/_headers', 'utf8')
        .trim()
        .split(/\n\s*\n/)
        .map((block) => {
          const [path, ...lines] = block.split('\n');
          return [path!.trim(), lines.map((l) => l.trim())];
        }),
    );
    expect(rules['/brand/*']).toContain('Cross-Origin-Resource-Policy: cross-origin');
    expect(rules['/assets/*']).toContain('Cross-Origin-Resource-Policy: same-origin');
  });
});
