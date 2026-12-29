/** The business's side of a proposal (N03): a private link, no account needed. Opening it changes nothing. */
import { Hono } from 'hono';
import { type FieldError, bool, str } from '../../platform/forms';
import { type AppEnv, clientIp, type Ctx, ipPrefix, withReaderZone } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { declineReason, SALES } from './domain';
import { answerProposal, type PublicProposal, readLink } from './proposals';
import { ProposalAnsweredPage, ProposalEndedPage, ProposalPage } from './views';

const META = { title: 'Your NaiView proposal | NaiView', robots: 'noindex, nofollow' as const };

export function proposalRoutes() {
  const r = new Hono<AppEnv>();

  const show = (c: Ctx, v: PublicProposal, token: string, o: { errors?: FieldError[]; reason?: string } = {}, status: 200 | 422 | 429 = 200) => {
    c.header('Cache-Control', 'private, no-store');
    if (v.state === 'accepted' || v.state === 'declined') return render(c, META, <ProposalAnsweredPage yes={v.state === 'accepted'} />);
    if (v.state === 'ended') return render(c, META, <ProposalEndedPage />);
    return render(c, META, <ProposalPage v={v} token={token} errors={o.errors ?? []} reason={o.reason ?? ''} csrf={csrfToken(c)} />, status);
  };

  r.get('/proposals/:token', withReaderZone, async (c) => {
    const token = c.req.param('token') ?? '';
    const v = await readLink(c.var.deps, token);
    return v ? show(c, v, token) : notFound(c);
  });

  r.post('/proposals/:token', withReaderZone, async (c) => {
    const deps = c.var.deps;
    const token = c.req.param('token') ?? '';
    const body = await c.req.parseBody();
    const limit = await hitLimit(deps.db, `proposal-answer:${await deps.keys.hash('ip-prefix', ipPrefix(clientIp(c)))}`, SALES.answersPerHour, 3600, deps.now());
    const v = await readLink(deps, token);
    if (!v) return notFound(c);
    if (v.state !== 'open') return show(c, v, token);
    if (!limit.ok) return show(c, v, token, { errors: [{ field: 'agree', message: 'Too many tries. Wait an hour, then try again.' }] }, 429);
    const answer = str(body, 'answer', 10);
    if (answer === 'accept') {
      if (!bool(body, 'agree')) return show(c, v, token, { errors: [{ field: 'agree', message: 'Tick the box to say you can accept this.' }] }, 422);
      await answerProposal(deps, token, { yes: true });
    } else if (answer === 'decline') {
      const typed = str(body, 'reason', 20);
      const reason = declineReason(typed);
      if (!reason) return show(c, v, token, { errors: [{ field: 'reason', message: 'Choose a reason.' }] }, 422);
      await answerProposal(deps, token, { yes: false, reason, stop: bool(body, 'stop') });
    }
    return c.redirect(`/proposals/${token}`, 303);
  });

  return r;
}
