import { at, define, inventory, lit, md, usd } from '../kit';

const row = inventory('I');

/** Billing emails that aren't a payment record say why the reader gets them. */
const MANAGES = 'You get this because you manage billing for a business on NaiView.';
const BILL = { firstName: 'Nikhil', business: 'Brightdesk Labs', plan: 'Growth', price: 600, method: 'UPI AutoPay' };
/** An Indian GSTIN adds 18% GST. */
const gst = (n: number) => Math.round(n * 18) / 100;

const I01 = define({
  ...row('I01', 'Welcome to {plan}', 'Later', 'Owner', 'A paid plan starts; first receipt'),
  sample: { ...BILL, next: '21 Jan 2027', receiptPath: '/business/billing/receipts/RC-1042' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on NaiView ${v.plan}`,
    preheader: `${usd(v.price + gst(v.price))} paid. Next charge ${v.next}.`,
    blocks: [
      { kind: 'h', text: `Welcome to ${v.plan}` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} is on the ${v.plan} plan now. Here’s your first payment.` },
      { kind: 'facts', rows: [['Plan', `${v.plan}, ${usd(v.price)} a month`], ['GST (18%)', usd(gst(v.price))], ['Paid', usd(v.price + gst(v.price))], ['Next charge', v.next]] },
      { kind: 'button', label: 'Open your business account', href: at(ctx.siteUrl, '/business') },
      { kind: 'button2', label: 'Download the receipt', href: at(ctx.siteUrl, v.receiptPath) },
      { kind: 'small', text: 'A plan adds tools. It never changes a rating or hides a review.' },
    ],
  }),
});

const I02 = define({
  ...row('I02', 'Payment receipt', 'Later', 'Owner', 'Each payment'),
  sample: { ...BILL, receiptId: 'RC-1043', date: '21 Jan 2027', period: '21 Jan to 20 Feb 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Receipt ${v.receiptId}: ${usd(v.price + gst(v.price))} for NaiView ${v.plan}`,
    preheader: `Paid on ${v.date} by ${v.method}.`,
    blocks: [
      { kind: 'h', text: 'Payment received' },
      { kind: 'facts', rows: [['Receipt', v.receiptId], ['Plan', `${v.plan}, ${v.period}`], ['Amount', usd(v.price)], ['GST (18%)', usd(gst(v.price))], ['Total', usd(v.price + gst(v.price))], ['Paid with', v.method]] },
      { kind: 'button', label: 'Download the receipt', href: at(ctx.siteUrl, `/business/billing/receipts/${v.receiptId}`) },
    ],
  }),
});

const I03 = define({
  ...row('I03', 'Your GST invoice', 'Later', 'Owner', 'Month end, with GST and the rupee value'),
  sample: { ...BILL, invoiceId: 'NV/26-27/0412', month: 'December 2026', gstin: '27ABCDE1234F1Z5', rate: 84.2 },
  build: (v, ctx) => {
    const total = v.price + gst(v.price);
    const inr = (total * v.rate).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      stream: 'billing',
      subject: `Your GST invoice for ${v.month}`,
      preheader: `${v.invoiceId} · ${usd(total)}`,
      blocks: [
        { kind: 'h', text: 'Your GST invoice' },
        { kind: 'p', text: md`Hi ${v.firstName}, the tax invoice for ${v.business} for ${v.month} is ready.` },
        {
          kind: 'facts',
          rows: [
            ['Invoice', v.invoiceId],
            ['Your GSTIN', v.gstin],
            ['Taxable value', usd(v.price)],
            ['GST (18%)', usd(gst(v.price))],
            ['Total', usd(total)],
            ['In rupees', `₹${inr} at ₹${v.rate.toFixed(2)} per US dollar`],
          ],
        },
        { kind: 'button', label: 'Download the invoice', href: at(ctx.siteUrl, `/business/billing/invoices?id=${encodeURIComponent(v.invoiceId)}`) },
      ],
    };
  },
});

const I04 = define({
  ...row('I04', 'Upcoming charge (proposed)', 'Later', 'Owner', '24 hours before a UPI AutoPay or card charge, as RBI requires for recurring payments'),
  sample: { ...BILL, on: '21 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `NaiView will charge ${usd(v.price + gst(v.price))} on ${v.on}`,
    preheader: `${v.plan} plan, by ${v.method}.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'A charge is coming up' },
      { kind: 'facts', rows: [['Amount', `${usd(v.price + gst(v.price))}, GST included`], ['On', v.on], ['Using', v.method], ['For', `${v.business}, ${v.plan} plan`]] },
      { kind: 'p', text: 'There’s nothing to do. To change or cancel, go to billing before then.' },
      { kind: 'button2', label: 'Manage billing', href: at(ctx.siteUrl, '/business/billing') },
    ],
  }),
});

const I05 = define({
  ...row('I05', 'Payment failed', 'Later', 'Owner', '7 days’ grace before paid tools stop'),
  sample: { ...BILL, reason: 'The bank declined the payment', due: '28 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `We couldn’t take payment for ${v.business}`,
    preheader: `Update it by ${v.due} to keep your paid tools.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your payment didn’t go through' },
      { kind: 'p', text: md`Hi ${v.firstName}, we couldn’t charge ${usd(v.price + gst(v.price))} to ${v.method}.` },
      { kind: 'facts', rows: [['Why', v.reason], ['Fix by', v.due]] },
      { kind: 'p', text: md`After ${v.due}, paid tools pause. Your page, reviews and replies stay public either way.` },
      { kind: 'button', label: 'Update payment method', href: at(ctx.siteUrl, '/business/billing/payment') },
    ],
  }),
});

const I06 = define({
  ...row('I06', 'Paid tools paused', 'Later', 'Owner', 'Grace ends; the page, reviews and replies stay public'),
  sample: BILL,
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Paid tools for ${v.business} are paused`,
    preheader: 'Pay to turn them back on. Your page stays public.',
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Paid tools are paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, we still couldn’t take payment for the ${v.plan} plan, so its tools are paused. Your page, reviews and replies stay public, and you can still reply to reviews.` },
      { kind: 'button', label: 'Pay and turn them back on', href: at(ctx.siteUrl, '/business/billing/payment') },
    ],
  }),
});

const I07 = define({
  ...row('I07', 'Plan upgraded', 'Later', 'Owner', 'Pro-rated charge'),
  sample: { ...BILL, to: 'Scale', toPrice: 1000, today: 266.67, daysLeft: 20 },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on NaiView ${v.to} now`,
    preheader: `${usd(v.today + gst(v.today))} charged today for the rest of this month.`,
    blocks: [
      { kind: 'h', text: `Upgraded to ${v.to}` },
      { kind: 'p', text: md`Hi ${v.firstName}, you moved from ${v.plan} to ${v.to}. Today’s charge covers only the ${v.daysLeft} days left in this billing month.` },
      { kind: 'facts', rows: [['Charged today', `${usd(v.today)} + ${usd(gst(v.today))} GST`], ['From next month', `${usd(v.toPrice)} a month + GST`]] },
      { kind: 'button2', label: 'See billing', href: at(ctx.siteUrl, '/business/billing') },
    ],
  }),
});

const I08 = define({
  ...row('I08', 'Change scheduled', 'Later', 'Owner', 'A downgrade or cancellation at the period’s end'),
  sample: { ...BILL, to: 'Starter', on: '21 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} moves to ${v.to} on ${v.on}`,
    preheader: `You keep ${v.plan} until then.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your plan change is booked' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} moves from ${v.plan} to ${v.to} on ${v.on}. You keep everything in ${v.plan} until then.` },
      { kind: 'button2', label: 'Undo this change', href: at(ctx.siteUrl, '/business/billing') },
    ],
  }),
});

const I09 = define({
  ...row('I09', 'Plan ended', 'Later', 'Owner', 'The period ends after a cancellation'),
  sample: BILL,
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business} is on the Free plan now`,
    preheader: `Your ${v.plan} plan has ended.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: `Your ${v.plan} plan has ended` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} is on the Free plan now. Your page, reviews and replies stay public, and you can still reply to reviews.` },
      { kind: 'button', label: 'See plans', href: at(ctx.siteUrl, '/business/billing/plans') },
    ],
  }),
});

const I10 = define({
  ...row('I10', 'Card expiring (proposed)', 'Later', 'Owner', '30 days before'),
  sample: { ...BILL, card: 'Card ending 4242', expires: '31 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `The card for NaiView expires on ${v.expires}`,
    preheader: `${v.card}. Update it to keep ${v.plan}.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your card is expiring' },
      { kind: 'p', text: md`Hi ${v.firstName}, the card that pays for ${v.business}’s ${v.plan} plan expires on ${v.expires}.` },
      { kind: 'facts', rows: [['Card', v.card]] },
      { kind: 'button', label: 'Update your card', href: at(ctx.siteUrl, '/business/billing/payment') },
    ],
  }),
});

const I11 = define({
  ...row('I11', 'Refund issued', 'Later', 'Owner', 'A refund is paid'),
  sample: { ...BILL, amount: 708, to: 'The UPI account that paid', reason: 'Charged twice for December' },
  build: (v) => ({
    stream: 'billing',
    subject: `We refunded ${usd(v.amount)} to ${v.business}`,
    preheader: v.reason,
    blocks: [
      { kind: 'h', text: 'Refund issued' },
      { kind: 'facts', rows: [['Amount', usd(v.amount)], ['To', v.to], ['Why', v.reason]] },
      { kind: 'small', text: 'Refunds usually arrive within 5 to 7 working days, depending on your bank.' },
    ],
  }),
});

const I12 = define({
  ...row('I12', 'Credit note issued', 'Later', 'Owner', 'A credit note is raised'),
  sample: { ...BILL, noteId: 'CN/26-27/0031', invoiceId: 'NV/26-27/0412', amount: 118, reason: 'Two days of downtime in December' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Credit note ${v.noteId}: ${usd(v.amount)} off your next bill`,
    preheader: v.reason,
    blocks: [
      { kind: 'h', text: 'A credit on your account' },
      { kind: 'facts', rows: [['Credit note', v.noteId], ['Against invoice', v.invoiceId], ['Amount', usd(v.amount)], ['Why', v.reason]] },
      { kind: 'p', text: 'It comes off your next bill automatically.' },
      { kind: 'button2', label: 'Download the credit note', href: at(ctx.siteUrl, `/business/billing/invoices?id=${encodeURIComponent(v.noteId)}`) },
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
  ...row('I15', 'Yearly renewal in 30 days (proposed)', 'Later', 'Owner', '30 days before a yearly plan renews'),
  sample: { ...BILL, plan: 'Scale', yearly: 10000, on: '20 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${v.business}’s NaiView plan renews on ${v.on}`,
    preheader: `${usd(v.yearly)} a year + GST.`,
    why: MANAGES,
    blocks: [
      { kind: 'h', text: 'Your yearly plan renews in 30 days' },
      { kind: 'facts', rows: [['Plan', `${v.plan}, yearly`], ['Renews on', v.on], ['Amount', `${usd(v.yearly)} + ${usd(gst(v.yearly))} GST`], ['Using', v.method]] },
      { kind: 'p', text: 'To keep it, there’s nothing to do. To change or cancel, do it before the renewal date.' },
      { kind: 'button2', label: 'Change or cancel', href: at(ctx.siteUrl, '/business/billing') },
    ],
  }),
});

export const emailsI = { I01, I02, I03, I04, I05, I06, I07, I08, I09, I10, I11, I12, I13, I14, I15 };
