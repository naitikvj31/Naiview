/**
 * Every NaiView email, by its inventory id (blueprint section 91). A template turns typed values into an EmailSpec;
 * layout.ts turns the spec into HTML and plain text.
 *
 * Each template carries fictional sample values. The canvas designs (scripts/email-designs.ts) and the tests render
 * the samples, so what the canvas shows is exactly what the code sends.
 *
 * Links: values ending in "Path" are site paths ("/account"); the template adds the site address, so an email can
 * only ever link to NaiView itself.
 *
 * How the words are written: say what happened first, then what the reader can do, then by when. Short sentences,
 * plain words, real numbers. No bold for emphasis, no "Note:" labels, no filler such as "thank you for your patience".
 * C06 and C07 keep the exact text of blueprint section 26.
 */
import type { Block, EmailContext, EmailSpec } from './layout';

type EmailStatus = 'Live' | 'Now' | 'Desk' | 'Later';

export const GROUPS = {
  A: 'Sign-in and security',
  B: 'Account and privacy',
  C: 'Your reviews',
  D: 'Reports',
  F: 'Business account, claim and team',
  G: 'Business reviews and reputation',
  K: 'NaiView team',
} as const;

interface EmailTemplate<V> {
  id: string;
  name: string;
  group: keyof typeof GROUPS;
  status: EmailStatus;
  /** Who gets it. */
  to: string;
  /** What sends it. */
  when: string;
  sample: V;
  build(values: V, ctx: EmailContext): EmailSpec;
}

const define = <V>(t: EmailTemplate<V>): EmailTemplate<V> => t;

/** A NaiView link from a site path. Anything that isn't a plain path is refused, so values can't point elsewhere. */
function at(base: string, path: string): string {
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/?#=&%]*$/.test(path)) throw new Error(`Email link must be a site path, got "${path}"`);
  return `${base}${path}`;
}

/** Markup the template itself writes, such as a link. Values a person typed never become one. */
class Markup {
  constructor(readonly text: string) {}
}
const link = (label: string, url: string) => new Markup(`[${label}](${url})`);
const lit = (v: string) => v.replace(/[\\*[\]()]/g, (c) => `\\${c}`);

/** Paragraph text: every interpolated value is shown as typed, so a name like "[Win](https://…)" stays plain text. */
function md(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((out, s, i) => {
    if (i >= values.length) return out + s;
    const v = values[i];
    return out + s + (v instanceof Markup ? v.text : lit(String(v)));
  }, '');
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sign = (...parts: string[]): Block => ({ kind: 'sign', text: ['NaiView Trust team', ...parts].join(' · ') });
const hi = (name: string): Block => ({ kind: 'p', text: md`Hi ${name},` });
const appeal = (ctx: EmailContext, path: string, days5 = true): Block => ({
  kind: 'p',
  text: md`If you think we got this wrong, you can appeal once within 30 days: ${link('Appeal this decision', at(ctx.siteUrl, path))}. A different person will look at it${days5 ? ' and reply within 5 working days' : ''}.`,
});
const guidelines = (ctx: EmailContext) => link('review guidelines', at(ctx.siteUrl, '/trust/guidelines'));

// ─── A. Sign-in and security ─────────────────────────────────────────────────────────────────────────────────────────

const codeBlocks = (code: string, h: string, lead: string): Block[] => [
  { kind: 'h', text: h },
  { kind: 'p', text: lead },
  { kind: 'code', code },
  { kind: 'notice', tone: 'info', text: 'We’ll never call, message or email you to ask for this code. If anyone asks, it isn’t NaiView.' },
  { kind: 'small', text: 'Didn’t try to sign in? You can ignore this email. Nobody gets in without the code.' },
];

const A01 = define({
  id: 'A01',
  name: 'Sign-in code',
  group: 'A',
  status: 'Live',
  to: 'The address typed',
  when: 'Someone asks for a code',
  sample: { code: '482913' },
  build: (v) => ({
    id: 'A01',
    stream: 'security',
    subject: `${v.code} is your NaiView code`,
    preheader: 'Use it within 10 minutes.',
    blocks: codeBlocks(v.code, 'Your sign-in code', 'Type this code on the sign-in page. It expires in 10 minutes.'),
  }),
});

const A01hi = define({
  id: 'A01',
  name: 'Sign-in code, Hindi',
  group: 'A',
  status: 'Live',
  to: 'The address typed',
  when: 'Someone asks for a code and reads NaiView in Hindi',
  sample: { code: '482913' },
  build: (v) => ({
    id: 'A01',
    stream: 'security',
    lang: 'hi',
    subject: `${v.code} आपका NaiView कोड है`,
    preheader: '10 मिनट के अंदर इस्तेमाल करें।',
    blocks: [
      { kind: 'h', text: 'आपका साइन-इन कोड' },
      { kind: 'p', text: 'साइन-इन पेज पर यह कोड डालें। यह 10 मिनट में खत्म हो जाएगा।' },
      { kind: 'code', code: v.code },
      { kind: 'notice', tone: 'info', text: 'हम कभी फ़ोन, मैसेज या ईमेल पर यह कोड नहीं माँगते। कोई माँगे, तो समझिए वह NaiView नहीं है।' },
      { kind: 'small', text: 'आपने साइन इन करने की कोशिश नहीं की? तो इस ईमेल को अनदेखा कर दें। कोड के बिना कोई अंदर नहीं आ सकता।' },
    ],
  }),
});

const A02 = define({
  id: 'A02',
  name: 'New sign-in',
  group: 'A',
  status: 'Now',
  to: 'Account holder',
  when: 'A device or country not seen before signs in',
  sample: { firstName: 'Meera', when: '21 Dec 2026, 9:42 am IST', device: 'Chrome on Windows', place: 'Pune, India (approximate)', securePath: '/account/secure', confirmPath: '/account/this-was-me' },
  build: (v, ctx) => ({
    id: 'A02',
    stream: 'security',
    subject: 'New sign-in to your NaiView account',
    preheader: `${v.device}, ${v.place}. Was this you?`,
    blocks: [
      { kind: 'h', text: 'Was this you?' },
      { kind: 'p', text: md`Hi ${v.firstName}, your NaiView account was just used on a device we haven’t seen before.` },
      { kind: 'facts', rows: [['When', v.when], ['Device', v.device], ['Place', v.place]] },
      { kind: 'p', text: 'If it was you, there’s nothing to do.' },
      { kind: 'p', text: 'If it wasn’t, secure your account now. We’ll sign out every device, this one included, and you can sign back in with a new code.' },
      { kind: 'button', label: 'Secure my account', href: at(ctx.siteUrl, v.securePath) },
      { kind: 'button2', label: 'Yes, this was me', href: at(ctx.siteUrl, v.confirmPath) },
    ],
  }),
});

const A20 = define({
  id: 'A20',
  name: 'Signed out everywhere',
  group: 'A',
  status: 'Now',
  to: 'Account holder',
  when: '“Sign out everywhere else” is used',
  sample: { firstName: 'Meera', when: '21 Dec 2026', count: 3, device: 'Safari on iPhone' },
  build: (v, ctx) => ({
    id: 'A20',
    stream: 'security',
    subject: 'You signed out of NaiView on your other devices',
    preheader: `${plural(v.count, 'other sign-in')} ended. You’re still signed in on ${v.device}.`,
    blocks: [
      { kind: 'h', text: 'Signed out on your other devices' },
      { kind: 'p', text: md`Hi ${v.firstName}, on ${v.when} you chose “Sign out everywhere else”. We ended ${plural(v.count, 'other sign-in')}. You’re still signed in on ${v.device}.` },
      { kind: 'notice', tone: 'warn', text: 'Wasn’t you? Change your email password first, because that’s where your NaiView codes arrive. Then sign in and check your devices.' },
      { kind: 'button', label: 'Check your devices', href: at(ctx.siteUrl, '/account') },
    ],
  }),
});

// ─── B. Account and privacy ──────────────────────────────────────────────────────────────────────────────────────────

const B01 = define({
  id: 'B01',
  name: 'Welcome to NaiView',
  group: 'B',
  status: 'Now',
  to: 'New member',
  when: 'The profile is finished after the first sign-in',
  sample: { firstName: 'Aarav' },
  build: (v, ctx) => ({
    id: 'B01',
    stream: 'account',
    subject: `Welcome to NaiView, ${v.firstName}`,
    preheader: 'Reviews of business software, checked before they go live.',
    blocks: [
      { kind: 'h', text: `Welcome, ${v.firstName}` },
      { kind: 'p', text: 'Your profile is set up. NaiView has reviews of business software written by the people who use it. We check each review before it goes live, and no company can pay to change its rating.' },
      { kind: 'p', text: md`Most people start by ${link('browsing a category', at(ctx.siteUrl, '/categories'))} to compare tools side by side. If you use a tool at work, a review of it helps the next person choosing.` },
      { kind: 'button', label: 'Write a review', href: at(ctx.siteUrl, '/write-a-review') },
      { kind: 'small', text: md`You choose which emails we send. Change them any time in ${link('your account', at(ctx.siteUrl, '/account#emails'))}.` },
      { kind: 'sign', text: 'The NaiView team' },
    ],
  }),
});

const B13 = define({
  id: 'B13',
  name: 'Account suspended',
  group: 'B',
  status: 'Desk',
  to: 'Account holder',
  when: 'A Trust desk decision; one appeal within 30 days',
  sample: { firstName: 'Rohan', until: '20 Jan 2027', reasonText: 'reviews from your account were copied from other people’s reviews.', appealPath: '/appeals/new?d=D-7Q4M', decisionId: 'D-7Q4M' },
  build: (v, ctx) => ({
    id: 'B13',
    stream: 'trust',
    subject: `Your NaiView account is suspended until ${v.until}`,
    preheader: 'You can appeal once within 30 days.',
    blocks: [
      { kind: 'h', text: 'Your account is suspended' },
      hi(v.firstName),
      { kind: 'p', text: md`We’ve suspended your account until ${v.until} because ${v.reasonText}` },
      { kind: 'p', text: 'Until then you can sign in and read, but you can’t write reviews, replies or reports.' },
      appeal(ctx, v.appealPath),
      sign(`Decision ${v.decisionId}`),
    ],
  }),
});

const B14 = define({
  id: 'B14',
  name: 'Account banned',
  group: 'B',
  status: 'Desk',
  to: 'Account holder',
  when: 'Two staff decide; one appeal to the Trust lead',
  sample: { firstName: 'Rohan', reasonText: 'your account was part of a group posting fake reviews.', appealPath: '/appeals/new?d=D-9X2C', decisionId: 'D-9X2C' },
  build: (v, ctx) => ({
    id: 'B14',
    stream: 'trust',
    subject: 'Your NaiView account is banned',
    preheader: 'You can appeal once to our Trust lead within 30 days.',
    blocks: [
      { kind: 'h', text: 'Your account is banned' },
      hi(v.firstName),
      { kind: 'p', text: md`Two people on our Trust team looked at your account and decided to ban it, because ${v.reasonText}` },
      { kind: 'p', text: 'You won’t be able to sign in or post on NaiView again.' },
      { kind: 'p', text: md`If you think we’re wrong, you can appeal once within 30 days: ${link('Appeal to the Trust lead', at(ctx.siteUrl, v.appealPath))}. Someone who wasn’t part of this decision will reply within 5 working days.` },
      sign(`Decision ${v.decisionId}`),
    ],
  }),
});

const B15 = define({
  id: 'B15',
  name: 'Account restored',
  group: 'B',
  status: 'Desk',
  to: 'Account holder',
  when: 'A suspension ends or an appeal succeeds',
  sample: { firstName: 'Rohan', why: 'appeal' as 'appeal' | 'ended' },
  build: (v, ctx) => ({
    id: 'B15',
    stream: 'trust',
    subject: 'Your NaiView account is active again',
    preheader: 'You can write reviews again.',
    blocks: [
      { kind: 'h', text: 'Your account is active again' },
      hi(v.firstName),
      {
        kind: 'p',
        text: v.why === 'appeal' ? 'We looked at your appeal and agree with you. Your account is fully restored.' : 'Your suspension is over and your account is fully restored.',
      },
      { kind: 'p', text: md`You can write reviews, replies and reports again. The ${guidelines(ctx)} are the same for everyone.` },
      { kind: 'button', label: 'Sign in', href: at(ctx.siteUrl, '/signin') },
      sign(),
    ],
  }),
});

// ─── C. Your reviews ─────────────────────────────────────────────────────────────────────────────────────────────────

const C01 = define({
  id: 'C01',
  name: 'Review received',
  group: 'C',
  status: 'Now',
  to: 'Reviewer',
  when: 'A review is sent',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    id: 'C01',
    stream: 'trust',
    subject: `We’ve got your review of ${v.product}`,
    preheader: 'We check every review before it goes live. Most take less than a day.',
    blocks: [
      { kind: 'h', text: 'Your review is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, thanks for reviewing ${v.product}. Before it goes live we check that it comes from a real user and follows our ${guidelines(ctx)}.` },
      { kind: 'facts', rows: [['Review', v.reviewId], ['Status', 'Being checked'], ['Usually takes', 'Less than 24 hours']] },
      { kind: 'p', text: 'We’ll email you when it’s live, or if we need anything from you.' },
      { kind: 'button', label: 'See your reviews', href: at(ctx.siteUrl, '/account/reviews') },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C02 = define({
  id: 'C02',
  name: 'Review published',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'A review goes live',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K', proofLabel: 'Verified · invoice', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K' },
  build: (v, ctx) => ({
    id: 'C02',
    stream: 'trust',
    subject: `Your review of ${v.product} is live`,
    preheader: 'Other buyers can read it now.',
    blocks: [
      { kind: 'h', text: 'Your review is live' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} passed our checks. It’s now on NaiView for other buyers to read.` },
      { kind: 'facts', rows: [['Shown as', v.proofLabel], ['Review', v.reviewId]] },
      { kind: 'button', label: 'See it on NaiView', href: at(ctx.siteUrl, v.reviewPath) },
      { kind: 'small', text: 'If the company replies, the reply appears under your review. They can’t edit or hide what you wrote.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C03 = define({
  id: 'C03',
  name: 'Needs more proof',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'A moderator asks for proof; 14 days to answer',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', due: '4 Jan 2027', proofPath: '/account/reviews/R-8F2K/proof', reviewId: 'R-8F2K', decisionId: 'D-2H7P' },
  build: (v, ctx) => ({
    id: 'C03',
    stream: 'trust',
    subject: `Can you show us you use ${v.product}?`,
    preheader: `Add proof by ${v.due} and we’ll publish your review.`,
    blocks: [
      { kind: 'h', text: 'One more step before we publish' },
      hi(v.firstName),
      { kind: 'p', text: md`We need to confirm you use ${v.product} before your review goes live. Until then it’s saved, but hidden.` },
      { kind: 'p', text: 'Any one of these is enough:' },
      { kind: 'list', items: ['An invoice or bill (we blur amounts and personal details)', 'An order number', 'An email address at the company that uses it', 'A screenshot of you signed in to it'] },
      { kind: 'facts', rows: [['Add proof by', v.due]] },
      { kind: 'button', label: 'Add proof', href: at(ctx.siteUrl, v.proofPath) },
      { kind: 'small', text: 'We delete proof files 30 days after checking them and keep only the result.' },
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C04 = define({
  id: 'C04',
  name: 'Proof reminder (proposed)',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: '3 days before the 14 days end',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', due: '4 Jan 2027', proofPath: '/account/reviews/R-8F2K/proof', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    id: 'C04',
    stream: 'trust',
    subject: `3 days left to add proof for your ${v.product} review`,
    preheader: `We need it by ${v.due}.`,
    blocks: [
      { kind: 'h', text: '3 days left' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} is still waiting for proof that you use it. If we don’t have it by ${v.due}, we can’t publish the review.` },
      { kind: 'button', label: 'Add proof', href: at(ctx.siteUrl, v.proofPath) },
      { kind: 'small', text: 'Changed your mind? You don’t have to do anything. The review just won’t be published.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C05 = define({
  id: 'C05',
  name: 'Proof time ended',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: '14 days pass with no proof',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', writePath: '/products/ledgerleaf/write', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    id: 'C05',
    stream: 'trust',
    subject: `We couldn’t publish your review of ${v.product}`,
    preheader: 'The 14 days to add proof have passed.',
    blocks: [
      { kind: 'h', text: 'Your review wasn’t published' },
      { kind: 'p', text: md`Hi ${v.firstName}, we asked for proof that you use ${v.product} and didn’t get it within 14 days, so the review wasn’t published.` },
      { kind: 'p', text: 'This doesn’t count against you. If you still use it, you’re welcome to write a new review and add proof when you send it.' },
      { kind: 'button', label: 'Write a new review', href: at(ctx.siteUrl, v.writePath) },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

/** Section 26: the reason text each reason code puts into an email. */
const REASON_TEXT = {
  personal_info: 'it includes a phone number or other contact details.',
  no_proof: 'we could not confirm you used the product.',
  wrong_product: 'it seems to be about a different product or company.',
  off_topic: 'it does not describe your own experience of the product.',
  conflict: 'you work for, or compete with, this business.',
  incentive_hidden: 'you received something for this review and did not say so.',
  fake: 'our checks show it was not written by a real customer.',
  abuse: 'it contains abuse, hate or threats.',
} as const;

const C06 = define({
  id: 'C06',
  name: 'Your review needs one change',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'Rejected with a fixable reason; fix link for 30 days',
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    reasonText: REASON_TEXT.personal_info as string,
    moderatorNote: 'Please take out the sales manager’s mobile number in your third answer.' as string | undefined,
    fixPath: '/account/reviews/R-8F2K/fix',
    appealPath: '/appeals/new?d=D-5K1W',
    reviewId: 'R-8F2K',
    decisionId: 'D-5K1W',
  },
  // Text exactly as blueprint section 26.
  build: (v, ctx) => ({
    id: 'C06',
    stream: 'trust',
    subject: `Your review of ${v.product} needs one change`,
    preheader: 'Change one part and send it again. Your text and proof are saved.',
    blocks: [
      { kind: 'h', text: 'Your review needs one change' },
      hi(v.firstName),
      { kind: 'p', text: md`Thank you for reviewing ${v.product}. We could not publish it yet, because ${v.reasonText}` },
      { kind: 'p', text: '**What you can do:** open your review and change that part. Your other text and your proof are saved.' },
      ...(v.moderatorNote ? [{ kind: 'quote', body: v.moderatorNote, by: 'Note from the moderator' } as Block] : []),
      { kind: 'button', label: 'Fix my review', href: at(ctx.siteUrl, v.fixPath) },
      appeal(ctx, v.appealPath, false),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C07 = define({
  id: 'C07',
  name: 'We could not publish your review',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'Rejected with a final reason',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reasonText: REASON_TEXT.conflict as string, appealPath: '/appeals/new?d=D-6N3R', reviewId: 'R-8F2K', decisionId: 'D-6N3R' },
  // Text exactly as blueprint section 26.
  build: (v, ctx) => ({
    id: 'C07',
    stream: 'trust',
    subject: `We could not publish your review of ${v.product}`,
    preheader: 'You can appeal once within 30 days.',
    blocks: [
      { kind: 'h', text: 'We could not publish your review' },
      hi(v.firstName),
      { kind: 'p', text: md`Thank you for taking the time to review ${v.product}. We cannot publish it, because ${v.reasonText} This follows our ${guidelines(ctx)}, which apply to every review on NaiView.` },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C12 = define({
  id: 'C12',
  name: '{business} replied to your review',
  group: 'C',
  status: 'Now',
  to: 'Reviewer (optional)',
  when: 'A reply is posted',
  sample: {
    firstName: 'Aarav',
    business: 'Brightdesk Labs',
    product: 'LedgerLeaf',
    reply: 'Thanks for the detailed review, Aarav. The GST export bug you mentioned was fixed in this week’s update. If it still gives you trouble, write to support@ledgerleaf.example and we’ll sort it out.',
    reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K',
    stopPath: '/emails/stop/sample-token',
  },
  build: (v, ctx) => ({
    id: 'C12',
    stream: 'account',
    subject: `${v.business} replied to your review`,
    preheader: `Their reply to your review of ${v.product}.`,
    why: 'You’re getting this because we let you know when a company replies to your reviews. One click turns it off.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: `${v.business} replied` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} answered your review of ${v.product}:` },
      { kind: 'quote', body: v.reply, by: v.business },
      { kind: 'button', label: 'Read it on NaiView', href: at(ctx.siteUrl, v.reviewPath) },
      { kind: 'small', text: 'Companies can reply to reviews, but they can’t edit or remove them. They’re also not allowed to offer you anything to change yours.' },
    ],
  }),
});

const C13 = define({
  id: 'C13',
  name: 'Someone asked to remove your review',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'A removal request is filed; 7 days to add proof',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reason: 'Not a real customer', due: '28 Dec 2026', respondPath: '/account/reviews/R-8F2K/respond', reviewId: 'R-8F2K', requestId: 'Q-3T8B' },
  build: (v, ctx) => ({
    id: 'C13',
    stream: 'trust',
    subject: `Someone has asked us to remove your ${v.product} review`,
    preheader: `It stays up while we look. You can add proof until ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'A request to remove your review' },
      hi(v.firstName),
      { kind: 'p', text: md`We’ve had a request to remove your review of ${v.product}. The reason given was “${v.reason}”. We don’t share who asked.` },
      { kind: 'p', text: md`Your review stays up while a senior moderator looks into it. If you’d like to, you can add proof or a note by ${v.due}. You don’t have to.` },
      { kind: 'button', label: 'Add proof or a note', href: at(ctx.siteUrl, v.respondPath) },
      { kind: 'small', text: 'The moderator works outside our sales team and decides within 3 working days. We’ll email you either way.' },
      sign(`Review ${v.reviewId}`, `Request ${v.requestId}`),
    ],
  }),
});

const C14 = define({
  id: 'C14',
  name: 'Your review is hidden while we check',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'Personal data or threats are confirmed',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', part: 'someone’s phone number', reviewId: 'R-8F2K', decisionId: 'D-4C9V' },
  build: (v) => ({
    id: 'C14',
    stream: 'trust',
    subject: `We’ve hidden your ${v.product} review while we check it`,
    preheader: 'A moderator will look at it within 3 working days.',
    blocks: [
      { kind: 'h', text: 'Your review is hidden for now' },
      hi(v.firstName),
      { kind: 'p', text: md`We’ve hidden your review of ${v.product} because it seems to include ${v.part}. We do this straight away when someone’s privacy or safety could be at risk.` },
      { kind: 'p', text: 'A moderator will look at it within 3 working days. If they confirm it, we’ll ask you to edit that part and the review goes back up. If not, it comes back exactly as it was.' },
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C15 = define({
  id: 'C15',
  name: 'Your review stays up',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'A report or removal request is turned down',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K', reviewId: 'R-8F2K', requestId: 'Q-3T8B' },
  build: (v, ctx) => ({
    id: 'C15',
    stream: 'trust',
    subject: `Your ${v.product} review stays up`,
    preheader: 'We looked into a request about it. It follows the guidelines.',
    blocks: [
      { kind: 'h', text: 'Your review stays up' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve looked into a request about your review of ${v.product}. It follows our ${guidelines(ctx)}, so it stays up as you wrote it.` },
      { kind: 'p', text: 'There’s nothing you need to do.' },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      sign(`Review ${v.reviewId}`, `Request ${v.requestId}`),
    ],
  }),
});

const C16 = define({
  id: 'C16',
  name: 'Please change one part',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'A request ends with “edit one part”',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', part: 'the second answer names a staff member and calls them dishonest', due: '4 Jan 2027', editPath: '/account/reviews/R-8F2K/fix', appealPath: '/appeals/new?d=D-8L2F', reviewId: 'R-8F2K', decisionId: 'D-8L2F' },
  build: (v, ctx) => ({
    id: 'C16',
    stream: 'trust',
    subject: `Please edit one part of your ${v.product} review`,
    preheader: `Change it by ${v.due}. The rest of your review stays up.`,
    blocks: [
      { kind: 'h', text: 'Please edit one part of your review' },
      hi(v.firstName),
      { kind: 'p', text: md`After looking into a request about your review of ${v.product}, a senior moderator found one part that breaks our ${guidelines(ctx)}: ${v.part}.` },
      { kind: 'p', text: md`Please change it by ${v.due}. The rest of your review stays up in the meantime. If it isn’t changed by then, we’ll take the review down and leave a public note saying why.` },
      { kind: 'button', label: 'Edit my review', href: at(ctx.siteUrl, v.editPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C17 = define({
  id: 'C17',
  name: 'Your review was moved',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'Moved to the right listing',
  sample: { firstName: 'Aarav', from: 'LedgerLeaf Payroll', to: 'LedgerLeaf', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    id: 'C17',
    stream: 'trust',
    subject: `We moved your review to ${v.to}`,
    preheader: 'Your words, rating and proof are unchanged.',
    blocks: [
      { kind: 'h', text: 'Your review is on the right page now' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review was on the ${v.from} page, but it’s about ${v.to}, so we moved it. Your words, rating and proof are unchanged.` },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      { kind: 'small', text: 'If we’ve got this wrong, reply to this email and tell us.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C18 = define({
  id: 'C18',
  name: 'A label was added',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'A disclosure label is added',
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    label: 'Incentive disclosed',
    meaning: 'It tells readers you got something from the company, such as a gift card, for writing a review. Your text stays exactly as you wrote it.',
    reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K',
    appealPath: '/appeals/new?d=D-1B6S',
    reviewId: 'R-8F2K',
    decisionId: 'D-1B6S',
  },
  build: (v, ctx) => ({
    id: 'C18',
    stream: 'trust',
    subject: `We’ve added a label to your ${v.product} review`,
    preheader: `It now shows “${v.label}”.`,
    blocks: [
      { kind: 'h', text: 'A label on your review' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} now shows the label “${v.label}”.` },
      { kind: 'p', text: lit(v.meaning) },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C19 = define({
  id: 'C19',
  name: 'Your review was removed',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'Taken down after publishing',
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    reasonText: REASON_TEXT.incentive_hidden as string,
    publicNote: 'A review was removed here on 21 Dec 2026 because the writer was given something for it and didn’t say so.',
    appealPath: '/appeals/new?d=D-3M8J',
    reviewId: 'R-8F2K',
    decisionId: 'D-3M8J',
  },
  build: (v, ctx) => ({
    id: 'C19',
    stream: 'trust',
    subject: `We’ve removed your review of ${v.product}`,
    preheader: 'A note on the page says why. You can appeal once.',
    blocks: [
      { kind: 'h', text: 'Your review was removed' },
      hi(v.firstName),
      { kind: 'p', text: md`We’ve removed your review of ${v.product} because ${v.reasonText}` },
      { kind: 'p', text: 'The page now shows this note where your review was:' },
      { kind: 'quote', body: v.publicNote },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C20 = define({
  id: 'C20',
  name: 'Appeal received',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'The reviewer appeals',
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', appealId: 'P-6W4D', due: '30 Dec 2026', reviewId: 'R-8F2K' },
  build: (v) => ({
    id: 'C20',
    stream: 'trust',
    subject: `We’ve got your appeal (${v.appealId})`,
    preheader: `You’ll have an answer by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your appeal is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve received your appeal about your review of ${v.product}.` },
      { kind: 'facts', rows: [['Appeal', v.appealId], ['Decided by', 'Someone who wasn’t involved the first time'], ['Answer by', v.due]] },
      { kind: 'small', text: 'There’s nothing else to send. If we need more from you, we’ll ask.' },
      sign(`Review ${v.reviewId}`, `Appeal ${v.appealId}`),
    ],
  }),
});

const C21 = define({
  id: 'C21',
  name: 'Appeal decided',
  group: 'C',
  status: 'Desk',
  to: 'Reviewer',
  when: 'Upheld, overturned in part, or overturned',
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    outcome: 'overturned' as 'overturned' | 'partly' | 'upheld',
    explanation: 'Your invoice shows your company bought LedgerLeaf in March 2026, so the first decision was wrong. Your review is now published.',
    reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K',
    appealId: 'P-6W4D',
  },
  build: (v, ctx) => {
    const head = { overturned: 'We’ve accepted your appeal', partly: 'We’ve partly accepted your appeal', upheld: 'The first decision stands' }[v.outcome];
    const short = { overturned: 'accepted', partly: 'partly accepted', upheld: 'not accepted' }[v.outcome];
    return {
      id: 'C21',
      stream: 'trust',
      subject: `Your appeal about your ${v.product} review: ${short}`,
      preheader: v.outcome === 'upheld' ? 'This decision is final.' : 'The first decision has changed.',
      blocks: [
        { kind: 'h', text: head },
        hi(v.firstName),
        { kind: 'notice', tone: v.outcome === 'upheld' ? 'warn' : 'ok', text: md`Someone who wasn’t part of the first decision looked at your appeal about ${v.product}.` },
        { kind: 'p', text: lit(v.explanation) },
        ...(v.outcome === 'upheld'
          ? [{ kind: 'small', text: 'This was your one appeal, so this decision is final.' } as Block]
          : [{ kind: 'button', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) } as Block]),
        sign(`Appeal ${v.appealId}`),
      ],
    };
  },
});

// ─── D. Reports ──────────────────────────────────────────────────────────────────────────────────────────────────────

const D01 = define({
  id: 'D01',
  name: 'Report received',
  group: 'D',
  status: 'Now',
  to: 'Reporter',
  when: 'A report is sent',
  sample: { firstName: 'Kavya', product: 'Pipewise CRM', reportId: 'T-5R7N2A', reason: 'It looks fake, or the writer never used this product', due: '24 Dec 2026' },
  build: (v, ctx) => ({
    id: 'D01',
    stream: 'trust',
    subject: `We got your report ${v.reportId}`,
    preheader: `A moderator will decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Thanks for your report' },
      { kind: 'p', text: md`Hi ${v.firstName}, thanks for flagging a review of ${v.product}. A moderator will check it against our ${guidelines(ctx)}.` },
      { kind: 'facts', rows: [['Report', v.reportId], ['Reason', v.reason], ['Decision by', v.due]] },
      { kind: 'small', text: 'We never tell reviewers who reported them. You’ll hear from us once we’ve decided.' },
      sign(`Report ${v.reportId}`),
    ],
  }),
});

const D02 = define({
  id: 'D02',
  name: 'Report decided: we acted',
  group: 'D',
  status: 'Desk',
  to: 'Reporter',
  when: 'The report is upheld',
  sample: { firstName: 'Kavya', product: 'Pipewise CRM', reportId: 'T-5R7N2A', action: 'Removed the review and added a public note saying why' },
  build: (v) => ({
    id: 'D02',
    stream: 'trust',
    subject: `Report ${v.reportId}: we’ve taken action`,
    preheader: 'The review broke our guidelines.',
    blocks: [
      { kind: 'h', text: 'We acted on your report' },
      { kind: 'p', text: md`Hi ${v.firstName}, you were right. The review of ${v.product} you reported broke our guidelines.` },
      { kind: 'facts', rows: [['What we did', v.action], ['Report', v.reportId]] },
      { kind: 'small', text: 'Thanks for taking the time to tell us.' },
      sign(`Report ${v.reportId}`),
    ],
  }),
});

const D03 = define({
  id: 'D03',
  name: 'Report decided: no rule broken',
  group: 'D',
  status: 'Desk',
  to: 'Reporter',
  when: 'The report is dismissed',
  sample: { firstName: 'Kavya', product: 'Pipewise CRM', reportId: 'T-5R7N2A', why: 'The writer sent an invoice from their company, and the review describes what happened to them. A negative review is allowed when it’s honest.' },
  build: (v, ctx) => ({
    id: 'D03',
    stream: 'trust',
    subject: `Report ${v.reportId}: the review stays up`,
    preheader: 'We didn’t find a rule it breaks.',
    blocks: [
      { kind: 'h', text: 'The review stays up' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve looked at the review of ${v.product} you reported and didn’t find a rule it breaks, so it stays up.` },
      { kind: 'p', text: lit(v.why) },
      { kind: 'small', text: md`We take a review down only when it breaks a rule. Being negative isn’t one. ${link('How we check reviews', at(ctx.siteUrl, '/trust/how-we-check'))}` },
      sign(`Report ${v.reportId}`),
    ],
  }),
});

// ─── F. Business account, claim and team ─────────────────────────────────────────────────────────────────────────────

const F01 = define({
  id: 'F01',
  name: 'Your work email code',
  group: 'F',
  status: 'Now',
  to: 'The work address',
  when: 'Signing in for a business; proves the work address',
  sample: { code: '730156' },
  build: (v) => ({
    id: 'F01',
    stream: 'security',
    subject: `${v.code} is your NaiView business code`,
    preheader: 'Use it within 10 minutes to confirm your work email.',
    blocks: codeBlocks(v.code, 'Confirm your work email', 'Type this code on the sign-in page to confirm this is your work address. It expires in 10 minutes.'),
  }),
});

const F02 = define({
  id: 'F02',
  name: 'Your page is claimed',
  group: 'F',
  status: 'Now',
  to: 'The new owner',
  when: 'A claim succeeds',
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', business: 'Brightdesk Labs', listingPath: '/business/listings/ledgerleaf' },
  build: (v, ctx) => ({
    id: 'F02',
    stream: 'business',
    subject: `You manage ${v.product} on NaiView now`,
    preheader: 'Here’s where to start.',
    blocks: [
      { kind: 'h', text: `${v.product} is yours to manage` },
      { kind: 'p', text: md`Hi ${v.firstName}, you’re now the owner of the ${v.product} page for ${v.business}. Where to start:` },
      {
        kind: 'steps',
        items: ['Open your page and check what buyers see.', 'Reply to recent reviews, the critical ones too.', 'Add links to your pricing and sign-up pages, so buyers land in the right place.'],
      },
      { kind: 'button', label: 'Go to your business page', href: at(ctx.siteUrl, v.listingPath) },
      { kind: 'small', text: 'You’re on the Free plan. Paid plans add tools and support. They never change a rating or hide a review.' },
      { kind: 'sign', text: 'The NaiView team' },
    ],
  }),
});

// ─── G. Business reviews and reputation ──────────────────────────────────────────────────────────────────────────────

const G01 = define({
  id: 'G01',
  name: 'New review of {product}',
  group: 'G',
  status: 'Desk',
  to: 'Owner, admins, opted-in teammates',
  when: 'A review of the listing goes live',
  sample: {
    product: 'LedgerLeaf',
    stars: 4,
    title: 'Quick GST filing, clunky Excel export',
    excerpt: 'We moved our 12-person finance team to LedgerLeaf in March. GST returns take half the time now. Exporting reports to Excel still needs manual clean-up.',
    by: 'Aarav S. · Finance lead · 11–50 employees · Verified · invoice',
    replyPath: '/business/listings/ledgerleaf/reviews/R-8F2K/reply',
    stopPath: '/emails/stop/sample-token',
  },
  build: (v, ctx) => ({
    id: 'G01',
    stream: 'business',
    subject: `New ${v.stars}-star review of ${v.product}`,
    preheader: `“${v.title}”`,
    why: 'You’re getting this because you asked to hear about new reviews of your products. One click turns it off.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: `A new review of ${v.product}` },
      { kind: 'quote', stars: v.stars, title: v.title, body: v.excerpt, by: v.by },
      { kind: 'button', label: 'Reply to this review', href: at(ctx.siteUrl, v.replyPath) },
      { kind: 'small', text: 'You can reply to any review. You can’t edit or hide one, whatever its rating.' },
    ],
  }),
});

const G04 = define({
  id: 'G04',
  name: 'Removal request received',
  group: 'G',
  status: 'Desk',
  to: 'The requester',
  when: 'The business files one',
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', requestId: 'Q-3T8B', reason: 'Not a real customer', due: '2 Jan 2027' },
  build: (v) => ({
    id: 'G04',
    stream: 'trust',
    subject: `We’ve received removal request ${v.requestId}`,
    preheader: `A senior moderator will decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your removal request is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve received your request to remove a review of ${v.product}.` },
      { kind: 'facts', rows: [['Request', v.requestId], ['Reason', v.reason], ['Decision by', v.due]] },
      { kind: 'p', text: 'Next we’ll let the reviewer know, without saying who asked. They have 7 days to respond. The review stays up meanwhile, unless it contains personal information, which we hide straight away.' },
      { kind: 'small', text: 'A senior moderator outside our sales team makes the call. Your plan has no effect on it.' },
      sign(`Request ${v.requestId}`),
    ],
  }),
});

const G05 = define({
  id: 'G05',
  name: 'Waiting for the reviewer',
  group: 'G',
  status: 'Desk',
  to: 'The requester',
  when: 'The reviewer has 7 days to answer',
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', requestId: 'Q-3T8B', due: '28 Dec 2026' },
  build: (v) => ({
    id: 'G05',
    stream: 'trust',
    subject: `Request ${v.requestId}: waiting for the reviewer`,
    preheader: `They can respond until ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Waiting to hear from the reviewer' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve told the reviewer about your request to remove their review of ${v.product}. We didn’t say who asked. They have until ${v.due} to send proof or a note.` },
      { kind: 'p', text: 'After that, a senior moderator decides, usually within 3 working days, and we’ll email you the result.' },
      sign(`Request ${v.requestId}`),
    ],
  }),
});

const G06 = define({
  id: 'G06',
  name: 'Removal request decided',
  group: 'G',
  status: 'Desk',
  to: 'The requester',
  when: 'The request is decided',
  sample: {
    firstName: 'Nikhil',
    product: 'LedgerLeaf',
    requestId: 'Q-3T8B',
    outcome: 'kept' as 'removed' | 'kept' | 'edit',
    reasons: 'The reviewer sent an invoice from their company dated March 2026, so they are a real customer, and the review describes their own experience.',
  },
  build: (v) => {
    const head = { removed: 'The review has been removed', kept: 'The review stays up', edit: 'The reviewer has to change one part' }[v.outcome];
    return {
      id: 'G06',
      stream: 'trust',
      subject: `Request ${v.requestId}: ${head.charAt(0).toLowerCase()}${head.slice(1)}`,
      preheader: 'A senior moderator has decided on your removal request.',
      blocks: [
        { kind: 'h', text: head },
        { kind: 'p', text: md`Hi ${v.firstName}, a senior moderator has decided on your request about a review of ${v.product}.` },
        { kind: 'notice', tone: v.outcome === 'kept' ? 'info' : 'ok', text: lit(v.reasons) },
        {
          kind: 'small',
          text:
            v.outcome === 'removed'
              ? 'A public note on the page says why it was removed.'
              : 'If you find new proof, you can file a new request. When more than 5 requests are turned down in 30 days, new ones pause for 30 days.',
        },
        sign(`Request ${v.requestId}`),
      ],
    };
  },
});

const G07 = define({
  id: 'G07',
  name: 'Removal requests paused',
  group: 'G',
  status: 'Desk',
  to: 'Owner',
  when: 'More than 5 turned down in 30 days',
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', count: 6, until: '20 Jan 2027' },
  build: (v) => ({
    id: 'G07',
    stream: 'trust',
    subject: 'Your removal requests are paused for 30 days',
    preheader: `You can file new ones from ${v.until}.`,
    blocks: [
      { kind: 'h', text: 'Removal requests are paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, we turned down ${v.count} removal requests from ${v.business} in the last 30 days. When more than 5 are turned down in that time, new requests pause for 30 days.` },
      { kind: 'facts', rows: [['You can file again on', v.until]] },
      { kind: 'p', text: 'You can still reply to any review. If you disagree with one, a reply is often the better answer anyway.' },
      { kind: 'small', text: 'Court orders and legal notices aren’t affected. Send those to grievance@naiview.com.' },
      sign(),
    ],
  }),
});

const sanction = (id: string, name: string, when: string) => ({ id, name, group: 'G' as const, status: 'Desk' as const, to: 'Owner', when });

const G14 = define({
  ...sanction('G14', 'Warning', 'The first step of the sanction ladder'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'your December review invites went only to customers who rated you 4 or 5 in your own survey', appealPath: '/appeals/new?c=S-2A9K', caseId: 'S-2A9K' },
  build: (v, ctx) => ({
    id: 'G14',
    stream: 'trust',
    subject: `A warning for ${v.business}`,
    preheader: 'Nothing on your page has changed. Please read this.',
    blocks: [
      { kind: 'h', text: 'A warning about how you collect reviews' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. That’s review gating, and our ${guidelines(ctx)} don’t allow it.` },
      { kind: 'notice', tone: 'warn', text: 'This is a warning only, and nothing on your page has changed. If it happens again, we’ll remove the reviews involved.' },
      { kind: 'p', text: 'To fix it, invite all your customers, happy or not. Invites sent through NaiView always go to the whole list you upload.' },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G15 = define({
  ...sanction('G15', 'Strike', 'The incentive policy is broken'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'customers were offered a $10 gift card for a 5-star review', removed: 9, appealPath: '/appeals/new?c=S-4F1Z', caseId: 'S-4F1Z' },
  build: (v, ctx) => ({
    id: 'G15',
    stream: 'trust',
    subject: `A strike for ${v.business}: rewards for reviews`,
    preheader: `We’ve removed the ${v.removed} reviews involved.`,
    blocks: [
      { kind: 'h', text: 'A strike for offering rewards for reviews' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. Our rules don’t allow offering anything in return for a review, least of all for a good one.` },
      { kind: 'facts', rows: [['What we did', `Removed the ${v.removed} reviews involved, each with a public note`], ['Case', v.caseId]] },
      { kind: 'notice', tone: 'bad', text: 'If it happens again, your awards and badges will be suspended for 12 months.' },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G16 = define({
  ...sanction('G16', 'Invites paused for 30 days', 'A fraud ring helped the business'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', until: '20 Jan 2027', appealPath: '/appeals/new?c=S-7H3Q', caseId: 'S-7H3Q' },
  build: (v, ctx) => ({
    id: 'G16',
    stream: 'trust',
    subject: `Review invites for ${v.business} are paused until ${v.until}`,
    preheader: 'Your page and its reviews stay up.',
    blocks: [
      { kind: 'h', text: 'Your review invites are paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, our checks linked a group of fake accounts to reviews of ${v.business}. To protect buyers, we’ve paused your review invites until ${v.until}.` },
      { kind: 'p', text: 'Your page and its published reviews stay up, and you can still reply to reviews.' },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G17 = define({
  ...sanction('G17', 'Review collection closed for a year', 'A second fraud case'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', until: '21 Dec 2027', appealPath: '/appeals/new?c=S-9P5L', caseId: 'S-9P5L' },
  build: (v, ctx) => ({
    id: 'G17',
    stream: 'trust',
    subject: `Review collection for ${v.business} is closed until ${v.until}`,
    preheader: 'Customers can still review you on their own.',
    blocks: [
      { kind: 'h', text: 'Review collection is closed for 12 months' },
      { kind: 'p', text: md`Hi ${v.firstName}, this is the second fraud case linked to ${v.business}, so we’ve closed review collection until ${v.until}. That means:` },
      { kind: 'list', items: ['Invites, review links and QR codes stop working.', 'Customers can still find your page and review you on their own.', 'Published reviews stay up, and you can still reply.'] },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G18 = define({
  ...sanction('G18', 'Consumer alert on your page', 'A 90-day public banner'),
  sample: {
    firstName: 'Nikhil',
    business: 'Brightdesk Labs',
    until: '21 Mar 2027',
    alert: 'Consumer alert: we found fake reviews linked to this company and removed them. Read its reviews with care.',
    appealPath: '/appeals/new?c=S-1D8X',
    caseId: 'S-1D8X',
  },
  build: (v, ctx) => ({
    id: 'G18',
    stream: 'trust',
    subject: 'A consumer alert is now on your NaiView page',
    preheader: `It stays until ${v.until}.`,
    blocks: [
      { kind: 'h', text: 'A consumer alert is on your page' },
      { kind: 'p', text: md`Hi ${v.firstName}, because of repeated review fraud, the ${v.business} page will show this alert until ${v.until}:` },
      { kind: 'quote', body: v.alert },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G19 = define({
  ...sanction('G19', 'Listing suspended', 'A sanction or legal hold'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', reason: 'reviews of it were bought for the third time this year', appealPath: '/appeals/new?c=S-6V2N', caseId: 'S-6V2N' },
  build: (v, ctx) => ({
    id: 'G19',
    stream: 'trust',
    subject: `We’ve suspended the ${v.product} page`,
    preheader: 'The page stays public with a notice. Paid tools stop.',
    blocks: [
      { kind: 'h', text: 'Your page is suspended' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve suspended the ${v.product} page because ${v.reason}. While it’s suspended:` },
      { kind: 'list', items: ['The page stays public, with a notice saying it’s suspended.', 'Published reviews stay up.', 'Paid tools and review collection stop.'] },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

// ─── K. NaiView team ─────────────────────────────────────────────────────────────────────────────────────────────────

const team = (id: string, name: string, to: string, when: string) => ({ id, name, group: 'K' as const, status: 'Desk' as const, to, when });

const K01 = define({
  ...team('K01', 'Join the NaiView team', 'New staff member', 'A staff invite'),
  sample: { firstName: 'Ananya', inviter: 'Ishaan Rao', role: 'Moderator', expires: '24 Dec 2026, 6:00 pm IST', acceptPath: '/staff/join/K7W2' },
  build: (v, ctx) => ({
    id: 'K01',
    stream: 'team',
    subject: `${v.inviter} invited you to join the NaiView team`,
    preheader: `You’ll join as ${v.role}. The invite expires ${v.expires}.`,
    blocks: [
      { kind: 'h', text: 'You’re invited to the NaiView team' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.inviter} has invited you to join NaiView as ${v.role}. To get set up:` },
      { kind: 'steps', items: ['Sign in with your NaiView Google Workspace account.', 'Add two passkeys, one on this device and one as a backup.', 'Finish the training for your role before your first shift.'] },
      { kind: 'button', label: 'Accept the invite', href: at(ctx.adminUrl, v.acceptPath) },
      { kind: 'facts', rows: [['Invite expires', v.expires]] },
      { kind: 'small', text: 'Staff accounts don’t use passwords. If you weren’t expecting this, don’t open the link. Tell security@naiview.com instead.' },
    ],
  }),
});

const K02 = define({
  ...team('K02', 'Add a second passkey', 'Staff member', 'The person has only one passkey'),
  sample: { firstName: 'Ananya', path: '/staff/passkeys' },
  build: (v, ctx) => ({
    id: 'K02',
    stream: 'team',
    subject: 'Please add a backup passkey',
    preheader: 'With only one, losing your device locks you out.',
    blocks: [
      { kind: 'h', text: 'Add a backup passkey' },
      { kind: 'p', text: md`Hi ${v.firstName}, your staff account has only one passkey. If you lose that device, you’ll be locked out until your lead approves a new one.` },
      { kind: 'button', label: 'Add a passkey', href: at(ctx.adminUrl, v.path) },
      { kind: 'small', text: 'A phone, a laptop or a security key all work. It takes about a minute.' },
    ],
  }),
});

const K03 = define({
  ...team('K03', 'Approve a new device', 'Their lead', 'A staff member signs in from a new device'),
  sample: { leadName: 'Ishaan', person: 'Ananya Iyer', device: 'Chrome on Mac', place: 'Bengaluru, India (approximate)', when: '21 Dec 2026, 10:05 am IST', path: '/staff/devices/V3N8' },
  build: (v, ctx) => ({
    id: 'K03',
    stream: 'team',
    subject: `${v.person} needs a new device approved`,
    preheader: `${v.device}, ${v.place}.`,
    blocks: [
      { kind: 'h', text: 'A new device needs your approval' },
      { kind: 'p', text: md`Hi ${v.leadName}, ${v.person} is trying to sign in to the staff console from a device we haven’t seen before.` },
      { kind: 'facts', rows: [['Device', v.device], ['Place', v.place], ['When', v.when]] },
      { kind: 'button', label: 'Review the request', href: at(ctx.adminUrl, v.path) },
      { kind: 'notice', tone: 'warn', text: 'Before you approve, check with them on a call or in person. A chat message isn’t enough.' },
    ],
  }),
});

const K04 = define({
  ...team('K04', 'Your device was approved or refused', 'Staff member', 'The lead decides'),
  sample: { firstName: 'Ananya', device: 'Chrome on Mac', approved: true, lead: 'Ishaan Rao' },
  build: (v, ctx) => ({
    id: 'K04',
    stream: 'team',
    subject: v.approved ? 'Your new device is approved' : 'Your new device wasn’t approved',
    preheader: v.device,
    blocks: [
      { kind: 'h', text: v.approved ? 'Your new device is approved' : 'Your new device wasn’t approved' },
      {
        kind: 'p',
        text: v.approved
          ? md`Hi ${v.firstName}, ${v.lead} approved ${v.device}. You can use it to sign in to the staff console now.`
          : md`Hi ${v.firstName}, ${v.lead} didn’t approve ${v.device}, so it can’t sign in to the staff console. If that seems wrong, talk to them directly.`,
      },
      ...(v.approved ? [{ kind: 'button', label: 'Open the staff console', href: at(ctx.adminUrl, '/') } as Block] : []),
    ],
  }),
});

const K08 = define({
  ...team('K08', 'Approval needed', 'Approvers', 'A change needs a second person'),
  sample: { firstName: 'Ishaan', requester: 'Ananya Iyer', change: 'Ban reviewer account U-4T7C', reason: 'Part of a fake-review group, case S-7H3Q', expires: '21 Dec 2026, 2:05 pm IST', path: '/staff/approvals/A-2K5R' },
  build: (v, ctx) => ({
    id: 'K08',
    stream: 'team',
    subject: `Approval needed: ${v.change}`,
    preheader: `Asked for by ${v.requester}.`,
    blocks: [
      { kind: 'h', text: 'A change needs a second approval' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.requester} has asked for a change that needs someone else to approve it.` },
      { kind: 'facts', rows: [['Change', v.change], ['Reason given', v.reason], ['Request expires', v.expires]] },
      { kind: 'button', label: 'Review the change', href: at(ctx.adminUrl, v.path) },
      { kind: 'small', text: 'You can’t approve your own requests. Approved higher access lasts 4 hours.' },
    ],
  }),
});

const K11 = define({
  ...team('K11', 'Appeal assigned to you', 'Appeals officer', 'A different person must decide'),
  sample: { firstName: 'Farah', appealId: 'P-6W4D', about: 'A review rejected for a conflict of interest', due: '30 Dec 2026', path: '/staff/appeals/P-6W4D' },
  build: (v, ctx) => ({
    id: 'K11',
    stream: 'team',
    subject: `Appeal ${v.appealId} is yours to decide`,
    preheader: `Decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'An appeal is waiting for you' },
      { kind: 'p', text: md`Hi ${v.firstName}, you weren’t involved in the first decision, so this appeal is yours.` },
      { kind: 'facts', rows: [['Appeal', v.appealId], ['About', v.about], ['Decide by', v.due]] },
      { kind: 'button', label: 'Open the appeal', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

/** All designed emails, in inventory order. Keys are what code uses: EMAILS.A01.build(...). */
export const EMAILS = {
  A01, A01hi, A02, A20,
  B01, B13, B14, B15,
  C01, C02, C03, C04, C05, C06, C07, C12, C13, C14, C15, C16, C17, C18, C19, C20, C21,
  D01, D02, D03,
  F01, F02,
  G01, G04, G05, G06, G07, G14, G15, G16, G17, G18, G19,
  K01, K02, K03, K04, K08, K11,
};

export type EmailKey = keyof typeof EMAILS;
