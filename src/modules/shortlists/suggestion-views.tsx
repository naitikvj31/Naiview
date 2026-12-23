/** Screen K06: products to review next, from the member's own activity. */
import { Alert, Button, Card, Crumbs, CsrfField, LinkButton, LogoTile } from '../../views/ui';
import type { Suggestion } from './service';

const WHY: Record<Suggestion['why'], string> = {
  proof: 'You added proof and didn’t send the review',
  shortlist: 'On your shortlist',
};

export function SuggestionsPage(props: { items: Suggestion[]; hidden?: { slug: string; name: string }; flash?: string; error?: string; csrf: string }) {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your account', href: '/account' }, { name: 'Suggestions for you' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Suggestions for you</h1>
        <p class="sub">Products to review next. Review what you really use: one review per product.</p>
      </div>
      {props.error ? (
        <Alert tone="bad" role="alert">
          {props.error}
        </Alert>
      ) : null}
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.hidden ? (
        <Alert tone="info" role="status">
          <div class="row row-between">
            <span>We won’t suggest {props.hidden.name} again.</span>
            <form method="post" action={`/account/suggestions/${props.hidden.slug}/show`}>
              <CsrfField token={props.csrf} />
              <Button kind="secondary" size="sm">
                Undo
              </Button>
            </form>
          </div>
        </Alert>
      ) : null}
      <Card label="Products you may use">
        <h2 class="h2">Products you may use</h2>
        {props.items.length === 0 ? (
          <p class="p">
            No suggestions for now. Products you save to your <a href="/account/shortlist">shortlist</a> show here until you review them.
          </p>
        ) : (
          <ul class="stack">
            {props.items.map((s) => (
              <li class="row row-between">
                <div class="row">
                  <LogoTile name={s.listing.name} color={s.listing.logoColor} size="sm" />
                  <div class="stack stack-xs">
                    <a href={`/products/${s.listing.slug}/reviews`} class="strong">
                      {s.listing.name}
                    </a>
                    <span class="small">{[s.category, WHY[s.why]].filter(Boolean).join(' · ')}</span>
                  </div>
                </div>
                <div class="row">
                  <LinkButton href={`/products/${s.listing.slug}/write`} size="sm">
                    Write a review<span class="visually-hidden"> of {s.listing.name}</span>
                  </LinkButton>
                  <form method="post" action={`/account/suggestions/${s.listing.slug}/hide`}>
                    <CsrfField token={props.csrf} />
                    <Button kind="secondary" size="sm">
                      I don’t use it<span class="visually-hidden">: {s.listing.name}</span>
                    </Button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card label="Why you see these">
        <h2 class="h2">Why you see these</h2>
        <div class="prose small-list">
          <ul>
            <li>Only your own NaiView activity: products on your shortlist, and proof you added to a review you didn’t send.</li>
            <li>Never your contacts, your inbox or other websites.</li>
            <li>Businesses don’t pay to be here, and never see this list.</li>
          </ul>
        </div>
      </Card>
    </div>
  );
}
