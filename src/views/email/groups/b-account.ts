import { appeal, at, define, guidelines, hi, inventory, link, md, sign } from '../kit';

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

const B13 = define({
  ...row('B13', 'Account suspended', 'Desk', 'Account holder', 'A Trust desk decision; one appeal within 30 days'),
  sample: { firstName: 'Rohan', until: '20 Jan 2027', reasonText: 'you posted reviews copied from other people’s.', appealPath: '/appeals/new?d=D-7Q4M', decisionId: 'D-7Q4M' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: `Your NaiView account is suspended until ${v.until}`,
    preheader: 'You can appeal once within 30 days.',
    blocks: [
      { kind: 'h', text: 'Your account is suspended' },
      hi(v.firstName),
      { kind: 'p', text: md`We’ve suspended your account until ${v.until} because ${v.reasonText}` },
      { kind: 'p', text: 'You can still sign in and read, but you can’t post reviews, replies or reports.' },
      appeal(ctx, v.appealPath),
      sign(`Decision ${v.decisionId}`),
    ],
  }),
});

const B14 = define({
  ...row('B14', 'Account banned', 'Desk', 'Account holder', 'Two staff decide; one appeal to the Trust lead'),
  sample: { firstName: 'Rohan', reasonText: 'it was part of a group posting fake reviews.', appealPath: '/appeals/new?d=D-9X2C', decisionId: 'D-9X2C' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: 'Your NaiView account is banned',
    preheader: 'You can appeal once to our Trust lead within 30 days.',
    blocks: [
      { kind: 'h', text: 'Your account is banned' },
      hi(v.firstName),
      { kind: 'p', text: md`Two people on our Trust team reviewed your account and banned it because ${v.reasonText} You can no longer sign in or post on NaiView.` },
      { kind: 'p', text: md`Think we’re wrong? You can ${link('appeal to our Trust lead', at(ctx.siteUrl, v.appealPath))} once within 30 days. They had no part in this decision and will reply within 5 working days.` },
      sign(`Decision ${v.decisionId}`),
    ],
  }),
});

const B15 = define({
  ...row('B15', 'Account restored', 'Desk', 'Account holder', 'A suspension ends or an appeal succeeds'),
  sample: { firstName: 'Rohan', why: 'appeal' as 'appeal' | 'ended' },
  build: (v, ctx) => ({
    stream: 'trust',
    subject: 'Your NaiView account is active again',
    preheader: 'You can post reviews again.',
    blocks: [
      { kind: 'h', text: 'Your account is back' },
      hi(v.firstName),
      {
        kind: 'p',
        text: v.why === 'appeal' ? 'We’ve looked at your appeal and agree with you. Your account is fully restored.' : 'Your suspension has ended, and your account is fully restored.',
      },
      { kind: 'p', text: md`You can post again. Our ${guidelines(ctx)} haven’t changed.` },
      { kind: 'button', label: 'Sign in', href: at(ctx.siteUrl, '/signin') },
      sign(),
    ],
  }),
});

export const emailsB = { B01, B13, B14, B15 };
