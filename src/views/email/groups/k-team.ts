import type { Block } from '../layout';
import { at, define, inventory, md } from '../kit';

const row = inventory('K');

const team = (id: string, name: string, to: string, when: string) => row(id, name, 'Desk', to, when);

const K01 = define({
  ...team('K01', 'Join the NaiView team', 'New staff member', 'A staff invite'),
  sample: { firstName: 'Ananya', inviter: 'Ishaan Rao', role: 'Moderator', expires: '24 Dec 2026, 6:00 pm IST', acceptPath: '/staff/join/K7W2' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `${v.inviter} invited you to the NaiView team`,
    preheader: `Join as ${v.role}. The invite expires ${v.expires}.`,
    blocks: [
      { kind: 'h', text: 'Join the NaiView team' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.inviter} has invited you to join NaiView as ${v.role}. To get set up:` },
      { kind: 'steps', items: ['Sign in with your NaiView Google Workspace account.', 'Add two passkeys: one on this device, one as a backup.', 'Finish your role’s training before your first shift.'] },
      { kind: 'button', label: 'Accept the invite', href: at(ctx.adminUrl, v.acceptPath) },
      { kind: 'facts', rows: [['Invite expires', v.expires]] },
      { kind: 'small', text: 'Staff accounts don’t use passwords. Weren’t expecting this? Don’t open the link. Tell security@naiview.com instead.' },
    ],
  }),
});

const K02 = define({
  ...team('K02', 'Add a second passkey', 'Staff member', 'The person has only one passkey'),
  sample: { firstName: 'Ananya', path: '/staff/passkeys' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: 'Please add a backup passkey',
    preheader: 'Lose your only one and you’re locked out.',
    blocks: [
      { kind: 'h', text: 'Add a backup passkey' },
      { kind: 'p', text: md`Hi ${v.firstName}, your staff account has only one passkey. Lose that device and you’re locked out until your lead approves a new one.` },
      { kind: 'button', label: 'Add a passkey', href: at(ctx.adminUrl, v.path) },
      { kind: 'small', text: 'A phone, laptop or security key works. It takes about a minute.' },
    ],
  }),
});

const K03 = define({
  ...team('K03', 'Approve a new device', 'Their lead', 'A staff member signs in from a new device'),
  sample: { leadName: 'Ishaan', person: 'Ananya Iyer', device: 'Chrome on Mac', place: 'Bengaluru, India (approximate)', when: '21 Dec 2026, 10:05 am IST', path: '/staff/devices/V3N8' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `${v.person} needs a new device approved`,
    preheader: `${v.device}, ${v.place}.`,
    blocks: [
      { kind: 'h', text: 'A new device needs your approval' },
      { kind: 'p', text: md`Hi ${v.leadName}, ${v.person} wants to sign in to the staff console from a new device.` },
      { kind: 'facts', rows: [['Device', v.device], ['Place', v.place], ['When', v.when]] },
      { kind: 'button', label: 'Review the request', href: at(ctx.adminUrl, v.path) },
      { kind: 'notice', tone: 'warn', text: 'Before approving, confirm with them on a call or in person. A chat message isn’t enough.' },
    ],
  }),
});

const K04 = define({
  ...team('K04', 'Your device was approved or refused', 'Staff member', 'The lead decides'),
  sample: { firstName: 'Ananya', device: 'Chrome on Mac', approved: true, lead: 'Ishaan Rao' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: v.approved ? 'Your new device is approved' : 'Your new device wasn’t approved',
    preheader: v.device,
    blocks: [
      { kind: 'h', text: v.approved ? 'Your new device is approved' : 'Your new device wasn’t approved' },
      {
        kind: 'p',
        text: v.approved
          ? md`Hi ${v.firstName}, ${v.lead} approved ${v.device}. You can sign in to the staff console with it now.`
          : md`Hi ${v.firstName}, ${v.lead} didn’t approve ${v.device}, so it can’t sign in to the staff console. If that seems wrong, talk to them.`,
      },
      ...(v.approved ? [{ kind: 'button', label: 'Open the staff console', href: at(ctx.adminUrl, '/') } as Block] : []),
    ],
  }),
});

const K08 = define({
  ...team('K08', 'Approval needed', 'Approvers', 'A change needs a second person'),
  sample: { firstName: 'Ishaan', requester: 'Ananya Iyer', change: 'Ban reviewer account U-4T7C', reason: 'Part of a fake-review group, case S-7H3Q', expires: '21 Dec 2026, 2:05 pm IST', path: '/staff/approvals/A-2K5R' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Approval needed: ${v.change}`,
    preheader: `Requested by ${v.requester}.`,
    blocks: [
      { kind: 'h', text: 'A change needs a second approval' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.requester} has asked for a change that needs a second person to approve.` },
      { kind: 'facts', rows: [['Change', v.change], ['Reason given', v.reason], ['Expires', v.expires]] },
      { kind: 'button', label: 'Review the change', href: at(ctx.adminUrl, v.path) },
      { kind: 'small', text: 'You can’t approve your own requests. Raised access lasts 4 hours once approved.' },
    ],
  }),
});

const K11 = define({
  ...team('K11', 'Appeal assigned to you', 'Appeals officer', 'A different person must decide'),
  sample: { firstName: 'Farah', appealId: 'P-6W4D', about: 'A review rejected for a conflict of interest', due: '30 Dec 2026', path: '/staff/appeals/P-6W4D' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Appeal ${v.appealId} is yours to decide`,
    preheader: `Decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'An appeal is waiting for you' },
      { kind: 'p', text: md`Hi ${v.firstName}, you weren’t part of the first decision, so this appeal is yours.` },
      { kind: 'facts', rows: [['Appeal', v.appealId], ['About', v.about], ['Decide by', v.due]] },
      { kind: 'button', label: 'Open the appeal', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

export const emailsK = { K01, K02, K03, K04, K08, K11 };
