/** Business sanctions: a senior moderator or trust lead opens one; closing collection or an alert waits for a second trust lead. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { listingsByIds } from '../catalog';
import { namesOf, requireStaff } from '../staff';
import { approveSanction, checkSanction, openSanction, sanctionByCase, sanctionList, type SanctionForm, type SanctionRow, sendBackSanction } from '../vendors';
import { NewSanctionPage, type SanctionItem, SanctionPage, SanctionsPage } from './sanction-views';
import { LOCK, SANCTIONS, shell } from './shell';

const EMPTY: SanctionForm = { product: '', step: '', finding: '', reviews: '', reason: '' };
const CASE = /^S-[0-9A-Z]{6}$/;

const DONE: Record<string, string> = {
  opened: 'Done. The owners and admins have an email, and the business sees it on its dashboard.',
  waiting: 'Opened. It waits for a trust lead other than you, and nothing changes until then.',
  approved: 'Approved. It’s in force now, and the owners and admins have an email.',
  'same-person': 'You opened it, so someone else approves it.',
  gone: 'It isn’t waiting any more, or the product changed hands. Nothing was changed.',
  'sent-back': 'Sent back. Nothing reached the business.',
};

async function itemsOf(c: Ctx, rows: SanctionRow[]): Promise<SanctionItem[]> {
  const byId = new Map((await listingsByIds(c.var.deps.db, [...new Set(rows.map((s) => s.listingId))])).map((l) => [l.id, l]));
  return rows.map((s) => {
    const l = byId.get(s.listingId);
    return { s, product: l?.name ?? 'A removed product', company: l?.companyName ?? 'A removed business', slug: l?.slug ?? '' };
  });
}

export function sanctionRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SANCTIONS);
  const leads = requireStaff(LOCK);

  const form = async (c: Ctx, f: SanctionForm, errors: { field: string; message: string }[]) =>
    renderDesk(c, 'Open a sanction', <NewSanctionPage csrf={csrfToken(c)} form={f} errors={errors} />, { shell: await shell(c, '/sanctions'), status: errors.length ? 422 : 200 });

  r.get('/sanctions', only, async (c) =>
    renderDesk(c, 'Business sanctions', <SanctionsPage items={await itemsOf(c, await sanctionList(c.var.deps.db))} />, { shell: await shell(c, '/sanctions') }),
  );

  r.get('/sanctions/new', only, (c) => form(c, EMPTY, []));

  r.post('/sanctions', only, async (c) => {
    const b = await c.req.parseBody();
    const f: SanctionForm = { product: str(b, 'product', 200), step: str(b, 'step', 20), finding: str(b, 'finding', 2000), reviews: str(b, 'reviews', 2000), reason: str(b, 'reason', 40) };
    const v = checkSanction(f);
    if (!v.ok) return form(c, f, v.errors);
    const out = await openSanction(c.var.deps, c.var.staff!.memberId, v.value);
    if (!out.ok) return form(c, f, [{ field: out.field, message: out.message }]);
    const s = await sanctionByCase(c.var.deps.db, out.caseId);
    return c.redirect(`/sanctions/${out.caseId}?done=${s?.status === 'waiting' ? 'waiting' : 'opened'}`, 303);
  });

  r.get('/sanctions/:caseId', only, async (c) => {
    const id = c.req.param('caseId');
    const s = CASE.test(id) ? await sanctionByCase(c.var.deps.db, id) : undefined;
    if (!s) return c.notFound();
    const me = c.var.staff!.memberId;
    const lead = LOCK.includes(c.var.staff!.role!);
    const names = await namesOf(c.var.deps, [s.openedBy, ...(s.approvedBy ? [s.approvedBy] : [])]);
    const who = (x: string | null) => (x === me ? 'You' : (names.get(x ?? '') ?? 'A former colleague'));
    const [item] = await itemsOf(c, [s]);
    const mine = s.openedBy === me;
    return renderDesk(
      c,
      `Case ${s.caseId}`,
      <SanctionPage item={item!} who={who} mine={mine} canApprove={lead && !mine} canSendBack={mine || lead} csrf={csrfToken(c)} siteUrl={c.var.deps.config.siteUrl} done={DONE[c.req.query('done') ?? '']} />,
      { shell: await shell(c, '/sanctions') },
    );
  });

  r.post('/sanctions/:caseId/approve', leads, async (c) => {
    const id = c.req.param('caseId');
    if (!CASE.test(id)) return c.notFound();
    const out = await approveSanction(c.var.deps, c.var.staff!.memberId, id);
    return c.redirect(`/sanctions/${id}?done=${out === 'done' ? 'approved' : out}`, 303);
  });

  r.post('/sanctions/:caseId/send-back', only, async (c) => {
    const id = c.req.param('caseId');
    if (!CASE.test(id)) return c.notFound();
    const sent = await sendBackSanction(c.var.deps, c.var.staff!.memberId, LOCK.includes(c.var.staff!.role!), id);
    return c.redirect(`/sanctions/${id}?done=${sent ? 'sent-back' : 'gone'}`, 303);
  });

  return r;
}
