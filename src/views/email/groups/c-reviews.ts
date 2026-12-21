import type { Block } from '../layout';
import { appeal, at, define, excerpt, guidelines, hi, inventory, lit, md, sign } from '../kit';

const row = inventory('C');

const C01 = define({
  ...row('C01', 'Review received', 'Now', 'Reviewer', 'A review is sent'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We’ve got your review of ${v.product}`,
    preheader: 'We check every review before it goes live, usually within a day.',
    blocks: [
      { kind: 'h', text: 'Your review is in' },
      { kind: 'p', text: md`Thanks, ${v.firstName}. Before your review of ${v.product} goes live, we check that you use it and that it follows our ${guidelines(ctx)}.` },
      { kind: 'facts', rows: [['Review', v.reviewId], ['Status', 'Being checked'], ['Usually takes', 'Under 24 hours']] },
      { kind: 'p', text: 'We’ll email you when it’s live, or if we need anything.' },
      { kind: 'button', label: 'See your reviews', href: at(ctx.siteUrl, '/account/reviews') },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C02 = define({
  ...row('C02', 'Review published', 'Desk', 'Reviewer', 'A review goes live'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K', proofLabel: 'Verified · invoice', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your review of ${v.product} is live`,
    preheader: 'Other buyers can read it now.',
    blocks: [
      { kind: 'h', text: 'Your review is live' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} passed our checks and is now on NaiView.` },
      { kind: 'facts', rows: [['Shown as', v.proofLabel], ['Review', v.reviewId]] },
      { kind: 'button', label: 'See it on NaiView', href: at(ctx.siteUrl, v.reviewPath) },
      { kind: 'small', text: 'If the company replies, the reply shows under your review. They can’t edit or hide what you wrote.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C03 = define({
  ...row('C03', 'Needs more proof', 'Desk', 'Reviewer', 'A moderator asks for proof; 14 days to answer'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', due: '4 Jan 2027', proofPath: '/account/reviews/R-8F2K/proof', reviewId: 'R-8F2K', decisionId: 'D-2H7P' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Can you show us you use ${v.product}?`,
    preheader: `Add proof by ${v.due} and we’ll publish your review.`,
    blocks: [
      { kind: 'h', text: 'One more step before we publish' },
      hi(v.firstName),
      { kind: 'p', text: md`We need proof that you use ${v.product} before your review goes live. It’s saved until then. Any one of these works:` },
      { kind: 'list', items: ['An invoice or bill (we blur amounts and personal details)', 'An order number', 'A work email at the company that uses it', 'A screenshot of you signed in'] },
      { kind: 'facts', rows: [['Add proof by', v.due]] },
      { kind: 'button', label: 'Add proof', href: at(ctx.siteUrl, v.proofPath) },
      { kind: 'small', text: 'We delete proof files 30 days after checking them and keep only the result.' },
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C04 = define({
  ...row('C04', 'Proof reminder (proposed)', 'Desk', 'Reviewer', '3 days before the 14 days end'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', due: '4 Jan 2027', proofPath: '/account/reviews/R-8F2K/proof', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `3 days left to add proof for your ${v.product} review`,
    preheader: `We need it by ${v.due}.`,
    blocks: [
      { kind: 'h', text: '3 days left' },
      { kind: 'p', text: md`Hi ${v.firstName}, your ${v.product} review still needs proof that you use it. Without it by ${v.due}, we can’t publish the review.` },
      { kind: 'button', label: 'Add proof', href: at(ctx.siteUrl, v.proofPath) },
      { kind: 'small', text: 'Changed your mind? Do nothing, and the review won’t be published.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C05 = define({
  ...row('C05', 'Proof time ended', 'Desk', 'Reviewer', '14 days pass with no proof'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', writePath: '/products/ledgerleaf/write', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your review of ${v.product} wasn’t published`,
    preheader: 'The 14 days to add proof have passed.',
    blocks: [
      { kind: 'h', text: 'The time to add proof has run out' },
      { kind: 'p', text: md`Hi ${v.firstName}, we didn’t get proof that you use ${v.product} within 14 days, so your review wasn’t published.` },
      { kind: 'p', text: 'This doesn’t count against you. If you still use it, write a new review and add proof when you send it.' },
      { kind: 'button', label: 'Write a new review', href: at(ctx.siteUrl, v.writePath) },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

/** Section 26: the reason text each reason code puts into an email. */
const REASON_TEXT = {
  personal_info: 'it includes a phone number or other contact details.',
  no_proof: 'we couldn’t confirm you use the product.',
  wrong_product: 'it seems to be about a different product or company.',
  off_topic: 'it doesn’t describe your own experience of the product.',
  conflict: 'you work for, or compete with, this business.',
  incentive_hidden: 'you got something for this review and didn’t say so.',
  fake: 'our checks show a real customer didn’t write it.',
  abuse: 'it contains abuse, hate or threats.',
} as const;

const C06 = define({
  ...row('C06', 'Your review needs one change', 'Desk', 'Reviewer', 'Rejected with a fixable reason; fix link for 30 days'),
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
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your review of ${v.product} needs one change`,
    preheader: 'Fix one part and send it again. The rest is saved.',
    blocks: [
      { kind: 'h', text: 'Your review needs one change' },
      hi(v.firstName),
      { kind: 'p', text: md`Thanks for reviewing ${v.product}. We can’t publish it yet because ${v.reasonText}` },
      { kind: 'p', text: 'Change that part and send it again. The rest of your review and your proof are saved.' },
      ...(v.moderatorNote ? [{ kind: 'quote', body: v.moderatorNote, by: 'From the moderator' } as Block] : []),
      { kind: 'button', label: 'Fix my review', href: at(ctx.siteUrl, v.fixPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C07 = define({
  ...row('C07', 'We can’t publish your review', 'Desk', 'Reviewer', 'Rejected with a final reason'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reasonText: REASON_TEXT.conflict as string, appealPath: '/appeals/new?d=D-6N3R', reviewId: 'R-8F2K', decisionId: 'D-6N3R' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We can’t publish your review of ${v.product}`,
    preheader: 'You can appeal once within 30 days.',
    blocks: [
      { kind: 'h', text: 'We can’t publish your review' },
      hi(v.firstName),
      { kind: 'p', text: md`Thanks for reviewing ${v.product}. We can’t publish it because ${v.reasonText} The same ${guidelines(ctx)} apply to every review on NaiView.` },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C12 = define({
  ...row('C12', '{business} replied to your review', 'Now', 'Reviewer (optional)', 'A reply is posted'),
  sample: {
    firstName: 'Aarav',
    business: 'Brightdesk Labs',
    product: 'LedgerLeaf',
    reply: 'Thanks for the detailed review, Aarav. The GST export bug you mentioned was fixed in this week’s update. If it still gives you trouble, write to support@ledgerleaf.example and we’ll sort it out.',
    reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K',
    stopPath: '/emails/stop/sample-token',
  },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `${v.business} replied to your review`,
    // The inbox preview shows the start of the reply itself.
    preheader: `“${excerpt(v.reply)}”`,
    why: 'We email you when a company replies to your reviews. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: `${v.business} replied` },
      { kind: 'p', text: md`Hi ${v.firstName}, here’s their reply to your review of ${v.product}:` },
      { kind: 'quote', body: v.reply, by: v.business },
      { kind: 'button', label: 'See it on NaiView', href: at(ctx.siteUrl, v.reviewPath) },
      { kind: 'small', text: 'Companies can reply to reviews, but they can’t edit or remove them, or offer you anything to change yours.' },
    ],
  }),
});

const C13 = define({
  ...row('C13', 'Someone asked to remove your review', 'Desk', 'Reviewer', 'A removal request is filed; 7 days to add proof'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reason: 'Not a real customer', due: '28 Dec 2026', respondPath: '/account/reviews/R-8F2K/respond', reviewId: 'R-8F2K', requestId: 'Q-3T8B' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Someone asked us to remove your ${v.product} review`,
    preheader: `It stays up while we look. You can respond until ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'A request to remove your review' },
      hi(v.firstName),
      { kind: 'p', text: md`Someone asked us to remove your review of ${v.product}, saying “${v.reason}”. We don’t share who asked.` },
      { kind: 'p', text: md`Your review stays up while we look into it. You can add proof or a note by ${v.due}, but you don’t have to.` },
      { kind: 'button', label: 'Add proof or a note', href: at(ctx.siteUrl, v.respondPath) },
      { kind: 'small', text: md`After ${v.due}, a senior moderator outside our sales team decides within 3 working days. We’ll email you either way.` },
      sign(`Review ${v.reviewId}`, `Request ${v.requestId}`),
    ],
  }),
});

const C14 = define({
  ...row('C14', 'Your review is hidden while we check', 'Desk', 'Reviewer', 'Personal data or threats are confirmed'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', part: 'someone’s phone number', reviewId: 'R-8F2K', decisionId: 'D-4C9V' },
  build: (v) => ({
    stream: 'trust',
    subject: `We’ve hidden your ${v.product} review while we check it`,
    preheader: 'A moderator will look at it within 3 working days.',
    blocks: [
      { kind: 'h', text: 'Your review is hidden for now' },
      hi(v.firstName),
      { kind: 'p', text: md`Your review of ${v.product} seems to include ${v.part}, so we’ve hidden it. When privacy or safety may be at risk, we hide first and check after.` },
      { kind: 'p', text: 'A moderator will check within 3 working days. If they confirm it, edit that part and the review goes back up. If not, it goes back up as it was.' },
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C15 = define({
  ...row('C15', 'Your review stays up', 'Desk', 'Reviewer', 'A report or removal request is turned down'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K', reviewId: 'R-8F2K', requestId: 'Q-3T8B' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your ${v.product} review stays up`,
    preheader: 'It follows our guidelines. Nothing for you to do.',
    blocks: [
      { kind: 'h', text: 'Your review stays up' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone asked us to look at your review of ${v.product}. It follows our ${guidelines(ctx)}, so it stays up as you wrote it. You don’t need to do anything.` },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      sign(`Review ${v.reviewId}`, `Request ${v.requestId}`),
    ],
  }),
});

const C16 = define({
  ...row('C16', 'Please change one part', 'Desk', 'Reviewer', 'A request ends with “edit one part”'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', part: 'the second answer names a staff member and calls them dishonest', due: '4 Jan 2027', editPath: '/account/reviews/R-8F2K/fix', appealPath: '/appeals/new?d=D-8L2F', reviewId: 'R-8F2K', decisionId: 'D-8L2F' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Please edit one part of your ${v.product} review`,
    preheader: `By ${v.due}. The rest of your review stays up.`,
    blocks: [
      { kind: 'h', text: 'Please edit one part of your review' },
      hi(v.firstName),
      { kind: 'p', text: md`A senior moderator looked into a request about your ${v.product} review and found one part that breaks our ${guidelines(ctx)}: ${v.part}.` },
      { kind: 'p', text: md`Please change it by ${v.due}. The rest of your review stays up until then. If it isn’t changed, we’ll remove the review and post a public note saying why.` },
      { kind: 'button', label: 'Edit my review', href: at(ctx.siteUrl, v.editPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C17 = define({
  ...row('C17', 'Your review was moved', 'Desk', 'Reviewer', 'Moved to the right listing'),
  sample: { firstName: 'Aarav', from: 'LedgerLeaf Payroll', to: 'LedgerLeaf', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We moved your review to ${v.to}`,
    preheader: 'Your words, rating and proof haven’t changed.',
    blocks: [
      { kind: 'h', text: 'Your review is on the right page now' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review was on the ${v.from} page but it’s about ${v.to}, so we moved it. Nothing else changed.` },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      { kind: 'small', text: 'If we got this wrong, reply and tell us.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C18 = define({
  ...row('C18', 'A label was added', 'Desk', 'Reviewer', 'A disclosure label is added'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    label: 'Incentive disclosed',
    meaning: 'It tells readers the company gave you something, such as a gift card, for writing it. Your text hasn’t changed.',
    reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K',
    appealPath: '/appeals/new?d=D-1B6S',
    reviewId: 'R-8F2K',
    decisionId: 'D-1B6S',
  },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We’ve added a label to your ${v.product} review`,
    preheader: `It now shows “${v.label}”.`,
    blocks: [
      { kind: 'h', text: 'A label on your review' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} now has the label “${v.label}”. ${v.meaning}` },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C19 = define({
  ...row('C19', 'Your review was removed', 'Desk', 'Reviewer', 'Taken down after publishing'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    reasonText: REASON_TEXT.incentive_hidden as string,
    publicNote: 'A review was removed here on 21 Dec 2026 because the writer got something for it and didn’t say so.',
    appealPath: '/appeals/new?d=D-3M8J',
    reviewId: 'R-8F2K',
    decisionId: 'D-3M8J',
  },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We’ve removed your review of ${v.product}`,
    preheader: 'A note on the page says why. You can appeal once.',
    blocks: [
      { kind: 'h', text: 'Your review was removed' },
      hi(v.firstName),
      { kind: 'p', text: md`We’ve removed your review of ${v.product} because ${v.reasonText} This note now shows in its place:` },
      { kind: 'quote', body: v.publicNote },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C20 = define({
  ...row('C20', 'Appeal received', 'Desk', 'Reviewer', 'The reviewer appeals'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', appealId: 'P-6W4D', due: '30 Dec 2026', reviewId: 'R-8F2K' },
  build: (v) => ({
    stream: 'trust',
    subject: `We’ve got your appeal (${v.appealId})`,
    preheader: `You’ll hear from us by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your appeal is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve received your appeal about your ${v.product} review.` },
      { kind: 'facts', rows: [['Appeal', v.appealId], ['Who decides', 'Someone not involved in the first decision'], ['Answer by', v.due]] },
      { kind: 'small', text: 'You don’t need to send anything else. If we need more, we’ll ask.' },
      sign(`Review ${v.reviewId}`, `Appeal ${v.appealId}`),
    ],
  }),
});

const C21 = define({
  ...row('C21', 'Appeal decided', 'Desk', 'Reviewer', 'Upheld, overturned in part, or overturned'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    outcome: 'overturned' as 'overturned' | 'partly' | 'upheld',
    explanation: 'Your invoice shows your company bought LedgerLeaf in March 2026, so the first decision was wrong. Your review is now live.',
    reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K',
    appealId: 'P-6W4D',
  },
  build: (v, ctx) => {
    const head = { overturned: 'Your appeal was accepted', partly: 'Your appeal was partly accepted', upheld: 'The decision stands' }[v.outcome];
    const short = { overturned: 'accepted', partly: 'partly accepted', upheld: 'not accepted' }[v.outcome];
    return {
      stream: 'trust',
      subject: `Your ${v.product} appeal was ${short}`,
      preheader: v.outcome === 'upheld' ? 'This decision is final.' : 'We’ve changed the first decision.',
      blocks: [
        { kind: 'h', text: head },
        hi(v.firstName),
        { kind: 'notice', tone: v.outcome === 'upheld' ? 'warn' : 'ok', text: 'Someone not involved in the first decision reviewed your appeal.' },
        { kind: 'p', text: lit(v.explanation) },
        ...(v.outcome === 'upheld'
          ? [{ kind: 'small', text: 'This was your one appeal, so the decision is final.' } as Block]
          : [{ kind: 'button', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) } as Block]),
        sign(`Appeal ${v.appealId}`),
      ],
    };
  },
});

export const emailsC = { C01, C02, C03, C04, C05, C06, C07, C12, C13, C14, C15, C16, C17, C18, C19, C20, C21 };
