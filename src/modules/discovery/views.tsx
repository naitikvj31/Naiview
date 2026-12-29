/** Buyer screens: B01 home, categories, B02 category, B03 product, B08 alternatives, B14 compare, search. */
import type { Child } from 'hono/jsx';
import { formatDate, formatUsd, num, plural } from '../../platform/text';
import { Alert, Bar, Card, Chip, Crumbs, Icon, iconName, KeyValue, LinkButton, LogoTile, RatingLine, SelectField, Stars, WorksFor } from '../../views/ui';
import { type CategoryRow, isListed, type ListingRow, type NeedRow, type PricingPlan } from '../catalog';
import { PARTS, REPLY_RATE, type ReplyRow, ReviewCard, type ReviewRow } from '../reviews';
import { avg, comparePath, enoughAnswers, MIN_ANSWERS_SHOWN, MIN_REVIEWS_FOR_AVERAGE, type NeedAnswers, NEEDS, pct, promiseState, type PromiseState, type Tally } from './domain';
import type { Place, Ranked, StatsRow } from './service';

export type LinkMap = Map<string, string>;

/** `of`: the product's name, for the spoken name where several of these share a page. */
function VisitButton(props: { linkId: string | undefined; from: string; size?: 'sm' | 'md' | 'lg'; block?: boolean; label?: string; of?: string }) {
  if (!props.linkId) return null;
  return (
    <LinkButton href={`/go/${props.linkId}?from=${props.from}`} rel="nofollow noopener" size={props.size} block={props.block} iconRight="external" label={props.of ? `Visit website of ${props.of}` : undefined}>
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

const PROMISE: Record<PromiseState, { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral'; icon: 'check' | 'info' | 'x' | 'clock' }> = {
  kept: { label: 'Promise kept', tone: 'ok', icon: 'check' },
  partly: { label: 'Partly kept', tone: 'warn', icon: 'info' },
  not_kept: { label: 'Promise not kept', tone: 'bad', icon: 'x' },
  waiting: { label: 'Waiting for answers', tone: 'neutral', icon: 'clock' },
};

/** A promise and whether reviewers say it is kept. */
export function PromiseChip(props: { state: PromiseState }) {
  const p = PROMISE[props.state];
  return (
    <Chip tone={p.tone} icon={p.icon}>
      {p.label}
    </Chip>
  );
}

/** What a card says about needs: the ones the buyer picked, or the two this product meets best. */
function cardNeeds(stats: StatsRow | undefined, needs: NeedRow[], picked: NeedRow[]) {
  const counted = (picked.length ? picked : needs).flatMap((n) => {
    const a = stats?.needs[n.id];
    return enoughAnswers(a) ? [{ n, a }] : [];
  });
  return picked.length ? counted : counted.sort((x, y) => y.a.yes / y.a.total - x.a.yes / x.a.total || y.a.total - x.a.total).slice(0, 2);
}

/**
 * Listing card. "tile" is the compact home-page card (B01); "row" is the ranked card on
 * category and alternatives pages (B02, B08) with a rank, compare box and Visit website first.
 */
function ListingCard(props: { item: Ranked; rank?: number; link?: string; from: string; compare?: boolean; categoryName?: string; variant?: 'tile' | 'row'; needs?: NeedRow[]; picked?: NeedRow[] }) {
  const { listing: l, avg: a, count } = props.item;
  const tile = props.variant === 'tile';
  const answers = cardNeeds(props.item.stats, props.needs ?? [], props.picked ?? []);
  const meta = [tile ? (props.categoryName ?? l.companyName) : l.companyName, cityOf(l)].filter(Boolean).join(' · ');
  return (
    <Card class={tile ? 'lcard lcard-tile' : 'lcard'} id={props.picked?.length ? `m-${l.slug}` : undefined}>
      <div class="lcard-head">
        {props.rank ? <span class="rank">#{props.rank}</span> : null}
        <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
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
      {answers.length ? (
        <div class="lcard-needs">
          {answers.map(({ n, a: x }) => (
            <WorksFor name={n.name} yes={x.yes} total={x.total} />
          ))}
        </div>
      ) : null}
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
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm" label={`View ${l.name}`}>
              View
            </LinkButton>
            {props.link ? (
              <a class="btn btn-ghost btn-sm" href={`/go/${props.link}?from=${props.from}`} rel="nofollow noopener" aria-label={`Visit website of ${l.name}`}>
                Visit website
                <Icon name="external" size={17} />
              </a>
            ) : null}
          </>
        ) : (
          <>
            <VisitButton linkId={props.link} from={props.from} size="sm" of={l.name} />
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm" label={`Read reviews of ${l.name}`}>
              Read reviews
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

export function HomePage(props: { categories: CategoryRow[]; needs: NeedRow[]; top: Ranked[]; links: LinkMap; totals: { reviews: number; listings: number }; catNames: Map<string, string> }) {
  return (
    <div class="wrap">
      <section class="hero">
        <div class="hero-main">
          <span class="chip chip-teal self-start">
            <Icon name="shield" size={14} />
            Every review checked before it goes live
          </span>
          <h1 class="h1-hero">Find the right tool for the job</h1>
          <p class="lead">Say what you need. See which products do it, by the people who use them. Always free for buyers.</p>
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

      {props.needs.length ? (
        <section class="stack" aria-labelledby="jobs">
          <h2 class="h2-lg" id="jobs">
            Start with what you need
          </h2>
          <div class="job-grid">
            {props.categories
              .map((cat) => ({ cat, list: props.needs.filter((n) => n.categoryId === cat.id).slice(0, 4) }))
              .filter((g) => g.list.length)
              .map(({ cat, list }) => (
                <Card class="card-tight">
                  <h3 class="h3">{cat.name}</h3>
                  <ul class="job-links">
                    {list.map((n) => (
                      <li>
                        <a href={needPath(cat, n)}>{n.name}</a>
                      </li>
                    ))}
                  </ul>
                </Card>
              ))}
          </div>
        </section>
      ) : null}

      <section class="sell" aria-labelledby="sell">
        <div class="stack stack-xs">
          <h2 class="sell-title" id="sell">
            Sell software? Make a promise.
          </h2>
          <p>Say what your product does best. When reviewers agree, your page says so and you get a badge for your website. Free.</p>
        </div>
        <LinkButton href="/for-businesses#promise" kind="secondary">
          See how it works
        </LinkButton>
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
              Highest rated by reviewers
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
            ['Say what you need', 'Pick what the product must do. We rank the options by how many reviewers say it works for them.'],
            ['Compare on answers', 'See who says yes, who says no, and whether each company keeps its promises. Money never changes the order.'],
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
  /** Slugs of the needs to match, at most NEEDS.pickMax. */
  needs: string[];
  sort: 'best' | 'reviews' | 'rating';
  min: 0 | 3 | 4;
  free: boolean;
}

const needPath = (category: CategoryRow, need: NeedRow): string => `/categories/${category.slug}/best-for/${need.slug}`;

/** The boxes a buyer ticks. With JavaScript the list below reorders at once; without it, a button does the same. */
function NeedPicker(props: { category: CategoryRow; needs: NeedRow[]; filters: CategoryFilters }) {
  const f = props.filters;
  return (
    <Card class="needs-pick">
      <form method="get" action={`/categories/${props.category.slug}`} id="needs-form" class="stack">
        <fieldset class="fs">
          <legend class="h2">What must it do for you?</legend>
          <span class="hint">Pick up to {NEEDS.pickMax}. We rank by how many reviewers say it works for them.</span>
          <div class="picks">
            {props.needs.map((n) => (
              <label class="pick">
                <input type="checkbox" name="need" value={n.slug} checked={f.needs.includes(n.slug)} />
                <span>{n.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {f.min ? <input type="hidden" name="min" value={String(f.min)} /> : null}
        {f.free ? <input type="hidden" name="free" value="1" /> : null}
        <button type="submit" class="btn btn-sm self-start" data-js-hide>
          Show the best match
        </button>
      </form>
    </Card>
  );
}

export function CategoryPage(props: {
  category: CategoryRow;
  needs: NeedRow[];
  /** Products left out because too few reviewers answered the picked needs. */
  unranked: number;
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
  /** The quarter of its Trust Map, when there is one. */
  trustMap?: string;
}) {
  const c = props.category;
  const f = props.filters;
  const picked = props.needs.filter((n) => f.needs.includes(n.slug));
  const href = (page: number) => {
    const p = new URLSearchParams();
    for (const n of f.needs) p.append('need', n);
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
          Ranked by what reviewers say. Payments never change this order. Updated {formatDate(props.updated)}.
        </p>
        {props.trustMap ? (
          <p class="small">
            <a href={`/categories/${c.slug}/trust-map`}>
              {c.name} Trust Map, {props.trustMap}
            </a>
            : where each product stands on satisfaction and market presence.
          </p>
        ) : null}
        <p class="small">
          <a href={`/community/topics/${c.slug}`}>Questions about {c.listName}</a>, asked and answered by members.
        </p>
      </div>
      {c.description ? <p class="p">{c.description}</p> : null}
      {props.needs.length ? <NeedPicker category={c} needs={props.needs} filters={f} /> : null}
      {/* Tells a screen reader what changed when the list reorders. */}
      <p class="visually-hidden" role="status" id="results-status"></p>
      <div class="stack stack-lg" id="results">
        <div class="list-head">
          {picked.length ? (
            <h2 class="h2-lg">
              {picked.length === 1 ? `Best for ${picked[0]!.phrase}` : picked.length === 2 ? 'Best for both needs' : `Best for all ${picked.length} needs`}
            </h2>
          ) : (
            <p class="muted">
              {plural(props.total, 'product')} · {plural(props.reviews, 'review')}
                {f.sort === 'best' ? ' · newer reviews and stronger proof count for more' : ''}
            </p>
          )}
          {picked.length ? (
            <a class="btn btn-ghost btn-sm" href={`/categories/${c.slug}`}>
              Clear needs
            </a>
          ) : (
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
          )}
        </div>
        <div class="two-col side-260">
          <div class="main">
            <form id="compare-form" method="get" action="/compare" hidden></form>
            {props.items.length === 0 ? (
              <Card>
                <p class="p">
                  {picked.length ? `No product here has ${NEEDS.minAnswers} answers for ${picked.length === 1 ? 'this need' : 'all of these needs'} yet. Pick fewer needs to see more.` : 'No products match these filters. Clear a filter to see more.'}
                </p>
              </Card>
            ) : (
              props.items.map((it, i) => <ListingCard item={it} rank={f.sort === 'best' ? props.from + i + 1 : undefined} link={props.links.get(it.listing.id)} from="category" compare needs={props.needs} picked={picked} />)
            )}
            {picked.length && props.items.length && props.unranked ? (
              <p class="small">
                {plural(props.unranked, 'more product')} can’t be ranked yet. Each need takes at least {NEEDS.minAnswers} answers.
              </p>
            ) : null}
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
                {f.needs.map((n) => (
                  <input type="hidden" name="need" value={n} />
                ))}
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
    </div>
  );
}

/** The page for one need: the answer first, then everyone who can be ranked. */
export function NeedPage(props: {
  category: CategoryRow;
  need: NeedRow;
  others: NeedRow[];
  items: Ranked[];
  /** How many products have enough answers, including those past the end of this list. */
  ranked: number;
  answers: number;
  updated: Date;
}) {
  const { category: c, need, items } = props;
  const best = items[0];
  const answersOf = (r: Ranked) => r.stats?.needs[need.id] ?? { yes: 0, total: 0 };
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: c.name, href: `/categories/${c.slug}` }, { name: need.name }]} />
      <div class="stack stack-sm">
        <h1 class="h1">
          Best {c.listName} for {need.phrase} in India
        </h1>
        <p class="sub">
          {best
            ? `Ranked by ${plural(props.answers, 'answer')} to one question: does it work for you? Updated ${formatDate(props.updated)}.`
            : `Reviewers haven’t answered enough yet. A product shows here once ${NEEDS.minAnswers} of them have said whether it works.`}
        </p>
      </div>
      {best ? (
        <section class="winner" aria-label="Best result">
          <LogoTile name={best.listing.name} color={best.listing.logoColor} logo={best.listing.logo} size="lg" />
          <div class="stack stack-xs grow">
            <h2 class="winner-name">{best.listing.name}</h2>
            <p class="winner-line">
              {need.name}: works for <strong>{num(answersOf(best).yes)}</strong> of {num(answersOf(best).total)} reviewers
              {props.ranked > 1 ? `, the best result of the ${num(props.ranked)} here` : ''}.
            </p>
          </div>
          <LinkButton href={`/products/${best.listing.slug}/reviews`}>See {best.listing.name}</LinkButton>
        </section>
      ) : null}
      {items.length ? (
        <section class="stack stack-sm" aria-labelledby="all">
        <h2 class="h2" id="all">
          {items.length === 1 ? 'The only one so far' : `All ${num(items.length)}, in order`}
        </h2>
        <ol class="rank-list">
          {items.map((it, i) => {
            const a = answersOf(it);
            return (
              <li>
                <div class="rank-who">
                  <span class="rank">#{i + 1}</span>
                  <LogoTile name={it.listing.name} color={it.listing.logoColor} logo={it.listing.logo} size="sm" />
                  <div class="stack stack-xs">
                    <a class="lcard-name" href={`/products/${it.listing.slug}/reviews`}>
                      {it.listing.name}
                    </a>
                    <span class="small">{it.avg !== null ? `${it.avg.toFixed(1)} stars from ${plural(it.count, 'review')}` : plural(it.count, 'review')}</span>
                  </div>
                </div>
                <WorksFor yes={a.yes} total={a.total} />
                <span class="rank-promise">{it.listing.promises.includes(need.id) ? <PromiseChip state={promiseState(a)} /> : <span class="small">No promise made</span>}</span>
                <LinkButton href={`/products/${it.listing.slug}/reviews`} kind="secondary" label={`Read reviews of ${it.listing.name}`}>
                  Read reviews
                </LinkButton>
              </li>
            );
          })}
        </ol>
        </section>
      ) : null}
      {props.ranked > items.length ? (
        <LinkButton href={`/categories/${c.slug}?need=${need.slug}`} kind="secondary">
          See all {num(props.ranked)}
        </LinkButton>
      ) : null}
      {props.others.length ? (
        <Card>
          <h2 class="h2">Need more than this?</h2>
          <p class="p">Add another need and we’ll rank the same products for both.</p>
          <div class="picks">
            {props.others.map((n) => (
              <a class="pill" href={`/categories/${c.slug}?need=${need.slug}&need=${n.slug}`} rel="nofollow">
                + {n.name}
              </a>
            ))}
          </div>
        </Card>
      ) : null}
      <Card>
        <h2 class="h2">How this list is made</h2>
        <p class="p">
          Every reviewer is asked whether “{need.name}” works for them, and the order comes from those answers. A product with only a few answers is held closer to the average, so it can’t jump to the top. Companies can’t pay to move up.
        </p>
        <a href="/trust/how-we-check">How we check reviews</a>
      </Card>
    </div>
  );
}

/** "Does it do the job?" on a product page: every need with enough answers, and every promise the business made. */
function JobCard(props: { listing: ListingRow; category: CategoryRow; needs: NeedRow[]; stats: StatsRow | undefined }) {
  const l = props.listing;
  const rows = props.needs
    .map((n) => ({ n, a: props.stats?.needs[n.id], promised: l.promises.includes(n.id) }))
    .filter((r) => r.promised || enoughAnswers(r.a))
    .sort((x, y) => Number(enoughAnswers(y.a)) - Number(enoughAnswers(x.a)) || (y.a?.yes ?? 0) / (y.a?.total || 1) - (x.a?.yes ?? 0) / (x.a?.total || 1));
  if (rows.length === 0) return null;
  const promised = rows.filter((r) => r.promised).length;
  return (
    <Card id="job">
      <div class="stack stack-xs">
        <h2 class="h2">Does it do the job?</h2>
        <p class="small">What reviewers said, need by need.</p>
      </div>
      <ul class="job-rows">
        {rows.map(({ n, a, promised: p }) => (
          <li>
            <a class="job-name" href={needPath(props.category, n)}>
              {n.name}
            </a>
            {enoughAnswers(a) ? <WorksFor yes={a.yes} total={a.total} /> : <span class="small">Not enough answers yet</span>}
            <span class="job-chip">{p ? <PromiseChip state={promiseState(a)} /> : null}</span>
          </li>
        ))}
      </ul>
      {promised ? (
        <p class="small">
          {l.companyName} made {promised === 1 ? 'the promise' : `the ${promised} promises`} marked here. Only reviewers’ answers decide whether a promise is kept.
        </p>
      ) : null}
    </Card>
  );
}

/** The same needs next to the closest alternative, so a buyer sees the trade-off without leaving. */
function NextToCard(props: { listing: ListingRow; stats: StatsRow | undefined; rival: Ranked; needs: NeedRow[] }) {
  const r = props.rival.listing;
  const rows = props.needs
    .map((n) => ({ n, a: props.stats?.needs[n.id], b: props.rival.stats?.needs[n.id] }))
    .filter((x): x is { n: NeedRow; a: NeedAnswers; b: NeedAnswers } => enoughAnswers(x.a) && enoughAnswers(x.b))
    .slice(0, 4);
  if (rows.length === 0) return null;
  const share = (x: NeedAnswers) => x.yes / x.total;
  const cell = (x: NeedAnswers, other: NeedAnswers) => {
    const text = `${num(x.yes)} of ${num(x.total)}`;
    return share(x) > share(other) ? <strong>{text}</strong> : text;
  };
  return (
    <Card>
      <h2 class="h2">Next to {r.name}</h2>
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col">Need</th>
              <th scope="col">{props.listing.name}</th>
              <th scope="col">{r.name}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ n, a, b }) => (
              <tr>
                <th scope="row">{n.name}</th>
                <td>{cell(a, b)}</td>
                <td>{cell(b, a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <a href={comparePath(props.listing.slug, r.slug)}>
        Compare {props.listing.name} and {r.name}
      </a>
    </Card>
  );
}

function RatingsCard(props: { stats: StatsRow | undefined; name: string; slug: string }) {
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
        <div class="ratings-bars">
          {[5, 4, 3, 2, 1].map((n) => {
            const k = s.starCounts[n - 1] ?? 0;
            const inner = (
              <>
                <span>{plural(n, 'star')}</span>
                <Bar pct={pct(k, count)} />
                <span class="tnum">{pct(k, count)}%</span>
              </>
            );
            // A bar opens the reviews with those stars (section 52); an empty one has nothing to open.
            return k ? (
              <a class="r" href={`/products/${props.slug}/reviews?rating=${n}#reviews`} aria-label={`${plural(n, 'star')} ${pct(k, count)}%: show the ${plural(k, 'review')}`}>
                {inner}
              </a>
            ) : (
              <div class="r">{inner}</div>
            );
          })}
        </div>
        <div class="ratings-parts">
          <KeyValue
            rows={[
              ...PARTS.map(([k, label]): [string, Child] => {
                const p = s.parts[k];
                return [label, p && p.count >= MIN_ANSWERS_SHOWN ? (p.sum / p.count).toFixed(1) : '—'];
              }),
              ['Would recommend (9 or 10)', count >= MIN_ANSWERS_SHOWN ? `${pct(s.promoters, count)}%` : '—'],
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
  // Incentivized reviews come only from NaiView reward campaigns, so the row and its meaning show only when there are some.
  const incentivized = (s?.sources.incentivized?.count ?? 0) > 0;
  const rows: [string, string][] = [
    ['organic', 'Organic'],
    ['invited', 'Invited'],
    ...(incentivized ? ([['incentivized', 'Incentivized']] as [string, string][]) : []),
  ];
  // Section 52: when some reviews were incentivized, the average without them, once 3 others exist.
  const rest = ['organic', 'invited'].map((k) => s?.sources[k] ?? { sum: 0, count: 0 });
  const restN = rest.reduce((a, x) => a + x.count, 0);
  const without = incentivized && restN >= 3 ? { n: restN, avg: rest.reduce((a, x) => a + x.sum, 0) / restN } : null;
  return (
    <Card>
      <h2 class="h2">How this rating is made</h2>
      <p class="small">
        Organic: the writer came on their own. Invited: the business asked them to write.
        {incentivized ? ' Incentivized: NaiView thanked them with a small reward, whatever stars they gave.' : ''}
      </p>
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
      {without ? <p class="small">Without incentivized reviews: {without.avg.toFixed(1)}★ from {plural(without.n, 'review')}.</p> : null}
      <KeyValue rows={[['Reviews with proof of use', `${pct(s?.verifiedCount ?? 0, count)}%`]]} />
      <a href="/trust/how-we-check#counting">How we count</a>
    </Card>
  );
}

/** Section 52: parts, recommend and thumbs for the filtered reviews, with the same thresholds as the whole page. */
function SubsetNumbers(props: { t: Tally; features: string[] }) {
  const t = props.t;
  const rows: [string, Child][] = [
    ...PARTS.flatMap(([k, label]): [string, Child][] => {
      const p = t.parts[k];
      return p && p.count >= MIN_ANSWERS_SHOWN ? [[label, `${(p.sum / p.count).toFixed(1)} from ${p.count}`]] : [];
    }),
    ...(t.reviewCount >= MIN_ANSWERS_SHOWN ? ([['Would recommend (9 or 10)', `${pct(t.promoters, t.reviewCount)}%`]] as [string, Child][]) : []),
    ...props.features.flatMap((x): [string, Child][] => {
      const v = t.features[x];
      return v && v.total >= MIN_ANSWERS_SHOWN ? [[x, `Liked by ${pct(v.yes, v.total)}% of ${v.total}`]] : [];
    }),
  ];
  if (!rows.length) return <p class="small">Too few answers in these reviews to show parts or recommend: each needs {MIN_ANSWERS_SHOWN}.</p>;
  return (
    <details>
      <summary class="small strong">In these reviews: parts, recommend and features</summary>
      <KeyValue rows={rows} />
    </details>
  );
}

export interface ReviewFilters {
  sort: 'recent' | 'helpful' | 'highest' | 'lowest';
  source: '' | 'organic' | 'invited' | 'incentivized';
  rating: number;
  verified: boolean;
  size: '' | ReviewSize;
  page: number;
}

/** The company-size filter on a product's reviews, by the bands reviewers pick on the form. */
export const REVIEW_SIZES = [
  ['small', '1–50 people', ['1_10', '11_50']],
  ['mid', '51–200 people', ['51_200']],
  ['large', '201+ people', ['201_1000', '1000_plus']],
] as const;
type ReviewSize = (typeof REVIEW_SIZES)[number][0];

export function ProductPage(props: {
  listing: ListingRow;
  category: CategoryRow;
  needs: NeedRow[];
  stats: StatsRow | undefined;
  reviews: ReviewRow[];
  replies: Map<string, ReplyRow>;
  /** Review id to its writer's public profile, for the reviews whose writer has one on. */
  profiles: Map<string, string>;
  /** Percent of reviews answered within two days, or null when not shown. */
  replyRate: number | null;
  total: number;
  /** Stars of the reviews these filters match, added up. */
  ratingSum: number;
  perPage: number;
  filters: ReviewFilters;
  visit: string | undefined;
  /** The business takes requests: show Ask for a demo. */
  demo: boolean;
  alternatives: Ranked[];
  altLinks: LinkMap;
  /** Public notes left where reviews were removed, newest first: shown on the first page when nothing is filtered. */
  removed?: string[];
  /** Reviews a government order hides in the visitor's country. */
  hiddenHere?: number;
  /** The filtered reviews added up, when a filter narrows the set. */
  subset?: Tally;
  /** NaiView's notes where a buyer showed the page was wrong (K06), until the business updates its details. */
  checked?: string[];
  /** A consumer alert from a business sanction (G18), while it lasts. */
  alert?: string;
  /** Live questions about it. */
  questions?: number;
}) {
  const l = props.listing;
  const s = props.stats;
  const count = s?.reviewCount ?? 0;
  const a = count >= 3 ? avg(s!.ratingSum, count) : null;
  const plans = l.pricing?.plans ?? [];
  const attrs = l.attributes;
  const f = props.filters;
  const pages = Math.max(1, Math.ceil(props.total / props.perPage));
  // Section 52: a filtered list gives its own average, from 3 reviews like any average. A star filter needs none.
  const fa = a !== null && props.total !== count && !f.rating && props.total >= MIN_REVIEWS_FOR_AVERAGE ? avg(props.ratingSum, props.total) : null;
  const qs = (page: number) => {
    const p = new URLSearchParams();
    if (f.sort !== 'recent') p.set('sort', f.sort);
    if (f.source) p.set('source', f.source);
    if (f.rating) p.set('rating', String(f.rating));
    if (f.verified) p.set('verified', '1');
    if (f.size) p.set('size', f.size);
    if (page > 1) p.set('page', String(page));
    const q = p.toString();
    return `/products/${l.slug}/reviews${q ? `?${q}` : ''}#reviews`;
  };
  return (
    <div class="wrap" data-in="">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: props.category.name, href: `/categories/${props.category.slug}` }, { name: l.name }]} />
      {l.state === 'suspended' ? <Alert tone="bad" title="This listing is under review">NaiView is checking this business. Its reviews stay visible, and new reviews are paused.</Alert> : null}
      {props.alert ? <Alert tone="warn" title="Consumer alert">{props.alert}</Alert> : null}
      {l.state === 'discontinued' ? (
        <Alert tone="warn" title="No longer sold">
          <p>Its reviews stay for reference. It’s left out of rankings and search.</p>
          <p>
            <a href={`/products/${l.slug}/alternatives`}>See alternatives</a>
          </p>
        </Alert>
      ) : null}
      <Card>
        <div class="phero">
          <div class="phero-main">
            <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="lg" />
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
            {isListed(l) ? (
              <LinkButton href={`/products/${l.slug}/write`} kind="secondary" size="lg" block icon="star" label={`Write a review of ${l.name}`}>
                Write a review
              </LinkButton>
            ) : null}
            <div class="phero-links">
              <LinkButton href={`/products/${l.slug}/alternatives`} kind="ghost" size="sm" icon="compare">
                Alternatives
              </LinkButton>
              {isListed(l) ? (
                <LinkButton href={`/account/shortlist?add=${l.slug}`} kind="ghost" size="sm" icon="plus" rel="nofollow">
                  Save to shortlist
                </LinkButton>
              ) : null}
              {props.demo ? (
                <LinkButton href={`/products/${l.slug}/demo`} kind="ghost" size="sm" rel="nofollow">
                  Ask for a demo
                </LinkButton>
              ) : null}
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
          Reviews ({num(count)})
        </a>
        {props.questions || isListed(l) ? <a href={`/products/${l.slug}/questions`}>Questions ({num(props.questions ?? 0)})</a> : null}
        {plans.length ? <a href="#pricing">Pricing</a> : null}
        {attrs.features?.length ? <a href="#features">Features</a> : null}
        <a href={`/products/${l.slug}/alternatives`}>Alternatives</a>
        <a href="#company">Company</a>
      </nav>

      <div class="two-col">
        <div class="main">
          <JobCard listing={l} category={props.category} needs={props.needs} stats={s} />
          {props.alternatives[0] ? <NextToCard listing={l} stats={s} rival={props.alternatives[0]} needs={props.needs} /> : null}
          <RatingsCard stats={s} name={l.name} slug={l.slug} />
          {props.checked?.length ? (
            <Card label="Checked by NaiView">
              <h2 class="h3">Checked by NaiView</h2>
              <ul class="small-list">
                {props.checked.map((n) => (
                  <li>{n}</li>
                ))}
              </ul>
              <p class="small">A buyer showed this page was out of date and we checked their source. The note goes when {l.companyName} updates its details.</p>
            </Card>
          ) : null}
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
                Prices in US dollars. Indian businesses with a GSTIN pay 18% GST on top. <a href={`/products/${l.slug}/pricing`}>Full {l.name} pricing</a> · <a href={`/account/suggestions?fix=${l.slug}#fix`}>Suggest a fix</a>
              </p>
            </Card>
          ) : null}
          {attrs.features?.length ? (
            <Card id="features">
              <h2 class="h2">Features</h2>
              <ul class="checklist feature-grid">
                {attrs.features.map((x) => {
                  const t = s?.features[x];
                  return (
                    <li>
                      <Icon name="check" />
                      <span>
                        {x}
                        {t && t.total >= MIN_ANSWERS_SHOWN ? <span class="small"> · liked by {pct(t.yes, t.total)}% of {t.total}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}

          <section class="stack" id="reviews" aria-labelledby="reviews-h">
            <h2 class="h2-lg" id="reviews-h">
              Reviews ({num(props.total)}
              {props.total !== count ? ` of ${num(count)}` : ''})
            </h2>
            {fa !== null ? (
              <p class="small">
                These {num(props.total)} reviews average {fa.toFixed(1)}★, against {a!.toFixed(1)}★ for all {num(count)}.
              </p>
            ) : null}
            {props.subset && props.subset.reviewCount > 0 ? <SubsetNumbers t={props.subset} features={attrs.features ?? []} /> : null}
            <form method="get" action={`/products/${l.slug}/reviews#reviews`} class="filterbar filterbar-fill">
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
                  ...((s?.sources.incentivized?.count ?? 0) > 0 || f.source === 'incentivized' ? ([['incentivized', 'Incentivized']] as [string, string][]) : []),
                ]}
              />
              <SelectField id="rating" label="Stars" autosubmit value={f.rating ? String(f.rating) : ''} placeholder="All stars" options={[5, 4, 3, 2, 1].map((n) => [String(n), plural(n, 'star')] as [string, string])} />
              <SelectField id="verified" label="Proof" autosubmit value={f.verified ? '1' : ''} placeholder="All reviews" options={[['1', 'With proof of use']]} />
              <SelectField id="size" label="Company size" autosubmit value={f.size} placeholder="All sizes" options={REVIEW_SIZES.map(([k, label]) => [k, label] as [string, string])} />
              <button type="submit" class="btn btn-secondary" data-js-hide>
                Apply
              </button>
            </form>
            {props.reviews.length === 0 ? (
              <Card>
                <p class="p">{count === 0 ? (isListed(l) ? `Be the first to review ${l.name}.` : `${l.name} has no reviews.`) : 'No reviews match these filters.'}</p>
                {isListed(l) ? (
                  <LinkButton href={`/products/${l.slug}/write`} icon="star" label={`Write a review of ${l.name}`}>
                    Write a review
                  </LinkButton>
                ) : null}
              </Card>
            ) : (
              props.reviews.map((r) => <ReviewCard review={r} needs={props.needs} reply={props.replies.get(r.id)} profile={props.profiles.get(r.id)} />)
            )}
            {props.hiddenHere ? (
              <article class="removed-note">
                <Icon name="flag" size={20} />
                <div>
                  <p class="strong">{props.hiddenHere === 1 ? 'A review is hidden in your country' : `${props.hiddenHere} reviews are hidden in your country`}</p>
                  <p class="p">A government order told us to hide {props.hiddenHere === 1 ? 'it' : 'them'} here. People in other countries still see {props.hiddenHere === 1 ? 'it' : 'them'}.</p>
                  <p class="small">
                    <a href="/trust/grievance">Legal requests and our Grievance Officer</a>
                  </p>
                </div>
              </article>
            ) : null}
            {(props.removed ?? []).map((note) => (
              <article class="removed-note">
                <Icon name="flag" size={20} />
                <div>
                  <p class="strong">Review removed</p>
                  <p class="p">{note}</p>
                  <p class="small">
                    <a href="/trust/how-we-check">How we check reviews</a>
                  </p>
                </div>
              </article>
            ))}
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
                  <LogoTile name={alt.listing.name} color={alt.listing.logoColor} logo={alt.listing.logo} size="sm" />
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
    <div class="wrap" data-in="">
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
    <div class="wrap" data-in="">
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
                          <td class="num">{r.avg !== null ? `${r.avg.toFixed(1)} (${num(r.count)})` : 'Too few reviews'}</td>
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
              <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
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
        <LogoTile name={alt.name} color={alt.logoColor} logo={alt.logo} />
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
        <VisitButton linkId={props.link} from="alternatives" size="sm" of={alt.name} />
        <LinkButton href={comparePath(props.base.slug, alt.slug)} kind="secondary" size="sm" icon="compare" label={`Compare with ${props.base.name}: ${alt.name}`}>
          Compare with {props.base.name}
        </LinkButton>
      </div>
    </Card>
  );
}

export function ComparePage(props: { items: Ranked[]; category: CategoryRow | undefined; needs: NeedRow[]; links: LinkMap }) {
  const cols = props.items;
  const needs = props.needs.filter((n) => cols.some((c) => enoughAnswers(c.stats?.needs[n.id])));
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
    return enough(r) && p && p.count >= MIN_ANSWERS_SHOWN ? (p.sum / p.count).toFixed(1) : 'Not enough reviews';
  };
  const share = (k: string) => (r: Ranked) => {
    const n = r.stats?.sources[k]?.count ?? 0;
    return `${pct(n, r.stats?.reviewCount ?? 0)}%`;
  };
  return (
    <div class="wrap" data-in="">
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
                    <LogoTile name={c.listing.name} color={c.listing.logoColor} logo={c.listing.logo} size="sm" />
                    <a class="lcard-name" href={`/products/${c.listing.slug}/reviews`}>
                      {c.listing.name}
                    </a>
                    <span class="small">{c.listing.companyName}</span>
                    <VisitButton linkId={props.links.get(c.listing.id)} from="compare" size="sm" of={c.listing.name} />
                    <a class="small" href={`/account/shortlist?add=${c.listing.slug}`} rel="nofollow" aria-label={`Save to shortlist: ${c.listing.name}`}>
                      Save to shortlist
                    </a>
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
            {needs.length ? (
              <tr class="grp">
                <th colspan={span}>
                  <span>Does it do the job?</span>
                </th>
              </tr>
            ) : null}
            {needs.map((n) =>
              row(n.name, (r) => {
                const a = r.stats?.needs[n.id];
                return enoughAnswers(a) ? <WorksFor yes={a.yes} total={a.total} /> : 'Not enough answers';
              }),
            )}
            <tr class="grp">
              <th colspan={span}>
                <span>Ratings</span>
              </th>
            </tr>
            {row('Overall', (r) => (r.avg !== null ? <span class="row row-sm"><Stars rating={r.avg} size={14} /> {r.avg.toFixed(1)}</span> : 'Not enough reviews'))}
            {row('Reviews', (r) => num(r.count))}
            {PARTS.map(([k, label]) => row(label, part(k)))}
            {row('Would recommend (9 or 10)', (r) => (enough(r) ? `${pct(r.stats!.promoters, r.count)}%` : 'Not enough reviews'))}
            <tr class="grp">
              <th colspan={span}>
                <span>Where reviews came from</span>
              </th>
            </tr>
            {row('Organic', share('organic'))}
            {row('Invited by the business', share('invited'))}
            {cols.some((c) => (c.stats?.sources.incentivized?.count ?? 0) > 0) ? row('Incentivized', share('incentivized')) : null}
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

export function SearchPage(props: { q: string; needs: { need: NeedRow; category: CategoryRow }[]; categories: CategoryRow[]; items: Ranked[]; links: LinkMap }) {
  const none = props.q && props.needs.length === 0 && props.categories.length === 0 && props.items.length === 0;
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
      {props.needs.length ? (
        <section class="stack">
          <h2 class="h2">Best for this job</h2>
          <Card>
            <ul class="job-links">
              {props.needs.map(({ need, category }) => (
                <li>
                  <a href={needPath(category, need)}>
                    Best {category.listName} for {need.phrase}
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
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
