import { describe, expect, it } from 'vitest';
import { changedParts, checkListingDetails, checkNeed, type DetailsInput, detailsOf, needSlug, priceCents } from '../../src/modules/catalog/domain';
import { classifyClick, taggedUrl, validateLink } from '../../src/modules/commerce/domain';
import { adjustedScore, checkDescription, checkTitle, comparePath, INDEX_RULES, NEEDS, parseCompare, pickDescription, pickTitle, promiseState, rankByNeeds, recencyWeight, tally, titleYear } from '../../src/modules/discovery/domain';
import { robotsTxt } from '../../src/modules/discovery/seo';
import { badgeCode, claimLine } from '../../src/modules/promises/domain';
import { checkAnswer, checkAppeal, checkDecision, checkReply, checkReport, checkReportDecision, describeFile, MEMBER_REASONS, proofTypeOf, publicNote, replyRate, reportDueAt, reportPriority, requestDates, requestRef, VENDOR_REASONS } from '../../src/modules/reviews/domain';
import { addWorkingDays } from '../../src/platform/zone';
import { networkKind, scoreSignals, type Signals } from '../../src/modules/trust/domain';
import { checkClaimEmail } from '../../src/modules/vendors/domain';
import { containsContactDetails, hostBelongsTo, safeNextPath } from '../../src/platform/text';

describe('ranking (section 8)', () => {
  it('matches the worked example: evidence beats a lucky average', () => {
    expect(adjustedScore(15, 3, 4.2).toFixed(2)).toBe('4.38');
    expect(adjustedScore(460, 100, 4.2).toFixed(2)).toBe('4.56');
  });
  it('weights recent reviews more', () => {
    expect([recencyWeight(10), recencyWeight(400), recencyWeight(900)]).toEqual([1, 0.5, 0.25]);
  });
  it('applies the index rules from section 87', () => {
    expect(INDEX_RULES.product(2)).toBe(false);
    expect(INDEX_RULES.product(3)).toBe(true);
    expect(INDEX_RULES.category(4)).toBe(false);
    expect(INDEX_RULES.compare(5, 4)).toBe(false);
    expect(INDEX_RULES.compare(5, 5)).toBe(true);
  });
});

describe('needs: does it do the job?', () => {
  const product = (id: string, ...counts: ([yes: number, total: number] | undefined)[]) => ({ id, counts: counts.map((n) => (n ? { yes: n[0], total: n[1] } : undefined)) });
  const order = (rows: ReturnType<typeof product>[], needs: number) => rankByNeeds(rows, needs).map((r) => r.id);

  it('puts 38 yes out of 40 above 3 out of 3', () => {
    expect(order([product('new', [3, 3]), product('proven', [38, 40]), product('weak', [10, 40])], 1)).toEqual(['proven', 'new', 'weak']);
  });
  it('leaves out a product until each need has 3 answers', () => {
    expect(order([product('two', [2, 2]), product('three', [3, 3])], 1)).toEqual(['three']);
    expect(order([product('one need', [9, 9], undefined), product('both', [5, 9], [5, 9]), product('none')], 2)).toEqual(['both']);
  });
  it('asks a product to be good at everything picked, not at one thing', () => {
    expect(order([product('one-sided', [20, 20], [2, 20]), product('steady', [17, 20], [17, 20])], 2)).toEqual(['steady', 'one-sided']);
  });
  it('keeps the category’s own order when scores are equal', () => {
    expect(order([product('a', [8, 10]), product('b', [8, 10]), product('c', [8, 10])], 1)).toEqual(['a', 'b', 'c']);
  });
  it('calls a promise kept only from 5 answers and 80% yes', () => {
    const state = (yes: number, total: number) => promiseState({ yes, total });
    expect(promiseState(undefined)).toBe('waiting');
    expect([state(4, 4), state(4, 5), state(79, 100), state(5, 10), state(49, 100), state(0, 5)]).toEqual(['waiting', 'kept', 'partly', 'partly', 'not_kept', 'not_kept']);
  });
  it('lists a need page in search from 4 ranked products', () => {
    expect([INDEX_RULES.need(3), INDEX_RULES.need(4)]).toEqual([false, true]);
    expect(NEEDS.pickMax).toBe(4);
  });
  it('writes a claim with its source and date, and a badge code nothing can break out of', () => {
    expect(claimLine('Patang CRM', 'WhatsApp follow-ups', { yes: 1200, total: 1300 }, new Date('2026-12-21T06:00:00Z'))).toBe('“WhatsApp follow-ups” works for 1,200 of 1,300 reviewers. Source: NaiView reviews of Patang CRM, 21 Dec 2026.');
    const code = badgeCode('https://naiview.com', { slug: 'odd', name: '"><script>alert(1)</script>' }, 'tally');
    expect(code).not.toContain('<script>');
    expect(code).toContain('rel="nofollow"');
    expect(code).toContain('src="https://naiview.com/badge/odd/tally.svg"');
    expect(badgeCode('https://naiview.com', { slug: 'odd', name: 'Odd' })).toContain('src="https://naiview.com/badge/odd.svg"');
  });
});

describe('search page templates', () => {
  it('picks the longest title that fits 30 to 60 characters', () => {
    const t = pickTitle(['Patang CRM reviews 2026: pricing, pros, cons and many more extras', 'Patang CRM reviews 2026: pricing and alternatives', 'Patang CRM reviews']);
    expect(t).toBe('Patang CRM reviews 2026: pricing and alternatives | NaiView');
    expect(checkTitle(t)).toEqual([]);
  });
  it('shortens a title that can never fit', () => {
    const t = pickTitle(['A'.repeat(80)]);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(t.endsWith('| NaiView')).toBe(true);
  });
  it('flags shouting and #1 claims', () => {
    expect(checkTitle('The #1 BEST CRM software in India | NaiView').length).toBeGreaterThan(0);
  });
  it('builds descriptions within 155 characters, using shorter choices when needed', () => {
    const d = pickDescription(['Read 14 reviews of Patang CRM by Patang Labs from businesses in India.', 'Rated 4.6 out of 5.', ['x'.repeat(100), 'See pricing and alternatives.']]);
    expect(d).toBe('Read 14 reviews of Patang CRM by Patang Labs from businesses in India. Rated 4.6 out of 5. See pricing and alternatives.');
    expect(checkDescription(d)).toEqual([]);
  });
  it('keeps one compare address per set of 2 to 4 products', () => {
    expect(comparePath('saral-sales', 'patang-crm')).toBe('/compare/patang-crm-vs-saral-sales');
    expect(comparePath('taara-crm', 'meghdoot-crm', 'patang-crm')).toBe('/compare/meghdoot-crm-vs-patang-crm-vs-taara-crm');
    expect(parseCompare('patang-crm-vs-saral-sales')).toEqual(['patang-crm', 'saral-sales']);
    expect(parseCompare('a-vs-b-vs-c-vs-d')).toEqual(['a', 'b', 'c', 'd']);
    expect(parseCompare('a-vs-b-vs-c-vs-d-vs-e')).toBeNull();
    expect(parseCompare('patang-crm-vs-patang-crm')).toBeNull();
    expect(parseCompare('a-vs-b-vs-a')).toBeNull();
    expect(parseCompare('no-pair-here')).toBeNull();
    expect(parseCompare('a-vs-')).toBeNull();
    expect(parseCompare('A-vs-b')).toBeNull();
  });
});

describe('robots.txt', () => {
  it('keeps every crawler out of non-production sites', () => {
    expect(robotsTxt('https://staging.naiview.com', false)).toBe('User-agent: *\nDisallow: /\n');
  });
  it('blocks private paths and lists the sitemap in production', () => {
    const r = robotsTxt('https://naiview.com', true);
    for (const p of ['/go/', '/search', '/account', '/api/', '/r/', '/reviews/', '/business/listings/']) expect(r).toContain(`Disallow: ${p}`);
    expect(r).toContain('Sitemap: https://naiview.com/sitemap.xml');
  });
});

describe('website links (screen C01)', () => {
  const ctx = { companyName: 'Patang Labs', provedDomain: 'patangcrm.example', taken: [{ purpose: 'visit_website', country: 'ALL' }] };
  const base = { purpose: 'pricing', country: 'ALL', campaign: '' };
  const err = (url: string, extra: Partial<typeof base> = {}) => {
    const r = validateLink({ ...base, ...extra, url }, ctx);
    return r.ok ? null : r.errors.map((e) => e.message).join(' ');
  };
  it('accepts an https address on the proved domain or its subdomain', () => {
    expect(err('https://patangcrm.example/pricing')).toBeNull();
    expect(err('https://app.patangcrm.example/signup')).toBeNull();
  });
  it('refuses anything else, with a reason', () => {
    expect(err('http://patangcrm.example/')).toMatch(/https/);
    expect(err('https://patangcrm.example.evil.example/')).toMatch(/hasn’t proved/);
    expect(err('https://bit.ly/abc')).toMatch(/Short links/);
    expect(err('https://patangcrm.example/?utm_source=x')).toMatch(/utm_/);
    expect(err('https://patangcrm.example/?to=sales@patangcrm.example')).toMatch(/personal details/);
    expect(err('https://user:pw@patangcrm.example/')).toMatch(/password/);
    expect(err('https://patangcrm.example/', { campaign: 'Diwali Sale!' })).toMatch(/lowercase/);
    expect(err('https://patangcrm.example/', { purpose: 'visit_website' })).toMatch(/already have/);
  });
  it('refuses links before a domain is proved', () => {
    const r = validateLink({ ...base, url: 'https://patangcrm.example/' }, { ...ctx, provedDomain: null });
    expect(r.ok).toBe(false);
  });
  it('tags only with NaiView fields, never personal data', () => {
    const u = new URL(taggedUrl('https://patangcrm.example/pricing?plan=pro', { from: 'compare', purpose: 'pricing', clickId: 'c_ABCDEFGH', sponsored: false, campaign: null }));
    expect(Object.fromEntries(u.searchParams)).toEqual({ plan: 'pro', utm_source: 'naiview', utm_medium: 'referral', utm_campaign: 'compare', utm_content: 'pricing', nv_click: 'c_ABCDEFGH' });
  });
  it('does not count bots or prefetches (section 85)', () => {
    expect(classifyClick({ userAgent: 'Googlebot/2.1', purpose: null, secPurpose: null }).counted).toBe(false);
    expect(classifyClick({ userAgent: 'Mozilla/5.0 Chrome/130', purpose: null, secPurpose: 'prefetch' }).counted).toBe(false);
    expect(classifyClick({ userAgent: '', purpose: null, secPurpose: null }).counted).toBe(false);
    expect(classifyClick({ userAgent: 'Mozilla/5.0 Chrome/130', purpose: null, secPurpose: null }).counted).toBe(true);
  });
});

describe('claiming (section 7)', () => {
  it('needs a work email at the listing’s domain', () => {
    expect(checkClaimEmail('patangcrm.example', 'patangcrm.example')).toBe('ok');
    expect(checkClaimEmail('sales.patangcrm.example', 'patangcrm.example')).toBe('ok');
    expect(checkClaimEmail('gmail.com', 'patangcrm.example')).toBe('free_email');
    expect(checkClaimEmail('patangcrm-example.com', 'patangcrm.example')).toBe('wrong_domain');
    expect(checkClaimEmail('evilpatangcrm.example', 'patangcrm.example')).toBe('wrong_domain');
  });
  it('matches hosts on label boundaries only', () => {
    expect(hostBelongsTo('a.b.example', 'b.example')).toBe(true);
    expect(hostBelongsTo('ab.example', 'b.example')).toBe(false);
  });
});

describe('trust rules (section 10)', () => {
  const clean: Signals = {
    vendorDomainMatch: false, ownTeamMember: false, rivalTeamMember: false, blocked: false, accountAgeMinutes: 5000, disposableEmail: false, deviceNewToday: false,
    otherAccountsOnDeviceReviewedListing7d: 0, sameNetworkReviewsOfListing7d: 0, formSeconds: 400, totalChars: 600,
    maxSimilarity: 0.1, rating: 4, recommend: 8, incentiveLanguage: false, verificationLevel: 1,
    network: 'other', ownTeamNetwork: false, rivalTeamNetwork: false, networkAuthorsToday: 0,
  };
  it('sends every review to a person at launch', () => expect(scoreSignals(clean, 'launch').decision).toBe('in_review'));
  it('publishes clean reviews once learning', () => expect(scoreSignals(clean, 'learning').decision).toBe('published'));
  it('rejects the business’s own staff outright', () => expect(scoreSignals({ ...clean, vendorDomainMatch: true }, 'learning').decision).toBe('rejected'));
  it('holds near-duplicates and device clusters', () => {
    expect(scoreSignals({ ...clean, maxSimilarity: 0.9, otherAccountsOnDeviceReviewedListing7d: 2 }, 'learning').decision).toBe('in_review');
  });
  it('sends a review from the business’s own network, a rival’s, a farm, a data centre or Tor to a person, never straight out', () => {
    const codes = (s: Partial<Signals>) => scoreSignals({ ...clean, ...s }, 'learning');
    for (const s of [{ ownTeamNetwork: true }, { rivalTeamNetwork: true, rating: 1, recommend: 1 }, { networkAuthorsToday: 5 }, { network: 'tor' as const }, { network: 'hosting' as const }]) {
      expect(codes(s).decision).toBe('in_review');
    }
    expect(codes({ ownTeamNetwork: true }).reasons.map((r) => r.code)).toEqual(['R342_OWN_TEAM_NETWORK']);
    // A rival’s office praising a competitor is no attack.
    expect(codes({ rivalTeamNetwork: true }).reasons).toEqual([]);
    expect(codes({ networkAuthorsToday: 4 }).reasons).toEqual([]);
    expect(codes({ networkAuthorsToday: 10 }).score).toBe(30);
    // Several together can reject.
    expect(codes({ ownTeamNetwork: true, networkAuthorsToday: 10, network: 'hosting', maxSimilarity: 0.9 }).decision).toBe('rejected');
  });
  it('knows Tor and hosting networks from what Cloudflare reports', () => {
    expect(networkKind(16509, 'IN')).toBe('hosting');
    expect(networkKind(55836, 'IN')).toBe('other');
    expect(networkKind(13335, 'IN')).toBe('other');
    expect(networkKind(null, 'T1')).toBe('tor');
    expect(networkKind(null, null)).toBe('other');
  });
});

describe('safety helpers', () => {
  it('never redirects off-site', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/%0d%0aSet-Cookie:x']) {
      expect(safeNextPath(bad, '/account').startsWith('//')).toBe(false);
      expect(safeNextPath(bad, '/account')).not.toContain('evil.example/');
    }
    for (const dots of ['/..//evil.example', '/.//evil.example', '/account/../..//evil.example', '/%2e%2e//evil.example']) {
      expect(safeNextPath(dots, '/account'), dots).toBe('/account');
    }
    expect(safeNextPath('https://evil.example', '/account')).toBe('/account');
    expect(safeNextPath('/products/patang-crm/write?x=1')).toBe('/products/patang-crm/write?x=1');
  });
  it('spots contact details in review text', () => {
    expect(containsContactDetails('call me on 98765 43210')).toBe(true);
    expect(containsContactDetails('mail me at a@b.co')).toBe(true);
    expect(containsContactDetails('We save 3 hours a day')).toBe(false);
  });
  it('puts the year in titles only from February, UTC, the same for every visitor', () => {
    expect(titleYear(new Date('2026-12-31T23:59:00Z'))).toBe('2026');
    expect(titleYear(new Date('2027-01-01T00:00:00Z'))).toBeNull();
    expect(titleYear(new Date('2027-01-31T23:59:00Z'))).toBeNull();
    expect(titleYear(new Date('2027-02-01T00:00:00Z'))).toBe('2027');
  });
});

describe('proof of use and decisions (sections 9 and 26)', () => {
  const head = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0, 0, 0, 0, 0]);
  it('knows a file by its first bytes', () => {
    expect(proofTypeOf(head(0x25, 0x50, 0x44, 0x46, 0x2d))).toBe('application/pdf');
    expect(proofTypeOf(head(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(proofTypeOf(head(0xff, 0xd8, 0xff))).toBe('image/jpeg');
    expect(proofTypeOf(new TextEncoder().encode('RIFF1234WEBPVP8 '))).toBe('image/webp');
    for (const other of ['RIFF1234WAVEfmt ', 'GIF89a', 'MZ', '<svg>', ' %PDF-1.7', '']) expect(proofTypeOf(new TextEncoder().encode(other))).toBeNull();
  });
  it('says what a file is without its name', () => {
    expect(describeFile({ contentType: 'application/pdf', size: 210_000 })).toBe('PDF, 210 KB');
    expect(describeFile({ contentType: 'image/jpeg', size: 1_250_000 })).toMatch(/^JPG picture, 1\.[23] MB$/);
    expect(describeFile({ contentType: 'image/png', size: 12 })).toBe('PNG picture, 1 KB');
  });

  const form = { action: '', proof: '', fixReason: '', rejectReason: '', note: '', teamNote: '' };
  const fields = (f: Partial<typeof form>, ctx = { hasProof: false, appeal: false }) => {
    const res = checkDecision({ ...form, ...f }, { ...ctx, product: 'Saral Sales' });
    return res.ok ? [] : res.errors.map((e) => e.field);
  };
  it('needs a reason for every no', () => {
    expect(fields({ action: 'publish' })).toEqual([]);
    expect(fields({ action: 'fix' })).toEqual(['fixReason']);
    expect(fields({ action: 'reject', fixReason: 'no_proof' })).toEqual(['rejectReason']);
    expect(fields({ action: 'publish' }, { hasProof: true, appeal: false })).toEqual(['proof']);
    expect(fields({ action: 'reject', rejectReason: 'fake' }, { hasProof: true, appeal: false })).toEqual([]);
    expect(fields({ action: 'publish', note: 'x'.repeat(5000) })).toEqual(['note']);
  });
  it('answers an appeal in words, and never with another request', () => {
    const appeal = { hasProof: false, appeal: true };
    expect(fields({ action: 'fix', note: 'Please change the second paragraph.' }, appeal)).toEqual(['action']);
    expect(fields({ action: 'reject', note: 'No.' }, appeal)).toEqual(['note']);
    expect(fields({ action: 'reject', note: 'The review is about a different product.' }, appeal)).toEqual([]);
    expect(checkAppeal('too short')).toHaveLength(1);
    expect(checkAppeal('We use it every day in our shop.')).toEqual([]);
    expect(checkAppeal('x'.repeat(1001))).toHaveLength(1);
  });
});

describe('business replies (section 11)', () => {
  const msg = (t: string) => checkReply(t)[0]?.message ?? null;
  it('accepts a normal reply, in English or Hinglish', () => {
    expect(msg('Thank you, Riya. The custom report builder ships in January.')).toBeNull();
    expect(msg('Thank you ji, fir se try kijiye, Android app ka issue fix ho gaya hai.')).toBeNull();
    // Asking for another look after a fix is fine when nothing is offered for it.
    expect(msg('We fixed the Android slowdown in version 4.2. If you try it again, we hope you update your review.')).toBeNull();
  });
  it('refuses short, shouted or contact-sharing replies', () => {
    expect(msg('Thanks!')).toContain('at least 20');
    expect(msg('Call us on 98765 43210 and we will sort this out today.')).toContain('Remove phone numbers');
    expect(msg('THANK YOU FOR THE REVIEW WE ARE FIXING IT RIGHT NOW')).toContain('sentence case');
  });
  it('refuses threats and offers for changing a review', () => {
    expect(msg('We will take legal action against this fake review.')).toContain('can’t threaten');
    expect(msg('We have filed an FIR about this account and its claims.')).toContain('can’t threaten');
    expect(msg('We will give you a full refund if you change your review to 5 stars.')).toContain('in exchange');
    expect(msg('Remove this rating and we will send a ₹500 voucher to your office.')).toContain('in exchange');
  });
});

describe('reply rate (section 11)', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const row = (published: number, repliedAfterDays: number | null) => ({
    publishedAt: daysAgo(published),
    repliedAt: repliedAfterDays === null ? null : new Date(daysAgo(published).getTime() + repliedAfterDays * 86_400_000),
  });
  it('counts replies within two days over the last 12 months', () => {
    expect(replyRate([row(10, 1), row(20, 2), row(30, 3), row(40, null)], now)).toBe(50);
  });
  it('gives a new review its two days before it counts', () => {
    expect(replyRate([row(10, 1), row(20, 1), row(30, 1), row(1, null)], now)).toBe(100);
  });
  it('leaves out reviews older than 12 months', () => {
    expect(replyRate([row(10, 1), row(20, 1), row(30, 1), row(400, null)], now)).toBe(100);
  });
  it('shows nothing with fewer than three reviews that count', () => {
    expect(replyRate([row(10, 1), row(20, 1), row(1, null)], now)).toBeNull();
  });
});

describe('reports (section 49 K04, section 26)', () => {
  it('gives urgent reasons 24 hours and the rest 5 working days, India time', () => {
    expect(reportPriority('personal_data')).toBe('urgent');
    expect(reportPriority('extortion')).toBe('urgent');
    expect(reportPriority('fake')).toBe('standard');
    const fridayEvening = new Date('2026-12-18T13:00:00Z'); // Friday 18:30 IST
    expect(reportDueAt(fridayEvening, 'urgent').toISOString()).toBe('2026-12-19T13:00:00.000Z');
    expect(reportDueAt(fridayEvening, 'standard').toISOString()).toBe('2026-12-25T13:00:00.000Z'); // the next Friday
    const mondayMorning = new Date('2026-12-21T04:00:00Z');
    expect(reportDueAt(mondayMorning, 'standard').toISOString()).toBe('2026-12-28T04:00:00.000Z');
  });
  it('needs a reason from the right list and 20 to 500 characters', () => {
    const details = 'The writer never bought from us; no customer by that name exists.';
    expect(checkReport({ reason: 'fake', details }, MEMBER_REASONS)).toEqual([]);
    expect(checkReport({ reason: 'extortion', details }, MEMBER_REASONS).map((e) => e.field)).toEqual(['reason']);
    expect(checkReport({ reason: 'extortion', details }, VENDOR_REASONS)).toEqual([]);
    expect(checkReport({ reason: 'fake', details: 'short' }, MEMBER_REASONS)[0]?.message).toContain('at least 20');
    expect(checkReport({ reason: 'fake', details: 'x'.repeat(501) }, MEMBER_REASONS)[0]?.message).toContain('under 500');
  });
});

describe('deciding reports and removal requests (section 26)', () => {
  const why = 'The receipt shows the writer paid for a different product.';
  const open = { canHide: false, waitingUntil: null };
  const form = (o: Partial<{ outcome: string; reason: string; note: string; teamNote: string }>) => ({ outcome: '', reason: '', note: '', teamNote: '', ...o });

  it('counts working days in India time, skipping the weekend', () => {
    // Friday 23:00 in India is still Friday; one working day later is Monday.
    expect(addWorkingDays(new Date('2026-12-18T17:30:00Z'), 1).toISOString()).toBe('2026-12-21T17:30:00.000Z');
    expect(addWorkingDays(new Date('2026-12-21T04:00:00Z'), 3).toISOString()).toBe('2026-12-24T04:00:00.000Z');
  });
  it('gives the reviewer 7 days, then the desk 3 working days', () => {
    const { respondBy, dueAt } = requestDates(new Date('2026-12-21T04:00:00Z'));
    expect(respondBy.toISOString()).toBe('2026-12-28T04:00:00.000Z');
    expect(dueAt.toISOString()).toBe('2026-12-31T04:00:00.000Z');
  });
  it('keeps the reviewer\'s chance to answer: only hiding before the date', () => {
    const waiting = { canHide: true, waitingUntil: '28 Dec 2026' };
    expect(checkReportDecision(form({ outcome: 'remove', reason: 'fake', note: why }), waiting)).toMatchObject({ ok: false, errors: [{ field: 'outcome' }] });
    expect(checkReportDecision(form({ outcome: 'hide', note: 'a phone number' }), waiting)).toMatchObject({ ok: true, value: { outcome: 'hide', reason: null } });
  });
  it('hides first only when a report says privacy or safety is at risk', () => {
    expect(checkReportDecision(form({ outcome: 'hide', note: 'a phone number' }), open)).toMatchObject({ ok: false, errors: [{ field: 'outcome' }] });
    expect(checkReportDecision(form({ outcome: 'hide', note: 'x'.repeat(121) }), { ...open, canHide: true })).toMatchObject({ ok: false, errors: [{ field: 'note' }] });
  });
  it('needs a rule from the right list to ask for a change or remove', () => {
    expect(checkReportDecision(form({ outcome: 'change', reason: 'fake', note: why }), open)).toMatchObject({ ok: false, errors: [{ field: 'reason' }] });
    expect(checkReportDecision(form({ outcome: 'change', reason: 'personal_info', note: why }), open)).toMatchObject({ ok: true, value: { reason: 'personal_info' } });
    expect(checkReportDecision(form({ outcome: 'remove', reason: 'fake', note: why }), open)).toMatchObject({ ok: true, value: { reason: 'fake' } });
    // Keeping it up carries no rule, even if one was sent.
    expect(checkReportDecision(form({ outcome: 'keep', reason: 'fake', note: why }), open)).toMatchObject({ ok: true, value: { reason: null } });
  });
  it('asks for a reason both sides can read', () => {
    expect(checkReportDecision(form({ outcome: 'keep', note: 'ok' }), open)).toMatchObject({ ok: false, errors: [{ field: 'note' }] });
    expect(checkReportDecision(form({ outcome: 'keep', note: 'x'.repeat(1001) }), open)).toMatchObject({ ok: false, errors: [{ field: 'note' }] });
    expect(checkReportDecision(form({ outcome: 'nuke', note: why }), open)).toMatchObject({ ok: false, errors: [{ field: 'outcome' }] });
  });
  it('writes a public note that names the rule, never the writer', () => {
    expect(publicNote('fake', 'Saral Sales', '22 Dec 2026')).toBe('A review was removed here on 22 Dec 2026 because the writer didn’t use Saral Sales.');
    expect(publicNote('conflict', 'Saral Sales', '22 Dec 2026')).toContain('works for, or competes with');
  });
  it('limits the reviewer\'s answer and names the request', () => {
    expect(checkAnswer('x'.repeat(1000))).toEqual([]);
    expect(checkAnswer('x'.repeat(1001))[0]?.field).toBe('answer');
    expect(requestRef('0b6f3a4e-1111-4222-8333-9c2d4e5f6a7b')).toBe('Q-5F6A7B');
  });
});

describe('needs the Trust lead keeps (section 26)', () => {
  it('makes an address once, from the first name', () => {
    expect(needSlug('Works with Zoho Books')).toBe('works-with-zoho-books');
    expect(needSlug('  GST-ready quotes!! ')).toBe('gst-ready-quotes');
    expect(needSlug('हिंदी')).toBe('');
  });
  it('keeps names short enough for a badge, and a phrase that ends a title', () => {
    expect(checkNeed({ name: '  Works   with Tally ', phrase: 'teams that use Tally' })).toEqual({ ok: true, value: { name: 'Works with Tally', phrase: 'teams that use Tally' } });
    expect(checkNeed({ name: 'ab', phrase: 'teams' })).toMatchObject({ ok: false, errors: [{ field: 'name' }] });
    expect(checkNeed({ name: 'x'.repeat(33), phrase: 'teams' })).toMatchObject({ ok: false, errors: [{ field: 'name' }] });
    expect(checkNeed({ name: 'हिंदी में', phrase: 'teams' })).toMatchObject({ ok: false, errors: [{ field: 'name', message: 'Use letters or numbers.' }] });
    expect(checkNeed({ name: 'Works with Tally', phrase: 'x'.repeat(49) })).toMatchObject({ ok: false, errors: [{ field: 'phrase' }] });
  });
});

describe('details a business keeps (screen 20)', () => {
  const NOW = new Date('2026-12-21T06:00:00Z');
  const base: DetailsInput = {
    tagline: 'CRM for sales teams on WhatsApp.',
    plans: [{ name: 'Growth', price: '12', unit: 'per user / month', bestFor: 'Small teams', trial: '14' }],
    features: 'Lead tracking',
    integrations: '',
    founded: '',
    team: '',
    languages: '',
    support: '',
    colour: 'teal',
  };
  const fields = (f: Partial<DetailsInput>) => {
    const r = checkListingDetails({ ...base, ...f }, NOW);
    return r.ok ? [] : r.errors.map((e) => e.field);
  };

  it('reads prices as dollars and keeps cents exact', () => {
    expect([priceCents(''), priceCents('0'), priceCents('12'), priceCents('12.5'), priceCents('$1,299.99'), priceCents(' 9.05 ')]).toEqual([null, 0, 1200, 1250, 129999, 905]);
    for (const bad of ['12,5x', '-3', '1.234', '1e3', '12.', '1234567']) expect(priceCents(bad), bad).toBeUndefined();
  });

  it('skips blank plan rows and dedupes list items, keeping the first spelling', () => {
    const r = checkListingDetails({ ...base, plans: [...base.plans, { name: ' ', price: '', unit: '', bestFor: '', trial: '' }], features: 'WhatsApp\n\n whatsapp \nTally', languages: 'English, hindi,Hindi' }, NOW);
    expect(r).toMatchObject({ ok: true, value: { plans: [{ name: 'Growth', priceCents: 1200, trialDays: 14 }], features: ['WhatsApp', 'Tally'], languages: ['English', 'hindi'] } });
  });

  it('says which field breaks which rule', () => {
    expect(fields({})).toEqual([]);
    expect(fields({ tagline: 'Too short' })).toEqual(['tagline']);
    expect(fields({ plans: [{ name: '', price: 'abc', unit: '', bestFor: '', trial: '0' }] })).toEqual(['plan-0-name', 'plan-0-price', 'plan-0-trial']);
    expect(fields({ plans: Array.from({ length: 7 }, () => base.plans[0]!) })).toEqual(['plans']);
    expect(fields({ features: Array.from({ length: 13 }, (_, i) => `Feature ${i}`).join('\n') })).toEqual(['features']);
    expect(fields({ founded: '1899' })).toEqual(['founded']);
    expect(fields({ founded: '2027' })).toEqual(['founded']);
    expect(fields({ team: '7 people' })).toEqual(['team']);
    expect(fields({ colour: 'gold' })).toEqual(['colour']);
  });

  it('keeps contact details off the page, but lets a tool be called Monday.com', () => {
    expect(fields({ tagline: 'Call us on +91 98765 43210 today' })).toEqual(['tagline']);
    expect(fields({ plans: [{ ...base.plans[0]!, bestFor: 'Write to sales@patang.example' }] })).toEqual(['plan-0-best']);
    expect(fields({ features: 'Lead tracking\nDemo at www.patang.example' })).toEqual(['features']);
    expect(fields({ support: 'https://patang.example/help' })).toEqual(['support']);
    expect(fields({ integrations: 'Monday.com\nZoho.in', features: 'Syncs with Monday.com' })).toEqual([]);
  });

  it('names what a save changed, ignoring the order jsonb keeps keys in', () => {
    const l = { tagline: 'A', logoColor: 'teal', pricing: { plans: [{ trialDays: 14, bestFor: 'Small teams', unit: 'per user / month', priceCents: 1200, name: 'Growth' }] }, attributes: { features: ['Lead tracking'], headOffice: 'India' } };
    const before = detailsOf(l);
    expect(changedParts(before, { ...before })).toEqual([]);
    expect(changedParts(before, { ...before, plans: [{ name: 'Growth', priceCents: 1200, unit: 'per user / month', bestFor: 'Small teams', trialDays: 14 }] })).toEqual([]);
    expect(changedParts(before, { ...before, tagline: 'B', teamSize: '1-10', logoColor: 'pink' })).toEqual(['description', 'company facts', 'logo colour']);
  });
});

describe('tally (section 52)', () => {
  const fact = (rating: number, setup: number, recommendScore: number, thumb?: boolean) => ({
    rating,
    parts: { setup, value: 4 },
    needAnswers: {},
    featureThumbs: (thumb === undefined ? {} : { 'WhatsApp inbox': thumb }) as Record<string, boolean>,
    recommendScore,
    source: 'organic',
    verificationLevel: 1,
  });
  it('counts each review once and leaves “Didn’t use it” out of a part, never as zero', () => {
    const t = tally([fact(5, 4, 10, true), fact(3, 0, 6, false), fact(4, 2, 9)]);
    expect(t).toMatchObject({ reviewCount: 3, ratingSum: 12, starCounts: [0, 0, 1, 1, 1], promoters: 2, verifiedCount: 0 });
    expect(t.parts.setup).toEqual({ sum: 6, count: 2 });
    expect(t.parts.value).toEqual({ sum: 12, count: 3 });
    expect(t.features['WhatsApp inbox']).toEqual({ yes: 1, total: 2 });
    expect(t.sources.organic).toEqual({ sum: 12, count: 3 });
  });
});

describe('checkCategory (Z08)', () => {
  it('keeps acronyms in titles and makes the rest read like a phrase', async () => {
    const { titleWords } = await import('../../src/modules/catalog/domain');
    expect(titleWords('CRM software')).toBe('CRM software');
    expect(titleWords('HR and payroll software')).toBe('HR and payroll software');
    expect(titleWords('Fleet software')).toBe('fleet software');
  });
  it('checks the address only when adding, and refuses contact details', async () => {
    const { checkCategory } = await import('../../src/modules/catalog/domain');
    const description = 'Tools to track vehicles, drivers and fuel.';
    expect(checkCategory({ name: 'Fleet software', slug: 'Fleet!', listName: '', description }, false)).toMatchObject({ ok: true });
    const r = checkCategory({ name: 'Fleet software', slug: 'Fleet!', listName: '', description: 'Call 9876543210 for the best fleet tools.' }, true);
    expect(r.ok ? [] : r.errors.map((e) => e.field)).toEqual(['slug', 'description']);
  });
});
