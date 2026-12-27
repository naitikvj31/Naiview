/** Invites HTTP interface: a business's invite pages (boards 28–30) and the customer's one-time link (31–33). */
import { Hono } from 'hono';
import { bool, type FieldError, str } from '../../platform/forms';
import { type AppEnv, cachePublic, type Ctx, clientIp, EDGE_TAG, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit, limitReached } from '../../platform/store';
import { formatDate, maskEmail } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { Button, CsrfField, LinkButton } from '../../views/ui';
import { isPublicListing, type ListingRow, listingBySlug } from '../catalog';
import { requireViewer, setFlash, signInWithCode } from '../identity';
import { canEditListing, collectionClosedUntil, provedDomain, roleFor } from '../vendors';
import { qrSvg } from '../../platform/qr';
import { currentZone } from '../../platform/zone';
import { asForm, checkEmail, checkMessage, checkWording, cleanFirstName, CODE, fillMessage, INVITE, LINK_ID, type MessageForm, MSG, type PrintLang, starterMessage } from './domain';
import { MessagePage } from './message-views';
import { inviteStop } from './pauses';
import { type Design, PrintKitPage, PrintSheetPage } from './print-views';
import * as svc from './service';
import { isShareCode, shareOpen, shareRoutes, shareStart } from './share-routes';
import { AccountInvitesPage, CheckPage, InvitesPage, LinkPage, LinkState, type LinkStateProps, type OneForm, StopPage } from './views';

const NOINDEX = { robots: 'noindex, nofollow' as const };
const BLANK: OneForm = { firstName: '', email: '', days: String(INVITE.daysMax), consent: false };
const CONFIRM = ['bought', 'everyone', 'permission', 'no_reward'] as const;
const MISS_WINDOW_SEC = 15 * 60;
const TEMPLATE = 'First name,Email\r\nRiya,riya@company.example\r\n';

const FLASH: Record<string, string> = {
  sent: 'Invite sent. It shows in the list below.',
  sentMany: 'Invites sent. They show in the list below.',
  test: 'Test sent to your email. It doesn’t use your plan.',
  resent: 'Invite sent again with a new link. The link in the last email still works too.',
  cancelled: 'Invite cancelled. Its link doesn’t work now.',
};

interface Team {
  listing: ListingRow;
  canEdit: boolean;
  owner: svc.Owner;
}

type Status = 200 | 403 | 404 | 410 | 422 | 429;

const home = <LinkButton href="/">Go to NaiView</LinkButton>;

export function invitesRoutes() {
  const r = new Hono<AppEnv>();

  // ---- The business's side --------------------------------------------------------------------------------

  r.get('/invites-template.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="naiview-invites.csv"');
    c.header('Cache-Control', 'public, max-age=86400');
    return c.body(TEMPLATE);
  });

  /** The listing and the viewer's place on its team. Anyone else gets a 404, so nobody learns what another company sends. */
  async function loadTeam(c: Ctx): Promise<Team | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l?.vendorId) return null;
    const role = await roleFor(c.var.deps, c.var.viewer!.id, l);
    if (!role) return null;
    return { listing: l, canEdit: canEditListing(role), owner: { listing: l, vendorId: l.vendorId, by: c.var.viewer!.id, zone: currentZone() } };
  }

  const base = (l: ListingRow) => `/business/listings/${l.slug}/invites`;

  async function page(c: Ctx, t: Team, o: { form?: OneForm; errors?: FieldError[]; refused?: string; fileError?: string; flash?: string }, status: Status = 200) {
    const deps = c.var.deps;
    const now = deps.now();
    const [links, stats, use, stop] = await Promise.all([
      svc.linksOf(deps, t.listing.id),
      svc.statsOf(deps.db, t.listing.id, now),
      svc.monthUse(deps.db, t.owner.vendorId, now),
      inviteStop(deps.db, t.owner.vendorId, now),
    ]);
    return render(
      c,
      { ...NOINDEX, title: `Invite customers to review ${t.listing.name} | NaiView`, area: 'business' },
      <InvitesPage
        listing={t.listing}
        canEdit={t.canEdit}
        links={links}
        stats={stats}
        use={use}
        stop={stop}
        form={o.form ?? BLANK}
        errors={o.errors ?? []}
        refused={o.refused}
        fileError={o.fileError}
        flash={o.flash}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  function checkPage(c: Ctx, t: Team, check: svc.Check, errors: FieldError[], refused: string | undefined, status: Status) {
    return render(
      c,
      { ...NOINDEX, title: `Check and send invites for ${t.listing.name} | NaiView`, area: 'business' },
      <CheckPage listing={t.listing} check={check} errors={errors} refused={refused} csrf={csrfToken(c)} />,
      status,
    );
  }

  const gone = (c: Ctx, t: Team) => page(c, t, { fileError: MSG.draftGone }, 410);

  r.get('/business/listings/:slug/invites', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t) return notFound(c);
    return page(c, t, { flash: FLASH[c.req.query('done') ?? ''] });
  });

  r.post('/business/listings/:slug/invites', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const form: OneForm = { firstName: str(body, 'first_name', 100), email: str(body, 'email', 320), days: str(body, 'days', 3), consent: bool(body, 'consent') };
    const errors: FieldError[] = [];
    const name = cleanFirstName(form.firstName);
    if (!name.ok) errors.push({ field: 'first_name', message: name.message });
    const email = checkEmail(form.email, { own: await provedDomain(deps, t.owner.vendorId), staff: deps.config.staffDomain });
    if (!email.ok) errors.push({ field: 'email', message: email.message });
    const days = /^\d{1,2}$/.test(form.days) ? Number(form.days) : 0;
    if (days < 1 || days > INVITE.daysMax) errors.push({ field: 'days', message: MSG.days });
    if (!form.consent) errors.push({ field: 'consent', message: MSG.consent });
    if (!name.ok || !email.ok || errors.length) return page(c, t, { form, errors }, 422);
    const res = await svc.inviteOne(deps, t.owner, { row: 0, firstName: name.value, email: email.value }, days);
    if (res.kind === 'refused') return page(c, t, { form, refused: res.message }, 422);
    // Post/Redirect/Get, so refreshing the page never sends the invite twice.
    return c.redirect(`${base(t.listing)}?done=sent`, 303);
  });

  r.post('/business/listings/:slug/invites/test', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const deps = c.var.deps;
    const hit = await hitLimit(deps.db, `invite-test:${c.var.viewer!.id}`, INVITE.testsPerDay, 86_400, deps.now());
    if (!hit.ok) return page(c, t, { refused: MSG.testsDone }, 429);
    if (!(await svc.sendTest(deps, t.owner))) return notFound(c);
    return c.redirect(`${base(t.listing)}?done=test`, 303);
  });

  // ---- The business's own message (K07) ----

  async function messagePage(c: Ctx, t: Team, o: { form?: MessageForm; errors?: FieldError[]; flash?: string; refused?: string }, status: Status = 200) {
    const deps = c.var.deps;
    const saved = await svc.currentMessage(deps.db, t.listing.id);
    const form = o.form ?? (saved ? asForm(saved) : starterMessage(t.listing.companyName));
    const filled = fillMessage(form, { firstName: 'Kabir', product: t.listing.name, business: t.listing.companyName });
    const preview = { ...filled, signOff: form.signOff, link: `${new URL(deps.config.siteUrl).host}/r/k7Qm2xR9vT4bWp8Lz3Nc`, expires: new Date(deps.now().getTime() + INVITE.daysMax * 86_400_000) };
    return render(
      c,
      { ...NOINDEX, title: `Message and reminder for ${t.listing.name} | NaiView`, area: 'business' },
      <MessagePage listing={t.listing} canEdit={t.canEdit} savedAt={saved?.createdAt ?? null} form={form} errors={o.errors ?? []} preview={preview} flash={o.flash} refused={o.refused} csrf={csrfToken(c)} />,
      status,
    );
  }

  r.get('/business/listings/:slug/invites/message', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t) return notFound(c);
    return messagePage(c, t, { flash: c.req.query('done') === 'saved' ? 'Saved. New links use this message from now. Links already sent keep the message they had.' : undefined });
  });

  r.post('/business/listings/:slug/invites/message', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const form: MessageForm = { subject: str(body, 'subject', 200), body: str(body, 'body', 2000), signOff: str(body, 'sign_off', 100), remind: bool(body, 'remind'), remindDays: str(body, 'remind_days', 3) };
    const checked = checkMessage(form);
    if (!checked.ok) return messagePage(c, t, { form, errors: checked.errors }, 422);
    const act = str(body, 'act', 10);
    if (act === 'preview') return messagePage(c, t, { form });
    if (act === 'test') {
      const hit = await hitLimit(deps.db, `invite-test:${c.var.viewer!.id}`, INVITE.testsPerDay, 86_400, deps.now());
      if (!hit.ok) return messagePage(c, t, { form, refused: MSG.testsDone }, 429);
      if (!(await svc.sendTest(deps, t.owner, checked.value))) return notFound(c);
      return messagePage(c, t, { form, flash: 'Test sent to your email, with the words above. Its link shows what customers see but can’t start a review.' });
    }
    await svc.saveMessage(deps, t.owner, checked.value);
    return c.redirect(`${base(t.listing)}/message?done=saved`, 303);
  });

  r.post('/business/listings/:slug/invites/check', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const file = body.file;
    const bad = (message: string) => page(c, t, { fileError: message }, 422);
    if (!(file instanceof File) || file.size === 0) return bad(MSG.fileEmpty);
    if (file.size > INVITE.fileMaxBytes) return bad(MSG.fileBig);
    if (!/\.(csv|txt)$/i.test(file.name) && !/^(text\/(csv|plain)|application\/vnd\.ms-excel)$/.test(file.type)) return bad(MSG.fileType);
    const text = await file.text();
    // An Excel file renamed to .csv: binary, never text.
    if (text.includes('\0')) return bad(MSG.fileType);
    const res = await svc.checkFile(deps, t.owner, file.name, text, await provedDomain(deps, t.owner.vendorId));
    if (res.kind === 'bad') return bad(res.message);
    return c.redirect(`${base(t.listing)}/check/${res.id}`, 303);
  });

  r.get('/business/listings/:slug/invites/check/:id', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const id = c.req.param('id');
    const check = LINK_ID.test(id) ? await svc.draftCheck(c.var.deps, t.owner, id) : null;
    return check ? checkPage(c, t, check, [], undefined, 200) : gone(c, t);
  });

  r.post('/business/listings/:slug/invites/check/:id/send', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const deps = c.var.deps;
    const id = c.req.param('id');
    if (!LINK_ID.test(id)) return gone(c, t);
    const body = await c.req.parseBody();
    const errors = CONFIRM.filter((k) => !bool(body, k)).map((field) => ({ field, message: MSG.confirm[field] }));
    if (errors.length) {
      const check = await svc.draftCheck(deps, t.owner, id);
      return check ? checkPage(c, t, check, errors, undefined, 422) : gone(c, t);
    }
    const res = await svc.sendDraft(deps, t.owner, id);
    if (res.kind === 'gone') return gone(c, t);
    if (res.kind === 'refused') {
      const check = await svc.draftCheck(deps, t.owner, id);
      return check ? checkPage(c, t, check, [], res.message, 422) : page(c, t, { refused: res.message }, 422);
    }
    return c.redirect(`${base(t.listing)}?done=${res.count === 1 ? 'sent' : 'sentMany'}`, 303);
  });

  r.post('/business/listings/:slug/invites/:id/resend', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const id = c.req.param('id');
    const res = LINK_ID.test(id) ? await svc.resend(c.var.deps, t.owner, id) : null;
    if (!res) return notFound(c);
    if (res.kind === 'refused') return page(c, t, { refused: res.message }, 422);
    return c.redirect(`${base(t.listing)}?done=resent`, 303);
  });

  r.post('/business/listings/:slug/invites/:id/cancel', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const id = c.req.param('id');
    if (!LINK_ID.test(id) || !(await svc.cancel(c.var.deps, t.owner, id))) return notFound(c);
    return c.redirect(`${base(t.listing)}?done=cancelled`, 303);
  });

  shareRoutes(r, loadTeam);

  // ---- The customer's side --------------------------------------------------------------------------------

  /**
   * The link for the code in the path. Wrong codes are counted per network; past the limit every check pauses,
   * right codes too, so guessing gains nothing.
   */
  async function lookup(c: Ctx): Promise<svc.Opened | 'paused' | null> {
    const deps = c.var.deps;
    const now = deps.now();
    const key = `invite-miss:${await deps.keys.hash('ip', ipPrefix(clientIp(c)))}`;
    if (await limitReached(deps.db, key, INVITE.missesPer15Min, MISS_WINDOW_SEC, now)) return 'paused';
    const code = c.req.param('code') ?? '';
    const found = CODE.test(code) ? await svc.byCode(deps, code) : null;
    if (!found) await hitLimit(deps.db, key, INVITE.missesPer15Min, MISS_WINDOW_SEC, now);
    return found;
  }

  const meta = (title: string) => ({ ...NOINDEX, title: `${title} | NaiView` });

  function state(c: Ctx, title: string, view: Omit<LinkStateProps, 'title'>, status: Status) {
    return render(c, meta(title), <LinkState title={title} {...view} />, status);
  }

  /** Why a link can't be used, and where to go instead. */
  function showState(c: Ctx, o: svc.Opened | 'paused' | null) {
    if (o === 'paused') return state(c, 'Link checks are paused', { icon: 'clock', tone: 'warn', text: 'Too many wrong links came from your network. Try again in 15 minutes.', actions: home }, 429);
    if (!o) {
      return state(
        c,
        'We can’t find this link',
        { icon: 'search', tone: 'warn', text: `Check that you copied the whole link. After ${INVITE.missesPer15Min} wrong links from one network, we pause link checks for up to 15 minutes.`, actions: home },
        404,
      );
    }
    const { link, listing: l } = o;
    const review = (
      <LinkButton href={`/products/${l.slug}/write`} kind="secondary">
        Review {l.name}
      </LinkButton>
    );
    if (o.state === 'used') {
      const on = formatDate(link.usedAt ?? link.closedAt ?? link.createdAt);
      const mine = (
        <LinkButton href="/account/reviews" kind="secondary">
          See your reviews
        </LinkButton>
      );
      return state(c, 'This link has been used', { icon: 'check', tone: 'teal', text: `A review was written with it on ${on}. Each link works once.`, actions: mine }, 410);
    }
    if (o.state === 'ended') {
      return state(c, `This link ended on ${formatDate(link.expiresAt)}`, { icon: 'clock', tone: 'warn', text: `You can still review ${l.name} from its page, or ask ${l.companyName} for a new link.`, actions: review }, 410);
    }
    if (o.state === 'closed') return state(c, 'This link doesn’t work now', { icon: 'clock', tone: 'warn', text: `You can still review ${l.name} from its page.`, actions: review }, 410);
    const title = link.cancelledBy === 'business' ? `${l.companyName} cancelled this link` : 'This link was cancelled';
    return state(c, title, { icon: 'x', tone: 'warn', text: `You can still review ${l.name} from its page.`, actions: review }, 410);
  }

  function linkPage(c: Ctx, o: svc.Opened, error?: string, status: Status = 200) {
    return render(
      c,
      meta(`Review ${o.listing.name}`),
      <LinkPage
        listing={o.listing}
        masked={maskEmail(o.email)}
        expires={o.link.expiresAt}
        test={o.link.test}
        signedIn={!!c.var.viewer}
        code={c.req.param('code') ?? ''}
        error={error}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  // ---- Print kit (screen L03) ----------------------------------------------------------------------------

  /** The short link printed on paper: it opens the listing's review form, for anyone, any number of times. */
  const printLink = (c: Ctx, l: ListingRow) => ({ url: `${c.var.deps.config.siteUrl}/w/${l.slug}`, short: `${c.var.deps.config.siteUrl.replace(/^https?:\/\//, '')}/w/${l.slug}` });
  const langOf = (c: Ctx): PrintLang => (c.req.query('lang') === 'hi' ? 'hi' : 'en');
  const qrOf = (c: Ctx, l: ListingRow) => qrSvg(printLink(c, l).url, `QR code for ${printLink(c, l).short}: review ${l.name} on NaiView`)!;

  r.get('/business/listings/:slug/print', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t) return notFound(c);
    const l = t.listing;
    const copy = c.req.query('copy');
    const wording = copy === undefined ? null : copy.slice(0, 300);
    return render(
      c,
      { ...NOINDEX, title: `Print kit for ${l.name} | NaiView`, area: 'business' },
      <PrintKitPage listing={l} lang={langOf(c)} short={printLink(c, l).short} qr={qrOf(c, l)} wording={wording} problems={wording === null ? [] : checkWording(wording)} />,
    );
  });

  r.get('/business/listings/:slug/print/:design{insert|standee}', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t) return notFound(c);
    const l = t.listing;
    const design = c.req.param('design') as Design;
    return render(
      c,
      { ...NOINDEX, title: `${design === 'insert' ? 'Packaging inserts' : 'Counter standee'} for ${l.name} | NaiView`, area: 'business' },
      <PrintSheetPage listing={l} design={design} lang={langOf(c)} short={printLink(c, l).short} qr={qrOf(c, l)} />,
    );
  });

  r.get('/business/listings/:slug/qr.svg', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t) return notFound(c);
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="naiview-review-qr-${t.listing.slug}.svg"`);
    return c.body(qrOf(c, t.listing));
  });

  // Printed links last for years, so a listing that stops taking reviews sends people to its page instead.
  r.get('/w/:slug', async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l || !isPublicListing(l)) return notFound(c);
    c.header('X-Robots-Tag', 'noindex');
    cachePublic(c, 300, [EDGE_TAG.listing(l.id)]);
    // Closed collection (G17): the code still finds the page, but not the review form.
    const closed = l.vendorId ? await collectionClosedUntil(c.var.deps.db, l.vendorId, c.var.deps.now()) : null;
    return c.redirect((l.state === 'claimed' || l.state === 'unclaimed') && !closed ? `/products/${l.slug}/write` : `/products/${l.slug}/reviews`, 302);
  });

  // Opening the link changes nothing: mail scanners open links too. Start does the work.
  r.get('/r/:code', async (c) => {
    if (isShareCode(c.req.param('code'))) return shareOpen(c, c.req.param('code'));
    const o = await lookup(c);
    return o !== 'paused' && o?.state === 'open' ? linkPage(c, o) : showState(c, o);
  });

  r.post('/r/:code/start', async (c) => {
    if (isShareCode(c.req.param('code'))) return shareStart(c, c.req.param('code'));
    const o = await lookup(c);
    if (o === 'paused' || o?.state !== 'open') return showState(c, o);
    if (o.link.test) return c.redirect(`/r/${c.req.param('code')}`, 303);
    if (c.var.viewer) return c.redirect(`/r/continue/${o.link.id}`, 303);
    // Not signed in: a code goes to the invited email. Whoever holds the link still has to read that inbox.
    const res = await signInWithCode(c, o.email, `/r/continue/${o.link.id}`);
    return typeof res === 'string' ? linkPage(c, o, res, 429) : res;
  });

  r.get('/r/continue/:id', requireViewer(), async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    const o = LINK_ID.test(id) ? await svc.byId(deps, id) : null;
    if (!o || o.link.test) return notFound(c);
    if (o.state !== 'open') return showState(c, o);
    const v = c.var.viewer!;
    if (!(await svc.isFor(deps, o.link, v.id))) {
      const actions = (
        <>
          <form method="post" action="/signout">
            <CsrfField token={csrfToken(c)} />
            <Button kind="secondary">Sign out</Button>
          </form>
          <LinkButton href={`/products/${o.listing.slug}/write`} kind="secondary">
            Review as myself
          </LinkButton>
        </>
      );
      const text = `You’re signed in as ${v.emailMasked}, but this link is for ${maskEmail(o.email)}. Sign out and use that email, or review ${o.listing.name} as yourself.`;
      return state(c, 'This link was sent to someone else', { icon: 'user', tone: 'warn', text, actions }, 403);
    }
    await svc.markOpened(deps, o.link.id);
    return c.redirect(`/products/${o.listing.slug}/write?invite=${o.link.id}`, 303);
  });

  r.post('/r/:code/not-mine', async (c) => {
    const o = await lookup(c);
    if (o === 'paused' || o?.state !== 'open') return showState(c, o);
    if (o.link.test) return c.redirect(`/r/${c.req.param('code')}`, 303);
    await svc.disown(c.var.deps, o.link.id);
    const text = `Thanks for telling us. Nobody can use this link now, and ${o.listing.companyName} sees it as cancelled.`;
    return state(c, 'Link cancelled', { icon: 'check', tone: 'teal', text, actions: home }, 200);
  });

  // ---- Stopping invites -----------------------------------------------------------------------------------

  r.get('/invites/stop/:token', async (c) => {
    const token = c.req.param('token');
    if (!(await svc.readStop(c.var.deps, token))) return notFound(c);
    return render(c, meta('Stop review invites'), <StopPage token={token} done={false} />);
  });

  // Mail providers POST here for one-click unsubscribe (RFC 8058), so there is no CSRF token: the signed token is the key.
  r.post('/invites/stop/:token', async (c) => {
    const token = c.req.param('token');
    const emailHash = await svc.readStop(c.var.deps, token);
    if (!emailHash) return notFound(c);
    await svc.stopInvites(c.var.deps, emailHash);
    return render(c, meta('Review invites stopped'), <StopPage token={token} done />);
  });


  // ---- Review invites in your account ---------------------------------------------------------------------

  // "Not a customer" from My reviews (R01): only the person the invite was sent to can cancel it here.
  r.post('/account/invites/:id/not-mine', requireViewer(), async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    const o = LINK_ID.test(id) ? await svc.byId(deps, id) : null;
    if (!o || o.link.test || !(await svc.isFor(deps, o.link, c.var.viewer!.id))) return notFound(c);
    if (o.state === 'open') await svc.disown(deps, o.link.id);
    setFlash(c, 'invite_declined');
    return c.redirect('/account/reviews', 303);
  });

  r.get('/account/invites', requireViewer(), async (c) => {
    const stopped = await svc.stoppedOn(c.var.deps, c.var.viewer!.id);
    return render(c, meta(stopped ? 'Review invites are off' : 'Review invites are on'), <AccountInvitesPage stoppedOn={stopped} csrf={csrfToken(c)} />);
  });

  r.post('/account/invites', requireViewer(), async (c) => {
    const body = await c.req.parseBody();
    const want = str(body, 'invites');
    if (want === 'on' || want === 'off') await svc.setInvites(c.var.deps, c.var.viewer!.id, want === 'on');
    return c.redirect('/account/invites', 303);
  });

  return r;
}
