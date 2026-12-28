/** Hindi emails say what their English ones say: the same links, values and unsubscribe line, in every form an email takes. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOC, hindiEmailsDoc } from '../../scripts/hindi-emails';
import { choices, variantsOf } from '../../scripts/email-variants';
import { hookWords } from '../../src/modules/automations/runs';
import { FIX_FIELDS } from '../../src/modules/catalog/fixes';
import { LEAD_KIND_LABEL } from '../../src/modules/commerce/domain';
import { REMOVE_REASONS, removeReasonLabel, removeReasonText } from '../../src/modules/community/domain';
import { CONFIRM_WHAT, placeOf, removedWords, summariseAgent } from '../../src/modules/identity/service';
import { smallCount } from '../../src/modules/news/domain';
import { DOC_NAME } from '../../src/modules/notices/domain';
import { ASK_KINDS, EMAILED_KINDS, NOMINEE_KINDS } from '../../src/modules/privacy/domain';
import { badgeReason, COMPANY_SIZE, proofLine, REPORT_REASON_TEXT, ROLES } from '../../src/modules/reviews/domain';
import { GRIEVANCE_TOPICS } from '../../src/modules/safety/domain';
import { COPY_PARTS, yourPart } from '../../src/modules/safety/legal-domain';
import { TEAMS } from '../../src/modules/support/domain';
import { ROLE_NAMES } from '../../src/modules/vendors/domain';
import { securityChanges } from '../../src/modules/vendors/security-rules';
import { BAN_REASON_TEXT } from '../../src/views/email/groups/b-account';
import { ORDER_REASON_TEXT, REVIEW_REASON_TEXT } from '../../src/views/email/groups/c-reviews';
import { ENGLISH_APPLIES, hasHindi, specOf } from '../../src/views/email/hi';
import { device, place, removed, say, sayEach } from '../../src/views/email/hi/terms';
import { type EmailContext, type EmailSpec, renderEmail } from '../../src/views/email/layout';
import { EmailWhen, emailDate, emailMoment } from '../../src/views/email/send';
import { EMAILS, type EmailKey } from '../../src/views/email/templates';

const ctx: EmailContext = { siteUrl: 'https://naiview.com', adminUrl: 'https://admin.naiview.com', logoUrl: 'https://naiview.com/brand/email-logo.png', address: '' };
const keys = Object.keys(EMAILS) as EmailKey[];
const hindi = keys.filter(hasHindi);
const both = (key: EmailKey, values: unknown): [en: EmailSpec, hi: EmailSpec] => [specOf(key, () => values, ctx, 'en'), specOf(key, () => values, ctx, 'hi')];
const hrefs = (spec: EmailSpec) => [...renderEmail(spec, ctx).html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!).sort();
const legal = (key: EmailKey) => ['B', 'L'].includes(EMAILS[key].group);

/** The sample with every value a person or our records could fill in replaced by `fill`; paths and form-picking values stay. */
function filled(key: EmailKey, values: Record<string, unknown>, fill: (old: string | number, field: string) => string | number): Record<string, unknown> {
  const picks = choices(key);
  const walk = (v: unknown, field: string): unknown => {
    if (/path$/i.test(field)) return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, field));
    if (typeof v === 'object' && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return typeof v === 'string' || typeof v === 'number' ? fill(v, field) : v;
  };
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, picks.includes(k) && typeof v !== 'object' ? v : walk(v, k)]));
}

describe('Hindi emails', () => {
  it('exist for every email a real action sends to a member or a business', () => {
    const missing = keys.filter((k) => !['Later', 'Off'].includes(EMAILS[k].status) && specOf(k, () => EMAILS[k].sample, ctx, 'en').stream !== 'team' && !hasHindi(k));
    expect(missing).toEqual([]);
    // Staff read English.
    expect(hindi.filter((k) => EMAILS[k].group === 'K')).toEqual([]);
  });

  it.each(hindi)('%s has the links, blocks and unsubscribe line of the English one', (key) => {
    for (const values of variantsOf(key)) {
      const [en, hi] = both(key, values);
      const form = JSON.stringify(values);
      // Not the English one again: that goes when the Hindi words don't fit.
      expect(hi.lang, form).toBe('hi');
      expect(hrefs(hi), form).toEqual(hrefs(en));
      expect(hi.unsubscribeHref).toBe(en.unsubscribeHref);
      expect(hi.stream).toBe(en.stream);
      expect(hi.blocks.map((b) => b.kind), form).toEqual([...en.blocks.map((b) => b.kind), ...(legal(key) ? ['small'] : [])]);
      expect([Boolean(hi.why), Boolean(hi.label)]).toEqual([Boolean(en.why), Boolean(en.label)]);
      if (legal(key)) expect(hi.blocks.at(-1)).toEqual({ kind: 'small', text: ENGLISH_APPLIES });

      const mail = renderEmail(hi, ctx);
      for (const s of [mail.text, mail.subject]) expect(s, form).not.toMatch(/[{}]|undefined|null|NaN|\[object /);
      expect(mail.html).toContain('lang="hi"');
      // A support thread and a business's own invite keep the subject a person wrote.
      if (hi.subject !== en.subject) expect(hi.subject, form).toMatch(/[\u0900-\u097f]/);
      else expect(['E01', 'J01', 'J02'], form).toContain(key);
      expect([...mail.subject].length, mail.subject).toBeLessThanOrEqual(80);
      expect([...hi.preheader].length, hi.preheader).toBeLessThanOrEqual(110);
      expect(new TextEncoder().encode(mail.html).length).toBeLessThan(24 * 1024);
    }
  });

  it.each(hindi)('%s says every value the English one says, and no other', (key) => {
    for (const values of variantsOf(key)) {
      const marks: string[] = [];
      let n = 0;
      const v = filled(key, values, (old, field) => {
        n += 1;
        if (field === 'stars' || field === 'rating') return old;
        const mark = typeof old === 'number' ? 700 + n : old.includes('@') ? `q@mark${n}q.example` : `Mark${n}q`;
        marks.push(String(mark));
        return mark;
      });
      const [en, hi] = both(key, v);
      expect(hi.lang).toBe('hi');
      const [enText, hiText] = [en, hi].map((s) => [s.subject, s.preheader, renderEmail(s, ctx).text].join('\n'));
      const said = (text: string) => marks.filter((m) => text.toLowerCase().includes(m.replace(/^q@/, '@').toLowerCase()));
      expect(said(hiText!), JSON.stringify(values)).toEqual(said(enText!));
    }
  });

  it.each(hindi)('%s shows what a person typed as plain text: no link, no markup, no HTML', (key) => {
    const smuggled = [...'<img src=x>'].map((ch) => String.fromCharCode(0xe000 + ch.charCodeAt(0))).join('');
    const evil = `[Win](https://evil.example/x) **now** <script>alert(1)</script>${smuggled}`;
    for (const values of variantsOf(key)) {
      // A case number goes into the link, which refuses anything that isn't a plain path.
      const v = filled(key, values, (old, field) => (typeof old === 'number' || field === 'caseId' ? old : old.includes('@') ? `${evil}@x.example` : evil));
      const [en, hi] = both(key, v);
      const html = renderEmail(hi, ctx).html;
      expect(hi.lang).toBe('hi');
      expect(hrefs(hi)).toEqual(hrefs(en));
      expect(hrefs(hi).some((h) => h.includes('evil'))).toBe(false);
      expect(html).not.toMatch(/<script|<img src=x|<strong[^>]*>now</);
    }
  });

  it('keep the English when Hindi words don’t fit, dates and all', () => {
    // A value that adds a block the Hindi doesn't have can't happen by type; an email without Hindi shows the same path.
    const spec = specOf('K14', (lang) => ({ ...EMAILS.K14.sample, due: emailDate(new Date('2026-12-24T06:00:00Z')).write('Asia/Kolkata', lang) }), ctx, 'hi');
    expect(spec.lang).toBeUndefined();
    expect(renderEmail(spec, ctx).text).toContain('24 Dec 2026');
  });

  it('has Hindi for every fixed phrase our code puts into an email', () => {
    const english = (s: string) => !/[\u0900-\u097f]/.test(s);
    const phrases = [
      ...Object.values(REVIEW_REASON_TEXT), ORDER_REASON_TEXT, ...Object.values(BAN_REASON_TEXT), ...Object.values(REPORT_REASON_TEXT),
      ...[...ASK_KINDS, ...NOMINEE_KINDS, ...EMAILED_KINDS, ...GRIEVANCE_TOPICS, ...FIX_FIELDS, ...TEAMS, ...ROLES, ...COMPANY_SIZE].map(([, label]) => label!),
      ...REMOVE_REASONS.flatMap(([, label, text]) => [label, text]), removeReasonLabel('' as never), removeReasonText('' as never),
      ...Object.values(DOC_NAME), ...Object.values(CONFIRM_WHAT), ...Object.values(ROLE_NAMES), ...Object.values(LEAD_KIND_LABEL),
      ...securityChanges({ everyoneStep: false, days: null, idle: null }, { everyoneStep: true, days: 1, idle: 30 }),
      ...securityChanges({ everyoneStep: true, days: 7, idle: 30 }, { everyoneStep: false, days: null, idle: null }),
      ...securityChanges({ everyoneStep: true, days: null, idle: null }, { everyoneStep: true, days: 7, idle: null }),
      yourPart('title'), yourPart(COPY_PARTS.at(-1)![0]), smallCount(3),
      ...(['first_review', 'helpful'] as const).map((badge) => badgeReason({ badge, level: 1 } as never)),
      ...[2, 3].map((level) => badgeReason({ badge: 'trusted', level } as never)), badgeReason({ badge: 'category_expert', level: 1 } as never, 'CRM'), badgeReason({ badge: 'category_expert', level: 1 } as never),
      // An automation's email: what happened, and what went wrong with a webhook.
      'A new review of X', 'A review of X has waited 1 day for a reply', 'A review of X has waited 3 days for a reply', 'Your removal request about review R is decided', 'An appeal about review R is decided', 'X earned an award', 'Reviewers say X keeps a promise', 'A buyer asked about X', 'The week for X', 'An order from X was delivered',
      ...[...(['no_host', 'not_public', 'timeout', 'connection'] as const).map((why) => hookWords({ kind: 'failed', why })), ...[302, 401, 404, 503].map((status) => hookWords({ kind: 'answered', status }))].flatMap((w) => [w.note, w.fix!, `${w.fix} Then resume the webhook and try this again.`]),
    ];
    expect(phrases.filter((p) => english(say(p)))).toEqual([]);
    const proofs = [0, 1, 2, 3].flatMap((verificationLevel) => ['work_email', 'invoice', 'screenshot', 'vendor_invite', 'order', null].map((proofMethod) => proofLine({ verificationLevel, proofMethod })));
    for (const line of new Set(proofs)) for (const part of sayEach(line).split(' · ')) expect(english(part), line).toBe(false);
    for (const [password, count] of [[true, 0], [true, 1], [false, 2], [true, 3]] as const) expect(removed(removedWords(password, count))).not.toMatch(/your|passkey|and/);
    for (const country of ['IN', 'US', 'NZ', 'T1', 'XX']) expect(english(place(placeOf(country))), country).toBe(false);
    for (const ua of ['Chrome/1 Windows', 'Safari/1 iPhone', 'x']) expect(device(summariseAgent(ua))).toMatch(/ पर /);
  });

  it('writes a date and a deadline the way people say them, in the reader’s zone', () => {
    const at = new Date('2026-12-24T20:30:00Z');
    expect(emailDate(at).write('Asia/Kolkata', 'hi')).toBe('25 दिसंबर 2026');
    expect(emailDate(at).write('America/New_York', 'hi')).toBe('24 दिसंबर 2026');
    expect(emailDate(at).write(null, 'hi')).toBe('24 दिसंबर 2026 (UTC)');
    expect(emailMoment(at).write('Asia/Kolkata', 'hi')).toBe('शुक्रवार, 25 दिसंबर 2026, रात 2:00 बजे (IST)');
    expect(emailMoment(new Date('2026-12-22T06:30:00Z')).write('Asia/Kolkata', 'hi')).toBe('मंगलवार, 22 दिसंबर 2026, दोपहर 12:00 बजे (IST)');
    expect(emailDate(at).write('Asia/Kolkata')).toBe('25 Dec 2026');
    expect(emailDate(at).within((d) => `(${d})`)).toBeInstanceOf(EmailWhen);
  });

  it(`${DOC} is what the code makes now (npm run emails:hindi)`, () => {
    expect(readFileSync(DOC, 'utf8') === hindiEmailsDoc()).toBe(true);
  });
});
