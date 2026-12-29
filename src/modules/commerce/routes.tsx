/** Commerce HTTP interface: /go/ (screen B05), a seller's website links (screen C01), and requests to a business (B04). */
import { Hono } from 'hono';
import { actingNow } from '../../platform/acting';
import { bool, str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, ipPrefix, readCookie, readerZone } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatDate, num } from '../../platform/text';
import { notFound, StatusPage, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, LinkButton, SelectField, TextField } from '../../views/ui';
import type { FieldError } from '../../platform/forms';
import { type ListingRow, listingBySlug } from '../catalog';
import { recipientOf, requireViewer } from '../identity';
import { canEditListing, provedDomain, requestPeople, roleIn } from '../vendors';
import { isZone } from '../../platform/zone';
import { type Upload, uploadConversions } from './conversions';
import { CONVERSION, COUNTRIES, fromPage, LINK_ID, PURPOSE_LABEL, validateLink, visitsCsv } from './domain';
import * as svc from './service';
import { LINK_PURPOSES, type LinkPurpose } from './tables';
import { type By, VisitsPage } from './visits-views';
import { bookDemo, freeTimes } from './demos';
import { bookPage, demoRoutes, pickPage } from './demo-routes';
import { readSlot } from './demo-rules';
import { askCard, interestRoutes } from './interest-routes';
import * as leads from './leads';
import { leadPage, leadTeamRoutes } from './lead-team-routes';
import { AlreadyAskedPage, LeadsPage, MyRequestsPage, NoRequestPage, RequestPage } from './lead-views';
import { LEAD_MOVES, type LeadForm } from './domain';

const NOINDEX = { robots: 'noindex, nofollow' as const };
const countryOf = (code: string): string => COUNTRIES.find(([x]) => x === code)?.[1] ?? code;

function noTrack(c: Ctx): boolean {
  return c.req.header('sec-gpc') === '1' || readCookie(c, 'nv_notrack') === '1' || c.req.query('notrack') === '1';
}

function goHeaders(c: Ctx) {
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'private, no-store');
}

export function commerceRoutes() {
  const r = new Hono<AppEnv>();

  // /go?url=… and friends: never an open redirect (section 85).
  r.get('/go', (c) => {
    goHeaders(c);
    return render(
      c,
      { ...NOINDEX, title: 'Link not accepted | NaiView' },
      <StatusPage icon="lock" tone="bad" title="NaiView doesn’t forward web addresses" actions={<LinkButton href="/">Go to the home page</LinkButton>}>
        <p class="sub">Visit website buttons use a saved link id that a business proved it owns. An address typed into a link is never followed, so nobody can use NaiView to send you to a fake site.</p>
      </StatusPage>,
      400,
    );
  });

  r.get('/go/:id', async (c) => {
    goHeaders(c);
    const id = c.req.param('id');
    if (!LINK_ID.test(id)) return notFound(c);
    const deps = c.var.deps;
    const ua = (c.req.header('user-agent') ?? '').slice(0, 400);
    const res = await svc.resolveGo(deps, id, {
      from: fromPage(c.req.query('from')),
      country: (c.req.header('cf-ipcountry') ?? '').toUpperCase().slice(0, 2) || null,
      tracked: !noTrack(c),
      userAgent: ua,
      purposeHeader: c.req.header('purpose') ?? null,
      secPurpose: c.req.header('sec-purpose') ?? null,
      visitorHash: await deps.keys.hash('visitor', `${ipPrefix(clientIp(c))}|${ua}`),
    });
    if (res.kind === 'missing') return notFound(c);
    const l = res.listing;
    if (res.kind === 'proved') return c.redirect(res.url, 302);
    if (res.kind === 'stopped') {
      return render(
        c,
        { ...NOINDEX, title: 'We stopped this link | NaiView' },
        <StatusPage icon="lock" tone="bad" title="We stopped this link" actions={<LinkButton href={`/products/${l.slug}/alternatives`}>See alternatives to {l.name}</LinkButton>}>
          <p class="sub">This link was switched off to keep you safe. You can still read {l.name}’s reviews on NaiView.</p>
        </StatusPage>,
        410,
      );
    }
    if (res.kind === 'paused') {
      c.header('Retry-After', '3600');
      return render(
        c,
        { ...NOINDEX, title: 'Website not answering | NaiView' },
        <StatusPage
          icon="clock"
          tone="warn"
          title={`${l.name}’s website isn’t answering`}
          actions={
            <>
              <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary">
                Read reviews
              </LinkButton>
              <LinkButton href={`/products/${l.slug}/alternatives`}>See alternatives</LinkButton>
            </>
          }
        >
          <p class="sub">We check every link daily, and this one has failed for 3 days. We’ve told {l.companyName}. Try again later.</p>
        </StatusPage>,
        503,
      );
    }
    const host = new URL(res.url).hostname;
    return render(
      c,
      { ...NOINDEX, title: 'Check this website before you go | NaiView', description: 'This website has not been confirmed by its business yet. Check the address before you continue.' },
      <StatusPage
        icon="alert"
        tone="warn"
        title="Check before you go"
        actions={
          <>
            <a class="btn" href={res.url} rel="nofollow noopener noreferrer">
              Continue to {host}
            </a>
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary">
              Back to {l.name}
            </LinkButton>
          </>
        }
      >
        <p class="sub">
          {l.name} hasn’t proved that it owns {host} yet, so NaiView can’t vouch for this address. Make sure it’s the site you expect before you sign in or pay. NaiView adds no tags to this link.
        </p>
      </StatusPage>,
    );
  });

  async function loadEditable(c: Ctx): Promise<{ listing: ListingRow; canEdit: boolean } | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l) return null;
    const role = await roleIn(c, l);
    if (!role) return null;
    // An agency only reads reports here, so it never sees the upload it would be refused.
    return { listing: l, canEdit: canEditListing(role) && !actingNow() };
  }

  async function linksPage(c: Ctx, l: ListingRow, canEdit: boolean, form: { url: string; purpose: string; country: string; campaign: string }, errors: FieldError[], status: 200 | 422 = 200, flash?: string) {
    const deps = c.var.deps;
    const [links, counts, proved] = await Promise.all([svc.linksOf(deps.db, l.id), svc.clickCounts(deps, l.id), provedDomain(deps, l.vendorId)]);
    const csrf = csrfToken(c);
    const site = c.var.deps.config.siteUrl.replace(/^https?:\/\//, '');
    return render(
      c,
      { ...NOINDEX, title: `Website links for ${l.name} | NaiView`, area: 'business' },
      <div class="wrap">
        <div class="stack stack-sm">
          <a href={`/business/listings/${l.slug}`} class="small">
            ← {l.name} dashboard
          </a>
          <h1 class="h1">Website links</h1>
          <p class="sub">
            Every Visit website, Pricing and Free trial button goes through NaiView first, so visits can be counted and checked. Links must be on {proved ?? 'your proved domain'}.
          </p>
        </div>
        {flash ? <Alert tone="ok" role="status">{flash}</Alert> : null}
        <Card>
          <h2 class="h2">Your links</h2>
          {links.length === 0 ? (
            <p class="p">No links yet. Add your website below so buyers can visit it from your listing.</p>
          ) : (
            <div class="tbl-wrap">
              <table class="tbl tbl-cards">
                <thead>
                  <tr>
                    <th>Button</th>
                    <th>Country</th>
                    <th>Address</th>
                    <th>Status</th>
                    <th class="num">Visits (30 days)</th>
                    <th>
                      <span class="visually-hidden">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((k) => {
                    const n = counts.get(k.id) ?? { all: 0, counted: 0 };
                    return (
                      <tr>
                        <td class="strong">{PURPOSE_LABEL[k.purpose]}</td>
                        <td data-label="Country">{countryOf(k.country)}</td>
                        <td data-label="Address">
                          <div>
                            {k.url}
                            <div class="small">
                              <code>{k.id}</code> · {site}/go/{k.id} · added {formatDate(k.createdAt)}
                            </div>
                          </div>
                        </td>
                        <td data-label="Status">
                          <Chip tone={k.status === 'active' ? 'ok' : k.status === 'paused' ? 'warn' : 'neutral'}>{k.status === 'active' ? 'Live' : k.status === 'paused' ? 'Paused' : 'Stopped'}</Chip>
                        </td>
                        <td class="num" data-label="Visits (30 days)">
                          <div>
                            {num(n.counted)}
                            <div class="small">{num(n.all - n.counted)} not counted</div>
                          </div>
                        </td>
                        <td class="num">
                          {canEdit && k.status !== 'stopped' ? (
                            <form method="post" action={`/business/listings/${l.slug}/links/${k.id}/stop`}>
                              <CsrfField token={csrf} />
                              <Button kind="secondary" size="sm" label={`Stop the ${PURPOSE_LABEL[k.purpose]} link${k.country === 'ALL' ? '' : ` for ${countryOf(k.country)}`}`}>
                                Stop
                              </Button>
                            </form>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p class="small">Not counted: crawlers, link previews, prefetches, and a second click from the same device within 30 seconds.</p>
          <div class="row">
            <LinkButton href={`/business/listings/${l.slug}/visits`} kind="secondary" icon="chart">
              Visits report
            </LinkButton>
          </div>
        </Card>
        {canEdit ? (
          <Card>
            <h2 class="h2">Add a link</h2>
            <ErrorSummary errors={errors} />
            <form method="post" action={`/business/listings/${l.slug}/links`} class="stack" novalidate>
              <CsrfField token={csrf} />
              <div class="fields">
                <SelectField id="purpose" label="Button" options={LINK_PURPOSES.map((p) => [p, PURPOSE_LABEL[p as LinkPurpose]] as [string, string])} value={form.purpose} error={errFor(errors, 'purpose')} />
                <SelectField id="country" label="Country" options={COUNTRIES} value={form.country} error={errFor(errors, 'country')} />
              </div>
              <TextField id="url" label="Web address" type="url" hint={`Starts with https:// and is on ${proved ?? 'your proved domain'}. No short links and no utm_ tags: NaiView adds them.`} value={form.url} error={errFor(errors, 'url')} maxlength={2100} placeholder={`https://${proved ?? 'yourcompany.com'}/`} />
              <TextField id="campaign" label="Campaign name" optional hint="2 to 40 lowercase letters, numbers, - or _. Replaces utm_campaign." value={form.campaign} error={errFor(errors, 'campaign')} maxlength={60} />
              <div class="form-actions">
                <Button>Add link</Button>
              </div>
            </form>
          </Card>
        ) : (
          <Alert tone="info">Your role can see links but not change them. Ask an owner, admin or editor.</Alert>
        )}
      </div>,
      status,
    );
  }

  const blank = { url: '', purpose: 'visit_website', country: 'ALL', campaign: '' };

  r.get('/business/listings/:slug/links', requireViewer('business'), async (c) => {
    const found = await loadEditable(c);
    if (!found) return notFound(c);
    const done = c.req.query('done');
    const flash = done === 'added' ? 'Link added. It works on your listing straight away.' : done === 'stopped' ? 'Link stopped. Buttons using it are hidden now.' : undefined;
    return linksPage(c, found.listing, found.canEdit, blank, [], 200, flash);
  });

  /** The zone picked on the page, else the browser's (its cookie), else the visitor's country's, else UTC. */
  function zoneOf(c: Ctx): { zone: string; guessed: boolean } {
    const picked = c.req.query('tz');
    if (isZone(picked)) return { zone: picked, guessed: false };
    return readerZone(c);
  }

  // Screen C02: what the links bring. Every team role can see it.
  async function visitsPage(c: Ctx, found: { listing: ListingRow; canEdit: boolean }, upload?: Upload) {
    const l = found.listing;
    const q = c.req.query('by');
    const by: By = q === 'country' || q === 'device' ? q : 'page';
    const { zone, guessed } = zoneOf(c);
    const [v, links] = await Promise.all([svc.visitsOf(c.var.deps, l.id, zone), svc.linksOf(c.var.deps.db, l.id)]);
    return render(
      c,
      { ...NOINDEX, title: `Visits from NaiView for ${l.name} | NaiView`, area: 'business' },
      <VisitsPage listing={l} v={v} by={by} hasLinks={links.length > 0} picked={c.req.query('tz') === zone} guessed={guessed} canEdit={found.canEdit} upload={upload} csrf={csrfToken(c)} />,
      upload?.kind === 'refused' ? upload.status : 200,
    );
  }

  r.get('/business/listings/:slug/visits', requireViewer('business'), async (c) => {
    const found = await loadEditable(c);
    return found ? visitsPage(c, found) : notFound(c);
  });

  // The page an upload answers with has this address: reloaded or shared, it opens the report.
  r.get('/business/listings/:slug/visits/conversions', (c) => c.redirect(`/business/listings/${c.req.param('slug')}/visits`, 303));

  // The answer lists the rows that weren't added, so it is a page, not a redirect. Sending it again counts nothing twice.
  r.post('/business/listings/:slug/visits/conversions', requireViewer('business'), async (c) => {
    const found = await loadEditable(c);
    if (!found?.canEdit) return notFound(c);
    const { file } = await c.req.parseBody();
    const no = (message: string) => visitsPage(c, found, { kind: 'refused', message, status: 422 });
    if (!(file instanceof File) || !file.size) return no('Choose a CSV file.');
    if (file.size > CONVERSION.fileMaxBytes) return no('The file is over 500 KB. Split it and upload each part.');
    const text = await file.text();
    if (!/\.(csv|txt)$/i.test(file.name) || text.includes('\0')) return no('Choose a CSV file. To use an Excel file, save it as CSV first.');
    return visitsPage(c, found, await uploadConversions(c.var.deps, found.listing, c.var.viewer!.id, text));
  });

  r.get('/business/listings/:slug/visits.csv', requireViewer('business'), async (c) => {
    const found = await loadEditable(c);
    if (!found) return notFound(c);
    const l = found.listing;
    const v = await svc.visitsOf(c.var.deps, l.id, zoneOf(c).zone);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="naiview-visits-${l.slug}-${v.days.at(-1)}.csv"`);
    return c.body(visitsCsv(l.name, v));
  });

  r.post('/business/listings/:slug/links', requireViewer('business'), async (c) => {
    const found = await loadEditable(c);
    if (!found) return notFound(c);
    if (!found.canEdit) return notFound(c);
    const l = found.listing;
    const body = await c.req.parseBody();
    const form = { url: str(body, 'url', 2100), purpose: str(body, 'purpose', 30), country: str(body, 'country', 3), campaign: str(body, 'campaign', 60) };
    const existing = await svc.linksOf(c.var.deps.db, l.id);
    const checked = validateLink(form, {
      companyName: l.companyName,
      provedDomain: await provedDomain(c.var.deps, l.vendorId),
      taken: existing.filter((k) => k.status !== 'stopped').map((k) => ({ purpose: k.purpose, country: k.country })),
    });
    if (!checked.ok) return linksPage(c, l, true, form, checked.errors, 422);
    await svc.createLink(c.var.deps, l, c.var.viewer!.id, checked.value);
    // Post/Redirect/Get, so refreshing the page never adds the link twice.
    return c.redirect(`/business/listings/${l.slug}/links?done=added`, 303);
  });

  r.post('/business/listings/:slug/links/:id/stop', requireViewer('business'), async (c) => {
    const found = await loadEditable(c);
    if (!found || !found.canEdit) return notFound(c);
    const id = c.req.param('id');
    if (!LINK_ID.test(id) || !(await svc.stopLink(c.var.deps, found.listing, c.var.viewer!.id, id))) return notFound(c);
    return c.redirect(`/business/listings/${found.listing.slug}/links?done=stopped`, 303);
  });

  // B04: a buyer asks a business for a demo or a pricing call. Never cached: it is about the person asking.
  const EMPTY_LEAD: LeadForm = { kind: 'demo', company: '', phone: '', message: '', size: '', language: '', consent: false };

  async function requestPage(c: Ctx, l: ListingRow, form: LeadForm, errors: FieldError[], status: 200 | 422 = 200) {
    const v = c.var.viewer!;
    const me = await recipientOf(c.var.deps, v.id);
    return render(
      c,
      { ...NOINDEX, title: `Ask ${l.companyName} for a demo | NaiView` },
      <RequestPage listing={l} times={!!(await freeTimes(c.var.deps, l))?.times.length} you={{ name: v.displayName ?? me?.firstName ?? '', email: me?.email ?? v.emailMasked }} form={form} errors={errors} csrf={csrfToken(c)} />,
      status,
    );
  }

  async function blocked(c: Ctx, l: ListingRow): Promise<Response | null> {
    const why = await leads.canAsk(c.var.deps, c.var.viewer, l);
    if (why !== 'ok') return render(c, { ...NOINDEX, title: `Ask ${l.companyName} for a demo | NaiView` }, <NoRequestPage listing={l} why={why} />);
    const open = await leads.openRequest(c.var.deps, c.var.viewer!.id, l.id);
    if (open) {
      const demo = (await leads.myRequests(c.var.deps, c.var.viewer!.id)).find((x) => x.publicId === open.publicId)?.demo ?? null;
      return render(c, { ...NOINDEX, title: `You already asked ${l.companyName} | NaiView` }, <AlreadyAskedPage listing={l} sentOn={open.createdAt} demo={demo} />);
    }
    return null;
  }

  async function book(c: Ctx, l: ListingRow, form: LeadForm, sentAt: string, tz: string | undefined): Promise<Response> {
    const at = readSlot(sentAt);
    const res = at ? await bookDemo(c.var.deps, c.var.viewer!, l, form, at) : ({ kind: 'taken' } as const);
    if (res.kind === 'ok') return c.redirect(`/account/demos/${res.publicId}?done=booked`, 303);
    if (res.kind === 'too_many') return tooMany(c, res.retryAfterSec, 'requests');
    if (res.kind === 'invalid' || res.kind === 'taken') {
      const free = await freeTimes(c.var.deps, l);
      if (free?.times.length) {
        const errors = res.kind === 'invalid' ? res.errors : [{ field: 'at', message: at ? 'Someone just took that time. Choose another; the rest of the form is as you left it.' : 'Choose a time.' }];
        // A form with other mistakes keeps its time only while it is still free.
        const keep = res.kind === 'invalid' && free.times.some((t) => t.getTime() === at!.getTime()) ? at : null;
        return bookPage(c, l, { at: keep, minutes: free.hours.minutes, times: free.times, form, errors, tz });
      }
      return requestPage(c, l, { ...form, kind: 'demo' }, [{ field: 'kind', message: 'There are no free times left. Send this as a request instead, and they reply by email.' }], 422);
    }
    return (await blocked(c, l)) ?? c.redirect('/account/requests', 303);
  }

  r.get('/products/:slug/demo', requireViewer(), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l) return notFound(c);
    const stop = await blocked(c, l);
    if (stop) return stop;
    const ask = c.req.query('ask') === '1';
    const free = ask ? null : await freeTimes(c.var.deps, l);
    // No demo hours, or nobody to host: the request form, as before. It also stays for anyone who only wants prices.
    if (!free) return requestPage(c, l, { ...EMPTY_LEAD, kind: ask ? 'pricing' : 'demo' }, []);
    const wanted = c.req.query('at');
    const at = readSlot(wanted);
    const slot = free.times.find((t) => t.getTime() === at?.getTime());
    return slot ? bookPage(c, l, { at: slot, minutes: free.hours.minutes, times: [], form: { ...EMPTY_LEAD, kind: 'demo' }, errors: [] }) : pickPage(c, l, free, !!wanted);
  });

  r.post('/products/:slug/demo', requireViewer(), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l) return notFound(c);
    const body = await c.req.parseBody();
    const form: LeadForm = { kind: str(body, 'kind', 20), company: str(body, 'company', 300), phone: str(body, 'phone', 60), message: str(body, 'message', 4000), size: str(body, 'size', 20), language: str(body, 'language', 60), consent: bool(body, 'consent') };
    if ('at' in body) return book(c, l, form, str(body, 'at', 20), str(body, 'tz', 64) || undefined);
    const res = await leads.sendLead(c.var.deps, c.var.viewer!, l, form);
    if (res.kind === 'ok') return c.redirect(`/account/requests?sent=${res.publicId}`, 303);
    if (res.kind === 'invalid') return requestPage(c, l, form, res.errors, 422);
    if (res.kind === 'too_many') return tooMany(c, res.retryAfterSec, 'requests');
    return (await blocked(c, l)) ?? c.redirect('/account/requests', 303);
  });

  r.get('/account/requests', requireViewer(), async (c) => {
    const items = await leads.myRequests(c.var.deps, c.var.viewer!.id);
    const sent = items.find((i) => i.publicId === c.req.query('sent'));
    const flash = sent ? `Request sent. ${sent.business} has it, and we emailed you a copy.` : c.req.query('withdrawn') === '1' ? 'Request withdrawn. The business no longer has your details.' : undefined;
    return render(c, { ...NOINDEX, title: 'My requests | NaiView', tab: 'account' }, <MyRequestsPage items={items} flash={flash} ask={await askCard(c)} csrf={csrfToken(c)} />);
  });

  r.post('/account/requests/:id/withdraw', requireViewer(), async (c) => {
    if (!(await leads.withdrawLead(c.var.deps, c.var.viewer!.id, c.req.param('id')))) return notFound(c);
    return c.redirect('/account/requests?withdrawn=1', 303);
  });

  leadTeamRoutes(r);
  demoRoutes(r);
  interestRoutes(r);

  async function loadLeads(c: Ctx) {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l) return null;
    const access = await leads.leadAccess(c.var.deps, c.var.viewer!.id, l);
    return access ? { l, access } : null;
  }

  r.get('/business/listings/:slug/leads', requireViewer('business'), async (c) => {
    const found = await loadLeads(c);
    if (!found) return notFound(c);
    const { l, access } = found;
    const deps = c.var.deps;
    const [counts, rows, paused, people] = await Promise.all([
      leads.leadCount(deps.db, l.id),
      access === 'count' ? [] : leads.leadsOf(deps, l.id, access === 'mine' ? c.var.viewer!.id : undefined),
      leads.isPaused(deps.db, l.id),
      access === 'all' ? requestPeople(deps, l.vendorId!) : [],
    ]);
    const items = rows.map((r) => ({ ...r, holder: people.find((p) => p.id === r.assignedTo)?.name ?? null }));
    const done = c.req.query('done');
    const flash = done === 'paused' ? 'Requests are off. Your page no longer shows Ask for a demo.' : done === 'resumed' ? 'Requests are on. Your page shows Ask for a demo again.' : undefined;
    return render(
      c,
      { ...NOINDEX, title: `Requests for ${l.name} | NaiView`, area: 'business' },
      <LeadsPage listing={l} access={access} counts={counts} items={items} paused={paused} csrf={csrfToken(c)} flash={flash} />,
    );
  });

  r.post('/business/listings/:slug/leads/pause', requireViewer('business'), async (c) => {
    const found = await loadLeads(c);
    if (!found || found.access !== 'all') return notFound(c);
    const paused = bool(await c.req.parseBody(), 'paused');
    await leads.pauseLeads(c.var.deps, c.var.viewer!.id, found.l.id, paused);
    return c.redirect(`/business/listings/${found.l.slug}/leads?done=${paused ? 'paused' : 'resumed'}`, 303);
  });

  r.get('/business/listings/:slug/leads/:id', requireViewer('business'), async (c) => {
    const found = await loadLeads(c);
    if (!found || found.access === 'count') return notFound(c);
    const flash = { '1': 'Status saved.', who: 'Saved who has it.', plan: 'Saved.', yours: 'It stays with you.' }[c.req.query('saved') ?? ''];
    return leadPage(c, found.l, found.access, c.req.param('id'), { flash });
  });

  r.post('/business/listings/:slug/leads/:id/status', requireViewer('business'), async (c) => {
    const found = await loadLeads(c);
    if (!found || found.access === 'count') return notFound(c);
    const status = str(await c.req.parseBody(), 'status', 20);
    const move = LEAD_MOVES.find((s) => s === status);
    if (!move || !(await leads.setLeadStatus(c.var.deps, c.var.viewer!.id, found.l.id, c.req.param('id'), move, found.access === 'mine' ? c.var.viewer!.id : undefined))) return notFound(c);
    return c.redirect(`/business/listings/${found.l.slug}/leads/${c.req.param('id')}?saved=1`, 303);
  });

  return r;
}
