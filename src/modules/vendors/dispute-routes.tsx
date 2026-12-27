/** Ownership disputes, business side (F03-F05): open one from a claimed page, then send documents on its own page. */
import type { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { listingBySlug } from '../catalog';
import { requireViewer } from '../identity';
import { addDisputeFile, DISPUTE, disputeFor, disputeStart, isDisputeRef, openDispute, withdrawDispute } from './disputes';
import { DisputeBlockedPage, DisputeFormPage, DisputePage } from './dispute-views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const DONE: Record<string, string> = {
  opened: 'Dispute opened. We’ve asked both sides for documents by email.',
  added: 'Document added. Only the people deciding can open it.',
  withdrawn: 'You withdrew the dispute. Nothing changed, and the documents are deleted.',
};

export function disputeRoutes(r: Hono<AppEnv>) {
  const formPage = async (c: Ctx, reason = '', error?: string) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l) return notFound(c);
    const start = await disputeStart(c.var.deps, c.var.viewer!, l);
    if (start.kind === 'not_allowed') return l.state === 'claimed' ? c.redirect(`/business/claim/${l.slug}`, 303) : notFound(c);
    if (start.kind === 'member') return c.redirect(`/business/listings/${l.slug}`, 303);
    if (start.kind === 'open' && start.mine) return c.redirect(`/business/claims/${start.ref}`, 303);
    const title = `Dispute who owns ${l.name} | NaiView`;
    if (start.kind !== 'form') return render(c, { ...META, title }, <DisputeBlockedPage listing={l} until={start.kind === 'wait' ? start.until : undefined} />, 409);
    const errors = error ? [{ field: 'reason', message: error }] : [];
    return render(c, { ...META, title }, <DisputeFormPage listing={l} reason={reason} errors={errors} csrf={csrfToken(c)} />, error ? 422 : 200);
  };

  r.get('/business/claim/:slug/dispute', requireViewer('business'), (c) => formPage(c));

  r.post('/business/claim/:slug/dispute', requireViewer('business'), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l) return notFound(c);
    const reason = str(await c.req.parseBody(), 'reason', DISPUTE.reasonMax * 4);
    const out = await openDispute(c.var.deps, c.var.viewer!, l, reason);
    if (out.kind === 'opened') return c.redirect(`/business/claims/${out.ref}?done=opened`, 303);
    if (out.kind === 'invalid' || out.kind === 'refused') return formPage(c, reason, out.message);
    return formPage(c);
  });

  const casePage = async (c: Ctx, error?: string) => {
    const ref = c.req.param('ref') ?? '';
    const v = isDisputeRef(ref) ? await disputeFor(c.var.deps, c.var.viewer!.id, ref) : null;
    // Not theirs: the same 404 as a dispute that doesn't exist, so a reference tells nobody anything.
    if (!v) return notFound(c);
    return render(
      c,
      { ...META, title: `Claim ${v.d.ref} | NaiView` },
      <DisputePage v={v} csrf={csrfToken(c)} done={error ? undefined : DONE[c.req.query('done') ?? '']} error={error} />,
      error ? 422 : 200,
    );
  };

  r.get('/business/claims/:ref', requireViewer('business'), (c) => casePage(c));

  r.post('/business/claims/:ref/files', requireViewer('business'), async (c) => {
    const ref = c.req.param('ref');
    const f = (await c.req.parseBody()).doc;
    const file = f instanceof File && f.size > 0 ? f : null;
    if (!file) return casePage(c, 'Choose a file to add.');
    const out = isDisputeRef(ref) ? await addDisputeFile(c.var.deps, c.var.viewer!.id, ref, file) : null;
    if (!out) return notFound(c);
    return out.kind === 'added' ? c.redirect(`/business/claims/${ref}?done=added`, 303) : casePage(c, out.message);
  });

  r.post('/business/claims/:ref/withdraw', requireViewer('business'), async (c) => {
    const ref = c.req.param('ref');
    // Only the claimant can, and only while it's open; anyone else sees the page as it stands, or a 404.
    if (!isDisputeRef(ref) || !(await withdrawDispute(c.var.deps, c.var.viewer!.id, ref))) return casePage(c);
    return c.redirect(`/business/claims/${ref}?done=withdrawn`, 303);
  });
}
