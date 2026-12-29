/**
 * Setting automations off, and running what is due. Every action runs from the 5-minute job, never inside someone's
 * request, so a slow webhook can't slow a page. A run key stops the same cause setting one automation off twice, and
 * each step has a fixed id, so a retry is recognised by the invite it sends or the system it calls.
 */
import { and, asc, count, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import { type Deps, MailUnsure } from '../../platform/deps';
import { safeError } from '../../platform/safe-error';
import { audit, emitMany } from '../../platform/store';
import { num, publicDate } from '../../platform/text';
import { type HookResult, signHook } from '../../platform/webhooks';
import { sendEmail } from '../../views/email/send';
import { type ListingRow, listingById } from '../catalog';
import { emailKey, recipientOf } from '../identity';
import { checkEmail, cleanFirstName, daytimeIn, INVITE, inviteOne } from '../invites';
import { waitingForReply } from '../reviews';
import { limitsOf } from '../billing';
import { ownerIds, provedDomain, teamMembers } from '../vendors';
import { hookFor, hookSecrets } from './connect';
import { AUTO, brokenRule, nextWeekly, unmetCheck } from './domain';
import { type Facts, factsFor } from './facts';
import { alerts, asked, automations, hooks, type OrderFacts, orders, runs, type Spec, steps, type Subject, type Trigger } from './tables';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export type AutomationRow = typeof automations.$inferSelect;
type Run = typeof runs.$inferSelect;
type Step = typeof steps.$inferSelect;

export const specOf = (a: AutomationRow): Spec => ({ trigger: a.trigger, setting: a.setting, checks: a.checks, waitHours: a.waitHours, actions: a.actions });

// ---- Setting off --------------------------------------------------------------------------------------------

interface Cause {
  key: string;
  subject: Subject;
  /** Not before this time, whatever the wait. */
  from?: Date;
  order?: { id: string; facts: OrderFacts };
}

/** Writes one run and its steps. False when this cause already set the automation off. */
export async function startRun(tx: Db, a: AutomationRow, cause: Cause, now: Date): Promise<boolean> {
  const id = uuidv7(now.getTime());
  const spec = specOf(a);
  const unmet = cause.order ? unmetCheck(spec.checks, cause.order.facts) : null;
  const base = Math.max(now.getTime(), cause.from?.getTime() ?? 0);
  const nextAt = unmet ? null : new Date(base + spec.waitHours * HOUR);
  const state = unmet ? 'skipped' : 'waiting';
  const [row] = await tx
    .insert(runs)
    .values({ id, automationId: a.id, listingId: a.listingId, vendorId: a.vendorId, name: a.name, runKey: cause.key, spec, zone: a.zone, subject: cause.subject, orderId: cause.order?.id ?? null, state, note: unmet, createdAt: now, nextAt, finishedAt: unmet ? now : null })
    .onConflictDoNothing({ target: [runs.automationId, runs.runKey] })
    .returning({ id: runs.id });
  if (!row) return false;
  await tx.insert(steps).values(spec.actions.map((x, i) => ({ id: uuidv7(now.getTime()), runId: id, n: i + 1, kind: x.kind, state: state as 'waiting' | 'skipped', nextAt, doneAt: unmet ? now : null })));
  return true;
}

export const enabledFor = (db: Db, listingId: string, trigger: Trigger): Promise<AutomationRow[]> =>
  db.select().from(automations).where(and(eq(automations.listingId, listingId), eq(automations.trigger, trigger), eq(automations.enabled, true)));

/** Sets off every automation of the listing's own team that waits for this. */
async function setOff(deps: Deps, listingId: string, trigger: Trigger, cause: Cause, wanted: (a: AutomationRow) => boolean = () => true): Promise<void> {
  const found = (await enabledFor(deps.db, listingId, trigger)).filter(wanted);
  if (!found.length) return;
  const listing = await listingById(deps.db, listingId);
  const now = deps.now();
  for (const a of found) {
    if (listing?.state !== 'claimed' || a.vendorId !== listing.vendorId) continue;
    await deps.db.transaction((tx) => startRun(tx, a, cause, now));
  }
}

/** Automations a business turned off, or that are being deleted: what was waiting won't happen. */
export async function cancelWaiting(tx: Db, automationId: string, now: Date): Promise<number> {
  const note = 'The automation was turned off before this ran.';
  const gone = await tx
    .update(runs)
    .set({ state: 'skipped', note, nextAt: null, finishedAt: now })
    .where(and(eq(runs.automationId, automationId), eq(runs.state, 'waiting')))
    .returning({ id: runs.id });
  if (gone.length) await tx.update(steps).set({ state: 'skipped', nextAt: null, doneAt: now }).where(and(inArray(steps.runId, gone.map((r) => r.id)), eq(steps.state, 'waiting')));
  return gone.length;
}

// ---- What other modules' events set off ---------------------------------------------------------------------

type Handler = (deps: Deps, p: Record<string, unknown>) => Promise<void>;

export const causeHandlers = {
  review: async (deps: Deps, listingId: string, reviewId: string, stars: number) =>
    setOff(deps, listingId, 'review', { key: `review:${reviewId}`, subject: { reviewId } }, (a) => !a.setting.stars || a.setting.stars.includes(stars)),
  decided: async (deps: Deps, d: { listingId: string; reviewId: string; publicId: string; kind: 'removal_request' | 'appeal'; outcome: string }, key: string) =>
    setOff(deps, d.listingId, 'decided', { key: `decided:${key}`, subject: { reviewId: d.reviewId, ref: d.publicId, decision: d.kind, outcome: d.outcome } }),
  promise: async (deps: Deps, listingId: string, needId: string) => setOff(deps, listingId, 'earned', { key: `promise:${needId}`, subject: { needId } }),
  award: async (deps: Deps, w: { listingId: string; code: string; season: { id: string; announceAt: Date } }) =>
    setOff(deps, w.listingId, 'earned', { key: `award:${w.code}`, subject: { seasonId: w.season.id, award: w.code }, from: w.season.announceAt }),
  request: async (deps: Deps, listingId: string, leadId: string) => setOff(deps, listingId, 'request', { key: `request:${leadId}`, subject: { leadId } }),
};

// ---- What the clock sets off --------------------------------------------------------------------------------

async function startWeekly(deps: Deps): Promise<void> {
  const now = deps.now();
  const due = await deps.db.select({ id: automations.id }).from(automations).where(and(eq(automations.enabled, true), lte(automations.nextAt, now))).limit(200);
  for (const { id } of due) {
    await deps.db.transaction(async (tx) => {
      const [a] = await tx.select().from(automations).where(eq(automations.id, id)).for('update');
      if (!a?.enabled || !a.nextAt || a.nextAt > now) return;
      await tx.update(automations).set({ nextAt: nextWeekly(now, a.zone, a.setting.weekday ?? 1, a.setting.hour ?? 9) }).where(eq(automations.id, id));
      await startRun(tx, a, { key: `week:${a.nextAt.toISOString()}`, subject: {} }, now);
    });
  }
}

/** How far back the job looks for reviews that became due, so a few missed runs of the job miss nothing. */
const LOOK_BACK = 2 * DAY;

async function startWaiting(deps: Deps): Promise<void> {
  const now = deps.now();
  const watching = await deps.db.select().from(automations).where(and(eq(automations.enabled, true), eq(automations.trigger, 'waiting')));
  for (const a of watching) {
    const wait = (a.setting.days ?? 1) * DAY;
    // Reviews that were already overdue when it was turned on would all arrive at once. They stay in Reviews.
    const after = new Date(Math.max((a.enabledAt ?? now).getTime(), now.getTime() - LOOK_BACK) - wait);
    for (const reviewId of await waitingForReply(deps.db, a.listingId, after, new Date(now.getTime() - wait))) {
      await deps.db.transaction((tx) => startRun(tx, a, { key: `reply:${reviewId}`, subject: { reviewId } }, now));
    }
  }
}

// ---- Running ------------------------------------------------------------------------------------------------

const BATCH = 50;
const AT_ONCE = 5;
/** Longer than a whole pass, so a second worker never picks up a run that is still going. */
const CLAIM = 10 * MIN;
const PASS_MS = 60_000;

/** Runs everything due. Called by the 5-minute job. */
export async function runAutomations(deps: Deps): Promise<number> {
  await startWeekly(deps);
  await startWaiting(deps);
  const now = deps.now();
  const due = deps.db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.state, 'waiting'), lte(runs.nextAt, now), or(isNull(runs.claimedUntil), lt(runs.claimedUntil, now))))
    .orderBy(asc(runs.nextAt))
    .limit(BATCH)
    .for('update', { skipLocked: true });
  const claimed = await deps.db.update(runs).set({ claimedUntil: new Date(now.getTime() + CLAIM) }).where(inArray(runs.id, due)).returning();
  // One business's runs go one after another, so two of them can't both take its last invite or its last run.
  const groups = new Map<string, Run[]>();
  for (const r of claimed.sort((a, b) => a.nextAt!.getTime() - b.nextAt!.getTime())) groups.set(r.vendorId, [...(groups.get(r.vendorId) ?? []), r]);
  const byVendor = [...groups.values()];
  const stopAt = Date.now() + PASS_MS;
  let ran = 0;
  const problems: string[] = [];
  const worker = async () => {
    for (let mine = byVendor.shift(); mine; mine = byVendor.shift()) {
      // A webhook that hangs would hold up the rest: after one, this business's other calls wait for the next pass.
      const pass: Pass = { slow: false };
      for (const r of mine) {
        try {
          if (Date.now() > stopAt) await release(deps.db, r.id);
          else {
            await execute(deps, r, pass);
            ran++;
          }
        } catch (err) {
          problems.push(safeError(err));
          deps.log('error', 'automation run failed', { runId: r.id, error: safeError(err) });
          await release(deps.db, r.id, new Date(now.getTime() + 5 * MIN));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (problems.length) throw new Error(problems[0]);
  return ran;
}

interface Pass {
  slow: boolean;
}

const release = (db: Db, id: string, nextAt?: Date) =>
  db.update(runs).set({ claimedUntil: null, ...(nextAt ? { nextAt } : {}) }).where(and(eq(runs.id, id), eq(runs.state, 'waiting')));

const monthStart = (d: Date, add = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1));

export async function runsThisMonth(db: Db, vendorId: string, now: Date): Promise<{ used: number; next: Date }> {
  const [row] = await db.select({ n: count() }).from(runs).where(and(eq(runs.vendorId, vendorId), gte(runs.startedAt, monthStart(now))));
  return { used: row?.n ?? 0, next: monthStart(now, 1) };
}

/** Ends a run nothing more will happen in. */
async function skipRun(deps: Deps, run: Run, note: string): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [r] = await tx.update(runs).set({ state: 'skipped', note, nextAt: null, claimedUntil: null, finishedAt: now }).where(and(eq(runs.id, run.id), eq(runs.state, 'waiting'))).returning({ id: runs.id });
    if (!r) return;
    await tx.update(steps).set({ state: 'skipped', nextAt: null, doneAt: now }).where(and(eq(steps.runId, run.id), eq(steps.state, 'waiting')));
    await dropCustomer(tx, run, now);
  });
}

/** A customer's name and email go as soon as no run needs them. */
async function dropCustomer(tx: Db, run: Run, now: Date): Promise<void> {
  if (!run.orderId) return;
  const [other] = await tx.select({ id: runs.id }).from(runs).where(and(eq(runs.orderId, run.orderId), eq(runs.state, 'waiting'), ne(runs.id, run.id))).limit(1);
  if (!other) await tx.update(orders).set({ customerEnc: null, emailHash: null, wipedAt: now }).where(and(eq(orders.id, run.orderId), isNull(orders.wipedAt)));
}

async function execute(deps: Deps, run: Run, pass: Pass): Promise<void> {
  const { db } = deps;
  const now = deps.now();
  const [[a], listing] = await Promise.all([db.select().from(automations).where(eq(automations.id, run.automationId)), listingById(db, run.listingId)]);
  if (!a?.enabled) return skipRun(deps, run, 'The automation was turned off before this ran.');
  if (listing?.state !== 'claimed' || listing.vendorId !== run.vendorId) return skipRun(deps, run, 'This page belongs to another team now.');
  const broken = brokenRule(run.spec);
  if (broken) {
    await db.transaction(async (tx) => {
      await tx.update(automations).set({ enabled: false, nextAt: null, updatedAt: now }).where(eq(automations.id, a.id));
      await audit(tx, { actorId: null, actorKind: 'system', action: 'automation.stopped', target: `listing:${run.listingId}`, detail: { automationId: a.id } }, now);
    });
    return skipRun(deps, run, broken);
  }
  const [order] = run.orderId ? await db.select().from(orders).where(eq(orders.id, run.orderId)) : [];
  const facts = await factsFor(deps, run, listing, order);
  if ('skip' in facts) return skipRun(deps, run, facts.skip);
  if (!run.startedAt) {
    const [month, { runsPerMonth }] = await Promise.all([runsThisMonth(db, run.vendorId, now), limitsOf(deps, run.vendorId)]);
    if (month.used >= runsPerMonth) {
      // Last week's numbers are no use next month.
      if (run.spec.trigger === 'weekly') return skipRun(deps, run, `This month’s ${num(runsPerMonth)} runs are used.`);
      await db.update(runs).set({ note: `This month’s ${num(runsPerMonth)} runs are used. It runs on ${publicDate(month.next)}.`, nextAt: month.next, claimedUntil: null }).where(and(eq(runs.id, run.id), eq(runs.state, 'waiting')));
      return;
    }
    await db.update(runs).set({ startedAt: now, note: null }).where(eq(runs.id, run.id));
  }

  const all = await db.select().from(steps).where(eq(steps.runId, run.id)).orderBy(asc(steps.n));
  for (const step of all) {
    if (step.state !== 'waiting' || (step.nextAt && step.nextAt > now)) continue;
    const res = await act(deps, { run, step, listing, facts, order, automation: a }, pass);
    const done = res.state !== 'waiting';
    await db
      .update(steps)
      .set({ state: res.state, note: res.note ?? null, fix: res.fix ?? null, code: res.code ?? null, tries: res.tries ?? step.tries, nextAt: done ? null : res.nextAt, doneAt: done ? now : null })
      .where(and(eq(steps.id, step.id), eq(steps.state, 'waiting')));
  }
  await settle(deps, run);
}

/** Works out the run's state from its steps, and tells the owners about a failure once a day at most. */
async function settle(deps: Deps, run: Run): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [locked] = await tx.select().from(runs).where(eq(runs.id, run.id)).for('update');
    if (locked?.state !== 'waiting') return;
    const all = await tx.select().from(steps).where(eq(steps.runId, run.id));
    const waiting = all.filter((s) => s.state === 'waiting');
    if (waiting.length) {
      const nextAt = new Date(Math.min(...waiting.map((s) => (s.nextAt ?? now).getTime())));
      await tx.update(runs).set({ nextAt, claimedUntil: null }).where(eq(runs.id, run.id));
      return;
    }
    const state = all.some((s) => s.state === 'failed') ? 'failed' : all.some((s) => s.state === 'done') ? 'done' : 'skipped';
    await tx.update(runs).set({ state, nextAt: null, claimedUntil: null, finishedAt: now }).where(eq(runs.id, run.id));
    await dropCustomer(tx, run, now);
    if (state === 'failed' && (await mayAlert(tx, run.vendorId, now))) {
      const owners = await ownerIds({ db: tx }, run.vendorId);
      await emitMany(tx, 'automation.failed', owners.map((userId) => ({ runId: run.id, userId })), now);
    }
  });
}

/** Takes today's one failure email for a business. False when it has gone already. */
async function mayAlert(tx: Db, vendorId: string, now: Date): Promise<boolean> {
  const rows = await tx
    .insert(alerts)
    .values({ vendorId, sentAt: now })
    .onConflictDoUpdate({ target: alerts.vendorId, set: { sentAt: now }, setWhere: lte(alerts.sentAt, new Date(now.getTime() - DAY)) })
    .returning({ v: alerts.vendorId });
  return rows.length > 0;
}

// ---- The three actions --------------------------------------------------------------------------------------

interface Doing {
  run: Run;
  step: Step;
  listing: ListingRow;
  facts: Facts;
  order: typeof orders.$inferSelect | undefined;
  automation: AutomationRow;
}
interface Result {
  state: Step['state'];
  note?: string;
  fix?: string;
  code?: number;
  tries?: number;
  nextAt?: Date;
}

const act = (deps: Deps, d: Doing, pass: Pass): Promise<Result> => (d.step.kind === 'email' ? doEmail(deps, d) : d.step.kind === 'invite' ? doInvite(deps, d) : doWebhook(deps, d, pass));

/** Tries again soon after a problem of ours, and gives up after the last try. */
function again(step: Step, now: Date, note: string): Result {
  const tries = step.tries + 1;
  const plan = AUTO.tryAfterMin;
  if (tries >= plan.length) return { state: 'failed', tries, note, fix: 'Try it again here. If it keeps failing, write to support.' };
  return { state: 'waiting', tries, note: `${note} We’ll try again.`, nextAt: new Date(now.getTime() + (plan[tries]! - plan[tries - 1]!) * MIN) };
}

async function doEmail(deps: Deps, d: Doing): Promise<Result> {
  const now = deps.now();
  const team = new Set((await teamMembers(deps, d.run.vendorId)).map((m) => m.id));
  const to = (d.run.spec.actions[d.step.n - 1]?.to ?? []).filter((id) => team.has(id));
  if (!to.length) return { state: 'failed', note: 'Nobody it emails is on your team now.', fix: 'Edit the automation and choose who gets the email.' };
  let told = d.step.told;
  let missed = 0;
  const keep = (next: string[]) => {
    told = next;
    return deps.db.update(steps).set({ told }).where(eq(steps.id, d.step.id));
  };
  for (const userId of to) {
    if (told.includes(userId)) continue;
    const person = await recipientOf(deps, userId);
    if (!person) continue;
    // Noted before it goes: after a crash we'd rather one person missed an email than got it twice.
    await keep([...told, userId]);
    try {
      await sendEmail(deps, person.email, 'G27', { firstName: person.firstName, business: d.listing.companyName, automation: d.run.name, headline: d.facts.headline, rows: d.facts.rows, button: d.facts.button, path: d.facts.path });
    } catch (err) {
      if (err instanceof MailUnsure) continue;
      deps.log('warn', 'automation email failed', { runId: d.run.id, error: safeError(err) });
      await keep(told.filter((id) => id !== userId));
      missed++;
    }
  }
  if (missed) return again(d.step, now, `The email didn’t reach ${missed} of ${to.length} ${to.length === 1 ? 'person' : 'people'}.`);
  return { state: 'done', note: `Emailed ${to.length} ${to.length === 1 ? 'person' : 'people'}.` };
}

/** The next quarter hour that is daytime for the customer. */
function nextDaytime(now: Date, zone: string): Date {
  let t = Math.ceil(now.getTime() / (15 * MIN)) * 15 * MIN;
  while (!daytimeIn(new Date(t), zone)) t += 15 * MIN;
  return new Date(t);
}

/** One ask per person per product in 90 days, however the business's own system asks: an automation or the API. */
export async function askedLately(db: Db, listingId: string, emailHash: string, now: Date): Promise<boolean> {
  const rows = await db
    .select({ at: asked.at })
    .from(asked)
    .where(and(eq(asked.emailHash, emailHash), eq(asked.listingId, listingId), gte(asked.at, new Date(now.getTime() - AUTO.askAgainDays * DAY))))
    .limit(1);
  return rows.length > 0;
}

export const noteAsked = async (db: Db, listingId: string, emailHash: string, now: Date): Promise<void> => void (await db.insert(asked).values({ listingId, emailHash, at: now }));

async function doInvite(deps: Deps, d: Doing): Promise<Result> {
  const now = deps.now();
  if (!d.order?.customerEnc) return { state: 'skipped', note: 'The customer’s details were deleted, so nobody was asked.' };
  if (!daytimeIn(now, d.run.zone)) return { state: 'waiting', note: 'Waiting for daytime. Invites go between 10:00 and 19:00.', nextAt: nextDaytime(now, d.run.zone) };
  const customer = JSON.parse(await deps.keys.decrypt(d.order.customerEnc)) as { firstName: string; email: string };
  const name = cleanFirstName(customer.firstName);
  const email = checkEmail(customer.email, { own: await provedDomain(deps, d.run.vendorId), staff: deps.config.staffDomain });
  if (!name.ok) return { state: 'skipped', note: name.message };
  if (!email.ok) return { state: 'skipped', note: email.message };
  const emailHash = await emailKey(deps, email.value);
  const before = await askedLately(deps.db, d.run.listingId, emailHash, now);
  if (before) return { state: 'skipped', note: `This customer was asked about ${d.listing.name} in the last ${AUTO.askAgainDays} days.` };
  const by = d.automation.updatedBy ?? (await ownerIds(deps, d.run.vendorId))[0];
  if (!by) return { state: 'failed', note: 'Your business has no owner now.', fix: 'Write to support to add one.' };
  try {
    const res = await inviteOne(deps, { listing: d.listing, vendorId: d.run.vendorId, by, zone: d.run.zone, auto: { automationId: d.run.automationId, linkId: d.step.id } }, { row: 0, firstName: name.value, email: email.value }, INVITE.daysMax);
    if (res.kind === 'refused') return res.next ? { state: 'waiting', note: res.message, nextAt: res.next } : { state: 'skipped', note: res.message };
  } catch (err) {
    deps.log('warn', 'automation invite failed', { runId: d.run.id, error: safeError(err) });
    const res = again(d.step, now, 'The invite couldn’t be sent.');
    // The customer's details go with the run, so trying it again later couldn't send anything.
    return res.state === 'failed' ? { ...res, fix: 'Invite this customer yourself from Invite customers.' } : res;
  }
  await noteAsked(deps.db, d.run.listingId, emailHash, now);
  return { state: 'done', note: 'Review invite sent.' };
}

const HOOK_FIX: Record<string, [note: string, fix: string]> = {
  no_host: ['The host name wasn’t found.', 'Check the address for a typing mistake, and your DNS.'],
  not_public: ['The address points inside a private network.', 'Use a host that anyone on the internet can reach.'],
  timeout: ['Your system didn’t answer in 5 seconds.', 'Answer 200 first, then do the work.'],
  connection: ['We couldn’t connect over https.', 'Check that the server is up and its certificate is valid.'],
};

export function hookWords(r: HookResult): { ok: boolean; note: string; fix?: string } {
  if (r.kind === 'failed') {
    const [note, fix] = HOOK_FIX[r.why]!;
    return { ok: false, note, fix };
  }
  if (r.status >= 200 && r.status < 300) return { ok: true, note: `Your system answered ${r.status}.` };
  if (r.status >= 300 && r.status < 400) return { ok: false, note: `Your system answered ${r.status}, a redirect. We don’t follow them.`, fix: 'Use the final address.' };
  if (r.status === 401 || r.status === 403) return { ok: false, note: `Your system refused the call with ${r.status}.`, fix: 'Check that it uses the newest signing secret, and lets our calls in.' };
  if (r.status === 404 || r.status === 410) return { ok: false, note: `Your system answered ${r.status}: nothing is at that address.`, fix: 'Check the address.' };
  return { ok: false, note: `Your system answered ${r.status}.`, fix: 'Check your system’s own log for the error.' };
}

/** One signed call. Shared with the test button, so a test is exactly what a real event is. */
export async function callHook(deps: Deps, hook: typeof hooks.$inferSelect, event: { id: string; type: string; createdAt: Date; listing: ListingRow; data: Record<string, unknown> }): Promise<HookResult | null> {
  if (!deps.hooks) return null;
  const now = deps.now();
  const body = JSON.stringify({
    id: event.id,
    type: event.type,
    created_at: event.createdAt.toISOString(),
    product: { slug: event.listing.slug, name: event.listing.name, url: `${deps.config.siteUrl}/products/${event.listing.slug}` },
    data: event.data,
  });
  const signature = await signHook(await hookSecrets(deps, hook, now), now, body);
  return deps.hooks.post(await deps.keys.decrypt(hook.urlEnc), { 'Content-Type': 'application/json', 'User-Agent': 'NaiView-Webhooks/1', 'NaiView-Signature': signature }, body);
}

const PAUSED = 'Your webhook is paused.';

async function doWebhook(deps: Deps, d: Doing, pass: Pass): Promise<Result> {
  const now = deps.now();
  const hook = await hookFor(deps.db, d.listing);
  if (!hook) return { state: 'failed', note: 'There’s no webhook address.', fix: 'Add one under Webhooks, then try this again.' };
  if (hook.pausedAt) return { state: 'failed', note: PAUSED, fix: 'Resume it under Webhooks, then try this again.' };
  if (pass.slow) return { state: 'waiting', note: 'Waiting: your system is slow to answer.', nextAt: new Date(now.getTime() + 5 * MIN) };
  const res = await callHook(deps, hook, { id: d.step.id, type: d.facts.type, createdAt: d.run.createdAt, listing: d.listing, data: d.facts.data });
  if (!res) return { state: 'waiting', note: 'Webhooks can’t go out right now. We’ll try again.', nextAt: new Date(now.getTime() + HOUR) };
  if (res.kind === 'failed') pass.slow = true;
  const words = hookWords(res);
  const code = res.kind === 'answered' ? res.status : undefined;
  if (words.ok) return { state: 'done', note: words.note, code, tries: d.step.tries + 1 };
  const tries = d.step.tries + 1;
  const plan = AUTO.hookAfterMin;
  if (tries < plan.length) return { state: 'waiting', tries, code, note: words.note, fix: words.fix, nextAt: new Date(now.getTime() + (plan[tries]! - plan[tries - 1]!) * MIN) };
  await pauseHook(deps, d.run, hook.updatedAt, words.note);
  return { state: 'failed', tries, code, note: words.note, fix: `${words.fix} Then resume the webhook and try this again.` };
}

/** After a day of failures the address stops being called, and the owners hear. Not if it was changed in that day. */
async function pauseHook(deps: Deps, run: Run, seen: Date, error: string): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [h] = await tx.select().from(hooks).where(eq(hooks.listingId, run.listingId)).for('update');
    if (!h || h.pausedAt || h.vendorId !== run.vendorId || h.updatedAt.getTime() !== seen.getTime() || h.updatedAt.getTime() > now.getTime() - 23 * HOUR) return;
    await tx.update(hooks).set({ pausedAt: now, updatedAt: now }).where(eq(hooks.listingId, run.listingId));
    await audit(tx, { actorId: null, actorKind: 'system', action: 'automation.webhook_paused', target: `listing:${run.listingId}`, detail: { host: h.host } }, now);
    // This is today's failure email.
    await mayAlert(tx, run.vendorId, now);
    const owners = await ownerIds({ db: tx }, run.vendorId);
    await emitMany(tx, 'automation.webhook_paused', owners.map((userId) => ({ listingId: run.listingId, userId, error })), now);
  });
}

/** Failure emails, one event per owner. */
export const failureHandlers: Record<string, Handler> = {
  'automation.failed': async (deps, p) => {
    const [run] = await deps.db.select().from(runs).where(eq(runs.id, String(p.runId)));
    if (run?.state !== 'failed') return;
    const [listing, to, owners, [step]] = await Promise.all([
      listingById(deps.db, run.listingId),
      recipientOf(deps, String(p.userId)),
      ownerIds(deps, run.vendorId),
      deps.db.select().from(steps).where(and(eq(steps.runId, run.id), eq(steps.state, 'failed'))).orderBy(asc(steps.n)).limit(1),
    ]);
    if (!listing || listing.vendorId !== run.vendorId || !to || !step || !owners.includes(String(p.userId))) return;
    await sendEmail(deps, to.email, 'G24', { firstName: to.firstName, business: listing.companyName, product: listing.name, automation: run.name, error: step.note ?? 'It didn’t finish.', fix: step.fix ?? '', path: `/business/listings/${listing.slug}/automations/log/${run.id}` });
  },
  'automation.webhook_paused': async (deps, p) => {
    const listing = await listingById(deps.db, String(p.listingId));
    const hook = listing && (await hookFor(deps.db, listing));
    if (!listing?.vendorId || !hook?.pausedAt || !(await ownerIds(deps, listing.vendorId)).includes(String(p.userId))) return;
    const to = await recipientOf(deps, String(p.userId));
    if (!to) return;
    await sendEmail(deps, to.email, 'G23', { firstName: to.firstName, business: listing.companyName, product: listing.name, endpoint: hook.host, error: String(p.error), path: `/business/listings/${listing.slug}/automations/webhooks` });
  },
};

/** Puts a failed run's failed steps back in line. The steps that worked stay as they are. */
export async function retryRun(deps: Deps, by: string, listing: ListingRow, runId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [r] = await tx.select().from(runs).where(and(eq(runs.id, runId), eq(runs.listingId, listing.id), eq(runs.vendorId, listing.vendorId!))).for('update');
    if (r?.state !== 'failed') return false;
    await tx.update(steps).set({ state: 'waiting', tries: 0, nextAt: now, note: null, fix: null, code: null, doneAt: null }).where(and(eq(steps.runId, r.id), eq(steps.state, 'failed')));
    await tx.update(runs).set({ state: 'waiting', note: null, nextAt: now, finishedAt: null }).where(eq(runs.id, r.id));
    await audit(tx, { actorId: by, actorKind: 'user', action: 'automation.run_retried', target: `listing:${listing.id}`, detail: { runId: r.id } }, now);
    return true;
  });
}

// ---- Housekeeping -------------------------------------------------------------------------------------------

export async function sweepRuns(deps: Deps): Promise<Record<string, number>> {
  const now = deps.now();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const gone = await deps.db.delete(runs).where(lt(runs.createdAt, ago(AUTO.keepDays))).returning({ id: runs.id });
  const noRunNeeds = sql`not exists (select 1 from ${runs} where ${runs.orderId} = ${orders.id} and ${runs.state} = 'waiting')`;
  const wiped = await deps.db
    .update(orders)
    .set({ customerEnc: null, emailHash: null, wipedAt: now })
    .where(and(isNull(orders.wipedAt), or(lt(orders.receivedAt, ago(AUTO.customerDays)), noRunNeeds)))
    .returning({ id: orders.id });
  await deps.db.delete(orders).where(lt(orders.receivedAt, ago(AUTO.keepDays)));
  await deps.db.delete(asked).where(lt(asked.at, ago(AUTO.askAgainDays)));
  await deps.db.delete(alerts).where(lt(alerts.sentAt, ago(1)));
  return { automationRuns: gone.length, orderCustomers: wiped.length };
}
