/** Catalog screens for the Trust lead: a listing's standing (A07) and a category's needs (A08). */
import type { FieldError } from '../../platform/forms';
import { formatDate, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, KeyValue, SelectField, TextArea, TextField } from '../../views/ui';
import { type CategoryRow, type ListingRow, type ListingStanding, MAX_NEEDS, NEW_LISTING_TYPES, type NeedRow } from '../catalog';

const STANDING: Record<ListingStanding, { label: string; hint: string; tone: 'ok' | 'bad' | 'warn' }> = {
  live: { label: 'Live', hint: 'In lists, search and rankings.', tone: 'ok' },
  suspended: { label: 'Suspended', hint: 'The page stays public with a notice. New reviews, the website button and paid tools stop. The owner is told why.', tone: 'bad' },
  discontinued: { label: 'No longer sold', hint: 'The page and its reviews stay. Left out of rankings and search.', tone: 'warn' },
};

export const standingLabel = (s: ListingStanding): string => STANDING[s].label;

function SearchForm(props: { q: string }) {
  return (
    <form method="get" action="/listings" role="search" class="row desk-search">
      <TextField id="q" label="Find a listing" value={props.q} maxlength={80} class="grow" />
      <Button kind="secondary">Search</Button>
    </form>
  );
}

export interface ListingLine {
  listing: ListingRow;
  standing: ListingStanding;
  category: string;
}

export interface DraftLine {
  listing: ListingRow;
  category: string;
  askedAt: Date;
}

function DraftsWaiting(props: { drafts: DraftLine[] }) {
  if (props.drafts.length === 0) return null;
  return (
    <div class="tbl-wrap desk-table">
      <h2 class="h3">New listings waiting ({props.drafts.length})</h2>
      <table class="tbl tbl-cards">
        <thead>
          <tr>
            <th>Product</th>
            <th>Asked by</th>
            <th>Category</th>
            <th>Sent</th>
            <th>
              <span class="visually-hidden">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.drafts.map(({ listing: l, category, askedAt }) => (
            <tr>
              <td>
                <span class="strong">{l.name}</span>
              </td>
              <td data-label="Asked by">
                {l.companyName} · {l.websiteDomain}
              </td>
              <td data-label="Category">{category}</td>
              <td data-label="Sent">{formatDate(askedAt)}</td>
              <td class="num">
                <a href={`/listings/${l.slug}`} class="btn btn-secondary btn-sm">
                  Check<span class="visually-hidden"> {l.name}</span>
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ListingsPage(props: { q: string; lines: ListingLine[]; drafts: DraftLine[]; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Listings</h1>
          <p class="sub">Check new listings, suspend a listing, or mark it no longer sold. Every change is logged.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <DraftsWaiting drafts={props.drafts} />
      <SearchForm q={props.q} />
      {props.lines.length === 0 ? (
        <Card>
          <p class="p">{props.q ? `Nothing matches “${props.q}”. Try the company name or the address.` : 'Every listing is live. Search to change one.'}</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          {props.q ? null : <h2 class="h3">Not live</h2>}
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Listing</th>
                <th>Company</th>
                <th>Category</th>
                <th>State</th>
                <th>
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.lines.map(({ listing: l, standing, category }) => (
                <tr>
                  <td>
                    <span class="strong">{l.name}</span>
                  </td>
                  <td data-label="Company">{l.companyName}</td>
                  <td data-label="Category">{category}</td>
                  <td data-label="State">
                    <Chip tone={STANDING[standing].tone}>{STANDING[standing].label}</Chip>
                  </td>
                  <td class="num">
                    <a href={`/listings/${l.slug}`} class="btn btn-secondary btn-sm">
                      Open<span class="visually-hidden"> {l.name}</span>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export interface StandingForm {
  standing: string;
  reason: string;
  note: string;
}

export interface HistoryLine {
  at: Date;
  text: string;
}

export function ListingPage(props: {
  listing: ListingRow;
  standing: ListingStanding;
  category: string;
  published: number;
  history: HistoryLine[];
  form: StandingForm;
  errors: FieldError[];
  csrf: string;
  done?: string;
  /** The public site: the desk runs on its own address, where /products leads nowhere. */
  siteUrl: string;
  /** The live logo, if it has one. */
  logoId?: string;
}) {
  const { listing: l, form, errors } = props;
  const owner = l.vendorId ? `Claimed by ${l.companyName}` : `${l.companyName}, not claimed`;
  return (
    <>
      <SearchForm q="" />
      <div class="desk-head">
        <div>
          <h1 class="h1">{l.name}</h1>
          <p class="sub">
            {owner} · {plural(props.published, 'published review')} · {props.category}
          </p>
        </div>
        <div class="row">
          {props.logoId ? (
            <a href={`/listing-logos/${props.logoId}`} class="btn btn-secondary">
              Its logo
            </a>
          ) : null}
          <a href={`${props.siteUrl}/products/${l.slug}/reviews`} class="btn btn-secondary" target="_blank" rel="noopener">
            See the page
            <Icon name="external" size={16} />
          </a>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={errors} />
      <div class="desk-grid">
        <Card class="stack stack-md">
          <h2 class="h3">State</h2>
          <form method="post" action={`/listings/${l.slug}/state`} class="stack stack-md decide-listing" novalidate>
            <CsrfField token={props.csrf} />
            <fieldset class="fs choices" id="f-standing" aria-describedby={errFor(errors, 'standing') ? 'e-standing' : undefined}>
              <legend class="visually-hidden">State of {l.name}</legend>
              {(Object.keys(STANDING) as ListingStanding[]).map((s) => (
                <label class="check">
                  <input type="radio" name="standing" value={s} checked={(form.standing || props.standing) === s} />
                  <span>
                    <span class="strong">{STANDING[s].label}</span>
                    <br />
                    <span class="small">{STANDING[s].hint}</span>
                  </span>
                </label>
              ))}
              {errFor(errors, 'standing') ? (
                <span class="err" id="e-standing">
                  <Icon name="alert" size={14} />
                  {errFor(errors, 'standing')}
                </span>
              ) : null}
            </fieldset>
            <div class="when-suspended">
              <TextArea
                id="reason"
                label="Why (sent to the owner)"
                rows={3}
                maxlength={240}
                value={form.reason}
                error={errFor(errors, 'reason')}
                hint={`Their email reads: “We’ve suspended the ${l.name} page because …”`}
              />
            </div>
            <div class="when-other">
              <TextArea id="note" label="Note for the team" optional rows={3} maxlength={600} value={form.note} error={errFor(errors, 'note')} hint="Only staff see it." />
            </div>
            <Button size="lg">Save</Button>
          </form>
        </Card>
        <Card class="stack stack-sm">
          <h2 class="h3">History</h2>
          {props.history.length === 0 ? (
            <p class="p">No changes yet.</p>
          ) : (
            <ol class="history">
              {props.history.map((h) => (
                <li>
                  <span class="small">{formatDate(h.at)}</span>
                  <br />
                  {h.text}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}

export interface NeedLine {
  need: NeedRow;
  answers: number;
  promises: number;
}

export interface NeedFormValues {
  name: string;
  phrase: string;
}

export function NeedsPage(props: {
  categories: CategoryRow[];
  category: CategoryRow;
  lines: NeedLine[];
  /** The need being edited, if any: its form takes the place of "Add a need". */
  editing: NeedRow | null;
  form: NeedFormValues;
  errors: FieldError[];
  csrf: string;
  done?: string;
}) {
  const { category: cat, lines, errors, editing } = props;
  const base = `/needs?category=${cat.slug}`;
  const full = lines.length >= MAX_NEEDS;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Needs</h1>
          <p class="sub">What buyers in a category need. Reviewers answer each one; buyers rank by the answers.</p>
        </div>
        <form method="get" action="/needs" class="row">
          <SelectField id="category" label="Category" autosubmit value={cat.slug} options={props.categories.map((c) => [c.slug, c.name] as [string, string])} />
          <button type="submit" class="btn btn-secondary" data-js-hide>
            Show
          </button>
        </form>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={errors} />
      {lines.length === 0 ? (
        <Card>
          <p class="p">{cat.name} has no needs yet. Add the first below.</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Need</th>
                <th>After “software for”</th>
                <th>Address</th>
                <th>Answers</th>
                <th>Promises</th>
                <th>
                  <span class="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map(({ need: n, answers, promises }, i) => (
                <tr>
                  <td>
                    <span class="strong">{n.name}</span>
                  </td>
                  <td data-label="After “software for”">{n.phrase}</td>
                  <td data-label="Address" class="muted">
                    /categories/{cat.slug}/best-for/{n.slug}
                  </td>
                  <td data-label="Answers">{num(answers)}</td>
                  <td data-label="Promises">{num(promises)}</td>
                  <td class="num">
                    <form method="post" action={`/needs/${n.id}/up`} class="row row-sm need-actions">
                      <CsrfField token={props.csrf} />
                      <button type="submit" class="btn btn-secondary btn-sm" disabled={i === 0} aria-label={`Move ${n.name} up`}>
                        <Icon name="upload" size={16} />
                      </button>
                      <a href={`${base}&edit=${n.id}#change`} class="btn btn-secondary btn-sm">
                        Edit<span class="visually-hidden"> {n.name}</span>
                      </a>
                      {answers || promises ? null : (
                        <button type="submit" formaction={`/needs/${n.id}/delete`} class="btn btn-secondary btn-sm btn-bad-text" aria-label={`Delete ${n.name}`}>
                          Delete
                        </button>
                      )}
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing || !full ? (
        <Card class="stack stack-md need-form" id="change">
          <h2 class="h3">{editing ? `Edit ${editing.name}` : 'Add a need'}</h2>
          <form method="post" action={editing ? `/needs/${editing.id}/edit` : `/needs?category=${cat.slug}`} class="stack stack-md" novalidate>
            <CsrfField token={props.csrf} />
            <div class="row row-top need-fields">
              <TextField id="name" label="Need" value={props.form.name} maxlength={40} placeholder="Works with Zoho Books" hint="3 to 32 characters. Badges show it." error={errFor(errors, 'name')} class="grow" />
              <TextField id="phrase" label="After “software for”" value={props.form.phrase} maxlength={60} placeholder="teams that use Zoho Books" hint={`Page titles read: “Best ${cat.listName} for …”`} error={errFor(errors, 'phrase')} class="grow" />
            </div>
            <div class="row">
              <Button>{editing ? 'Save' : 'Add need'}</Button>
              {editing ? (
                <a href={base} class="btn btn-ghost">
                  Cancel
                </a>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <p class="small">Up to {MAX_NEEDS} needs in a category. Renaming keeps the address, so links and badges keep working. A need with answers or promises can’t be deleted.</p>
    </>
  );
}

export interface DraftView {
  listing: ListingRow;
  category: string;
  askedAt: Date;
  askedBy: { name: string | null; emailMasked: string } | null;
  /** Listings already live at the same website. */
  sameSite: ListingRow[];
}

/** A new listing a business asked for: the desk checks the website and the business, then publishes or turns it down. */
export function DraftPage(props: { draft: DraftView; reason: string; errors: FieldError[]; csrf: string }) {
  const d = props.draft;
  const l = d.listing;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{l.name}</h1>
          <p class="sub">A new listing, waiting since {formatDate(d.askedAt)}. Buyers can’t see it yet.</p>
        </div>
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue
          rows={[
            ['Product', l.name],
            ['One line', l.tagline],
            ['Category', d.category],
            ['Kind', NEW_LISTING_TYPES.find(([k]) => k === l.type)?.[1] ?? l.type],
            ['Company', l.companyName],
            [
              'Website',
              <a href={`https://${l.websiteDomain}`} rel="noopener noreferrer nofollow" target="_blank">
                {l.websiteDomain}
              </a>,
            ],
            ['Asked by', d.askedBy ? `${d.askedBy.name ?? 'No name'} · ${d.askedBy.emailMasked}` : 'Account deleted'],
            ['Proof', `Signed in with a work email at ${l.websiteDomain}`],
          ]}
        />
        {d.sameSite.length ? (
          <p class="small">
            Also live at this website: {d.sameSite.map((x) => x.name).join(', ')}. Check this isn’t one of them under another name.
          </p>
        ) : null}
      </Card>
      <Card>
        <h2 class="h2">Check</h2>
        <ul class="checklist">
          {[
            'The website works and says what the product does and how to buy it.',
            'The name is the product’s own, not a competitor’s or a lookalike.',
            'It isn’t already on NaiView under another name.',
            'It belongs in this category.',
          ].map((t) => (
            <li>
              <Icon name="check" size={16} />
              <span>{t}</span>
            </li>
          ))}
        </ul>
        <form method="post" action={`/listings/${l.slug}/publish`}>
          <CsrfField token={props.csrf} />
          <Button>Publish {l.name}</Button>
        </form>
      </Card>
      <Card>
        <h2 class="h2">Turn it down</h2>
        <form method="post" action={`/listings/${l.slug}/decline`} class="stack">
          <CsrfField token={props.csrf} />
          <TextArea
            id="reason"
            label="Why we didn’t add it"
            hint={`Finish the sentence for the business: “We didn’t add it, because …”. ${DECLINE.min} to ${DECLINE.max} characters.`}
            value={props.reason}
            error={errFor(props.errors, 'reason')}
            rows={3}
            maxlength={DECLINE.max + 50}
          />
          <div>
            <Button kind="danger">Turn it down</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export const DECLINE = { min: 10, max: 200 } as const;
