import type { Block } from '../layout';
import { at, codeBlocks, define, inventory, link, mask, md, notYou, only, plural } from '../kit';

const row = inventory('A');

const A01 = define({
  ...row('A01', 'Sign-in code', 'Live', 'The address typed', 'Someone asks for a code'),
  sample: { code: '482913' },
  build: (v) => ({
    stream: 'security',
    subject: `${v.code} is your NaiView code`,
    preheader: 'It works for 10 minutes. Don’t share it.',
    blocks: codeBlocks(v.code, 'Your sign-in code', 'Enter it on the sign-in page within 10 minutes.'),
  }),
});

const A01hi = define({
  ...row('A01', 'Sign-in code, Hindi', 'Live', 'The address typed', 'Someone asks for a code and reads NaiView in Hindi'),
  sample: { code: '482913' },
  build: (v) => ({
    stream: 'security',
    lang: 'hi',
    subject: `${v.code} आपका NaiView कोड है`,
    preheader: 'यह 10 मिनट तक चलेगा। किसी को न बताएँ।',
    blocks: [
      { kind: 'h', text: 'आपका साइन-इन कोड' },
      { kind: 'p', text: 'इसे 10 मिनट के अंदर साइन-इन पेज पर डालें।' },
      { kind: 'code', code: v.code },
      { kind: 'notice', tone: 'info', text: 'NaiView यह कोड कभी नहीं माँगता। जो माँगे, वह हम नहीं हैं।' },
      { kind: 'small', text: 'आपने साइन इन नहीं किया? इस ईमेल को छोड़ दें। कोड के बिना कोई अंदर नहीं आ सकता।' },
    ],
  }),
});

const A02 = define({
  ...row('A02', 'New sign-in', 'Live', 'Account holder', 'Someone signs in from a browser not used before'),
  sample: { firstName: 'Meera', when: '21 Dec 2026, 9:42 am IST', device: 'Chrome on Windows', place: 'India', securePath: '/account/secure/0190b2c4-7d1e-7a3f-9c2b-5e8d1f4a6b3c.1766290920000.5f2a9c1e7b3d4f6a8c0e2b4d6f8a0c2e', confirmPath: '/account/this-was-me' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'New sign-in to your NaiView account',
    preheader: `${v.device}, ${v.place}. Was this you?`,
    blocks: [
      { kind: 'h', text: 'Was this you?' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone just signed in to your account from a new device.` },
      { kind: 'facts', rows: [['When', v.when], ['Device', v.device], ['Place', v.place]] },
      { kind: 'p', text: 'If it was you, you’re all set. If not, secure your account now. We’ll sign out every device, and you can sign back in with a new code.' },
      { kind: 'button', label: 'Secure my account', href: at(ctx.siteUrl, v.securePath) },
      { kind: 'button2', label: 'Yes, this was me', href: at(ctx.siteUrl, v.confirmPath) },
    ],
  }),
});

/** Where a change came from, as most security emails show it. */
const SEEN = { firstName: 'Meera', when: '21 Dec 2026, 9:42 am IST', device: 'Chrome on Windows', place: 'India' };
const SECURE = { ...SEEN, securePath: '/account/secure/0190b2c4-7d1e-7a3f-9c2b-5e8d1f4a6b3c.1766290920000.5f2a9c1e7b3d4f6a8c0e2b4d6f8a0c2e' };
const seen = (v: typeof SEEN): Block => ({ kind: 'facts', rows: [['When', v.when], ['Device', v.device], ['Place', v.place]] });

const A03 = define({
  ...row('A03', 'Account secured', 'Live', 'Account holder', '“Secure my account” in a security email: every device signed out, the password and passkeys removed'),
  sample: { firstName: 'Meera', when: '21 Dec 2026, 9:58 am IST', count: 4, removed: 'your password and 1 passkey', twoStep: true },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'We signed you out of NaiView everywhere',
    preheader: 'Sign back in with a code, then check two things.',
    blocks: [
      { kind: 'h', text: 'Your account is secure' },
      { kind: 'p', text: md`Hi ${v.firstName}, you asked us to secure your account on ${v.when}. We signed out every device that was signed in, ${v.count} in all.` },
      ...only(!!v.removed, { kind: 'p', text: md`We also removed ${v.removed}, in case someone else added them. Add yours again once you’re back in.` }),
      ...only(!!v.twoStep, { kind: 'p', text: md`Two-step sign-in stays on. If someone else turned it on, choose ${link('Recover your account', at(ctx.siteUrl, '/signin/recover'))} at the second step.` }),
      { kind: 'p', text: 'Sign back in with a code, then check:' },
      { kind: 'steps', items: ['Your email password, since that’s where your codes arrive.', 'Your recent reviews and replies.'] },
      { kind: 'button', label: 'Sign in', href: at(ctx.siteUrl, '/signin') },
      { kind: 'small', text: 'If something changed that you didn’t do, write to security@naiview.com.' },
    ],
  }),
});

const A04 = define({
  ...row('A04', 'Password added', 'Now', 'Account holder', 'A password is set for the first time'),
  sample: SECURE,
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'You added a password to NaiView',
    preheader: 'You can sign in with it or with an email code.',
    blocks: [
      { kind: 'h', text: 'Password added' },
      { kind: 'p', text: md`Hi ${v.firstName}, your account now has a password. You can sign in with it or with an email code, whichever suits you.` },
      seen(v),
      ...notYou(ctx, 'add a password', v.securePath),
    ],
  }),
});

const A05 = define({
  ...row('A05', 'Password changed', 'Now', 'Account holder', 'The password changes; every other device is signed out'),
  sample: SECURE,
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Your NaiView password was changed',
    preheader: 'We signed out your other devices.',
    blocks: [
      { kind: 'h', text: 'Password changed' },
      { kind: 'p', text: md`Hi ${v.firstName}, your password was changed, and we signed out every other device. Use the new password to sign in there again.` },
      seen(v),
      ...notYou(ctx, 'change it', v.securePath),
    ],
  }),
});

const A06 = define({
  ...row('A06', 'Reset your password', 'Now', 'Account holder', 'A reset is asked for an existing account; the link lasts 30 minutes and works once'),
  sample: { resetPath: '/signin/reset/Xq3vL9tR2mK7wP4nB8cF1hJ6yD0sG5aZ-eU_iO2kT7w' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Reset your NaiView password',
    preheader: 'The link works once, for 30 minutes.',
    blocks: [
      { kind: 'h', text: 'Reset your password' },
      { kind: 'p', text: 'Someone asked to reset the password for this account. If it was you, choose a new one.' },
      { kind: 'button', label: 'Choose a new password', href: at(ctx.siteUrl, v.resetPath) },
      { kind: 'small', text: 'The link works once and stops after 30 minutes. Didn’t ask? Ignore this email, and your password stays as it is.' },
    ],
  }),
});

const A07 = define({
  ...row('A07', 'Password sign-in paused', 'Now', 'Account holder', '5 wrong passwords in 15 minutes; codes still work'),
  sample: SEEN,
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Password sign-in to NaiView is paused',
    preheader: 'For 15 minutes, after 5 wrong passwords. Codes still work.',
    blocks: [
      { kind: 'h', text: 'Password sign-in is paused' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone typed the wrong password for your account 5 times, so we paused password sign-in for 15 minutes. You can still sign in with an email code.` },
      { kind: 'facts', rows: [['Last try', v.when], ['Device', v.device], ['Place', v.place]] },
      { kind: 'p', text: 'Wasn’t you? Someone may be guessing. Choose a new password so a guessed one never works.' },
      { kind: 'button', label: 'Reset your password', href: at(ctx.siteUrl, '/signin/forgot') },
      { kind: 'small', text: 'Nobody got in: every one of those passwords was wrong.' },
    ],
  }),
});

const A08 = define({
  ...row('A08', 'Change your password', 'Now', 'Account holder', 'A password sign-in finds the password in a known leak'),
  sample: { firstName: 'Meera' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Your NaiView password is on a list of leaked passwords',
    preheader: 'The leak was on another website. Please change it today.',
    blocks: [
      { kind: 'h', text: 'Please change your password' },
      { kind: 'p', text: md`Hi ${v.firstName}, we check passwords against lists leaked from other websites, and yours is on one. Anyone with that list could try it on your account.` },
      { kind: 'button', label: 'Change your password', href: at(ctx.siteUrl, '/account/password') },
      { kind: 'small', text: 'Use one you don’t use anywhere else. If you used this password on other sites, change it there too.' },
    ],
  }),
});

const A09 = define({
  ...row('A09', 'Email change requested', 'Now', 'Old address', 'A change is asked for; it finishes in 72 hours (96 from a new device); cancel link'),
  sample: { ...SEEN, newEmail: 'meera.joshi@brightdesk.example', due: '24 Dec 2026, 9:42 am IST', cancelPath: '/account/email/cancel/0190b2c4-7d1e-7a3f-9c2b-5e8d1f4a6b3c.5f2a9c1e7b3d4f6a8c0e2b4d6f8a0c2e' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Your NaiView email is about to change',
    preheader: `It changes on ${v.due} unless you cancel.`,
    blocks: [
      { kind: 'h', text: 'Your email is about to change' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone signed in to your account asked to move it to a new email address.` },
      { kind: 'facts', rows: [['New address', mask(v.newEmail)], ['Asked from', `${v.device}, ${v.place}`], ['Changes on', v.due]] },
      { kind: 'p', text: 'If it was you, there’s nothing to do. If not, cancel it now, then secure your account.' },
      { kind: 'button', label: 'Cancel this change', href: at(ctx.siteUrl, v.cancelPath) },
      { kind: 'small', text: 'We wait 72 hours, or 96 when a browser new to your account asked, so a stolen sign-in can’t take your account straight away. Cancelling also signs out every device.' },
    ],
  }),
});

const A10 = define({
  ...row('A10', 'Confirm your new email', 'Now', 'New address', 'A code to prove the new address'),
  sample: { code: '615204' },
  build: (v) => ({
    stream: 'security',
    subject: `${v.code} is your code to confirm this email`,
    preheader: 'It works for 10 minutes. Don’t share it.',
    blocks: [
      { kind: 'h', text: 'Confirm your new email' },
      { kind: 'p', text: 'Enter this code in your NaiView account within 10 minutes to confirm this address.' },
      { kind: 'code', code: v.code },
      { kind: 'small', text: 'Didn’t ask to use this address for NaiView? Ignore this email. Nothing changes without the code.' },
    ],
  }),
});

const A11 = define({
  ...row('A11', 'Email changed', 'Now', 'Old and new addresses', 'The wait ends'),
  sample: { firstName: 'Meera', oldEmail: 'meera.j@mailbox.example', newEmail: 'meera.joshi@brightdesk.example' },
  build: (v) => ({
    stream: 'security',
    subject: 'Your NaiView email address has changed',
    preheader: `Codes now go to ${mask(v.newEmail)}.`,
    blocks: [
      { kind: 'h', text: 'Your email has changed' },
      { kind: 'p', text: md`Hi ${v.firstName}, your account now uses ${mask(v.newEmail)}. Sign-in codes and emails go there from now on, and ${mask(v.oldEmail)} no longer signs in to it.` },
      { kind: 'p', text: md`Didn’t make this change? Email security@naiview.com from ${mask(v.oldEmail)}. The Trust team can lock the account while they check.` },
    ],
  }),
});

const A12 = define({
  ...row('A12', 'Email change cancelled', 'Now', 'Old and new addresses', 'The person or the old address cancels'),
  sample: { firstName: 'Meera', oldEmail: 'meera.j@mailbox.example', newEmail: 'meera.joshi@brightdesk.example' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'The change to your NaiView email was cancelled',
    preheader: `Your account still uses ${mask(v.oldEmail)}.`,
    blocks: [
      { kind: 'h', text: 'Email change cancelled' },
      { kind: 'p', text: md`Hi ${v.firstName}, the move to ${mask(v.newEmail)} was cancelled, so your account still uses ${mask(v.oldEmail)}.` },
      { kind: 'p', text: md`Still want the change? Ask again from ${link('your account', at(ctx.siteUrl, '/account'))}.` },
    ],
  }),
});

const A13 = define({
  ...row('A13', 'Account recovery started', 'Live', 'Account holder', 'Recovery passes its check and the 72-hour wait starts; “Stop recovery” link'),
  sample: { ...SEEN, due: '24 Dec 2026, 9:42 am IST', stopPath: '/signin/recover/stop/0190b2c4-7d1e-7a3f-9c2b-5e8d1f4a6b3c.5f2a9c1e7b3d4f6a8c0e2b4d6f8a0c2e', taken: false },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Someone asked to recover your NaiView account',
    preheader: `If it wasn’t you, stop it before ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Was this you?' },
      { kind: 'p', text: md`Hi ${v.firstName}, someone signed in with a code from this email and said they lost their passkey, authenticator app and backup codes. Unless it’s stopped, on ${v.due} we remove two-step sign-in and every passkey, and sign out every device.` },
      ...only(v.taken, { kind: 'p', text: 'They also said someone else is using your account, so we already signed out every device and removed the password and passkeys.' }),
      { kind: 'facts', rows: [['Asked from', `${v.device}, ${v.place}`], ['Asked on', v.when], ['Ends on', v.due]] },
      { kind: 'button', label: 'Stop recovery', href: at(ctx.siteUrl, v.stopPath) },
      { kind: 'p', text: 'If it was you, there’s nothing to do. Nobody at NaiView can shorten the wait.' },
      { kind: 'small', text: 'Not you? Stop it, then change your email password: whoever asked could read your codes.' },
    ],
  }),
});

const A14 = define({
  ...row('A14', 'Account recovered', 'Live', 'Account holder', 'The 72-hour wait ends without a stop'),
  sample: { firstName: 'Meera' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Your NaiView account is recovered',
    preheader: 'Sign in with an email code, then turn on two-step sign-in again.',
    blocks: [
      { kind: 'h', text: 'Your account is recovered' },
      { kind: 'p', text: md`Hi ${v.firstName}, the 72-hour wait is over. We removed two-step sign-in and every passkey, and signed out every device.` },
      { kind: 'steps', items: ['Sign in with a code sent to this email.', 'Turn on two-step sign-in again, and keep the new backup codes somewhere safe.', 'Check your recent reviews and replies.'] },
      { kind: 'button', label: 'Sign in', href: at(ctx.siteUrl, '/signin') },
    ],
  }),
});

const A15 = define({
  ...row('A15', 'Passkey added', 'Now', 'Account holder', 'A passkey is saved, after an email code'),
  sample: { ...SECURE, passkey: 'Safari on iPhone or iPad' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'A passkey was added to your NaiView account',
    preheader: 'You can sign in with it instead of a code.',
    blocks: [
      { kind: 'h', text: 'Passkey added' },
      { kind: 'p', text: md`Hi ${v.firstName}, you can now sign in with the passkey made on ${v.passkey}, without waiting for a code.` },
      seen(v),
      ...notYou(ctx, 'add it', v.securePath),
    ],
  }),
});

const A16 = define({
  ...row('A16', 'Passkey removed', 'Now', 'Account holder', 'A passkey is deleted'),
  sample: { ...SECURE, passkey: 'Safari on iPhone or iPad' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'A passkey was removed from your NaiView account',
    preheader: 'It can no longer sign in.',
    blocks: [
      { kind: 'h', text: 'Passkey removed' },
      { kind: 'p', text: md`Hi ${v.firstName}, the passkey made on ${v.passkey} was removed from your account and can no longer sign in. Email codes still work.` },
      seen(v),
      ...notYou(ctx, 'remove it', v.securePath),
    ],
  }),
});

const A17 = define({
  ...row('A17', 'Two-step sign-in on', 'Now', 'Account holder', 'An authenticator app or passkeys become the second step'),
  sample: { ...SECURE, method: 'app' as 'app' | 'passkey' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Two-step sign-in is on for your NaiView account',
    preheader: v.method === 'app' ? 'A new device now needs a code from your app too.' : 'A new device now needs your passkey too.',
    blocks: [
      { kind: 'h', text: 'Two-step sign-in is on' },
      {
        kind: 'p',
        text: md`Hi ${v.firstName}, from now on, signing in on a new device with an email code or your password also asks for ${v.method === 'app' ? 'a code from your authenticator app' : 'your passkey'}.`,
      },
      seen(v),
      { kind: 'small', text: 'Keep your backup codes somewhere safe. Each one works once if you lose your phone.' },
      ...notYou(ctx, 'turn it on', v.securePath),
    ],
  }),
});

const A18 = define({
  ...row('A18', 'Two-step sign-in off', 'Now', 'Account holder', 'Two-step sign-in is turned off'),
  sample: SECURE,
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'Two-step sign-in is off for your NaiView account',
    preheader: 'An email code or your password alone now signs you in.',
    blocks: [
      { kind: 'h', text: 'Two-step sign-in is off' },
      { kind: 'p', text: md`Hi ${v.firstName}, two-step sign-in was turned off. Signing in on a new device needs only an email code or your password again, and your backup codes no longer work.` },
      seen(v),
      ...notYou(ctx, 'turn it off', v.securePath),
    ],
  }),
});

const A19 = define({
  ...row('A19', 'Backup code used', 'Now', 'Account holder', 'A backup code is used; how many are left'),
  sample: { ...SECURE, left: 2 },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'A backup code was used on your NaiView account',
    preheader: `You have ${plural(v.left, 'backup code')} left.`,
    blocks: [
      { kind: 'h', text: 'A backup code was used' },
      { kind: 'p', text: md`Hi ${v.firstName}, one of your backup codes was used as the second step. You have ${plural(v.left, 'code')} left.` },
      seen(v),
      { kind: 'button', label: 'Make new backup codes', href: at(ctx.siteUrl, '/account/two-step') },
      ...notYou(ctx, 'use it', v.securePath),
    ],
  }),
});

const A20 = define({
  ...row('A20', 'Signed out everywhere', 'Now', 'Account holder', '“Sign out everywhere else” is used'),
  sample: { firstName: 'Meera', when: '21 Dec 2026', count: 3, device: 'Safari on iPhone' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: 'You signed out of NaiView on your other devices',
    preheader: `You’re still signed in on ${v.device}.`,
    blocks: [
      { kind: 'h', text: 'Signed out on your other devices' },
      { kind: 'p', text: md`Hi ${v.firstName}, you chose “Sign out everywhere else” on ${v.when}. We ended ${plural(v.count, 'other sign-in')}. You’re still signed in on ${v.device}.` },
      { kind: 'notice', tone: 'warn', text: 'Wasn’t you? Change your email password first, since that’s where your codes arrive. Then check your devices.' },
      { kind: 'button', label: 'Check your devices', href: at(ctx.siteUrl, '/account') },
    ],
  }),
});

const A21 = define({
  ...row('A21', 'Google or LinkedIn connected', 'Later', 'Account holder', 'A sign-in provider is linked'),
  sample: { ...SEEN, provider: 'Google', providerEmail: 'meera.joshi@mailbox.example' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `You can now sign in to NaiView with ${v.provider}`,
    preheader: mask(v.providerEmail),
    blocks: [
      { kind: 'h', text: `${v.provider} sign-in added` },
      { kind: 'p', text: md`Hi ${v.firstName}, your ${v.provider} account ${mask(v.providerEmail)} can now sign in to NaiView.` },
      seen(v),
      ...notYou(ctx, 'connect it'),
    ],
  }),
});

const A22 = define({
  ...row('A22', 'Sign-in method removed', 'Now', 'Account holder', 'The password is removed (later: a provider too)'),
  sample: { ...SECURE, method: 'Your password', remaining: 'an email code' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `${v.method} was removed from your NaiView account`,
    preheader: `${v.when}, ${v.device}.`,
    blocks: [
      { kind: 'h', text: 'A sign-in method was removed' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.method} was removed from your account. You can still sign in with ${v.remaining}.` },
      seen(v),
      ...notYou(ctx, 'remove it', v.securePath),
    ],
  }),
});

const A23 = define({
  ...row('A23', 'Confirm it’s you', 'Now', 'Account holder', 'Before a data download, an account delete, a first password, a new passkey or handing over a business page (section 58); works once, for 10 minutes'),
  sample: { code: '615204', what: 'delete your account' },
  build: (v, ctx) => ({
    stream: 'security',
    subject: `${v.code} is your code to ${v.what}`,
    preheader: 'It works for 10 minutes. Don’t share it.',
    blocks: [
      { kind: 'h', text: 'Confirm it’s you' },
      { kind: 'p', text: md`You asked to ${v.what} on NaiView. Enter this code within 10 minutes to go ahead.` },
      { kind: 'code', code: v.code },
      { kind: 'notice', tone: 'warn', text: 'Didn’t ask? Don’t share the code. Nothing happens without it.' },
      { kind: 'p', text: md`Someone may be using a browser where you’re signed in. ${link('Sign out everywhere else', at(ctx.siteUrl, '/account#devices'))}, then change your email password, since your codes arrive there.` },
    ],
  }),
});

export const emailsA = { A01, A01hi, A02, A03, A04, A05, A06, A07, A08, A09, A10, A11, A12, A13, A14, A15, A16, A17, A18, A19, A20, A21, A22, A23 };
