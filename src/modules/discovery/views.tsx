/** Buyer screens: B01 home, categories, B02 category, B03 product, B08 alternatives, B14 compare, search. */
import type { Child } from 'hono/jsx';
import { langAttr, to } from '../../platform/lang';
import { formatDate, formatUsd, num } from '../../platform/text';
import { known, type Label, t, tn, tx } from '../../platform/words';
import { Alert, Bar, Card, Chip, Crumbs, Icon, iconName, KeyValue, LinkButton, LogoTile, Own, RatingLine, SelectField, Stars, WorksFor } from '../../views/ui';
import { type CategoryRow, catList, catName, isListed, type ListingRow, needName, needPhrase, type NeedRow, type PricingPlan } from '../catalog';
import { PARTS, REPLY_RATE, type ReplyRow, ReviewCard, type ReviewRow } from '../reviews';
import { avg, comparePath, enoughAnswers, MIN_ANSWERS_SHOWN, MIN_REVIEWS_FOR_AVERAGE, type NeedAnswers, NEEDS, pct, promiseState, type PromiseState, type Tally } from './domain';
import type { Place, Ranked, StatsRow } from './service';

export type LinkMap = Map<string, string>;

function VisitButton(props: { linkId: string | undefined; from: string; size?: 'sm' | 'md' | 'lg'; block?: boolean; label?: string }) {
  if (!props.linkId) return null;
  return (
    <LinkButton href={`/go/${props.linkId}?from=${props.from}`} rel="nofollow noopener" size={props.size} block={props.block} iconRight="external">
      {props.label ?? t('Visit website')}
    </LinkButton>
  );
}

function cityOf(l: ListingRow): string | null {
  return l.attributes.city ?? l.attributes.headOffice?.split(',')[0] ?? null;
}

/** The cheapest plan with a price above zero. */
export const paidFrom = (plans: PricingPlan[]): PricingPlan | undefined => plans.filter((p) => p.priceCents !== null && p.priceCents > 0).sort((a, b) => a.priceCents! - b.priceCents!)[0];

export function priceFrom(plans: PricingPlan[] | undefined): string | null {
  const paid = paidFrom(plans ?? []);
  if (paid) return t('From {price} {unit}', { price: formatUsd(paid.priceCents!), unit: paid.unit });
  if ((plans ?? []).some((p) => p.priceCents === 0)) return t('Free plan available');
  return null;
}

const PROMISE: Record<PromiseState, { label: Label; tone: 'ok' | 'warn' | 'bad' | 'neutral'; icon: 'check' | 'info' | 'x' | 'clock' }> = {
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
      {t(p.label)}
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
          <a class="lcard-name" href={to(`/products/${l.slug}/reviews`)}>
            {l.name}
          </a>
          <span class="lcard-meta">{meta}</span>
          {tile ? null : <RatingLine avg={a} count={count} size={15} />}
        </div>
      </div>
      {tile ? <RatingLine avg={a} count={count} size={15} /> : null}
      <p class="p lcard-tag" lang={langAttr(l.tagline)}>
        {l.tagline}
      </p>
      {answers.length ? (
        <div class="lcard-needs">
          {answers.map(({ n, a: x }) => (
            <WorksFor name={needName(n)} yes={x.yes} total={x.total} />
          ))}
        </div>
      ) : null}
      {l.state === 'claimed' ? (
        <div class="chips">
          <Chip tone="ok" icon="shield">
            {t('Verified business')}
          </Chip>
        </div>
      ) : null}
      <div class="lcard-actions">
        {tile ? (
          <>
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm">
              {t('View')}
            </LinkButton>
            {props.link ? (
              <a class="btn btn-ghost btn-sm" href={`/go/${props.link}?from=${props.from}`} rel="nofollow noopener">
                {t('Visit website')}
                <Icon name="external" size={17} />
              </a>
            ) : null}
          </>
        ) : (
          <>
            <VisitButton linkId={props.link} from={props.from} size="sm" />
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm">
              {t('Read reviews')}
            </LinkButton>
          </>
        )}
        {props.compare ? (
          <label class="compare-check">
            <input type="checkbox" name="p" value={l.slug} data-name={l.name} form="compare-form" />
            {t('Compare')}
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
            {t('Every review checked before it goes live')}
          </span>
          <h1 class="h1-hero">{t('Find the right tool for the job')}</h1>
          <p class="lead">{t('Say what you need. See which products do it, by the people who use them. Always free for buyers.')}</p>
          <form method="get" action={to('/search')} class="big-search" role="search">
            <label class="box">
              <Icon name="search" />
              <span class="visually-hidden">{t('What do you need?')}</span>
              <input type="search" name="q" placeholder={t('What do you need? Try: CRM for a real-estate team')} maxlength={100} />
            </label>
            <button type="submit" class="btn btn-lg">
              {t('Search')}
            </button>
          </form>
          <div class="chips">
            {props.categories.slice(0, 7).map((c) => (
              <a class="pill" href={to(`/categories/${c.slug}`)}>
                {catName(c)}
              </a>
            ))}
          </div>
        </div>
        <div class="hero-side">
          <Card>
            <span class="chip chip-neutral">{t('What happens to every review')}</span>
            <ul class="checklist">
              <li>
                <Icon name="check" /> {t('The writer signs in with a confirmed email')}
              </li>
              <li>
                <Icon name="check" /> {t('A label shows how much we could confirm')}
              </li>
              <li>
                <Icon name="check" /> {t('We screen it for fakes, then a person reads it')}
              </li>
              <li>
                <Icon name="check" /> {t('If we don’t publish it, the writer is told why')}
              </li>
            </ul>
            <Alert tone="teal">{t('Businesses can reply to reviews and report rule breaks. They can never pay to hide or remove an honest review.')}</Alert>
          </Card>
        </div>
      </section>

      {props.needs.length ? (
        <section class="stack" aria-labelledby="jobs">
          <h2 class="h2-lg" id="jobs">
            {t('Start with what you need')}
          </h2>
          <div class="job-grid">
            {props.categories
              .map((cat) => ({ cat, list: props.needs.filter((n) => n.categoryId === cat.id).slice(0, 4) }))
              .filter((g) => g.list.length)
              .map(({ cat, list }) => (
                <Card class="card-tight">
                  <h3 class="h3">{catName(cat)}</h3>
                  <ul class="job-links">
                    {list.map((n) => (
                      <li>
                        <a href={needPath(cat, n)}>
                          <Own text={needName(n)} />
                        </a>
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
            {t('Sell software? Make a promise.')}
          </h2>
          <p>{t('Say what your product does best. When reviewers agree, your page says so and you get a badge for your website. Free.')}</p>
        </div>
        <LinkButton href="/for-businesses#promise" kind="secondary">
          {t('See how it works')}
        </LinkButton>
      </section>

      <section class="stack" aria-labelledby="browse">
        <h2 class="h2-lg" id="browse">
          {t('Browse by category')}
        </h2>
        <div class={`cat-grid cols-${catColumns(props.categories.length)}`}>
          {props.categories.map((c) => (
            <a class="cat-card" href={to(`/categories/${c.slug}`)}>
              <span class="cat-ic">
                <Icon name={iconName(c.icon)} size={20} />
              </span>
              {catName(c)}
            </a>
          ))}
        </div>
      </section>

      {props.top.length ? (
        <section class="stack" aria-labelledby="top">
          <div class="row row-between">
            <h2 class="h2-lg" id="top">
              {t('Highest rated by reviewers')}
            </h2>
            <a href={to('/categories')}>{t('See all categories')}</a>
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
          {t('How NaiView works')}
        </h2>
        <div class="steps-3">
          {[
            [t('Say what you need'), t('Pick what the product must do. We rank the options by how many reviewers say it works for them.')],
            [t('Compare on answers'), t('See who says yes, who says no, and whether each company keeps its promises. Money never changes the order.')],
            [t('Decide and share back'), t('Visit the website, then come back and review what you chose, so the next buyer decides faster.')],
          ].map(([title, d], i) => (
            <Card>
              <span class="step-num">{i + 1}</span>
              <h3 class="h3">{title}</h3>
              <p class="p">{d}</p>
            </Card>
          ))}
        </div>
        <p class="small">
          {t('{reviews} across {products} so far.', { reviews: tn(props.totals.reviews, '{n} published review', '{n} published reviews'), products: tn(props.totals.listings, '{n} product', '{n} products') })}
        </p>
      </section>
    </div>
  );
}

export function CategoriesPage(props: { categories: { c: CategoryRow; n: number }[] }) {
  return (
    <div class="wrap">
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: t('Categories') }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{t('All categories')}</h1>
        <p class="sub">{t('Software and services reviewed by Indian businesses. Pick a category to see products ranked by reviews.')}</p>
      </div>
      <div class="cards cards-cat">
        {props.categories.map(({ c, n }) => (
          <a class="cat-card" href={to(`/categories/${c.slug}`)}>
            <span class="cat-ic">
              <Icon name={iconName(c.icon)} size={20} />
            </span>
            <span class="stack-xs stack">
              {catName(c)}
              <span class="small">{tn(n, '{n} product', '{n} products')}</span>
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
          {t('Previous')}
        </a>
      ) : null}
      <span class="small">
        {t('Page {page} of {pages}', { page: props.page, pages: props.pages })}
      </span>
      {props.page < props.pages ? (
        <a class="btn btn-secondary btn-sm" href={props.href(props.page + 1)} rel="next">
          {t('Next')}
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

const needPath = (category: CategoryRow, need: NeedRow): string => to(`/categories/${category.slug}/best-for/${need.slug}`);

/** The boxes a buyer ticks. With JavaScript the list below reorders at once; without it, a button does the same. */
function NeedPicker(props: { category: CategoryRow; needs: NeedRow[]; filters: CategoryFilters }) {
  const f = props.filters;
  return (
    <Card class="needs-pick">
      <form method="get" action={to(`/categories/${props.category.slug}`)} id="needs-form" class="stack">
        <fieldset class="fs">
          <legend class="h2">{t('What must it do for you?')}</legend>
          <span class="hint">{t('Pick up to {n}. We rank by how many reviewers say it works for them.', { n: NEEDS.pickMax })}</span>
          <div class="picks">
            {props.needs.map((n) => (
              <label class="pick">
                <input type="checkbox" name="need" value={n.slug} checked={f.needs.includes(n.slug)} />
                <span lang={langAttr(needName(n))}>{needName(n)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {f.min ? <input type="hidden" name="min" value={String(f.min)} /> : null}
        {f.free ? <input type="hidden" name="free" value="1" /> : null}
        <button type="submit" class="btn btn-sm self-start" data-js-hide>
          {t('Show the best match')}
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
    return to(p.size ? `/categories/${c.slug}?${p}` : `/categories/${c.slug}`);
  };
  return (
    <div class="wrap">
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: t('Categories'), href: '/categories' }, { name: catName(c) }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{t('Best {list} in India', { list: catList(c) })}</h1>
        <p class="sub">
          {t('Ranked by what reviewers say. Payments never change this order. Updated {date}.', { date: formatDate(props.updated) })}
        </p>
        {props.trustMap ? (
          <p class="small">
            {tx('{map}: where each product stands on satisfaction and market presence.', {
              map: (
                <a href={`/categories/${c.slug}/trust-map`}>
                  {t('{category} Trust Map, {quarter}', { category: catName(c), quarter: props.trustMap })}
                </a>
              ),
            })}
          </p>
        ) : null}
        <p class="small">
          {tx('{questions}, asked and answered by members.', { questions: <a href={`/community/topics/${c.slug}`}>{t('Questions about {list}', { list: catList(c) })}</a> })}
        </p>
      </div>
      {c.description ? (
        <p class="p" lang={langAttr(known(c.description))}>
          {known(c.description)}
        </p>
      ) : null}
      {props.needs.length ? <NeedPicker category={c} needs={props.needs} filters={f} /> : null}
      {/* Tells a screen reader what changed when the list reorders. */}
      <p class="visually-hidden" role="status" id="results-status"></p>
      <div class="stack stack-lg" id="results">
        <div class="list-head">
          {picked.length ? (
            <h2 class="h2-lg">
              {picked.length === 1 ? t('Best for {need}', { need: needPhrase(picked[0]!) }) : picked.length === 2 ? t('Best for both needs') : t('Best for all {n} needs', { n: picked.length })}
            </h2>
          ) : (
            <p class="muted">
              {tn(props.total, '{n} product', '{n} products')} · {tn(props.reviews, '{n} review', '{n} reviews')}
              {f.sort === 'best' ? ` · ${t('newer reviews and stronger proof count for more')}` : ''}
            </p>
          )}
          {picked.length ? (
            <a class="btn btn-ghost btn-sm" href={to(`/categories/${c.slug}`)}>
              {t('Clear needs')}
            </a>
          ) : (
            <form method="get" class="sortbox">
              <SelectField
                id="sort"
                label={t('Sort by')}
                autosubmit
                value={f.sort}
                placeholder={t('Best match')}
                options={[
                  ['reviews', t('Most reviews')],
                  ['rating', t('Highest rated')],
                ]}
              />
              {f.min ? <input type="hidden" name="min" value={String(f.min)} /> : null}
              {f.free ? <input type="hidden" name="free" value="1" /> : null}
              <button type="submit" class="btn btn-secondary btn-sm" data-js-hide>
                {t('Apply')}
              </button>
            </form>
          )}
        </div>
        <div class="two-col side-260">
          <div class="main">
            <form id="compare-form" method="get" action={to('/compare')} hidden></form>
            {props.items.length === 0 ? (
              <Card>
                <p class="p">
                  {picked.length === 1
                    ? t('No product here has {n} answers for this need yet. Pick fewer needs to see more.', { n: NEEDS.minAnswers })
                    : picked.length
                      ? t('No product here has {n} answers for all of these needs yet. Pick fewer needs to see more.', { n: NEEDS.minAnswers })
                      : t('No products match these filters. Clear a filter to see more.')}
                </p>
              </Card>
            ) : (
              props.items.map((it, i) => <ListingCard item={it} rank={f.sort === 'best' ? props.from + i + 1 : undefined} link={props.links.get(it.listing.id)} from="category" compare needs={props.needs} picked={picked} />)
            )}
            {picked.length && props.items.length && props.unranked ? (
              <p class="small">
                {tn(props.unranked, '{n} more product can’t be ranked yet. Each need takes at least {least} answers.', '{n} more products can’t be ranked yet. Each need takes at least {least} answers.', { least: NEEDS.minAnswers })}
              </p>
            ) : null}
            <Pager label={t('Product pages')} page={props.page} pages={props.pages} href={href} />
            <div class="compare-bar" id="compare-bar" hidden>
              <span id="compare-text">{t('Select 2 to 4 products to compare')}</span>
              <button type="submit" class="btn" form="compare-form" id="compare-go">
                {t('Compare now')}
              </button>
            </div>
            <noscript>
              <button type="submit" class="btn btn-secondary" form="compare-form">
                {t('Compare selected')}
              </button>
            </noscript>
          </div>
          <aside class="side">
            <Card label={t('Filters')}>
              <h2 class="h2">{t('Filters')}</h2>
              <form method="get" class="filters">
                {f.sort !== 'best' ? <input type="hidden" name="sort" value={f.sort} /> : null}
                {f.needs.map((n) => (
                  <input type="hidden" name="need" value={n} />
                ))}
                <fieldset>
                  <legend class="h3">{t('Rating')}</legend>
                  <label class="check">
                    <input type="radio" name="min" value="4" checked={f.min === 4} /> {t('{n} stars and up', { n: 4 })}
                  </label>
                  <label class="check">
                    <input type="radio" name="min" value="3" checked={f.min === 3} /> {t('{n} stars and up', { n: 3 })}
                  </label>
                  <label class="check">
                    <input type="radio" name="min" value="0" checked={f.min === 0} /> {t('Any rating')}
                  </label>
                </fieldset>
                <fieldset>
                  <legend class="h3">{t('Price')}</legend>
                  <label class="check">
                    <input type="checkbox" name="free" value="1" checked={f.free} /> {t('Free plan available')}
                  </label>
                </fieldset>
                <div class="row">
                  <button type="submit" class="btn btn-sm">
                    {t('Apply filters')}
                  </button>
                  <a href={to(`/categories/${c.slug}`)} class="btn btn-ghost btn-sm">
                    {t('Clear all')}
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
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: catName(c), href: `/categories/${c.slug}` }, { name: needName(need) }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{t('Best {list} for {need} in India', { list: catList(c), need: needPhrase(need) })}</h1>
        <p class="sub">
          {best
            ? tn(props.answers, 'Ranked by {n} answer to one question: does it work for you? Updated {date}.', 'Ranked by {n} answers to one question: does it work for you? Updated {date}.', { date: formatDate(props.updated) })
            : t('Reviewers haven’t answered enough yet. A product shows here once {n} of them have said whether it works.', { n: NEEDS.minAnswers })}
        </p>
      </div>
      {best ? (
        <section class="winner" aria-label={t('Best result')}>
          <LogoTile name={best.listing.name} color={best.listing.logoColor} logo={best.listing.logo} size="lg" />
          <div class="stack stack-xs grow">
            <h2 class="winner-name">{best.listing.name}</h2>
            <p class="winner-line">
              {props.ranked > 1
                ? tx('{need}: works for {yes} of {total} reviewers, the best result of the {n} here.', {
                    need: <Own text={needName(need)} />, yes: <strong>{num(answersOf(best).yes)}</strong>, total: num(answersOf(best).total), n: num(props.ranked),
                  })
                : tx('{need}: works for {yes} of {total} reviewers.', { need: <Own text={needName(need)} />, yes: <strong>{num(answersOf(best).yes)}</strong>, total: num(answersOf(best).total) })}
            </p>
          </div>
          <LinkButton href={`/products/${best.listing.slug}/reviews`}>{t('See {name}', { name: best.listing.name })}</LinkButton>
        </section>
      ) : null}
      {items.length ? (
        <section class="stack stack-sm" aria-labelledby="all">
        <h2 class="h2" id="all">
          {items.length === 1 ? t('The only one so far') : t('All {n}, in order', { n: num(items.length) })}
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
                    <a class="lcard-name" href={to(`/products/${it.listing.slug}/reviews`)}>
                      {it.listing.name}
                    </a>
                    <span class="small">{it.avg !== null ? tn(it.count, '{avg} stars from {n} review', '{avg} stars from {n} reviews', { avg: it.avg.toFixed(1) }) : tn(it.count, '{n} review', '{n} reviews')}</span>
                  </div>
                </div>
                <WorksFor yes={a.yes} total={a.total} />
                <span class="rank-promise">{it.listing.promises.includes(need.id) ? <PromiseChip state={promiseState(a)} /> : <span class="small">{t('No promise made')}</span>}</span>
                <LinkButton href={`/products/${it.listing.slug}/reviews`} kind="secondary" label={t('Read reviews of {name}', { name: it.listing.name })}>
                  {t('Read reviews')}
                </LinkButton>
              </li>
            );
          })}
        </ol>
        </section>
      ) : null}
      {props.ranked > items.length ? (
        <LinkButton href={`/categories/${c.slug}?need=${need.slug}`} kind="secondary">
          {t('See all {n}', { n: num(props.ranked) })}
        </LinkButton>
      ) : null}
      {props.others.length ? (
        <Card>
          <h2 class="h2">{t('Need more than this?')}</h2>
          <p class="p">{t('Add another need and we’ll rank the same products for both.')}</p>
          <div class="picks">
            {props.others.map((n) => (
              <a class="pill" href={to(`/categories/${c.slug}?need=${need.slug}&need=${n.slug}`)} rel="nofollow">
                + <Own text={needName(n)} />
              </a>
            ))}
          </div>
        </Card>
      ) : null}
      <Card>
        <h2 class="h2">{t('How this list is made')}</h2>
        <p class="p">
          {tx('Every reviewer is asked whether “{need}” works for them, and the order comes from those answers. A product with only a few answers is held closer to the average, so it can’t jump to the top. Companies can’t pay to move up.', { need: <Own text={needName(need)} /> })}
        </p>
        <a href="/trust/how-we-check">{t('How we check reviews')}</a>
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
        <h2 class="h2">{t('Does it do the job?')}</h2>
        <p class="small">{t('What reviewers said, need by need.')}</p>
      </div>
      <ul class="job-rows">
        {rows.map(({ n, a, promised: p }) => (
          <li>
            <a class="job-name" href={needPath(props.category, n)}>
              <Own text={needName(n)} />
            </a>
            {enoughAnswers(a) ? <WorksFor yes={a.yes} total={a.total} /> : <span class="small">{t('Not enough answers yet')}</span>}
            <span class="job-chip">{p ? <PromiseChip state={promiseState(a)} /> : null}</span>
          </li>
        ))}
      </ul>
      {promised ? (
        <p class="small">
          {tn(promised, '{company} made the promise marked here. Only reviewers’ answers decide whether a promise is kept.', '{company} made the {n} promises marked here. Only reviewers’ answers decide whether a promise is kept.', { company: l.companyName })}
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
    const text = t('{yes} of {total}', { yes: num(x.yes), total: num(x.total) });
    return share(x) > share(other) ? <strong>{text}</strong> : text;
  };
  return (
    <Card>
      <h2 class="h2">{t('Next to {name}', { name: r.name })}</h2>
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col">{t('Need')}</th>
              <th scope="col">{props.listing.name}</th>
              <th scope="col">{r.name}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ n, a, b }) => (
              <tr>
                <th scope="row" lang={langAttr(needName(n))}>
                  {needName(n)}
                </th>
                <td>{cell(a, b)}</td>
                <td>{cell(b, a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <a href={to(comparePath(props.listing.slug, r.slug))}>
        {t('Compare {a} and {b}', { a: props.listing.name, b: r.name })}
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
        <h2 class="h2">{t('Ratings')}</h2>
        <p class="p">
          {count === 0 ? t('{name} has no published reviews yet.', { name: props.name }) : tn(count, '{name} has {n} published review.', '{name} has {n} published reviews.', { name: props.name })}{' '}
          {t('A rating shows once there are 3 reviews, so one opinion can’t decide it.')}
        </p>
      </Card>
    );
  }
  const a = avg(s.ratingSum, count)!;
  return (
    <Card id="ratings">
      <h2 class="h2">{t('Ratings')}</h2>
      <div class="ratings">
        <div class="ratings-big">
          <span class="num">{a.toFixed(1)}</span>
          <Stars rating={a} size={18} />
          <span class="small">{tn(count, 'From {n} review', 'From {n} reviews')}</span>
        </div>
        <div class="ratings-bars" aria-label={t('Star counts')}>
          {[5, 4, 3, 2, 1].map((n) => {
            const k = s.starCounts[n - 1] ?? 0;
            const inner = (
              <>
                <span>{t('{n} stars', { n })}</span>
                <Bar pct={pct(k, count)} />
                <span class="tnum">{pct(k, count)}%</span>
              </>
            );
            // A bar opens the reviews with those stars (section 52); an empty one has nothing to open.
            return k ? (
              <a class="r" href={to(`/products/${props.slug}/reviews?rating=${n}#reviews`)} aria-label={tn(k, '{stars} stars {share}%: show the {n} review', '{stars} stars {share}%: show the {n} reviews', { stars: n, share: pct(k, count) })}>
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
                return [known(label), p && p.count >= MIN_ANSWERS_SHOWN ? (p.sum / p.count).toFixed(1) : '—'];
              }),
              [t('Would recommend (9 or 10)'), count >= MIN_ANSWERS_SHOWN ? `${pct(s.promoters, count)}%` : '—'],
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
  const rows: [string, Label][] = [
    ['organic', 'Organic'],
    ['invited', 'Invited'],
    ...(incentivized ? ([['incentivized', 'Incentivized']] as [string, Label][]) : []),
  ];
  // Section 52: when some reviews were incentivized, the average without them, once 3 others exist.
  const rest = ['organic', 'invited'].map((k) => s?.sources[k] ?? { sum: 0, count: 0 });
  const restN = rest.reduce((a, x) => a + x.count, 0);
  const without = incentivized && restN >= 3 ? { n: restN, avg: rest.reduce((a, x) => a + x.sum, 0) / restN } : null;
  return (
    <Card>
      <h2 class="h2">{t('How this rating is made')}</h2>
      <p class="small">
        {t('Organic: the writer came on their own. Invited: the business asked them to write.')}
        {incentivized ? ` ${t('Incentivized: NaiView thanked them with a small reward, whatever stars they gave.')}` : ''}
      </p>
      {rows.map(([k, label]) => {
        const src = s?.sources[k];
        const n = src?.count ?? 0;
        return (
          <div class="source-row">
            <span>{t(label)}</span>
            <Bar pct={pct(n, count)} tone="teal" />
            <span class="tnum">
              {n} {n >= 3 && src ? `· ${(src.sum / n).toFixed(1)}★` : ''}
            </span>
          </div>
        );
      })}
      {without ? <p class="small">{tn(without.n, 'Without incentivized reviews: {avg}★ from {n} review.', 'Without incentivized reviews: {avg}★ from {n} reviews.', { avg: without.avg.toFixed(1) })}</p> : null}
      <KeyValue rows={[[t('Reviews with proof of use'), `${pct(s?.verifiedCount ?? 0, count)}%`]]} />
      <a href="/trust/how-we-check#counting">{t('How we count')}</a>
    </Card>
  );
}

/** Section 52: parts, recommend and thumbs for the filtered reviews, with the same thresholds as the whole page. */
function SubsetNumbers(props: { of: Tally; features: string[] }) {
  const all = props.of;
  const rows: [string, Child][] = [
    ...PARTS.flatMap(([k, label]): [string, Child][] => {
      const p = all.parts[k];
      return p && p.count >= MIN_ANSWERS_SHOWN ? [[known(label), t('{avg} from {n}', { avg: (p.sum / p.count).toFixed(1), n: p.count })]] : [];
    }),
    ...(all.reviewCount >= MIN_ANSWERS_SHOWN ? ([[t('Would recommend (9 or 10)'), `${pct(all.promoters, all.reviewCount)}%`]] as [string, Child][]) : []),
    ...props.features.flatMap((x): [string, Child][] => {
      const v = all.features[x];
      return v && v.total >= MIN_ANSWERS_SHOWN ? [[x, t('Liked by {share}% of {n}', { share: pct(v.yes, v.total), n: v.total })]] : [];
    }),
  ];
  if (!rows.length) return <p class="small">{t('Too few answers in these reviews to show parts or recommend: each needs {n}.', { n: MIN_ANSWERS_SHOWN })}</p>;
  return (
    <details>
      <summary class="small strong">{t('In these reviews: parts, recommend and features')}</summary>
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
] as const satisfies [string, Label, string[]][];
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
    return to(`/products/${l.slug}/reviews${q ? `?${q}` : ''}#reviews`);
  };
  return (
    <div class="wrap">
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: catName(props.category), href: `/categories/${props.category.slug}` }, { name: l.name }]} />
      {l.state === 'suspended' ? <Alert tone="bad" title={t('This listing is under review')}>{t('NaiView is checking this business. Its reviews stay visible, and new reviews are paused.')}</Alert> : null}
      {props.alert ? <Alert tone="warn" title={t('Consumer alert')}><Own text={props.alert} /></Alert> : null}
      {l.state === 'discontinued' ? (
        <Alert tone="warn" title={t('No longer sold')}>
          <p>{t('Its reviews stay for reference. It’s left out of rankings and search.')}</p>
          <p>
            <a href={to(`/products/${l.slug}/alternatives`)}>{t('See alternatives')}</a>
          </p>
        </Alert>
      ) : null}
      <Card>
        <div class="phero">
          <div class="phero-main">
            <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="lg" />
            <div class="phero-body">
              <div class="phero-name">
                <h1>{t('{name} reviews', { name: l.name })}</h1>
                {l.state === 'claimed' ? (
                  <Chip tone="ok" icon="shield">
                    {t('Verified business')}
                  </Chip>
                ) : null}
              </div>
              <p class="sub">
                {tx('{tagline} By {company}.', { tagline: <Own text={l.tagline} />, company: [l.companyName, cityOf(l)].filter(Boolean).join(', ') })}
              </p>
              <RatingLine avg={a} count={count} />
              <p class="small">
                {a !== null
                  ? tn(count, '{name} has {avg} out of 5 from {n} review on NaiView', '{name} has {avg} out of 5 from {n} reviews on NaiView', { name: l.name, avg: a.toFixed(1) })
                  : tn(count, '{name} has {n} review on NaiView', '{name} has {n} reviews on NaiView', { name: l.name })}
                {priceFrom(plans) ? `, ${priceFrom(plans)!.toLowerCase()}` : ''}. {t('Last updated {date}.', { date: formatDate(l.updatedAt) })}
              </p>
            </div>
          </div>
          <div class="phero-side">
            <VisitButton linkId={props.visit} from="listing" size="lg" block />
            {isListed(l) ? (
              <LinkButton href={`/products/${l.slug}/write`} kind="secondary" size="lg" block icon="star">
                {t('Write a review')}
              </LinkButton>
            ) : null}
            <div class="phero-links">
              <LinkButton href={`/products/${l.slug}/alternatives`} kind="ghost" size="sm" icon="compare">
                {t('Alternatives')}
              </LinkButton>
              {isListed(l) ? (
                <LinkButton href={`/account/shortlist?add=${l.slug}`} kind="ghost" size="sm" icon="plus" rel="nofollow">
                  {t('Save to shortlist')}
                </LinkButton>
              ) : null}
              {props.demo ? (
                <LinkButton href={`/products/${l.slug}/demo`} kind="ghost" size="sm" rel="nofollow">
                  {t('Ask for a demo')}
                </LinkButton>
              ) : null}
              {l.state === 'unclaimed' ? (
                <LinkButton href={`/business/claim/${l.slug}`} kind="ghost" size="sm" icon="shield">
                  {t('Is this your business? Claim it free')}
                </LinkButton>
              ) : null}
            </div>
            {props.visit ? (
              <p class="small">{t('Visit website opens {domain}. NaiView may earn a referral fee; it never changes ratings or rank.', { domain: l.websiteDomain })}</p>
            ) : null}
          </div>
        </div>
      </Card>

      <nav class="tabs" aria-label={t('On this page')}>
        <a href="#ratings" class="on">
          {t('Reviews')} ({num(count)})
        </a>
        {props.questions || isListed(l) ? <a href={`/products/${l.slug}/questions`}>{t('Questions')} ({num(props.questions ?? 0)})</a> : null}
        {plans.length ? <a href="#pricing">{t('Pricing')}</a> : null}
        {attrs.features?.length ? <a href="#features">{t('Features')}</a> : null}
        <a href={to(`/products/${l.slug}/alternatives`)}>{t('Alternatives')}</a>
        <a href="#company">{t('Company')}</a>
      </nav>

      <div class="two-col">
        <div class="main">
          <JobCard listing={l} category={props.category} needs={props.needs} stats={s} />
          {props.alternatives[0] ? <NextToCard listing={l} stats={s} rival={props.alternatives[0]} needs={props.needs} /> : null}
          <RatingsCard stats={s} name={l.name} slug={l.slug} />
          {props.checked?.length ? (
            <Card label={t('Checked by NaiView')}>
              <h2 class="h3">{t('Checked by NaiView')}</h2>
              <ul class="small-list">
                {props.checked.map((n) => (
                  <li lang={langAttr(n)}>{n}</li>
                ))}
              </ul>
              <p class="small">{t('A buyer showed this page was out of date and we checked their source. The note goes when {company} updates its details.', { company: l.companyName })}</p>
            </Card>
          ) : null}
          {plans.length ? (
            <Card id="pricing">
              <div class="card-head">
                <h2 class="h2">{t('Pricing')}</h2>
                {l.pricing?.checkedAt ? <span class="small">{t('Prices from {company} · checked {date}', { company: l.companyName, date: formatDate(new Date(l.pricing.checkedAt)) })}</span> : null}
              </div>
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>{t('Plan')}</th>
                      <th>{t('Price')}</th>
                      <th>{t('Best for')}</th>
                      <th>{t('Trial')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr>
                        <td class="strong" lang={langAttr(p.name)}>
                          {p.name}
                        </td>
                        <td>{p.priceCents === null ? t('Custom quote') : p.priceCents === 0 ? '$0' : [formatUsd(p.priceCents), ' ', <Own text={p.unit} />]}</td>
                        <td lang={langAttr(p.bestFor)}>{p.bestFor}</td>
                        <td>{p.trialDays ? t('{n} days', { n: p.trialDays }) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p class="small">
                {t('Prices in US dollars. Indian businesses with a GSTIN pay 18% GST on top.')} <a href={to(`/products/${l.slug}/pricing`)}>{t('Full {name} pricing', { name: l.name })}</a> · <a href={`/account/suggestions?fix=${l.slug}#fix`}>{t('Suggest a fix')}</a>
              </p>
            </Card>
          ) : null}
          {attrs.features?.length ? (
            <Card id="features">
              <h2 class="h2">{t('Features')}</h2>
              <ul class="checklist feature-grid">
                {attrs.features.map((x) => {
                  const v = s?.features[x];
                  return (
                    <li>
                      <Icon name="check" />
                      <span>
                        <Own text={x} />
                        {v && v.total >= MIN_ANSWERS_SHOWN ? <span class="small"> · {t('liked by {share}% of {n}', { share: pct(v.yes, v.total), n: v.total })}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}

          <section class="stack" id="reviews" aria-labelledby="reviews-h">
            <h2 class="h2-lg" id="reviews-h">
              {t('Reviews')} ({props.total !== count ? t('{yes} of {total}', { yes: num(props.total), total: num(count) }) : num(props.total)})
            </h2>
            {fa !== null ? (
              <p class="small">
                {t('These {n} reviews average {these}★, against {every}★ for all {all}.', { n: num(props.total), these: fa.toFixed(1), every: a!.toFixed(1), all: num(count) })}
              </p>
            ) : null}
            {props.subset && props.subset.reviewCount > 0 ? <SubsetNumbers of={props.subset} features={attrs.features ?? []} /> : null}
            <form method="get" action={to(`/products/${l.slug}/reviews#reviews`)} class="filterbar filterbar-fill">
              <SelectField
                id="sort"
                label={t('Sort')}
                autosubmit
                value={f.sort === 'recent' ? '' : f.sort}
                placeholder={t('Most recent')}
                options={[
                  ['helpful', t('Most helpful')],
                  ['highest', t('Highest rated')],
                  ['lowest', t('Lowest rated')],
                ]}
              />
              <SelectField
                id="source"
                label={t('Source')}
                autosubmit
                value={f.source}
                placeholder={t('All sources')}
                options={[
                  ['organic', t('Organic only')],
                  ['invited', t('Invited by the business')],
                  ...((s?.sources.incentivized?.count ?? 0) > 0 || f.source === 'incentivized' ? ([['incentivized', t('Incentivized')]] as [string, string][]) : []),
                ]}
              />
              <SelectField id="rating" label={t('Stars')} autosubmit value={f.rating ? String(f.rating) : ''} placeholder={t('All stars')} options={[5, 4, 3, 2, 1].map((n) => [String(n), t('{n} stars', { n })] as [string, string])} />
              <SelectField id="verified" label={t('Proof')} autosubmit value={f.verified ? '1' : ''} placeholder={t('All reviews')} options={[['1', t('With proof of use')]]} />
              <SelectField id="size" label={t('Company size')} autosubmit value={f.size} placeholder={t('All sizes')} options={REVIEW_SIZES.map(([k, label]) => [k, t(label)] as [string, string])} />
              <button type="submit" class="btn btn-secondary" data-js-hide>
                {t('Apply')}
              </button>
            </form>
            {props.reviews.length === 0 ? (
              <Card>
                <p class="p">{count === 0 ? (isListed(l) ? t('Be the first to review {name}.', { name: l.name }) : t('{name} has no reviews.', { name: l.name })) : t('No reviews match these filters.')}</p>
                {isListed(l) ? (
                  <LinkButton href={`/products/${l.slug}/write`} icon="star">
                    {t('Write a review')}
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
                  <p class="strong">{props.hiddenHere === 1 ? t('A review is hidden in your country') : t('{n} reviews are hidden in your country', { n: props.hiddenHere })}</p>
                  <p class="p">{props.hiddenHere === 1 ? t('A government order told us to hide it here. People in other countries still see it.') : t('A government order told us to hide them here. People in other countries still see them.')}</p>
                  <p class="small">
                    <a href="/trust/grievance">{t('Legal requests and our Grievance Officer')}</a>
                  </p>
                </div>
              </article>
            ) : null}
            {(props.removed ?? []).map((note) => (
              <article class="removed-note">
                <Icon name="flag" size={20} />
                <div>
                  <p class="strong">{t('Review removed')}</p>
                  <p class="p" lang={langAttr(note)}>
                    {note}
                  </p>
                  <p class="small">
                    <a href="/trust/how-we-check">{t('How we check reviews')}</a>
                  </p>
                </div>
              </article>
            ))}
            <Pager label={t('Review pages')} page={f.page} pages={pages} href={qs} />
          </section>
        </div>
        <aside class="side">
          <Card id="company">
            <h2 class="h2">{t('Company')}</h2>
            <KeyValue
              rows={[
                [t('Company'), l.companyName],
                ...(attrs.founded ? [[t('Founded'), String(attrs.founded)] as [string, Child]] : []),
                ...(attrs.headOffice ? [[t('Head office'), <Own text={attrs.headOffice} />] as [string, Child]] : []),
                ...(attrs.teamSize ? [[t('Team size'), attrs.teamSize] as [string, Child]] : []),
                ...(attrs.languages?.length ? [[t('Languages'), <Own text={attrs.languages.join(', ')} />] as [string, Child]] : []),
                ...(attrs.supportHours ? [[t('Support'), <Own text={attrs.supportHours} />] as [string, Child]] : []),
                ...(props.replyRate !== null
                  ? [
                      [
                        t('Replies to reviews'),
                        <>
                          {t('{share}% within {n} days', { share: props.replyRate, n: REPLY_RATE.graceDays })}
                          <span class="kv-note">{t('Last 12 months')}</span>
                        </>,
                      ] as [string, Child],
                    ]
                  : []),
                [t('Website'), l.websiteDomain],
              ]}
            />
          </Card>
          <SourcesCard stats={s} />
          {attrs.integrations?.length ? (
            <Card>
              <h2 class="h2">{t('Integrations')}</h2>
              <div class="chips">
                {attrs.integrations.map((x) => (
                  <Chip>{x}</Chip>
                ))}
              </div>
            </Card>
          ) : null}
          {props.alternatives.length ? (
            <Card>
              <h2 class="h2">{t('Compare with')}</h2>
              {props.alternatives.slice(0, 4).map((alt) => (
                <a class="row row-sm" href={to(comparePath(l.slug, alt.listing.slug))}>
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
    <div class="wrap">
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: catName(props.category), href: `/categories/${props.category.slug}` }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: t('Alternatives') }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{t('Best {name} alternatives', { name: l.name })}</h1>
        <p class="sub">{t('Other {list} that reviewers compare with {name}, ranked by reviews. Payments never change this order.', { list: catList(props.category), name: l.name })}</p>
      </div>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">{t('No alternatives in this category yet.')}</p>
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
  const priceOf = (p: PricingPlan) => (p.priceCents === null ? t('Custom quote') : p.priceCents === 0 ? '$0' : formatUsd(p.priceCents));
  const rows = [props.item, ...props.peers].sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0) || b.count - a.count);
  return (
    <div class="wrap">
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: catName(props.category), href: `/categories/${props.category.slug}` }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: t('Pricing') }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{t('{name} pricing', { name: l.name })}</h1>
        <p class="sub">
          {checked ? t('Plans and prices published by {company}, in US dollars, checked {date}.', { company: l.companyName, date: checked }) : t('Plans and prices published by {company}, in US dollars.', { company: l.companyName })} {t('Indian businesses with a GSTIN pay 18% GST on top.')}
        </p>
      </div>
      {props.stale ? <Alert tone="warn">{t('These prices were checked more than 90 days ago. Confirm them with {company} before you buy.', { company: l.companyName })}</Alert> : null}
      <div class="two-col">
        <div class="main">
          <div class="plan-grid">
            {plans.map((p) => (
              <Card class="plan-card">
                <h2 class="h3" lang={langAttr(p.name)}>
                  {p.name}
                </h2>
                <p class="plan-price">
                  {priceOf(p)}
                  {p.priceCents !== null ? <span class="small" lang={langAttr(p.unit)}> {p.unit}</span> : null}
                </p>
                <p class="small">{tx('Best for: {who}', { who: <Own text={p.bestFor} /> })}</p>
                {p.trialDays ? <Chip tone="ok">{t('{n}-day free trial', { n: p.trialDays })}</Chip> : null}
              </Card>
            ))}
          </div>
          <Card>
            <h2 class="h2">{t('Quick answers')}</h2>
            <KeyValue
              rows={[
                [t('Starting price'), priceFrom(plans) ?? t('Custom quote only')],
                [t('Free plan'), plans.some((p) => p.priceCents === 0) ? t('Yes') : t('No')],
                [t('Free trial'), trial ? t('Yes, {n} days', { n: trial }) : t('No')],
                [t('Custom quote for large teams'), plans.some((p) => p.priceCents === null) ? t('Yes') : t('No')],
                ['GST', t('18% on top for Indian businesses with a GSTIN')],
              ]}
            />
          </Card>
          {props.peers.length ? (
            <Card>
              <h2 class="h2">
                {t('{name} prices next to other {list}', { name: l.name, list: catList(props.category) })}
              </h2>
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th scope="col">{t('Product')}</th>
                      <th scope="col">{t('Starting price')}</th>
                      <th scope="col" class="hide-phone">{t('Free plan')}</th>
                      <th scope="col" class="hide-phone">{t('Free trial')}</th>
                      <th scope="col" class="num">{t('Rating')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const ps = r.listing.pricing?.plans ?? [];
                      const days = Math.max(0, ...ps.map((p) => p.trialDays ?? 0));
                      const me = r.listing.id === l.id;
                      return (
                        <tr class={me ? 'row-current' : ''} aria-current={me ? 'true' : undefined}>
                          <th scope="row">{me ? r.listing.name : <a href={to(`/products/${r.listing.slug}/${ps.length ? 'pricing' : 'reviews'}`)}>{r.listing.name}</a>}</th>
                          <td>{priceFrom(ps) ?? (ps.length ? t('Custom quote') : t('Not published'))}</td>
                          <td class="hide-phone">{ps.length ? (ps.some((p) => p.priceCents === 0) ? t('Yes') : t('No')) : '—'}</td>
                          <td class="hide-phone">{days ? t('{n} days', { n: days }) : ps.length ? t('No') : '—'}</td>
                          <td class="num">{r.avg !== null ? `${r.avg.toFixed(1)} (${num(r.count)})` : t('Too few reviews')}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p class="small">{t('Ratings come only from checked reviews. Products with fewer than 3 reviews show no rating.')}</p>
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card>
            <div class="row">
              <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
              <div class="stack-xs stack grow">
                <a class="strong" href={to(`/products/${l.slug}/reviews`)}>
                  {l.name}
                </a>
                <span class="small">{l.companyName}</span>
              </div>
            </div>
            <RatingLine avg={props.item.avg} count={props.item.count} size={15} />
            <KeyValue rows={[[t('Value for money'), value && value.count >= 3 ? tn(value.count, '{avg} of 5 ({n} rating)', '{avg} of 5 ({n} ratings)', { avg: avg(value.sum, value.count)!.toFixed(1) }) : t('Not enough ratings yet')]]} />
            <div class="stack stack-sm">
              <VisitButton linkId={props.link} from="pricing" block label={t('See prices on {domain}', { domain: l.websiteDomain })} />
              <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" block>
                {tn(props.item.count, 'Read {n} review', 'Read {n} reviews')}
              </LinkButton>
              <LinkButton href={`/products/${l.slug}/alternatives`} kind="ghost" block>
                {t('Compare alternatives')}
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
          <a class="lcard-name" href={to(`/products/${alt.slug}/reviews`)}>
            {alt.name}
          </a>
          <span class="lcard-meta">{alt.companyName}</span>
          <RatingLine avg={props.item.avg} count={props.item.count} size={15} />
        </div>
      </div>
      <p class="p" lang={langAttr(alt.tagline)}>
        {alt.tagline}
      </p>
      <div class="lcard-actions">
        <VisitButton linkId={props.link} from="alternatives" size="sm" />
        <LinkButton href={comparePath(props.base.slug, alt.slug)} kind="secondary" size="sm" icon="compare">
          {t('Compare with {name}', { name: props.base.name })}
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
    return enough(r) && p && p.count >= MIN_ANSWERS_SHOWN ? (p.sum / p.count).toFixed(1) : t('Not enough reviews');
  };
  const share = (k: string) => (r: Ranked) => {
    const n = r.stats?.sources[k]?.count ?? 0;
    return `${pct(n, r.stats?.reviewCount ?? 0)}%`;
  };
  return (
    <div class="wrap">
      <Crumbs items={[{ name: t('Home'), href: '/' }, ...(props.category ? [{ name: catName(props.category), href: `/categories/${props.category.slug}` }] : []), { name: t('Compare') }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{cols.map((c) => c.listing.name).join(' vs ')}</h1>
        <p class="sub">{t('Side by side from reviews on NaiView. Sponsored spots never appear on compare pages.')}</p>
      </div>
      <div class="cmp-wrap">
        <table class={`cmp ${cols.length > 2 ? 'cmp-many' : ''}`}>
          <thead>
            <tr>
              <th>
                <span class="visually-hidden">{t('Compare')}</span>
              </th>
              {cols.map((c) => (
                <th>
                  <div class="stack stack-sm">
                    <LogoTile name={c.listing.name} color={c.listing.logoColor} logo={c.listing.logo} size="sm" />
                    <a class="lcard-name" href={to(`/products/${c.listing.slug}/reviews`)}>
                      {c.listing.name}
                    </a>
                    <span class="small">{c.listing.companyName}</span>
                    <VisitButton linkId={props.links.get(c.listing.id)} from="compare" size="sm" />
                    <a class="small" href={`/account/shortlist?add=${c.listing.slug}`} rel="nofollow">
                      {t('Save to shortlist')}
                    </a>
                    {cols.length > 2 ? (
                      <a class="small" href={to(comparePath(...cols.filter((x) => x !== c).map((x) => x.listing.slug)))}>
                        {t('Remove {name}', { name: c.listing.name })}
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
                  <span>{t('Does it do the job?')}</span>
                </th>
              </tr>
            ) : null}
            {needs.map((n) =>
              row(needName(n), (r) => {
                const a = r.stats?.needs[n.id];
                return enoughAnswers(a) ? <WorksFor yes={a.yes} total={a.total} /> : t('Not enough answers');
              }),
            )}
            <tr class="grp">
              <th colspan={span}>
                <span>{t('Ratings')}</span>
              </th>
            </tr>
            {row(t('Overall'), (r) => (r.avg !== null ? <span class="row row-sm"><Stars rating={r.avg} size={14} /> {r.avg.toFixed(1)}</span> : t('Not enough reviews')))}
            {row(t('Reviews'), (r) => num(r.count))}
            {PARTS.map(([k, label]) => row(known(label), part(k)))}
            {row(t('Would recommend (9 or 10)'), (r) => (enough(r) ? `${pct(r.stats!.promoters, r.count)}%` : t('Not enough reviews')))}
            <tr class="grp">
              <th colspan={span}>
                <span>{t('Where reviews came from')}</span>
              </th>
            </tr>
            {row(t('Organic'), share('organic'))}
            {row(t('Invited by the business'), share('invited'))}
            {cols.some((c) => (c.stats?.sources.incentivized?.count ?? 0) > 0) ? row(t('Incentivized'), share('incentivized')) : null}
            {row(t('With proof of use'), (r) => `${pct(r.stats?.verifiedCount ?? 0, r.count)}%`)}
            <tr class="grp">
              <th colspan={span}>
                <span>{t('Pricing and company')}</span>
              </th>
            </tr>
            {row(t('Starting price'), (r) => priceFrom(r.listing.pricing?.plans) ?? t('Not published'))}
            {row(t('Free trial'), (r) => {
              const plan = (r.listing.pricing?.plans ?? []).find((p) => p.trialDays);
              return plan ? t('{n} days', { n: plan.trialDays! }) : t('No');
            })}
            {row(t('Head office'), (r) => <Own text={r.listing.attributes.headOffice ?? '—'} />)}
            {row(t('Languages'), (r) => <Own text={r.listing.attributes.languages?.join(', ') ?? '—'} />)}
            {row(t('Business status'), (r) => (r.listing.state === 'claimed' ? t('Verified business') : t('Not claimed yet')))}
          </tbody>
        </table>
      </div>
      <p class="small">{t('A group with fewer than 3 reviews shows “Not enough reviews”, so one opinion can’t decide a comparison.')}</p>
    </div>
  );
}

export function ComparePicker(props: { categories: CategoryRow[]; category?: string; listings: Place[]; error?: string; a?: string; b?: string }) {
  const options = props.listings.map((l) => [l.slug, l.name] as [string, string]);
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: t('Home'), href: '/' }, { name: t('Compare') }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{t('Compare products')}</h1>
        <p class="sub">{t('Pick a category, then two products, to see their ratings, review sources and prices side by side.')}</p>
      </div>
      <Card>
        {props.error ? <Alert tone="bad" role="alert">{props.error}</Alert> : null}
        <form method="get" action={to('/compare')} class="stack">
          <SelectField id="category" label={t('Category')} autosubmit options={props.categories.map((c) => [c.slug, catName(c)] as [string, string])} value={props.category} />
          {props.category ? (
            <>
              <div class="fields">
                <SelectField id="pa" label={t('First product')} options={options} value={props.a} />
                <SelectField id="pb" label={t('Second product')} options={options} value={props.b} />
              </div>
              <div class="form-actions">
                <button type="submit" class="btn" name="go" value="1">
                  {t('Compare')}
                </button>
              </div>
            </>
          ) : (
            <div class="form-actions" data-js-hide>
              <button type="submit" class="btn">
                {t('Show products')}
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
      <form method="get" action={to('/search')} class="big-search" role="search">
        <label class="box">
          <Icon name="search" />
          <span class="visually-hidden">{t('Search NaiView')}</span>
          <input type="search" name="q" value={props.q} placeholder={t('Search products, services, categories')} maxlength={100} autofocus={!props.q} />
        </label>
        <button type="submit" class="btn btn-lg">
          {t('Search')}
        </button>
      </form>
      {props.q ? <h1 class="h1">{t('Results for “{q}”', { q: props.q })}</h1> : <h1 class="h1">{t('Search NaiView')}</h1>}
      {none ? <Alert tone="info">{t('Nothing matches “{q}”. Check the spelling, try a shorter word, or browse categories.', { q: props.q })}</Alert> : null}
      {props.needs.length ? (
        <section class="stack">
          <h2 class="h2">{t('Best for this job')}</h2>
          <Card>
            <ul class="job-links">
              {props.needs.map(({ need, category }) => (
                <li>
                  <a href={needPath(category, need)}>
                    {t('Best {list} for {need}', { list: catList(category), need: needPhrase(need) })}
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
      {props.categories.length ? (
        <section class="stack">
          <h2 class="h2">{t('Categories')}</h2>
          <div class="cards cards-cat">
            {props.categories.map((c) => (
              <a class="cat-card" href={to(`/categories/${c.slug}`)}>
                <span class="cat-ic">
                  <Icon name={iconName(c.icon)} size={20} />
                </span>
                {catName(c)}
              </a>
            ))}
          </div>
        </section>
      ) : null}
      {props.items.length ? (
        <section class="stack">
          <h2 class="h2">{t('Products and services')}</h2>
          {props.items.map((it) => (
            <ListingCard item={it} link={props.links.get(it.listing.id)} from="listing" />
          ))}
        </section>
      ) : null}
      {!props.q ? (
        <LinkButton href="/categories" kind="secondary" icon="grid">
          {t('Browse all categories')}
        </LinkButton>
      ) : null}
    </div>
  );
}
