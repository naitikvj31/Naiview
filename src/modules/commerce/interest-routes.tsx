/** Buyer interest (V03): the buyer's yes or no, the pages they look at after a yes, and what a business sees. */
import type { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, dropCookie, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, LinkButton, RadioList } from '../../views/ui';
import { type ListingRow, listingBySlug } from '../catalog';
import { requireViewer } from '../identity';
import { roleFor } from '../vendors';
import { INTEREST } from './domain';
import { askOnce, choiceOf, choose, companiesFor, companyDomain, noteVisit, type Strength } from './interest';

/** Tells votes.js that this person said yes, so nobody else's browser sends anything. The server checks again. */
const HINT = 'nv_interest';
const TONE: Record<Strength, 'ok' | 'teal' | 'neutral'> = { High: 'ok', Medium: 'teal', Low: 'neutral' };

function setHint(c: Ctx, share: boolean) {
  if (share && readCookie(c, HINT) !== '1') putCookie(c, HINT, '1', { httpOnly: false, maxAgeSec: 180 * 86_400 });
  if (!share && readCookie(c, HINT)) dropCookie(c, HINT);
}

function ChoiceForm(props: { company: string; share: boolean; csrf: string }) {
  return (
    <form method="post" action="/account/interest" class="stack stack-sm">
      <CsrfField token={props.csrf} />
      <RadioList
        id="share"
        legend={`Let businesses see that ${props.company} is interested in their product?`}
        hint={`They see “${props.company}” and High, Medium or Low. Never you, how many of you, or when.`}
        options={[
          ['no', 'No, keep it private'],
          ['yes', `Yes, share ${props.company}’s interest`],
        ]}
        value={props.share ? 'yes' : 'no'}
      />
      <div>
        <Button kind="secondary">Save my choice</Button>
      </div>
    </form>
  );
}

/** Asked once, on My requests, of someone with a work email. Showing it records the No it starts with. */
export async function askCard(c: Ctx) {
  const v = c.var.viewer!;
  const company = companyDomain(v.emailDomain);
  const share = await choiceOf(c.var.deps.db, v.id);
  setHint(c, share === true && !!company);
  if (!company || share !== null) return null;
  await askOnce(c.var.deps, v.id);
  return (
    <Card class="stack stack-sm">
      <ChoiceForm company={company} share={false} csrf={csrfToken(c)} />
      <p class="small">
        We ask once. <a href="/account/interest">What it means</a>, and where to change it later.
      </p>
    </Card>
  );
}

function ChoicePage(props: { company: string | null; share: boolean; csrf: string; flash?: string }) {
  const { company } = props;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Account', href: '/account' }, { name: 'Company interest' }]} />
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">Your company’s interest</h1>
        <p class="sub">Off unless you say yes. It never changes ratings, rank or what you see.</p>
      </div>
      <Card class="stack stack-sm">
        {company ? <ChoiceForm company={company} share={props.share} csrf={props.csrf} /> : <p class="p">You sign in with a personal email, so we don’t know your company and there is nothing to share.</p>}
      </Card>
      <Card class="stack stack-sm">
        <h2 class="h2">If you say yes</h2>
        <ul class="list">
          <li>While you’re signed in, we note which products you look at: their page, pricing, comparisons, alternatives, and saves to your shortlist. The day only, never the time.</li>
          <li>
            A business sees a company only after {INTEREST.visits} visits by {INTEREST.people} or more different people from it who all said yes. With two, either one could work out the other.
          </li>
          <li>If you’re the only one from your company here, we never list it. Listing a one-person company would tell the business exactly what you looked at.</li>
          <li>In a very small company, being listed can still suggest that most of you looked. Say no if that matters.</li>
          <li>We go by your work email’s domain, never by your IP address. If your browser sends Global Privacy Control, we note nothing.</li>
          <li>We delete each visit after {INTEREST.days} days, and all of them the moment you say no.</li>
        </ul>
      </Card>
    </div>
  );
}

const STRENGTHS = ['High', 'Medium', 'Low'] as const;

function InterestPage(props: { listing: ListingRow; companies: { company: string; strength: Strength }[]; only: Strength | null; total: number }) {
  const l = props.listing;
  const here = `/business/listings/${l.slug}/interest`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Buyer interest' }]} />
      <div class="stack stack-xs">
        <h1 class="h1">Buyer interest</h1>
        <p class="sub">
          Companies researching {l.name} on NaiView over the last {INTEREST.days} days. Shows companies, not people: only from signed-in buyers who chose to share their company’s interest, and a company only after {INTEREST.visits} or more visits by {INTEREST.people} or more of its people. A person’s name appears only when they book or message you.
        </p>
      </div>
      {props.total ? (
        <div class="row row-between">
          <nav class="tabs" aria-label="Strength">
            {[null, ...STRENGTHS].map((x) => (
              <a href={x ? `${here}?strength=${x}` : here} aria-current={props.only === x ? 'page' : undefined}>
                {x ?? 'All'}
              </a>
            ))}
          </nav>
          <LinkButton href={`${here}.csv`} kind="secondary" size="sm" icon="download">
            Export
          </LinkButton>
        </div>
      ) : null}
      {props.companies.length === 0 ? (
        <Card>
          <p class="p">
            {props.total ? 'No company at this strength.' : `None yet. A company shows here after ${INTEREST.visits} visits by ${INTEREST.people} or more of its people who said yes to sharing.`}
          </p>
        </Card>
      ) : (
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Company</th>
                <th>Interest</th>
              </tr>
            </thead>
            <tbody>
              {props.companies.map((x) => (
                <tr>
                  <td class="strong">{x.company}</td>
                  <td data-label="Interest">
                    <Chip tone={TONE[x.strength]}>{x.strength}</Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Card class="stack stack-sm">
        <h2 class="h2">How to read it</h2>
        <ul class="list">
          <li>A sign is one person looking at your pricing, a comparison, or alternatives to you, or saving you to a shortlist. Each counts once per person.</li>
          <li>
            High is {INTEREST.high} signs or more, Medium {INTEREST.medium} or more, and Low is fewer.
          </li>
          <li>Updated once a day. We don’t show who, how many or when, and we can’t tell you if you ask.</li>
          <li>You learn a name only when a buyer books a demo or sends you a request.</li>
        </ul>
        <div>
          <LinkButton href={`/business/listings/${l.slug}/leads`} kind="secondary">
            See requests
          </LinkButton>
        </div>
      </Card>
    </div>
  );
}

const PAGES_PER_DAY = 500;

export function interestRoutes(r: Hono<AppEnv>) {
  r.get('/account/interest', requireViewer(), async (c) => {
    const v = c.var.viewer!;
    const company = companyDomain(v.emailDomain);
    const share = (await choiceOf(c.var.deps.db, v.id)) === true;
    setHint(c, share && !!company);
    const flash = { yes: 'Saved. You share your company’s interest.', no: 'Saved. You don’t share anything, and we deleted what we had.' }[c.req.query('saved') ?? ''];
    return render(c, { robots: 'noindex, nofollow', title: 'Your company’s interest | NaiView', tab: 'account' }, <ChoicePage company={company} share={share} csrf={csrfToken(c)} flash={flash} />);
  });

  r.post('/account/interest', requireViewer(), async (c) => {
    const v = c.var.viewer!;
    const share = str(await c.req.parseBody(), 'share', 5) === 'yes';
    if (share && !companyDomain(v.emailDomain)) return notFound(c);
    const limit = await hitLimit(c.var.deps.db, `interest-choice:${v.id}`, 20, 86_400, c.var.deps.now());
    // Saying No is never refused.
    if (share && !limit.ok) return tooMany(c, limit.retryAfterSec, 'changes');
    await choose(c.var.deps, v.id, share);
    setHint(c, share);
    return c.redirect(`/account/interest?saved=${share ? 'yes' : 'no'}`, 303);
  });

  // votes.js sends the page someone is on. The answer never says whether anything was kept.
  r.post('/account/interest/seen', requireViewer(), async (c) => {
    const { deps, viewer } = c.var;
    const path = str(await c.req.parseBody(), 'path', 400);
    if (c.req.header('sec-gpc') !== '1' && (await hitLimit(deps.db, `interest:${viewer!.id}`, PAGES_PER_DAY, 86_400, deps.now())).ok) await noteVisit(deps, viewer!, path);
    return c.body(null, 204);
  });

  const team = async (c: Ctx) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    return l && (await roleFor(c.var.deps, c.var.viewer!.id, l)) ? l : null;
  };

  r.get('/business/listings/:slug/interest', requireViewer('business'), async (c) => {
    const l = await team(c);
    if (!l) return notFound(c);
    const all = await companiesFor(c.var.deps, l.id);
    const only = STRENGTHS.find((x) => x === c.req.query('strength')) ?? null;
    const companies = only ? all.filter((x) => x.strength === only) : all;
    return render(c, { robots: 'noindex, nofollow', area: 'business', title: `Buyer interest in ${l.name} | NaiView` }, <InterestPage listing={l} companies={companies} only={only} total={all.length} />);
  });

  r.get('/business/listings/:slug/interest.csv', requireViewer('business'), async (c) => {
    const l = await team(c);
    if (!l) return notFound(c);
    const rows = (await companiesFor(c.var.deps, l.id)).map((x) => `${x.company},${x.strength}`);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${l.slug}-buyer-interest.csv"`);
    return c.body(['Company,Strength', ...rows, ''].join('\r\n'));
  });
}
