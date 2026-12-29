/** Agencies on the desk: trust leads see who each one works for, and remove one that breaks a rule. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { namesOf, requireStaff } from '../staff';
import { agencyById, agencyList, clientsOf, peopleAt, removeAgency, restoreAgency } from '../vendors';
import { AgenciesDeskPage, AgencyDeskPage } from './agency-views';
import { AGENCY_DESK, shell } from './shell';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DONE: Record<string, string> = {
  removed: 'Agency removed. Its access to every client ended, and each client gets an email.',
  restored: 'Agency put back. It has no clients: each business decides again.',
  same: 'Nothing changed: someone else got there first.',
};

export function agencyDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(AGENCY_DESK);

  r.get('/agencies', only, async (c) => renderDesk(c, 'Agencies', <AgenciesDeskPage items={await agencyList(c.var.deps.db, c.var.deps.now())} />, { shell: await shell(c, '/agencies') }));

  async function page(c: Ctx, form: { reason: string; error?: string } = { reason: '' }) {
    const { deps } = c.var;
    const id = c.req.param('id') ?? '';
    const a = UUID.test(id) ? await agencyById(deps.db, id) : null;
    if (!a) return c.notFound();
    const [clients, people, names] = await Promise.all([clientsOf(deps, a.id), peopleAt(deps, [a.id]), namesOf(deps, a.removedBy ? [a.removedBy] : [])]);
    return renderDesk(
      c,
      a.name,
      <AgencyDeskPage a={a} clients={clients} people={people.get(a.id) ?? []} removedBy={a.removedBy ? (names.get(a.removedBy) ?? 'a former team member') : null} form={form} done={DONE[c.req.query('done') ?? '']} csrf={csrfToken(c)} />,
      { shell: await shell(c, '/agencies'), status: form.error ? 422 : 200 },
    );
  }

  r.get('/agencies/:id', only, (c) => page(c));

  r.post('/agencies/:id/remove', only, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    const reason = str(await c.req.parseBody(), 'reason', 1000);
    const res = await removeAgency(c.var.deps, c.var.staff!.memberId, id, reason);
    if (res.kind === 'invalid') return page(c, { reason, error: res.error.message });
    return c.redirect(`/agencies/${id}?done=${res.kind === 'removed' ? 'removed' : 'same'}`, 303);
  });

  r.post('/agencies/:id/restore', only, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    const ok = await restoreAgency(c.var.deps, c.var.staff!.memberId, id);
    return c.redirect(`/agencies/${id}?done=${ok ? 'restored' : 'same'}`, 303);
  });

  return r;
}
