/** Asking NaiView to rename a product or move it to another category (G13). Owners and admins ask; the desk decides. */
import type { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, hitLimit } from '../../platform/store';
import { formatDate } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, Button, Card, Crumbs, CsrfField, ErrorSummary, errFor, KeyValue, SelectField, TextArea, TextField } from '../../views/ui';
import { allCategories, askChange, type CategoryRow, CHANGE, type ChangeForm, type ChangeRow, changesOf, checkChange, type ListingRow, listingBySlug } from '../catalog';
import { requireViewer } from '../identity';
import { canManageTeam } from './domain';
import * as svc from './service';
import { stepFirst } from './step-up';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const BLANK: ChangeForm = { what: '', name: '', category: '', reason: '' };

/** "name from Patang CRM to Patang One", for the business's pages. */
export function changeLine(c: ChangeRow, cats: CategoryRow[]): string {
  const to = c.toName ?? cats.find((x) => x.id === c.toCategoryId)?.name ?? 'a removed category';
  return `${c.what} from ${c.fromText} to ${to}`;
}

/** What happened to the last request, as a sentence. */
export function decisionLine(c: ChangeRow, cats: CategoryRow[]): string {
  const on = c.decidedAt ? formatDate(c.decidedAt) : '';
  return c.status === 'approved' ? `On ${on} we changed the ${changeLine(c, cats)}.` : `On ${on} we didn’t change the ${changeLine(c, cats)}, because ${c.answer ?? 'it didn’t fit our rules'}.`;
}

export function changeRoutes(r: Hono<AppEnv>) {
  /** Owners and admins only. Anyone else, on the team or not, gets a 404 like every other business page. */
  async function load(c: Ctx): Promise<ListingRow | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    return l?.vendorId && canManageTeam(await svc.roleFor(c.var.deps, c.var.viewer!.id, l)) ? l : null;
  }

  async function page(c: Ctx, l: ListingRow, o: { form?: ChangeForm; errors?: FieldError[] } = {}, status: 200 | 409 | 422 | 429 = 200) {
    const db = c.var.deps.db;
    const [cats, changes] = await Promise.all([allCategories(db), changesOf(db, l.id)]);
    return render(
      c,
      { ...META, title: `Name or category of ${l.name} | NaiView` },
      <ChangePage l={l} cats={cats} open={changes.open} last={changes.last} form={o.form ?? BLANK} errors={o.errors ?? []} sent={c.req.query('done') === 'sent'} csrf={csrfToken(c)} />,
      status,
    );
  }

  r.get('/business/listings/:slug/change', requireViewer('business'), async (c) => {
    const l = await load(c);
    return l ? page(c, l) : notFound(c);
  });

  r.post('/business/listings/:slug/change', requireViewer('business'), async (c) => {
    const l = await load(c);
    if (!l) return notFound(c);
    const step = await stepFirst(c, `/business/listings/${l.slug}/change`);
    if (step) return step;
    const body = await c.req.parseBody();
    const form: ChangeForm = { what: str(body, 'what', 10), name: str(body, 'name', 240), category: str(body, 'category', 40), reason: str(body, 'reason', CHANGE.reasonMax * 4) };
    const deps = c.var.deps;
    const cats = await allCategories(deps.db);
    const checked = checkChange(form, { name: l.name, categoryId: l.primaryCategoryId }, new Set(cats.map((x) => x.id)));
    if (!checked.ok) return page(c, l, { form, errors: checked.errors }, 422);
    // Someone on the team asked first: the page shows theirs, and this try doesn't count.
    if ((await changesOf(deps.db, l.id)).open) return page(c, l, {}, 409);
    const now = deps.now();
    // One waiting request per listing stops a flood; this stops asking again and again after each answer.
    if (!(await hitLimit(deps.db, `listing-change:${l.id}`, CHANGE.perDay, 86_400, now)).ok) {
      return page(c, l, { form, errors: [{ field: `${checked.value.what}-reason`, message: `You’ve asked ${CHANGE.perDay} times today. Ask again tomorrow.` }] }, 429);
    }
    const fromText = checked.value.what === 'name' ? l.name : (cats.find((x) => x.id === l.primaryCategoryId)?.name ?? 'its category');
    const saved = await deps.db.transaction(async (tx) => {
      const row = await askChange(tx, l, l.vendorId!, c.var.viewer!.id, fromText, checked.value, now);
      if (!row) return false;
      await audit(tx, { actorId: c.var.viewer!.id, actorKind: 'user', action: 'listing.change_asked', target: `listing:${l.id}`, detail: { id: row.id, what: row.what } }, now);
      return true;
    });
    if (!saved) return page(c, l, {}, 409);
    return c.redirect(`/business/listings/${l.slug}/change?done=sent`, 303);
  });
}

function ChangePage(props: { l: ListingRow; cats: CategoryRow[]; open: ChangeRow | null; last: ChangeRow | null; form: ChangeForm; errors: FieldError[]; sent: boolean; csrf: string }) {
  const { l, cats, open, last, form: f, errors: e } = props;
  const base = `/business/listings/${l.slug}`;
  const now = cats.find((x) => x.id === l.primaryCategoryId)?.name ?? '';
  const reasonHint = `${CHANGE.reasonMin} to ${CHANGE.reasonMax} characters. Our team reads it; links to your own website help.`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Details', href: `${base}/details` }, { name: 'Name or category' }]} />
      <div class="stack stack-xs">
        <h1 class="h1">Change the name or category</h1>
        <p class="sub">Our team checks each change before it shows. The page’s web address stays the same.</p>
      </div>
      {props.sent ? (
        <Alert tone="ok" role="status">
          Sent. We’ll email you when our team decides.
        </Alert>
      ) : null}
      <ErrorSummary errors={e} />
      {open ? (
        <Card label="Waiting for our team">
          <h2 class="h2">Waiting for our team</h2>
          <KeyValue
            rows={[
              ['Change', `${open.what === 'name' ? 'Name' : 'Category'}${changeLine(open, cats).slice(open.what.length)}`],
              ['Why', open.reason],
              ['Asked', formatDate(open.createdAt)],
            ]}
          />
          <p class="small">You can ask for another change once this one is decided.</p>
        </Card>
      ) : (
        <>
          <Card label="New name">
            <h2 class="h2">New name</h2>
            <form method="post" action={`${base}/change`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <input type="hidden" name="what" value="name" />
              <TextField id="name" label="New name" value={f.what === 'name' ? f.name : ''} maxlength={60} hint={`Now: ${l.name}. 2 to 60 characters.`} error={errFor(e, 'name')} />
              <TextArea id="name-reason" name="reason" label="Why change the name" hint={reasonHint} value={f.what === 'name' ? f.reason : ''} rows={3} maxlength={CHANGE.reasonMax} error={errFor(e, 'name-reason')} />
              <div>
                <Button type="submit">Ask to change the name</Button>
              </div>
            </form>
          </Card>
          <Card label="New category">
            <h2 class="h2">New category</h2>
            <form method="post" action={`${base}/change`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <input type="hidden" name="what" value="category" />
              <SelectField
                id="category"
                label="New category"
                options={cats.filter((x) => x.id !== l.primaryCategoryId).map((x): [string, string] => [x.id, x.name])}
                value={f.what === 'category' ? f.category : ''}
                hint={`Now: ${now}.`}
                error={errFor(e, 'category')}
              />
              <TextArea id="category-reason" name="reason" label="Why change the category" hint={reasonHint} value={f.what === 'category' ? f.reason : ''} rows={3} maxlength={CHANGE.reasonMax} error={errFor(e, 'category-reason')} />
              {l.promises.length ? <p class="small">Moving clears your promises, because each category has its own needs.</p> : null}
              <div>
                <Button type="submit">Ask to change the category</Button>
              </div>
            </form>
          </Card>
        </>
      )}
      {last ? (
        <Card label="Last decision">
          <h2 class="h2">Last decision</h2>
          <p class="p">{decisionLine(last, cats)}</p>
        </Card>
      ) : null}
    </div>
  );
}
