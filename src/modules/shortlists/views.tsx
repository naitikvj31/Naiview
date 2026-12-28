/** Screen B15: your shortlist. */
import { plural } from '../../platform/text';
import { Alert, Button, Card, Crumbs, CsrfField, Icon, LogoTile, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { COMPARE_MAX } from '../discovery';
import { SHORTLIST } from './domain';

export interface Row {
  listing: ListingRow;
  note: string;
  /** Null under 3 reviews. */
  avg: number | null;
  count: number;
  price: string | null;
  listed: boolean;
}

const BASE = '/account/shortlist';

function Item(props: { r: Row; i: number; compare: boolean; csrf: string; noteError?: { text: string; message: string } }) {
  const { r } = props;
  const l = r.listing;
  const meta = [r.avg !== null ? `${r.avg.toFixed(1)} stars` : null, plural(r.count, 'review'), r.price].filter(Boolean).join(' · ');
  return (
    <article class="card shortlist-item" id={`s-${l.slug}`} aria-label={l.name}>
      <div class="row row-between">
        <div class="row">
          <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="sm" />
          <div class="stack stack-xs">
            {r.listed ? (
              <a class="lcard-name" href={`/products/${l.slug}/reviews`}>
                {l.name}
              </a>
            ) : (
              <strong>{l.name}</strong>
            )}
            <span class="small">{r.listed ? meta : 'No longer listed on NaiView'}</span>
          </div>
        </div>
        <form method="post" action={`${BASE}/remove`}>
          <CsrfField token={props.csrf} />
          <input type="hidden" name="slug" value={l.slug} />
          <Button kind="secondary" size="sm">
            Remove<span class="visually-hidden"> {l.name}</span>
          </Button>
        </form>
      </div>
      <form method="post" action={`${BASE}/note#s-${l.slug}`} class="note-form">
        <CsrfField token={props.csrf} />
        <input type="hidden" name="slug" value={l.slug} />
        <TextField
          id={`note-${l.slug}`}
          name="note"
          label={`Your note on ${l.name}`}
          hint="Only you see it."
          class="note-field"
          value={props.noteError?.text ?? r.note}
          error={props.noteError?.message}
          maxlength={SHORTLIST.noteMax}
          autocomplete="off"
        />
        <Button kind="secondary" size="sm">
          Save note<span class="visually-hidden"> on {l.name}</span>
        </Button>
      </form>
      {r.listed && props.compare ? (
        <label class="check-inline">
          <input type="checkbox" name="p" value={l.slug} form="compare" checked={props.i < COMPARE_MAX} />
          <span>Compare</span>
        </label>
      ) : null}
    </article>
  );
}

export function ShortlistPage(props: {
  rows: Row[];
  csrf: string;
  add?: { listing: ListingRow; already: boolean };
  removed?: ListingRow;
  flash?: string;
  error?: string;
  noteError?: { slug: string; text: string; message: string };
}) {
  const { rows } = props;
  const listed = rows.filter((r) => r.listed).length;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Account', href: '/account' }, { name: 'Your shortlist' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Your shortlist</h1>
        <p class="sub">Products you’re weighing up, with your own notes. Compare them side by side when you’re ready.</p>
      </div>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.error ? (
        <Alert tone="bad" role="alert">
          {props.error}
        </Alert>
      ) : null}
      {props.removed ? (
        <Alert tone="info" role="status">
          <form method="post" action={`${BASE}/add`} class="row">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="slug" value={props.removed.slug} />
            <span>Removed {props.removed.name}.</span>
            <Button kind="secondary" size="sm">
              Undo
            </Button>
          </form>
        </Alert>
      ) : null}
      <div class="two-col">
        <div class="main">
          {props.add ? (
            props.add.already ? (
              <Alert tone="info" role="status">
                {props.add.listing.name} is on your shortlist.
              </Alert>
            ) : (
              <Card label={`Save ${props.add.listing.name}`}>
                <div class="row row-between">
                  <div class="row">
                    <LogoTile name={props.add.listing.name} color={props.add.listing.logoColor} logo={props.add.listing.logo} size="sm" />
                    <strong>Save {props.add.listing.name} to your shortlist?</strong>
                  </div>
                  <form method="post" action={`${BASE}/add`}>
                    <CsrfField token={props.csrf} />
                    <input type="hidden" name="slug" value={props.add.listing.slug} />
                    <Button icon="plus">Save to shortlist</Button>
                  </form>
                </div>
              </Card>
            )
          ) : null}
          <Card label="Saved products">
            <div class="row row-between">
              <h2 class="h2">{rows.length ? `${plural(rows.length, 'product')} saved` : 'Nothing saved yet'}</h2>
              {listed >= 2 ? (
                <form method="get" action="/compare" id="compare">
                  <Button icon="compare">Compare these</Button>
                </form>
              ) : null}
            </div>
            {rows.length ? (
              <div class="stack">
                {rows.map((r, i) => (
                  <Item r={r} i={i} compare={listed >= 2} csrf={props.csrf} noteError={props.noteError?.slug === r.listing.slug ? props.noteError : undefined} />
                ))}
              </div>
            ) : (
              <p class="p">
                Open any product and choose Save to shortlist. <a href="/categories">Browse categories</a>
              </p>
            )}
            <p class="small">
              Up to {SHORTLIST.max} products. Add more from any product or compare page. Compare takes {COMPARE_MAX} at a time: tick the ones you want.
            </p>
          </Card>
        </div>
        <div class="side">
          <Card label="Private to you">
            <h2 class="h2">Private to you</h2>
            <ul class="checks">
              {['Sellers never see your shortlist or your notes', 'It’s in your data download', 'Delete the list any time'].map((t) => (
                <li>
                  <Icon name="lock" size={16} />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            {rows.length ? (
              <form method="post" action={`${BASE}/clear`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary" icon="trash" block>
                  Delete the list
                </Button>
              </form>
            ) : null}
          </Card>
        </div>
      </div>
    </div>
  );
}
