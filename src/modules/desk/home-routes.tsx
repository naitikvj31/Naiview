/** The desk's home (O01), my work (Z09) and “Go to anything”. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, num, plural } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { invoiceByNumber, numberFromSlug, refundCase } from '../billing';
import { listingById } from '../catalog';
import { unreadNoCount } from '../help';
import { banByRef, lockAppealByRef, openBanAppealCount, openLockAppealCount } from '../identity';
import { burstCount } from '../invites';
import { deskPulse, openReviewAppealCount, placeOf, PULSE, queueCounts, reportCounts, reviewRef } from '../reviews';
import { GRIEVANCE, grievanceByCase, grievanceCounts, scamReportCounts } from '../safety';
import { lookAtWork, namesOf, onShift, requireStaff, ROLE_NAME, type StaffRole } from '../staff';
import { deskCase, deskCounts } from '../support';
import { type GoState, type HomeTile, HomePage, MyWorkPage } from './home-views';
import { searchPeople } from './people-routes';
import { deskInvoicePath } from './billing-views';
import { APPEALS, BILLING_DESK, CATALOG, DECIDERS, decider, GRIEVANCES, LOCK, PEOPLE, SAFETY, shell, SUPPORT_DESK } from './shell';
import { loadClusters } from './clusters';
import { howLong } from './views';
import { sinceLastLook, workFor } from './work';

/** How the desk names a review's status: staff words, not the writer's. */
const STANDING: Record<string, string> = {
  draft: 'a draft',
  submitted: 'being checked automatically',
  screening: 'being checked automatically',
  in_review: 'in review',
  needs_info: 'waiting for the writer’s reply',
  published: 'live',
  flagged: 'hidden while reports are checked',
  rejected: 'not published',
  removed: 'removed',
  withdrawn: 'withdrawn by the writer',
};

/** What “Go to anything” finds for this role, in words for the field's hint. */
function findsFor(role: StaffRole): string {
  const parts = [
    ...(DECIDERS.includes(role) ? ['a review, decision or appeal by its reference, like R-AB12CD34'] : []),
    ...(LOCK.includes(role) ? ['an account appeal, like AP-AB12CD34', 'a ban, like BN-AB12CD34'] : []),
    ...(GRIEVANCES.includes(role) ? ['a grievance, like GR-AB12CD'] : []),
    ...(SUPPORT_DESK.includes(role) ? ['a support case, like C-482130'] : []),
    ...(BILLING_DESK.includes(role) ? ['an invoice or credit note, like NV/26-27/0001', 'a refund, like RF-AB12CD'] : []),
    ...(PEOPLE.includes(role) ? ['a member by email'] : []),
    ...(CATALOG.includes(role) ? ['a listing by name'] : []),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}` : (parts[0] ?? 'nothing yet');
}

async function workPage(c: Ctx, go: GoState = { q: '' }, status: 200 | 422 = 200) {
  const deps = c.var.deps;
  const role = c.var.staff!.role!;
  const skip = Math.min(Math.max(Number.parseInt(c.req.query('skip') ?? '0', 10) || 0, 0), 1000);
  const memberId = c.var.staff!.memberId;
  const [items, from] = await Promise.all([workFor(deps, role, decider(c), deps.now()), lookAtWork(deps, memberId, deps.now())]);
  const since = from ? await sinceLastLook(deps, role, memberId, from) : null;
  return renderDesk(c, 'My work', <MyWorkPage items={items} since={since} skip={skip} finds={findsFor(role)} go={go} csrf={csrfToken(c)} now={deps.now()} />, {
    shell: await shell(c, '/my-work'),
    status,
  });
}

/** A review reference: open it if it waits for this person, otherwise say where it stands. */
async function goToReview(c: Ctx, q: string) {
  const deps = c.var.deps;
  const who = decider(c);
  const now = deps.now();
  const place = await placeOf(deps.db, q);
  if (!place) return workPage(c, { q, error: 'No review has that reference. Check the letters after the dash.' }, 422);
  if (place.openReports) return c.redirect(`/reports/${place.publicId}`, 303);
  const ref = reviewRef(place.publicId);
  const product = (await listingById(deps.db, place.listingId))?.name ?? 'a product';
  const said = (text: string, take?: string) => workPage(c, { q, found: { text, take } });
  const queue = place.queue;
  if (!queue) return said(`${ref} for ${product} is ${STANDING[place.status] ?? place.status}. Nothing on the desk waits for it.`);
  const holder = queue.claimedUntil && queue.claimedUntil >= now ? queue.claimedBy : null;
  if (holder === who.id) return c.redirect(`/reviews/${place.publicId}`, 303);
  if (queue.notFor === who.id) return said(`${ref} for ${product} is an appeal against your decision, so someone else decides it.`);
  if (queue.senior && !who.senior) return said(`${ref} for ${product} waits for a senior moderator.`);
  if (holder) return said(`${ref} for ${product} is with ${(await namesOf(deps, [holder])).get(holder) ?? 'a colleague'} right now.`);
  return said(`${ref} for ${product} is in the queue.`, place.publicId);
}

export function homeRoutes() {
  const r = new Hono<AppEnv>();
  const anyone = requireStaff();

  r.get('/', anyone, async (c) => {
    const deps = c.var.deps;
    const db = deps.db;
    const role = c.var.staff!.role!;
    const has = (list: readonly StaffRole[]) => list.includes(role);
    const who = decider(c);
    const now = deps.now();
    const [pulse, shift, q, rep, reviewAppeals, lockAppeals, banAppeals, griev, scams, noAnswers, bursts, clusters, cases, work] = await Promise.all([
      deskPulse(db, now),
      onShift(deps),
      has(DECIDERS) ? queueCounts(db, who, now) : null,
      has(DECIDERS) ? reportCounts(db, who, now) : null,
      has(APPEALS) ? openReviewAppealCount(db) : 0,
      has(LOCK) ? openLockAppealCount(db) : 0,
      has(LOCK) ? openBanAppealCount(db) : 0,
      has(GRIEVANCES) ? grievanceCounts(deps) : null,
      has(SAFETY) ? scamReportCounts(deps) : null,
      has(SAFETY) ? unreadNoCount(db) : null,
      has(DECIDERS) ? burstCount(deps) : null,
      has(DECIDERS) ? loadClusters(deps) : null,
      has(SUPPORT_DESK) ? deskCounts(deps) : null,
      workFor(deps, role, who, now),
    ]);
    const tiles: HomeTile[] = [];
    if (q) {
      tiles.push({ label: 'In queue', value: q.waiting, note: q.oldest ? `Oldest waiting ${howLong(now.getTime() - q.oldest.getTime())}` : 'Nothing waiting' });
      tiles.push({ label: 'Late in queue', value: q.late, note: 'Past the time we promised' });
    }
    tiles.push({ label: 'Decided today', value: pulse.decidedToday, note: has(DECIDERS) ? `By you: ${num(pulse.byStaff.get(who.id) ?? 0)}` : 'By the whole team' });
    tiles.push({
      label: `Decided within ${PULSE.fastHours} h`,
      value: pulse.firstDecided ? `${((pulse.fast / pulse.firstDecided) * 100).toFixed(1)}%` : '–',
      note: `Target ${PULSE.target * 100}%. Last ${PULSE.windowDays} days.`,
    });
    if (rep) tiles.push({ label: 'Reports open', value: rep.open, note: rep.late ? `${num(rep.late)} late` : 'None late' });
    if (has(APPEALS)) tiles.push({ label: 'Appeals open', value: reviewAppeals + lockAppeals + banAppeals, note: 'Decided by someone new' });
    if (bursts !== null) tiles.push({ label: 'Link bursts', value: bursts, note: 'Many reviews through one link' });
    if (clusters) tiles.push({ label: 'Fraud signals', value: clusters.filter((x) => x.state === 'look').length, note: 'One network or device, one product' });
    if (cases) tiles.push({ label: 'Support cases open', value: cases.open, note: cases.late ? `${num(cases.late)} late` : 'None late' });
    if (griev) tiles.push({ label: 'Grievances open', value: griev.open, note: `Answer within ${plural(GRIEVANCE.days, 'day')}` });
    if (scams) tiles.push({ label: 'Scam reports open', value: scams.open, note: 'From “Is this really NaiView?”' });
    if (noAnswers !== null) tiles.push({ label: 'Help “No” answers', value: noAnswers, note: 'Not read yet' });
    const lines = shift.map((s) => ({ name: s.name, role: ROLE_NAME[s.role], decided: DECIDERS.includes(s.role) ? (pulse.byStaff.get(s.memberId) ?? 0) : null }));
    return renderDesk(c, 'Trust desk', <HomePage tiles={tiles} pulse={pulse} late={work.filter((w) => w.dueAt && w.dueAt < now)} waiting={work} shift={lines} now={now} />, {
      shell: await shell(c, '/'),
    });
  });

  r.get('/my-work', anyone, (c) => workPage(c));

  // Posted, so a typed email never lands in history or request logs.
  r.post('/go', anyone, async (c) => {
    const deps = c.var.deps;
    const role = c.var.staff!.role!;
    const q = str(await c.req.parseBody(), 'q', 254).trim();
    const can = (list: readonly StaffRole[]) => list.includes(role);
    const nope = () => workPage(c, { q, error: `No match. You can look up ${findsFor(role)}.` }, 422);
    if (charCount(q) < 3) return workPage(c, { q, error: 'Type at least 3 characters.' }, 422);
    if (q.includes('@')) return can(PEOPLE) ? searchPeople(c, q) : nope();
    if (/^[RDP]-[0-9A-Z]{8}$/i.test(q)) return can(DECIDERS) ? goToReview(c, q) : nope();
    if (/^AP-[0-9A-Z]{8}$/i.test(q) && can(LOCK)) {
      const a = await lockAppealByRef(deps.db, q.slice(3).toLowerCase());
      return a ? c.redirect(`/appeals/${a.publicId}`, 303) : workPage(c, { q, error: 'No account appeal has that reference.' }, 422);
    }
    if (/^BN-[0-9A-Z]{8}$/i.test(q) && can(LOCK)) {
      const b = await banByRef(deps.db, q.slice(3).toLowerCase());
      return b ? c.redirect(`/bans/${b.publicId}`, 303) : workPage(c, { q, error: 'No ban has that reference.' }, 422);
    }
    if (/^GR-[0-9A-Z]{6}$/i.test(q) && can(GRIEVANCES)) {
      const g = await grievanceByCase(deps, q.toUpperCase());
      return g ? c.redirect(`/grievances/${g.caseId}`, 303) : workPage(c, { q, error: 'No grievance has that case number.' }, 422);
    }
    if (/^C-\d{6}$/i.test(q) && can(SUPPORT_DESK)) {
      const s = await deskCase(deps, q.toUpperCase());
      return s ? c.redirect(`/support/cases/${s.ref}`, 303) : workPage(c, { q, error: 'No support case has that number.' }, 422);
    }
    const invoice = numberFromSlug(q.toUpperCase().replace(/\//g, '-'));
    if (invoice && can(BILLING_DESK)) {
      const i = await invoiceByNumber(deps.db, invoice);
      return i ? c.redirect(deskInvoicePath(i.number), 303) : workPage(c, { q, error: 'No invoice or credit note has that number.' }, 422);
    }
    if (/^RF-[0-9A-Z]{6}$/i.test(q) && can(BILLING_DESK)) {
      const f = await refundCase(deps.db, q.toUpperCase());
      return f ? c.redirect(`/billing/refunds/${f.r.ref}`, 303) : workPage(c, { q, error: 'No refund has that reference.' }, 422);
    }
    if (can(CATALOG)) return c.redirect(`/listings?q=${encodeURIComponent(q.slice(0, 80))}`, 303);
    return nope();
  });

  return r;
}
