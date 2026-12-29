/** Emails about agencies (F23 to F29), sent from the outbox after each change. */
import { and, eq } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import { emailDate, sendEmail } from '../../views/email/send';
import { recipientOf, teammates } from '../identity';
import { AGENCY, taskList } from './agency-domain';
import * as repo from './repo';
import { agencies, agencyAccess, agencyMembers, vendors } from './tables';

type To = { email: string; firstName: string };

async function load(deps: Deps, accessId: unknown) {
  const [r] = await deps.db
    .select({ x: agencyAccess, a: agencies, v: vendors })
    .from(agencyAccess)
    .innerJoin(agencies, eq(agencies.id, agencyAccess.agencyId))
    .innerJoin(vendors, eq(vendors.id, agencyAccess.vendorId))
    .where(eq(agencyAccess.id, String(accessId)))
    .limit(1);
  return r ?? null;
}

async function each(deps: Deps, ids: string[], send: (to: To) => Promise<unknown>) {
  for (const id of ids) {
    const to = await recipientOf(deps, id);
    if (to) await send(to);
  }
}

const agencyOwners = async (deps: Deps, agencyId: string) =>
  (await deps.db.select({ id: agencyMembers.userId }).from(agencyMembers).where(and(eq(agencyMembers.agencyId, agencyId), eq(agencyMembers.role, 'owner'), eq(agencyMembers.status, 'active')))).map((r) => r.id);

const nameOf = async (deps: Deps, id: string | null) => (id ? (await teammates(deps, [id])).get(id)?.name : null) ?? 'An owner';
const pagePath = (vendorId: string) => `/business/agencies/${vendorId}`;

export const agencyMailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // F23 to every owner, while the request still waits.
  'agency.asked': async (deps, p) => {
    const r = await load(deps, p.accessId);
    if (r?.x.status !== 'waiting') return;
    const by = await nameOf(deps, r.x.askedBy);
    await each(deps, await repo.activeOwners(deps.db, r.v.id), (to) =>
      sendEmail(deps, to.email, 'F23', { firstName: to.firstName, business: r.v.name, agency: r.a.name, site: r.a.domain, by, tasks: taskList(r.x.asked), reason: r.x.reason, answerBy: emailDate(r.x.answerBy), path: pagePath(r.v.id) }),
    );
  },
  // F24 to every owner, F25 to the person who asked.
  'agency.approved': async (deps, p) => {
    const r = await load(deps, p.accessId);
    if (r?.x.status !== 'active' || !r.x.endsAt) return;
    const { x, a, v } = r;
    const by = await nameOf(deps, x.decidedBy);
    await each(deps, await repo.activeOwners(deps.db, v.id), (to) =>
      sendEmail(deps, to.email, 'F24', { firstName: to.firstName, business: v.name, agency: a.name, by, tasks: taskList(x.tasks), until: emailDate(x.endsAt!), path: pagePath(v.id) }),
    );
    await each(deps, [x.askedBy], (to) => sendEmail(deps, to.email, 'F25', { firstName: to.firstName, business: v.name, yes: true, tasks: taskList(x.tasks), until: emailDate(x.endsAt!), askAgain: '', path: `/business/agency/clients/${x.id}` }));
  },
  'agency.declined': async (deps, p) => {
    const r = await load(deps, p.accessId);
    if (r?.x.status !== 'declined' || !r.x.endedAt) return;
    const askAgain = new Date(r.x.endedAt.getTime() + AGENCY.askAgainDays * 86_400_000);
    await each(deps, [r.x.askedBy], (to) => sendEmail(deps, to.email, 'F25', { firstName: to.firstName, business: r.v.name, yes: false, tasks: '', until: '', askAgain: emailDate(askAgain), path: '/business/agency' }));
  },
  // F26 to every owner, unless someone renewed or ended it first.
  'agency.access_soon': async (deps, p) => {
    const r = await load(deps, p.accessId);
    if (r?.x.status !== 'active' || !r.x.endsAt || !r.x.remindedAt) return;
    await each(deps, await repo.activeOwners(deps.db, r.v.id), (to) =>
      sendEmail(deps, to.email, 'F26', { firstName: to.firstName, business: r.v.name, agency: r.a.name, until: emailDate(r.x.endsAt!), path: pagePath(r.v.id) }),
    );
  },
  // F27 to every owner, and to the agency's own.
  'agency.access_ended': async (deps, p) => {
    const r = await load(deps, p.accessId);
    if (r?.x.status !== 'ended' || !r.x.endedAt) return;
    const { x, a, v } = r;
    const who = typeof p.by === 'string' ? await nameOf(deps, p.by) : '';
    const how = x.endedHow === 'time' ? 'The 90 days ran out' : x.endedHow === 'closed' ? `${a.name} closed its workspace` : x.endedHow === 'agency' ? `${a.name} ended it` : `${who} ended it`;
    const values = { business: v.name, agency: a.name, when: emailDate(x.endedAt!), how };
    await each(deps, await repo.activeOwners(deps.db, v.id), (to) => sendEmail(deps, to.email, 'F27', { firstName: to.firstName, ...values, path: pagePath(v.id) }));
    await each(deps, await agencyOwners(deps, a.id), (to) => sendEmail(deps, to.email, 'F27', { firstName: to.firstName, ...values, path: `/business/agency/clients/${x.id}` }));
  },
  // F28 to every owner of one client; F29 to the agency's owners.
  'agency.removed_client': async (deps, p) => {
    const r = await load(deps, p.accessId);
    if (!r?.a.removeReason) return;
    await each(deps, await repo.activeOwners(deps.db, r.v.id), (to) => sendEmail(deps, to.email, 'F28', { firstName: to.firstName, business: r.v.name, agency: r.a.name, reason: r.a.removeReason!, path: pagePath(r.v.id) }));
  },
  'agency.removed': async (deps, p) => {
    const [a] = await deps.db.select().from(agencies).where(eq(agencies.id, String(p.agencyId))).limit(1);
    if (!a?.removeReason) return;
    await each(deps, await agencyOwners(deps, a.id), (to) => sendEmail(deps, to.email, 'F29', { firstName: to.firstName, agency: a.name, reason: a.removeReason! }));
  },
};
