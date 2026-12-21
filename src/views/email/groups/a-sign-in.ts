import { at, codeBlocks, define, inventory, md, plural } from '../kit';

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
  ...row('A02', 'New sign-in', 'Now', 'Account holder', 'A device or country not seen before signs in'),
  sample: { firstName: 'Meera', when: '21 Dec 2026, 9:42 am IST', device: 'Chrome on Windows', place: 'Pune, India (approximate)', securePath: '/account/secure', confirmPath: '/account/this-was-me' },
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

export const emailsA = { A01, A01hi, A02, A20 };
