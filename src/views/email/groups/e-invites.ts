import type { Block, EmailContext } from '../layout';
import { at, define, inventory, link, md, only } from '../kit';

const row = inventory('E');

/** Sent as "NaiView for {business}". The footer says why and offers "Stop review invites". */
const INVITE = {
  firstName: 'Kavya',
  business: 'Brightdesk Labs',
  product: 'LedgerLeaf',
  expires: '20 Jan 2027',
  reviewPath: '/r/inv_9K3T7Q',
  stopPath: '/invites/stop/sample-token',
};
/** The business's own words (K07), names already filled in, split where the link goes. */
interface Own {
  subject: string;
  before: string;
  after: string;
  signOff: string;
}
type Invite = typeof INVITE & { message?: Own };

const ask = (v: Invite, ctx: EmailContext, reward?: string): Block[] => [
  { kind: 'h', text: `Review ${v.product}` },
  { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} asked us to invite you to review ${v.product}. Tell other buyers what works and what doesn’t. It takes about 5 minutes.` },
  ...only(!!reward, { kind: 'p', text: md`Once your review passes our checks, ${v.business} will send you ${reward ?? ''}, whatever rating you give. Your review will show that you got it.` }),
  { kind: 'button', label: 'Write your review', href: at(ctx.siteUrl, v.reviewPath) },
  { kind: 'small', text: md`The link is yours alone and works until ${v.expires}. ${v.business} can’t see or change your review before it’s published.` },
];

/** The business's message, with the link where they put it, then NaiView's fixed line about the link. */
const own = (v: Invite, m: Own, ctx: EmailContext): Block[] => {
  const url = at(ctx.siteUrl, v.reviewPath);
  const pre = m.before.split('\n');
  const post = m.after.split('\n');
  const lines = [...pre.slice(0, -1).map((t) => md`${t}`), md`${pre.at(-1) ?? ''}${link(url.replace(/^https?:\/\//, ''), url)}${post[0] ?? ''}`, ...post.slice(1).map((t) => md`${t}`)];
  return [
    ...lines.filter((t) => t.trim()).map((text): Block => ({ kind: 'p', text })),
    { kind: 'p', text: md`${m.signOff}` },
    { kind: 'small', text: md`The link is yours alone and works until ${v.expires}. ${v.business} can’t see or change your review before it’s published.` },
  ];
};
const glimpse = (m: Own) => `${m.before} ${m.after}`.replace(/\s+/g, ' ').trim().slice(0, 110);

const E01 = define({
  ...row('E01', 'Review invite', 'Now', 'Customer', 'A business invites one customer'),
  sample: INVITE as Invite,
  build: (v, ctx) => ({
    stream: 'invite',
    business: v.business,
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    subject: v.message?.subject ?? `How’s ${v.product} working for you?`,
    preheader: v.message ? glimpse(v.message) : `${v.business} would like your honest review. About 5 minutes.`,
    blocks: v.message ? own(v, v.message, ctx) : ask(v, ctx),
  }),
});

const E02 = define({
  ...row('E02', 'Review invite with a reward', 'Later', 'Customer', 'The same, in a reward campaign, with the fixed reward line'),
  sample: { ...INVITE, reward: 'a $10 gift card' },
  build: (v, ctx) => ({
    stream: 'invite',
    business: v.business,
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    subject: `How’s ${v.product} working for you?`,
    preheader: `Review it and get ${v.reward}, whatever rating you give.`,
    blocks: ask(v, ctx, v.reward),
  }),
});

const E03 = define({
  ...row('E03', 'Reminder', 'Now', 'Customer', 'Unopened after 4 days, or the days the business chose'),
  sample: { ...INVITE, sent: '17 Dec 2026' } as Invite & { sent: string },
  build: (v, ctx) => ({
    stream: 'invite',
    business: v.business,
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    subject: v.message ? `Reminder: ${v.message.subject}` : `Still time to review ${v.product}`,
    preheader: `Your invite from ${v.business} is open until ${v.expires}.`,
    blocks: v.message ? own(v, v.message, ctx) : [
      { kind: 'h', text: 'Your invite is still open' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} invited you on ${v.sent} to review ${v.product}. If you have 5 minutes, your invite is open until ${v.expires}.` },
      { kind: 'button', label: 'Write your review', href: at(ctx.siteUrl, v.reviewPath) },
    ],
  }),
});

const E04 = define({
  ...row('E04', 'Last reminder', 'Off', 'Customer', 'Never: nobody gets more than 2 invite emails in 30 days'),
  sample: INVITE,
  build: (v, ctx) => ({
    stream: 'invite',
    business: v.business,
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    subject: `Last reminder: review ${v.product}`,
    preheader: `Your invite closes on ${v.expires}.`,
    blocks: [
      { kind: 'h', text: 'Your invite closes soon' },
      { kind: 'p', text: md`Hi ${v.firstName}, this is the last email about ${v.business}’s invite to review ${v.product}. It closes on ${v.expires}.` },
      { kind: 'button', label: 'Write your review', href: at(ctx.siteUrl, v.reviewPath) },
    ],
  }),
});

const E05 = define({
  ...row('E05', 'Test invite', 'Now', 'The business user', '“Send me a test”; its link can’t start a review'),
  sample: { ...INVITE, firstName: 'Nikhil', reviewPath: '/r/test_4B8M2C' } as Invite,
  build: (v, ctx) => ({
    stream: 'invite',
    business: v.business,
    subject: `Test: ${v.message?.subject ?? `How’s ${v.product} working for you?`}`,
    preheader: 'This is how your customers will see the invite.',
    why: 'You asked for a test invite from your NaiView business account.',
    blocks: [
      { kind: 'notice', tone: 'warn', text: 'This is a test. The link shows what your customers see, but it can’t start a review.' },
      ...(v.message ? own(v, v.message, ctx) : ask(v, ctx)),
    ],
  }),
});

const E06 = define({
  ...row('E06', 'You won’t get review invites', 'Now', 'Customer', 'The customer stops all invites, from every business'),
  sample: { firstName: 'Kavya' },
  build: (v, ctx) => ({
    stream: 'account',
    subject: 'You won’t get review invites from NaiView',
    preheader: 'From any business. You can still review on your own.',
    why: 'You get this because you asked to stop review invites.',
    blocks: [
      { kind: 'h', text: 'Review invites stopped' },
      { kind: 'p', text: md`Hi ${v.firstName}, no business can send you a review invite through NaiView now. You can still write a review on your own any time.` },
      { kind: 'button2', label: 'Turn invites back on', href: at(ctx.siteUrl, '/account/invites') },
    ],
  }),
});

export const emailsE = { E01, E02, E03, E04, E05, E06 };
