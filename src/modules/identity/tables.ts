import { sql } from 'drizzle-orm';
import { boolean, check, index, pgSchema, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
    newsletter: boolean('newsletter').notNull().default(false),
    /** Email when a business replies to one of this person's reviews (C12). On unless they turn it off. */
    replyEmails: boolean('reply_emails').notNull().default(true),
    termsAcceptedAt: ts('terms_accepted_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('users_state_ck', sql`${t.state} in ('pending_details','active','suspended','banned')`),
    check('users_kind_ck', sql`${t.kind} in ('member','staff')`),
    check('users_display_style_ck', sql`${t.displayStyle} in ('full','first_initial','initials')`),
    check('users_level_ck', sql`${t.verificationLevel} between 0 and 3`),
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
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);
