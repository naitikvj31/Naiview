import type { EmailContext } from '../layout';
import { at, codeBlocks, define, inventory, link, md, only, sign } from '../kit';

const row = inventory('F');

const F01 = define({
  ...row('F01', 'Your work email code', 'Now', 'The work address', 'Signing in for a business; proves the work address'),
  sample: { code: '730156' },
  build: (v) => ({
    stream: 'security',
    subject: `${v.code} is your NaiView business code`,
    preheader: 'It works for 10 minutes. Don’t share it.',
    blocks: codeBlocks(v.code, 'Confirm your work email', 'Enter it on the sign-in page within 10 minutes to confirm this is your work email.'),
  }),
});

const F02 = define({
  ...row('F02', 'Your page is claimed', 'Now', 'The new owner', 'A claim succeeds'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', business: 'Brightdesk Labs', listingPath: '/business/listings/ledgerleaf' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `You manage ${v.product} on NaiView now`,
    preheader: 'Here’s where to start.',
    blocks: [
      { kind: 'h', text: `${v.product} is yours to manage` },
      { kind: 'p', text: md`Hi ${v.firstName}, you now own the ${v.product} page for ${v.business}. A good place to start:` },
      { kind: 'steps', items: ['See your page the way buyers do.', 'Reply to recent reviews, the critical ones too.', 'Add your pricing and sign-up links.'] },
      { kind: 'button', label: 'Go to your business page', href: at(ctx.siteUrl, v.listingPath) },
      { kind: 'small', text: 'You’re on the Free plan. Paid plans add tools and support. Paying never buys a better rating or hides a review.' },
      { kind: 'sign', text: 'The NaiView team' },
    ],
  }),
});

const OWNER = { firstName: 'Nikhil', business: 'Brightdesk Labs', product: 'LedgerLeaf' };
const team = (ctx: EmailContext) => at(ctx.siteUrl, '/business/team');

const F03 = define({
  ...row('F03', 'We need ownership documents', 'Now', 'The claimant, and the owners and admins', 'Someone disputes who owns a claimed page; documents are due in 7 days'),
  sample: { ...OWNER, claimId: 'CL-4R8V2K', due: '4 Jan 2027', path: '/business/claims/CL-4R8V2K' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Two claims for ${v.product}: please send proof`,
    preheader: `Send documents by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'We need proof that the page is yours' },
      { kind: 'p', text: md`Hi ${v.firstName}, two sides say the ${v.product} page is theirs to manage. A senior moderator will decide, and needs documents from both by ${v.due}. Any of these helps:` },
      { kind: 'list', items: ['The company’s certificate of incorporation or tax registration', 'A letter on company letterhead naming you as its representative', 'A bill for the product’s domain or trademark in the company’s name'] },
      { kind: 'facts', rows: [['Claim', v.claimId], ['Send by', v.due]] },
      { kind: 'button', label: 'Send documents', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'We don’t tell either side who the other is. The documents are deleted once it’s decided.' },
    ],
  }),
});

const F04 = define({
  ...row('F04', 'Someone else claimed your page', 'Now', 'Owners and admins', 'Someone with a work email at the page’s domain disputes who owns it'),
  sample: { ...OWNER, claimId: 'CL-4R8V2K', path: '/business/claims/CL-4R8V2K' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Someone else asked to manage ${v.product}`,
    preheader: 'Nothing changes unless a senior moderator decides so.',
    blocks: [
      { kind: 'h', text: 'A second claim on your page' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone has asked to manage ${v.product}, which ${v.business} already owns. Nothing changes unless a senior moderator decides otherwise, and we’ve asked both sides for documents.` },
      { kind: 'button', label: 'See the claim', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: md`If it’s a colleague, you can ${link('add them to your team', team(ctx))} instead.` },
    ],
  }),
});

const F05 = define({
  ...row('F05', 'Ownership decided', 'Now', 'The claimant, and the owners and admins at the time', 'A senior moderator or trust lead decides a dispute'),
  sample: { ...OWNER, claimId: 'CL-4R8V2K', yours: true, hadAccess: true, listingPath: '/business/listings/ledgerleaf' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Ownership of ${v.product} is decided`,
    preheader: v.yours ? 'The page is yours.' : 'The page belongs to the other claimant.',
    blocks: [
      { kind: 'h', text: v.yours ? `${v.product} is yours to manage` : `${v.product} belongs to the other claimant` },
      {
        kind: 'p',
        text: v.yours
          ? md`Hi ${v.firstName}, we checked the documents from both sides and decided you manage the page for ${v.business}.`
          : md`Hi ${v.firstName}, we checked the documents from both sides and decided the page belongs to the other claimant.${v.hadAccess ? ' Your access to it has ended.' : ''}`,
      },
      ...only(v.yours, { kind: 'button', label: 'Go to your business page', href: at(ctx.siteUrl, v.listingPath) }),
      { kind: 'small', text: 'We’ve deleted the documents both sides sent.' },
      sign(`Claim ${v.claimId}`),
    ],
  }),
});

const F06 = define({
  ...row('F06', 'Join {business} on NaiView', 'Now', 'Invitee', 'A teammate is invited; the link lasts 7 days'),
  sample: { firstName: 'Priya', inviter: 'Nikhil Rao', business: 'Brightdesk Labs', role: 'Editor', expires: '28 Dec 2026', path: '/business/join/T5W9' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.inviter} invited you to ${v.business} on NaiView`,
    preheader: `Join as ${v.role}. The invite works until ${v.expires}.`,
    why: 'You get this because someone at the business invited you.',
    blocks: [
      { kind: 'h', text: `Join ${v.business}` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.inviter} wants you on the ${v.business} team on NaiView, as ${v.role}.` },
      { kind: 'button', label: 'Accept the invite', href: at(ctx.siteUrl, v.path) },
      { kind: 'facts', rows: [['Role', v.role], ['Invite works until', v.expires]] },
      { kind: 'small', text: 'Weren’t expecting this? Ignore the email and the invite expires.' },
    ],
  }),
});

const F07 = define({
  ...row('F07', 'Your sales rep invite', 'Later', 'Invitee', 'A sales rep is invited; single use, 7 days'),
  sample: { firstName: 'Rahul', inviter: 'Nikhil Rao', business: 'Brightdesk Labs', product: 'LedgerLeaf', expires: '28 Dec 2026', path: '/business/join/S2H6' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `Handle ${v.product} leads on NaiView`,
    preheader: `${v.inviter} invited you as a sales rep. Works once, until ${v.expires}.`,
    why: 'You get this because someone at the business invited you.',
    blocks: [
      { kind: 'h', text: 'You’re invited as a sales rep' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.inviter} at ${v.business} invited you to answer leads and book demos for ${v.product} on NaiView.` },
      { kind: 'button', label: 'Accept the invite', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: md`The link works once, until ${v.expires}. Weren’t expecting this? Ignore it.` },
    ],
  }),
});

const F08 = define({
  ...row('F08', '{name} joined your team', 'Now', 'Owner and admins', 'An invite is accepted'),
  sample: { firstName: OWNER.firstName, business: OWNER.business, name: 'Priya Menon', inviter: 'Arjun Das', role: 'Editor' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.name} joined ${v.business} on NaiView`,
    preheader: `As ${v.role}, invited by ${v.inviter}.`,
    blocks: [
      { kind: 'h', text: `${v.name} joined your team` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.name} accepted the invite from ${v.inviter} and joined ${v.business} as ${v.role}.` },
      { kind: 'button', label: 'Manage your team', href: team(ctx) },
      { kind: 'small', text: 'Didn’t expect this? You can remove them from your team settings.' },
    ],
  }),
});

const F09 = define({
  ...row('F09', 'You were removed from {business}', 'Now', 'Former teammate', 'Access is removed'),
  sample: { firstName: 'Priya', business: 'Brightdesk Labs', by: 'Nikhil Rao', date: '21 Dec 2026' },
  build: (v) => ({
    stream: 'business',
    subject: `You no longer have access to ${v.business}`,
    preheader: 'Your own NaiView account isn’t affected.',
    why: 'You get this because you were on a business team on NaiView.',
    blocks: [
      { kind: 'h', text: 'Your team access ended' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} removed you from the ${v.business} team on ${v.date}. Your own NaiView account and reviews aren’t affected.` },
    ],
  }),
});

const F10 = define({
  ...row('F10', 'Your role changed', 'Now', 'Teammate', 'A role changes'),
  sample: { firstName: 'Priya', business: 'Brightdesk Labs', by: 'Nikhil Rao', from: 'Editor', to: 'Admin' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `You’re now ${v.to} at ${v.business}`,
    preheader: `Changed from ${v.from} by ${v.by}.`,
    blocks: [
      { kind: 'h', text: 'Your role changed' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} changed your role in ${v.business} from ${v.from} to ${v.to}.` },
      { kind: 'button', label: 'Open your business account', href: at(ctx.siteUrl, '/business') },
    ],
  }),
});

const F11 = define({
  ...row('F11', 'Take over {business}', 'Now', 'The admin chosen', 'The owner confirms a handover with their code'),
  sample: { firstName: 'Priya', from: 'Nikhil Rao', business: 'Brightdesk Labs', expires: '28 Dec 2026', path: '/business/handover/q7Hk2Lw9xPb4Zt1cRm8N' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.from} wants to hand ${v.business} over to you`,
    preheader: `Accept by ${v.expires}. Nothing changes until you do.`,
    blocks: [
      { kind: 'h', text: `Become the owner of ${v.business}` },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.from} wants to make you the owner of ${v.business} on NaiView. As owner, you’ll run the team and the business pages, and ${v.from} becomes an admin.` },
      { kind: 'button', label: 'Accept ownership', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: md`Nothing changes until you accept. The offer ends on ${v.expires}.` },
    ],
  }),
});

const F12 = define({
  ...row('F12', 'Ownership transferred', 'Now', 'Old and new owner', 'The admin accepts the handover'),
  sample: { business: 'Brightdesk Labs', from: 'Nikhil Rao', to: 'Priya Menon', date: '22 Dec 2026' },
  build: (v) => ({
    stream: 'business',
    subject: `${v.to} now owns ${v.business} on NaiView`,
    preheader: `Handed over by ${v.from} on ${v.date}.`,
    blocks: [
      { kind: 'h', text: 'Ownership has moved' },
      { kind: 'p', text: md`${v.business} on NaiView moved from ${v.from} to ${v.to} on ${v.date}. The team and the business pages are now in ${v.to}’s hands.` },
      { kind: 'small', text: 'Didn’t agree to this? Write to security@naiview.com today.' },
    ],
  }),
});

const F13 = define({
  ...row('F13', 'Domain check failing', 'Now', 'Owners', 'The DNS record is not found for 72 hours'),
  sample: { firstName: OWNER.firstName, business: OWNER.business, domain: 'brightdesk.example', record: 'naiview-verify=7c21e9a4b05d3f18e620' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `We can’t find the NaiView record on ${v.domain}`,
    preheader: 'Add it, then check again.',
    blocks: [
      { kind: 'h', text: 'Your domain check is failing' },
      { kind: 'p', text: md`Hi ${v.firstName}, for 72 hours our checks haven’t found the DNS record that proves ${v.business} owns ${v.domain}. Until it’s there, people at ${v.domain} can’t ask to join or be invited.` },
      { kind: 'facts', rows: [['Type', 'TXT'], ['Name', v.domain], ['Value', v.record]] },
      { kind: 'button', label: 'Check again', href: at(ctx.siteUrl, '/business/security') },
    ],
  }),
});

const F14 = define({
  ...row('F14', 'Security settings changed', 'Now', 'Owners', 'Company domains, two-step or session rules saved'),
  sample: { firstName: OWNER.firstName, business: OWNER.business, by: 'Priya Menon', when: '21 Dec 2026, 11:20 am IST', change: 'Two-step sign-in is now required for everyone' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `Security settings changed for ${v.business}`,
    preheader: `${v.change}. By ${v.by}.`,
    blocks: [
      { kind: 'h', text: 'Security settings changed' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} changed how your team signs in to ${v.business}.` },
      { kind: 'facts', rows: [['Change', v.change], ['When', v.when]] },
      { kind: 'button', label: 'Review security settings', href: at(ctx.siteUrl, '/business/security') },
      { kind: 'small', text: md`Didn’t expect this? Check with ${v.by} first, then write to security@naiview.com.` },
    ],
  }),
});

const F15 = define({
  ...row('F15', 'Support access started', 'Now', 'Owners', 'An owner lets NaiView support in'),
  sample: { firstName: OWNER.firstName, business: OWNER.business, by: 'Priya Menon', until: 'Wed 23 Dec 2026, 6:00 pm IST', caseId: 'C-482130', endPath: '/business/support-access/0193e0a4-5c1d-7f22-9a41-2f6d3b8c1e07' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `NaiView Support can see ${v.business} until ${v.until}`,
    preheader: `Allowed by ${v.by}, for case ${v.caseId}.`,
    blocks: [
      { kind: 'h', text: 'Support access is on' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} let NaiView Support look at ${v.business}’s account for case ${v.caseId}. Support can only look. Access ends on ${v.until}, and every page Support opens is listed on your Support access page.` },
      { kind: 'button2', label: 'End support access now', href: at(ctx.siteUrl, v.endPath) },
    ],
  }),
});

const F16 = define({
  ...row('F16', 'Support access ended', 'Now', 'Owners', 'The time runs out, or an owner ends it'),
  sample: { firstName: OWNER.firstName, business: OWNER.business, when: 'Wed 23 Dec 2026, 6:00 pm IST', how: 'The time ran out', logPath: '/business/support-access/0193e0a4-5c1d-7f22-9a41-2f6d3b8c1e07' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `NaiView Support no longer has access to ${v.business}`,
    preheader: `${v.how}.`,
    blocks: [
      { kind: 'h', text: 'Support access ended' },
      { kind: 'p', text: md`Hi ${v.firstName}, NaiView Support’s access to ${v.business} ended on ${v.when}.` },
      { kind: 'facts', rows: [['Why', v.how]] },
      { kind: 'button', label: 'See what Support did', href: at(ctx.siteUrl, v.logPath) },
    ],
  }),
});

const F17 = define({
  ...row('F17', 'Emergency access was used', 'Later', 'Owners', 'Break-glass touched the business’s data; within 24 hours'),
  sample: { ...OWNER, started: '21 Dec 2026, 2:10 am IST', ended: '21 Dec 2026, 2:45 am IST', reason: 'To fix a broken review import that was blocking your page', recordId: 'BG-0193' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `NaiView used emergency access on ${v.business}`,
    preheader: `${v.reason}.`,
    blocks: [
      { kind: 'h', text: 'We used emergency access' },
      { kind: 'p', text: md`Hi ${v.firstName}, a NaiView engineer opened ${v.business}’s data without the usual permission, because something urgent needed fixing. We tell you every time, within 24 hours.` },
      { kind: 'facts', rows: [['Why', v.reason], ['Started', v.started], ['Ended', v.ended], ['Record', v.recordId]] },
      { kind: 'button', label: 'See every step in your audit log', href: at(ctx.siteUrl, '/business/audit-log') },
      { kind: 'small', text: 'Questions? Write to security@naiview.com and quote the record number.' },
    ],
  }),
});

const F18 = define({
  ...row('F18', 'Approve a live API key', 'Later', 'Owner', 'A developer asks for a live key'),
  sample: { ...OWNER, developer: 'Arjun Das', access: 'Read reviews, post replies', reason: 'Show reviews on our pricing page', path: '/business/api-keys/requests/K-7M1X' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.developer} wants a live API key for ${v.business}`,
    preheader: v.access,
    blocks: [
      { kind: 'h', text: 'A live API key needs your approval' },
      { kind: 'p', text: md`Hi ${v.firstName}, a live key can act for ${v.business} on NaiView, so the owner approves each one.` },
      { kind: 'facts', rows: [['Asked by', v.developer], ['Access', v.access], ['Reason', v.reason]] },
      { kind: 'button', label: 'Review the request', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const F19 = define({
  ...row('F19', 'Live API key created', 'Later', 'Developer and owner', 'The owner approves'),
  sample: { business: 'Brightdesk Labs', owner: 'Nikhil Rao', keyStart: 'nv_live_4F9C', access: 'Read reviews, post replies' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `A live API key for ${v.business} is ready`,
    preheader: `Approved by ${v.owner}.`,
    blocks: [
      { kind: 'h', text: 'Your live API key is ready' },
      { kind: 'p', text: md`${v.owner} approved a live key for ${v.business}. Copy it from the developer portal: we show it only once.` },
      { kind: 'facts', rows: [['Starts with', v.keyStart], ['Access', v.access]] },
      { kind: 'button', label: 'Open the developer portal', href: at(ctx.siteUrl, '/developers/keys') },
      { kind: 'notice', tone: 'warn', text: 'Anyone with the key can act for your business. Keep it on your server, never in a web page or an app.' },
    ],
  }),
});

const F20 = define({
  ...row('F20', 'Payout account changed', 'Later', 'Every owner', 'First payout waits 48 hours (72 from a new device); a link to stop it'),
  sample: { ...OWNER, by: 'Priya Menon', when: '21 Dec 2026, 11:20 am IST', account: 'Bank account ending 4821', firstPayout: '23 Dec 2026, 11:20 am IST', stopPath: '/business/payouts/stop?t=P8R2' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `Payouts for ${v.business} will go to a new account`,
    preheader: `Changed by ${v.by}. Not right? Stop it now.`,
    blocks: [
      { kind: 'h', text: 'Your payout account changed' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} changed where ${v.business}’s payouts go.` },
      { kind: 'facts', rows: [['New account', v.account], ['Changed', v.when], ['First payout there', `Not before ${v.firstPayout}`]] },
      { kind: 'button', label: 'Stop this change', href: at(ctx.siteUrl, v.stopPath) },
      { kind: 'small', text: 'We hold the first payout to a new account for 48 hours, or 72 when it’s changed from a new device, so there’s time to stop it.' },
    ],
  }),
});

const F21 = define({
  ...row('F21', 'Business account closing (proposed)', 'Later', 'Owners', 'The owner closes the account; 30 days to change course'),
  sample: { ...OWNER, by: 'Priya Menon', date: '20 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.business}’s NaiView account closes on ${v.date}`,
    preheader: 'You have until then to keep it open.',
    blocks: [
      { kind: 'h', text: 'Your business account is closing' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} asked to close ${v.business}’s account. On ${v.date}:` },
      { kind: 'list', items: ['Paid tools stop, and your plan isn’t renewed.', 'Your team loses access.', md`The ${v.product} page and its reviews stay public, like every page on NaiView.`] },
      { kind: 'button', label: 'Keep the account open', href: at(ctx.siteUrl, '/business/close/cancel') },
    ],
  }),
});

const F22 = define({
  ...row('F22', 'New listing not added', 'Now', 'The person who asked', 'The desk turns down a new listing'),
  sample: { firstName: 'Nikhil', product: 'LedgerLeaf', reason: 'its website doesn’t say what the product does or how to buy it' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `We didn’t add ${v.product} to NaiView`,
    preheader: 'Here’s why, and what to do next.',
    blocks: [
      { kind: 'h', text: `${v.product} wasn’t added` },
      { kind: 'p', text: md`Hi ${v.firstName}, a person on our team checked ${v.product} and didn’t add it, because ${v.reason}.` },
      { kind: 'p', text: md`Once that’s fixed, ${link('list it again', at(ctx.siteUrl, '/business/new'))}. Listing is free, and paying never changes what we decide.` },
      { kind: 'sign', text: 'The NaiView team' },
    ],
  }),
});

const AGENCY = { firstName: OWNER.firstName, business: OWNER.business, agency: 'Growthwala Digital', path: '/business/agencies/01J' };

const F23 = define({
  ...row('F23', 'An agency asks for access', 'Now', 'Owners', 'An agency asks to work on the business’s page; 14 days to answer'),
  sample: { ...AGENCY, site: 'growthwala.example', by: 'Ankit Jain', tasks: 'Send review invites, Reports', reason: 'We run your customer emails and want to send review invites with them.', answerBy: '4 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.agency} asks to work on ${v.business}’s page`,
    preheader: 'You choose what they can do, or say no.',
    blocks: [
      { kind: 'h', text: 'An agency asks for access' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} from ${v.agency} asks to do some of ${v.business}’s work on NaiView. They proved they work at ${v.site}.` },
      { kind: 'facts', rows: [['Tasks', v.tasks], ['Why', v.reason], ['Answer by', v.answerBy]] },
      { kind: 'button', label: 'Answer the request', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'Agencies never see billing, your team, security, automations or requests from buyers. Don’t know them? Turn them down.' },
    ],
  }),
});

const F24 = define({
  ...row('F24', 'Agency access started', 'Now', 'Every owner', 'An owner approves an agency’s request'),
  sample: { ...AGENCY, by: 'Priya Menon', tasks: 'Send review invites, Reports', until: '21 Mar 2027' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `${v.agency} can work on ${v.business}’s page now`,
    preheader: `Until ${v.until}. An owner can end it any time.`,
    blocks: [
      { kind: 'h', text: 'An agency has access' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} let ${v.agency} work on ${v.business}’s page.` },
      { kind: 'facts', rows: [['Tasks', v.tasks], ['Ends', `${v.until}, unless an owner renews it`]] },
      { kind: 'button', label: 'See or end access', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'Everything they do is in your log, with the name of the person who did it.' },
    ],
  }),
});

const F25 = define({
  ...row('F25', 'Your request was answered', 'Now', 'The agency person who asked', 'An owner approves or turns down an agency’s request'),
  sample: { firstName: 'Ankit', business: 'Brightdesk Labs', yes: true, tasks: 'Send review invites, Reports', until: '21 Mar 2027', askAgain: '20 Jan 2027', path: '/business/agency/clients/01J' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: v.yes ? `You can work on ${v.business}’s page now` : `${v.business} turned your request down`,
    preheader: v.yes ? `Until ${v.until}.` : `You can ask again from ${v.askAgain}.`,
    blocks: v.yes
      ? [
          { kind: 'h', text: `${v.business} said yes` },
          { kind: 'p', text: md`Hi ${v.firstName}, an owner approved your request.` },
          { kind: 'facts', rows: [['Tasks', v.tasks], ['Ends', `${v.until}, unless they renew it`]] },
          { kind: 'button', label: 'Open this client', href: at(ctx.siteUrl, v.path) },
          { kind: 'small', text: 'You need two-step sign-in on. The client sees everything your agency does.' },
        ]
      : [
          { kind: 'h', text: `${v.business} said no` },
          { kind: 'p', text: md`Hi ${v.firstName}, an owner turned your request down. You can ask again from ${v.askAgain}.` },
          { kind: 'button', label: 'Go to your agency', href: at(ctx.siteUrl, '/business/agency') },
        ],
  }),
});

const F26 = define({
  ...row('F26', 'Agency access ends soon', 'Now', 'Owners', '7 days before an agency’s access ends'),
  sample: { ...AGENCY, until: '21 Mar 2027' },
  build: (v, ctx) => ({
    stream: 'business',
    subject: `${v.agency}’s access ends on ${v.until}`,
    preheader: 'Renew it to keep them working on your page.',
    blocks: [
      { kind: 'h', text: 'Agency access ends soon' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.agency} can work on ${v.business}’s page until ${v.until}. If you do nothing, it ends by itself.` },
      { kind: 'button', label: 'Renew for 90 days', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const F27 = define({
  ...row('F27', 'Agency access ended', 'Now', 'Every owner, and the agency’s owners', 'Someone ends it, the time runs out, or the agency closes'),
  sample: { ...AGENCY, when: '21 Mar 2027', how: 'Priya Menon ended it' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `${v.agency} no longer works on ${v.business}’s page`,
    preheader: `${v.how}.`,
    blocks: [
      { kind: 'h', text: 'Agency access ended' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.agency}’s access to ${v.business}’s page on NaiView ended.` },
      { kind: 'facts', rows: [['When', v.when], ['Why', v.how]] },
      { kind: 'button', label: 'See what was done', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const F28 = define({
  ...row('F28', 'A client’s agency was removed', 'Now', 'Every owner of every client', 'The desk removes an agency that broke a rule'),
  sample: { ...AGENCY, reason: 'It offered gift cards to customers in return for good reviews.' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `We removed ${v.agency} from NaiView`,
    preheader: `Its access to ${v.business}’s page has ended.`,
    blocks: [
      { kind: 'h', text: `${v.agency} was removed` },
      { kind: 'p', text: md`Hi ${v.firstName}, we removed ${v.agency} from NaiView, so it can’t work on ${v.business}’s page any more. Your page, reviews and widgets stay as they are.` },
      { kind: 'facts', rows: [['Why', v.reason]] },
      { kind: 'button', label: 'See what they did for you', href: at(ctx.siteUrl, v.path) },
      { kind: 'small', text: 'Invites they already sent still work. You can cancel any of them from your invites page.' },
    ],
  }),
});

const F29 = define({
  ...row('F29', 'Your agency was removed', 'Now', 'The agency’s owners', 'The desk removes an agency that broke a rule'),
  sample: { firstName: 'Ankit', agency: 'Growthwala Digital', reason: 'It offered gift cards to customers in return for good reviews.' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `We removed ${v.agency} from NaiView`,
    preheader: 'Its access to every client has ended.',
    blocks: [
      { kind: 'h', text: 'Your agency was removed' },
      { kind: 'p', text: md`Hi ${v.firstName}, we removed ${v.agency} from NaiView. Its access to every client has ended, and we told each client. Your own account still works.` },
      { kind: 'facts', rows: [['Why', v.reason]] },
      { kind: 'button', label: 'Contact support', href: at(ctx.siteUrl, '/support/new') },
      { kind: 'small', text: 'Think we got this wrong? Tell support what happened, and a person will look again.' },
    ],
  }),
});

export const emailsF = { F01, F02, F03, F04, F05, F06, F07, F08, F09, F10, F11, F12, F13, F14, F15, F16, F17, F18, F19, F20, F21, F22, F23, F24, F25, F26, F27, F28, F29 };
