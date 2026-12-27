import { at, define, inventory, lit, md } from '../kit';

const row = inventory('M');

/** News is opt-in: every email says why and has one-click unsubscribe. */
const NEWS = { stopPath: '/emails/stop/sample-token' };

const M01 = define({
  ...row('M01', 'NaiView newsletter', 'Now', 'Members who turned on NaiView news', 'A second person on the desk approves the month’s issue'),
  sample: {
    ...NEWS,
    month: 'December 2026',
    lead: 'Three things changed on NaiView this month.',
    items: ['Compare up to 4 tools side by side.', 'Read how we check every review before it goes live.', 'Reviews in Hindi are coming next.'],
    path: '/blog/december-2026',
  },
  build: (v, ctx) => ({
    stream: 'news',
    subject: `NaiView in ${v.month}`,
    preheader: v.lead,
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: `What’s new in ${v.month}` },
      { kind: 'p', text: lit(v.lead) },
      { kind: 'list', items: v.items.map(lit) },
      { kind: 'button', label: 'Read more', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

const M02 = define({
  ...row('M02', 'Award season rules', 'Later', 'Opted-in businesses', 'Before each award cut-off'),
  sample: { ...NEWS, year: '2027', from: '1 Jan 2026', to: '31 Dec 2026', announce: '15 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'news',
    subject: `NaiView Awards ${v.year}: how winners are picked`,
    preheader: `Reviews published ${v.from} to ${v.to} count.`,
    why: 'You get this because you asked for award news for your business. Unsubscribe turns this off in one click.',
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: `The ${v.year} award rules` },
      { kind: 'p', text: md`Winners are announced on ${v.announce}. Only reviews count:` },
      { kind: 'list', items: [md`Verified reviews published from ${v.from} to ${v.to}.`, 'Reviews collected only from happy customers don’t count.', 'Paying NaiView doesn’t help, and no one can buy an award.'] },
      { kind: 'button', label: 'Read the full rules', href: at(ctx.siteUrl, '/awards/rules') },
    ],
  }),
});

const M03 = define({
  ...row('M03', 'Transparency report published', 'Now', 'Members who turned on NaiView news', 'A second person on the desk approves the report for a half-year that has ended'),
  sample: { ...NEWS, period: 'July to December 2026', checked: '18,420', removed: '1,236', fake: '412', orders: '3', path: '/trust/transparency/2026-h2' },
  build: (v, ctx) => ({
    stream: 'news',
    subject: `NaiView transparency report: ${v.period}`,
    preheader: `${v.checked} reviews checked, ${v.removed} removed.`,
    unsubscribeHref: at(ctx.siteUrl, v.stopPath),
    blocks: [
      { kind: 'h', text: 'Our transparency report' },
      { kind: 'p', text: md`Every six months we publish what we checked and removed, and why. For ${v.period}:` },
      { kind: 'facts', rows: [['Reviews checked', v.checked], ['Removed', v.removed], ['Fake reviews found', v.fake], ['Legal orders received', v.orders]] },
      { kind: 'button', label: 'Read the report', href: at(ctx.siteUrl, v.path) },
    ],
  }),
});

export const emailsM = { M01, M02, M03 };
