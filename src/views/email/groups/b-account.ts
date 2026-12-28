import { at, define, guidelines, hi, inventory, link, lit, md, only, plural, sign } from '../kit';
import type { Block, EmailContext } from '../layout';

const row = inventory('B');

const B01 = define({
  ...row('B01', 'Welcome to NaiView', 'Now', 'New member', 'The profile is finished after the first sign-in'),
  sample: { firstName: 'Aarav' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Welcome to NaiView, ${v.firstName}`,
    preheader: 'Software reviews from people who use it, checked before they go live.',
    blocks: [
      { kind: 'h', text: `Welcome, ${v.firstName}` },
      { kind: 'p', text: 'Your profile is ready. We check every review on NaiView before it goes live, and no company can pay to change its rating.' },
      { kind: 'p', text: md`Start by ${link('browsing a category', at(ctx.siteUrl, '/categories'))} to compare tools. And if you use one at work, your review helps the next person choose.` },
      { kind: 'button', label: 'Write a review', href: at(ctx.siteUrl, '/write-a-review') },
      { kind: 'small', text: md`Choose which emails you get in ${link('your account', at(ctx.siteUrl, '/account#emails'))}.` },
      { kind: 'sign', text: 'The NaiView team' },
    ],
  }),
});

/**
 * For a change the reader may not have made. A delete or its cancel needs someone signed in as them, so the fix is to
 * sign out the other browsers and lock the inbox the codes go to.
 */
const stranger = (ctx: EmailContext, what: string, signedOut: boolean): Block => ({
  kind: 'p',
  text: signedOut ? `Didn’t ${what}? Someone may be reading your email. Change your email password, then write to privacy@naiview.com.` : md`Didn’t ${what}? Someone may be using a browser where you’re signed in. ${link('Sign out everywhere else', at(ctx.siteUrl, '/account#devices'))}, then change your email password, since your codes arrive there.`,
});

/** What deleting an account does to the reviews, as the person chose. */
const reviewsFate = (keep: boolean, count: number, done: boolean) =>
  count === 0
    ? ''
    : keep
    ? `Your ${plural(count, 'review')} ${done ? (count === 1 ? 'stays' : 'stay') : 'will stay'} up under the name “Former member”.`
    : `Your ${plural(count, 'review')} ${done ? (count === 1 ? 'was' : 'were') : 'will be'} deleted with the account.`;

const B02 = define({
  ...row('B02', 'Your data is ready', 'Now', 'Account holder', '“Download your data” finishes, within 24 hours; the link lasts 7 days, or 2 days and one download for someone who can’t sign in'),
  sample: { firstName: 'Aarav', size: '2.4 MB', expires: '29 Dec 2026, 4:10 pm IST', downloadPath: '/account/privacy/copies/0194a3f2-7c1e-7d4a-9b2e-3f5a6c7d8e9f', signedOut: false },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'Your NaiView data is ready to download',
    preheader: `The link works until ${v.expires}.`,
    blocks: [
      { kind: 'h', text: 'Your data is ready' },
      { kind: 'p', text: md`Hi ${v.firstName}, the copy of your NaiView data you asked for is ready, as one ZIP file.` },
      { kind: 'facts', rows: [['Size', v.size], ['Link works until', v.expires]] },
      { kind: 'button', label: 'Download your data', href: at(ctx.siteUrl, v.downloadPath) },
      { kind: 'small', text: v.signedOut ? 'The link works once. Don’t forward this email: anyone who has the link can download your data.' : 'You’ll need to sign in to download it. After the link stops, ask again from Your data and privacy.' },
    ],
  }),
});

const B03 = define({
  ...row('B03', 'Account deletion scheduled', 'Now', 'Account holder', '“Delete my account”: 30 days to change your mind, and what happens to the reviews'),
  sample: { firstName: 'Aarav', date: '20 Jan 2027', keepReviews: true, reviews: 3, keepPath: '/account/delete/cancel', signedOut: false },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Your NaiView account will be deleted on ${v.date}`,
    preheader: 'Changed your mind? You have until then.',
    blocks: [
      { kind: 'h', text: 'Your account will be deleted' },
      { kind: 'p', text: md`Hi ${v.firstName}, as you asked, we’ll erase your account and personal data on ${v.date}. After that we can’t bring them back.` },
      ...only(v.reviews > 0, { kind: 'p', text: reviewsFate(v.keepReviews, v.reviews, false) }),
      { kind: 'button', label: 'Keep my account', href: at(ctx.siteUrl, v.keepPath) },
      stranger(ctx, 'ask for this', v.signedOut),
    ],
  }),
});

const B04 = define({
  ...row('B04', 'Deletion in 3 days', 'Now', 'Account holder', '3 days before erasure'),
  sample: { firstName: 'Aarav', date: '20 Jan 2027', keepPath: '/account/delete/cancel' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'Your NaiView account will be deleted in 3 days',
    preheader: `On ${v.date}. After that it can’t be undone.`,
    blocks: [
      { kind: 'h', text: '3 days until your account is deleted' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ll erase your account on ${v.date}, as you asked. If you still want that, there’s nothing to do.` },
      { kind: 'button', label: 'Keep my account', href: at(ctx.siteUrl, v.keepPath) },
    ],
  }),
});

const B05 = define({
  ...row('B05', 'Deletion cancelled', 'Now', 'Account holder', 'The person cancels'),
  sample: { firstName: 'Aarav', signedOut: false },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'Your NaiView account won’t be deleted',
    preheader: 'Everything stays as it was.',
    blocks: [
      { kind: 'h', text: 'Deletion cancelled' },
      { kind: 'p', text: md`Hi ${v.firstName}, you cancelled the deletion, so your account and reviews stay as they were.` },
      stranger(ctx, 'cancel it', v.signedOut),
    ],
  }),
});

const B06 = define({
  ...row('B06', 'Account erased', 'Now', 'Account holder', 'Erasure done; reviews kept as “Former member” or deleted, as chosen'),
  sample: { firstName: 'Aarav', keepReviews: true, reviews: 3 },
  build: (v) => ({
    stream: 'account',
    subject: 'Your NaiView account has been erased',
    preheader: 'This is the last email we’ll send to this address.',
    blocks: [
      { kind: 'h', text: 'Your account is erased' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ve erased your account and personal data, as you asked.` },
      ...only(v.reviews > 0, { kind: 'p', text: reviewsFate(v.keepReviews, v.reviews, true) }),
      { kind: 'small', text: 'This is the last email we’ll send to this address. You can join again any time.' },
    ],
  }),
});

const B07 = define({
  ...row('B07', 'You were named as a nominee', 'Now', 'Nominee', 'Someone names a nominee'),
  sample: { firstName: 'Kabir', person: 'Aarav Shah', declinePath: '/privacy/nominee/decline?t=sample-token' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `${v.person} named you as their nominee on NaiView`,
    preheader: 'There’s nothing you need to do now.',
    why: 'You get this because someone named you as their nominee on NaiView.',
    blocks: [
      { kind: 'h', text: 'You’re a nominee' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.person} named you as their nominee. If they die or can’t act for themselves, you can ask us to download or delete their NaiView data.` },
      { kind: 'p', text: md`There’s nothing to do now. When the time comes, ask us from ${link('this page', at(ctx.siteUrl, '/account/privacy/act-as-nominee'))}, signed in with this email address. We’ll ask you for proof, such as a death certificate.` },
      { kind: 'button2', label: 'I don’t want to be a nominee', href: at(ctx.siteUrl, v.declinePath) },
    ],
  }),
});

const B08 = define({
  ...row('B08', 'Nominee request received', 'Now', 'Nominee', 'A nominee asks for a download or deletion; proof needed first'),
  sample: { firstName: 'Kabir', person: 'Aarav', ask: 'Delete their account', requestId: 'PR-3M8TQ2', proofPath: '/account/privacy/requests/PR-3M8TQ2/proof' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `We got your request about ${v.person}’s NaiView account`,
    preheader: 'We need proof before we can act.',
    why: 'You get this because you asked us to act as a nominee.',
    blocks: [
      { kind: 'h', text: 'We need proof first' },
      { kind: 'p', text: md`Hi ${v.firstName}, before we act on ${v.person}’s data, we need proof that they have died or can’t act for themselves, such as a death certificate.` },
      { kind: 'facts', rows: [['Request', v.requestId], ['Asked for', v.ask]] },
      { kind: 'button', label: 'Send proof', href: at(ctx.siteUrl, v.proofPath) },
      { kind: 'small', text: 'We reply within 30 days of getting the proof.' },
    ],
  }),
});

const B09 = define({
  ...row('B09', 'Privacy request received', 'Now', 'Requester', 'Sent from the privacy page; answered within 15 days'),
  sample: { firstName: 'Aarav', requestId: 'PR-5H2C', ask: 'Correct something you hold about me', due: '5 Jan 2027' },
  build: (v) => ({
    stream: 'account',
    subject: `We got your privacy request ${v.requestId}`,
    preheader: `We’ll answer by ${v.due}.`,
    why: 'You get this because you sent NaiView a privacy request.',
    blocks: [
      { kind: 'h', text: 'Your privacy request is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, we’ll answer your request within 15 days, by email and on your privacy page.` },
      { kind: 'facts', rows: [['Request', v.requestId], ['Asked for', v.ask], ['Answer by', v.due]] },
    ],
  }),
});

const B10 = define({
  ...row('B10', 'Privacy request answered', 'Now', 'Requester', 'The desk answers the request'),
  sample: { firstName: 'Aarav', requestId: 'PR-5H2C', outcome: 'Your job title now reads “Finance lead” on your profile and your reviews.', signedOut: false },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `We answered your privacy request ${v.requestId}`,
    preheader: 'Here’s our answer.',
    why: 'You get this because you sent NaiView a privacy request.',
    blocks: [
      { kind: 'h', text: 'We answered your privacy request' },
      { kind: 'p', text: md`Hi ${v.firstName}, here’s our answer.${v.signedOut ? '' : ' It’s also on your privacy page.'}` },
      { kind: 'quote', body: v.outcome, by: 'NaiView privacy team' },
      { kind: 'small', text: md`Not happy with the answer? Write to our ${link('Grievance Officer', at(ctx.siteUrl, '/trust/grievance'))}. After that, you can complain to your data protection authority: in India, the Data Protection Board.` },
    ],
  }),
});

const grievanceSign = (caseId: string): Block => ({ kind: 'sign', text: `NaiView Grievance Officer · Case ${caseId}` });

const B11 = define({
  ...row('B11', 'Grievance received', 'Now', 'Complainant', 'The grievance form is sent; case number; acknowledged within 24 hours'),
  sample: { firstName: 'Aarav', caseId: 'GR-2K9D', about: 'A review I reported is still up', due: '5 Jan 2027' },
  build: (v) => ({
    stream: 'trust',
    subject: `We got your grievance ${v.caseId}`,
    preheader: `Our Grievance Officer will decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Your grievance is in' },
      { kind: 'p', text: md`Hi ${v.firstName}, our Grievance Officer has your complaint and will decide within 15 days.` },
      { kind: 'facts', rows: [['Case', v.caseId], ['About', v.about], ['Decision by', v.due]] },
      { kind: 'small', text: 'Reply to this email to add anything.' },
      grievanceSign(v.caseId),
    ],
  }),
});

const B12 = define({
  ...row('B12', 'Grievance resolved', 'Now', 'Complainant', 'Within 15 days; how to appeal to the Grievance Appellate Committee within 30 days'),
  sample: { firstName: 'Aarav', caseId: 'GR-2K9D', decision: 'We removed the review. It named a staff member and gave their phone number, which our guidelines don’t allow.' },
  build: (v) => ({
    stream: 'trust',
    subject: `Your grievance ${v.caseId} is decided`,
    preheader: 'Here’s the decision and how to appeal.',
    blocks: [
      { kind: 'h', text: 'Your grievance is decided' },
      { kind: 'p', text: md`Hi ${v.firstName}, our Grievance Officer has decided on your complaint.` },
      { kind: 'notice', tone: 'info', text: lit(v.decision) },
      { kind: 'p', text: 'If you disagree, you can appeal to the Grievance Appellate Committee at gac.gov.in within 30 days.' },
      grievanceSign(v.caseId),
    ],
  }),
});

const B13 = define({
  ...row('B13', 'Account locked', 'Now', 'Account holder', 'A trust lead locks the account; one appeal within 30 days'),
  sample: { firstName: 'Rohan', reasonText: 'several reviews came from one network and named products you sell.', appealBy: '22 Jan 2027', appealPath: '/account/appeal' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: 'Your NaiView account is locked',
    preheader: `You can appeal once, until ${v.appealBy}.`,
    blocks: [
      { kind: 'h', text: 'Your account is locked' },
      hi(v.firstName),
      { kind: 'p', text: 'Our Trust team locked your account. The reason, as they wrote it:' },
      { kind: 'quote', body: v.reasonText },
      { kind: 'p', text: 'You can’t write or change reviews while it’s locked. You can still read NaiView, and download or delete your data.' },
      { kind: 'p', text: md`Think we got this wrong? You can ${link('appeal once', at(ctx.siteUrl, v.appealPath))}, until ${v.appealBy}. A trust lead who didn’t lock it decides within 5 working days.` },
      sign(),
    ],
  }),
});

/** Why an account is banned, as B14 and the ban page say it. The keys are the desk's reasons (identity's BAN_REASONS). */
export const BAN_REASON_TEXT = {
  fake: 'it was used to post fake reviews.',
  ring: 'it was part of a group posting fake reviews.',
  abuse: 'it was used to threaten or abuse people.',
  impersonation: 'it was used to pretend to be another person or business.',
  repeated: 'it broke our rules again and again.',
} as const;

const B14 = define({
  ...row('B14', 'Account banned', 'Now', 'Account holder', 'A second trust lead approves a ban another asked for; one appeal within 30 days, to a trust lead with no part in it'),
  sample: { firstName: 'Rohan', reasonText: BAN_REASON_TEXT.ring as string, appealBy: '27 Jan 2027', appealPath: '/account/ban/sample-token', decisionId: 'BN-9X2C7QKD' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: 'Your NaiView account is banned',
    preheader: `You can appeal once, until ${v.appealBy}.`,
    blocks: [
      { kind: 'h', text: 'Your account is banned' },
      hi(v.firstName),
      { kind: 'p', text: md`Two people on our Trust team reviewed your account and banned it because ${v.reasonText} You can no longer sign in or post on NaiView.` },
      { kind: 'p', text: md`Think we’re wrong? You can ${link('appeal once', at(ctx.siteUrl, v.appealPath))}, until ${v.appealBy}. A trust lead who had no part in this decision replies within 5 working days.` },
      { kind: 'small', text: 'To get a copy of your data or have it deleted, email privacy@naiview.com.' },
      sign(`Decision ${v.decisionId}`),
    ],
  }),
});

const B15 = define({
  ...row('B15', 'Account unlocked or ban lifted', 'Now', 'Account holder', 'A trust lead unlocks the account, or an appeal against a lock or a ban succeeds'),
  sample: { firstName: 'Rohan', why: 'appeal' as 'appeal' | 'unlocked', answer: 'Your invoices show your company pays for both products, so the reviews are genuine.', about: 'lock' as 'lock' | 'ban' },
  build: (v, ctx) => {
    const ban = v.about === 'ban';
    const now = ban ? 'The ban on your account is lifted' : 'Your account is unlocked';
    return {
      stream: 'trust',
      subject: ban ? 'The ban on your NaiView account is lifted' : 'Your NaiView account is unlocked',
      preheader: ban ? 'You can sign in again.' : 'You can write reviews again.',
      blocks: [
        { kind: 'h', text: now },
        hi(v.firstName),
        { kind: 'p', text: v.why === 'appeal' ? `We read your appeal and agree with you. ${now}.` : 'Our Trust team unlocked your account.' },
        ...(v.answer ? [{ kind: 'quote', body: v.answer } as Block] : []),
        { kind: 'p', text: md`You can ${ban ? 'sign in, and ' : ''}write and change reviews again. Our ${guidelines(ctx)} haven’t changed.` },
        { kind: 'button', label: 'Sign in', href: at(ctx.siteUrl, '/signin') },
        sign(),
      ],
    };
  },
});

const B16 = define({
  ...row('B16', 'Terms or privacy notice changing', 'Now', 'Every active account', 'A second person on the desk approves the change, 30 days or more before it takes effect'),
  sample: {
    firstName: 'Aarav',
    doc: 'privacy notice',
    date: '20 Jan 2027',
    changes: ['Backups are kept for 14 days, down from 30.', 'Scam reports are kept for 6 months, down from a year.'],
    docPath: '/privacy',
  },
  build: (v, ctx) => ({
    stream: 'account',
    subject: `Changes to our ${v.doc} on ${v.date}`,
    preheader: 'What’s changing, in short.',
    blocks: [
      { kind: 'h', text: `Changes to our ${v.doc}` },
      { kind: 'p', text: md`Hi ${v.firstName}, from ${v.date}, these changes apply:` },
      { kind: 'list', items: v.changes.map(lit) },
      { kind: 'button', label: `Read the ${v.doc}`, href: at(ctx.siteUrl, `${v.docPath}#changes`) },
      { kind: 'small', text: md`Using NaiView after ${v.date} means you accept the change. If you don’t, you can ${link('delete your account', at(ctx.siteUrl, '/account/privacy#delete'))} before then.` },
    ],
  }),
});

const B17 = define({
  ...row('B17', 'New subprocessor', 'Now', 'Confirmed followers of the subprocessors page', 'A second person on the desk approves a new subprocessor, 30 days or more before it starts'),
  sample: { company: 'Mailrelay Systems', purpose: 'Sends NaiView’s emails', data: 'Email addresses and email content', region: 'India', date: '20 Jan 2027', stopPath: '/trust/subprocessors/stop/sample-token' },
  build: (v, ctx) => ({
    stream: 'news',
    subject: `NaiView will add a subprocessor on ${v.date}`,
    preheader: `${v.company}. ${v.purpose}.`,
    why: 'You get this because you asked for it on NaiView’s subprocessors page. Unsubscribe turns it off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'A new subprocessor' },
      { kind: 'p', text: md`From ${v.date}, ${v.company} will handle some personal data for NaiView.` },
      { kind: 'facts', rows: [['Company', v.company], ['What it does', v.purpose], ['Data it sees', v.data], ['Where', v.region]] },
      { kind: 'p', text: md`To object, ${link('tell us why', at(ctx.siteUrl, '/trust/subprocessors#object'))} before ${v.date}.` },
    ],
  }),
});

const B18 = define({
  ...row('B18', 'Email settings saved (proposed)', 'Later', 'Account holder', 'An optional email is turned off by its one-click link'),
  sample: { firstName: 'Aarav', topic: 'company replies to your reviews' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'You won’t get those NaiView emails any more',
    preheader: `Emails about ${v.topic} are off.`,
    blocks: [
      { kind: 'h', text: 'Emails turned off' },
      { kind: 'p', text: md`Hi ${v.firstName}, you won’t get emails about ${v.topic} any more. Security and Trust team emails still come, because they’re about your account.` },
      { kind: 'button2', label: 'Turn them back on', href: at(ctx.siteUrl, '/account#emails') },
    ],
  }),
});

const B19 = define({
  ...row('B19', 'Account appeal received', 'Now', 'Account holder', 'The person appeals a lock or a ban'),
  sample: { firstName: 'Rohan', appealId: 'AP-7Q4MX2KD', due: '30 Dec 2026', about: 'lock' as 'lock' | 'ban' },
  build: (v) => {
    const ban = v.about === 'ban';
    return {
      stream: 'trust',
      subject: `We’ve got your appeal (${v.appealId})`,
      preheader: `You’ll hear from us by ${v.due}.`,
      blocks: [
        { kind: 'h', text: 'Your appeal is in' },
        { kind: 'p', text: md`Hi ${v.firstName}, we’ve received your appeal ${ban ? 'against the ban on your account' : 'about your locked account'}.` },
        { kind: 'facts', rows: [['Appeal', v.appealId], ['Who decides', ban ? 'A trust lead with no part in the ban' : 'A trust lead who didn’t lock it'], ['Answer by', v.due]] },
        { kind: 'small', text: `You don’t need to send anything else. Your account stays ${ban ? 'banned' : 'locked'} until then.` },
        sign(`Appeal ${v.appealId}`),
      ],
    };
  },
});

const B20 = define({
  ...row('B20', 'Account appeal decided: decision stands', 'Now', 'Account holder', 'An appeal against a lock or a ban is turned down'),
  sample: { firstName: 'Rohan', appealId: 'AP-7Q4MX2KD', answer: 'The 6 reviews were written from one device for products of a single business, and you didn’t say how you used them.', about: 'lock' as 'lock' | 'ban' },
  build: (v, ctx) => {
    const ban = v.about === 'ban';
    return {
      stream: 'trust',
      subject: `Your NaiView account stays ${ban ? 'banned' : 'locked'}`,
      preheader: 'This decision is final.',
      blocks: [
        { kind: 'h', text: 'The decision stands' },
        hi(v.firstName),
        { kind: 'notice', tone: 'warn', text: ban ? 'A trust lead with no part in the ban read your appeal.' : 'A trust lead who didn’t lock your account read your appeal.' },
        { kind: 'quote', body: v.answer },
        {
          kind: 'p',
          text: ban
            ? 'This was your one appeal, so the decision is final. To get a copy of your data or have it deleted, email privacy@naiview.com.'
            : md`This was your one appeal, so the decision is final. You can still ${link('download or delete your data', at(ctx.siteUrl, '/account/privacy'))}.`,
        },
        sign(`Appeal ${v.appealId}`),
      ],
    };
  },
});

const B21 = define({
  ...row('B21', 'Confirm subprocessor emails', 'Now', 'An address given on the subprocessors page', 'Someone asks for subprocessor emails with an address that doesn’t get them yet'),
  sample: { path: '/trust/subprocessors/confirm/Xq3vL9tR2mK7wP4nB8cF1hJ6yD0sG5aZ-eU_iO2kT7w', days: '3' },
  build: (v, ctx) => ({
    stream: 'news',
    subject: 'Confirm your NaiView subprocessor emails',
    preheader: 'Confirm, and we’ll tell you before a new company handles personal data for us.',
    why: 'You get this because someone gave this address on NaiView’s subprocessors page. Nothing more comes unless you confirm.',
    blocks: [
      { kind: 'h', text: 'Confirm your address' },
      { kind: 'p', text: 'You asked to hear from us at least 30 days before a new company starts handling personal data for NaiView. Confirm, and we’ll email you each time.' },
      { kind: 'button', label: 'Confirm', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: md`The link works for ${v.days} days. Didn’t ask? Ignore this email and we’ll delete the address.` },
    ],
  }),
});

const B22 = define({
  ...row('B22', 'Confirm a request sent by email', 'Now', 'Account holder', 'The desk logs a copy or a deletion emailed by someone who can’t sign in; nothing happens until this link confirms it'),
  sample: { firstName: 'Rohan', what: 'copy' as 'copy' | 'delete', requestId: 'PR-5H2C9K', arrived: '21 Dec 2026', due: '5 Jan 2027', until: 'Thu 24 Dec 2026, 1:00 pm IST', path: '/privacy/request/sample-token' },
  build: (v, ctx) => {
    const asked = v.what === 'delete' ? 'to delete your NaiView account' : 'for a copy of your NaiView data';
    return {
      stream: 'account',
      subject: `Did you ask ${asked}?`,
      preheader: 'We won’t do anything until you confirm.',
      why: 'You get this because someone emailed our privacy team about your NaiView account.',
      blocks: [
        { kind: 'h', text: 'Is this request yours?' },
        { kind: 'p', text: md`Hi ${v.firstName}, someone emailed us ${asked}. An email doesn’t prove who sent it, so please confirm it first.` },
        { kind: 'facts', rows: [['Request', v.requestId], ['We got it', v.arrived], ['Answer by', v.due], ['Link works until', v.until]] },
        { kind: 'button', label: 'Check the request', href: at(ctx.siteUrl, v.path) },
        { kind: 'small', text: 'Not you? Open the link and choose “This wasn’t me”, or ignore this email. Without your yes, nothing happens.' },
      ],
    };
  },
});

export const emailsB = { B01, B02, B03, B04, B05, B06, B07, B08, B09, B10, B11, B12, B13, B14, B15, B16, B17, B18, B19, B20, B21, B22 };
