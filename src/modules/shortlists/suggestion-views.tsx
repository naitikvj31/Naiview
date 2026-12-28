/** Screen K06: products to review next, from the member's own activity. */
import type { FieldError } from '../../platform/forms';
import { Alert, Button, Card, Crumbs, CsrfField, ErrorSummary, errFor, LinkButton, LogoTile, SelectField, TextField } from '../../views/ui';
import { FIX, FIX_FIELDS } from '../catalog';
import type { Suggestion } from './service';

const WHY: Record<Suggestion['why'], string> = {
  proof: 'You added proof and didn’t send the review',
  shortlist: 'On your shortlist',
};

export interface FixValues {
  product: string;
  field: string;
  value: string;
  source: string;
}

export function SuggestionsPage(props: {
  items: Suggestion[]; hidden?: { slug: string; name: string }; flash?: string; error?: string; csrf: string;
  fix: FixValues; fixChoices: [string, string][]; fixErrors: FieldError[];
}) {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your account', href: '/account' }, { name: 'Suggestions for you' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Suggestions for you</h1>
        <p class="sub">Products to review next, and fixes you can suggest to listings.</p>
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
                  <LogoTile name={s.listing.name} color={s.listing.logoColor} logo={s.listing.logo} size="sm" />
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
      <Card label="Suggest a fix to a listing" id="fix">
        <h2 class="h2">Suggest a fix to a listing</h2>
        <p class="p">Seen a wrong price or a missing feature? Tell us. The business gets {FIX.days} days to fix it, then we check your source.</p>
        <ErrorSummary errors={props.fixErrors} />
        {props.fixChoices.length ? (
          <form method="post" action="/account/suggestions/fix" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <SelectField id="product" label="Product" options={props.fixChoices} value={props.fix.product} placeholder="Choose a product" error={errFor(props.fixErrors, 'product')} />
            <SelectField id="field" label="What is wrong?" options={FIX_FIELDS.map(([k, v]) => [k, v])} value={props.fix.field} placeholder="Choose one" error={errFor(props.fixErrors, 'field')} />
            <TextField id="value" label="What it should say" hint="For a price, US dollars, like 6 or 6.50." value={props.fix.value} maxlength={FIX.valueMax} error={errFor(props.fixErrors, 'value')} />
            <TextField id="source" label="Where you saw it" hint="A link starting with https://" type="url" inputmode="url" value={props.fix.source} maxlength={FIX.sourceMax} error={errFor(props.fixErrors, 'source')} />
            <div>
              <Button>Send suggestion</Button>
            </div>
          </form>
        ) : (
          <p class="p">
            Open the product’s page on NaiView and use <strong>Suggest a fix</strong> there.
          </p>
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
