/** Ownership disputes (F03-F05): a senior moderator or trust lead reads both sides and decides who manages the page. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { contactOf, namesOf, requireStaff } from '../staff';
import { conflictOf, decideDispute, DISPUTE, disputeByRef, disputeCounts, disputeList, isDisputeRef, openDisputeFile } from '../vendors';
import { type DecideValues, DisputeCasePage, DisputesPage } from './dispute-views';
import { DISPUTE_DESK, shell } from './shell';

const DONE: Record<string, string> = {
  kept: 'Decided: the team keeps the page. Both sides have it by email, and the documents are deleted.',
  moved: 'Decided: the claimant owns the page now and the old team is removed. Both sides have it by email, and the documents are deleted.',
  gone: 'Someone already decided that one, or it was withdrawn.',
};

export function disputeDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(DISPUTE_DESK);
  /** The decider by their desk address: it is how we tell whether they are part of the dispute. */
  const deciderOf = async (c: Ctx) => {
    const me = await contactOf(c.var.deps, c.var.staff!.memberId);
    return me ? { id: c.var.staff!.memberId, email: me.email } : null;
  };

  r.get('/ownership-disputes', only, async (c) => {
    const show = c.req.query('show') === 'ended' ? 'ended' : 'open';
    const [items, counts] = await Promise.all([disputeList(c.var.deps, show), disputeCounts(c.var.deps.db)]);
    return renderDesk(c, 'Ownership disputes', <DisputesPage items={items} counts={counts} show={show} done={DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/ownership-disputes'),
    });
  });

  const casePage = async (c: Ctx, values: DecideValues = { outcome: '', note: '' }, errors: FieldError[] = []) => {
    const x = await disputeByRef(c.var.deps, c.req.param('ref') ?? '');
    if (!x) return notFound(c);
    const who = await deciderOf(c);
    const conflict = x.d.status !== 'open' ? null : who ? await conflictOf(c.var.deps, who, x.d) : 'Your desk account isn’t active.';
    const decidedBy = x.d.decidedBy ? ((await namesOf(c.var.deps, [x.d.decidedBy])).get(x.d.decidedBy) ?? null) : null;
    return renderDesk(
      c,
      x.d.ref,
      <DisputeCasePage x={x} siteUrl={c.var.deps.config.siteUrl} conflict={conflict} decidedBy={decidedBy} values={values} errors={errors} csrf={csrfToken(c)} />,
      { shell: await shell(c, '/ownership-disputes'), status: errors.length ? 422 : 200 },
    );
  };

  r.get('/ownership-disputes/:ref', only, (c) => casePage(c));

  r.get('/ownership-disputes/:ref/files/:id', only, async (c) => {
    const ref = c.req.param('ref');
    const file = isDisputeRef(ref) ? await openDisputeFile(c.var.deps, c.var.staff!.memberId, ref, c.req.param('id')) : null;
    if (!file) return c.text('This file is gone, or the dispute has ended.', 404);
    // Shown, never saved: no download name, no cache, and the type we found in the bytes, not the one the sender claimed.
    return c.body(file.bytes, 200, { 'Content-Type': file.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' });
  });

  r.post('/ownership-disputes/:ref/decide', only, async (c) => {
    const body = await c.req.parseBody();
    const values = { outcome: str(body, 'outcome', 10), note: str(body, 'note', DISPUTE.noteMax * 4) };
    if (values.outcome !== 'keep' && values.outcome !== 'move') return casePage(c, values, [{ field: 'outcome', message: 'Choose who manages the page.' }]);
    const who = await deciderOf(c);
    if (!who) return casePage(c, values, [{ field: 'outcome', message: 'Your desk account isn’t active.' }]);
    const out = await decideDispute(c.var.deps, who, c.req.param('ref'), values.outcome, values.note);
    if (out.kind === 'invalid') return casePage(c, values, [{ field: 'note', message: out.message }]);
    if (out.kind === 'refused') return casePage(c, values, [{ field: 'outcome', message: out.message }]);
    return c.redirect(`/ownership-disputes?done=${out.kind === 'done' ? out.outcome : 'gone'}`, 303);
  });

  return r;
}
