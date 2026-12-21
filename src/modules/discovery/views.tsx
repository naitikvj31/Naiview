/** Buyer screens: B01 home, categories, B02 category, B03 product, B08 alternatives, B14 compare, search. */
import type { Child } from 'hono/jsx';
import { formatDate, formatUsd, plural } from '../../platform/text';
import { Alert, Bar, Card, Chip, Crumbs, Icon, iconName, KeyValue, LinkButton, LogoTile, RatingLine, SelectField, Stars } from '../../views/ui';
import type { CategoryRow, ListingRow, PricingPlan } from '../catalog';
import { PARTS, REPLY_RATE, type ReplyRow, ReviewCard, type ReviewRow } from '../reviews';
import { avg, comparePath, pct } from './domain';
import type { Place, Ranked, StatsRow } from './service';

export type LinkMap = Map<string, string>;

function VisitButton(props: { linkId: string | undefined; from: string; size?: 'sm' | 'md' | 'lg'; block?: boolean; label?: string }) {
  if (!props.linkId) return null;
  return (
    <LinkButton href={`/go/${props.linkId}?from=${props.from}`} rel="nofollow noopener" size={props.size} block={props.block} iconRight="external">
      {props.label ?? 'Visit website'}
    </LinkButton>
  );
}

function cityOf(l: ListingRow): string | null {
  return l.attributes.city ?? l.attributes.headOffice?.split(',')[0] ?? null;
}

export function priceFrom(plans: PricingPlan[] | undefined): string | null {
  const paid = (plans ?? []).filter((p) => p.priceCents !== null && p.priceCents > 0).sort((a, b) => a.priceCents! - b.priceCents!);
  if (paid[0]) return `From ${formatUsd(paid[0].priceCents!)} ${paid[0].unit}`;
  if ((plans ?? []).some((p) => p.priceCents === 0)) return 'Free plan available';
  return null;
}

/**
 * Listing card. "tile" is the compact home-page card (B01); "row" is the ranked card on
 * category and alternatives pages (B02, B08) with a rank, compare box and Visit website first.
 */
function ListingCard(props: { item: Ranked; rank?: number; link?: string; from: string; compare?: boolean; categoryName?: string; variant?: 'tile' | 'row' }) {
  const { listing: l, avg: a, count } = props.item;
  const tile = props.variant === 'tile';
  const meta = [tile ? (props.categoryName ?? l.companyName) : l.companyName, cityOf(l)].filter(Boolean).join(' · ');
  return (
    <Card class={tile ? 'lcard lcard-tile' : 'lcard'}>
      <div class="lcard-head">
        {props.rank ? <span class="rank">#{props.rank}</span> : null}
        <LogoTile name={l.name} color={l.logoColor} />
        <div class="stack-xs stack grow">
          <a class="lcard-name" href={`/products/${l.slug}/reviews`}>
            {l.name}
          </a>
          <span class="lcard-meta">{meta}</span>
          {tile ? null : <RatingLine avg={a} count={count} size={15} />}
        </div>
      </div>
      {tile ? <RatingLine avg={a} count={count} size={15} /> : null}
      <p class="p lcard-tag">{l.tagline}</p>
      {l.state === 'claimed' ? (
        <div class="chips">
          <Chip tone="ok" icon="shield">
            Verified business
          </Chip>
        </div>
      ) : null}
      <div class="lcard-actions">
        {tile ? (
          <>
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm">
              View
            </LinkButton>
            {props.link ? (
              <a class="btn btn-ghost btn-sm" href={`/go/${props.link}?from=${props.from}`} rel="nofollow noopener">
                Visit website
                <Icon name="external" size={17} />
              </a>
            ) : null}
          </>
        ) : (
          <>
            <VisitButton linkId={props.link} from={props.from} size="sm" />
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm">
              View reviews
            </LinkButton>
          </>
        )}
        {props.compare ? (
          <label class="compare-check">
            <input type="checkbox" name="p" value={l.slug} data-name={l.name} form="compare-form" />
            Compare
          </label>
        ) : null}
      </div>
    </Card>
  );
}

/** Even rows of category cards: up to 5 a row, never one card alone on a row. */
function catColumns(n: number): number {
  if (n <= 5) return Math.max(n, 1);
  return Math.min(5, Math.ceil(n / Math.ceil(n / 5)));
}

export function HomePage(props: { categories: CategoryRow[]; top: Ranked[]; links: LinkMap; totals: { reviews: number; listings: number }; catNames: Map<string, string> }) {
  return (
    <div class="wrap">
      <section class="hero">
        <div class="hero-main">
          <span class="chip chip-teal">
            <Icon name="shield" size={14} />
            Every review checked before it goes live
          </span>
          <h1 class="h1-hero">Choose software and services on proof, not ads</h1>
          <p class="lead">Real customers write the reviews, and a person checks each one before it goes live. Compare, shortlist and decide in one place. Always free for buyers.</p>
          <form method="get" action="/search" class="big-search" role="search">
            <label class="box">
              <Icon name="search" />
              <span class="visually-hidden">What do you need?</span>
              <input type="search" name="q" placeholder="What do you need? Try: CRM for a real-estate team" maxlength={100} />
            </label>
            <button type="submit" class="btn btn-lg">
              Search
            </button>
          </form>
          <div class="chips">
            {props.categories.slice(0, 7).map((c) => (
              <a class="pill" href={`/categories/${c.slug}`}>
                {c.name}
              </a>
            ))}
          </div>
        </div>
        <div class="hero-side">
          <Card>
            <span class="chip chip-neutral">What happens to every review</span>
            <ul class="checklist">
              <li>
                <Icon name="check" /> The writer signs in with a confirmed email
              </li>
              <li>
                <Icon name="check" /> A label shows how much we could confirm
              </li>
              <li>
                <Icon name="check" /> We screen it for fakes, then a person reads it
              </li>
              <li>
                <Icon name="check" /> If we don’t publish it, the writer is told why
              </li>
            </ul>
            <Alert tone="teal">Businesses can reply to reviews and report rule breaks. They can never pay to hide or remove an honest review.</Alert>
          </Card>
        </div>
      </section>

      <section class="stack" aria-labelledby="browse">
        <h2 class="h2-lg" id="browse">
          Browse by category
        </h2>
        <div class={`cat-grid cols-${catColumns(props.categories.length)}`}>
          {props.categories.map((c) => (
            <a class="cat-card" href={`/categories/${c.slug}`}>
              <span class="cat-ic">
                <Icon name={iconName(c.icon)} size={20} />
              </span>
              {c.name}
            </a>
          ))}
        </div>
      </section>

      {props.top.length ? (
        <section class="stack" aria-labelledby="top">
          <div class="row row-between">
            <h2 class="h2-lg" id="top">
              Top rated by reviewers
            </h2>
            <a href="/categories">See all categories</a>
          </div>
          <div class="tile-grid">
            {props.top.map((t) => (
              <ListingCard item={t} variant="tile" link={props.links.get(t.listing.id)} from="listing" categoryName={props.catNames.get(t.listing.primaryCategoryId)} />
            ))}
          </div>
        </section>
      ) : null}

      <section class="stack" aria-labelledby="how">
        <h2 class="h2-lg" id="how">
          How NaiView works
        </h2>
        <div class="steps-3">
          {[
            ['Search or browse', 'Find products by category, need or name. Rankings come only from reviews: money never changes the order.'],
            ['Compare on proof', 'See ratings by company size, what reviewers like and dislike, and where each review came from.'],
            ['Decide and share back', 'Visit the website, then come back and review what you chose, so the next buyer decides faster.'],
          ].map(([t, d], i) => (
            <Card>
              <span class="step-num">{i + 1}</span>
              <h3 class="h3">{t}</h3>
              <p class="p">{d}</p>
            </Card>
          ))}
        </div>
        <p class="small">
          {plural(props.totals.reviews, 'published review')} across {plural(props.totals.listings, 'product')} so far.
        </p>
      </section>
    </div>
  );
}

export function CategoriesPage(props: { categories: { c: CategoryRow; n: number }[] }) {
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Categories' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">All categories</h1>
        <p class="sub">Software and services reviewed by Indian businesses. Pick a category to see products ranked by reviews.</p>
      </div>
      <div class="cards cards-cat">
        {props.categories.map(({ c, n }) => (
          <a class="cat-card" href={`/categories/${c.slug}`}>
            <span class="cat-ic">
              <Icon name={iconName(c.icon)} size={20} />
            </span>
            <span class="stack-xs stack">
              {c.name}
              <span class="small">{plural(n, 'product')}</span>
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}

/** Previous and Next with the page number between them. Nothing when there is one page. */
function Pager(props: { label: string; page: number; pages: number; href: (page: number) => string }) {
  if (props.pages < 2) return null;
  return (
    <nav class="pager" aria-label={props.label}>
      {props.page > 1 ? (
        <a class="btn btn-secondary btn-sm" href={props.href(props.page - 1)} rel="prev">
          Previous
        </a>
      ) : null}
      <span class="small">
        Page {props.page} of {props.pages}
      </span>
      {props.page < props.pages ? (
        <a class="btn btn-secondary btn-sm" href={props.href(props.page + 1)} rel="next">
          Next
        </a>
      ) : null}
    </nav>
  );
}

export interface CategoryFilters {
  sort: 'best' | 'reviews' | 'rating';
  min: 0 | 3 | 4;
  free: boolean;
}

export function CategoryPage(props: {
  category: CategoryRow;
  items: Ranked[];
  /** How many came on earlier pages, so rank numbers carry on. */
  from: number;
  page: number;
  pages: number;
  total: number;
  reviews: number;
  links: LinkMap;
  filters: CategoryFilters;
  updated: Date;
}) {
  const c = props.category;
  const f = props.filters;
  const href = (page: number) => {
    const p = new URLSearchParams();
    if (f.sort !== 'best') p.set('sort', f.sort);
    if (f.min) p.set('min', String(f.min));
    if (f.free) p.set('free', '1');
    if (page > 1) p.set('page', String(page));
    return p.size ? `/categories/${c.slug}?${p}` : `/categories/${c.slug}`;
  };
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Categories', href: '/categories' }, { name: c.name }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Best {c.listName} in India</h1>
        <p class="sub">
          Ranked by reviews, weighted for recency and proof of use. Updated {formatDate(props.updated)}. Payments never change this order.
        </p>
      </div>
      {c.description ? <p class="p">{c.description}</p> : null}
      <div class="list-head">
        <p class="muted">
          {plural(props.total, 'product')} · {plural(props.reviews, 'review')}
        </p>
        <form method="get" class="sortbox">
          <SelectField
            id="sort"
            label="Sort by"
            autosubmit
            value={f.sort}
            placeholder="Best match"
            options={[
              ['reviews', 'Most reviews'],
              ['rating', 'Highest rated'],
            ]}
          />
          {f.min ? <input type="hidden" name="min" value={String(f.min)} /> : null}
          {f.free ? <input type="hidden" name="free" value="1" /> : null}
          <button type="submit" class="btn btn-secondary btn-sm" data-js-hide>
            Apply
          </button>
        </form>
      </div>
      <div class="two-col side-260">
        <div class="main">
          <form id="compare-form" method="get" action="/compare"></form>
          {props.items.length === 0 ? (
            <Card>
              <p class="p">No products match these filters. Clear a filter to see more.</p>
            </Card>
          ) : (
            props.items.map((it, i) => <ListingCard item={it} rank={f.sort === 'best' ? props.from + i + 1 : undefined} link={props.links.get(it.listing.id)} from="category" compare />)
          )}
          <Pager label="Product pages" page={props.page} pages={props.pages} href={href} />
          <div class="compare-bar" id="compare-bar" hidden>
            <span id="compare-text">Select 2 to 4 products to compare</span>
            <button type="submit" class="btn" form="compare-form" id="compare-go">
              Compare now
            </button>
          </div>
          <noscript>
            <button type="submit" class="btn btn-secondary" form="compare-form">
              Compare selected
            </button>
          </noscript>
        </div>
        <aside class="side">
          <Card label="Filters">
            <h2 class="h2">Filters</h2>
            <form method="get" class="filters">
              {f.sort !== 'best' ? <input type="hidden" name="sort" value={f.sort} /> : null}
              <fieldset>
                <legend class="h3">Rating</legend>
                <label class="check">
                  <input type="radio" name="min" value="4" checked={f.min === 4} /> 4 stars and up
                </label>
                <label class="check">
                  <input type="radio" name="min" value="3" checked={f.min === 3} /> 3 stars and up
                </label>
                <label class="check">
                  <input type="radio" name="min" value="0" checked={f.min === 0} /> Any rating
                </label>
              </fieldset>
              <fieldset>
                <legend class="h3">Price</legend>
                <label class="check">
                  <input type="checkbox" name="free" value="1" checked={f.free} /> Free plan available
                </label>
              </fieldset>
              <div class="row">
                <button type="submit" class="btn btn-sm">
                  Apply filters
                </button>
                <a href={`/categories/${c.slug}`} class="btn btn-ghost btn-sm">
                  Clear all
                </a>
              </div>
            </form>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function RatingsCard(props: { stats: StatsRow | undefined; name: string }) {
  const s = props.stats;
  const count = s?.reviewCount ?? 0;
  if (!s || count < 3) {
    return (
      <Card id="ratings">
        <h2 class="h2">Ratings</h2>
        <p class="p">
          {count === 0 ? `${props.name} has no published reviews yet.` : `${props.name} has ${plural(count, 'published review')}.`} A rating shows once there are 3 reviews, so one
          opinion can’t decide it.
        </p>
      </Card>
    );
  }
  const a = avg(s.ratingSum, count)!;
  return (
    <Card id="ratings">
      <h2 class="h2">Ratings</h2>
      <div class="ratings">
        <div class="ratings-big">
          <span class="num">{a.toFixed(1)}</span>
          <Stars rating={a} size={18} />
          <span class="small">From {plural(count, 'review')}</span>
        </div>
        <div class="ratings-bars" aria-label="Star counts">
          {[5, 4, 3, 2, 1].map((n) => {
            const k = s.starCounts[n - 1] ?? 0;
            return (
              <div class="r">
                <span>{n} stars</span>
                <Bar pct={pct(k, count)} />
                <span class="tnum">{pct(k, count)}%</span>
              </div>
            );
          })}
        </div>
        <div class="ratings-parts">
          <KeyValue
            rows={[
              ...PARTS.map(([k, label]): [string, Child] => {
                const p = s.parts[k];
                return [label, p && p.count ? (p.sum / p.count).toFixed(1) : '—'];
              }),
              ['Would recommend (9 or 10)', `${pct(s.promoters, count)}%`],
            ]}
          />
        </div>
      </div>
    </Card>
  );
}

function SourcesCard(props: { stats: StatsRow | undefined }) {
  const s = props.stats;
  const count = s?.reviewCount ?? 0;
  const rows: [string, string][] = [
    ['organic', 'Organic'],
    ['invited', 'Invited'],
    ['incentivized', 'Incentivized'],
  ];
  return (
    <Card>
      <h2 class="h2">How this rating is made</h2>
      <p class="small">Organic: the writer came on their own. Invited: the business asked them to write. Incentivized: NaiView thanked them with a small reward, whatever stars they gave.</p>
      {rows.map(([k, label]) => {
        const src = s?.sources[k];
        const n = src?.count ?? 0;
        return (
          <div class="source-row">
            <span>{label}</span>
            <Bar pct={pct(n, count)} tone="teal" />
            <span class="tnum">
              {n} {n >= 3 && src ? `· ${(src.sum / n).toFixed(1)}★` : ''}
            </span>
          </div>
        );
      })}
      <KeyValue rows={[['Reviews with proof of use', `${pct(s?.verifiedCount ?? 0, count)}%`]]} />
      <a href="/trust/how-we-check">How we check reviews</a>
    </Card>
  );
}

export interface ReviewFilters {
  sort: 'recent' | 'helpful' | 'highest' | 'lowest';
  source: '' | 'organic' | 'invited' | 'incentivized';
  rating: number;
  page: number;
}

export function ProductPage(props: {
  listing: ListingRow;
  category: CategoryRow;
  stats: StatsRow | undefined;
  reviews: ReviewRow[];
  replies: Map<string, ReplyRow>;
  /** Percent of reviews answered within two days, or null when not shown. */
  replyRate: number | null;
  total: number;
  perPage: number;
  filters: ReviewFilters;
  visit: string | undefined;
  alternatives: Ranked[];
  altLinks: LinkMap;
}) {
  const l = props.listing;
  const s = props.stats;
  const count = s?.reviewCount ?? 0;
  const a = count >= 3 ? avg(s!.ratingSum, count) : null;
  const plans = l.pricing?.plans ?? [];
  const attrs = l.attributes;
  const f = props.filters;
  const pages = Math.max(1, Math.ceil(props.total / props.perPage));
  const qs = (page: number) => {
    const p = new URLSearchParams();
    if (f.sort !== 'recent') p.set('sort', f.sort);
    if (f.source) p.set('source', f.source);
    if (f.rating) p.set('rating', String(f.rating));
    if (page > 1) p.set('page', String(page));
    const q = p.toString();
    return `/products/${l.slug}/reviews${q ? `?${q}` : ''}#reviews`;
  };
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: props.category.name, href: `/categories/${props.category.slug}` }, { name: l.name }]} />
      {l.state === 'suspended' ? <Alert tone="bad" title="This listing is under review">NaiView is checking this business. Its reviews stay visible while we do.</Alert> : null}
      {l.state === 'discontinued' ? <Alert tone="warn" title="No longer sold">This product is no longer sold. Its reviews stay for reference and it is left out of rankings.</Alert> : null}
      <Card>
        <div class="phero">
          <div class="phero-main">
            <LogoTile name={l.name} color={l.logoColor} size="lg" />
            <div class="phero-body">
              <div class="phero-name">
                <h1>{l.name} reviews</h1>
                {l.state === 'claimed' ? (
                  <Chip tone="ok" icon="shield">
                    Verified business
                  </Chip>
                ) : null}
              </div>
              <p class="sub">
                {l.tagline} By {l.companyName}
                {cityOf(l) ? `, ${cityOf(l)}` : ''}.
              </p>
              <RatingLine avg={a} count={count} />
              <p class="small">
                {a !== null
                  ? `${l.name} has ${a.toFixed(1)} out of 5 from ${plural(count, 'review')} on NaiView`
                  : `${l.name} has ${plural(count, 'review')} on NaiView`}
                {priceFrom(plans) ? `, ${priceFrom(plans)!.toLowerCase()}` : ''}. Last updated {formatDate(l.updatedAt)}.
              </p>
            </div>
          </div>
          <div class="phero-side">
            <VisitButton linkId={props.visit} from="listing" size="lg" block />
            <LinkButton href={`/products/${l.slug}/write`} kind="secondary" size="lg" block icon="star">
              Write a review
            </LinkButton>
            <div class="phero-links">
              <LinkButton href={`/products/${l.slug}/alternatives`} kind="ghost" size="sm" icon="compare">
                Alternatives
              </LinkButton>
              {l.state === 'unclaimed' ? (
                <LinkButton href={`/business/claim/${l.slug}`} kind="ghost" size="sm" icon="shield">
                  Is this your business? Claim it free
                </LinkButton>
              ) : null}
            </div>
            {props.visit ? (
              <p class="small">Visit website opens {l.websiteDomain}. NaiView may earn a referral fee; it never changes ratings or rank.</p>
            ) : null}
          </div>
        </div>
      </Card>

      <nav class="tabs" aria-label="On this page">
        <a href="#ratings" class="on">
          Reviews ({count.toLocaleString('en-US')})
        </a>
        {plans.length ? <a href="#pricing">Pricing</a> : null}
        {attrs.features?.length ? <a href="#features">Features</a> : null}
        <a href={`/products/${l.slug}/alternatives`}>Alternatives</a>
        <a href="#company">Company</a>
      </nav>

      <div class="two-col">
        <div class="main">
          <RatingsCard stats={s} name={l.name} />
          {plans.length ? (
            <Card id="pricing">
              <div class="card-head">
                <h2 class="h2">Pricing</h2>
                {l.pricing?.checkedAt ? <span class="small">Prices from {l.companyName} · checked {formatDate(new Date(l.pricing.checkedAt))}</span> : null}
              </div>
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>Plan</th>
                      <th>Price</th>
                      <th>Best for</th>
                      <th>Trial</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr>
                        <td class="strong">{p.name}</td>
                        <td>{p.priceCents === null ? 'Custom quote' : p.priceCents === 0 ? '$0' : `${formatUsd(p.priceCents)} ${p.unit}`}</td>
                        <td>{p.bestFor}</td>
                        <td>{p.trialDays ? `${p.trialDays} days` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p class="small">
                Prices in US dollars. Indian businesses with a GSTIN pay 18% GST on top. <a href={`/products/${l.slug}/pricing`}>Full {l.name} pricing</a>
              </p>
            </Card>
          ) : null}
          {attrs.features?.length ? (
            <Card id="features">
              <h2 class="h2">Features</h2>
              <ul class="checklist feature-grid">
                {attrs.features.map((x) => (
                  <li>
                    <Icon name="check" /> {x}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <section class="stack" id="reviews" aria-labelledby="reviews-h">
            <div class="list-head">
              <h2 class="h2-lg" id="reviews-h">
                Reviews ({props.total.toLocaleString('en-US')}
                {props.total !== count ? ` of ${count.toLocaleString('en-US')}` : ''})
              </h2>
              <form method="get" action={`/products/${l.slug}/reviews#reviews`} class="filterbar">
                <SelectField
                  id="sort"
                  label="Sort"
                  autosubmit
                  value={f.sort === 'recent' ? '' : f.sort}
                  placeholder="Most recent"
                  options={[
                    ['helpful', 'Most helpful'],
                    ['highest', 'Highest rated'],
                    ['lowest', 'Lowest rated'],
                  ]}
                />
                <SelectField
                  id="source"
                  label="Source"
                  autosubmit
                  value={f.source}
                  placeholder="All sources"
                  options={[
                    ['organic', 'Organic only'],
                    ['invited', 'Invited by the business'],
                    ['incentivized', 'Incentivized'],
                  ]}
                />
                <SelectField id="rating" label="Stars" autosubmit value={f.rating ? String(f.rating) : ''} placeholder="All stars" options={[5, 4, 3, 2, 1].map((n) => [String(n), `${n} stars`] as [string, string])} />
                <button type="submit" class="btn btn-secondary" data-js-hide>
                  Apply
                </button>
              </form>
            </div>
            {props.reviews.length === 0 ? (
              <Card>
                <p class="p">{count === 0 ? `Be the first to review ${l.name}.` : 'No reviews match these filters.'}</p>
                <LinkButton href={`/products/${l.slug}/write`} icon="star">
                  Write a review
                </LinkButton>
              </Card>
            ) : (
              props.reviews.map((r) => <ReviewCard review={r} reply={props.replies.get(r.id)} />)
            )}
            <Pager label="Review pages" page={f.page} pages={pages} href={qs} />
          </section>
        </div>
        <aside class="side">
          <Card id="company">
            <h2 class="h2">Company</h2>
            <KeyValue
              rows={[
                ['Company', l.companyName],
                ...(attrs.founded ? [['Founded', String(attrs.founded)] as [string, Child]] : []),
                ...(attrs.headOffice ? [['Head office', attrs.headOffice] as [string, Child]] : []),
                ...(attrs.teamSize ? [['Team size', attrs.teamSize] as [string, Child]] : []),
                ...(attrs.languages?.length ? [['Languages', attrs.languages.join(', ')] as [string, Child]] : []),
                ...(attrs.supportHours ? [['Support', attrs.supportHours] as [string, Child]] : []),
                ...(props.replyRate !== null
                  ? [
                      [
                        'Replies to reviews',
                        <>
                          {props.replyRate}% within {REPLY_RATE.graceDays} days
                          <span class="kv-note">Last 12 months</span>
                        </>,
                      ] as [string, Child],
                    ]
                  : []),
                ['Website', l.websiteDomain],
              ]}
            />
          </Card>
          <SourcesCard stats={s} />
          {attrs.integrations?.length ? (
            <Card>
              <h2 class="h2">Integrations</h2>
              <div class="chips">
                {attrs.integrations.map((x) => (
                  <Chip>{x}</Chip>
                ))}
              </div>
            </Card>
          ) : null}
          {props.alternatives.length ? (
            <Card>
              <h2 class="h2">Compare with</h2>
              {props.alternatives.slice(0, 4).map((alt) => (
                <a class="row row-sm" href={comparePath(l.slug, alt.listing.slug)}>
                  <LogoTile name={alt.listing.name} color={alt.listing.logoColor} size="sm" />
                  <span class="grow">
                    {l.name} vs {alt.listing.name}
                  </span>
                </a>
              ))}
            </Card>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

export function AlternativesPage(props: { listing: ListingRow; category: CategoryRow; items: Ranked[]; links: LinkMap }) {
  const l = props.listing;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: props.category.name, href: `/categories/${props.category.slug}` }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Alternatives' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Best {l.name} alternatives</h1>
        <p class="sub">Other {props.category.listName} that reviewers compare with {l.name}, ranked by reviews. Payments never change this order.</p>
      </div>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">No alternatives in this category yet.</p>
        </Card>
      ) : (
        <div class="stack">
          {props.items.map((it, i) => (
            <div class="stack stack-sm">
              <ListingCardWithCompare item={it} rank={i + 1} link={props.links.get(it.listing.id)} base={l} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pricing page (section 87): every plan, quick answers, and prices next to the same category's products. */
export function PricingPage(props: { listing: ListingRow; category: CategoryRow; item: Ranked; peers: Ranked[]; link: string | undefined; stale: boolean }) {
  const l = props.listing;
  const plans = l.pricing?.plans ?? [];
  const checked = l.pricing ? formatDate(new Date(l.pricing.checkedAt)) : null;
  const value = props.item.stats?.parts.value;
  const trial = Math.max(0, ...plans.map((p) => p.trialDays ?? 0));
  const priceOf = (p: PricingPlan) => (p.priceCents === null ? 'Custom quote' : p.priceCents === 0 ? '$0' : formatUsd(p.priceCents));
  const rows = [props.item, ...props.peers].sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0) || b.count - a.count);
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: props.category.name, href: `/categories/${props.category.slug}` }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Pricing' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{l.name} pricing</h1>
        <p class="sub">
          Plans and prices published by {l.companyName}, in US dollars{checked ? `, checked ${checked}` : ''}. Indian businesses with a GSTIN pay 18% GST on top.
        </p>
      </div>
      {props.stale ? <Alert tone="warn">These prices were checked more than 90 days ago. Confirm them with {l.companyName} before you buy.</Alert> : null}
      <div class="two-col">
        <div class="main">
          <div class="plan-grid">
            {plans.map((p) => (
              <Card class="plan-card">
                <h2 class="h3">{p.name}</h2>
                <p class="plan-price">
                  {priceOf(p)}
                  {p.priceCents !== null ? <span class="small"> {p.unit}</span> : null}
                </p>
                <p class="small">Best for: {p.bestFor}</p>
                {p.trialDays ? <Chip tone="ok">{p.trialDays}-day free trial</Chip> : null}
              </Card>
            ))}
          </div>
          <Card>
            <h2 class="h2">Quick answers</h2>
            <KeyValue
              rows={[
                ['Starting price', priceFrom(plans) ?? 'Custom quote only'],
                ['Free plan', plans.some((p) => p.priceCents === 0) ? 'Yes' : 'No'],
                ['Free trial', trial ? `Yes, ${trial} days` : 'No'],
                ['Custom quote for large teams', plans.some((p) => p.priceCents === null) ? 'Yes' : 'No'],
                ['GST', '18% on top for Indian businesses with a GSTIN'],
              ]}
            />
          </Card>
          {props.peers.length ? (
            <Card>
              <h2 class="h2">
                {l.name} prices next to other {props.category.listName}
              </h2>
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th scope="col">Product</th>
                      <th scope="col">Starting price</th>
                      <th scope="col" class="hide-phone">Free plan</th>
                      <th scope="col" class="hide-phone">Free trial</th>
                      <th scope="col" class="num">Rating</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const ps = r.listing.pricing?.plans ?? [];
                      const days = Math.max(0, ...ps.map((p) => p.trialDays ?? 0));
                      const me = r.listing.id === l.id;
                      return (
                        <tr class={me ? 'row-current' : ''} aria-current={me ? 'true' : undefined}>
                          <th scope="row">{me ? r.listing.name : <a href={`/products/${r.listing.slug}/${ps.length ? 'pricing' : 'reviews'}`}>{r.listing.name}</a>}</th>
                          <td>{priceFrom(ps) ?? (ps.length ? 'Custom quote' : 'Not published')}</td>
                          <td class="hide-phone">{ps.length ? (ps.some((p) => p.priceCents === 0) ? 'Yes' : 'No') : '—'}</td>
                          <td class="hide-phone">{days ? `${days} days` : ps.length ? 'No' : '—'}</td>
                          <td class="num">{r.avg !== null ? `${r.avg.toFixed(1)} (${r.count.toLocaleString('en-US')})` : 'Too few reviews'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p class="small">Ratings come only from checked reviews. Products with fewer than 3 reviews show no rating.</p>
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card>
            <div class="row">
              <LogoTile name={l.name} color={l.logoColor} />
              <div class="stack-xs stack grow">
                <a class="strong" href={`/products/${l.slug}/reviews`}>
                  {l.name}
                </a>
                <span class="small">{l.companyName}</span>
              </div>
            </div>
            <RatingLine avg={props.item.avg} count={props.item.count} size={15} />
            <KeyValue rows={[['Value for money', value && value.count >= 3 ? `${avg(value.sum, value.count)!.toFixed(1)} of 5 (${plural(value.count, 'rating')})` : 'Not enough ratings yet']]} />
            <div class="stack stack-sm">
              <VisitButton linkId={props.link} from="pricing" block label={`See prices on ${l.websiteDomain}`} />
              <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" block>
                Read {plural(props.item.count, 'review')}
              </LinkButton>
              <LinkButton href={`/products/${l.slug}/alternatives`} kind="ghost" block>
                Compare alternatives
              </LinkButton>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function ListingCardWithCompare(props: { item: Ranked; rank: number; link: string | undefined; base: ListingRow }) {
  const alt = props.item.listing;
  return (
    <Card class="lcard">
      <div class="lcard-head">
        <span class="rank">#{props.rank}</span>
        <LogoTile name={alt.name} color={alt.logoColor} />
        <div class="stack-xs stack grow">
          <a class="lcard-name" href={`/products/${alt.slug}/reviews`}>
            {alt.name}
          </a>
          <span class="lcard-meta">{alt.companyName}</span>
          <RatingLine avg={props.item.avg} count={props.item.count} size={15} />
        </div>
      </div>
      <p class="p">{alt.tagline}</p>
      <div class="lcard-actions">
        <VisitButton linkId={props.link} from="alternatives" size="sm" />
        <LinkButton href={comparePath(props.base.slug, alt.slug)} kind="secondary" size="sm" icon="compare">
          Compare with {props.base.name}
        </LinkButton>
      </div>
    </Card>
  );
}

export function ComparePage(props: { items: Ranked[]; category: CategoryRow | undefined; links: LinkMap }) {
  const cols = props.items;
  const span = cols.length + 1;
  const row = (label: string, cell: (r: Ranked) => Child) => (
    <tr>
      <th scope="row">{label}</th>
      {cols.map((c) => (
        <td>{cell(c)}</td>
      ))}
    </tr>
  );
  const enough = (r: Ranked) => (r.stats?.reviewCount ?? 0) >= 3;
  const part = (k: string) => (r: Ranked) => {
    const p = r.stats?.parts[k];
    return enough(r) && p && p.count ? (p.sum / p.count).toFixed(1) : 'Not enough reviews';
  };
  const share = (k: string) => (r: Ranked) => {
    const n = r.stats?.sources[k]?.count ?? 0;
    return `${pct(n, r.stats?.reviewCount ?? 0)}%`;
  };
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, ...(props.category ? [{ name: props.category.name, href: `/categories/${props.category.slug}` }] : []), { name: 'Compare' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{cols.map((c) => c.listing.name).join(' vs ')}</h1>
        <p class="sub">Side by side from reviews on NaiView. Sponsored spots never appear on compare pages.</p>
      </div>
      <div class="cmp-wrap">
        <table class={`cmp ${cols.length > 2 ? 'cmp-many' : ''}`}>
          <thead>
            <tr>
              <th>
                <span class="visually-hidden">Compare</span>
              </th>
              {cols.map((c) => (
                <th>
                  <div class="stack stack-sm">
                    <LogoTile name={c.listing.name} color={c.listing.logoColor} size="sm" />
                    <a class="lcard-name" href={`/products/${c.listing.slug}/reviews`}>
                      {c.listing.name}
                    </a>
                    <span class="small">{c.listing.companyName}</span>
                    <VisitButton linkId={props.links.get(c.listing.id)} from="compare" size="sm" />
                    {cols.length > 2 ? (
                      <a class="small" href={comparePath(...cols.filter((x) => x !== c).map((x) => x.listing.slug))}>
                        Remove {c.listing.name}
                      </a>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr class="grp">
              <th colspan={span}>
                <span>Ratings</span>
              </th>
            </tr>
            {row('Overall', (r) => (r.avg !== null ? <span class="row row-sm"><Stars rating={r.avg} size={14} /> {r.avg.toFixed(1)}</span> : 'Not enough reviews'))}
            {row('Reviews', (r) => r.count.toLocaleString('en-US'))}
            {PARTS.map(([k, label]) => row(label, part(k)))}
            {row('Would recommend (9 or 10)', (r) => (enough(r) ? `${pct(r.stats!.promoters, r.count)}%` : 'Not enough reviews'))}
            <tr class="grp">
              <th colspan={span}>
                <span>Where reviews came from</span>
              </th>
            </tr>
            {row('Organic', share('organic'))}
            {row('Invited by the business', share('invited'))}
            {row('Incentivized', share('incentivized'))}
            {row('With proof of use', (r) => `${pct(r.stats?.verifiedCount ?? 0, r.count)}%`)}
            <tr class="grp">
              <th colspan={span}>
                <span>Pricing and company</span>
              </th>
            </tr>
            {row('Starting price', (r) => priceFrom(r.listing.pricing?.plans) ?? 'Not published')}
            {row('Free trial', (r) => {
              const t = (r.listing.pricing?.plans ?? []).find((p) => p.trialDays);
              return t ? `${t.trialDays} days` : 'No';
            })}
            {row('Head office', (r) => r.listing.attributes.headOffice ?? '—')}
            {row('Languages', (r) => r.listing.attributes.languages?.join(', ') ?? '—')}
            {row('Business status', (r) => (r.listing.state === 'claimed' ? 'Verified business' : 'Not claimed yet'))}
          </tbody>
        </table>
      </div>
      <p class="small">A group with fewer than 3 reviews shows “Not enough reviews”, so one opinion can’t decide a comparison.</p>
    </div>
  );
}

export function ComparePicker(props: { categories: CategoryRow[]; category?: string; listings: Place[]; error?: string; a?: string; b?: string }) {
  const options = props.listings.map((l) => [l.slug, l.name] as [string, string]);
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Compare' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Compare products</h1>
        <p class="sub">Pick a category, then two products, to see their ratings, review sources and prices side by side.</p>
      </div>
      <Card>
        {props.error ? <Alert tone="bad" role="alert">{props.error}</Alert> : null}
        <form method="get" action="/compare" class="stack">
          <SelectField id="category" label="Category" autosubmit options={props.categories.map((c) => [c.slug, c.name] as [string, string])} value={props.category} />
          {props.category ? (
            <>
              <div class="fields">
                <SelectField id="pa" label="First product" options={options} value={props.a} />
                <SelectField id="pb" label="Second product" options={options} value={props.b} />
              </div>
              <div class="form-actions">
                <button type="submit" class="btn" name="go" value="1">
                  Compare
                </button>
              </div>
            </>
          ) : (
            <div class="form-actions" data-js-hide>
              <button type="submit" class="btn">
                Show products
              </button>
            </div>
          )}
        </form>
      </Card>
    </div>
  );
}

export function SearchPage(props: { q: string; categories: CategoryRow[]; items: Ranked[]; links: LinkMap }) {
  const none = props.q && props.categories.length === 0 && props.items.length === 0;
  return (
    <div class="wrap wrap-narrow">
      <form method="get" action="/search" class="big-search" role="search">
        <label class="box">
          <Icon name="search" />
          <span class="visually-hidden">Search NaiView</span>
          <input type="search" name="q" value={props.q} placeholder="Search products, services, categories" maxlength={100} autofocus={!props.q} />
        </label>
        <button type="submit" class="btn btn-lg">
          Search
        </button>
      </form>
      {props.q ? <h1 class="h1">Results for “{props.q}”</h1> : <h1 class="h1">Search NaiView</h1>}
      {none ? <Alert tone="info">Nothing matches “{props.q}”. Check the spelling, try a shorter word, or browse categories.</Alert> : null}
      {props.categories.length ? (
        <section class="stack">
          <h2 class="h2">Categories</h2>
          <div class="cards cards-cat">
            {props.categories.map((c) => (
              <a class="cat-card" href={`/categories/${c.slug}`}>
                <span class="cat-ic">
                  <Icon name={iconName(c.icon)} size={20} />
                </span>
                {c.name}
              </a>
            ))}
          </div>
        </section>
      ) : null}
      {props.items.length ? (
        <section class="stack">
          <h2 class="h2">Products and services</h2>
          {props.items.map((it) => (
            <ListingCard item={it} link={props.links.get(it.listing.id)} from="listing" />
          ))}
        </section>
      ) : null}
      {!props.q ? (
        <LinkButton href="/categories" kind="secondary" icon="grid">
          Browse all categories
        </LinkButton>
      ) : null}
    </div>
  );
}
