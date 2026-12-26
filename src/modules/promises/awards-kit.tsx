/** Award badges for a business's own website (W04): its awards, a style and a shape, the code to copy. */
import { formatDate, num } from '../../platform/text';
import { Button, Card, Crumbs, Icon, LinkButton, SelectField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import {
  type AwardProgress,
  awardBadgeCode,
  awardBadgePath,
  AWARDS,
  awardWording,
  BADGE_SHAPES,
  BADGE_SIZE,
  BADGE_STYLES,
  type BadgeShape,
  type BadgeStyle,
  lastDayBefore,
  type LiveAward,
} from '../discovery';

export function AwardKitPage(props: {
  listing: ListingRow;
  site: string;
  awards: LiveAward[];
  picked: LiveAward | null;
  style: BadgeStyle;
  shape: BadgeShape;
  progress: AwardProgress[];
}) {
  const l = props.listing;
  const a = props.picked;
  const won = new Set(props.awards.map((x) => x.kind));
  const size = BADGE_SIZE[props.shape];
  const base = `/business/listings/${l.slug}/awards`;
  return (
    <div class="wrap wrap-narrow stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Award badges' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Award badges</h1>
        <p class="sub">Pick an award, a style and a shape, then copy the code for your website. Free, with no script and no cookies.</p>
      </div>
      {a ? (
        <Card class="stack">
          <form method="get" action={base} class="row">
            {props.awards.length > 1 ? (
              <SelectField id="award" label="Award" options={props.awards.map((x) => [x.code, `${AWARDS[x.kind].name}, ${x.season.label}`])} value={a.code} />
            ) : null}
            <SelectField id="style" label="Style" options={BADGE_STYLES} value={props.style} />
            <SelectField id="shape" label="Shape" options={BADGE_SHAPES} value={props.shape} />
            <div>
              <Button kind="secondary">Show</Button>
            </div>
          </form>
          <img src={awardBadgePath(a.code, props.style, props.shape)} width={size.width} height={size.height} alt={`${AWARDS[a.kind].name}, ${a.category}, ${a.season.label}`} />
          <label class="label" for="code-award">
            Badge code for your website
          </label>
          <textarea class="input code" id="code-award" rows={4} readonly>
            {awardBadgeCode(props.site, { code: a.code, kind: a.kind, category: a.category, product: l.name, season: a.season.label, style: props.style, shape: props.shape })}
          </textarea>
          <div class="row">
            <button type="button" class="btn btn-secondary btn-sm" data-copy="code-award" hidden>
              Copy badge code
            </button>
            <a class="btn btn-ghost btn-sm" href={awardBadgePath(a.code, props.style, props.shape)} download={`naiview-${a.code}.svg`}>
              <Icon name="download" size={17} /> Download SVG
            </a>
          </div>
          <p class="small">
            {`Paste it into your website’s HTML where the badge should appear. NaiView serves the picture: it shows until ${formatDate(lastDayBefore(a.shownUntil))}. If we take an award away, the picture shows nothing from then on, and its check page says why.`}{' '}
            Use it as the <a href="/awards/badge-guidelines">badge guidelines</a> say.
          </p>
        </Card>
      ) : null}
      {a ? (
        <Card class="stack stack-sm">
          <h2 class="h2">Words for posts</h2>
          <label class="label" for="award-words">
            Suggested post
          </label>
          <textarea class="input" id="award-words" rows={3} readonly>
            {`${awardWording({ kind: a.kind, category: a.category, product: l.name, season: a.season.label, count: a.count })} Thank you to every customer who took the time to write an honest review. ${props.site}/badge/${a.code}`}
          </textarea>
          <div>
            <button type="button" class="btn btn-secondary btn-sm" data-copy="award-words" hidden>
              Copy the words
            </button>
          </div>
          <ul class="checklist">
            <li>
              <Icon name="check" /> Say the award, the category and the season
            </li>
            <li>
              <Icon name="check" /> Link to your NaiView page or the badge’s check page
            </li>
            <li>
              <Icon name="check" /> Don’t say “#1” or “best” unless NaiView ranked you first
            </li>
          </ul>
        </Card>
      ) : (
        <Card class="stack stack-sm">
          <h2 class="h2">No awards yet</h2>
          <p class="p">Awards come from fixed rules over verified reviews, one season a quarter. No plan or payment changes who wins.</p>
          <div>
            <LinkButton href="/awards" kind="secondary">
              Read the award rules
            </LinkButton>
          </div>
        </Card>
      )}

      {props.awards.length ? (
        <Card class="stack stack-sm">
          <h2 class="h2">Your awards</h2>
          <ul class="small-list">
            {props.awards.map((x) => (
              <li>
                <strong>{`${AWARDS[x.kind].name}, ${x.category}, ${x.season.label}.`}</strong>{' '}
                <a href={`/badge/${x.code}`} aria-label={`Check page: ${AWARDS[x.kind].name}, ${x.season.label}`}>
                  Check page
                </a>
                {x.code !== a?.code ? (
                  <>
                    {' · '}
                    <a href={`${base}?award=${x.code}&style=${props.style}&shape=${props.shape}`}>{`Use the ${AWARDS[x.kind].name} badge`}</a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card class="stack stack-sm">
        <h2 class="h2">Where you stand today</h2>
        <p class="small">Each award’s minimum, counted from your verified reviews of the last 12 months. Meeting it puts you in the running; the rest of the rule decides at the season’s cut-off.</p>
        <ul class="small-list">
          {props.progress
            .filter((p) => !won.has(p.kind))
            .map((p) => (
              <li>
                <strong>{AWARDS[p.kind].name}:</strong>{' '}
                {p.count >= p.min ? `meets the minimum, ${num(p.count)} ${p.counts}.` : `${num(p.count)} of ${num(p.min)} ${p.counts}.`}
              </li>
            ))}
        </ul>
      </Card>
    </div>
  );
}
