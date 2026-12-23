/** Review sources (Z07): where NaiView's reviews come from, the businesses the source rules flag, and source corrections. */
import type { FieldError } from '../../platform/forms';
import { formatMoment, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, RadioList, Stat, TextArea, TextField, type Tone } from '../../views/ui';
import { INCENTIVE, type ReviewSources, SOURCE_NAME, SOURCES, type Source, WATCH, wholeShares } from '../insights';
import { reviewRef, SOURCE_FIX, type SourceFixForm } from '../reviews';

export interface Correction {
  at: Date;
  by: string;
  review: string;
  from: string;
  to: string;
  reason: string;
}

const pct = (share: number) => `${Math.round(share * 100)}%`;
const name = (s: string) => SOURCE_NAME[s as Source] ?? s;
const CATEGORY_ROWS = 12;
const WATCH_ROWS = 50;

const LABELS: [string, string, string][] = [
  ['Organic', 'The reviewer came on their own. No invite, no reward', 'Found the product in search'],
  ['Invited', 'The business asked, with no reward', 'Invite email, review link, QR code'],
  ['Incentivized', 'A reward from a NaiView campaign, the same for any stars', 'A gift card, whatever stars they give'],
  ['Not allowed', 'Paid outside NaiView, written by staff or family, review swaps', 'Removed when found'],
];

type Line = ReviewSources['watch'][number];
const KIND: Record<Line['kind'], [string, Tone]> = {
  over: ['Over the limit', 'bad'],
  incentive_gap: ['Gating check', 'warn'],
  invited_gap: ['Gating check', 'warn'],
  quiet: ['Worth a look', 'neutral'],
};

function watchText(w: Line): [string, string] {
  switch (w.kind) {
    case 'over':
      return [`${pct(w.share!)} incentivized in ${INCENTIVE.days} days (limit ${pct(INCENTIVE.maxShare)})`, 'The business sees a warning in its insights.'];
    case 'incentive_gap':
      return [`Incentivized reviews average ${w.gap!.toFixed(1)}★ above the rest`, `${plural(w.n!, 'incentivized review')} in ${INCENTIVE.days} days. Check the campaign for gating.`];
    case 'invited_gap':
      return [`Invited reviews average ${w.gap!.toFixed(1)}★ above the rest`, `${plural(w.n!, 'invited review')} in ${INCENTIVE.days} days. Check its invite lists for gating.`];
    case 'quiet':
      return [`No organic reviews in ${WATCH.quietDays} days`, `${plural(w.recent!, 'other review')} came in. Not a rule break.`];
  }
}

function Tiles(props: { d: ReviewSources }) {
  const shares = wholeShares(Object.fromEntries(props.d.tiles.map((t) => [t.source, t.n])) as Record<Source, number>);
  return (
    <div class="cards cards-stats">
      {props.d.tiles.map((t) => (
        <Stat label={SOURCE_NAME[t.source]} value={`${shares[t.source]}%`} note={t.avg === null ? plural(t.n, 'review') : `${plural(t.n, 'review')} · avg ${t.avg.toFixed(1)}`} />
      ))}
      <Stat label="Over the limit" value={plural(props.d.over, 'business', 'businesses')} note={`More than ${pct(INCENTIVE.maxShare)} incentivized in ${INCENTIVE.days} days`} />
    </div>
  );
}

function Categories(props: { d: ReviewSources }) {
  const shown = props.d.categories.slice(0, CATEGORY_ROWS);
  const more = props.d.categories.length - shown.length;
  return (
    <Card tag="section" label={`By category, last ${INCENTIVE.days} days`}>
      <h2 class="h2">By category, last {INCENTIVE.days} days</h2>
      {shown.length ? (
        <>
          <ul class="src-legend" aria-hidden="true">
            {SOURCES.map((s) => (
              <li>
                <i class={`src-${s}`}></i>
                {SOURCE_NAME[s]}
              </li>
            ))}
          </ul>
          <ul class="src-list">
            {shown.map((c) => {
              const w = wholeShares(c.counts);
              return (
                <li>
                  <span class="src-head">
                    <span class="strong">{c.name}</span>
                    <span class="small muted">{plural(c.n, 'review')}</span>
                  </span>
                  <span class="src-bar" aria-hidden="true">
                    {SOURCES.map((s) => (w[s] ? <i class={`w${w[s]} src-${s}`}></i> : null))}
                  </span>
                  <span class="small muted">{SOURCES.filter((s) => c.counts[s]).map((s) => `${SOURCE_NAME[s]} ${w[s]}%`).join(' · ')}</span>
                </li>
              );
            })}
          </ul>
          {more > 0 ? <p class="small muted">And {plural(more, 'more category', 'more categories')} with fewer reviews.</p> : null}
        </>
      ) : (
        <p class="p muted">No reviews in the last {INCENTIVE.days} days.</p>
      )}
    </Card>
  );
}

function Labels() {
  return (
    <Card tag="section" label="How we label every review">
      <h2 class="h2">How we label every review</h2>
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>Source</th>
              <th>What it means</th>
              <th>Example</th>
            </tr>
          </thead>
          <tbody>
            {LABELS.map(([s, what, eg]) => (
              <tr>
                <td class="strong">{s}</td>
                <td>{what}</td>
                <td>{eg}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul class="list">
        <li>The source is saved when the review is written. The business can’t change it.</li>
        <li>Only a Trust lead can correct it, with a reason, for example when a hidden reward or invite comes to light. Each correction goes in the audit log.</li>
        <li>All three count in the rating. Buyers see the split, can filter by source, and see the average without incentivized reviews.</li>
        <li>
          More than {pct(INCENTIVE.maxShare)} incentivized in {INCENTIVE.days} days: a warning in the business’s insights and a line on the watch list. The notice on the product page and the
          pause on awards aren’t built.
        </li>
        <li>
          Incentivized reviews averaging {INCENTIVE.maxGap}★ or more above the rest, over {WATCH.gapReviews} or more of them: a gating check.
        </li>
        <li>
          Invited reviews averaging more than {WATCH.invitedGap}★ above the rest, over {WATCH.gapReviews} or more of them: a Trust lead checks the invite lists for gating.
        </li>
      </ul>
    </Card>
  );
}

function Watch(props: { d: ReviewSources; siteUrl: string }) {
  const shown = props.d.watch.slice(0, WATCH_ROWS);
  const more = props.d.watch.length - shown.length;
  return (
    <Card tag="section" label="Watch list">
      <h2 class="h2">Watch list</h2>
      {shown.length ? (
        <ul class="risk-list">
          {shown.map((w) => {
            const [title, note] = watchText(w);
            const [chip, tone] = KIND[w.kind];
            const source = w.kind === 'invited_gap' ? 'invited' : w.kind === 'quiet' ? '' : 'incentivized';
            return (
              <li>
                <Chip tone={tone}>{chip}</Chip>
                <span class="stack stack-sm grow">
                  <span class="strong">
                    {w.name}: {title}
                  </span>
                  <span class="small muted">{note}</span>
                  <span class="row small">
                    <a href={`/listings/${w.slug}`} aria-label={`Open listing: ${w.name}, ${title}`}>
                      Open listing
                    </a>
                    <a href={`${props.siteUrl}/products/${w.slug}/reviews${source ? `?source=${source}` : ''}`} aria-label={`See reviews: ${w.name}, ${title}`}>
                      See reviews
                    </a>
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="p muted">Nothing on the watch list.</p>
      )}
      {more > 0 ? <p class="small muted">And {plural(more, 'more line')}.</p> : null}
    </Card>
  );
}

function Correct(props: { canFix: boolean; csrf: string; form: SourceFixForm; errors: FieldError[] }) {
  if (!props.canFix) {
    return (
      <Card tag="section" label="Correct a source">
        <h2 class="h2">Correct a source</h2>
        <p class="p muted">Only a Trust lead can correct a review’s source.</p>
      </Card>
    );
  }
  return (
    <Card tag="section" label="Correct a source" id="correct">
      <h2 class="h2">Correct a source</h2>
      <p class="small muted">Incentivized comes only from reward campaigns, so it can’t be set here.</p>
      <ErrorSummary errors={props.errors} />
      <form method="post" action="/review-sources/correct#correct" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <TextField id="review" label="Review ID" hint="Like R-AB12CD34, from the review queue or a report." value={props.form.review} maxlength={20} autocomplete="off" error={errFor(props.errors, 'review')} />
        <RadioList
          id="to"
          legend="Right source"
          options={[
            ['organic', 'Organic: came on their own'],
            ['invited', 'Invited: the business asked'],
          ]}
          value={props.form.to}
          error={errFor(props.errors, 'to')}
        />
        <TextArea
          id="reason"
          label="Why"
          hint={`${SOURCE_FIX.reasonMin} to ${SOURCE_FIX.reasonMax} characters. It goes in the audit log.`}
          value={props.form.reason}
          rows={3}
          maxlength={SOURCE_FIX.reasonMax}
          minChars={SOURCE_FIX.reasonMin}
          error={errFor(props.errors, 'reason')}
        />
        <Button type="submit">Correct the source</Button>
      </form>
    </Card>
  );
}

function Corrections(props: { items: Correction[] }) {
  return (
    <Card tag="section" label="Recent corrections">
      <h2 class="h2">Recent corrections</h2>
      {props.items.length ? (
        <ul class="risk-list">
          {props.items.map((x) => (
            <li>
              <span class="stack stack-sm">
                <span class="strong">
                  {reviewRef(x.review)}: {name(x.from)} to {name(x.to)}
                </span>
                <span class="small">{x.reason}</span>
                <span class="small muted">
                  {x.by}, {formatMoment(x.at)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="p muted">None yet.</p>
      )}
    </Card>
  );
}

export function ReviewSourcesPage(props: { d: ReviewSources; siteUrl: string; canFix: boolean; csrf: string; corrections: Correction[]; form: SourceFixForm; errors: FieldError[]; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Review sources</h1>
          <p class="sub">Organic, invited and incentivized reviews across NaiView, and the businesses that need a look.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Tiles d={props.d} />
      <div class="desk-grid">
        <div class="stack">
          <Categories d={props.d} />
          <Watch d={props.d} siteUrl={props.siteUrl} />
          <Labels />
        </div>
        <div class="stack">
          <Correct canFix={props.canFix} csrf={props.csrf} form={props.form} errors={props.errors} />
          <Corrections items={props.corrections} />
        </div>
      </div>
    </>
  );
}
