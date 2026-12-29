import { at, define, inventory, link, lit, md, only, plural, usd } from '../kit';
import type { Block } from '../layout';

const row = inventory('I');

/** Billing emails that aren't a payment record say why the reader gets them. */
const MANAGES = 'You get this because you manage billing for a business on NaiView.';
/** Amounts are whole cents. `taxCents` is 0 outside India and without a GSTIN, and then no line mentions GST. */
/** Each business's billing page has its own address: /business/billing/{its id}. */
const PAGE = '/business/billing/01942b7e-8a3c-7d2e-9f10-2a3b4c5d6e7f';
const BILL = { firstName: 'Nikhil', business: 'Brightdesk Labs', plan: 'Growth', netCents: 60000, taxCents: 10800, method: 'Card ending 4242', billingPath: PAGE };
const cents = (n: number) => usd(n / 100);
const total = (v: { netCents: number; taxCents: number }) => cents(v.netCents + v.taxCents);
const amounts = (v: { netCents: number; taxCents: number }, last = 'Total'): [string, string][] =>
  v.taxCents ? [['Amount', cents(v.netCents)], ['GST (18%)', cents(v.taxCents)], [last, total(v)]] : [[last, total(v)]];
const withTax = (v: { taxCents: number }) => (v.taxCents ? ', GST included' : '');
const INVOICE = { invoice: 'NV/26-27/0412', invoicePath: `${PAGE}/invoices/NV-26-27-0412` };

const I01 = define({
  ...row('I01', 'Welcome to {plan}', 'Live', 'Owner and billing', 'A paid plan starts; it is the first receipt too'),
  sample: { ...BILL, ...INVOICE, next: '21 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on NaiView ${v.plan}`,
    preheader: `${total(v)} paid. It renews on ${v.next}.`,
    blocks: [
      { kind: 'h', text: `Welcome to ${v.plan}` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} is on the ${v.plan} plan now.` },
      { kind: 'facts', rows: [...amounts(v, 'Paid'), ['Paid with', v.method], ['Invoice', v.invoice], ['Renews on', v.next]] },
      { kind: 'button', label: 'Open the invoice', href: at(ctx.siteUrl, v.invoicePath) },
      { kind: 'button2', label: 'See billing', href: at(ctx.siteUrl, v.billingPath) },
      { kind: 'small', text: 'A plan adds tools. It never changes a rating or hides a review.' },
    ],
  }),
});

/** Paid twice: said plainly in the receipt, with what happens next. */
const twice = (extra: boolean): Block[] => only(extra, { kind: 'notice', tone: 'info', text: 'This was paid twice, so nothing was owed. We’ve opened a refund for all of it, and there’s nothing for you to do.' });

const I02 = define({
  ...row('I02', 'Payment receipt', 'Live', 'Owner and billing', 'A renewal is paid by a business with no GSTIN'),
  sample: { ...BILL, ...INVOICE, taxCents: 0, date: '21 Jan 2027', next: '21 Feb 2027', extra: false },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${total(v)} paid for NaiView ${v.plan}`,
    preheader: `${v.invoice}, paid on ${v.date}.`,
    blocks: [
      { kind: 'h', text: 'Payment received' },
      { kind: 'facts', rows: [['Invoice', v.invoice], ['Plan', v.plan], ...amounts(v), ['Paid with', v.method], ...(v.extra ? [] : [['Renews on', v.next] as [string, string]])] },
      ...twice(v.extra),
      { kind: 'button', label: 'Open the invoice', href: at(ctx.siteUrl, v.invoicePath) },
    ],
  }),
});

const I03 = define({
  ...row('I03', 'Your GST invoice', 'Live', 'Owner and billing', 'A renewal is paid by a business with a GSTIN, in place of I02'),
  sample: { ...BILL, ...INVOICE, date: '21 Jan 2027', next: '21 Feb 2027', gstin: '27ABCDE1234F1Z5', rupees: '₹59,613.60 at ₹84.2000', extra: false },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `GST invoice ${v.invoice}: ${total(v)}`,
    preheader: `NaiView ${v.plan}, paid on ${v.date}.`,
    blocks: [
      { kind: 'h', text: 'Your GST invoice' },
      { kind: 'facts', rows: [['Invoice', v.invoice], ['Your GSTIN', v.gstin], ['Taxable value', cents(v.netCents)], ['GST (18%)', cents(v.taxCents)], ['Total', total(v)], ...(v.rupees ? [['In rupees', v.rupees] as [string, string]] : []), ['Paid with', v.method], ...(v.extra ? [] : [['Renews on', v.next] as [string, string]])] },
      ...twice(v.extra),
      { kind: 'button', label: 'Open the invoice', href: at(ctx.siteUrl, v.invoicePath) },
    ],
  }),
});

const I04 = define({
  ...row('I04', 'Upcoming charge', 'Live', 'Owner and billing', 'At least 24 hours before a renewal is charged'),
  sample: { ...BILL, on: '21 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `NaiView will charge ${total(v)} on ${v.on}`,
    preheader: `${v.plan} plan, by ${v.method}.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'A charge is coming up' },
      { kind: 'facts', rows: [['Amount', `${total(v)}${withTax(v)}`], ['On', v.on], ['Using', v.method], ['For', `${v.business}, ${v.plan} plan`]] },
      { kind: 'p', text: 'There’s nothing to do. To change or cancel, open billing before then.' },
      { kind: 'button2', label: 'Open billing', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I05 = define({
  ...row('I05', 'Payment failed', 'Live', 'Owner and billing', 'A renewal fails; paid tools stop 7 days later'),
  sample: { ...BILL, reason: 'The bank declined it', due: '28 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `We couldn’t take payment for ${v.business}`,
    preheader: `Pay by ${v.due} to keep your paid tools.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your payment didn’t go through' },
      { kind: 'p', text: md`Hi ${v.firstName}, we couldn’t charge ${total(v)} to ${v.method}.` },
      { kind: 'facts', rows: [['Why', v.reason], ['Pay by', v.due]] },
      { kind: 'p', text: md`We’ll try again before then. After ${v.due}, ${v.business} moves to Free. Your page, reviews, replies and badges stay either way.` },
      { kind: 'button', label: 'Pay now', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I06 = define({
  ...row('I06', 'Paid tools stopped', 'Live', 'Owner and billing', 'The 7 days end unpaid; the page, reviews and badges stay'),
  sample: BILL,
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on Free: the payment didn’t arrive`,
    preheader: 'Your page, reviews and badges stay as they are.',
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your paid tools have stopped' },
      { kind: 'p', text: md`Hi ${v.firstName}, we couldn’t take payment for the ${v.plan} plan, so ${v.business} is on Free now. Nothing is owed. Your page, reviews, replies, badges and data stay, and you can still reply to reviews.` },
      { kind: 'button', label: 'Choose a plan again', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I07 = define({
  ...row('I07', 'Plan upgraded', 'Live', 'Owner and billing', 'An upgrade is paid, for the days left'),
  sample: { ...BILL, ...INVOICE, from: 'Growth', plan: 'Scale', netCents: 26667, taxCents: 4800, daysLeft: 20, thenCents: 118000, next: '21 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on NaiView ${v.plan} now`,
    preheader: `${total(v)} charged today for the ${plural(v.daysLeft, 'day')} left.`,
    blocks: [
      { kind: 'h', text: `Upgraded to ${v.plan}` },
      { kind: 'p', text: md`Hi ${v.firstName}, you moved from ${v.from} to ${v.plan}. Today’s charge covers only the ${plural(v.daysLeft, 'day')} left before your plan renews.` },
      { kind: 'facts', rows: [...amounts(v, 'Charged today'), ['Paid with', v.method], ['Invoice', v.invoice], [`From ${v.next}`, `${cents(v.thenCents)}${withTax(v)}`]] },
      { kind: 'button', label: 'Open the invoice', href: at(ctx.siteUrl, v.invoicePath) },
    ],
  }),
});

const I08 = define({
  ...row('I08', 'Change scheduled', 'Live', 'Owner and billing', 'A lower plan, the other billing period or cancelling is booked'),
  sample: { ...BILL, to: 'Starter', on: '21 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} moves to ${v.to} on ${v.on}`,
    preheader: `You keep ${v.plan} until then.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your plan change is booked' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} moves from ${v.plan} to ${v.to} on ${v.on}. You keep everything in ${v.plan} until then, and you can undo this any time before.` },
      { kind: 'button2', label: 'See or undo it', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I09 = define({
  ...row('I09', 'Plan ended', 'Live', 'Owner and billing', 'A cancelled plan ends'),
  sample: BILL,
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on the Free plan now`,
    preheader: `Your ${v.plan} plan has ended.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: `Your ${v.plan} plan has ended` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} is on the Free plan now, and nothing more will be charged. Your page, reviews, replies, badges and data stay, and you can still reply to reviews.` },
      { kind: 'button2', label: 'See billing', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I10 = define({
  ...row('I10', 'Card expiring', 'Live', 'Owner and billing', '30 days before the saved card expires'),
  sample: { ...BILL, on: '31 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `The card for NaiView expires on ${v.on}`,
    preheader: `${v.method}. Change it to keep ${v.plan}.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your card is expiring' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.method} pays for ${v.business}’s ${v.plan} plan and expires on ${v.on}.` },
      { kind: 'button', label: 'Change the card', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I11 = define({
  ...row('I11', 'Refund issued', 'Live', 'Owner and billing', 'The payment company confirms a refund'),
  sample: { ...BILL, cents: 70800, to: 'Card ending 4242', reason: 'Charged twice', note: 'CN/26-27/0031', notePath: `${PAGE}/invoices/CN-26-27-0031` },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `We refunded ${cents(v.cents)} to ${v.business}`,
    preheader: `${v.reason}. Credit note ${v.note}.`,
    blocks: [
      { kind: 'h', text: 'Refund issued' },
      { kind: 'facts', rows: [['Amount', cents(v.cents)], ['To', v.to], ['Why', v.reason], ['Credit note', v.note]] },
      { kind: 'button2', label: 'Open the credit note', href: at(ctx.siteUrl, v.notePath) },
      { kind: 'small', text: 'Your bank decides how soon it shows, usually within 10 working days.' },
    ],
  }),
});

const I12 = define({
  ...row('I12', 'Invoice corrected', 'Live', 'Owner and billing', 'An invoice’s billing details are corrected, with a credit note and a new invoice'),
  sample: { ...BILL, note: 'CN/26-27/0031', notePath: `${PAGE}/invoices/CN-26-27-0031`, old: 'NV/26-27/0412', fresh: 'NV/26-27/0413', freshPath: `${PAGE}/invoices/NV-26-27-0413`, cents: 70800 },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Invoice ${v.old} is corrected`,
    preheader: `Use ${v.fresh} from now on. No money moves.`,
    blocks: [
      { kind: 'h', text: 'Your corrected invoice' },
      { kind: 'p', text: md`Hi ${v.firstName}, a credit note cancels the old invoice, and a new one has your current billing details. The total is the same, so nothing is charged or refunded.` },
      { kind: 'facts', rows: [['New invoice', v.fresh], ['Credit note', v.note], ['Replaces', v.old], ['Total', cents(v.cents)]] },
      { kind: 'button', label: 'Open the new invoice', href: at(ctx.siteUrl, v.freshPath) },
      { kind: 'button2', label: 'Open the credit note', href: at(ctx.siteUrl, v.notePath) },
    ],
  }),
});

const I13 = define({
  ...row('I13', 'Commission invoice', 'Later', 'Partner', 'Monthly referral commission'),
  sample: { firstName: 'Anjali', month: 'December 2026', customers: 3, amount: 540, paidOn: '7 Jan 2027', account: 'Bank account ending 9013', statementId: 'CM-2612' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Your NaiView commission for ${v.month}: ${usd(v.amount)}`,
    preheader: `Paid on ${v.paidOn}.`,
    why: 'You get this because you’re a NaiView referral partner.',
    blocks: [
      { kind: 'h', text: `Commission for ${v.month}` },
      { kind: 'facts', rows: [['Paying customers you referred', String(v.customers)], ['Commission', usd(v.amount)], ['Paid to', v.account], ['Paid on', v.paidOn]] },
      { kind: 'button', label: 'See the statement', href: at(ctx.siteUrl, `/partners/commission/${v.statementId}`) },
      { kind: 'small', text: 'Does something look wrong? Raise a dispute from the statement.' },
    ],
  }),
});

const I14 = define({
  ...row('I14', 'Commission dispute decided', 'Later', 'Partner', 'A dispute is decided'),
  sample: { firstName: 'Anjali', statementId: 'CM-2612', change: 180, reasons: 'Northwind Traders paid for December, so their commission belongs in this statement.' },
  build: (v) => ({
    stream: 'billing',
    subject: `Your commission dispute on ${v.statementId} is decided`,
    preheader: v.change > 0 ? `${usd(v.change)} added to your next payment.` : 'No change to your commission.',
    why: 'You get this because you’re a NaiView referral partner.',
    blocks: [
      { kind: 'h', text: 'Your dispute is decided' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve looked at your dispute about statement ${v.statementId}.` },
      { kind: 'notice', tone: v.change > 0 ? 'ok' : 'info', text: lit(v.reasons) },
      { kind: 'facts', rows: [['Change', v.change > 0 ? `${usd(v.change)} added to your next payment` : 'None']] },
    ],
  }),
});

const I15 = define({
  ...row('I15', 'Yearly renewal in 30 days', 'Live', 'Owner and billing', '30 days before a yearly plan renews'),
  sample: { ...BILL, plan: 'Scale', netCents: 1000000, taxCents: 180000, on: '20 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business}’s NaiView plan renews on ${v.on}`,
    preheader: `${total(v)} for a year${withTax(v)}.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your yearly plan renews in 30 days' },
      { kind: 'facts', rows: [['Plan', `${v.plan}, yearly`], ['Renews on', v.on], ['Amount', `${total(v)}${withTax(v)}`], ['Using', v.method]] },
      { kind: 'p', text: 'To keep it, there’s nothing to do. To change or cancel, do it before that day.' },
      { kind: 'button2', label: 'Change or cancel', href: at(ctx.siteUrl, v.billingPath) },
    ],
  }),
});

const I16 = define({
  ...row('I16', 'Refund declined', 'Live', 'Owner and billing', 'The desk turns down a refund request'),
  sample: { ...BILL, ref: 'RF-7K3M2Q', invoice: 'NV/26-27/0412', answer: 'This invoice is for the month before you cancelled, and the plan was in use then.' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Your refund request ${v.ref}`,
    preheader: `We can’t refund ${v.invoice}. Here’s why.`,
    blocks: [
      { kind: 'h', text: 'We can’t refund this payment' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve looked at your request about invoice ${v.invoice}.` },
      { kind: 'notice', tone: 'info', text: lit(v.answer) },
      { kind: 'p', text: md`Think we got this wrong? ${link('Contact support', at(ctx.siteUrl, '/support/new'))} and a person will look again.` },
    ],
  }),
});

export const emailsI = { I01, I02, I03, I04, I05, I06, I07, I08, I09, I10, I11, I12, I13, I14, I15, I16 };
