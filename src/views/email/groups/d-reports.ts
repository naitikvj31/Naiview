import { at, define, guidelines, inventory, link, md, sign } from '../kit';

const row = inventory('D');

const D01 = define({
  ...row('D01', 'Report received', 'Now', 'Reporter', 'A report is sent'),
  sample: { firstName: 'Kavya', product: 'Pipewise CRM', reportId: 'T-5R7N2A', reason: 'It looks fake, or the writer never used this product', due: '24 Dec 2026' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We got your report ${v.reportId}`,
    preheader: `A moderator will decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Thanks for your report' },
      { kind: 'p', text: md`Hi ${v.firstName}, a moderator will check the ${v.product} review you flagged against our ${guidelines(ctx)}.` },
      { kind: 'facts', rows: [['Report', v.reportId], ['Reason', v.reason], ['Decision by', v.due]] },
      { kind: 'small', text: 'We never tell reviewers who reported them. We’ll email you the decision.' },
      sign(`Report ${v.reportId}`),
    ],
  }),
});

const D02 = define({
  ...row('D02', 'Report decided: we acted', 'Desk', 'Reporter', 'The report is upheld'),
  sample: { firstName: 'Kavya', product: 'Pipewise CRM', reportId: 'T-5R7N2A', action: 'Removed the review. A public note on the page says why.' },
  build: (v) => ({
    stream: 'trust',
    subject: `Report ${v.reportId}: we’ve taken action`,
    preheader: 'You were right. The review broke our guidelines.',
    blocks: [
      { kind: 'h', text: 'We acted on your report' },
      { kind: 'p', text: md`Hi ${v.firstName}, you were right: the ${v.product} review you reported broke our guidelines.` },
      { kind: 'facts', rows: [['What we did', v.action], ['Report', v.reportId]] },
      { kind: 'small', text: 'Thanks for telling us.' },
      sign(`Report ${v.reportId}`),
    ],
  }),
});

const D03 = define({
  ...row('D03', 'Report decided: no rule broken', 'Desk', 'Reporter', 'The report is dismissed'),
  sample: { firstName: 'Kavya', product: 'Pipewise CRM', reportId: 'T-5R7N2A', why: 'The writer sent an invoice from their company, and the review describes what happened to them.' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Report ${v.reportId}: the review stays up`,
    preheader: 'It doesn’t break our guidelines.',
    blocks: [
      { kind: 'h', text: 'The review stays up' },
      { kind: 'p', text: md`Hi ${v.firstName}, we checked the ${v.product} review you reported. It doesn’t break our guidelines, so it stays up. ${v.why}` },
      { kind: 'small', text: md`We remove reviews that break a rule. Being negative isn’t one. ${link('How we check reviews', at(ctx.siteUrl, '/trust/how-we-check'))}` },
      sign(`Report ${v.reportId}`),
    ],
  }),
});

export const emailsD = { D01, D02, D03 };
