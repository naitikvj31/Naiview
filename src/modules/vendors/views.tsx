/** Business pages: the public page for businesses and the reviews inbox. */
import type { Child } from 'hono/jsx';
import { mayOpen } from '../../platform/acting';
import { num } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, ErrorSummary, errFor, type FieldError, Icon, LinkButton, LogoTile, SelectField, TextArea, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { REPLY_MAX, REPLY_MIN, type ReplyRow, ReviewCard, type ReviewRow } from '../reviews';

/** Plans and prices decided for launch (blueprint section 22), in USD a month. Only Free is open today. */
const PLANS: { name: string; usd: number; line: string }[] = [
  // The invites number is INVITE.perMonth; a test keeps the two the same.
  { name: 'Free', usd: 0, line: 'Claim your page, make promises, get badges, see your clicks and send 50 review invites a month.' },
  { name: 'Starter', usd: 200, line: 'More review invites and a review widget for your website.' },
  { name: 'Growth', usd: 600, line: 'Demo booking, buyer interest and the API.' },
  { name: 'Scale', usd: 1000, line: 'Many products, single sign-on and priority help.' },
];

/** The signed-out page for businesses (screen S01 and J03): why to list, how claiming works, plans. `open`: plans can be bought. */
export function ForBusinessesPage(props: { open: boolean }) {
  return (
    <div class="wrap">
      <div class="stack biz-hero">
        <h1 class="h1">Win buyers with honest reviews</h1>
        <p class="sub">
          Claim your free NaiView page with a work email. Buyers in India read checked reviews here before they choose, and every business follows the same rules.
        </p>
        <form method="get" action="/business/claim" class="big-search" role="search">
          <label class="box">
            <Icon name="search" />
            <span class="visually-hidden">Your company or product name</span>
            <input type="search" name="q" placeholder="Your company or product name" maxlength={100} />
          </label>
          <button type="submit" class="btn btn-lg">
            Find your company
          </button>
        </form>
        <p class="small">
          Already claimed your page? <a href="/signin?as=business&next=%2Fbusiness" aria-label="Sign in as a business">Sign in</a>
        </p>
      </div>

      <div class="two-col">
        <div class="main">
          <Card id="promise">
            <h2 class="h2">Make a promise. Let reviewers prove it.</h2>
            <ol class="steps-list">
              <li>
                <strong>You promise.</strong> Pick up to 3 things buyers ask for, such as “WhatsApp follow-ups” or “Works with Tally”.
              </li>
              <li>
                <strong>Reviewers answer.</strong> Everyone who reviews you says whether it works for them. The “no” answers show too, which is why people believe the “yes”.
              </li>
              <li>
                <strong>You use the proof.</strong> A kept promise shows on your page, on the page buyers open when they need exactly that, and as a badge on your own website.
              </li>
            </ol>
          </Card>

          <Card>
            <h2 class="h2">How claiming works</h2>
            <p class="small">Free. About 3 minutes if your email matches your website.</p>
            <ol class="steps-list">
              <li>
                <strong>Find your company.</strong> Search for your product or service. If a teammate already claimed it, ask to join.
              </li>
              <li>
                <strong>Sign in with your work email.</strong> Use an address at your website’s domain. We send a 6-digit code, so there is no password to remember.
              </li>
              <li>
                <strong>Add website buttons.</strong> Point Visit website, Pricing, Free trial or Book a demo at your own pages, and see how many buyers use them.
              </li>
            </ol>
          </Card>

          <Card>
            <h2 class="h2">What you get</h2>
            <div class="fields">
              <div class="stack stack-sm">
                <h3 class="h3">Works today</h3>
                <ul class="checklist">
                  <li>
                    <Icon name="check" /> A verified business badge on your page
                  </li>
                  <li>
                    <Icon name="check" /> Up to 3 public promises, checked by reviewers’ answers, and a badge for each one you keep
                  </li>
                  <li>
                    <Icon name="check" /> Website buttons with click counts, tagged so your analytics show NaiView
                  </li>
                  <li>
                    <Icon name="check" /> Your rating, review count and where reviews came from
                  </li>
                  <li>
                    <Icon name="check" /> One public reply to each review, which you can edit later
                  </li>
                  <li>
                    <Icon name="check" /> Review invites by email, and review links with a QR code
                  </li>
                  <li>
                    <Icon name="check" /> Your pricing, features and details, edited by you
                  </li>
                  <li>
                    <Icon name="check" /> <a href="/awards">Awards</a> earned from verified reviews, never sold
                  </li>
                </ul>
              </div>
              <div class="stack stack-sm">
                <h3 class="h3">Coming next</h3>
                <ul class="checklist muted-list">
                  <li>
                    <Icon name="clock" /> Your logo and screenshots
                  </li>
                </ul>
              </div>
            </div>
          </Card>

          <Card id="plans">
            <h2 class="h2">Plans</h2>
            <div class="plan-grid">
              {PLANS.map((p) => (
                <div class="plan-card plan-tile">
                  <h3 class="h3">{p.name}</h3>
                  <p class="plan-price">
                    ${num(p.usd)}
                    <span class="small"> a month</span>
                  </p>
                  <p class="small">{p.line}</p>
                  {p.usd === 0 || props.open ? <Chip tone="ok">Open now</Chip> : <Chip tone="neutral">Opening soon</Chip>}
                </div>
              ))}
            </div>
            {props.open ? (
              <div>
                <LinkButton href="/business/billing">Choose a plan</LinkButton>
              </div>
            ) : (
              <Alert tone="info">Paid plans are not open yet: no payment company is set up, so nothing can be bought. Start on Free.</Alert>
            )}
            <p class="small">Prices in US dollars. Indian businesses with a GSTIN pay 18% GST on top. Paying yearly will give 12 months for the price of 10.</p>
          </Card>
        </div>

        <div class="side">
          <Card>
            <h2 class="h2">What money never buys</h2>
            <ul class="checklist cons">
              <li>
                <Icon name="x" /> A higher rating or a better rank in a ranked list
              </li>
              <li>
                <Icon name="x" /> Removing or hiding an honest review
              </li>
              <li>
                <Icon name="x" /> Faster approval for reviews of your own product
              </li>
              <li>
                <Icon name="x" /> A badge: every badge is earned by rule
              </li>
              <li>
                <Icon name="x" /> Reviewers’ contact details
              </li>
            </ul>
            <p class="small">If we ever show a sponsored place, it will say “Sponsored” and sit outside the ranked list.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

export type InboxTab = 'needs' | 'all';

/** Screen S09: published reviews with the business's replies, newest first. */
export function ReviewsInboxPage(props: {
  listing: ListingRow;
  tab: InboxTab;
  counts: Record<InboxTab, number>;
  items: ReviewRow[];
  replies: Map<string, ReplyRow>;
  canEdit: boolean;
  csrf: string;
  /** The review whose reply form is open for editing. */
  editing?: string;
  /** A refused reply, shown again with its message. */
  refused?: { publicId: string; text: string; message: string };
  flash?: string;
  page: number;
  pages: number;
}) {
  const l = props.listing;
  const base = `/business/listings/${l.slug}/reviews`;
  const tabs: [InboxTab, string][] = [
    ['needs', `Needs reply (${num(props.counts.needs)})`],
    ['all', `All (${num(props.counts.all)})`],
  ];
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Reviews' }]} />
      <div class="row row-between">
        <div class="stack stack-sm">
          <h1 class="h1">Reviews of {l.name}</h1>
          <p class="sub">Reply to every review. Replies are public, show your company’s name and are checked like reviews: no contact details, no threats, and nothing offered for changing a review.</p>
        </div>
        {mayOpen(`/business/listings/${l.slug}/insights`) ? (
          <LinkButton href={`/business/listings/${l.slug}/insights`} kind="secondary" icon="chart">
            Review insights
          </LinkButton>
        ) : null}
      </div>
      {props.flash ? <Alert tone="ok" role="status">{props.flash}</Alert> : null}
      <nav class="tabs" aria-label="Which reviews">
        {tabs.map(([key, label]) => (
          <a href={`${base}?show=${key}`} aria-current={props.tab === key ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">{props.tab === 'needs' ? 'Every live review has a reply. Well done.' : 'No live reviews yet.'}</p>
        </Card>
      ) : (
        <div class="stack">
          {props.items.map((r) => {
            const reply = props.replies.get(r.id);
            const refused = props.refused?.publicId === r.publicId ? props.refused : undefined;
            const open = props.canEdit && (!reply || props.editing === r.publicId || !!refused);
            return (
              <ReviewCard review={r} reply={open ? undefined : reply} report={mayOpen(`${base}/${r.publicId}/report`) ? `${base}/${r.publicId}/report` : undefined} voteCounts>
                {open ? (
                  <form method="post" action={`${base}/${r.publicId}/reply#r-${r.publicId}`} class="stack stack-sm reply-form">
                    <CsrfField token={props.csrf} />
                    <input type="hidden" name="show" value={props.tab} />
                    <TextArea
                      id={`reply-${r.publicId}`}
                      name="reply"
                      label={reply ? 'Edit your public reply' : 'Your public reply'}
                      hint={`${REPLY_MIN} to ${num(REPLY_MAX)} characters. Sign it with your first name if you like.`}
                      value={refused?.text ?? reply?.body ?? ''}
                      error={refused?.message}
                      rows={4}
                      maxlength={REPLY_MAX + 200}
                    />
                    <div class="form-actions">
                      {reply ? (
                        <LinkButton href={`${base}?show=${props.tab}#r-${r.publicId}`} kind="ghost">
                          Cancel
                        </LinkButton>
                      ) : null}
                      <Button label={`${reply ? 'Save reply' : 'Post reply'} to ${r.displayName}`}>{reply ? 'Save reply' : 'Post reply'}</Button>
                    </div>
                  </form>
                ) : reply && props.canEdit ? (
                  <div>
                    <a href={`${base}?show=${props.tab}&edit=${r.publicId}#r-${r.publicId}`} aria-label={`Edit reply to ${r.displayName}`}>
                      Edit reply
                    </a>
                  </div>
                ) : null}
              </ReviewCard>
            );
          })}
        </div>
      )}
      {props.pages > 1 ? (
        <nav class="pager" aria-label="Pages">
          {props.page > 1 ? <a href={`${base}?show=${props.tab}&page=${props.page - 1}`}>Newer reviews</a> : <span></span>}
          <span class="small">
            Page {props.page} of {props.pages}
          </span>
          {props.page < props.pages ? <a href={`${base}?show=${props.tab}&page=${props.page + 1}`}>Older reviews</a> : <span></span>}
        </nav>
      ) : null}
    </div>
  );
}

/** One price row as the form holds it: what was typed, not yet checked. */
export interface PlanValues {
  name: string;
  price: string;
  unit: string;
  bestFor: string;
  trial: string;
}

export interface DetailsValues {
  tagline: string;
  plans: PlanValues[];
  features: string;
  integrations: string;
  founded: string;
  team: string;
  languages: string;
  support: string;
  colour: string;
}

/** Screen 20: the details a business keeps on its own page. Plans are added and removed by submit buttons, so it works without JavaScript. */
export function ListingDetailsPage(props: {
  listing: ListingRow;
  categoryName: string;
  /** A name or category change waiting for the desk, and whether this person may ask for one. */
  change: { open: string | null; canAsk: boolean };
  /** The logo has its own form, because the desk checks it. */
  logo: Child;
  values: DetailsValues;
  /** The `updatedAt` this form was drawn from, so a save over someone else's is caught. */
  version: number;
  csrf: string;
  errors?: FieldError[];
  flash?: { tone: 'ok' | 'warn'; text: string };
  teamSizes: readonly string[];
  colours: readonly string[];
  maxPlans: number;
}) {
  const l = props.listing;
  const v = props.values;
  const errors = props.errors ?? [];
  const e = (field: string) => errFor(errors, field);
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Details' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Details buyers see</h1>
        <p class="sub">Changes show on your public page within a minute.</p>
      </div>
      {props.flash ? (
        <Alert tone={props.flash.tone} role="status">
          {props.flash.text}
        </Alert>
      ) : null}
      <ErrorSummary errors={errors.map((x) => ({ ...x, message: `${fieldName(x.field, v.plans)}: ${x.message[0]!.toLowerCase()}${x.message.slice(1)}` }))} />
      <section class="fixed-facts" aria-label="Checked by NaiView">
        <p>
          <span>Name</span> <strong>{l.name}</strong>
        </p>
        <p>
          <span>Category</span> <strong>{props.categoryName}</strong>
        </p>
        <p>
          <span>Website</span> <strong>{l.websiteDomain}</strong>
        </p>
        {props.change.open ? (
          <p class="small">
            Our team is checking a request to change the {props.change.open}.{' '}
            {props.change.canAsk ? <a href={`/business/listings/${l.slug}/change`}>See the request</a> : null}
          </p>
        ) : props.change.canAsk ? (
          <p class="small">
            Our team checks these three. <a href={`/business/listings/${l.slug}/change`}>Ask to change the name or category</a>
          </p>
        ) : (
          <p class="small">Our team checks these three, so they can’t be changed here.</p>
        )}
      </section>
      {props.logo}
      <form method="post" action={`/business/listings/${l.slug}/details`} class="stack stack-lg" novalidate>
        {/* Enter in any field saves: the first submit button in a form is the one Enter presses. */}
        <button type="submit" name="op" value="save" class="visually-hidden" tabindex={-1} aria-hidden="true">
          Save changes
        </button>
        <CsrfField token={props.csrf} />
        <input type="hidden" name="v" value={String(props.version)} />
        <Card label="Short description">
          <h2 class="h2">Short description</h2>
          <TextField id="tagline" label={`One line about ${l.name}`} value={v.tagline} maxlength={160} hint="Shown under the name in lists and search results. 10 to 120 characters." error={e('tagline')} />
        </Card>
        <Card label="Prices">
          <div class="stack stack-xs">
            <h2 class="h2" id="f-plans">
              Prices
            </h2>
            <p class="p">In US dollars. Leave the price empty for a custom quote; 0 means free.</p>
          </div>
          {e('plans') ? <p class="err">{e('plans')}</p> : null}
          <div class="plans">
            <div class="plan-head" aria-hidden="true">
              <span>Plan</span>
              <span>Price, USD</span>
              <span>Per</span>
              <span>Best for</span>
              <span>Free trial, days</span>
              <span />
            </div>
            {v.plans.map((p, i) => {
              const name = p.name.trim() || `plan ${i + 1}`;
              return (
                <fieldset class="plan">
                  <legend>{p.name.trim() ? `${p.name.trim()} plan` : `Plan ${i + 1}`}</legend>
                  <PlanField part="name" id={`plan-${i}-name`} name="plan_name" label="Plan name" value={p.name} maxlength={60} error={e(`plan-${i}-name`)} />
                  <PlanField part="price" id={`plan-${i}-price`} name="plan_price" label="Price, USD" value={p.price} inputmode="decimal" maxlength={12} error={e(`plan-${i}-price`)} />
                  <PlanField part="unit" id={`plan-${i}-unit`} name="plan_unit" label="Per" value={p.unit} maxlength={40} error={e(`plan-${i}-unit`)} />
                  <PlanField part="best" id={`plan-${i}-best`} name="plan_best" label="Best for" value={p.bestFor} maxlength={80} error={e(`plan-${i}-best`)} />
                  <PlanField part="trial" id={`plan-${i}-trial`} name="plan_trial" label="Free trial, days" value={p.trial} inputmode="numeric" maxlength={3} error={e(`plan-${i}-trial`)} />
                  <button type="submit" name="remove" value={String(i)} class="btn btn-secondary btn-bad-text p-rm" aria-label={`Remove the ${name} plan`}>
                    Remove
                  </button>
                </fieldset>
              );
            })}
          </div>
          <div class="row plan-add">
            {v.plans.length < props.maxPlans ? (
              <button type="submit" name="op" value="add" class="btn btn-secondary">
                <Icon name="plus" size={16} /> Add a plan
              </button>
            ) : null}
            <span class="small">Up to {props.maxPlans} plans.</span>
          </div>
          <Alert tone="info">Saving dates your prices today. Your pricing page can appear in search only while its prices are under 90 days old.</Alert>
        </Card>
        <div class="cards">
          <Card label="Features">
            <h2 class="h2">Features</h2>
            <TextArea id="features" label={`What ${l.name} does`} value={v.features} rows={9} maxlength={1200} hint="One per line, up to 12. Name what it does: “WhatsApp follow-ups”, not “Smart engagement”." error={e('features')} />
          </Card>
          <Card label="Integrations">
            <h2 class="h2">Integrations</h2>
            <TextArea id="integrations" label="Tools it connects to" value={v.integrations} rows={9} maxlength={1200} hint="One per line, up to 20." error={e('integrations')} />
          </Card>
        </div>
        <Card label="Company">
          <h2 class="h2">Company</h2>
          <div class="company-fields">
            <TextField id="founded" label="Year founded" value={v.founded} inputmode="numeric" maxlength={4} error={e('founded')} />
            <SelectField id="team" label="Team size" value={v.team} placeholder="Not given" options={props.teamSizes.map((t) => [t, `${t} people`])} error={e('team')} />
            <TextField id="languages" label="Languages" value={v.languages} maxlength={300} hint="Separate with commas" error={e('languages')} />
            <TextField id="support" label="Support hours" value={v.support} maxlength={80} hint="Days, hours and time zone" error={e('support')} />
          </div>
        </Card>
        <Card label="Logo colour">
          <fieldset class="fs" id="f-colour">
            <legend>
              <h2 class="h2">Logo colour</h2>
            </legend>
            <p class="p">Without a logo, your initials show on this colour.</p>
            <div class="swatches">
              {props.colours.map((c) => (
                <label class="swatch">
                  <input type="radio" name="colour" value={c} checked={v.colour === c} class="visually-hidden" />
                  <LogoTile name={l.name} color={c} />
                  <span>{c[0]!.toUpperCase() + c.slice(1)}</span>
                </label>
              ))}
            </div>
            {e('colour') ? <p class="err">{e('colour')}</p> : null}
          </fieldset>
        </Card>
        <div class="row details-actions">
          <Button type="submit" name="op" value="save">
            Save changes
          </Button>
          <LinkButton href={`/business/listings/${l.slug}`} kind="secondary">
            Cancel
          </LinkButton>
        </div>
      </form>
    </div>
  );
}

const FIELD_NAMES: Record<string, string> = {
  tagline: 'Short description',
  plans: 'Prices',
  features: 'Features',
  integrations: 'Integrations',
  founded: 'Year founded',
  team: 'Team size',
  languages: 'Languages',
  support: 'Support hours',
  colour: 'Logo colour',
  logo: 'Logo',
};
const PLAN_PARTS: Record<string, string> = { name: 'name', price: 'price', unit: 'per', best: 'best for', trial: 'free trial' };

/** The page has many fields and short messages, so the summary at the top says which field each one is about. */
function fieldName(field: string, plans: PlanValues[]): string {
  const m = /^plan-(\d+)-(\w+)$/.exec(field);
  if (!m) return FIELD_NAMES[field] ?? field;
  const i = Number(m[1]);
  const name = plans[i]?.name.trim();
  return `${name ? `${name} plan` : `Plan ${i + 1}`}, ${PLAN_PARTS[m[2]!] ?? m[2]}`;
}

/** A price cell: its label is read aloud everywhere, and seen only on narrow screens where the column heads are gone. */
function PlanField(props: { part: string; id: string; name: string; label: string; value: string; inputmode?: string; maxlength: number; error?: string }) {
  return (
    <div class={`field p-${props.part}`}>
      <label for={`f-${props.id}`}>{props.label}</label>
      <input
        id={`f-${props.id}`}
        name={props.name}
        class="input"
        value={props.value}
        inputmode={props.inputmode as never}
        maxlength={props.maxlength}
        aria-invalid={props.error ? 'true' : undefined}
        aria-describedby={props.error ? `e-${props.id}` : undefined}
      />
      {props.error ? (
        <span class="err" id={`e-${props.id}`}>
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </div>
  );
}
