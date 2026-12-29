/** Retention housekeeping (section 13): what the hourly job deletes, and what it must keep. */
import { readFileSync } from 'node:fs';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CRONS, runHousekeeping, runScheduled } from '../../src/app';
import { loginCodes, loginPauses, sessions, users } from '../../src/modules/identity/tables';
import { outbox, rateLimits } from '../../src/platform/db/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { hitLimit } from '../../src/platform/store';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const MIN = 60_000;
const DAY = 86_400_000;

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

const at = (offsetMs: number) => new Date(env.clock.now.getTime() + offsetMs);

function code(id: string, created: Date, consumedAt: Date | null) {
  return {
    id,
    challengeHash: `challenge-${id}`,
    emailHash: `email-${id}`,
    emailEnc: 'enc',
    emailMasked: 'a***@x.example',
    codeHash: 'hash',
    networkHash: 'n',
    audience: 'member',
    createdAt: created,
    expiresAt: new Date(created.getTime() + 10 * MIN),
    consumedAt,
  };
}

describe('housekeeping', () => {
  it('deletes finished sign-in records and keeps everything still in use', async () => {
    const db = env.deps.db;
    const [user] = await db.select({ id: users.id }).from(users).limit(1);
    const userId = user!.id;

    const ids = { usedLongAgo: uuidv7(), expiredLongAgo: uuidv7(), usedJustNow: uuidv7(), open: uuidv7() };
    await db.insert(loginCodes).values([
      code(ids.usedLongAgo, at(-3 * 60 * MIN), at(-3 * 60 * MIN + MIN)),
      code(ids.expiredLongAgo, at(-2 * 60 * MIN), null),
      code(ids.usedJustNow, at(-5 * MIN), at(-4 * MIN)),
      code(ids.open, at(-2 * MIN), null),
    ]);

    await db.insert(loginPauses).values([
      { emailHash: 'pause-ended', networkHash: 'n', until: at(-MIN) },
      { emailHash: 'pause-live', networkHash: 'n', until: at(10 * MIN) },
    ]);

    const session = (id: string, expiresAt: Date, revokedAt: Date | null = null) => ({
      id, tokenHash: `token-${id}`, userId, createdAt: at(-60 * DAY), lastSeenAt: at(-40 * DAY), expiresAt, revokedAt,
    });
    const sids = { expiredLongAgo: uuidv7(), revokedLongAgo: uuidv7(), expiredRecently: uuidv7(), revokedRecently: uuidv7(), live: uuidv7() };
    await db.insert(sessions).values([
      session(sids.expiredLongAgo, at(-31 * DAY)),
      session(sids.revokedLongAgo, at(10 * DAY), at(-31 * DAY)),
      session(sids.expiredRecently, at(-29 * DAY)),
      session(sids.revokedRecently, at(10 * DAY), at(-2 * DAY)),
      session(sids.live, at(20 * DAY)),
    ]);

    await hitLimit(db, 'test:old-window', 5, 3600, at(-2 * DAY));
    await hitLimit(db, 'test:day-window', 5, 86_400, env.clock.now);
    await hitLimit(db, 'test:hour-window', 5, 3600, env.clock.now);

    const eids = { sentLongAgo: uuidv7(), sentRecently: uuidv7(), deadLetter: uuidv7() };
    await db.insert(outbox).values([
      { id: eids.sentLongAgo, topic: 'test.event', payload: {}, createdAt: at(-9 * DAY), sentAt: at(-8 * DAY) },
      { id: eids.sentRecently, topic: 'test.event', payload: {}, createdAt: at(-2 * DAY), sentAt: at(-DAY) },
      { id: eids.deadLetter, topic: 'test.event', payload: {}, createdAt: at(-30 * DAY), attempts: 8, lastError: 'boom' },
    ]);

    const counts = await runHousekeeping(env.deps);
    expect(counts).toMatchObject({ codes: 2, pauses: 1, sessions: 2, rateLimits: 1, sentEvents: 1 });

    const codesLeft = await db.select({ id: loginCodes.id }).from(loginCodes).where(inArray(loginCodes.id, Object.values(ids)));
    expect(codesLeft.map((r) => r.id).sort()).toEqual([ids.usedJustNow, ids.open].sort());
    const pausesLeft = await db.select({ h: loginPauses.emailHash }).from(loginPauses);
    expect(pausesLeft.map((r) => r.h)).toEqual(['pause-live']);
    const sessionsLeft = await db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.id, Object.values(sids)));
    expect(sessionsLeft.map((r) => r.id).sort()).toEqual([sids.expiredRecently, sids.revokedRecently, sids.live].sort());
    const limitsLeft = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(limitsLeft.map((r) => r.key).sort()).toEqual(['test:day-window', 'test:hour-window']);
    const eventsLeft = await db.select({ id: outbox.id }).from(outbox).where(inArray(outbox.id, Object.values(eids)));
    expect(eventsLeft.map((r) => r.id).sort()).toEqual([eids.sentRecently, eids.deadLetter].sort());

    // Running it again changes nothing.
    expect(await runHousekeeping(env.deps)).toEqual({ codes: 0, pauses: 0, sessions: 0, confirmations: 0, passwordLinks: 0, passwordFails: 0, passkeyChallenges: 0, twoStep: 0, notifications: 0, lockAppeals: 0, emailsChanged: 0, emailChangesDropped: 0, emailChangesDeleted: 0, accountBans: 0, deletionReminders: 0, erased: 0, copiesEnded: 0, copyRows: 0, recovered: 0, staffChallenges: 0, staffSessions: 0, proofFiles: 0, proofReminders: 0, unansweredReviews: 0, orphanReports: 0, invitesEnded: 0, invitesReminded: 0, invitesScrubbed: 0, inviteDrafts: 0, inviteSends: 0, reviewLinksEnded: 0, usageNotices: 0, teamNetworks: 0, clusterNotes: 0, teamInvites: 0, teamHandovers: 0, weeklySummaries: 0, accessReviewNotices: 0, privacyUnconfirmed: 0, privacyAsks: 0, nominees: 0, domainChecks: 0, leadDetails: 0, logoAnswers: 0, voteSignals: 0, badgesEnded: 0, writeReminders: 0, draftReminders: 0, reviewDrafts: 0, copyrightParts: 0, scamReports: 0, grievances: 0, grievancesDueSoon: 0, securityReportEmails: 0, securityReports: 0, securityIncidents: 0, legalRequests: 0, legalFiles: 0, claimantEmails: 0, incidents: 0, helpComments: 0, supportReminders: 0, supportClosed: 0, supportWarned: 0, supportDeleted: 0, supportFilesDeleted: 0, accessEnded: 0, accessDeleted: 0, trustMaps: 0, mapQuestions: 0, declinedListings: 0, rateLimits: 0, auditChecks: 0, sentEvents: 0, jobRuns: 0, serverErrors: 0, sanctionsEnded: 0, ownershipDisputes: 0, unconfirmedFollowers: 0, newsSends: 0, follows: 0, followEmails: 0, automationRuns: 0, orderCustomers: 0, automationsMoved: 0, apiKeysEnded: 0, apiAnswers: 0, conversions: 0, proposalsEnded: 0, salesContacts: 0, salesLeads: 0, agencyAccessEnded: 0, agencyAsksEnded: 0, agencyReminders: 0, agencyRecords: 0, demoSlots: 0, interestVisits: 0, unpaidPayments: 0, paymentEvents: 0, billingNotes: 0, oldInvoices: 0 });
  });

  it('goes on past a step that fails, and still counts the run as failed', async () => {
    const { db } = env.deps;
    const id = uuidv7();
    await db.insert(outbox).values({ id, topic: 'test.event', payload: {}, createdAt: at(-9 * DAY), sentAt: at(-8 * DAY) });
    await db.execute(sql`alter table identity.notifications rename to notifications_away`);
    try {
      await expect(runHousekeeping(env.deps)).rejects.toThrow(/^sweepIdentity: Database error 42P01$/);
    } finally {
      await db.execute(sql`alter table identity.notifications_away rename to notifications`);
    }
    expect(await db.select().from(outbox).where(eq(outbox.id, id))).toHaveLength(0);
  });

  it('keeps a signed-in person signed in', async () => {
    const b = new Browser(env);
    await b.signIn('housekeeping@member.example');
    env.clock.advance(2 * 60 * MIN);
    await runHousekeeping(env.deps);
    const res = await b.get('/account');
    expect(res.status).toBe(200);
  });

  it('refuses a rate-limit window longer than housekeeping keeps', async () => {
    await expect(hitLimit(env.deps.db, 'test:too-long', 1, 2 * 86_400, env.clock.now)).rejects.toThrow(/longer than/);
  });

  it('runs the job each cron asks for', async () => {
    env.logs.length = 0;
    await runScheduled(env.deps, CRONS.housekeeping);
    expect(env.logs.some((l) => l.msg === 'housekeeping done')).toBe(true);

    const id = uuidv7();
    await env.deps.db.insert(outbox).values({ id, topic: 'test.event', payload: {}, createdAt: env.clock.now });
    await runScheduled(env.deps, CRONS.deliver);
    const [row] = await env.deps.db.select({ sentAt: outbox.sentAt }).from(outbox).where(eq(outbox.id, id));
    expect(row!.sentAt).not.toBeNull();

    env.logs.length = 0;
    await runScheduled(env.deps, '0 0 * * *');
    expect(env.logs.some((l) => l.level === 'warn' && l.msg === 'unknown cron, delivering events')).toBe(true);
  });

  it('lists exactly the same crons in wrangler.jsonc', () => {
    const text = readFileSync('wrangler.jsonc', 'utf8');
    const crons = JSON.parse(/"crons":\s*(\[[^\]]*\])/.exec(text)![1]!) as string[];
    expect(crons.sort()).toEqual(Object.values(CRONS).sort());
  });
});
