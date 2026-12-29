import { at, define, inventory, lit, md, only, plural, usd } from '../kit';

const row = inventory('H');

/** A demo email goes to the buyer and to the host; each sees the other's name. */
const DEMO = {
  firstName: 'Kavya',
  other: 'Rahul Verma of Brightdesk Labs',
  product: 'LedgerLeaf',
  when: 'Tue 23 Dec 2026, 3:00 pm IST',
  length: '30 minutes',
  forHost: false,
  path: '/account/demos/4k2p7m9xqa',
};
const demoStream = (forHost: boolean) => (forHost ? 'business' : 'account') as 'business' | 'account';

const H01 = define({
  ...row('H01', 'New lead', 'Now', 'The owners and admins', 'A buyer asks for a demo or a pricing call'),
  sample: { firstName: 'Rahul', product: 'LedgerLeaf', name: 'Kavya Nair', company: 'Northwind Traders', wants: 'Product demo', path: '/business/listings/ledgerleaf/leads/6C3H2K' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `New request for ${v.product}: ${v.wants.toLowerCase()}`,
    preheader: `${v.name} wants to hear from you.`,
    blocks: [
      { kind: 'h', text: 'A new request' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.name} asked for a ${v.wants.toLowerCase()} of ${v.product} on NaiView.` },
      { kind: 'facts', rows: [['Wants', v.wants], ['Company', v.company]] },
      { kind: 'button', label: 'Open the request', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'Their email and message are in the request. Use them only for this request; they can withdraw it, and then the details go.' },
    ],
  }),
});

const H02 = define({
  ...row('H02', 'Lead refunded', 'Later', 'Owner', 'A duplicate, fake contact or out-of-scope lead within 7 days'),
  sample: { firstName: 'Nikhil', leadId: 'L-6C3H', amount: 40, reason: 'The same person asked twice in one week' },
  build: (v) => ({
    stream: 'billing',
    subject: `We refunded lead ${v.leadId}`,
    preheader: `${usd(v.amount)} off your next bill.`,
    why: 'You get this because you manage billing for a business on NaiView.',
    blocks: [
      { kind: 'h', text: 'Lead refunded' },
      { kind: 'p', text: md`Hi ${v.firstName}, we checked lead ${v.leadId} and agree it shouldn’t count. ${usd(v.amount)} comes off your next bill.` },
      { kind: 'facts', rows: [['Lead', v.leadId], ['Why', v.reason], ['Refund', usd(v.amount)]] },
    ],
  }),
});

const H03 = define({
  ...row('H03', 'Your request was sent', 'Now', 'Buyer', 'A buyer asks a business for a demo or a pricing call'),
  sample: { firstName: 'Kavya', business: 'Brightdesk Labs', product: 'LedgerLeaf', wants: 'product demo', opens: 'Mon 22 Dec 2026, 9:00 am IST' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `${v.business} has your request about ${v.product}`,
    preheader: 'They reply to you by email.',
    blocks: [
      { kind: 'h', text: 'Your request is sent' },
      { kind: 'p', text: md`Hi ${v.firstName}, we sent ${v.business} your request for a ${v.wants} of ${v.product}. They reply to you by email.` },
      ...only(!!v.opens, { kind: 'p', text: md`They’re closed now, and answer again from ${v.opens}.` }),
      { kind: 'small', text: 'We shared your name, your email and the details you gave, and nothing else. Withdraw the request any time, and they lose your details.' },
      { kind: 'button', label: 'See your requests', href: at(ctx.siteUrl, '/account/requests') },
    ],
  }),
});

const H04 = define({
  ...row('H04', 'Your demo is booked', 'Live', 'Buyer', 'The buyer books'),
  sample: DEMO,
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Your ${v.product} demo is booked for ${v.when}`,
    preheader: `${v.length} with ${v.other}.`,
    blocks: [
      { kind: 'h', text: 'Your demo is booked' },
      { kind: 'facts', rows: [['When', v.when], ['Length', v.length], ['With', v.other], ['How', 'Video call']] },
      { kind: 'p', text: 'The booking has the Join button. It opens 1 hour before.' },
      { kind: 'button', label: 'Add to your calendar', href: at(ctx.siteUrl, `${v.path}/calendar.ics`) },
      { kind: 'button2', label: 'Move or cancel', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const H05 = define({
  ...row('H05', 'New demo booked', 'Live', 'Host', 'The buyer books'),
  sample: { ...DEMO, firstName: 'Rahul', other: 'Kavya Nair of Northwind Traders', forHost: true, wants: 'GST filing for two GSTINs', path: '/business/demos/4k2p7m9xqa' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `New ${v.product} demo: ${v.when}`,
    preheader: `With ${v.other}.`,
    blocks: [
      { kind: 'h', text: 'A buyer booked a demo' },
      { kind: 'facts', rows: [['When', v.when], ['Length', v.length], ['With', v.other], ['Wants to see', v.wants]] },
      { kind: 'button', label: 'Open the booking', href: at(ctx.siteUrl, v.path) },
      { kind: 'button2', label: 'Add to your calendar', href: at(ctx.siteUrl, `${v.path}/calendar.ics`) },
      { kind: 'small', text: 'Their email is in the booking. Use it only for this demo.' },
    ],
  }),
});

const H06 = define({
  ...row('H06', 'Demo tomorrow', 'Live', 'Buyer and host', '24 hours before'),
  sample: DEMO,
  build: (v, ctx) => ({
    stream: demoStream(v.forHost),
    subject: `Tomorrow: ${v.product} demo with ${v.other}`,
    preheader: v.when,
    blocks: [
      { kind: 'h', text: 'Your demo is tomorrow' },
      { kind: 'p', text: md`Hi ${v.firstName}, your ${v.product} demo with ${v.other} is on ${v.when}, for ${v.length}.` },
      { kind: 'button', label: 'Open the booking', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'Can’t make it? Move or cancel it from the booking, so the other side knows.' },
    ],
  }),
});

const H07 = define({
  ...row('H07', 'Demo in 1 hour', 'Live', 'Buyer and host', '1 hour before'),
  sample: DEMO,
  build: (v, ctx) => ({
    stream: demoStream(v.forHost),
    subject: `In 1 hour: ${v.product} demo with ${v.other}`,
    preheader: v.when,
    blocks: [
      { kind: 'h', text: 'Your demo starts in 1 hour' },
      { kind: 'p', text: md`Hi ${v.firstName}, your ${v.product} demo with ${v.other} starts at ${v.when}.` },
      { kind: 'button', label: 'Join the call', href: at(ctx.siteUrl, `${v.path}/join`) },
      { kind: 'button2', label: 'Open the booking', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

/** "You" starts a sentence; after "Hi Kavya," it is "you". */
const inSentence = (by: string): string => (by === 'You' ? 'you' : by);

const H08 = define({
  ...row('H08', 'Demo moved', 'Live', 'Buyer and host', 'Either side reschedules'),
  sample: { ...DEMO, by: 'Rahul Verma', was: 'Tue 23 Dec 2026, 3:00 pm IST', when: 'Wed 24 Dec 2026, 11:00 am IST' },
  build: (v, ctx) => ({
    stream: demoStream(v.forHost),
    subject: `Your ${v.product} demo moved to ${v.when}`,
    preheader: `${v.by} moved it.`,
    blocks: [
      { kind: 'h', text: 'Your demo has moved' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${inSentence(v.by)} moved your ${v.product} demo.` },
      { kind: 'facts', rows: [['Was', v.was], ['Now', v.when], ['With', v.other]] },
      { kind: 'button', label: 'Update your calendar', href: at(ctx.siteUrl, `${v.path}/calendar.ics`) },
      { kind: 'button2', label: 'Move or cancel', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const H09 = define({
  ...row('H09', 'Demo cancelled', 'Live', 'Buyer and host', 'Either side cancels'),
  sample: { ...DEMO, by: 'Rahul Verma', note: 'Sorry, I’m unwell. Could we find another day this week?' },
  build: (v, ctx) => ({
    stream: demoStream(v.forHost),
    subject: `Your ${v.product} demo on ${v.when} is cancelled`,
    preheader: `${v.by} cancelled it.`,
    blocks: [
      { kind: 'h', text: 'Your demo is cancelled' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${inSentence(v.by)} cancelled your ${v.product} demo.` },
      ...only(!!v.note, { kind: 'quote', body: v.note, by: v.by }),
      { kind: 'button', label: v.forHost ? 'Open the booking' : 'Book another time', href: at(ctx.siteUrl, v.path) },
      { kind: 'button2', label: 'Take it off your calendar', href: at(ctx.siteUrl, `${v.path}/calendar.ics`) },
    ],
  }),
});

const ORDER = { orderId: 'O-7Q2M', item: 'LedgerLeaf Pro, 1 year, 5 users', seller: 'Brightdesk Labs', buyer: 'Kavya Nair', amount: 120, due: '22 Dec 2026, 4:30 pm IST' };

const H10 = define({
  ...row('H10', 'Order confirmed', 'Later', 'Buyer', 'A marketplace purchase'),
  sample: { ...ORDER, firstName: 'Kavya', paidWith: 'UPI' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Order ${v.orderId}: ${v.item}`,
    preheader: `${v.seller} will give you access by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your order is confirmed' },
      { kind: 'facts', rows: [['Order', v.orderId], ['Item', v.item], ['Seller', v.seller], ['Paid', `${usd(v.amount)} by ${v.paidWith}`]] },
      { kind: 'p', text: md`${v.seller} has until ${v.due} to give you access. If they don’t, we refund you in full, automatically.` },
      { kind: 'button', label: 'See your order', href: at(ctx.siteUrl, `/account/orders/${v.orderId}`) },
      { kind: 'small', text: 'Not as described? You can ask for a refund within 14 days.' },
    ],
  }),
});

const H11 = define({
  ...row('H11', 'New order: give access within 24 hours', 'Later', 'Seller', 'A marketplace purchase'),
  sample: { ...ORDER, firstName: 'Nikhil' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `New order ${v.orderId}: give access by ${v.due}`,
    preheader: `${v.buyer} bought ${v.item}.`,
    blocks: [
      { kind: 'h', text: 'A new order' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.buyer} bought ${v.item} for ${usd(v.amount)}. Give them access by ${v.due}, or we refund them automatically.` },
      { kind: 'button', label: 'Give access', href: at(ctx.siteUrl, `/business/orders/${v.orderId}`) },
    ],
  }),
});

const H12 = define({
  ...row('H12', 'Refunded: access not given', 'Later', 'Buyer and seller', '24 hours pass without access'),
  sample: { ...ORDER, firstName: 'Kavya', forSeller: false },
  build: (v) => ({
    stream: 'billing',
    subject: `Order ${v.orderId} refunded: access wasn’t given in time`,
    preheader: `${usd(v.amount)}, in full.`,
    blocks: [
      { kind: 'h', text: 'Order refunded' },
      {
        kind: 'p',
        text: v.forSeller
          ? md`Hi ${v.firstName}, ${v.buyer} didn’t get access to ${v.item} within 24 hours, so we refunded their ${usd(v.amount)} in full.`
          : md`Hi ${v.firstName}, ${v.seller} didn’t give you access to ${v.item} within 24 hours, so we refunded your ${usd(v.amount)} in full.`,
      },
      ...only(!v.forSeller, { kind: 'small', text: 'Refunds usually reach you within 5 to 7 working days, depending on your bank.' }),
    ],
  }),
});

const H13 = define({
  ...row('H13', 'Refund requested', 'Later', 'Seller', '“Not as described”, within 14 days'),
  sample: { ...ORDER, firstName: 'Nikhil', reason: 'The listing says it files for two GSTINs. This plan files for only one.', replyBy: '26 Dec 2026' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.buyer} asked for a refund on order ${v.orderId}`,
    preheader: `Send your side by ${v.replyBy}.`,
    blocks: [
      { kind: 'h', text: 'A refund request' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.buyer} says ${v.item} isn’t as described:` },
      { kind: 'quote', body: v.reason, by: v.buyer },
      { kind: 'facts', rows: [['Order', v.orderId], ['Amount', usd(v.amount)], ['Send your side by', v.replyBy]] },
      { kind: 'p', text: 'A NaiView moderator decides, and both of you get the reasons.' },
      { kind: 'button', label: 'Respond', href: at(ctx.siteUrl, `/business/orders/${v.orderId}/dispute`) },
    ],
  }),
});

const H14 = define({
  ...row('H14', 'Dispute decided', 'Later', 'Buyer and seller', 'Full, partial or no refund, with reasons'),
  sample: { ...ORDER, firstName: 'Kavya', refund: 60, reasons: 'The listing promised two GSTINs. The plan sold covers one, so half the price is refunded.' },
  build: (v) => ({
    stream: 'billing',
    subject: `Order ${v.orderId}: the dispute is decided`,
    preheader: v.refund === 0 ? 'No refund.' : v.refund === v.amount ? 'Full refund.' : `${usd(v.refund)} refunded.`,
    blocks: [
      { kind: 'h', text: 'The dispute is decided' },
      { kind: 'p', text: md`Hi ${v.firstName}, a NaiView moderator decided the dispute about ${v.item}.` },
      { kind: 'facts', rows: [['Order', v.orderId], ['Paid', usd(v.amount)], ['Refund', v.refund === 0 ? 'None' : usd(v.refund)]] },
      { kind: 'notice', tone: 'info', text: lit(v.reasons) },
    ],
  }),
});

const H15 = define({
  ...row('H15', 'Payout sent', 'Later', 'Seller', 'Money leaves for the seller’s bank'),
  sample: { firstName: 'Nikhil', amount: 1860, account: 'Bank account ending 4821', arrives: '24 Dec 2026', covers: '14 orders, 1–15 Dec 2026', payoutId: 'PO-2201' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Payout of ${usd(v.amount)} sent`,
    preheader: `Arrives by ${v.arrives}.`,
    why: 'You get this because you sell on the NaiView marketplace.',
    blocks: [
      { kind: 'h', text: 'Your payout is on its way' },
      { kind: 'facts', rows: [['Amount', usd(v.amount)], ['To', v.account], ['Arrives by', v.arrives], ['Covers', v.covers]] },
      { kind: 'button', label: 'See the payout', href: at(ctx.siteUrl, `/business/payouts/${v.payoutId}`) },
    ],
  }),
});

const H16 = define({
  ...row('H16', 'Payout on hold', 'Later', 'Seller', 'A dispute is open'),
  sample: { firstName: 'Nikhil', amount: 120, orderId: 'O-7Q2M' },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `${usd(v.amount)} of your payout is on hold`,
    preheader: `Until the dispute on order ${v.orderId} is decided.`,
    why: 'You get this because you sell on the NaiView marketplace.',
    blocks: [
      { kind: 'h', text: 'Part of your payout is on hold' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’re holding ${usd(v.amount)} while the dispute on order ${v.orderId} is open. When it’s decided, the money goes to you or back to the buyer.` },
      { kind: 'button', label: 'See the dispute', href: at(ctx.siteUrl, `/business/orders/${v.orderId}/dispute`) },
    ],
  }),
});

const H17 = define({
  ...row('H17', 'Your NaiView proposal', 'Live', 'Business contact who agreed to emails', 'Sales sends a proposal; valid 14 days; accept or decline from a private link'),
  sample: {
    firstName: 'Nikhil', business: 'Brightdesk Labs', plan: 'Scale, paid yearly', price: 9000, yearly: true, discount: 10, products: 12, valid: '4 Jan 2027', rep: 'Ishaan Rao',
    path: '/proposals/PP-8D4N2K.3f9a1c7e5b2d8046a1c3e5f708192a3b',
  },
  build: (v, ctx) => ({
    stream: 'billing',
    subject: `Your NaiView proposal for ${v.business}`,
    preheader: `${v.plan}. Valid until ${v.valid}.`,
    why: 'You get this because you agreed to hear from NaiView sales by email.',
    blocks: [
      { kind: 'h', text: 'Your proposal' },
      { kind: 'p', text: md`Hi ${v.firstName}, here’s the plan we discussed for ${v.business}.` },
      {
        kind: 'facts',
        rows: [
          ['Plan', v.plan],
          ['Covers', plural(v.products, 'product')],
          ['Price', `${usd(v.price)} ${v.yearly ? 'a year, the price of 10 months' : 'a month'}${v.discount ? `, with ${v.discount}% off` : ''}`],
          ['GST', '18% added for an Indian GSTIN'],
          ['Valid until', v.valid],
        ],
      },
      { kind: 'button', label: 'Read and answer', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'What this plan never buys: ratings, review removals, badges or faster moderation.' },
      { kind: 'small', text: 'You pay nothing on that page. If you accept, NaiView will be in touch to set up payment. To stop hearing from us, decline there and tick “Don’t contact me again”.' },
      { kind: 'sign', text: `${v.rep} · NaiView sales` },
    ],
  }),
});

const H18 = define({
  ...row('H18', 'A request is yours', 'Now', 'The teammate it goes to', 'An owner, an admin or a rule gives them a buyer’s request'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', name: 'Kavya Nair', company: 'Northwind Traders', wants: 'Product demo', path: '/business/listings/ledgerleaf/leads/6C3H2K', answerBy: 'Tue 23 Dec 2026, 3:15 pm IST' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Yours to answer: ${v.wants.toLowerCase()} of ${v.product}`,
    preheader: `${v.name} is waiting to hear from you.`,
    blocks: [
      { kind: 'h', text: 'A request is yours' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.name} asked for a ${v.wants.toLowerCase()} of ${v.product}. It’s on your list in My day.` },
      { kind: 'facts', rows: [['Wants', v.wants], ['Company', v.company]] },
      ...only(!!v.answerBy, { kind: 'p', text: md`Open it and press I’ve got this by ${v.answerBy}, or it goes to the next person.` }),
      { kind: 'button', label: 'Open your request', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'Their email and message are in the request. Use them only for this request.' },
    ],
  }),
});

const H19 = define({
  ...row('H19', 'Did your demo happen?', 'Live', 'Buyer', '2 hours after a booked demo ends'),
  sample: { ...DEMO, business: 'Brightdesk Labs' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Did your ${v.product} demo happen?`,
    preheader: `With ${v.business}. One tap.`,
    blocks: [
      { kind: 'h', text: 'Did your demo happen?' },
      { kind: 'p', text: md`Hi ${v.firstName}, did your demo with ${v.business} happen on ${v.when}?` },
      { kind: 'button', label: 'Answer yes or no', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: md`${v.business} sees your answer. If you don’t answer in 7 days, we go by what they say.` },
    ],
  }),
});

export const emailsH = { H01, H02, H03, H04, H05, H06, H07, H08, H09, H10, H11, H12, H13, H14, H15, H16, H17, H18, H19 };
