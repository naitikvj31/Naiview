/** A business lists a product NaiView doesn't have yet (VendorOnboarding, in part): /business/new. */
import type { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx, Viewer } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, Button, CsrfField, ErrorSummary, errFor, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import { allCategories, type CategoryRow, checkNewListing, type ListingRow, NEW_LISTING_TYPES, type NewListingInput } from '../catalog';
import { requireViewer } from '../identity';
import { DRAFTS_WAITING_MAX, requestListing, type RequestResult } from './service';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const PER_HOUR = 10;

type Problem = Exclude<RequestResult, { kind: 'sent' }>;

function NewListingPage(props: { viewer: Viewer; categories: CategoryRow[]; form: NewListingInput; errors: FieldError[]; problem?: Problem; csrf: string }) {
  const f = props.form;
  const e = props.errors;
  const v = props.viewer;
  const p = props.problem;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <div class="stack stack-sm">
        <h1 class="h1">List a new product</h1>
        <p class="sub">Free. A person on our team checks every new listing before it goes live, and we email you when it does.</p>
      </div>
      {p?.kind === 'exists' ? (
        <Alert tone="warn" title={`${p.listing.name} is already on NaiView`}>
          {p.listing.state === 'draft' ? (
            'It’s waiting to be checked.'
          ) : (
            <>
              <a href={`/business/claim/${p.listing.slug}`}>Claim {p.listing.name}</a> instead, or use the product’s own name if this is a different one.
            </>
          )}
        </Alert>
      ) : p?.kind === 'not_on_team' ? (
        <Alert tone="warn" title={`${p.business} is already on NaiView`}>
          Ask its owner to add you to the team, then list the product from there.
        </Alert>
      ) : p?.kind === 'too_many' ? (
        <Alert tone="warn" title={`You have ${DRAFTS_WAITING_MAX} listings waiting`}>
          Send more once we’ve checked those.
        </Alert>
      ) : p?.kind === 'free_email' ? (
        <Alert tone="warn" title="Use your work email">
          You’re signed in as {v.emailMasked}, a personal email. Sign in with an email at your company’s domain to list a product.
        </Alert>
      ) : (
        <Alert tone="info">
          You’re signed in as {v.emailMasked}. The website must be on {v.emailDomain}, so we know you work there.
        </Alert>
      )}
      <ErrorSummary errors={e} />
      <form method="post" action="/business/new" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <TextField id="name" label="Product or service name" hint="As buyers know it." value={f.name} error={errFor(e, 'name')} maxlength={60} />
        <TextField id="company" label="Company name" value={f.company} error={errFor(e, 'company')} maxlength={80} autocomplete="organization" />
        <TextField id="website" label="Website" hint={`On ${v.emailDomain}.`} value={f.website} error={errFor(e, 'website')} maxlength={200} inputmode="url" autocomplete="url" />
        <SelectField id="category" label="Category" options={props.categories.map((c) => [c.id, c.name])} value={f.category} error={errFor(e, 'category')} />
        <RadioList id="type" legend="What is it?" options={NEW_LISTING_TYPES.map(([k, label]) => [k, label])} value={f.type} error={errFor(e, 'type')} />
        <TextArea
          id="tagline"
          label="One line about it"
          hint="10 to 120 characters: what it does and for whom. No links, emails or phone numbers."
          value={f.tagline}
          error={errFor(e, 'tagline')}
          rows={2}
          maxlength={120}
        />
        <div>
          <Button size="lg">Send for checking</Button>
        </div>
      </form>
      <p class="small">Once it’s live, add pricing, features and website buttons from your dashboard. Paying never changes a rating.</p>
    </div>
  );
}

const WEBSITE_ERROR: Partial<Record<Problem['kind'], (v: Viewer) => FieldError>> = {
  wrong_domain: (v) => ({ field: 'website', message: `Use a website on ${v.emailDomain}, the domain of your work email. Lookalike domains don’t count.` }),
};

export function newListingRoutes(r: Hono<AppEnv>) {
  const page = async (c: Ctx, form: NewListingInput, errors: FieldError[] = [], problem?: Problem) =>
    render(
      c,
      { ...META, title: 'List a new product | NaiView' },
      <NewListingPage viewer={c.var.viewer!} categories={await allCategories(c.var.deps.db)} form={form} errors={errors} problem={problem} csrf={csrfToken(c)} />,
      errors.length || problem ? 422 : 200,
    );

  r.get('/business/new', requireViewer('business'), (c) => {
    const v = c.var.viewer!;
    return page(c, { name: '', company: v.companyName ?? '', website: v.emailDomain, category: '', type: '', tagline: '' });
  });

  r.post('/business/new', requireViewer('business'), async (c) => {
    const deps = c.var.deps;
    const v = c.var.viewer!;
    const limit = await hitLimit(deps.db, `new-listing:${v.id}`, PER_HOUR, 3600, deps.now());
    if (!limit.ok) return tooMany(c, limit.retryAfterSec);
    const body = await c.req.parseBody();
    const form: NewListingInput = {
      name: str(body, 'name', 200),
      company: str(body, 'company', 200),
      website: str(body, 'website', 300),
      category: str(body, 'category', 40),
      type: str(body, 'type', 20),
      tagline: str(body, 'tagline', 400),
    };
    const cats = await allCategories(deps.db);
    const checked = checkNewListing(form, new Set(cats.map((x) => x.id)));
    if (!checked.ok) return page(c, form, checked.errors);
    const result = await requestListing(deps, v, checked.value);
    if (result.kind === 'sent') return c.redirect(`/business?sent=${encodeURIComponent(result.listing.slug)}`, 303);
    const fieldError = WEBSITE_ERROR[result.kind]?.(v);
    return fieldError ? page(c, form, [fieldError]) : page(c, form, [], result);
  });
}

/** What the business sees on its home page for a listing it asked for. */
export function draftNote(l: ListingRow, declined: { at: Date; reason: string } | null): string {
  return declined ? `Not added, because ${declined.reason}. We delete this note after 30 days.` : `We email you when ${l.name} is live.`;
}
