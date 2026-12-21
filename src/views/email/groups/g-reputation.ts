import { appeal, at, define, guidelines, inventory, lit, md, sign } from '../kit';

const row = inventory('G');

const G01 = define({
  ...row('G01', 'New review of {product}', 'Desk', 'Owner, admins, opted-in teammates', 'A review of the listing goes live'),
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
    stream: 'business',
    subject: `New ${v.stars}-star review of ${v.product}`,
    preheader: `“${v.title}”`,
    why: 'You asked to hear about new reviews of your products. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: `A new review of ${v.product}` },
      { kind: 'quote', stars: v.stars, title: v.title, body: v.excerpt, by: v.by },
      { kind: 'button', label: 'Reply to this review', href: at(ctx.siteUrl, v.replyPath) },
      { kind: 'small', text: 'You can reply to any review, but you can’t edit or hide one.' },
    ],
  }),
});

const G04 = define({
  ...row('G04', 'Removal request received', 'Desk', 'The requester', 'The business files one'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', requestId: 'Q-3T8B', reason: 'Not a real customer', due: '2 Jan 2027' },
  build: (v) => ({
    stream: 'trust',
    subject: `We’ve received removal request ${v.requestId}`,
    preheader: `A senior moderator will decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your removal request is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve received your request to remove a review of ${v.product}.` },
      { kind: 'facts', rows: [['Request', v.requestId], ['Reason', v.reason], ['Decision by', v.due]] },
      { kind: 'p', text: 'We’ll tell the reviewer, without saying who asked, and give them 7 days to respond. The review stays up meanwhile. If it shows personal information, we hide it straight away.' },
      { kind: 'small', text: 'A senior moderator outside our sales team decides. Your plan makes no difference.' },
      sign(`Request ${v.requestId}`),
    ],
  }),
});

const G05 = define({
  ...row('G05', 'Waiting for the reviewer', 'Desk', 'The requester', 'The reviewer has 7 days to answer'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', requestId: 'Q-3T8B', due: '28 Dec 2026' },
  build: (v) => ({
    stream: 'trust',
    subject: `Request ${v.requestId}: waiting for the reviewer`,
    preheader: `They have until ${v.due} to respond.`,
    blocks: [
      { kind: 'h', text: 'Waiting for the reviewer' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve told the reviewer about your request on their ${v.product} review, without saying who asked. They have until ${v.due} to send proof or a note.` },
      { kind: 'p', text: 'Then a senior moderator decides, usually within 3 working days, and we’ll email you.' },
      sign(`Request ${v.requestId}`),
    ],
  }),
});

const G06 = define({
  ...row('G06', 'Removal request decided', 'Desk', 'The requester', 'The request is decided'),
  sample: {
    firstName: 'Nikhil',
    product: 'LedgerLeaf',
    requestId: 'Q-3T8B',
    outcome: 'kept' as 'removed' | 'kept' | 'edit',
    reasons: 'The reviewer sent an invoice from their company dated March 2026, and the review describes their own experience.',
  },
  build: (v) => {
    const head = { removed: 'The review has been removed', kept: 'The review stays up', edit: 'The reviewer must change one part' }[v.outcome];
    return {
      stream: 'trust',
      subject: `Request ${v.requestId}: ${head.charAt(0).toLowerCase()}${head.slice(1)}`,
      preheader: 'A senior moderator has decided.',
      blocks: [
        { kind: 'h', text: head },
        { kind: 'p', text: md`Hi ${v.firstName}, a senior moderator has decided on your request about a ${v.product} review.` },
        { kind: 'notice', tone: v.outcome === 'kept' ? 'info' : 'ok', text: lit(v.reasons) },
        {
          kind: 'small',
          text:
            v.outcome === 'removed'
              ? 'A public note on the page says why.'
              : 'If you find new proof, you can file a new request. More than 5 turned down in 30 days pauses requests for 30 days.',
        },
        sign(`Request ${v.requestId}`),
      ],
    };
  },
});

const G07 = define({
  ...row('G07', 'Removal requests paused', 'Desk', 'Owner', 'More than 5 turned down in 30 days'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', count: 6, until: '20 Jan 2027' },
  build: (v) => ({
    stream: 'trust',
    subject: 'Your removal requests are paused for 30 days',
    preheader: `You can file again from ${v.until}.`,
    blocks: [
      { kind: 'h', text: 'Removal requests are paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, we turned down ${v.count} removal requests from ${v.business} in the last 30 days. After more than 5, new requests pause for 30 days.` },
      { kind: 'facts', rows: [['File again from', v.until]] },
      { kind: 'p', text: 'You can still reply to any review, and a reply is often the better answer.' },
      { kind: 'small', text: 'This doesn’t affect court orders or legal notices. Send those to grievance@naiview.com.' },
      sign(),
    ],
  }),
});

const sanction = (id: string, name: string, when: string) => row(id, name, 'Desk', 'Owner', when);

const G14 = define({
  ...sanction('G14', 'Warning', 'The first step of the sanction ladder'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'your December invites went only to customers who rated you 4 or 5 in your own survey', appealPath: '/appeals/new?c=S-2A9K', caseId: 'S-2A9K' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `A warning about how ${v.business} collects reviews`,
    preheader: 'Nothing on your page has changed.',
    blocks: [
      { kind: 'h', text: 'A warning about how you collect reviews' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. That’s review gating, and our ${guidelines(ctx)} don’t allow it.` },
      { kind: 'notice', tone: 'warn', text: 'This is a warning. Nothing on your page has changed, but if it happens again we’ll remove the reviews involved.' },
      { kind: 'p', text: 'To fix it, invite every customer, happy or not. Invites sent through NaiView always go to your whole list.' },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G15 = define({
  ...sanction('G15', 'Strike', 'The incentive policy is broken'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'customers were offered a $10 gift card for a 5-star review', removed: 9, appealPath: '/appeals/new?c=S-4F1Z', caseId: 'S-4F1Z' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `A strike for ${v.business}: rewards for reviews`,
    preheader: `We’ve removed the ${v.removed} reviews involved.`,
    blocks: [
      { kind: 'h', text: 'A strike for offering rewards for reviews' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. You can’t offer anything in return for a review, let alone a good one.` },
      { kind: 'facts', rows: [['What we did', `Removed ${v.removed} reviews, each with a public note`], ['Case', v.caseId]] },
      { kind: 'notice', tone: 'bad', text: 'If it happens again, we’ll suspend your awards and badges for 12 months.' },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G16 = define({
  ...sanction('G16', 'Invites paused for 30 days', 'A fraud ring helped the business'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', until: '20 Jan 2027', appealPath: '/appeals/new?c=S-7H3Q', caseId: 'S-7H3Q' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Review invites for ${v.business} are paused until ${v.until}`,
    preheader: 'Your page and reviews stay up.',
    blocks: [
      { kind: 'h', text: 'Your review invites are paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, our checks linked a group of fake accounts to reviews of ${v.business}, so we’ve paused your review invites until ${v.until}.` },
      { kind: 'p', text: 'Your page and published reviews stay up, and you can still reply.' },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G17 = define({
  ...sanction('G17', 'Review collection closed for a year', 'A second fraud case'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', until: '21 Dec 2027', appealPath: '/appeals/new?c=S-9P5L', caseId: 'S-9P5L' },
  build: (v, ctx) => ({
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
    alert: 'Consumer alert: we found and removed fake reviews linked to this company. Read its reviews with care.',
    appealPath: '/appeals/new?c=S-1D8X',
    caseId: 'S-1D8X',
  },
  build: (v, ctx) => ({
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
    stream: 'trust',
    subject: `We’ve suspended the ${v.product} page`,
    preheader: 'It stays public with a notice. Paid tools stop.',
    blocks: [
      { kind: 'h', text: 'Your page is suspended' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve suspended the ${v.product} page because ${v.reason}. While it’s suspended:` },
      { kind: 'list', items: ['The page stays public, with a suspension notice.', 'Published reviews stay up.', 'Paid tools and review collection stop.'] },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

export const emailsG = { G01, G04, G05, G06, G07, G14, G15, G16, G17, G18, G19 };
