/** Privacy requests (B09, B10): the desk answers each within 15 days, and the person gets the answer by email. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { answerAsk, answerNominee, ASK, askByRef, askCounts, askList, type NomineeAct, nomineeProof } from '../privacy';
import { requireStaff } from '../staff';
import { PrivacyAskPage, PrivacyAsksPage } from './privacy-views';
import { PRIVACY_DESK, shell } from './shell';

const DONE: Record<string, string> = { sent: 'Answer sent. They have it by email.', gone: 'Someone already answered that one.' };
const ACTS: NomineeAct[] = ['delete', 'copy', 'none'];

export function privacyDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(PRIVACY_DESK);

  r.get('/privacy-requests', only, async (c) => {
    const show = c.req.query('show') === 'answered' ? 'answered' : 'open';
    const [items, counts] = await Promise.all([askList(c.var.deps, show), askCounts(c.var.deps)]);
    return renderDesk(c, 'Privacy requests', <PrivacyAsksPage items={items} counts={counts} show={show} now={c.var.deps.now()} done={DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/privacy-requests'),
    });
  });

  const askPage = async (c: Ctx, o: { answer?: string; act?: string; errors?: { field: string; message: string }[] } = {}) => {
    const a = await askByRef(c.var.deps, c.req.param('ref') ?? '');
    if (!a) return notFound(c);
    return renderDesk(c, a.ref, <PrivacyAskPage a={a} now={c.var.deps.now()} answer={o.answer ?? ''} act={o.act ?? ''} errors={o.errors ?? []} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/privacy-requests'),
      status: o.errors?.length ? 422 : 200,
    });
  };

  r.get('/privacy-requests/:ref', only, (c) => askPage(c));

  r.post('/privacy-requests/:ref/answer', only, async (c) => {
    const body = await c.req.parseBody();
    const answer = tidyText(str(body, 'answer', ASK.answerMax * 4));
    const act = str(body, 'act', 10);
    const a = await askByRef(c.var.deps, c.req.param('ref'));
    if (!a) return notFound(c);
    const errors: { field: string; message: string }[] = [];
    if (a.nominee && !ACTS.includes(act as NomineeAct)) errors.push({ field: 'act', message: 'Choose what you did.' });
    const n = charCount(answer);
    if (n < ASK.answerMin || n > ASK.answerMax) errors.push({ field: 'answer', message: `Use ${ASK.answerMin} to ${ASK.answerMax} characters.` });
    if (errors.length) return askPage(c, { answer, act, errors });
    if (!a.nominee) {
      const ok = await answerAsk(c.var.deps, c.var.staff!.memberId, a.ref, answer);
      return c.redirect(`/privacy-requests?done=${ok ? 'sent' : 'gone'}`, 303);
    }
    const done = await answerNominee(c.var.deps, c.var.staff!.memberId, a.ref, act as NomineeAct, answer);
    if (done.kind === 'error') return askPage(c, { answer, act, errors: [{ field: 'act', message: done.message }] });
    return c.redirect(`/privacy-requests?done=${done.kind}`, 303);
  });

  // An attachment, never shown inline: a file someone sent must not run on the desk's own address.
  r.get('/privacy-requests/:ref/proof', only, async (c) => {
    const proof = await nomineeProof(c.var.deps, c.var.staff!.memberId, c.req.param('ref'));
    if (!proof) return notFound(c);
    const ext = proof.type === 'application/pdf' ? 'pdf' : proof.type === 'image/png' ? 'png' : 'jpg';
    return c.body(proof.bytes, 200, {
      'Content-Type': proof.type,
      'Content-Disposition': `attachment; filename="proof-${c.req.param('ref')}.${ext}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  return r;
}
