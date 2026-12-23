/** Review links (section 37): the business's list (L01), a new link (L02), one link, and what a customer opens (L04). */
import { raw } from 'hono/html';
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, LinkButton, LogoTile, TextField, type Tone } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { SHARE, SHARE_KIND_HELP, SHARE_KINDS, type ShareForm, type ShareKind } from './domain';
import type { ShareState, ShareView } from './share-service';

const KIND_NAME = new Map<string, string>(SHARE_KINDS);
export const kindName = (k: string) => KIND_NAME.get(k) ?? k;

const STATE: Record<ShareState, [string, Tone]> = {
  live: ['Live', 'ok'],
  paused: ['Paused', 'warn'],
  ended: ['Ended', 'neutral'],
  full: ['Full', 'blue'],
};

const statusOf = (l: ShareView): [string, Tone] => (l.state === 'paused' && l.pausedBy === 'burst' ? ['Paused automatically', 'warn'] : STATE[l.state]);

const of = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}% of started` : 'none started yet');

function Stat(props: { label: string; value: number; note: string }) {
  return (
    <Card tag="div" class="stat">
      <span class="l">{props.label}</span>
      <span class="n">{num(props.value)}</span>
      <span class="l">{props.note}</span>
    </Card>
  );
}

const ends = (l: ShareView) => (l.state === 'ended' ? formatDate(l.endedAt ?? l.expiresAt) : formatDate(l.expiresAt));

export function ShareLinksPage(props: {
  listing: ListingRow;
  canEdit: boolean;
  links: ShareView[];
  totals: { live: number; opens: number; started: number; published: number };
  flash?: string;
  csrf: string;
}) {
  const { listing: l, totals: t } = props;
  const base = `/business/listings/${l.slug}/review-links`;
  const bursts = props.links.filter((k) => k.state === 'paused' && k.pausedBy === 'burst');
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <a href={`/business/listings/${l.slug}`} class="small">
          ← {l.name} dashboard
        </a>
        <h1 class="h1">Review links</h1>
        <p class="sub">Links and QR codes that anyone who used {l.name} can open. Reviews from them show “Invited by the business”.</p>
        <div class="row">
          {props.canEdit ? (
            <LinkButton href={`${base}/new`} icon="plus">
              New link
            </LinkButton>
          ) : null}
          <LinkButton href={`/business/listings/${l.slug}/invites`} kind="secondary">
            One-time links
          </LinkButton>
          <LinkButton href={`/business/listings/${l.slug}/print`} kind="secondary">
            Print kit
          </LinkButton>
        </div>
      </div>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {bursts.map((k) => (
        <Alert tone="warn" role="alert">
          <span class="strong">
            “{k.name}” paused at {formatMoment(k.pausedAt ?? k.createdAt)}.
          </span>{' '}
          {num(k.burstOpens ?? SHARE.burst)} opens came from one network in 10 minutes. A person on our Trust desk checks the reviews written from it, usually within a day. Keep it paused, or resume it now.
          {props.canEdit ? (
            <div class="row">
              <form method="post" action={`${base}/${k.id}/keep`}>
                <CsrfField token={props.csrf} />
                <input type="hidden" name="back" value="list" />
                <Button kind="secondary" size="sm">
                  Keep paused
                </Button>
              </form>
              <form method="post" action={`${base}/${k.id}/resume`}>
                <CsrfField token={props.csrf} />
                <input type="hidden" name="back" value="list" />
                <Button size="sm">Resume</Button>
              </form>
            </div>
          ) : null}
        </Alert>
      ))}
      <div class="cards cards-stats">
        <Stat label="Live links" value={t.live} note="open now" />
        <Stat label="Opens" value={t.opens} note="last 30 days" />
        <Stat label="Reviews started" value={t.started} note="last 30 days" />
        <Stat label="Published" value={t.published} note={of(t.published, t.started)} />
      </div>
      <Card label="Your review links">
        <h2 class="h2">Your review links</h2>
        {props.links.length === 0 ? (
          <p class="p">No review links yet. {props.canEdit ? 'Make one for your counter, your invoices or your next event.' : 'An owner, admin or editor can make one.'}</p>
        ) : (
          <>
            <div class="tbl-wrap invite-table">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th class="num">Opens</th>
                    <th class="num">Started</th>
                    <th class="num">Published</th>
                    <th>Ends</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {props.links.map((k) => {
                    const [label, tone] = statusOf(k);
                    return (
                      <tr>
                        <td>
                          <a href={`${base}/${k.id}`} class="strong">
                            {k.name}
                          </a>
                        </td>
                        <td>{kindName(k.kind)}</td>
                        <td class="num">{num(k.opens)}</td>
                        <td class="num">{num(k.started)}</td>
                        <td class="num">{num(k.published)}</td>
                        <td class="nowrap">{ends(k)}</td>
                        <td>
                          <Chip tone={tone}>{label}</Chip>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul class="invite-list">
              {props.links.map((k) => {
                const [label, tone] = statusOf(k);
                return (
                  <li>
                    <div class="row row-between row-top">
                      <div class="stack stack-xs">
                        <a href={`${base}/${k.id}`} class="strong">
                          {k.name}
                        </a>
                        <span class="small">{kindName(k.kind)}</span>
                      </div>
                      <Chip tone={tone}>{label}</Chip>
                    </div>
                    <span class="small">
                      {num(k.opens)} opens · {num(k.started)} started · {num(k.published)} published · {k.state === 'ended' ? 'ended' : 'ends'} {ends(k)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
      <Card label="What you see">
        <h2 class="h2">What you see</h2>
        <p class="p">Opens, started and published counts. You never see who opened a link, and you never see a rating before the review is published.</p>
        <p class="small">
          Every link slows down after {SHARE.opensPerMinute} opens a minute from one network. A burst pauses it and tells our Trust desk.
        </p>
      </Card>
    </div>
  );
}

export function NewShareLinkPage(props: { listing: ListingRow; form: ShareForm; errors: FieldError[]; refused?: string; csrf: string }) {
  const { listing: l, form: f, errors: e } = props;
  const base = `/business/listings/${l.slug}/review-links`;
  const kindErr = errFor(e, 'kind');
  return (
    <div class="wrap wrap-narrow">
      <div class="stack stack-sm">
        <a href={base} class="small">
          ← Review links
        </a>
        <h1 class="h1">New review link</h1>
        <p class="sub">A link or QR code for your counter, invoices, events or sales team.</p>
      </div>
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}
      <Card>
        <ErrorSummary errors={e} title={e.length === 1 ? 'Fix 1 thing to create the link:' : `Fix ${e.length} things to create the link:`} />
        <form method="post" action={base} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="name" label="Link name" hint="Only your team sees this name." value={f.name} error={errFor(e, 'name')} maxlength={60} autocomplete="off" />
          <fieldset class="fs" id="f-kind" aria-describedby={kindErr ? 'e-kind' : undefined}>
            <legend>Type</legend>
            <div class={`radio-list ${kindErr ? 'radio-list-invalid' : ''}`}>
              {SHARE_KINDS.map(([k, label]) => (
                <label class="check">
                  <input type="radio" name="kind" value={k} checked={f.kind === k} />
                  <span class="stack stack-xs">
                    <span class="strong">{label}</span>
                    <span class="small">{SHARE_KIND_HELP[k as ShareKind]}</span>
                  </span>
                </label>
              ))}
            </div>
            {kindErr ? (
              <span class="err" id="e-kind">
                {kindErr}
              </span>
            ) : null}
          </fieldset>
          <TextField id="days" label="Works for (days)" hint={`Up to ${SHARE.daysMax}; event links up to ${SHARE.eventDaysMax}.`} value={f.days} error={errFor(e, 'days')} inputmode="numeric" maxlength={3} autocomplete="off" />
          <TextField id="max" label="Most reviews" optional hint="1 to 10,000. Leave it empty for no limit." value={f.max} error={errFor(e, 'max')} inputmode="numeric" maxlength={6} autocomplete="off" />
          <div>
            <Button>Create link</Button>
          </div>
        </form>
      </Card>
      <p class="small">
        Every link: at most {SHARE.opensPerMinute} opens a minute from one network. A burst pauses the link and tells our Trust desk. You never see a rating before it is published.
      </p>
    </div>
  );
}

export function ShareLinkPage(props: { listing: ListingRow; link: ShareView; url: string; short: string; qr: string; made: boolean; canEdit: boolean; flash?: string; csrf: string }) {
  const { listing: l, link: k } = props;
  const base = `/business/listings/${l.slug}/review-links`;
  const [label, tone] = statusOf(k);
  const act = (action: string, text: string, kind: 'primary' | 'secondary' = 'secondary') => (
    <form method="post" action={`${base}/${k.id}/${action}`}>
      <CsrfField token={props.csrf} />
      <Button kind={kind} size="sm">
        {text}
      </Button>
    </form>
  );
  return (
    <div class="wrap wrap-narrow">
      <div class="stack stack-sm">
        <a href={base} class="small">
          ← All links
        </a>
        <h1 class="h1">{props.made ? 'Link ready' : k.name}</h1>
        <p class="sub">{props.made ? `“${k.name}”: share it anywhere your customers are. It pauses itself if it is opened suspiciously often.` : `${kindName(k.kind)} for ${l.name}.`}</p>
      </div>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <Card>
        <div class="row row-between">
          <Chip tone={tone}>{label}</Chip>
          <span class="small">
            {k.state === 'ended' ? 'Ended' : 'Ends'} {ends(k)}
            {k.maxReviews ? ` · up to ${num(k.maxReviews)} reviews` : ''}
            {k.kind === 'event' ? ` · ${SHARE.eventPerDay} a day` : ''}
          </span>
        </div>
        <label class="label" for="share-url">
          Link
        </label>
        <input class="input code" id="share-url" value={props.url} readonly />
        <button type="button" class="btn btn-secondary btn-sm self-start" data-copy="share-url" hidden>
          Copy link
        </button>
        <span class="print-qr share-qr">{raw(props.qr)}</span>
        <div class="row">
          <LinkButton href={`${base}/${k.id}/qr.svg`} kind="secondary" size="sm" icon="download">
            Download QR
          </LinkButton>
          {k.kind === 'qr' ? (
            <LinkButton href={`/business/listings/${l.slug}/print`} kind="secondary" size="sm">
              Check wording in the print kit
            </LinkButton>
          ) : null}
        </div>
      </Card>
      <div class="cards cards-stats">
        <Stat label="Opens" value={k.opens} note="since it was made" />
        <Stat label="Started" value={k.started} note="pressed Start my review" />
        <Stat label="Published" value={k.published} note={of(k.published, k.started)} />
      </div>
      {props.canEdit && k.state !== 'ended' ? (
        <div class="row">
          {k.state === 'paused' ? act('resume', 'Resume', 'primary') : act('pause', 'Pause')}
          {act('end', 'End link')}
        </div>
      ) : null}
    </div>
  );
}

/** What a customer sees when they open a live review link (L04, open state). */
export function ShareLanding(props: { listing: ListingRow; code: string; short: string; csrf: string }) {
  const { listing: l } = props;
  return (
    <div class="wrap wrap-confirm">
      <Card label={`Review ${l.name}`}>
        <div class="row">
          <LogoTile name={l.name} color={l.logoColor} />
          <div class="stack stack-xs grow">
            <h1 class="h2-lg">{l.name}</h1>
            <span class="small">by {l.companyName}</span>
          </div>
        </div>
        <ol class="steps-list">
          <li>
            <span class="stack stack-xs">
              <span class="strong">Share your experience</span>
              <span class="small">Rate it and answer a few short questions. About 5 minutes.</span>
            </span>
          </li>
          <li>
            <span class="stack stack-xs">
              <span class="strong">Add proof, if you like</span>
              <span class="small">A photo or PDF of your invoice. Your review then shows Proof of use.</span>
            </span>
          </li>
          <li>
            <span class="stack stack-xs">
              <span class="strong">We check it</span>
              <span class="small">Most reviews are checked within 24 hours.</span>
            </span>
          </li>
        </ol>
        <form method="post" action={`/r/${props.code}/start`}>
          <CsrfField token={props.csrf} />
          <Button size="lg" block iconRight="arrow">
            Start my review
          </Button>
        </form>
        <div class="stack stack-xs">
          <h2 class="h3">Before you start</h2>
          <div class="prose small-list">
            <ul>
              <li>{l.companyName} sees your review only after it is published, and never sees your rating first.</li>
              <li>Your email and any proof stay private.</li>
              <li>Any rating is welcome. Your review shows “Invited by the business”, so buyers know you were asked.</li>
            </ul>
          </div>
        </div>
        <p class="small">Link checked by NaiView · {props.short}</p>
      </Card>
    </div>
  );
}
