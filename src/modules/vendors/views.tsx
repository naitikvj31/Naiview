/** Business pages: the public page for businesses and the reviews inbox. */
import { num } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, Icon, LinkButton, TextArea } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { REPLY_MAX, REPLY_MIN, type ReplyRow, ReviewCard, type ReviewRow } from '../reviews';

/** Plans and prices decided for launch (blueprint section 22), in USD a month. Only Free is open today. */
const PLANS: { name: string; usd: number; line: string }[] = [
  { name: 'Free', usd: 0, line: 'Claim your page, make promises, get badges and see your clicks.' },
  { name: 'Starter', usd: 200, line: 'Review invites and a review widget for your website.' },
  { name: 'Growth', usd: 600, line: 'Demo booking, buyer interest and the API.' },
  { name: 'Scale', usd: 1000, line: 'Many products, single sign-on and priority help.' },
];

/** The signed-out page for businesses (screen S01 and J03): why to list, how claiming works, plans. */
export function ForBusinessesPage() {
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
          Already claimed your page? <a href="/signin?as=business&next=%2Fbusiness">Sign in</a>
        </p>
      </div>

      <div class="two-col">
        <div class="main">
          <Card>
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
                </ul>
              </div>
              <div class="stack stack-sm">
                <h3 class="h3">Coming next</h3>
                <ul class="checklist muted-list">
                  <li>
                    <Icon name="clock" /> Review invites by one-time link
                  </li>
                  <li>
                    <Icon name="clock" /> Your logo, pricing and screenshots, edited by you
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
                  {p.usd === 0 ? <Chip tone="ok">Open now</Chip> : <Chip tone="neutral">Opening soon</Chip>}
                </div>
              ))}
            </div>
            <Alert tone="info">Paid plans are not open yet. Start on Free; we will email you when they open.</Alert>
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
      <div class="stack stack-sm">
        <h1 class="h1">Reviews of {l.name}</h1>
        <p class="sub">Reply to every review. Replies are public, show your company’s name and are checked like reviews: no contact details, no threats, and nothing offered for changing a review.</p>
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
              <ReviewCard review={r} reply={open ? undefined : reply} report={`${base}/${r.publicId}/report`}>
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
                      <Button>{reply ? 'Save reply' : 'Post reply'}</Button>
                    </div>
                  </form>
                ) : reply && props.canEdit ? (
                  <div>
                    <a href={`${base}?show=${props.tab}&edit=${r.publicId}#r-${r.publicId}`}>Edit reply</a>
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
