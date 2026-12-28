import { at, define, inventory, link, md, sign } from '../kit';

const row = inventory('L');

const L01 = define({
  ...row('L01', 'Content disabled by a legal order', 'Desk', 'Reviewer', 'A court or government order, unless the order forbids telling'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', authority: 'a ministry of India’s government', orderDate: '18 Dec 2026', where: 'India', reviewId: 'R-8F2K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your review of ${v.product} is hidden in ${v.where} by a legal order`,
    preheader: `An order from ${v.authority}.`,
    blocks: [
      { kind: 'h', text: 'A legal order hid your review' },
      { kind: 'p', text: md`Hi ${v.firstName}, on ${v.orderDate} we received an order from ${v.authority}, and we must follow it. Your review of ${v.product} is hidden in ${v.where}. People elsewhere still see it.` },
      // An order isn't ours to undo, so there is no appeal: the authority, or our Grievance Officer, hears it instead.
      { kind: 'p', text: md`You can challenge the order before the authority that issued it, or write to our ${link('Grievance Officer', at(ctx.siteUrl, '/trust/grievance'))}.` },
      sign(`Review ${v.reviewId}`),
    ],
  }),
});

const L02 = define({
  ...row('L02', 'Answer a defamation claim', 'Now', 'Reviewer', 'The legal desk asks the reviewer about a business’s claim that a review is false; 7 days to answer'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    claim: 'The review says our support never replied. Our records show three replies within a day.',
    due: '4 Jan 2027',
    path: '/account/reviews/8f2k04xa/claim?case=LR-021',
    caseId: 'LR-021',
  },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `A company says your ${v.product} review is false`,
    preheader: `Send your side by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'A company says your review is false' },
      { kind: 'p', text: md`Hi ${v.firstName}, the company behind ${v.product} says your review is false. Our legal team summed up their claim:` },
      { kind: 'quote', body: v.claim, by: 'The company’s claim' },
      { kind: 'p', text: md`Send your side by ${v.due}. You can add one file, like an invoice, an email or a screenshot.` },
      { kind: 'button', label: 'Send your side', href: at(ctx.siteUrl, v.path) },
      { kind: 'p', text: 'Without a court order, we don’t take a review down because a company says it’s false.' },
      { kind: 'small', text: 'Only our legal team reads your answer. The company never sees it or your contact details.' },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const L03 = define({
  ...row('L03', 'Copyright notice', 'Now', 'Reviewer', 'A second person on the legal desk approves taking down the part of a review a copyright notice names'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', what: 'the “Does well” part of your review', claimant: 'Brightdesk Labs', live: true, path: '/account/reviews/8f2k04xa/counter-notice?case=LR-009', caseId: 'LR-009' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We removed part of your ${v.product} review after a copyright notice`,
    preheader: v.live ? 'The rest of your review stays up.' : 'You can send a counter-notice.',
    blocks: [
      { kind: 'h', text: 'We removed part of your review' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.claimant} says ${v.what} of ${v.product} copies their material, so we took that part down.${v.live ? ' The rest of your review stays up.' : ''}` },
      { kind: 'p', text: 'If the words are yours, or you have the right to use them, send a counter-notice. We tell them, and if they don’t show us a court case within 14 days, we can put it back.' },
      { kind: 'button', label: 'Send a counter-notice', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'We don’t give them your email.' },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const L04 = define({
  ...row('L04', 'Counter-notice received', 'Now', 'Claimant', 'The reviewer sends a counter-notice; 14 days to tell us about a court case'),
  sample: { name: 'Nikhil Rao', sent: '18 Dec 2026', due: '11 Jan 2027', caseId: 'LR-009' },
  build: (v) => ({
    stream: 'trust',
    subject: `The reviewer answered your copyright notice ${v.caseId}`,
    preheader: `Tell us about a court case by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'The reviewer sent a counter-notice' },
      { kind: 'p', text: md`Hi ${v.name}, the reviewer says the material you reported on ${v.sent} is theirs, or that they have the right to use it.` },
      { kind: 'p', text: md`If you’ve taken it to court, reply with the court and the case number by ${v.due}. If we don’t hear by then, we can put the material back.` },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

export const emailsL = { L01, L02, L03, L04 };
