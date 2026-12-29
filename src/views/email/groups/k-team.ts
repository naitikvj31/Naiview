import type { Block } from '../layout';
import { at, define, inventory, md, plural } from '../kit';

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
  sample: { leadName: 'Ishaan', person: 'Ananya Iyer', device: 'Chrome on Mac', place: 'India', when: '21 Dec 2026, 10:05 am IST', path: '/staff/devices/V3N8' },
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

const K05 = define({
  ...row('K05', 'Quarterly access review', 'Now', 'Admins', 'Each quarter, while anyone’s access is unconfirmed'),
  sample: { firstName: 'Ishaan', quarter: 'January to March 2027', people: 6, due: '31 Mar 2027', path: '/team' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Access review for ${v.quarter}: ${plural(v.people, 'person', 'people')} to check`,
    preheader: `Finish by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'Time for the access review' },
      { kind: 'p', text: md`Hi ${v.firstName}, check what each of your ${plural(v.people, 'person', 'people')} can do in the staff console, and remove anything they no longer need. Finish by ${v.due}.` },
      { kind: 'button', label: 'Start the review', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

const K06 = define({
  ...team('K06', 'Role needs re-approval', 'Staff member and manager', 'Every 90 days'),
  sample: { firstName: 'Ishaan', person: 'Ananya Iyer', role: 'Senior moderator', due: '28 Dec 2026', path: '/staff/roles/R-4N1C' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `${v.person}’s ${v.role} role needs re-approval`,
    preheader: `By ${v.due}, or the role ends.`,
    blocks: [
      { kind: 'h', text: 'A role needs re-approval' },
      { kind: 'p', text: md`Hi ${v.firstName}, every 90 days a manager confirms each staff role. Approve ${v.person}’s ${v.role} role by ${v.due}, or it ends that day.` },
      { kind: 'button', label: 'Review the role', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

const K07 = define({
  ...team('K07', 'Higher access granted', 'Staff member', 'Asked per task; ends after 4 hours'),
  sample: { firstName: 'Ananya', access: 'Ban reviewer accounts', task: 'Case S-7H3Q, fake-review group', approver: 'Ishaan Rao', ends: '21 Dec 2026, 2:05 pm IST' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Raised access approved until ${v.ends}`,
    preheader: `${v.access}, approved by ${v.approver}.`,
    blocks: [
      { kind: 'h', text: 'Your raised access is on' },
      { kind: 'facts', rows: [['Access', v.access], ['For', v.task], ['Approved by', v.approver], ['Ends', v.ends]] },
      { kind: 'p', text: 'It ends on its own after 4 hours. Everything you do with it is logged.' },
      { kind: 'button', label: 'Open the staff console', href: at(ctx.adminUrl, '/') },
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

const K09 = define({
  ...team('K09', 'Break-glass opened', 'Founder and on-call engineer', 'Emergency access starts'),
  sample: { firstName: 'Ishaan', person: 'Varun Mehta', when: '21 Dec 2026, 2:10 am IST', reason: 'A broken review import is blocking the LedgerLeaf page', scope: 'Brightdesk Labs data, read and write', recordId: 'BG-0193' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Break-glass opened by ${v.person}`,
    preheader: v.reason,
    blocks: [
      { kind: 'h', text: 'Emergency access is open' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.person} opened emergency access at ${v.when}.` },
      { kind: 'facts', rows: [['Why', v.reason], ['Reaches', v.scope], ['Record', v.recordId]] },
      { kind: 'notice', tone: 'warn', text: 'The affected business must be told within 24 hours. Close the session as soon as the fix is done.' },
      { kind: 'button', label: 'Watch the session', href: at(ctx.adminUrl, `/security/break-glass/${v.recordId}`) },
    ],
  }),
});

const K10 = define({
  ...row('K10', 'Offboarding done', 'Now', 'Admins', 'An admin removes someone’s access on the Team page'),
  sample: {
    firstName: 'Ishaan',
    by: 'Farah Khan',
    person: 'Imran Sheikh',
    date: '21 Dec 2026',
    steps: ['Signed out of the staff console on every device', 'Passkeys deleted, so they can’t sign back in', 'Their past actions kept in the audit log'],
  },
  build: (v) => ({
    stream: 'team',
    subject: `${v.person}’s access is removed`,
    preheader: `Done on ${v.date}.`,
    blocks: [
      { kind: 'h', text: 'Offboarding is done' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} removed ${v.person}’s access to the staff console on ${v.date}. Done:` },
      { kind: 'list', items: v.steps.map((s) => md`${s}`) },
    ],
  }),
});

const K11 = define({
  ...row('K11', 'Appeal waiting', 'Now', 'Senior moderators and trust leads, not the first decider', 'A reviewer appeals a decision, or a member appeals a ban'),
  sample: { firstName: 'Farah', appealId: 'P-6W4DK2QX', about: 'Review not published · LedgerLeaf', due: '30 Dec 2026', path: '/appeals' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Appeal ${v.appealId} needs a decision`,
    preheader: `Decide by ${v.due}.`,
    blocks: [
      { kind: 'h', text: 'An appeal is waiting' },
      { kind: 'p', text: md`Hi ${v.firstName}, you weren’t part of the first decision, so you can decide this one. Take it from the Appeals list.` },
      { kind: 'facts', rows: [['Appeal', v.appealId], ['About', v.about], ['Decide by', v.due]] },
      { kind: 'button', label: 'Open the Appeals list', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

const K12 = define({
  ...team('K12', 'Template change waiting', 'Trust leads', 'An email template change needs a Trust lead'),
  sample: { firstName: 'Farah', by: 'Ananya Iyer', email: 'C06 · Your review needs one change', path: '/staff/templates/changes/TC-0042' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Email change waiting: ${v.email}`,
    preheader: `Changed by ${v.by}. It doesn’t send until a Trust lead approves.`,
    blocks: [
      { kind: 'h', text: 'An email change needs your approval' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.by} changed the wording of “${v.email}”. It doesn’t send until a Trust lead approves.` },
      { kind: 'button', label: 'Review the change', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

const K13 = define({
  ...row('K13', 'Legal order received', 'Now', 'Grievance officer', 'Someone else logs a court order or government notice: the 36-hour clock starts'),
  sample: { firstName: 'Farah', from: 'A district court in India', about: 'Two reviews of Brightdesk Labs', received: '21 Dec 2026, 10:00 am IST', due: '22 Dec 2026, 10:00 pm IST', path: '/legal-requests/7' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Legal order received: act by ${v.due}`,
    preheader: `${v.from}. ${v.about}.`,
    blocks: [
      { kind: 'h', text: 'A legal order arrived' },
      { kind: 'p', text: md`Hi ${v.firstName}, the 36-hour clock started at ${v.received}.` },
      { kind: 'facts', rows: [['From', v.from], ['About', v.about], ['Act by', v.due]] },
      { kind: 'button', label: 'Open the order', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

const K14 = define({
  ...row('K14', 'Grievance due soon', 'Now', 'Grievance officer', '2 days before the 15-day limit'),
  sample: { firstName: 'Farah', caseId: 'GR-2K9D', about: 'A review I reported is still up', due: '5 Jan 2027' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `Grievance ${v.caseId} is due on ${v.due}`,
    preheader: '2 days left of the 15-day limit.',
    blocks: [
      { kind: 'h', text: 'A grievance is due in 2 days' },
      { kind: 'facts', rows: [['Case', v.caseId], ['About', v.about], ['Decide by', v.due]] },
      { kind: 'button', label: 'Open the grievance', href: at(ctx.adminUrl, `/grievances/${v.caseId}`) },
    ],
  }),
});

const K15 = define({
  ...row('K15', 'Proposal answered', 'Live', 'The seller, or every sales manager when the seller has left', 'A business accepts or declines a proposal'),
  sample: { firstName: 'Ishaan', business: 'Brightdesk Labs', proposal: 'PP-8D4N2K', plan: 'Scale, paid yearly', accepted: true, reason: '', path: '/sales/leads/SL-4T7M2Q' },
  build: (v, ctx) => ({
    stream: 'team',
    subject: `${v.business} ${v.accepted ? 'accepted' : 'declined'} your proposal`,
    preheader: v.accepted ? 'Get in touch to set up payment.' : `Why: ${v.reason}.`,
    blocks: [
      { kind: 'h', text: v.accepted ? 'They said yes' : 'They said no' },
      { kind: 'p', text: md`Hi ${v.firstName}, ${v.business} ${v.accepted ? 'accepted' : 'declined'} proposal ${v.proposal}.${v.accepted ? ' We told them NaiView will be in touch to set up payment.' : ''}` },
      { kind: 'facts', rows: [['Plan', v.plan], ...(v.accepted ? [] : [['Why', v.reason] as [string, string]])] },
      { kind: 'button', label: 'Open the lead', href: at(ctx.adminUrl, v.path) },
    ],
  }),
});

export const emailsK = { K01, K02, K03, K04, K05, K06, K07, K08, K09, K10, K11, K12, K13, K14, K15 };
