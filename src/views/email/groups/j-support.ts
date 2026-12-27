import { at, define, excerpt, inventory, md, plural } from '../kit';

const row = inventory('J');

/** Support emails carry the case number at the top; replying adds to the case. */
const CASE = { firstName: 'Kavya', caseId: 'C-48213', about: 'Can’t download my GST invoice', agent: 'Neha' };
const caseLink = (siteUrl: string, caseId: string) => at(siteUrl, `/support/cases/${caseId}`);

const J01 = define({
  ...row('J01', 'We got your request', 'Now', 'Requester', 'A case opens; its number and when to expect a reply'),
  sample: { ...CASE, due: 'Mon 22 Dec 2026, 1:00 pm IST' },
  build: (v) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] ${v.about}`,
    preheader: `A person will reply by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'We’ve got your request' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone from our Support team will reply by ${v.due}.` },
      { kind: 'facts', rows: [['Case', v.caseId], ['About', v.about], ['First reply by', v.due]] },
    ],
  }),
});

const J02 = define({
  ...row('J02', 'Reply from NaiView Support', 'Now', 'Requester', 'An agent replies'),
  sample: {
    ...CASE,
    reply: 'Thanks for waiting, Kavya. Invoices for December are ready from the 1st of the next month, so yours will be there on 1 January. Until then, your receipt has the same amounts.',
  },
  build: (v, ctx) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] ${v.about}`,
    preheader: `${v.agent}: “${excerpt(v.reply)}”`,
    blocks: [
      { kind: 'h', text: `${v.agent} from Support replied` },
      { kind: 'quote', body: v.reply, by: `${v.agent}, NaiView Support` },
      { kind: 'button2', label: 'See the whole case', href: caseLink(ctx.siteUrl, v.caseId) },
    ],
  }),
});

const J03 = define({
  ...row('J03', 'We need something from you', 'Now', 'Requester', 'The case waits on the requester'),
  sample: { ...CASE, ask: 'Could you send a screenshot of the error, and the business name on the account?' },
  build: (v, ctx) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] We need one thing from you`,
    preheader: excerpt(v.ask),
    blocks: [
      { kind: 'h', text: 'We need one thing from you' },
      { kind: 'quote', body: v.ask, by: `${v.agent}, NaiView Support` },
      { kind: 'p', text: 'Your case waits until you reply.' },
      { kind: 'button2', label: 'See the whole case', href: caseLink(ctx.siteUrl, v.caseId) },
    ],
  }),
});

const J04 = define({
  ...row('J04', 'Still need your reply', 'Now', 'Requester', '3 days waiting; the case closes after 7 more'),
  sample: { ...CASE, closes: '31 Dec 2026' },
  build: (v) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] Still waiting for your reply`,
    preheader: `The case closes on ${v.closes} if we don’t hear back.`,
    blocks: [
      { kind: 'h', text: 'Still waiting for your reply' },
      { kind: 'p', text: md`Hi ${v.firstName}, we asked you something 3 days ago about “${v.about}”. If we don’t hear back by ${v.closes}, we’ll close the case. You can always open a new one.` },
    ],
  }),
});

const J05 = define({
  ...row('J05', 'Your case is solved', 'Now', 'Requester', 'Solved; replying within 7 days reopens it'),
  sample: { ...CASE, reply: 'Your December invoice is on your Billing page now. It has your GSTIN on it.', reopenUntil: '28 Dec 2026' },
  build: (v, ctx) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] Solved: ${v.about}`,
    preheader: `Not solved? Reopen it by ${v.reopenUntil}.`,
    blocks: [
      { kind: 'h', text: 'Your case is solved' },
      { kind: 'quote', body: v.reply, by: `${v.agent}, NaiView Support` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.agent} marked your case solved. If it isn’t, reopen it from the case page by ${v.reopenUntil}.` },
      { kind: 'button2', label: 'See the whole case', href: caseLink(ctx.siteUrl, v.caseId) },
    ],
  }),
});

const J06 = define({
  ...row('J06', 'Your case is open again', 'Now', 'Requester', 'The requester replies after it was solved'),
  sample: { ...CASE, due: 'Tue 23 Dec 2026, 1:00 pm IST' },
  build: (v) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] Open again: ${v.about}`,
    preheader: `We’ll reply by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your case is open again' },
      { kind: 'p', text: md`Hi ${v.firstName}, your reply reopened the case. We’ll get back to you by ${v.due}.` },
    ],
  }),
});

const J07 = define({
  ...row('J07', 'How did we do?', 'Now', 'Requester', 'One question after a case is solved'),
  sample: CASE,
  build: (v, ctx) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] How did we do?`,
    preheader: 'One question, one click.',
    why: 'We ask once after each solved case. Your answer goes to the Support lead.',
    blocks: [
      { kind: 'h', text: 'How did we do?' },
      { kind: 'p', text: md`Hi ${v.firstName}, did ${v.agent} solve “${v.about}” for you?` },
      { kind: 'button', label: 'Yes, it’s solved', href: at(ctx.siteUrl, `/support/cases/${v.caseId}/rate?r=good`) },
      { kind: 'button2', label: 'Not really', href: at(ctx.siteUrl, `/support/cases/${v.caseId}/rate?r=bad`) },
    ],
  }),
});

const J08 = define({
  ...row('J08', 'A specialist has your case', 'Now', 'Requester', 'Billing, Trust or security takes it over'),
  sample: { ...CASE, team: 'Billing', due: 'Tue 23 Dec 2026, 1:00 pm IST' },
  build: (v) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] Our ${v.team} team has your case`,
    preheader: `They’ll reply by ${v.due}.`,
    blocks: [
      { kind: 'h', text: `Our ${v.team} team has your case` },
      { kind: 'p', text: md`Hi ${v.firstName}, your case needs our ${v.team} team, so we’ve passed it to them with everything you’ve sent. They’ll reply by ${v.due}.` },
    ],
  }),
});

const J09 = define({
  ...row('J09', 'Scam report received', 'Now', 'Reporter', 'An “Is this really NaiView?” report with an email; answered within 1 working day'),
  sample: { firstName: 'Kavya', caseId: 'C-48230', due: 'Mon 22 Dec 2026' },
  build: (v) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] We’re checking the message you sent us`,
    preheader: `We’ll tell you by ${v.due} whether it was really NaiView.`,
    blocks: [
      { kind: 'h', text: 'Thanks for checking with us' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ll look at what you sent and tell you by ${v.due} whether it really came from NaiView.` },
      { kind: 'notice', tone: 'warn', text: 'Until then, don’t click its links, pay anything or share a code. NaiView never asks for your password or sign-in code, and never asks a reviewer to pay.' },
    ],
  }),
});

const J10 = define({
  ...row('J10', 'Security report received', 'Now', 'Reporter, if they left an email', 'A report is sent from the trust center’s security form; a reply within 3 working days'),
  sample: { firstName: 'there', caseId: 'SEC-0117', title: 'Stored script in a business name field', due: '24 Dec 2026' },
  build: (v) => ({
    stream: 'support',
    label: `Case ${v.caseId}`,
    subject: `[${v.caseId}] We got your security report`,
    preheader: `Our security team will reply by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Thanks for your report' },
      { kind: 'p', text: md`Hi ${v.firstName}, our security team has your report “${v.title}” and will reply by ${v.due}.` },
      { kind: 'small', text: 'Please keep the details private until we’ve fixed it. We’ll update you on this case as we go.' },
    ],
  }),
});

/** For support agents: staff-only emails that open the staff console. */
const AGENT = { firstName: 'Neha', caseId: 'C-48213', from: 'Kavya Nair', about: 'Can’t download my GST invoice' };

const J11 = define({
  ...row('J11', 'Case assigned to you', 'Now', 'Support agent', 'A case is assigned'),
  sample: { ...AGENT, priority: 'Normal', due: 'Mon 22 Dec 2026, 1:00 pm IST' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `[${v.caseId}] Assigned to you: ${v.about}`,
    preheader: `Reply by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'A case is yours' },
      { kind: 'facts', rows: [['Case', v.caseId], ['From', v.from], ['About', v.about], ['Priority', v.priority], ['Reply by', v.due]] },
      { kind: 'button', label: 'Open the case', href: at(ctx.adminUrl, `/support/cases/${v.caseId}`) },
    ],
  }),
});

const J12 = define({
  ...row('J12', '{name} replied', 'Now', 'Assigned agent', 'The requester answers'),
  sample: { ...AGENT, reply: 'Here’s the screenshot. The business is Northwind Traders.', due: 'Mon 22 Dec 2026, 5:00 pm IST' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `[${v.caseId}] ${v.from} replied`,
    preheader: `“${excerpt(v.reply)}”`,
    blocks: [
      { kind: 'h', text: 'A new reply on your case' },
      { kind: 'quote', body: v.reply, by: v.from },
      { kind: 'facts', rows: [['Reply by', v.due]] },
      { kind: 'button', label: 'Open the case', href: at(ctx.adminUrl, `/support/cases/${v.caseId}`) },
    ],
  }),
});

const J13 = define({
  ...row('J13', 'Reply due in 1 hour', 'Now', 'Assigned agent and support lead', 'The reply-time target is about to pass'),
  sample: { ...AGENT, agent: 'Neha Pillai', waiting: 'Since 21 Dec 2026, 1:00 pm IST', due: '22 Dec 2026, 1:00 pm IST' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `[${v.caseId}] Reply due in 1 hour`,
    preheader: `${v.about}. Assigned to ${v.agent}.`,
    blocks: [
      { kind: 'h', text: 'A reply is due in 1 hour' },
      { kind: 'facts', rows: [['Case', v.caseId], ['Assigned to', v.agent], ['Waiting', v.waiting], ['Reply due', v.due]] },
      { kind: 'button', label: 'Open the case', href: at(ctx.adminUrl, `/support/cases/${v.caseId}`) },
    ],
  }),
});

const J14 = define({
  ...row('J14', 'Cases moved to you', 'Now', 'New agent', 'A teammate leaves or hands over'),
  sample: { firstName: 'Neha', from: 'Imran Sheikh', count: 3, cases: ['C-48190 · Refund for a double charge', 'C-48201 · Review link not working', 'C-48207 · Change of business name'] },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `${plural(v.count, 'case')} moved to you from ${v.from}`,
    preheader: v.cases[0] ?? '',
    blocks: [
      { kind: 'h', text: 'Cases moved to you' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.from}’s open cases are yours now. Each keeps its history and its reply-time target.` },
      { kind: 'list', items: v.cases.map((c) => md`${c}`) },
      { kind: 'button', label: 'Open your cases', href: at(ctx.adminUrl, '/support?show=mine') },
    ],
  }),
});

export const emailsJ = { J01, J02, J03, J04, J05, J06, J07, J08, J09, J10, J11, J12, J13, J14 };
