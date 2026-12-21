import { at, codeBlocks, define, inventory, md } from '../kit';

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

export const emailsF = { F01, F02 };
