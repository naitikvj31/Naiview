/** Contact support (H02) and My tickets (H03): only for someone signed in, so every case belongs to a checked email. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import { type AppEnv, clientIp, type Ctx, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { render } from '../../views/render';
import { notFound } from '../../views/errors';
import { ARTICLES, saveFeedback } from '../help';
import { requireViewer } from '../identity';
import * as acc from './access';
import { AccessChooser, SupportAccessPage } from './access-views';
import { ACCESS, ACCESS_AREA_LABEL, type AccessArea, type As, checkText, SUPPORT } from './domain';
import * as svc from './service';
import { CasePage, CasesPage, type NewForm, NewCasePage } from './views';

const META = { robots: 'noindex, nofollow' as const, tab: 'account' as const };
const EMPTY: NewForm = { topic: '', product: '', subject: '', body: '', urgent: '' };
const DONE: Record<string, string> = {
  replied: 'Reply sent. We’ve added it to your case.',
  reopened: 'Your case is open again. We emailed you when to expect a reply.',
  rated: 'Thank you. Your rating goes to the support lead.',
  manager: 'Sent. A support manager will look at this case.',
};

export function supportRoutes() {
  const r = new Hono<AppEnv>();
  const signedIn = requireViewer();

  const newPage = async (c: Ctx, o: { as: As; vendorId: string | null; form: NewForm; errors?: FieldError[]; limited?: boolean; solved?: boolean }, status: 200 | 422 | 429 = 200) => {
    const v = c.var.viewer!;
    const businesses = await svc.businessesFor(c.var.deps, v.id);
    // Writing for a business needs to be on its team; anyone else writes as a reviewer.
    const vendorId = o.as === 'business' ? (businesses.find((b) => b.vendorId === o.vendorId)?.vendorId ?? businesses[0]?.vendorId ?? null) : null;
    const as: As = vendorId ? 'business' : 'reviewer';
    return render(
      c,
      { title: 'Contact support | NaiView', ...META },
      <NewCasePage
        as={as}
        businesses={businesses}
        vendorId={vendorId}
        form={o.form}
        errors={o.errors ?? []}
        maskedEmail={v.emailMasked}
        limited={o.limited}
        solved={o.solved}
        csrf={csrfToken(c)}
      />,
      status,
    );
  };

  r.get('/support/new', signedIn, (c) =>
    newPage(c, { as: c.req.query('as') === 'reviewer' ? 'reviewer' : 'business', vendorId: c.req.query('b') ?? null, form: EMPTY, solved: c.req.query('solved') === '1' }),
  );

  // "That solved it": no case, and the article counts as helpful, so the help center learns what works.
  r.post('/support/new/solved', signedIn, async (c) => {
    const b = await c.req.parseBody();
    const article = ARTICLES.find((a) => a.slug === str(b, 'article', 80));
    if (!article) return notFound(c);
    await saveFeedback(c.var.deps, ipPrefix(clientIp(c)), article.slug, { helpful: true });
    const as = str(b, 'as', 20) === 'reviewer' ? 'reviewer' : 'business';
    return c.redirect(`/support/new?as=${as}&solved=1`, 303);
  });

  r.post('/support/new', signedIn, async (c) => {
    const b = await c.req.parseBody({ all: true });
    const picked = [b.files ?? []].flat().filter((f): f is File => f instanceof File && f.size > 0);
    const as: As = str(b, 'as', 20) === 'business' ? 'business' : 'reviewer';
    const vendorId = as === 'business' ? str(b, 'b', 40) || null : null;
    const form: NewForm = {
      topic: str(b, 'topic', 20),
      product: str(b, 'product', 40),
      subject: tidyText(str(b, 'subject', SUPPORT.subjectMax * 4)).replace(/\s+/g, ' '),
      body: tidyText(str(b, 'body', SUPPORT.bodyMax * 4)),
      urgent: str(b, 'urgent', 20),
    };
    const result = await svc.openCase(c.var.deps, c.var.viewer!.id, {
      as, vendorId, topic: form.topic, productId: form.product || null, subject: form.subject, body: form.body, urgent: form.urgent || null,
    }, picked);
    if (result.kind === 'invalid') {
      // A browser never puts files back into a form that comes back, so the page says so instead of hiding it.
      const again = picked.length && !result.errors.some((e) => e.field === 'files') ? [{ field: 'files', message: 'Attach the files again. Browsers clear them when a form comes back.' }] : [];
      return newPage(c, { as, vendorId, form, errors: [...result.errors, ...again] }, 422);
    }
    if (result.kind === 'limited') return newPage(c, { as, vendorId, form, limited: true }, 429);
    return c.redirect(`/support/cases/${result.ref}?sent=1`, 303);
  });

  r.get('/support/cases', signedIn, async (c) => render(c, { title: 'My tickets | NaiView', ...META }, <CasesPage items={await svc.myCases(c.var.deps, c.var.viewer!.id)} />));

  const casePage = async (c: Ctx, o: { errors?: FieldError[]; values?: Record<string, string> } = {}, status: 200 | 409 | 422 | 429 = 200) => {
    const found = await svc.myCase(c.var.deps, c.var.viewer!.id, c.req.param('ref') ?? '');
    if (!found) return notFound(c);
    return render(
      c,
      { title: `${found.ref} | NaiView`, ...META },
      <CasePage
        c={found}
        now={c.var.deps.now()}
        sent={c.req.query('sent') === '1'}
        done={DONE[c.req.query('done') ?? '']}
        errors={o.errors ?? []}
        values={o.values ?? {}}
        csrf={csrfToken(c)}
      />,
      status,
    );
  };

  r.get('/support/cases/:ref', signedIn, (c) => casePage(c));

  r.get('/support/cases/:ref/files/:id', signedIn, async (c) => {
    const file = await svc.myFile(c.var.deps, c.var.viewer!.id, c.req.param('ref'), c.req.param('id'));
    if (!file) return notFound(c);
    return c.body(file.bytes, 200, { 'Content-Type': file.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' });
  });

  // J07's two buttons: a link only opens the rating form; the form itself makes the change.
  r.get('/support/cases/:ref/rate', signedIn, (c) => c.redirect(`/support/cases/${encodeURIComponent(c.req.param('ref'))}#rate`, 303));

  const back = (c: Ctx, done: string) => c.redirect(`/support/cases/${c.req.param('ref')}?done=${done}`, 303);
  const refused = (c: Ctx, field: string, message: string, values: Record<string, string>, status: 409 | 422 | 429 = 422) => casePage(c, { errors: [{ field, message }], values }, status);

  const reply = (field: 'reply' | 'still', min: number, max: number, what: string) => async (c: Ctx) => {
    const text = tidyText(str(await c.req.parseBody(), field, max * 4));
    const error = checkText(field, text, min, max, what);
    if (error) return casePage(c, { errors: [error], values: { [field]: text } }, 422);
    const done = await svc.requesterReply(c.var.deps, c.var.viewer!.id, c.req.param('ref') ?? '', text);
    if (done.kind === 'gone') return notFound(c);
    if (done.kind === 'closed') return refused(c, field, 'This case is closed. Start a new ticket and mention its number.', { [field]: text }, 409);
    if (done.kind === 'limited') return refused(c, field, `You can send ${SUPPORT.repliesPerHour} replies an hour. Try again later.`, { [field]: text }, 429);
    return back(c, done.reopened ? 'reopened' : 'replied');
  };
  r.post('/support/cases/:ref/reply', signedIn, reply('reply', SUPPORT.replyMin, SUPPORT.replyMax, 'Write your reply'));
  r.post('/support/cases/:ref/reopen', signedIn, reply('still', SUPPORT.reopenMin, SUPPORT.reopenMax, 'Say what’s still wrong'));

  r.post('/support/cases/:ref/rate', signedIn, async (c) => {
    const b = await c.req.parseBody();
    const rating = Number(str(b, 'rating', 2));
    const said = tidyText(str(b, 'said', SUPPORT.ratingTextMax * 4));
    const values = { rating: str(b, 'rating', 2), said };
    if (![1, 2, 3, 4, 5].includes(rating)) return refused(c, 'rating', 'Choose a number from 1 to 5.', values);
    if (charCount(said) > SUPPORT.ratingTextMax) return refused(c, 'said', `Use up to ${SUPPORT.ratingTextMax} characters.`, values);
    const ok = await svc.rateCase(c.var.deps, c.var.viewer!.id, c.req.param('ref') ?? '', rating, said);
    return ok ? back(c, 'rated') : refused(c, 'rating', 'This case can’t be rated now: it isn’t solved yet, or you rated it already.', values, 409);
  });

  r.post('/support/cases/:ref/manager', signedIn, async (c) => {
    const why = tidyText(str(await c.req.parseBody(), 'why', SUPPORT.managerMax * 4));
    const error = checkText('why', why, SUPPORT.managerMin, SUPPORT.managerMax, 'Tell the manager');
    if (error) return casePage(c, { errors: [error], values: { why } }, 422);
    const ok = await svc.askManager(c.var.deps, c.var.viewer!.id, c.req.param('ref') ?? '', why);
    return ok ? back(c, 'manager') : refused(c, 'why', 'You can ask a manager once, after the reply time has passed.', { why }, 409);
  });

  // Support access (Y05): only for the business's team; everyone else gets the same 404 as for a business that doesn't exist.
  const business = requireViewer('business');
  const ACCESS_DONE: Record<string, string> = {
    given: 'Access is on. Every owner has an email about it, and each page support opens shows below.',
    ended: 'Access ended. Support can’t see your account now.',
  };
  const accessPage = async (c: Ctx, o: { errors?: FieldError[]; values?: Record<string, string>; refused?: string } = {}, status: 200 | 403 | 409 | 422 = 200) => {
    const p = await acc.accessPage(c.var.deps, c.var.viewer!.id, c.req.param('vendorId') ?? '');
    if (!p) return notFound(c);
    return render(
      c,
      { title: 'Support access | NaiView', robots: 'noindex, nofollow', area: 'business' },
      <SupportAccessPage p={p} done={ACCESS_DONE[c.req.query('done') ?? '']} refused={o.refused} errors={o.errors ?? []} values={o.values ?? {}} csrf={csrfToken(c)} />,
      status,
    );
  };

  r.get('/business/support-access', business, async (c) => {
    const mine = await svc.businessesFor(c.var.deps, c.var.viewer!.id);
    if (mine.length === 1) return c.redirect(`/business/support-access/${mine[0]!.vendorId}`, 303);
    if (!mine.length) return c.redirect('/business', 303);
    return render(c, { title: 'Support access | NaiView', robots: 'noindex, nofollow', area: 'business' }, <AccessChooser businesses={mine} />);
  });

  r.get('/business/support-access/:vendorId', business, (c) => accessPage(c));

  r.post('/business/support-access/:vendorId/give', business, async (c) => {
    const b = await c.req.parseBody();
    const values = { case: str(b, 'case', 12), area: str(b, 'area', 12), hours: str(b, 'hours', 3) };
    const errors: FieldError[] = [];
    if (!/^C-\d{6}$/.test(values.case)) errors.push({ field: 'case', message: 'Choose the support case.' });
    if (!ACCESS_AREA_LABEL[values.area]) errors.push({ field: 'area', message: 'Choose what support can see.' });
    const hours = Number(values.hours);
    if (!(ACCESS.hours as readonly number[]).includes(hours)) errors.push({ field: 'hours', message: 'Choose how long.' });
    if (errors.length) return accessPage(c, { errors, values }, 422);
    const done = await acc.giveAccess(c.var.deps, c.var.viewer!.id, c.req.param('vendorId'), { ref: values.case, area: values.area as AccessArea, hours });
    if (done === 'given') return c.redirect(`/business/support-access/${c.req.param('vendorId')}?done=given`, 303);
    if (done === 'not_owner') return accessPage(c, { refused: 'Only an owner can give support access.' }, 403);
    if (done === 'active') return accessPage(c, { refused: 'Access is already on. End it first to change it.' }, 409);
    return accessPage(c, { errors: [{ field: 'case', message: 'That case is closed or isn’t this business’s. Choose another.' }], values }, 422);
  });

  r.post('/business/support-access/:vendorId/end', business, async (c) => {
    const done = await acc.endAccess(c.var.deps, c.var.viewer!.id, c.req.param('vendorId'));
    if (done === 'not_owner') return accessPage(c, { refused: 'Only an owner can end support access.' }, 403);
    return c.redirect(`/business/support-access/${c.req.param('vendorId')}?done=ended`, 303);
  });

  return r;
}
