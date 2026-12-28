/** The business's promises page and the badge it can show on its own website. */
import { num, plural } from '../../platform/text';
import { Alert, Card, Crumbs, CsrfField, RadioList, WorksFor } from '../../views/ui';
import { type ListingRow, MAX_PROMISES } from '../catalog';
import { enoughAnswers, NEEDS, PromiseChip, promiseState } from '../discovery';
import { BADGE, badgeCode, badgePath, claimLine, WIDGET_LAYOUTS, WIDGET_MINS, type WidgetLayout, type WidgetMin, widgetCode } from './domain';
import type { Standing } from './service';

export function PromisesPage(props: { listing: ListingRow; categoryName: string; rows: Standing[]; canEdit: boolean; csrf: string; site: string; now: Date; flash?: { tone: 'ok' | 'warn'; text: string } }) {
  const l = props.listing;
  const made = props.rows.filter((r) => r.promised);
  const full = made.length >= MAX_PROMISES;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Badges', href: `/business/listings/${l.slug}/badges` }, { name: 'Promises' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Say what you do. Let reviewers prove it.</h1>
        <p class="sub">
          Promise up to {MAX_PROMISES} things {l.name} does well. Your page then shows whether reviewers agree. It’s free.
        </p>
      </div>
      {props.flash ? (
        <Alert tone={props.flash.tone} role="status">
          {props.flash.text}
        </Alert>
      ) : null}
      {props.rows.length === 0 ? (
        <Card>
          <p class="p">We haven’t listed what buyers of {props.categoryName} ask for yet. Your page and reviews work as usual.</p>
        </Card>
      ) : (
        <Card>
          <div class="card-head">
            <h2 class="h2">What buyers of {props.categoryName} ask for</h2>
            <span class="strong">
              {made.length} of {MAX_PROMISES} promises made
            </span>
          </div>
          <ul class="job-rows promise-rows">
            {props.rows.map((r) => (
              <li>
                <div class="stack stack-xs job-name">
                  <span class="strong">{r.need.name}</span>
                  <span class="small">{r.rank ? `#${r.rank} of ${plural(r.ranked, 'product')}` : 'Not ranked yet'}</span>
                </div>
                {enoughAnswers(r.answers) ? <WorksFor yes={r.answers.yes} total={r.answers.total} /> : <span class="small">{NEEDS.minAnswers} answers needed before a number shows</span>}
                <span class="job-chip">{r.promised ? <PromiseChip state={promiseState(r.answers)} /> : null}</span>
                {props.canEdit ? (
                  <form method="post" action={`/business/listings/${l.slug}/promises`}>
                    <CsrfField token={props.csrf} />
                    <input type="hidden" name="need" value={r.need.slug} />
                    <button type="submit" class="btn btn-secondary btn-sm" name="action" value={r.promised ? 'withdraw' : 'make'} disabled={!r.promised && full}>
                      {r.promised ? 'Withdraw' : 'Promise this'}
                      <span class="visually-hidden"> ({r.need.name})</span>
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          <p class="small">
            Kept means 8 in 10 reviewers or more say it works, from at least {NEEDS.promiseAnswers} answers. Withdrawing a promise doesn’t remove any answer.
          </p>
        </Card>
      )}
      {made.length ? (
        <Card>
          <div class="stack stack-xs">
            <h2 class="h2">Use it to sell</h2>
            <p class="small">Each badge updates itself. It shows the tick only while the promise is kept; otherwise it is a plain link to your reviews.</p>
          </div>
          <div class="badge-grid">
            {made.map((r) => {
              const id = `code-${r.need.slug}`;
              const kept = promiseState(r.answers) === 'kept';
              return (
                <div class="stack stack-sm">
                  <img src={badgePath(l.slug, r.need.slug)} width={BADGE.width} height={BADGE.height} alt={`Badge: ${r.need.name}`} loading="lazy" />
                  <label class="label" for={id}>
                    Badge code for your website
                  </label>
                  <textarea class="input code" id={id} rows={4} readonly>
                    {badgeCode(props.site, l, r.need.slug)}
                  </textarea>
                  <button type="button" class="btn btn-secondary btn-sm self-start" data-copy={id} hidden>
                    Copy badge code
                  </button>
                  {kept ? (
                    <>
                      <label class="label" for={`line-${r.need.slug}`}>
                        Line for ads and proposals
                      </label>
                      <textarea class="input" id={`line-${r.need.slug}`} rows={3} readonly>
                        {claimLine(l.name, r.need.name, r.answers!, props.now)}
                      </textarea>
                      <button type="button" class="btn btn-secondary btn-sm self-start" data-copy={`line-${r.need.slug}`} hidden>
                        Copy line
                      </button>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p class="small">Keep the source and date in the line. Advertising rules expect a claim to show where it comes from.</p>
        </Card>
      ) : null}
    </div>
  );
}

const FONT = 'Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif';

/**
 * The badge. A kept promise gets the tick and the numbers; anything else is a plain link without a claim. Attributes only,
 * no styles: the site's security policy refuses inline CSS.
 */
export function Badge(props: { product: string; reviews: number; kept: { need: string; yes: number; total: number; month: string } | null }) {
  const k = props.kept;
  const top = k ? 'NaiView · Promise kept' : 'NaiView';
  const name = k ? k.need : props.product;
  const line = k ? `${num(k.yes)} of ${num(k.total)} reviewers · ${k.month}` : props.reviews ? `Read ${plural(props.reviews, 'review')}` : 'Write the first review';
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={BADGE.width} height={BADGE.height} viewBox={`0 0 ${BADGE.width} ${BADGE.height}`} role="img">
      <title>{`${top}: ${name}. ${line}`}</title>
      <rect x="0.5" y="0.5" width={BADGE.width - 1} height={BADGE.height - 1} rx="12" fill="#ffffff" stroke={k ? '#0f5f5c' : '#d0d5dd'} />
      {k ? (
        <>
          <circle cx="36" cy="42" r="20" fill="#0f5f5c" />
          <path d="M27 42.5l6.5 6.5 12-13" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
        </>
      ) : (
        <g transform="translate(16 22) scale(1.25)">
          <rect width="32" height="32" rx="9" fill="#0f5f5c" />
          <path d="M4.5 16C8 10.2 11.8 7.6 16 7.6S24 10.2 27.5 16C24 21.8 20.2 24.4 16 24.4S8 21.8 4.5 16Z" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linejoin="round" />
          <path d="M16 10.2Q16.7 15.3 21.8 16Q16.7 16.7 16 21.8Q15.3 16.7 10.2 16Q15.3 15.3 16 10.2Z" fill="#f6c453" />
        </g>
      )}
      <g font-family={FONT}>
        <text x="68" y="28" font-size="12" font-weight="700" fill="#0b4f4c">
          {top}
        </text>
        <text x="68" y="48" font-size={name.length > 24 ? 12 : 15} font-weight="700" fill="#101828">
          {name.length > 34 ? `${name.slice(0, 33).trimEnd()}…` : name}
        </text>
        <text x="68" y="66" font-size="12" fill="#475467">
          {line}
        </text>
      </g>
    </svg>
  );
}

/** Where a business gets its rating badge (S07, the rating badge layout). */
export function RatingBadgePage(props: { listing: ListingRow; site: string }) {
  const l = props.listing;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Badges', href: `/business/listings/${l.slug}/badges` }, { name: 'Rating badge' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Show your rating on your website</h1>
        <p class="sub">A small image with your NaiView rating that links to your reviews. It’s free, needs no script and sets no cookies, so it won’t slow your site.</p>
      </div>
      <Card>
        <img src={badgePath(l.slug)} width={BADGE.width} height={BADGE.height} alt={`${l.name} rating badge`} loading="lazy" />
        <label class="label" for="code-rating">
          Badge code for your website
        </label>
        <textarea class="input code" id="code-rating" rows={4} readonly>
          {badgeCode(props.site, l)}
        </textarea>
        <button type="button" class="btn btn-secondary btn-sm self-start" data-copy="code-rating" hidden>
          Copy badge code
        </button>
        <p class="small">Paste it into your website’s HTML where the badge should appear. It updates itself within an hour of a new review.</p>
      </Card>
      <Card>
        <h2 class="h2">What it shows</h2>
        <p class="p">Your average from all live reviews and how many there are, the same as your NaiView page. Before your third review it shows only the count, as your page does.</p>
      </Card>
    </div>
  );
}

const STAR = 'M7 0.6l1.9 4 4.4.5-3.3 3 .9 4.3L7 10.2l-3.9 2.2.9-4.3-3.3-3 4.4-.5z';

/** The rating badge: the average and count from all live reviews, never a filtered or rounded-up number. */
export function RatingBadge(props: { product: string; average: number | null; reviews: number }) {
  const a = props.average;
  const name = props.product;
  const line = a !== null ? `${a.toFixed(1)} out of 5 · ${plural(props.reviews, 'review')}` : props.reviews ? `Read ${plural(props.reviews, 'review')}` : 'Write the first review';
  const full = a === null ? 0 : Math.round(a);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={BADGE.width} height={BADGE.height} viewBox={`0 0 ${BADGE.width} ${BADGE.height}`} role="img">
      <title>{`${name} on NaiView: ${line}`}</title>
      <rect x="0.5" y="0.5" width={BADGE.width - 1} height={BADGE.height - 1} rx="12" fill="#ffffff" stroke="#d0d5dd" />
      <g transform="translate(16 22) scale(1.25)">
        <rect width="32" height="32" rx="9" fill="#0f5f5c" />
        <path d="M4.5 16C8 10.2 11.8 7.6 16 7.6S24 10.2 27.5 16C24 21.8 20.2 24.4 16 24.4S8 21.8 4.5 16Z" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linejoin="round" />
        <path d="M16 10.2Q16.7 15.3 21.8 16Q16.7 16.7 16 21.8Q15.3 16.7 10.2 16Q15.3 15.3 16 10.2Z" fill="#f6c453" />
      </g>
      <g font-family={FONT}>
        <text x="68" y="28" font-size={name.length > 24 ? 12 : 14} font-weight="700" fill="#101828">
          {name.length > 34 ? `${name.slice(0, 33).trimEnd()}…` : name}
        </text>
        {a !== null ? (
          <>
            <g transform="translate(68 37)">
              {[0, 1, 2, 3, 4].map((i) => (
                <path d={STAR} transform={`translate(${i * 16} 0)`} fill={i < full ? '#f6c453' : '#e4e7ec'} />
              ))}
            </g>
            <text x="152" y="48" font-size="13" font-weight="700" fill="#101828">
              {a.toFixed(1)}
            </text>
            <text x="68" y="68" font-size="12" fill="#475467">
              {plural(props.reviews, 'review')} on NaiView
            </text>
          </>
        ) : (
          <text x="68" y="50" font-size="12" fill="#475467">
            {line} on NaiView
          </text>
        )}
      </g>
    </svg>
  );
}

/** Where a business gets its reviews widget (S07): pick a layout and which reviews, see it, copy the code. */
export function WidgetPage(props: { listing: ListingRow; site: string; layout: WidgetLayout; min: WidgetMin; listed: boolean }) {
  const l = props.listing;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Reviews widget' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Show your reviews on your website</h1>
        <p class="sub">Your latest NaiView reviews, on your own pages. It’s free, loads after your page, sets no cookies and works on any website builder.</p>
      </div>
      <Card>
        <form method="get" action={`/business/listings/${l.slug}/widget`} class="stack">
          <RadioList id="layout" legend="Layout" options={WIDGET_LAYOUTS.map(([k, t]) => [k, t])} value={props.layout} />
          <RadioList id="min" legend="Which reviews" options={WIDGET_MINS.map(([k, t]) => [k, t])} value={props.min} />
          <div>
            <button type="submit" class="btn btn-secondary">
              Update preview
            </button>
          </div>
        </form>
      </Card>
      <Card label="Preview">
        <h2 class="h2">Preview</h2>
        {props.listed ? (
          <>
            <div data-naiview-product={l.slug} data-layout={props.layout} data-min={props.min} />
            <script async src="/widget/v1.js" />
          </>
        ) : (
          <p class="p">{l.name} isn’t live on NaiView right now, so the widget shows nothing.</p>
        )}
      </Card>
      <Card>
        <label class="label" for="code-widget">
          Widget code for your website
        </label>
        <textarea class="input code" id="code-widget" rows={4} readonly>
          {widgetCode(props.site, l.slug, props.layout, props.min)}
        </textarea>
        <button type="button" class="btn btn-secondary btn-sm self-start" data-copy="code-widget" hidden>
          Copy widget code
        </button>
        <p class="small">Paste it where the reviews should appear. New reviews show within a few minutes.</p>
      </Card>
      <Card>
        <h2 class="h2">What it always shows</h2>
        <p class="p">When you pick only some stars, the widget says so and shows your overall rating from all reviews. That line can’t be turned off. Each review shows its stars, how it was checked, and whether you invited the reviewer.</p>
      </Card>
    </div>
  );
}
