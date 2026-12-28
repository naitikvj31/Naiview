import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { Lang } from '../../platform/deps';

export const identity = pgSchema('identity');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = identity.table(
  'users',
  {
    id: uuid('id').primaryKey(),
    /** HMAC of the lower-cased email, for lookups. */
    emailHash: text('email_hash').notNull().unique(),
    /** AES-GCM encrypted email; only decrypted to send mail or show it masked. */
    emailEnc: text('email_enc').notNull(),
    /** Domain part, kept to stop self-reviews and to match business domains. */
    emailDomain: text('email_domain').notNull(),
    displayName: text('display_name'),
    displayStyle: text('display_style').notNull().default('first_initial'),
    companyName: text('company_name'),
    companyWebsite: text('company_website'),
    state: text('state').notNull().default('pending_details'),
    kind: text('kind').notNull().default('member'),
    verificationLevel: smallint('verification_level').notNull().default(0),
    locale: text('locale').notNull().default('en-IN'),
    /** The IANA zone their emails write dates in, learned from their browser, else their country. Null until then. */
    timeZone: text('time_zone'),
    /** The language their emails are written in (config.hindi must be on for 'hi' to count). */
    language: text('language').$type<Lang>().notNull().default('en'),
    newsletter: boolean('newsletter').notNull().default(false),
    /** Which wording of the news box the person ticked (NEWS_WORDING). Null: none, or the old buyer's guide box, which never mentioned these emails. */
    newsWording: smallint('news_wording'),
    /** Email when a business replies to one of this person's reviews (C12). On unless they turn it off. */
    replyEmails: boolean('reply_emails').notNull().default(true),
    /** Email about each new review of a business's products (G01). Unset: on for owners and admins, off for editors. */
    reviewEmails: boolean('review_emails'),
    /** A Monday summary of each product's week (G03). Off until the person turns it on. */
    weeklyEmails: boolean('weekly_emails').notNull().default(false),
    /** One reminder about a review saved as a draft (C11). */
    draftEmails: boolean('draft_emails').notNull().default(true),
    /** An answer to the person's question (C26), and their answer marked as the one that helped (C27). */
    answerEmails: boolean('answer_emails').notNull().default(true),
    /** What's new in the questions and categories the person follows, once a day at most (C29). */
    followEmails: boolean('follow_emails').notNull().default(true),
    termsAcceptedAt: ts('terms_accepted_at'),
    /** When the person asked us to delete the account, we erase it at this time; null when nothing is waiting. */
    deleteAt: ts('delete_at'),
    /** What happens to the published reviews: kept as "Former member", or deleted with the account. */
    deleteKeepReviews: boolean('delete_keep_reviews'),
    /** When the "3 days left" email went, so it goes once. */
    deleteRemindedAt: ts('delete_reminded_at'),
    /** Why the Trust desk locked the account, shown to the person when they sign in. Null unless locked. */
    lockReason: text('lock_reason'),
    lockedAt: ts('locked_at'),
    /** The staff member who locked it, so someone else decides the appeal. */
    lockedBy: uuid('locked_by'),
    /** The public profile's address (/reviewers/…), only while the person has it on. A new one each time it is turned on. */
    profileHandle: text('profile_handle').unique(),
    /** Argon2id hash (src/platform/password.ts), or null: signing in with a code needs no password. */
    passwordHash: text('password_hash'),
    passwordSetAt: ts('password_set_at'),
    /** When a password sign-in found this password in a known leak (A08). Every password change clears it. */
    passwordLeakedAt: ts('password_leaked_at'),
    /** Session limits a business team sets for its people (Y04): the strictest of their teams. Null: the usual. */
    sessionDays: smallint('session_days'),
    idleMinutes: smallint('idle_minutes'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('users_state_ck', sql`${t.state} in ('pending_details','active','suspended','banned')`),
    check('users_kind_ck', sql`${t.kind} in ('member','staff')`),
    check('users_display_style_ck', sql`${t.displayStyle} in ('full','first_initial','initials')`),
    check('users_language_ck', sql`${t.language} in ('en','hi')`),
    check('users_level_ck', sql`${t.verificationLevel} between 0 and 3`),
    index('users_delete_at_idx').on(t.deleteAt).where(sql`${t.deleteAt} is not null`),
  ],
);

/** One-time sign-in codes (section 28): 6 digits, 10 minutes, 5 tries, stored only as a keyed hash. */
export const loginCodes = identity.table(
  'login_codes',
  {
    id: uuid('id').primaryKey(),
    challengeHash: text('challenge_hash').notNull().unique(),
    emailHash: text('email_hash').notNull(),
    emailEnc: text('email_enc').notNull(),
    emailMasked: text('email_masked').notNull(),
    codeHash: text('code_hash').notNull(),
    audience: text('audience').notNull(),
    nextPath: text('next_path'),
    attempts: smallint('attempts').notNull().default(0),
    /** The /24 or /48 network that asked, as a keyed hash. */
    networkHash: text('network_hash').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    consumedAt: ts('consumed_at'),
  },
  (t) => [
    index('login_codes_email_idx').on(t.emailHash, t.createdAt),
    check('login_codes_audience_ck', sql`${t.audience} in ('member','business')`),
  ],
);

/**
 * After 5 wrong codes, sign-in for that email pauses for 15 minutes on the network that sent them. A pause on every
 * network ('*') takes many more wrong codes, so a stranger can't keep someone out of their own account.
 */
export const loginPauses = identity.table(
  'login_pauses',
  {
    emailHash: text('email_hash').notNull(),
    networkHash: text('network_hash').notNull(),
    until: ts('until').notNull(),
  },
  (t) => [primaryKey({ columns: [t.emailHash, t.networkHash] })],
);

export const sessions = identity.table(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    ipPrefixHash: text('ip_prefix_hash'),
    userAgent: text('user_agent'),
    /** The first sign-in to this account from this browser. A change of email asked from it waits longer. */
    newDevice: boolean('new_device').notNull().default(false),
    /** When this session last gave a second step (J08): a passkey, an app code or a backup code. */
    secondStepAt: ts('second_step_at'),
    /** How the sign-in began, for the admin home (Z01). Null for sessions from before it was kept. */
    signInMethod: text('sign_in_method').$type<'code' | 'password' | 'passkey'>(),
    /** The two-letter country the sign-in came from, for the sign-in history (X07). Never a city. */
    country: text('country'),
  },
  (t) => [
    index('sessions_user_idx').on(t.userId),
    index('sessions_created_idx').on(t.createdAt),
    check('sessions_sign_in_method_ck', sql`${t.signInMethod} is null or ${t.signInMethod} in ('code','password','passkey')`),
  ],
);

/**
 * Confirm it's you (section 58): a fresh code for one risky change, asked even inside a live session, so a stolen
 * session cookie can't take data out or delete the account. Each code is tied to the change it allows and to the
 * session that asked, and works once.
 */
export const confirmations = identity.table(
  'confirmations',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    action: text('action').notNull().$type<ConfirmAction>(),
    /** What exactly is being confirmed, such as the parts of a download. Shown back on the confirm page. */
    detail: jsonb('detail').notNull().$type<Record<string, unknown>>(),
    codeHash: text('code_hash').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
  },
  (t) => [
    index('confirmations_user_idx').on(t.userId),
    check('confirmations_action_ck', sql`${t.action} in ('data.download','account.delete','password.add','passkey.add','email.change','vendor.handover')`),
  ],
);

export type ConfirmAction = 'data.download' | 'account.delete' | 'password.add' | 'passkey.add' | 'email.change' | 'vendor.handover';

/**
 * A move to a new email (A09 to A12). The new address is proved with a code, then the change waits 72 hours, or 96 when
 * a browser new to the account asked, and the old address gets a link to cancel it. One open change per account. Ended
 * rows go after 30 days.
 */
export const emailChanges = identity.table(
  'email_changes',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    oldEmailEnc: text('old_email_enc').notNull(),
    newEmailHash: text('new_email_hash').notNull(),
    newEmailEnc: text('new_email_enc').notNull(),
    newEmailDomain: text('new_email_domain').notNull(),
    /** "Chrome on Mac" and the country, for the email to the old address. */
    device: text('device').notNull(),
    country: text('country'),
    createdAt: ts('created_at').notNull(),
    dueAt: ts('due_at').notNull(),
    endedAt: ts('ended_at'),
    outcome: text('outcome'),
  },
  (t) => [
    uniqueIndex('email_changes_open_uq').on(t.userId).where(sql`${t.endedAt} is null`),
    index('email_changes_due_idx').on(t.dueAt).where(sql`${t.endedAt} is null`),
    check('email_changes_outcome_ck', sql`${t.outcome} in ('changed','cancelled','taken')`),
  ],
);

/** Reset links (P04): 30 minutes, once, and only the newest works. The link's token is stored only as a keyed hash. */
export const passwordResets = identity.table(
  'password_resets',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    /** Used, or replaced by a newer link. */
    endedAt: ts('ended_at'),
  },
  (t) => [index('password_resets_user_idx').on(t.userId)],
);

/**
 * One appeal per lock (O03, J10). A trust lead who did not lock the account decides it within 5 working days. Deleted a
 * year after the decision, or with the account.
 */
export const accountAppeals = identity.table(
  'account_appeals',
  {
    id: uuid('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The lock it is about: a new lock allows a new appeal. */
    lockedAt: ts('locked_at').notNull(),
    lockedBy: uuid('locked_by'),
    lockReason: text('lock_reason').notNull(),
    body: text('body').notNull(),
    createdAt: ts('created_at').notNull(),
    dueAt: ts('due_at').notNull(),
    outcome: text('outcome').$type<'unlocked' | 'kept'>(),
    /** Sent to the person word for word. */
    answer: text('answer'),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    uniqueIndex('account_appeals_lock_uq').on(t.userId, t.lockedAt),
    index('account_appeals_open_idx').on(t.dueAt).where(sql`${t.outcome} is null`),
    check('account_appeals_outcome_ck', sql`${t.outcome} in ('unlocked','kept')`),
  ],
);

/**
 * Banning a member account (B14). One trust lead asks, with a reason from a fixed list; another approves, and the
 * database refuses the same person. The ban allows one appeal within 30 days, decided by a trust lead who neither asked
 * nor approved. Kept while the ban stands; once it is lifted or sent back, a year after that; always deleted with the
 * account.
 */
export const accountBans = identity.table(
  'account_bans',
  {
    id: uuid('id').primaryKey(),
    /** The decision id the person reads, as BN-XXXXXX. */
    publicId: text('public_id').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    /** What the asker found, for the trust leads only. */
    note: text('note').notNull(),
    state: text('state').notNull().default('waiting').$type<'waiting' | 'banned' | 'sent_back' | 'lifted'>(),
    askedBy: uuid('asked_by').notNull(),
    askedAt: ts('asked_at').notNull(),
    /** Who approved it or sent it back. */
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    appealBody: text('appeal_body'),
    appealedAt: ts('appealed_at'),
    appealDueAt: ts('appeal_due_at'),
    appealOutcome: text('appeal_outcome').$type<'lifted' | 'kept'>(),
    /** Sent to the person word for word. */
    appealAnswer: text('appeal_answer'),
    appealDecidedBy: uuid('appeal_decided_by'),
    appealDecidedAt: ts('appeal_decided_at'),
  },
  (t) => [
    uniqueIndex('account_bans_one_waiting_uq').on(t.userId).where(sql`${t.state} = 'waiting'`),
    uniqueIndex('account_bans_one_standing_uq').on(t.userId).where(sql`${t.state} = 'banned'`),
    index('account_bans_appeals_idx').on(t.appealDueAt).where(sql`${t.appealedAt} is not null and ${t.appealOutcome} is null`),
    check('account_bans_reason_ck', sql`${t.reason} in ('fake','ring','abuse','impersonation','repeated')`),
    check('account_bans_state_ck', sql`${t.state} in ('waiting','banned','sent_back','lifted')`),
    check('account_bans_decided_ck', sql`(${t.state} = 'waiting') = (${t.decidedBy} is null)`),
    check('account_bans_two_people_ck', sql`${t.state} not in ('banned','lifted') or ${t.decidedBy} <> ${t.askedBy}`),
    check(
      'account_bans_appeal_ck',
      sql`${t.appealOutcome} is null or (${t.appealOutcome} in ('lifted','kept') and ${t.appealDecidedBy} is not null and ${t.appealDecidedBy} <> ${t.askedBy} and ${t.appealDecidedBy} <> ${t.decidedBy})`,
    ),
    check('account_bans_lifted_ck', sql`${t.state} <> 'lifted' or ${t.appealOutcome} = 'lifted'`),
  ],
);

/**
 * Wrong passwords for an email, kept by its keyed hash whether or not an account has it, so the answers are the same
 * either way. After 3 a person check; after 5 password sign-in pauses for 15 minutes. Codes keep working.
 */
export const passwordFails = identity.table('password_fails', {
  emailHash: text('email_hash').primaryKey(),
  count: smallint('count').notNull(),
  firstAt: ts('first_at').notNull(),
  pausedUntil: ts('paused_until'),
});

/**
 * Passkeys (P05): sign in with the phone or laptop's screen lock instead of a code. Only the public key is kept; the
 * fingerprint or face never leaves the device. A new one works only after an email code, like a first password.
 */
export const passkeys = identity.table(
  'passkeys',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** base64url, as the browser reports it. */
    credentialId: text('credential_id').notNull().unique(),
    /** base64url COSE public key: safe to store as is. */
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: jsonb('transports').notNull().$type<string[]>().default([]),
    backedUp: boolean('backed_up').notNull().default(false),
    /** The browser and system it was made on, such as “Chrome on Mac”. */
    name: text('name').notNull(),
    createdAt: ts('created_at').notNull(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [index('passkeys_user_idx').on(t.userId)],
);

/** One WebAuthn challenge, used once within minutes. Sign-in challenges have no user: the passkey says whose it is. */
export const passkeyChallenges = identity.table(
  'passkey_challenges',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull().$type<'register' | 'signin'>(),
    challenge: text('challenge').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
  },
  (t) => [index('passkey_challenges_expiry_idx').on(t.expiresAt), check('passkey_challenges_purpose_ck', sql`${t.purpose} in ('register','signin')`)],
);

/**
 * In-app notifications (R05): the news the emails about a person's reviews and sign-ins carry, kept 180 days.
 * The key stops a retried event from adding the same one twice.
 */
export const notifications = identity.table(
  'notifications',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    kind: text('kind').notNull().$type<'reviews' | 'account'>(),
    text: text('text').notNull(),
    href: text('href').notNull(),
    createdAt: ts('created_at').notNull(),
    readAt: ts('read_at'),
  },
  (t) => [
    check('notifications_kind_ck', sql`${t.kind} in ('reviews','account')`),
    uniqueIndex('notifications_user_key_uq').on(t.userId, t.key),
    index('notifications_user_idx').on(t.userId, t.createdAt),
    index('notifications_created_idx').on(t.createdAt),
  ],
);

/**
 * Two-step sign-in (J08): a second step after an email code or password on a browser the account hasn't used. The
 * second step is a passkey or a code from an authenticator app. The app's secret is encrypted; a code works once.
 */
export const twoStep = identity.table(
  'two_step',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    method: text('method').notNull().$type<'app' | 'passkey'>(),
    /** The authenticator app's secret, encrypted. Null for the passkey method. */
    secretEnc: text('secret_enc'),
    /** The last 30-second step an app code was taken for, so the same code can't be used twice. */
    lastStep: bigint('last_step', { mode: 'number' }).notNull().default(0),
    wrongCodes: smallint('wrong_codes').notNull().default(0),
    /** App codes pause after 5 wrong in a row; passkeys and backup codes still work. */
    pausedUntil: ts('paused_until'),
    /** New backup codes, encrypted, only while they are shown: at the end of setup, or replacing the old ones. */
    newCodesEnc: text('new_codes_enc'),
    newCodesAt: ts('new_codes_at'),
    /** Null while being set up. */
    onAt: ts('on_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [check('two_step_method_ck', sql`${t.method} in ('app','passkey')`), index('two_step_setup_idx').on(t.createdAt).where(sql`${t.onAt} is null`)],
);

/** Ten backup codes per account, each usable once. Only their hashes are kept. */
export const backupCodes = identity.table(
  'backup_codes',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    usedAt: ts('used_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('backup_codes_user_idx').on(t.userId)],
);

/** A sign-in that passed its first step and waits for the second. No session exists until the second step is given. */
/** How many new passwords the leak check refused each month, for the admin home (Z01). Only the count: no one's id. */
export const leakBlocks = identity.table(
  'leak_blocks',
  {
    month: ts('month').primaryKey(),
    n: integer('n').notNull(),
  },
  (t) => [check('leak_blocks_n_ck', sql`${t.n} > 0`)],
);

export const pendingSignIns = identity.table(
  'pending_sign_ins',
  {
    id: uuid('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    audience: text('audience').notNull(),
    nextPath: text('next_path'),
    /** How the sign-in began, kept for the session the second step opens. */
    signInMethod: text('sign_in_method').$type<'code' | 'password' | 'passkey'>(),
    tries: smallint('tries').notNull().default(0),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [
    index('pending_sign_ins_expiry_idx').on(t.expiresAt),
    check('pending_sign_ins_method_ck', sql`${t.signInMethod} is null or ${t.signInMethod} in ('code','password','passkey')`),
  ],
);
