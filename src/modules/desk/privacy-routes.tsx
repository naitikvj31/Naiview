/** Privacy requests (B09, B10): the desk answers each within 15 days, and the person gets the answer by email. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { answerAsk, ASK, askByRef, askCounts, askList } from '../privacy';
import { requireStaff } from '../staff';
import { PrivacyAskPage, PrivacyAsksPage } from './privacy-views';
import { PRIVACY_DESK, shell } from './shell';

const DONE: Record<string, string> = { sent: 'Answer sent. They have it by email.', gone: 'Someone already answered that one.' };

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

  const askPage = async (c: Ctx, o: { answer?: string; errors?: { field: string; message: string }[] } = {}) => {
    const a = await askByRef(c.var.deps, c.req.param('ref') ?? '');
    if (!a) return notFound(c);
    return renderDesk(c, a.ref, <PrivacyAskPage a={a} now={c.var.deps.now()} answer={o.answer ?? ''} errors={o.errors ?? []} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/privacy-requests'),
      status: o.errors?.length ? 422 : 200,
    });
  };

  r.get('/privacy-requests/:ref', only, (c) => askPage(c));

  r.post('/privacy-requests/:ref/answer', only, async (c) => {
    const answer = tidyText(str(await c.req.parseBody(), 'answer', ASK.answerMax * 4));
    const n = charCount(answer);
    if (n < ASK.answerMin || n > ASK.answerMax) return askPage(c, { answer, errors: [{ field: 'answer', message: `Use ${ASK.answerMin} to ${ASK.answerMax} characters.` }] });
    const ok = await answerAsk(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), answer);
    return c.redirect(`/privacy-requests?done=${ok ? 'sent' : 'gone'}`, 303);
  });

  return r;
}
