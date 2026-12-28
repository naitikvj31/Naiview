import type { Block } from '../layout';
import { appeal, at, define, excerpt, guidelines, hi, inventory, link, lit, mask, md, notYou, only, plural, sign } from '../kit';

const row = inventory('C');

/** The moderator's own words, when they added any. */
const fromModerator = (note: string | undefined): Block[] => (note ? [{ kind: 'quote', body: note, by: 'From the moderator' }] : []);

const C01 = define({
  ...row('C01', 'Review received', 'Now', 'Reviewer', 'A review is sent'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We’ve got your review of ${v.product}`,
    preheader: 'We check every review before it goes live, usually within a day.',
    blocks: [
      { kind: 'h', text: 'Your review is in' },
      { kind: 'p', text: md`Thanks, ${v.firstName}. Before your review of ${v.product} goes live, a person checks it against our ${guidelines(ctx)}.` },
      { kind: 'facts', rows: [['Review', v.reviewId], ['Status', 'Being checked'], ['Usually takes', 'Under 24 hours']] },
      { kind: 'p', text: 'We’ll email you when it’s live, or if we need anything.' },
      { kind: 'button', label: 'See your reviews', href: at(ctx.siteUrl, '/account/reviews') },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C02 = define({
  ...row('C02', 'Review published', 'Desk', 'Reviewer', 'A review goes live'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K', proofLabel: 'Proof of use · invoice', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K' },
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
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', due: '4 Jan 2027', proofPath: '/account/reviews/8f2k04xa/fix', reviewId: 'R-8F2K', decisionId: 'D-2H7P', moderatorNote: undefined as string | undefined },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Can you show us you use ${v.product}?`,
    preheader: `Add proof by ${v.due} and we’ll publish your review.`,
    blocks: [
      { kind: 'h', text: 'One more step before we publish' },
      hi(v.firstName),
      { kind: 'p', text: md`We need proof that you use ${v.product} before your review goes live. It’s saved until then. Either of these works:` },
      { kind: 'list', items: ['An invoice, bill or receipt. You can hide the prices.', 'A screenshot of you signed in to it'] },
      ...fromModerator(v.moderatorNote),
      { kind: 'facts', rows: [['Add proof by', v.due]] },
      { kind: 'button', label: 'Add proof', href: at(ctx.siteUrl, v.proofPath) },
      { kind: 'small', text: 'Only the moderator opens the file. We delete it as soon as they decide.' },
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C04 = define({
  ...row('C04', 'Proof reminder', 'Desk', 'Reviewer', '3 days before the 14 days end'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', due: '4 Jan 2027', proofPath: '/account/reviews/8f2k04xa/fix', reviewId: 'R-8F2K' },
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
  ...row('C05', 'Time to answer ended', 'Desk', 'Reviewer', '14 days pass with no proof, or 30 with no change'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', asked: 'proof' as 'proof' | 'change', wasLive: false, writePath: '/products/ledgerleaf/write', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: v.wasLive ? `Your review of ${v.product} won’t come back` : `Your review of ${v.product} wasn’t published`,
    preheader: v.asked === 'proof' ? 'The 14 days to add proof have passed.' : 'The 30 days to change it have passed.',
    blocks: [
      { kind: 'h', text: v.asked === 'proof' ? 'The time to add proof has run out' : 'The time to change your review has run out' },
      {
        kind: 'p',
        text:
          v.asked === 'proof'
            ? md`Hi ${v.firstName}, we didn’t get proof that you use ${v.product} within 14 days, so your review wasn’t published.`
            : md`Hi ${v.firstName}, we asked for one change to your review of ${v.product} and didn’t get it within 30 days, so it ${v.wasLive ? 'stays off NaiView' : 'wasn’t published'}.`,
      },
      { kind: 'p', text: v.asked === 'proof' ? 'This doesn’t count against you. If you still use it, write a new review and add proof when you send it.' : 'This doesn’t count against you. If you still use it, you can write a new review.' },
      { kind: 'button', label: 'Write a new review', href: at(ctx.siteUrl, v.writePath) },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

/** Section 26: the reason text each reason code puts into an email. */
export const REVIEW_REASON_TEXT = {
  personal_info: 'it includes a phone number or other contact details.',
  no_proof: 'we couldn’t confirm you use the product.',
  wrong_product: 'it seems to be about a different product or company.',
  off_topic: 'it doesn’t describe your own experience of the product.',
  conflict: 'you work for, or compete with, this business.',
  incentive_hidden: 'you got something for this review and didn’t say so.',
  fake: 'our checks show a real customer didn’t write it.',
  abuse: 'it contains abuse, hate or threats.',
} as const;

/** A removal a court or government ordered (Y07). Not one of the guideline reasons: it can't be appealed to moderators. */
export const ORDER_REASON_TEXT = 'a court or government order told us to take it down.';

const C06 = define({
  ...row('C06', 'Your review needs one change', 'Desk', 'Reviewer', 'Rejected with a fixable reason; fix link for 30 days'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    reasonText: REVIEW_REASON_TEXT.personal_info as string,
    moderatorNote: 'Please take out the sales manager’s mobile number in your third answer.' as string | undefined,
    proofAccepted: false,
    due: '20 Jan 2027',
    fixPath: '/account/reviews/8f2k04xa/fix',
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
      { kind: 'p', text: `Change that part and send it again. The rest of your review is saved.${v.proofAccepted ? ' Your proof was accepted and the file is deleted, so you won’t need it again.' : ''}` },
      ...fromModerator(v.moderatorNote),
      { kind: 'facts', rows: [['Send it by', v.due]] },
      { kind: 'button', label: 'Fix my review', href: at(ctx.siteUrl, v.fixPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C07 = define({
  ...row('C07', 'We can’t publish your review', 'Desk', 'Reviewer', 'Rejected with a final reason'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reasonText: REVIEW_REASON_TEXT.conflict as string, moderatorNote: undefined as string | undefined, appealPath: '/appeals/new?d=D-6N3R', reviewId: 'R-8F2K', decisionId: 'D-6N3R' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We can’t publish your review of ${v.product}`,
    preheader: 'You can appeal once within 30 days.',
    blocks: [
      { kind: 'h', text: 'We can’t publish your review' },
      hi(v.firstName),
      { kind: 'p', text: md`Thanks for reviewing ${v.product}. We can’t publish it because ${v.reasonText} The same ${guidelines(ctx)} apply to every review on NaiView.` },
      ...fromModerator(v.moderatorNote),
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C08 = define({
  ...row('C08', 'Your edit is live', 'Live', 'Reviewer', 'An edited review passes checks; “Edited” shows'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K', reviewPath: '/products/ledgerleaf/reviews#r-R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your edit to the ${v.product} review is live`,
    preheader: 'Buyers now see the new version.',
    blocks: [
      { kind: 'h', text: 'Your edit is live' },
      { kind: 'p', text: md`Hi ${v.firstName}, your changes passed our checks. Buyers now see the new version, marked “Edited” with the date.` },
      { kind: 'button', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C09 = define({
  ...row('C09', 'Review withdrawn', 'Now', 'Reviewer', 'The reviewer deletes their own review'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `You withdrew your review of ${v.product}`,
    preheader: 'It’s no longer on NaiView.',
    blocks: [
      { kind: 'h', text: 'Review withdrawn' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} is no longer on NaiView, as you asked. You can write a new one any time.` },
      ...notYou(ctx, 'withdraw it'),
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C10 = define({
  ...row('C10', 'Time to review {product}', 'Now', 'Reviewer', '30 days after “used under a month” stopped the form'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', started: '21 Nov 2026', writePath: '/products/ledgerleaf/write' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `You’ve used ${v.product} for a month now`,
    preheader: 'Ready to write the review you started?',
    blocks: [
      { kind: 'h', text: `Time to review ${v.product}` },
      { kind: 'p', text: md`Hi ${v.firstName}, on ${v.started} you wanted to review ${v.product}, but you’d used it for under a month. It’s been a month now, long enough to say how it works for you.` },
      { kind: 'button', label: 'Write your review', href: at(ctx.siteUrl, v.writePath) },
      { kind: 'small', text: 'This is the only reminder we’ll send about it.' },
    ],
  }),
});

const C11 = define({
  ...row('C11', 'Finish your review', 'Now', 'Reviewer', 'A draft has waited 3 days'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', words: 140, until: '23 Jan 2027', draftPath: '/products/ledgerleaf/write', stopPath: '/emails/stop/sample-token' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Your ${v.product} review is saved as a draft`,
    preheader: v.words ? `${plural(v.words, 'word')} so far.` : 'Pick up where you left off.',
    why: 'We remind you once about a saved draft. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'Your draft is waiting' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} is saved${v.words ? `, ${plural(v.words, 'word')} so far` : ''}. We keep it until ${v.until}.` },
      { kind: 'button', label: 'Finish your review', href: at(ctx.siteUrl, v.draftPath) },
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
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reason: 'Not a real customer', due: '28 Dec 2026', respondPath: '/account/reviews/8f2k04xa/respond', reviewId: 'R-8F2K', requestId: 'Q-3T8B' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Someone asked us to remove your ${v.product} review`,
    preheader: `It’s still up. You can respond until ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'A request to remove your review' },
      hi(v.firstName),
      { kind: 'p', text: md`Someone asked us to remove your review of ${v.product}, saying “${v.reason}”. We don’t share who asked.` },
      { kind: 'p', text: md`Your review is still up. You can add proof or a note by ${v.due}, but you don’t have to.` },
      { kind: 'button', label: 'Add proof or a note', href: at(ctx.siteUrl, v.respondPath) },
      { kind: 'small', text: md`After ${v.due}, a senior moderator outside our sales team decides within 3 working days. We’ll email you either way.` },
      sign(`Review ${v.reviewId}`, `Request ${v.requestId}`),
    ],
  }),
});

const C14 = define({
  ...row('C14', 'Your review is hidden while we check', 'Desk', 'Reviewer', 'Personal data or threats are confirmed'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', part: 'someone’s phone number', reviewId: 'R-8F2K' },
  build: (v) => ({
    stream: 'trust',
    subject: `We’ve hidden your ${v.product} review while we check it`,
    preheader: 'A moderator will look at it within 3 working days.',
    blocks: [
      { kind: 'h', text: 'Your review is hidden for now' },
      hi(v.firstName),
      { kind: 'p', text: md`Your review of ${v.product} seems to include ${v.part}, so we’ve hidden it. When privacy or safety may be at risk, we hide first and check after.` },
      { kind: 'p', text: 'A moderator will check within 3 working days. If they confirm it, we’ll ask you to edit that part, and the review goes back up once you have. If not, it goes back up as it was.' },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const C15 = define({
  ...row('C15', 'Your review stays up', 'Desk', 'Reviewer', 'A report or removal request is turned down'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', reviewPath: '/products/ledgerleaf/reviews#r-8f2k04xa', reviewId: 'R-8F2K', requestId: 'Q-3T8B' as string | undefined },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your ${v.product} review stays up`,
    preheader: 'It follows our guidelines. Nothing for you to do.',
    blocks: [
      { kind: 'h', text: 'Your review stays up' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone asked us to look at your review of ${v.product}. It follows our ${guidelines(ctx)}, so it stays up as you wrote it. You don’t need to do anything.` },
      { kind: 'button2', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) },
      sign(`Review ${v.reviewId}`, ...(v.requestId ? [`Request ${v.requestId}`] : [])),
    ],
  }),
});

const C16 = define({
  ...row('C16', 'Please change one part', 'Desk', 'Reviewer', 'A report ends with “change one part”'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    reasonText: REVIEW_REASON_TEXT.abuse as string,
    moderatorNote: 'The second answer names a staff member and calls them dishonest. Describe what happened instead.' as string | undefined,
    due: '21 Jan 2027',
    editPath: '/account/reviews/8f2k04xa/fix',
    appealPath: '/appeals/new?d=D-8L2F',
    reviewId: 'R-8F2K',
    decisionId: 'D-8L2F',
  },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Please change one part of your ${v.product} review`,
    preheader: `It’s hidden until you do. You have until ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Please change one part of your review' },
      hi(v.firstName),
      { kind: 'p', text: md`We looked into a report about your review of ${v.product}. One part breaks our ${guidelines(ctx)}: ${v.reasonText}` },
      ...fromModerator(v.moderatorNote),
      { kind: 'p', text: md`Until you change it, buyers don’t see your review. Change it by ${v.due} and a moderator puts it back up. After that it won’t come back.` },
      { kind: 'button', label: 'Change my review', href: at(ctx.siteUrl, v.editPath) },
      appeal(ctx, v.appealPath),
      sign(`Review ${v.reviewId}`, `Decision ${v.decisionId}`),
    ],
  }),
});

const C17 = define({
  ...row('C17', 'Your review was moved', 'Now', 'Reviewer', 'A trust lead moves it to the same company’s right product'),
  sample: { firstName: 'Aarav', from: 'LedgerLeaf Payroll', to: 'LedgerLeaf', reviewPath: '/products/ledgerleaf/reviews#r-8f2kq7wd', reviewId: 'R-8F2KQ7WD' },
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
    reasonText: REVIEW_REASON_TEXT.incentive_hidden as string,
    moderatorNote: 'A gift card from the business is mentioned in your second answer, and the review doesn’t say so.' as string | undefined,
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
      { kind: 'p', text: md`We’ve removed your review of ${v.product} because ${v.reasonText}` },
      ...fromModerator(v.moderatorNote),
      { kind: 'p', text: 'This note now shows in its place:' },
      { kind: 'quote', body: v.publicNote },
      // An order isn't ours to undo, so there is no appeal: the Grievance Officer hears it instead.
      v.appealPath
        ? appeal(ctx, v.appealPath)
        : { kind: 'p', text: md`Think the order is wrong? Write to our ${link('Grievance Officer', at(ctx.siteUrl, '/trust/grievance'))}. We can’t put the review back while the order stands.` },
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
    fix: undefined as { path: string; due: string } | undefined,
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
          ? [
                ...(v.fix ? [{ kind: 'p', text: md`You can still make the change we asked for, until ${v.fix.due}.` } as Block, { kind: 'button', label: 'Fix my review', href: at(ctx.siteUrl, v.fix.path) } as Block] : []),
                { kind: 'small', text: 'This was your one appeal, so the decision is final.' } as Block,
              ]
          : [{ kind: 'button', label: 'See your review', href: at(ctx.siteUrl, v.reviewPath) } as Block]),
        sign(`Appeal ${v.appealId}`),
      ],
    };
  },
});

const C22 = define({
  ...row('C22', 'Badge earned', 'Now', 'Reviewer', 'A reviewer badge is earned'),
  sample: { firstName: 'Aarav', badge: 'Trusted reviewer, level 2', reason: '3 of your live reviews have proof of use, and none was removed' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `You earned the ${v.badge} badge`,
    preheader: 'It shows on your public profile.',
    blocks: [
      { kind: 'h', text: v.badge },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.reason}, so you’ve earned the ${v.badge} badge. It shows on your public profile.` },
      { kind: 'small', text: 'Badges follow your live reviews. If a rule stops holding, the badge goes.' },
      { kind: 'button', label: 'See your badges', href: at(ctx.siteUrl, '/account/reviews#badges') },
    ],
  }),
});

const C23 = define({
  ...row('C23', 'Your reward is on its way', 'Later', 'Reviewer', 'A review in a reward campaign passes checks; gift card or charity'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', business: 'Brightdesk Labs', reward: 'A $10 gift card', sentTo: 'aarav.shah@mailbox.example', due: '28 Dec 2026' },
  build: (v) => ({
    stream: 'trust',
    subject: `Your reward for reviewing ${v.product} is on its way`,
    preheader: `${v.reward}, by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your reward is on its way' },
      { kind: 'p', text: md`Hi ${v.firstName}, your review of ${v.product} passed our checks, so ${v.business} is sending your reward.` },
      { kind: 'facts', rows: [['Reward', v.reward], ['Sent to', mask(v.sentTo)], ['Arrives by', v.due]] },
      { kind: 'small', text: 'Everyone got the same reward, whatever their rating. Your review shows a note that you got one.' },
      sign(),
    ],
  }),
});

const C24 = define({
  ...row('C24', 'Reward held', 'Later', 'Reviewer', 'The reward waits for a fraud check, or the review did not pass'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', why: 'check' as 'check' | 'failed' },
  build: (v) => ({
    stream: 'trust',
    subject: v.why === 'check' ? `Your ${v.product} reward needs one more check` : `No reward for your ${v.product} review`,
    preheader: v.why === 'check' ? 'We’ll email you when it’s done.' : 'The review didn’t pass our checks.',
    blocks: [
      { kind: 'h', text: v.why === 'check' ? 'Your reward is on hold' : 'No reward this time' },
      {
        kind: 'p',
        text:
          v.why === 'check'
            ? md`Hi ${v.firstName}, before we send your reward for reviewing ${v.product}, we need to run one more check. We’ll email you when it’s done.`
            : md`Hi ${v.firstName}, your review of ${v.product} didn’t pass our checks, so there’s no reward for it. We’ve emailed you separately about the review.`,
      },
      sign(),
    ],
  }),
});

const C25 = define({
  ...row('C25', 'Products to review next (optional)', 'Later', 'Reviewer', 'Suggestions from invoices and comparisons'),
  sample: { firstName: 'Aarav', products: ['Pipewise CRM', 'Shiftly HR', 'InvoiceKite'], stopPath: '/emails/stop/sample-token' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'Tools you use that you haven’t reviewed yet',
    preheader: v.products.join(', '),
    why: 'You get this because you asked for review suggestions. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'What to review next' },
      { kind: 'p', text: md`Hi ${v.firstName}, from the proof you’ve sent and the tools you’ve compared, you seem to use these:` },
      { kind: 'list', items: v.products.map(lit) },
      { kind: 'button', label: 'Write a review', href: at(ctx.siteUrl, '/write-a-review') },
    ],
  }),
});

const C26 = define({
  ...row('C26', 'Your question was answered (optional)', 'Now', 'Asker', 'Someone answers a question; once a day at most for each question'),
  sample: {
    firstName: 'Kavya',
    product: 'LedgerLeaf',
    question: 'Does it file GST returns for more than one GSTIN?',
    answer: 'Yes. We run two GSTINs from one account and file both each month.',
    by: 'Aarav S. · Reviewed LedgerLeaf',
    path: '/products/ledgerleaf/questions/7t2bk9mx',
    stopPath: '/emails/stop/sample-token',
  },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Your question about ${v.product} has an answer`,
    preheader: `“${excerpt(v.answer)}”`,
    why: 'We email you when a question you asked gets an answer, once a day at most. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'Your question has an answer' },
      { kind: 'p', text: md`Hi ${v.firstName}, you asked about ${v.product}: “${v.question}”` },
      { kind: 'quote', body: v.answer, by: v.by },
      { kind: 'button', label: 'See all answers', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'If an answer helps, mark it as the one that helped. It then shows first for the next buyer.' },
    ],
  }),
});

const C27 = define({
  ...row('C27', 'Your answer was accepted (optional)', 'Now', 'Answerer', 'The asker marks an answer as the one that helped, the first time'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', question: 'Does it file GST returns for more than one GSTIN?', path: '/products/ledgerleaf/questions/7t2bk9mx#a-3hd8wq2n', stopPath: '/emails/stop/sample-token' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'Your answer helped someone',
    preheader: `On ${v.product}: “${excerpt(v.question)}”`,
    why: 'We email you when an asker marks your answer as the one that helped. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'Your answer was accepted' },
      { kind: 'p', text: md`Hi ${v.firstName}, the person who asked “${v.question}” about ${v.product} marked your answer as the one that helped. It now shows first.` },
      { kind: 'button', label: 'See your answer', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const C28 = define({
  ...row('C28', 'Your post was removed', 'Now', 'Poster', 'A moderator removes a question or an answer; statement of reasons'),
  sample: {
    firstName: 'Aarav',
    kind: 'answer' as 'question' | 'answer',
    product: 'LedgerLeaf',
    post: 'Skip this and buy InvoiceKite instead. It does the same for half the price, and we can set it up for you.',
    reasonText: 'it advertised something, which our guidelines don’t allow.',
    moderatorNote: 'It sends buyers to another product and offers your own services.' as string | undefined,
    rule: 'Advertising or spam',
    ref: 'A-3HD8WQ2N',
  },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We removed your ${v.kind} on NaiView`,
    preheader: `“${excerpt(v.post)}”`,
    blocks: [
      { kind: 'h', text: `Your ${v.kind} was removed` },
      hi(v.firstName),
      { kind: 'p', text: md`We removed your ${v.kind} about ${v.product} because ${v.reasonText}` },
      { kind: 'quote', body: v.post, by: `Your ${v.kind}` },
      ...fromModerator(v.moderatorNote),
      { kind: 'facts', rows: [['Decided by', 'A moderator'], ['Rule', v.rule], ['Reference', v.ref]] },
      {
        kind: 'p',
        text: md`Our ${link('guidelines for questions and answers', at(ctx.siteUrl, '/trust/guidelines#questions'))} say what isn’t allowed. Think we got this wrong? Write to our ${link('Grievance Officer', at(ctx.siteUrl, '/trust/grievance'))} and quote ${v.ref}.`,
      },
      sign(),
    ],
  }),
});

const C29 = define({
  ...row('C29', 'New in what you follow (optional)', 'Now', 'Followers of a question or a category', 'Someone answers a question they follow, or asks in a category they follow; once a day at most for each person'),
  sample: {
    firstName: 'Kavya',
    items: [
      { question: 'Which billing app works offline?', path: '/community/7t2bk9mx-which-billing-app-works-offline', answers: 2, category: '' },
      { question: 'Can two people share one login?', path: '/products/ledgerleaf/questions/3hd8wq2n', answers: 0, category: 'Accounting software' },
    ],
    /** Lines left out of a long email. */
    more: 3,
    stopPath: '/emails/stop/sample-token',
  },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'New in the questions you follow',
    preheader: `“${excerpt(v.items[0]?.question ?? '')}”`,
    why: 'We email you what’s new in the questions and categories you follow, once a day at most. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'New in what you follow' },
      hi(v.firstName),
      { kind: 'list', items: v.items.map((x) => md`${link(lit(x.question), at(ctx.siteUrl, x.path))}: ${x.answers ? plural(x.answers, 'new answer') : `new question in ${x.category}`}`) },
      ...only(v.more > 0, { kind: 'p', text: md`And ${v.more} more, on the pages you follow.` }),
      { kind: 'button', label: 'See what you follow', href: at(ctx.siteUrl, '/account/follows') },
    ],
  }),
});

export const emailsC = { C01, C02, C03, C04, C05, C06, C07, C08, C09, C10, C11, C12, C13, C14, C15, C16, C17, C18, C19, C20, C21, C22, C23, C24, C25, C26, C27, C28, C29 };
