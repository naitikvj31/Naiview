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
  ...row('L02', 'Answer a defamation claim', 'Later', 'Reviewer', 'A detailed claim arrives; 7 days to reply with evidence'),
  sample: {
    firstName: 'Aarav',
    product: 'LedgerLeaf',
    claim: 'The review says our support never replied. Our records show three replies within a day.',
    due: '28 Dec 2026',
    path: '/account/reviews/R-8F2K/claim',
    caseId: 'LC-0021',
  },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `A company says your ${v.product} review is false`,
    preheader: `Send your evidence by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your review is being challenged' },
      { kind: 'p', text: md`Hi ${v.firstName}, the company behind ${v.product} says your review is false and harms them. In their words:` },
      { kind: 'quote', body: v.claim, by: 'The company’s claim' },
      { kind: 'p', text: md`Send what backs up your review by ${v.due}: invoices, emails or screenshots. A moderator who doesn’t work with sales reads both sides.` },
      { kind: 'button', label: 'Send your evidence', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'We don’t give the company your contact details unless a court orders us to.' },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const L03 = define({
  ...row('L03', 'Copyright notice', 'Later', 'Reviewer', 'The material is removed; how to send a counter-notice'),
  sample: { firstName: 'Aarav', product: 'LedgerLeaf', what: 'a screenshot in your review', claimant: 'Brightdesk Labs', path: '/account/reviews/R-8F2K/counter-notice', caseId: 'CP-0009' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We removed part of your ${v.product} review after a copyright notice`,
    preheader: 'The rest of your review stays up.',
    blocks: [
      { kind: 'h', text: 'We removed part of your review' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.claimant} says it owns the copyright in ${v.what} of ${v.product}, so we removed it. The rest of the review stays up.` },
      { kind: 'p', text: 'If it’s yours, or you have the right to use it, you can send a counter-notice.' },
      { kind: 'button', label: 'Send a counter-notice', href: at(ctx.siteUrl, v.path) },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const L04 = define({
  ...row('L04', 'Counter-notice received', 'Later', 'Complainant', 'The reviewer answers a copyright notice'),
  sample: { firstName: 'Nikhil', sent: '18 Dec 2026', due: '4 Jan 2027', caseId: 'CP-0009' },
  build: (v) => ({
    stream: 'trust',
    subject: `The reviewer answered your copyright notice ${v.caseId}`,
    preheader: `Reply by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'The reviewer sent a counter-notice' },
      { kind: 'p', text: md`Hi ${v.firstName}, the reviewer says they have the right to use the material you reported on ${v.sent}.` },
      { kind: 'p', text: md`If you’ve started court action, reply with the details by ${v.due}. If we hear nothing, we may put the material back.` },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

export const emailsL = { L01, L02, L03, L04 };
