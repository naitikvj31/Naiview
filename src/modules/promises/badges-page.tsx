/** Every badge a product has, how far the next ones are, and the code for its website (S10). */
import { mayOpen } from '../../platform/acting';
import { formatDate, num, plural } from '../../platform/text';
import { Bar, Button, Card, Chip, Crumbs, Icon, LinkButton, SelectField } from '../../views/ui';
import { isListed, type ListingRow, MAX_PROMISES } from '../catalog';
import { type AwardProgress, awardBadgeCode, awardBadgePath, AWARDS, BADGE_SIZE, lastDayBefore, type LiveAward, NEEDS, promiseState, type SeasonWin } from '../discovery';
import { AwardMinimums, ComingAwards } from './awards-kit';
import { BADGE, badgeCode, badgePath } from './domain';
import type { Standing } from './service';

/** One badge the page can put on a website. `check` is where a buyer sees that it's real. */
interface Shown {
  key: string;
  name: string;
  img: { src: string; width: number; height: number };
  code: string;
  check: { href: string; label: string; note: string };
}

/** How many more reviewers would have to agree, with nobody else disagreeing, before the promise counts as kept. */
export function answersToKeep(a: { yes: number; total: number } | undefined): number {
  const { yes, total } = a ?? { yes: 0, total: 0 };
  let more = 0;
  while (promiseState({ yes: yes + more, total: total + more }) !== 'kept') more++;
  return more;
}

function shownBadges(site: string, l: ListingRow, kept: Standing[], awards: LiveAward[]): Shown[] {
  const reviews = { href: `/products/${l.slug}/reviews`, label: 'See what buyers see' };
  const own = (key: string, name: string, need?: string, note?: string): Shown => ({
    key,
    name,
    img: { src: badgePath(l.slug, need), ...BADGE },
    code: badgeCode(site, l, need),
    check: { ...reviews, note: note ?? '' },
  });
  return [
    ...awards.map((a): Shown => ({
      key: a.code,
      name: `${AWARDS[a.kind].name}, ${a.season.label}`,
      img: { src: awardBadgePath(a.code, 'colour', 'arch'), ...BADGE_SIZE.arch },
      code: awardBadgeCode(site, { code: a.code, kind: a.kind, category: a.category, product: l.name, season: a.season.label, style: 'colour', shape: 'arch' }),
      check: { href: `/badge/${a.code}`, label: 'Open its check page', note: 'The badge links to its own check page, with the rule, the season and whether it’s still current.' },
    })),
    ...kept.map((r) => own(`promise-${r.need.slug}`, `Promise kept: ${r.need.name}`, r.need.slug, 'The badge links to your reviews, where the promise and every reviewer’s answer show.')),
    own('rating', 'Rating badge', undefined, 'The badge links to your reviews, where the same rating and count show.'),
  ];
}

export function BadgesPage(props: { listing: ListingRow; site: string; standings: Standing[]; awards: LiveAward[]; coming: SeasonWin[]; progress: AwardProgress[]; show: string }) {
  const l = props.listing;
  const base = `/business/listings/${l.slug}`;
  const promised = props.standings.filter((r) => r.promised);
  const kept = promised.filter((r) => promiseState(r.answers) === 'kept');
  const open = promised.filter((r) => promiseState(r.answers) !== 'kept');
  const badges = shownBadges(props.site, l, kept, props.awards);
  const picked = badges.find((b) => b.key === props.show) ?? badges[0]!;
  const claimed = l.state === 'claimed';
  const earned = props.awards.length + kept.length + (claimed ? 1 : 0);
  const use = (key: string, name: string) => (
    <a href={`${base}/badges?show=${key}#site`}>
      Get the code<span class="visually-hidden"> for {name}</span>
    </a>
  );
  return (
    <div class="wrap wrap-narrow stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Badges' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Badges</h1>
        <p class="sub">Badges are earned by rule from your reviews. A badge can never be bought.</p>
      </div>

      <section class="stack" aria-labelledby="earned">
        <h2 class="h2" id="earned">
          Earned ({earned})
        </h2>
        <div class="badge-grid">
          {props.awards.map((a) => (
            <Card class="card-tight stack stack-xs">
              <div>
                <Chip tone="ok" icon="award">Award</Chip>
              </div>
              <h3 class="h3">{`${AWARDS[a.kind].name} · ${a.season.label}`}</h3>
              <p class="small">{`${AWARDS[a.kind].rule} Yours: ${num(a.count)} in ${a.category}. Shows until ${formatDate(lastDayBefore(a.shownUntil))}.`}</p>
              <p class="small">{use(a.code, `${AWARDS[a.kind].name}, ${a.season.label}`)}</p>
            </Card>
          ))}
          {kept.map((r) => (
            <Card class="card-tight stack stack-xs">
              <div>
                <Chip tone="ok" icon="check">Promise kept</Chip>
              </div>
              <h3 class="h3">{r.need.name}</h3>
              <p class="small">{`${num(r.answers!.yes)} of ${num(r.answers!.total)} reviewers say it works. It shows while at least ${NEEDS.kept * 100}% do.`}</p>
              <p class="small">{use(`promise-${r.need.slug}`, `Promise kept: ${r.need.name}`)}</p>
            </Card>
          ))}
          {claimed ? (
            <Card class="card-tight stack stack-xs">
              <div>
                <Chip tone="ok" icon="shield">Verified business</Chip>
              </div>
              <h3 class="h3">Your page is claimed</h3>
              <p class="small">Someone on your team proved they work at {l.websiteDomain}. It shows on your NaiView page only, so there’s no code for it.</p>
            </Card>
          ) : null}
        </div>
      </section>

      <Card class="stack" id="site">
        <h2 class="h2">Show a badge on your site</h2>
        {isListed(l) ? (
          <>
            {badges.length > 1 ? (
              <form method="get" action={`${base}/badges#site`} class="row">
                <SelectField id="show" label="Badge" options={badges.map((b) => [b.key, b.name])} value={picked.key} autosubmit />
                <div data-js-hide>
                  <Button kind="secondary">Show</Button>
                </div>
              </form>
            ) : null}
            <div>
              <img src={picked.img.src} width={picked.img.width} height={picked.img.height} alt={picked.name} />
            </div>
            <label class="label" for="code-badge">
              Badge code for your website
            </label>
            <textarea class="input code" id="code-badge" rows={4} readonly>
              {picked.code}
            </textarea>
            <div>
              <button type="button" class="btn btn-secondary btn-sm" data-copy="code-badge" hidden>
                Copy badge code
              </button>
            </div>
            <p class="small">Paste it into your website’s HTML where the badge should appear. NaiView serves the picture and keeps it current, with no script and no cookies.</p>
            <h3 class="h3">Where buyers check it</h3>
            <p class="p">
              {picked.check.note} <a href={picked.check.href}>{picked.check.label}</a>
            </p>
          </>
        ) : (
          <p class="p">{l.name} isn’t live on NaiView right now, so its badges show nothing.</p>
        )}
      </Card>

      <ComingAwards coming={props.coming} />

      <Card class="stack">
        <h2 class="h2">Next promise badges</h2>
        {open.length ? (
          <ul class="stack team-list">
            {open.map((r) => {
              const a = r.answers ?? { yes: 0, total: 0 };
              const more = answersToKeep(r.answers);
              return (
                <li class="stack stack-xs">
                  <strong>{r.need.name}</strong>
                  <Bar pct={(a.yes / (a.yes + more)) * 100} tone="teal" />
                  <span class="small">
                    {a.total ? `${num(a.yes)} of ${num(a.total)} reviewers say it works. ` : 'No answers yet. '}
                    {`${plural(more, 'more reviewer')} saying so would earn it.`}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p class="p">{promised.length ? 'Every promise you made is kept.' : 'You haven’t made a promise yet. Say what your product does well, and reviewers confirm it.'}</p>
        )}
        <p class="small">{`You have made ${promised.length} of ${MAX_PROMISES} promises. A promise is kept when at least ${NEEDS.kept * 100}% say it works, from ${NEEDS.promiseAnswers} answers or more.`}</p>
        {mayOpen(`${base}/promises`) ? (
          <div>
            <LinkButton href={`${base}/promises`} kind="secondary" size="sm" icon="check">
              Your promises
            </LinkButton>
          </div>
        ) : null}
      </Card>

      <AwardMinimums title="Next awards" progress={props.progress} won={new Set(props.awards.map((a) => a.kind))} />

      <Card class="stack stack-sm">
        <h2 class="h2">How badges work</h2>
        <ul class="checklist">
          <li>
            <Icon name="check" /> Awards are decided once a quarter from verified reviews, and show for a year.
          </li>
          <li>
            <Icon name="check" /> Promise and rating badges follow your live reviews, up or down.
          </li>
          <li>
            <Icon name="check" /> If we take an award away, its badge disappears and its check page says why.
          </li>
        </ul>
        <div class="row">
          <LinkButton href={`${base}/awards`} kind="secondary" size="sm" icon="award">
            Award kit
          </LinkButton>
          <LinkButton href={`${base}/badge`} kind="secondary" size="sm" icon="star">
            About the rating badge
          </LinkButton>
          <LinkButton href={`${base}/widget`} kind="secondary" size="sm" icon="grid">
            Reviews widget
          </LinkButton>
          <LinkButton href="/awards/badge-guidelines" kind="secondary" size="sm">
            Badge guidelines
          </LinkButton>
        </div>
      </Card>
    </div>
  );
}
