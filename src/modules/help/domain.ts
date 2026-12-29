/** Help center (screen H01, section 71): the articles, search and feedback rules. No database here. */
import type { FieldError } from '../../platform/forms';
import { containsEmail, containsPhone } from '../../platform/text';

export const HELP = { searchMin: 2, commentMax: 300, keepCommentDays: 90, feedbackPerHour: 20 } as const;

export const ROLES = ['reviewers', 'businesses'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = { reviewers: 'Reviewers', businesses: 'Businesses' };

export interface Article {
  slug: string;
  role: Role;
  title: string;
  /** Words people search with that the title doesn't have. */
  kw: string;
  steps: string[];
  /** Text to copy, after the steps. */
  code?: { title: string; text: string }[];
  go: { href: string; label: string };
  updated: string;
}

/** Only what is built. Each number here is checked against the code by test/unit/help.test.ts. */
export const ARTICLES: Article[] = [
  {
    slug: 'why-is-my-review-being-checked',
    role: 'reviewers',
    title: 'Why is my review still being checked?',
    kw: 'pending waiting status slow moderation',
    steps: [
      'Most reviews are checked within 24 hours. For now a person on our team reads every review before it goes live.',
      'If we need proof that you use the product, we email you and add a task under My reviews. You have 14 days to send it.',
      'My reviews shows where each review is.',
    ],
    go: { href: '/account/reviews', label: 'My reviews' },
    updated: '2026-12-23',
  },
  {
    slug: 'fix-a-review-we-sent-back',
    role: 'reviewers',
    title: 'Fix and resend a review we sent back',
    kw: 'rejected returned resubmit declined change',
    steps: [
      'The email and My reviews say what to change.',
      'Everything you wrote is still there. Change what we asked and send it again.',
      'Send it within 30 days. It is checked again before it goes live.',
    ],
    go: { href: '/account/reviews', label: 'My reviews' },
    updated: '2026-12-23',
  },
  {
    slug: 'edit-a-published-review',
    role: 'reviewers',
    title: 'Edit a review after it’s published',
    kw: 'change update mistake correct stars',
    steps: [
      'Open My reviews and choose Edit.',
      'You can edit a review up to 3 times in 30 days.',
      'Each edit is checked again, usually within 24 hours. Buyers then see “Edited” and the date.',
    ],
    go: { href: '/account/reviews', label: 'My reviews' },
    updated: '2026-12-23',
  },
  {
    slug: 'review-from-an-invite',
    role: 'reviewers',
    title: 'Write a review from an invite',
    kw: 'invite link email code one-time business asked',
    steps: [
      'The link in the invite works once, for you.',
      'Choose Start my review, then sign in with the code we email you.',
      'Your review shows “Invited by the business”. The business can’t see it before it’s published.',
    ],
    go: { href: '/write-a-review', label: 'Write a review' },
    updated: '2026-12-23',
  },
  {
    slug: 'report-a-review',
    role: 'reviewers',
    title: 'Report a review that breaks the rules',
    kw: 'fake abuse personal details remove false spam',
    steps: [
      'Choose Report on the review and the rule it breaks.',
      'Reports of personal details, threats or extortion are decided within 24 hours. Others within 5 working days.',
      'Paying never removes a review.',
    ],
    go: { href: '/trust/guidelines', label: 'Review guidelines' },
    updated: '2026-12-23',
  },
  {
    slug: 'appeal-a-decision',
    role: 'reviewers',
    title: 'Appeal a decision about your review',
    kw: 'removed rejected unfair disagree appeal',
    steps: [
      'The email about the decision says why we made it. Open the review from My reviews and choose Ask us to look again.',
      'You can appeal once, within 30 days.',
      'Someone who wasn’t part of the first decision answers within 5 working days.',
    ],
    go: { href: '/account/reviews', label: 'My reviews' },
    updated: '2026-12-28',
  },
  {
    slug: 'download-or-delete-your-data',
    role: 'reviewers',
    title: 'Download your data or delete your account',
    kw: 'privacy delete account remove copy export',
    steps: [
      'Open Your data and privacy.',
      'Download a copy up to twice in 30 days. The download link works for 7 days.',
      'Deleting your account gives you 30 days to change your mind.',
    ],
    go: { href: '/account/privacy', label: 'Your data and privacy' },
    updated: '2026-12-23',
  },
  {
    slug: 'change-your-email',
    role: 'reviewers',
    title: 'Change the email you sign in with',
    kw: 'new job work address move account',
    steps: [
      'Open Your account, then Email, and enter the new address. We send it a code. With two-step sign-in on, you give your second step first.',
      'After the code, the move waits 72 hours, or 96 from a browser new to your account. Your current address gets a link to cancel it.',
      'Then every device is signed out. Sign in with the new address: your reviews, badges and shortlist stay.',
    ],
    go: { href: '/account/email', label: 'Change your email' },
    updated: '2026-12-27',
  },
  {
    slug: 'finish-a-review-later',
    role: 'reviewers',
    title: 'Save a review and finish it later',
    kw: 'draft save continue unfinished half written',
    steps: [
      'While writing a review, choose Save draft on any step. Only you can see it until you send it.',
      'Open the same product’s Write a review page within 30 days and your words are back. The honesty tick is asked again when you send it.',
      'We email you once after 3 days if you haven’t sent it. Delete draft removes it at once.',
    ],
    go: { href: '/search', label: 'Find the product' },
    updated: '2026-12-27',
  },
  {
    slug: 'name-a-nominee',
    role: 'reviewers',
    title: 'Name someone to act for you',
    kw: 'nominee death family heir legal representative',
    steps: [
      'On Your data and privacy, add your nominee’s name and email. It can’t be your own email.',
      'If you die or can’t act for yourself, they can ask us to delete your account or send them a copy of your data. We ask them for proof first, such as a death certificate.',
      'We email them once, with a link to say no. You can remove them any time.',
    ],
    go: { href: '/account/privacy#nominee', label: 'Name a nominee' },
    updated: '2026-12-27',
  },
  {
    slug: 'is-this-really-naiview',
    role: 'reviewers',
    title: 'Is this message really from NaiView?',
    kw: 'scam fraud fake email phone call whatsapp lookalike',
    steps: [
      'Paste the email address, link or phone number into the check.',
      'NaiView never asks for money to change or remove a review.',
      'We never ask for a password or a code.',
    ],
    go: { href: '/trust/is-this-naiview', label: 'Check a message' },
    updated: '2026-12-23',
  },
  {
    slug: 'claim-your-business-page',
    role: 'businesses',
    title: 'Claim your business page',
    kw: 'claim listing verify owner company work email add new product list',
    steps: [
      'Search for your product and choose Claim. Not there? Choose List it on NaiView, and a person checks it before it goes live.',
      'Sign in with an email at your product’s own website domain. Lookalike domains don’t count.',
      'Once it’s yours you can reply to reviews and edit what buyers see. If someone at your company already claimed it, choose Ask to join.',
    ],
    go: { href: '/business/claim', label: 'Claim a page' },
    updated: '2026-12-23',
  },
  {
    slug: 'invite-customers',
    role: 'businesses',
    title: 'Invite customers to write reviews',
    kw: 'request reviews email csv upload customers links',
    steps: [
      'Open your listing and choose Invite customers.',
      'Add one person, or upload a CSV file of up to 1,000 rows. The Free plan sends 50 invites a month, and we email the owners at 80% and when they run out.',
      'NaiView sends each email, never you. Each link works once, and the review shows “Invited by the business”.',
      'One person gets at most 2 invite emails in 30 days, from all businesses together.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-23',
  },
  {
    slug: 'print-a-qr-code',
    role: 'businesses',
    title: 'Print a QR code that asks for reviews',
    kw: 'qr code print insert standee invoice packaging offline',
    steps: [
      'Open your listing and choose Print kit.',
      'Pick a packaging insert, a counter standee or a line for your invoices.',
      'Don’t ask for 5 stars or only happy customers, and don’t offer anything for a review. The wording check flags all three.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-23',
  },
  {
    slug: 'reply-to-reviews',
    role: 'businesses',
    title: 'Reply to reviews of your product',
    kw: 'reply respond answer comment public response rate',
    steps: [
      'Open Reviews on your listing and choose Reply.',
      'A reply is 20 to 2,000 characters. It is public, shows your company’s name and is checked like a review.',
      'Your page shows how many reviews you answered within 2 days over the last 12 months. It never changes your ranking.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-23',
  },
  {
    slug: 'report-a-review-as-a-business',
    role: 'businesses',
    title: 'Ask us to remove a review',
    kw: 'report remove fake not customer competitor removal',
    steps: [
      'Choose Report on the review and the rule it breaks.',
      'If you say the writer was never your customer, they get 7 days to answer.',
      'A senior moderator then decides within 3 working days. Paying never removes a review.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-23',
  },
  {
    slug: 'promises',
    role: 'businesses',
    title: 'Make promises reviewers can check',
    kw: 'promise needs strengths claims prove',
    steps: [
      'Open your listing and choose Promises.',
      'Pick up to 3 things your product does well, from what buyers of your category ask for.',
      'Your page then shows whether reviewers agree. It’s free.',
      'A kept promise earns a badge. Open Badges on your listing to put it on your website.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-28',
  },
  {
    slug: 'website-links-and-visits',
    role: 'businesses',
    title: 'Website links and the visits they bring',
    kw: 'links clicks visits traffic website report csv',
    steps: [
      'Open your listing and add your website links.',
      'Visits from NaiView are counted after bot checks.',
      'The Visits report shows the last 30 days in your own time zone, and downloads as a CSV file.',
      'To see what visits led to, upload trials, demos and paid orders with their click IDs. Your own system can also send them.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-28',
  },
  {
    slug: 'edit-your-page',
    role: 'businesses',
    title: 'Edit what buyers see on your page',
    kw: 'details description pricing plans edit listing page',
    steps: [
      'Open your listing and choose Details.',
      'Change the description, plans and prices. Prices are shown in USD.',
      'Changes show on your public page within a minute.',
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-23',
  },
  {
    slug: 'dispute-who-owns-a-page',
    role: 'businesses',
    title: 'Dispute who owns a business page',
    kw: 'wrong owner claimed taken former employee agency ownership',
    steps: [
      'Sign in with an email at the page’s website domain, open the claim page and choose Dispute ownership.',
      'Both sides send documents within 7 days. Each side sees only its own files.',
      'Someone on our Trust team linked to neither side decides: the team stays, or the page moves to you. The documents are deleted then.',
      'You can open 2 disputes in 30 days, and wait 90 days after a decision to dispute the same business again.',
    ],
    go: { href: '/business/claim', label: 'Find the page' },
    updated: '2026-12-27',
  },
  {
    slug: 'hear-about-policy-changes',
    role: 'businesses',
    title: 'Hear about changes to our terms and subprocessors',
    kw: 'privacy notice terms subprocessor vendor data processing change email',
    steps: [
      'We announce a change to the terms, the privacy notice or our subprocessors at least 30 days before it starts.',
      'Members get an email, and the page shows what’s coming. Not a member? Enter your email on the Subprocessors page and confirm it from the email we send.',
      'Every one of these emails stops in one click.',
    ],
    go: { href: '/trust/subprocessors', label: 'Subprocessors' },
    updated: '2026-12-27',
  },
  {
    slug: 'webhooks',
    role: 'businesses',
    title: 'Connect your system with webhooks',
    kw: 'webhook automation api signature secret order delivered integration developer',
    steps: [
      'Open your listing, then Automations, then Webhook and order key. Owners and admins with two-step sign-in can change it.',
      'Add an https address. We show its signing secret once. Then choose “Call your webhook” in an automation.',
      'Each call is a POST with JSON: id, type, created_at, product and data. It holds what is public or what your team already sees, never a reviewer’s email.',
      'Check the NaiView-Signature header on every call, and refuse one over 5 minutes old. After you replace the secret, we send two v1 values for 24 hours.',
      'Answer with a 2xx code within 5 seconds. We don’t follow redirects. A failed call is tried 6 times over 24 hours, then the webhook pauses and we email the owners. The same event keeps its id, so skip one you’ve seen.',
      'To ask customers for a review, make an order key and send us each delivered order. Send every customer who agreed to your emails, not only happy ones.',
    ],
    code: [
      {
        title: 'Check a signature (Node.js)',
        text: `import { createHmac, timingSafeEqual } from 'node:crypto';

// header: the NaiView-Signature header
// body: the raw request body, before any JSON parsing
export function isFromNaiView(header, body, secret) {
  const parts = header.split(',').map((p) => p.split('='));
  const time = parts.find(([k]) => k === 't')?.[1];
  if (!time || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  const want = createHmac('sha256', secret).update(time + '.' + body).digest();
  return parts
    .filter(([k]) => k === 'v1')
    .some(([, v]) => {
      const got = Buffer.from(v, 'hex');
      return got.length === want.length && timingSafeEqual(got, want);
    });
}`,
      },
      {
        title: 'What a call looks like',
        text: `{
  "id": "01a2bcee-9d2c-7768-91d9-fcdcbf36eea2",
  "type": "review.published",
  "created_at": "2026-12-28T06:00:00.000Z",
  "product": {
    "slug": "ledgerleaf",
    "name": "LedgerLeaf",
    "url": "https://naiview.com/products/ledgerleaf"
  },
  "data": {
    "review": {
      "id": "04ezjazr",
      "stars": 4,
      "title": "Quick to file",
      "excerpt": "Returns take half the time now.",
      "by": "Aarav S."
    }
  }
}

Other types: review.waiting, decision.made, award.earned,
promise.kept, request.created, week.summary, order.delivered, test`,
      },
      {
        title: 'Tell us an order was delivered',
        text: `curl -X POST https://naiview.com/hooks/orders \\
  -H "Authorization: Bearer YOUR_ORDER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "event": "order.delivered",
    "order_id": "A-1001",
    "consent": true,
    "customer": { "first_name": "Meera", "email": "meera@customer.example" },
    "order": { "value": 50, "currency": "USD", "product": "Clay pot", "country": "IN" }
  }'`,
      },
    ],
    go: { href: '/business', label: 'Your listings' },
    updated: '2026-12-28',
  },
];

export const articleBySlug = (slug: string): Article | undefined => ARTICLES.find((a) => a.slug === slug);

/** Whole sentences from the steps, until there are enough for a search result: 70 to 155 characters. */
export function articleDescription(a: Article): string {
  const sentences = a.steps.join(' ').match(/[^.!?]+[.!?]+/g)?.map((s) => s.trim()) ?? [];
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > 155) break;
    out = next;
    if (out.length >= 70) break;
  }
  return out || a.steps[0]!.slice(0, 155);
}

/** About 200 words a minute, never less than a minute. */
export function readingMinutes(a: Article): number {
  const words = [a.title, ...a.steps].join(' ').split(/\s+/).length;
  return Math.max(1, Math.round(words / 200));
}

/** Articles that have any searched word of 2 letters or more, best matches first. */
export function searchArticles(q: string): Article[] {
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= HELP.searchMin);
  if (!words.length) return [];
  const scored = ARTICLES.map((a) => {
    const title = a.title.toLowerCase();
    const rest = `${a.kw} ${a.steps.join(' ')}`.toLowerCase();
    const score = words.reduce((n, w) => n + (title.includes(w) ? 3 : 0) + (rest.includes(w) ? 1 : 0), 0);
    return { a, score };
  });
  return scored.filter((s) => s.score > 0).sort((x, y) => y.score - x.score).map((s) => s.a);
}

export const REASONS = ['unclear', 'unsolved', 'outdated', 'other'] as const;
export type Reason = (typeof REASONS)[number];
export const REASON_LABEL: Record<Reason, string> = { unclear: 'Unclear', unsolved: 'Didn’t solve it', outdated: 'Out of date', other: 'Something else' };

/** Words and numbers that look like a secret: a password, a code or a card. */
const SECRET = /\b(password|passcode|otp|pin)\b|\b\d{6}\b|\b(?:\d[ -]?){13,19}\b/i;

export type Feedback = { helpful: true } | { helpful: false; reason: Reason; comment: string | null };

export function checkFeedback(input: { said: string; why: string; comment: string }): { ok: true; value: Feedback } | { ok: false; errors: FieldError[] } {
  if (input.said === 'yes') return { ok: true, value: { helpful: true } };
  const errors: FieldError[] = [];
  const reason = (REASONS as readonly string[]).includes(input.why) ? (input.why as Reason) : null;
  if (!reason) errors.push({ field: 'why', message: 'Choose what went wrong.' });
  const comment = input.comment.trim();
  if (comment.length > HELP.commentMax) errors.push({ field: 'comment', message: `Keep it to ${HELP.commentMax} characters. You have ${comment.length}.` });
  else if (SECRET.test(comment)) errors.push({ field: 'comment', message: 'Please don’t share passwords, codes or card numbers, even with us.' });
  else if (containsEmail(comment) || containsPhone(comment)) errors.push({ field: 'comment', message: 'Leave out email addresses and phone numbers. We can’t reply here.' });
  if (errors.length || !reason) return { ok: false, errors };
  return { ok: true, value: { helpful: false, reason, comment: comment || null } };
}
