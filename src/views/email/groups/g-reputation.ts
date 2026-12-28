import type { Block, EmailContext } from '../layout';
import { appeal, at, define, guidelines, inventory, link, lit, md, only, plural, sign } from '../kit';

const row = inventory('G');

const G01 = define({
  ...row('G01', 'New review of {product}', 'Now', 'Owner, admins, opted-in teammates', 'A review of the listing goes live'),
  sample: {
    product: 'LedgerLeaf',
    stars: 4,
    title: 'Quick GST filing, clunky Excel export',
    excerpt: 'We moved our 12-person finance team to LedgerLeaf in March. GST returns take half the time now. Exporting reports to Excel still needs manual clean-up.',
    by: 'Aarav S. · Manager · 11–50 people · Proof of use · invoice',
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

const OWNER = { firstName: 'Nikhil', business: 'Brightdesk Labs', product: 'LedgerLeaf' };
/** Optional business emails: the footer says why, and one click turns them off. */
const optional = (ctx: EmailContext, why: string, stopPath: string) => ({ why: `${why} Unsubscribe turns this off in one click.`, unsubscribeHref: at(ctx.siteUrl, stopPath) });

const G02 = define({
  ...row('G02', 'Urgent review alert', 'Later', 'Opted-in teammates', 'A low rating with the Reply Assistant add-on on'),
  sample: {
    product: 'LedgerLeaf',
    stars: 1,
    title: 'Invoices stuck for two days',
    excerpt: 'Since the last update, our e-invoices won’t generate. Two days and no answer from support. We have month-end filings due.',
    by: 'Sana K. · Accounts manager · 51–200 employees · Verified · invoice',
    draftPath: '/business/listings/ledgerleaf/reviews/R-3J7V/reply',
    stopPath: '/emails/stop/sample-token',
  },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `A ${v.stars}-star review of ${v.product} needs a reply`,
    preheader: `“${v.title}”`,
    ...optional(ctx, 'You asked for alerts about low ratings.', v.stopPath),
    blocks: [
      { kind: 'h', text: 'A low rating just came in' },
      { kind: 'quote', stars: v.stars, title: v.title, body: v.excerpt, by: v.by },
      { kind: 'p', text: 'The Reply Assistant has a draft ready. Someone on your team checks it and posts it.' },
      { kind: 'button', label: 'Review the draft reply', href: at(ctx.siteUrl, v.draftPath) },
    ],
  }),
});

const G03 = define({
  ...row('G03', 'Your week on NaiView (optional)', 'Now', 'Opted-in teammates', 'Mondays from 9:00 in the business’s time zone: new reviews, rating, replies waiting'),
  sample: { ...OWNER, week: '14–20 Dec', fresh: 6, rating: '4.3', before: '4.2', waiting: 2, reviewsPath: '/business/listings/ledgerleaf/reviews', stopPath: '/emails/stop/sample-token' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.product} this week: ${plural(v.fresh, 'new review')}`,
    preheader: `${plural(v.waiting, 'review')} waiting for a reply.`,
    ...optional(ctx, 'You asked for a weekly summary.', v.stopPath),
    blocks: [
      { kind: 'h', text: `${v.product}, ${v.week}` },
      { kind: 'facts', rows: [['New reviews', String(v.fresh)], ['Average rating', `${v.rating} (was ${v.before})`], ['Waiting for a reply', String(v.waiting)]] },
      { kind: 'button', label: 'Reply to reviews', href: at(ctx.siteUrl, v.reviewsPath) },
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

const G08 = define({
  ...row('G08', 'Product badge earned', 'Now', 'Owner and admins', 'Reviewers first confirm a promise: 5 answers or more, 80% saying it works'),
  sample: { ...OWNER, badge: 'Promise kept: GST returns', basis: '18 of 20 reviewers saying it works', kitPath: '/business/listings/ledgerleaf/badges' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.product} earned a badge: ${v.badge}`,
    preheader: v.basis,
    blocks: [
      { kind: 'h', text: 'A new badge for your page' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.product} earned “${v.badge}” with ${v.basis}. It shows on your page now.` },
      { kind: 'p', text: 'You can add it to your website. It links to your NaiView page and updates itself.' },
      { kind: 'button', label: 'Get the badge', href: at(ctx.siteUrl, v.kitPath) },
    ],
  }),
});

const G09 = define({
  ...row('G09', 'Product badge removed', 'Later', 'Owner', 'Review gating or fake reviews found'),
  sample: { ...OWNER, badge: 'Promise kept: GST returns', reason: 'we found reviews collected only from happy customers', appealPath: '/appeals/new?c=S-3B6T', caseId: 'S-3B6T' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We removed a badge from ${v.product}`,
    preheader: v.badge,
    blocks: [
      { kind: 'h', text: 'A badge was removed' },
      { kind: 'p', text: md`Hi ${v.firstName}, we removed “${v.badge}” from ${v.product} because ${v.reason}. It no longer shows on NaiView or on your website.` },
      appeal(ctx, v.appealPath),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G10 = define({
  ...row('G10', 'You won an award', 'Now', 'Owner', 'A season’s winners are approved; under embargo until the announcement'),
  sample: { ...OWNER, award: 'Best Accounting Software for Small Teams 2027', basis: '212 verified reviews', announce: '15 Jan 2027, 10:00 am IST', kitPath: '/business/listings/ledgerleaf/badges' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.product} won a NaiView award`,
    preheader: `Please keep it private until ${v.announce}.`,
    blocks: [
      { kind: 'h', text: `${v.product} won an award` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.product} is ${v.award}, based on ${v.basis}. No one paid for it, and no one can.` },
      { kind: 'notice', tone: 'warn', text: md`We announce it on ${v.announce}. Please don’t share it before then.` },
      { kind: 'button', label: 'See your badges', href: at(ctx.siteUrl, v.kitPath) },
    ],
  }),
});

const G11 = define({
  ...row('G11', 'A buyer suggested a fix', 'Now', 'Owner and editors', 'A listing fact is reported wrong; 7 days to fix it'),
  sample: { ...OWNER, field: 'Price', shown: '$12 per user / month', suggested: '$15', source: 'ledgerleaf.example/pricing', due: '28 Dec 2026', path: '/business/listings/ledgerleaf/fixes/F-2W8K' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `A buyer says the ${v.field.toLowerCase()} for ${v.product} is wrong`,
    preheader: `Fix it or confirm it by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'A buyer suggested a fix' },
      { kind: 'facts', rows: [['Field', v.field], ['Shown now', v.shown], ['Suggested', v.suggested], ['Where they saw it', v.source]] },
      { kind: 'p', text: md`Fix it or tell us it’s right by ${v.due}. After that, we check the source ourselves.` },
      { kind: 'button', label: 'Review the suggestion', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const G12 = define({
  ...row('G12', 'We checked the listing fix', 'Now', 'Owner and editors', 'NaiView checked the source: 7 days passed, or the business said the page was right'),
  sample: { ...OWNER, field: 'Price', value: 'From $15 per user a month', source: 'ledgerleaf.example/pricing', changed: true, path: '/business/listings/ledgerleaf/details' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `We checked the ${v.field.toLowerCase()} for ${v.product}`,
    preheader: v.changed ? `Your page now shows our note: ${v.value}.` : 'It was right, so nothing changed.',
    blocks: [
      { kind: 'h', text: v.changed ? 'We added a note to your page' : 'Your page was right' },
      {
        kind: 'p',
        text: v.changed
          ? md`Hi ${v.firstName}, we checked ${v.source} and the buyer was right. Your page now shows our note: “${v.value}”. Update your details to match, and the note goes.`
          : md`Hi ${v.firstName}, we checked ${v.source}. Your page was right, so nothing changed.`,
      },
      ...(v.changed ? [{ kind: 'button' as const, label: 'Update your details', href: at(ctx.siteUrl, v.path) }] : []),
    ],
  }),
});

const G13 = define({
  ...row('G13', 'Listing change reviewed', 'Now', 'The requester', 'The desk approves or refuses a name, category or logo change, or takes a logo down'),
  sample: { ...OWNER, what: 'category', from: 'Invoicing', to: 'Accounting', outcome: 'refused' as 'approved' | 'refused' | 'taken_down', reason: 'most of its features and reviews are about invoicing, not full accounting', path: '/business/listings/ledgerleaf/change', promises: false },
  build: (v, ctx) => ({
    stream: 'business',
    subject: v.outcome === 'taken_down' ? `We took down the logo of ${v.product}` : v.outcome === 'approved' ? `Your change to ${v.product} is live` : `We can’t change the ${v.what} of ${v.product}`,
    preheader: v.outcome === 'taken_down' ? 'Your initials show instead.' : `${v.from} to ${v.to}`,
    blocks: [
      { kind: 'h', text: v.outcome === 'taken_down' ? 'Logo taken down' : v.outcome === 'approved' ? 'Change approved' : 'Change not approved' },
      {
        kind: 'p',
        text: v.outcome === 'taken_down'
          ? md`Hi ${v.firstName}, we took down the logo of ${v.product}, because ${v.reason}. Your initials show instead.`
          : v.outcome === 'approved'
          ? md`Hi ${v.firstName}, we changed the ${v.what} of ${v.what === 'name' ? 'your product' : v.product} from ${v.from} to ${v.to}. It shows on your page now.`
          : md`Hi ${v.firstName}, we can’t change the ${v.what} of ${v.what === 'name' ? 'your product' : v.product} from ${v.from} to ${v.to}, because ${v.reason}.`,
      },
      ...only(v.outcome === 'approved' && v.what === 'name', { kind: 'small', text: 'Its web address stays the same, so links to it keep working.' }),
      ...only(v.outcome === 'approved' && v.what === 'category' && v.promises, { kind: 'small', text: 'Promises belong to a category’s needs, so make yours again for the new one.' }),
      ...only(v.outcome !== 'approved', { kind: 'small', text: md`${v.what === 'logo' ? 'You can send another logo' : 'You can ask again with more detail'} from ${link('your page settings', at(ctx.siteUrl, v.path))}.` }),
    ],
  }),
});

const sanction = (id: string, name: string, when: string) => row(id, name, 'Desk', 'Owner', when);
/** The sanction ladder goes to owners and admins, from the desk action itself. */
const ladder = (id: string, name: string, when: string) => row(id, name, 'Now', 'Owner and admins', when);
// No appeal page for a business case yet, so a reply to the Trust team's address carries it, as in G16 and G19.
const replyAppeal = (caseId: string): Block => ({ kind: 'p', text: md`Think we got this wrong? Reply to this email within 30 days with case ${caseId}. Someone who wasn’t involved will decide within 5 working days.` });

const G14 = define({
  ...ladder('G14', 'Warning', 'A senior moderator or trust lead warns the business on the desk'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'your December invites went only to customers who rated you 4 or 5 in your own survey', caseId: 'S-2A9K7Q' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `A warning about how ${v.business} collects reviews`,
    preheader: 'Nothing on your page has changed.',
    blocks: [
      { kind: 'h', text: 'A warning about how you collect reviews' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. Our ${guidelines(ctx)} don’t allow that.` },
      { kind: 'notice', tone: 'warn', text: 'This is a warning. Nothing on your page has changed, but if it happens again we’ll remove the reviews involved.' },
      { kind: 'p', text: 'To put it right, ask every customer the same way, happy or not, and offer nothing for a review.' },
      replyAppeal(v.caseId),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G15 = define({
  ...ladder('G15', 'Strike', 'A senior moderator or trust lead gives a strike on the desk; the reviews involved come down with it'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'customers were offered a $10 gift card for a 5-star review', removed: 9, until: '21 Dec 2027', caseId: 'S-4F1Z8M' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `A strike for ${v.business}`,
    preheader: v.removed ? `We’ve removed the ${plural(v.removed, 'review')} involved.` : `It stays on record until ${v.until}.`,
    blocks: [
      { kind: 'h', text: 'A strike on your record' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. Our ${guidelines(ctx)} don’t allow that.` },
      { kind: 'facts', rows: [...(v.removed ? [['What we did', `Removed ${plural(v.removed, 'review')}, each with a public note`] as [string, string]] : []), ['On record until', v.until], ['Case', v.caseId]] },
      { kind: 'notice', tone: 'bad', text: 'If it happens again, we can close your review collection for a year.' },
      replyAppeal(v.caseId),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G16 = define({
  ...sanction('G16', 'Invites paused for 30 days', 'A fraud ring helped the business'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', until: '20 Jan 2027', caseId: 'S-7H3Q' },
  build: (v) => ({
    stream: 'trust',
    subject: `Review invites for ${v.business} are paused until ${v.until}`,
    preheader: 'Your page and reviews stay up.',
    blocks: [
      { kind: 'h', text: 'Your review invites are paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, our checks linked a group of fake accounts to reviews of ${v.business}, so we’ve paused your review invites until ${v.until}.` },
      { kind: 'p', text: 'Your page and published reviews stay up, and you can still reply. Review links and QR codes keep working.' },
      replyAppeal(v.caseId),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G17 = define({
  ...ladder('G17', 'Review collection closed for a year', 'A second trust lead approves it, while a warning or strike is on record'),
  sample: { firstName: 'Nikhil', business: 'Brightdesk Labs', finding: 'five new accounts reviewed you from your own office network', until: '21 Dec 2027', caseId: 'S-9P5L2D' },
  build: (v) => ({
    stream: 'trust',
    subject: `Review collection for ${v.business} is closed until ${v.until}`,
    preheader: 'Customers can still review you on their own.',
    blocks: [
      { kind: 'h', text: 'Review collection is closed for 12 months' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. ${v.business} already has a case on record, so we’ve closed review collection until ${v.until}. That means:` },
      { kind: 'list', items: ['Invites and review links stop working, and QR codes open your page instead of the review form.', 'Customers can still find your page and review you on their own.', 'Published reviews stay up, and you can still reply.'] },
      replyAppeal(v.caseId),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G18 = define({
  ...ladder('G18', 'Consumer alert on your page', 'A second trust lead approves a 90-day alert on the product page, while a warning or strike is on record'),
  sample: {
    firstName: 'Nikhil',
    business: 'Brightdesk Labs',
    product: 'Brightdesk',
    finding: 'reviews of Brightdesk were bought again after your strike',
    until: '21 Mar 2027',
    alert: 'On 21 Dec 2026, NaiView found that Brightdesk Labs broke the review guidelines. Read its reviews with care.',
    caseId: 'S-1D8X4R',
  },
  build: (v) => ({
    stream: 'trust',
    subject: 'A consumer alert is now on your NaiView page',
    preheader: `It stays until ${v.until}.`,
    blocks: [
      { kind: 'h', text: 'A consumer alert is on your page' },
      { kind: 'p', text: md`Hi ${v.firstName}, we found that ${v.finding}. ${v.business} already has a case on record, so the ${v.product} page shows this alert until ${v.until}:` },
      { kind: 'quote', body: v.alert },
      { kind: 'p', text: 'Your reviews stay up, and you can still reply.' },
      replyAppeal(v.caseId),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G19 = define({
  ...sanction('G19', 'Listing suspended', 'A sanction or legal hold'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', reason: 'reviews of it were bought for the third time this year', caseId: 'S-6V2N' },
  build: (v) => ({
    stream: 'trust',
    subject: `We’ve suspended the ${v.product} page`,
    preheader: 'It stays public with a notice. Paid tools stop.',
    blocks: [
      { kind: 'h', text: 'Your page is suspended' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve suspended the ${v.product} page because ${v.reason}. While it’s suspended:` },
      { kind: 'list', items: ['The page stays public, with a suspension notice.', 'Published reviews stay up.', 'New reviews, the website button and paid tools stop.'] },
      replyAppeal(v.caseId),
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G20 = define({
  ...row('G20', 'Invite lists under check', 'Later', 'Owner', 'Invited reviews average 1 star above the rest, over 30 or more'),
  sample: { ...OWNER, invited: 42, invitedAvg: '4.8', otherAvg: '3.6', caseId: 'S-5K2P' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `We’re checking how ${v.business} sends review invites`,
    preheader: 'Nothing on your page changes while we check.',
    blocks: [
      { kind: 'h', text: 'We’re checking your invites' },
      { kind: 'p', text: md`Hi ${v.firstName}, the ${v.invited} reviews from your invites average ${v.invitedAvg} stars. Reviews from everyone else average ${v.otherAvg}. A gap of a star or more makes us check who the invites go to.` },
      { kind: 'p', text: 'Nothing on your page changes while we check, and we’ll email you the result.' },
      { kind: 'small', text: md`Inviting every customer, happy or not, keeps you within our ${guidelines(ctx)}.` },
      sign(`Case ${v.caseId}`),
    ],
  }),
});

const G21 = define({
  ...row('G21', 'Website button switched off', 'Later', 'Owner', 'The daily safety check fails'),
  sample: { ...OWNER, button: 'Visit website', url: 'ledgerleaf.example/pricing' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `We switched off a button on your ${v.product} page`,
    preheader: `${v.url} failed our safety check.`,
    blocks: [
      { kind: 'h', text: `“${v.button}” is switched off` },
      { kind: 'p', text: md`Hi ${v.firstName}, our daily check found ${v.url} on a list of unsafe websites, so we switched off the “${v.button}” button that points to it.` },
      { kind: 'p', text: 'Once the site is safe, save the link again and we’ll check it straight away.' },
      { kind: 'button', label: 'Review your links', href: at(ctx.siteUrl, '/business/listings/ledgerleaf/links') },
    ],
  }),
});

const G22 = define({
  ...row('G22', 'Review link paused', 'Now', 'Owner', 'A burst of opens from one network'),
  sample: { ...OWNER, linkName: 'Invoice footer link', opens: 340, minutes: 20, linkPath: '/business/listings/ledgerleaf/review-links/0190b2c4-7d1e-7a3f-9c2b-5e8d1f4a6b3c' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Your review link “${v.linkName}” is paused`,
    preheader: `${v.opens} opens in ${v.minutes} minutes from one network.`,
    blocks: [
      { kind: 'h', text: 'A review link is paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, your link “${v.linkName}” was opened ${v.opens} times in ${v.minutes} minutes from one network, so we paused it to keep fake reviews out.` },
      { kind: 'p', text: 'Check where the link is shared, then turn it back on.' },
      { kind: 'button', label: 'Review the link', href: at(ctx.siteUrl, v.linkPath) },
    ],
  }),
});

const G23 = define({
  ...row('G23', 'Webhook paused', 'Now', 'Owners', '6 failed tries over 24 hours'),
  sample: { ...OWNER, endpoint: 'hooks.brightdesk.example', error: 'Your system answered 503.', path: '/business/listings/ledgerleaf/automations/webhooks' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Your NaiView webhook for ${v.product} is paused`,
    preheader: 'An event failed 6 times over 24 hours.',
    blocks: [
      { kind: 'h', text: 'Your webhook is paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, one event failed 6 times over 24 hours, so we stopped calling your system.` },
      { kind: 'facts', rows: [['Host', v.endpoint], ['Last answer', v.error]] },
      { kind: 'p', text: 'Fix it, send a test, then resume. Failed runs can be tried again from the run log.' },
      { kind: 'button', label: 'Open webhooks', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const G24 = define({
  ...row('G24', 'Automation failed', 'Now', 'Owners', 'A run fails for good, at most one email a day'),
  sample: { ...OWNER, automation: 'Low ratings to the team', error: 'Nobody it emails is on your team now.', fix: 'Edit the automation and choose who gets the email.', path: '/business/listings/ledgerleaf/automations/log/0193e4a0-0000-7000-8000-000000000001' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Your automation “${v.automation}” failed`,
    preheader: v.error,
    blocks: [
      { kind: 'h', text: 'An automation failed' },
      { kind: 'p', text: md`Hi ${v.firstName}, “${v.automation}” for ${v.product} didn’t finish.` },
      { kind: 'facts', rows: [['What went wrong', v.error], ['How to fix it', v.fix]] },
      { kind: 'button', label: 'Open the run', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'We send at most one of these a day. The run log has the rest.' },
    ],
  }),
});

const G25 = define({
  ...row('G25', '80% of your plan’s invites used', 'Now', 'Owners', 'A send reaches 80% of the month’s review invites, once a month'),
  sample: { ...OWNER, used: 400, limit: 500, reset: '1 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.business} has used 80% of this month’s review invites`,
    preheader: `${v.used} of ${v.limit}. The count resets on ${v.reset}.`,
    blocks: [
      { kind: 'h', text: '80% of your invites used' },
      { kind: 'p', text: md`Hi ${v.firstName}, you’ve sent ${v.used} of the ${v.limit} review invites in your plan this month. At the limit, new invites wait until ${v.reset}. Reviews never pause.` },
      { kind: 'button', label: 'See plans', href: at(ctx.siteUrl, '/for-businesses#plans') },
    ],
  }),
});

const G26 = define({
  ...row('G26', 'Invites paused until the 1st', 'Now', 'Owners', 'A send uses the last of the month’s review invites; reviews never pause'),
  sample: { ...OWNER, limit: 500, reset: '1 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Review invites for ${v.business} are paused until ${v.reset}`,
    preheader: `You’ve sent all ${v.limit} this month.`,
    blocks: [
      { kind: 'h', text: 'Invites are paused until the 1st' },
      { kind: 'p', text: md`Hi ${v.firstName}, you’ve sent all ${v.limit} review invites in your plan this month, so new ones wait until ${v.reset}.` },
      { kind: 'p', text: 'Customers can still review you on their own, and every review still goes live after our checks.' },
      { kind: 'button', label: 'See plans', href: at(ctx.siteUrl, '/for-businesses#plans') },
    ],
  }),
});

const G27 = define({
  ...row('G27', 'From an automation', 'Now', 'People an owner or admin chose', 'An automation with an email runs'),
  sample: {
    firstName: 'Nikhil',
    business: 'Brightdesk Labs',
    automation: 'Low ratings to the team',
    headline: 'A new review of LedgerLeaf',
    rows: [['Stars', '2 of 5'], ['Title', 'Slow at month end']] as [string, string][],
    button: 'Reply to this review',
    path: '/business/listings/ledgerleaf/reviews/R-8F2K/reply',
  },
  build: (v, ctx) => ({
    stream: 'business',
    subject: v.headline,
    preheader: `From your automation “${v.automation}”.`,
    why: `An owner or admin of ${v.business} chose you for the automation “${v.automation}”. Ask them to take you off it.`,
    blocks: [
      { kind: 'h', text: v.headline },
      { kind: 'facts', rows: v.rows },
      { kind: 'button', label: v.button, href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

export const emailsG = { G01, G02, G03, G04, G05, G06, G07, G08, G09, G10, G11, G12, G13, G14, G15, G16, G17, G18, G19, G20, G21, G22, G23, G24, G25, G26, G27 };
