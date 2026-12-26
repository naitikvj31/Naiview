/** Public award pages: the awards and winners (W02) and a badge's check page (W05). */
import { formatDate, num, plural } from '../../platform/text';
import { Button, Card, Chip, Crumbs, Icon, LinkButton } from '../../views/ui';
import type { CategoryRow } from '../catalog';
import { AWARD_KINDS, AWARD_RULES, AWARDS, type AwardKind, lastCountedDay, lastDayBefore, type Season } from './awards-domain';
import type { BadgeCheck, PublicWinner } from './awards';
import { AWARD_COLOURS, awardWording, BADGE_SHAPES, BADGE_SIZE, BADGE_STYLES, type BadgeShape, type BadgeStyle } from './awards-badge';

/** "4.6 from 128 verified reviews", in the words of each award. */
export function whyItWon(kind: AwardKind, value: number, count: number): string {
  const reviews = plural(count, 'verified review');
  switch (kind) {
    case 'top_rated':
      return `${value.toFixed(1)} from ${reviews}`;
    case 'customers_choice':
      return `${value}% would recommend, from ${reviews}`;
    case 'rising_star':
      return `Up ${value.toFixed(1)}, from ${num(count)} in 6 months`;
    case 'best_support':
    case 'easiest':
      return `${value.toFixed(1)} from ${reviews} that rate it`;
    case 'fast_responder':
      return `${value}% answered within ${AWARD_RULES.reply.days} days, of ${reviews}`;
    case 'high_trust':
      return `${value}% with proof of use, of ${reviews}`;
  }
}

const HONEST = [
  'No plan, payment or sales call changes who wins',
  'Only verified reviews count; reviews still being checked are left out',
  `A product that lost an award can’t win again for ${AWARD_RULES.barMonths} months`,
  'Two people approve every winners list: the one who builds it can’t',
  'We take an award away at once if we find review gating or fake reviews',
  'Every award has a check page on naiview.com',
];

export function AwardsPage(props: {
  announced: { season: Season; counts: Map<AwardKind, number> } | null;
  coming: Season[];
  categories: CategoryRow[];
  category: CategoryRow | null;
  winners: PublicWinner[];
}) {
  const a = props.announced;
  const next = props.coming[0]!;
  return (
    <div class="wrap stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Awards' }]} />
      <section class="stack">
        <p class="small strong">NaiView awards{a ? ` · ${a.season.label}` : ''}</p>
        <h1 class="h1">Earned from verified reviews. Never sold.</h1>
        <p class="lead">Every award comes from the rules on this page and checked reviews. No plan, payment or sales call changes who wins.</p>
        <div class="row">
          <LinkButton href="#winners">Find winners</LinkButton>
          <LinkButton href="#honest" kind="secondary">
            How awards stay honest
          </LinkButton>
        </div>
      </section>

      <section class="stack" id="rules">
        <h2 class="h2">The awards</h2>
        <div class="cards">
          {AWARD_KINDS.map((k) => (
            <Card class="card-tight">
              <h3 class="h3">
                <Icon name="award" /> {AWARDS[k].name}
              </h3>
              <p class="small">{AWARDS[k].rule}</p>
              {a && <p class="small strong">{`${a.season.label}: ${plural(a.counts.get(k) ?? 0, 'winner')}`}</p>}
            </Card>
          ))}
        </div>
        <p class="small muted">
          Reviews from the 12 months up to each season’s cut-off count. A top-10% award has one place for every ten products listed in the category, and at least one. Winners use
          their badges as the <a href="/awards/badge-guidelines">badge guidelines</a> say.
        </p>
      </section>

      <section class="stack" id="winners">
        {a ? (
          <>
            <h2 class="h2">{props.category ? `Winners in ${props.category.listName} · ${a.season.label}` : `Winners · ${a.season.label}`}</h2>
            <form class="row" method="get" action="/awards#winners">
              <label class="field-word" for="award-category">
                Category
              </label>
              <select class="input" id="award-category" name="category">
                {props.categories.map((c) => (
                  <option value={c.slug} selected={c.id === props.category?.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <Button kind="secondary">
                Show winners
              </Button>
            </form>
            {props.winners.length ? (
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Awards</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.winners.map((w) => (
                      <tr>
                        <td class="strong">
                          <a href={`/products/${w.slug}`}>{w.name}</a>
                        </td>
                        <td>
                          <ul class="small-list">
                            {w.wins.map((x) => (
                              <li>
                                <a href={`/badge/${x.code}`}>{AWARDS[x.kind].name}</a>: {whyItWon(x.kind, x.value, x.count)}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p class="p">No product in this category met an award’s rule this season.</p>
            )}
          </>
        ) : (
          <>
            <h2 class="h2">Winners</h2>
            <Card>
              <p class="p">
                No winners yet. The first season, {next.label}, counts reviews until {formatDate(lastCountedDay(next))} and is announced on {formatDate(next.announceAt)}.
              </p>
            </Card>
          </>
        )}
      </section>

      <section class="two-col">
        <Card class="main" id="honest">
          <h2 class="h2">How awards stay honest</h2>
          <ul class="checklist">
            {HONEST.map((t) => (
              <li>
                <Icon name="check" /> {t}
              </li>
            ))}
          </ul>
        </Card>
        <Card class="side">
          <h2 class="h2">Season calendar</h2>
          <dl class="kv">
            {props.coming.map((s) => (
              <div>
                <dt>{s.label}</dt>
                <dd>
                  Announced {formatDate(s.announceAt)}
                  <span class="kv-note">Reviews counted until {formatDate(lastCountedDay(s))}</span>
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </section>
    </div>
  );
}

const CHECKING = ['Real badges open a page on naiview.com', 'Check the product and the season match', 'NaiView never sells awards or puts them in a plan'];

export function BadgeCheckPage(props: { code: string; found: BadgeCheck | null; now: Date }) {
  const f = props.found;
  const w = f?.win;
  const state = !f ? 'none' : w!.removedAt ? 'removed' : props.now >= w!.shownUntil ? 'ended' : props.now < w!.announceAt ? 'none' : 'current';
  return (
    <div class="wrap wrap-narrow stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Awards', href: '/awards' }, { name: 'Badge check' }]} />
      <section class="stack">
        <h1 class="h1">Badge check</h1>
        <p class="sub">
          naiview.com/badge/<span class="code">{props.code}</span>
        </p>
      </section>
      {state === 'current' && (
        <Card class="stack">
          <Chip tone="ok" icon="check">
            Real and current
          </Chip>
          <h2 class="h2">{`${AWARDS[w!.kind].name} · ${f!.category} · ${f!.season.label}`}</h2>
          <dl class="kv">
            <div>
              <dt>Product</dt>
              <dd>{f!.product.name}</dd>
            </div>
            <div>
              <dt>Season</dt>
              <dd>{`${f!.season.label}, announced ${formatDate(w!.announceAt)}`}</dd>
            </div>
            <div>
              <dt>Why it won</dt>
              <dd>{whyItWon(w!.kind, w!.value, w!.count)}</dd>
            </div>
            <div>
              <dt>Shown until</dt>
              <dd>{formatDate(lastDayBefore(w!.shownUntil))}</dd>
            </div>
            <div>
              <dt>Badge code</dt>
              <dd>{w!.code}</dd>
            </div>
          </dl>
          <LinkButton href={`/products/${f!.product.slug}`} kind="secondary">
            {`See ${f!.product.name} reviews`}
          </LinkButton>
        </Card>
      )}
      {state === 'ended' && (
        <Card class="stack">
          <Chip tone="neutral" icon="clock">
            Season ended
          </Chip>
          <h2 class="h2">{`${AWARDS[w!.kind].name} · ${f!.category} · ${f!.season.label}`}</h2>
          <p class="p">{`${f!.product.name} won this award for ${f!.season.label}. It showed until ${formatDate(lastDayBefore(w!.shownUntil))}, so it isn’t a current award.`}</p>
          <LinkButton href="/awards" kind="secondary">
            See current awards
          </LinkButton>
        </Card>
      )}
      {state === 'removed' && (
        <Card class="stack">
          <Chip tone="bad" icon="x">
            Removed
          </Chip>
          <h2 class="h2">{`${AWARDS[w!.kind].name} · ${f!.category} · ${f!.season.label}`}</h2>
          <p class="p">{`Taken away from ${f!.product.name} on ${formatDate(w!.removedAt!)}: ${w!.removedReason}. Copies of this badge aren’t valid.`}</p>
          <LinkButton href="#honest" kind="secondary">
            How we check badges
          </LinkButton>
        </Card>
      )}
      {state === 'none' && (
        <Card class="stack">
          <Chip tone="warn" icon="alert">
            Not found
          </Chip>
          <h2 class="h2">No NaiView award has this code</h2>
          <p class="p">If you saw it on a website, it may be fake. Report it and a person at NaiView reads it.</p>
          <div class="row">
            <LinkButton href="/trust/is-this-naiview#report">Report a fake badge</LinkButton>
            <LinkButton href="/awards" kind="secondary">
              See NaiView awards
            </LinkButton>
          </div>
        </Card>
      )}
      <Card id="honest">
        <h2 class="h2">Checking any badge</h2>
        <ul class="checklist">
          {CHECKING.map((t) => (
            <li>
              <Icon name="check" /> {t}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

const ANATOMY: [string, string][] = [
  ['Emblem', 'The award’s symbol inside a ring, with three small stars'],
  ['Award name', 'Two lines, in capitals, always in English'],
  ['Category', 'Exactly as NaiView ranked it'],
  ['Product', 'The product that won, and no other'],
  ['Season band', 'NaiView and the season. Never cropped'],
];
const STYLE_USE: Record<BadgeStyle, string> = { colour: 'Most websites and slides', light: 'Busy pages and light themes', mono: 'Print and one-colour use' };
const SHAPE_USE: Record<BadgeShape, string> = { arch: '120 to 200 px wide', pill: 'Footers and email signatures; at least 200 px wide' };
const DO = ['Link every badge to its check page', 'Show the season that is printed on it', 'Leave 12 px of space around it', 'Use the badge only for the product that won'];
const DONT = ['Recolour, crop or redraw a badge', 'Show a season that has ended as if it were current', 'Make your own “award” in this style', 'Say “#1” or “best” unless NaiView ranked you first'];

const example = (kind: AwardKind, style: BadgeStyle, shape: BadgeShape) => `/awards/example/${kind}.svg?style=${style}&shape=${shape}`;
// An SVG fill, not a style attribute: the page's CSP allows no inline styles.
const swatch = (hex: string) => (
  <span class="row row-sm">
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect width="16" height="16" rx="4" fill={hex} />
    </svg>
    <code>{hex}</code>
  </span>
);

/** W03: how award badges look, and how winners may use them. The pictures are examples, for no real product. */
export function BadgeGuidelinesPage(props: { season: string }) {
  const size = (shape: BadgeShape, w: number) => ({ width: w, height: Math.round((BADGE_SIZE[shape].height * w) / BADGE_SIZE[shape].width) });
  return (
    <div class="wrap stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Awards', href: '/awards' }, { name: 'Badge guidelines' }]} />
      <section class="stack stack-sm">
        <h1 class="h1">Award badge guidelines</h1>
        <p class="lead">How NaiView award badges look, and how winners may use them. Every badge links to a check page, so anyone can see it’s real.</p>
      </section>

      <Card class="stack">
        <h2 class="h2">Anatomy</h2>
        <div class="row row-top">
          <img src={example('top_rated', 'colour', 'arch')} width={160} height={200} alt="An example Top rated badge, for no real product" />
          <ol class="steps-list">
            {ANATOMY.map(([name, what]) => (
              <li>
                <strong>{name}.</strong> {what}.
              </li>
            ))}
          </ol>
        </div>
      </Card>

      <section class="stack">
        <h2 class="h2">Three styles</h2>
        <div class="cards">
          {BADGE_STYLES.map(([k, label]) => (
            <Card class="card-tight">
              <img src={example('top_rated', k, 'arch')} width={120} height={150} alt={`An example badge in the ${label.toLowerCase()} style`} loading="lazy" />
              <p class="small">
                <strong>{label}:</strong> {STYLE_USE[k].toLowerCase()}
              </p>
            </Card>
          ))}
        </div>
      </section>

      <section class="stack">
        <h2 class="h2">Two shapes</h2>
        <div class="cards">
          {BADGE_SHAPES.map(([k, label]) => (
            <Card class="card-tight">
              <img src={example('top_rated', 'colour', k)} {...size(k, k === 'arch' ? 120 : 264)} alt={`An example badge in the ${label.toLowerCase()} shape`} loading="lazy" />
              <p class="small">
                <strong>{label}:</strong> {SHAPE_USE[k]}
              </p>
            </Card>
          ))}
        </div>
      </section>

      <Card class="stack stack-sm">
        <h2 class="h2">Award colours</h2>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Award</th>
                <th>Main</th>
                <th>Accent</th>
              </tr>
            </thead>
            <tbody>
              {AWARD_KINDS.map((k) => (
                <tr>
                  <td class="strong">{AWARDS[k].name}</td>
                  <td>{swatch(AWARD_COLOURS[k].main)}</td>
                  <td>{swatch(AWARD_COLOURS[k].accent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <section class="cards">
        <Card>
          <h2 class="h2">Do</h2>
          <ul class="checklist">
            {DO.map((t) => (
              <li>
                <Icon name="check" /> {t}
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <h2 class="h2">Don’t</h2>
          <ul class="checklist cons">
            {DONT.map((t) => (
              <li>
                <Icon name="x" /> {t}
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <Card class="stack stack-sm">
        <h2 class="h2">Wording for press and posts</h2>
        <p class="lead">“{awardWording({ kind: 'top_rated', category: 'CRM software', product: 'Your product', season: props.season, count: 128 })}”</p>
        <p class="small">Name the award, the category, the season and the review count. Winners find these words, filled in, next to their badge code.</p>
      </Card>
    </div>
  );
}
