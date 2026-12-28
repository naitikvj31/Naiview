/** Listing changes (G13): businesses asking to rename a product, move it to another category or show a logo. Approving changes the page. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, emit } from '../../platform/store';
import { formatDate } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, KeyValue, TextArea } from '../../views/ui';
import { allCategories, applyChange, CHANGE, changeAnswer, changeById, type ChangeRow, changesToDecide, decideChange, type ListingRow, listingById, listingsByIds, type LogoRow, logosToDecide } from '../catalog';
import { requireStaff } from '../staff';
import { CATALOG, shell } from './shell';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WHAT: Record<ChangeRow['what'], string> = { name: 'Name', category: 'Category' };
const DONE: Record<string, string> = {
  approved: 'Approved. The page shows it within a minute, and we emailed the person who asked.',
  refused: 'Refused. Nothing changed on the page, and we emailed the person who asked.',
};
const STATE_WORD: Record<string, string> = { unclaimed: 'no longer claimed', suspended: 'suspended', discontinued: 'discontinued', merged: 'merged into another', draft: 'a draft' };

interface Found {
  c: ChangeRow;
  l: ListingRow;
  to: string;
  /** Why approving isn't possible any more, if it isn't. */
  blocked: string | null;
}

function ChangesPage(props: { items: { c: ChangeRow; product: string; to: string }[]; logos: { x: LogoRow; product: string }[]; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Listing changes</h1>
          <p class="sub">Businesses asking to rename a product, move it to another category or show a logo. The page’s web address never changes.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card tag="section" label="To decide">
        {props.items.length || props.logos.length ? (
          <div class="tbl-wrap">
            <table class="tbl tbl-cards">
              <thead>
                <tr>
                  <th>Change</th>
                  <th>Product</th>
                  <th>Asked</th>
                </tr>
              </thead>
              <tbody>
                {props.items.map(({ c, product, to }) => (
                  <tr>
                    <td data-label="Change">
                      <a href={`/listing-changes/${c.id}`}>
                        {WHAT[c.what]}: {c.fromText} to {to}
                      </a>
                    </td>
                    <td data-label="Product">{product}</td>
                    <td data-label="Asked">{formatDate(c.createdAt)}</td>
                  </tr>
                ))}
                {props.logos.map(({ x, product }) => (
                  <tr>
                    <td data-label="Change">
                      <a href={`/listing-logos/${x.id}`}>Logo for {product}</a>
                    </td>
                    <td data-label="Product">{product}</td>
                    <td data-label="Asked">{formatDate(x.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="p">Nothing to decide.</p>
        )}
      </Card>
    </>
  );
}

function ChangePage(props: Found & { site: string; answer: string; errors: FieldError[]; csrf: string }) {
  const { c, l } = props;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">
            {WHAT[c.what]} change for {l.name}
          </h1>
          <p class="sub">
            Asked {formatDate(c.createdAt)} by {l.companyName}
          </p>
        </div>
      </div>
      <div class="desk-grid">
        <Card tag="section" label="The request">
          <h2 class="h2">The request</h2>
          <KeyValue
            rows={[
              ['Now', c.fromText],
              ['Asked for', props.to],
              ['Why', c.reason],
            ]}
          />
          <p class="small">{c.what === 'name' ? 'The web address stays the same, so links and search results keep working.' : 'Moving clears the product’s promises: they are needs of its old category.'}</p>
          <p class="p">
            <a href={`${props.site}/products/${l.slug}/reviews`} rel="noopener noreferrer" target="_blank">
              Open the product page
            </a>
          </p>
        </Card>
        <Card tag="section" label="Decide">
          <h2 class="h2">Decide</h2>
          <ErrorSummary errors={props.errors} />
          {props.blocked ? (
            <Alert tone="warn">{props.blocked}</Alert>
          ) : (
            <form method="post" action={`/listing-changes/${c.id}/approve`}>
              <CsrfField token={props.csrf} />
              <Button type="submit">Approve the change</Button>
            </form>
          )}
          <form method="post" action={`/listing-changes/${c.id}/refuse`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextArea
              id="answer"
              label="Why not"
              hint={`Finish the sentence “We can’t make this change because …”. ${CHANGE.answerMin} to ${CHANGE.answerMax} characters, emailed to the person who asked.`}
              value={props.answer}
              rows={3}
              maxlength={CHANGE.answerMax}
              error={errFor(props.errors, 'answer')}
            />
            <div>
              <Button type="submit" kind="secondary">
                Refuse the change
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}

export function changeDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(CATALOG);

  r.get('/listing-changes', only, async (c) => {
    const db = c.var.deps.db;
    const [changes, cats, logos] = await Promise.all([changesToDecide(db), allCategories(db), logosToDecide(db)]);
    const names = new Map((await listingsByIds(db, [...new Set([...changes, ...logos].map((x) => x.listingId))])).map((l) => [l.id, l.name]));
    const catName = new Map(cats.map((x) => [x.id, x.name]));
    const items = changes.map((x) => ({ c: x, product: names.get(x.listingId) ?? 'Removed listing', to: x.toName ?? catName.get(x.toCategoryId!) ?? 'A removed category' }));
    return renderDesk(c, 'Listing changes', <ChangesPage items={items} logos={logos.map((x) => ({ x, product: names.get(x.listingId) ?? 'a removed listing' }))} done={DONE[c.req.query('done') ?? '']} />, { shell: await shell(c, '/listing-changes') });
  });

  /** The request in the address while it waits, with its listing and whether it can still be approved. */
  async function load(c: Ctx): Promise<Found | null> {
    const db = c.var.deps.db;
    const id = c.req.param('id') ?? '';
    const found = UUID.test(id) ? await changeById(db, id) : undefined;
    const l = found?.status === 'open' ? await listingById(db, found.listingId) : undefined;
    if (!found || !l) return null;
    const cat = found.toCategoryId ? (await allCategories(db)).find((x) => x.id === found.toCategoryId) : undefined;
    const blocked =
      l.vendorId !== found.vendorId
        ? 'Another business runs this listing now, so the change can only be refused.'
        : l.state !== 'claimed'
          ? `The listing is ${STATE_WORD[l.state] ?? l.state} now, so the change can only be refused.`
          : found.what === 'category' && !cat
            ? 'That category is gone, so the change can only be refused.'
            : null;
    return { c: found, l, to: found.toName ?? cat?.name ?? 'A removed category', blocked };
  }

  const page = async (c: Ctx, found: Found, answer: string, errors: FieldError[]) =>
    renderDesk(c, `${WHAT[found.c.what]} change for ${found.l.name}`, <ChangePage {...found} site={c.var.deps.config.siteUrl} answer={answer} errors={errors} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/listing-changes'),
      status: errors.length ? 422 : 200,
    });

  r.get('/listing-changes/:id', only, async (c) => {
    const found = await load(c);
    return found ? page(c, found, '', []) : notFound(c);
  });

  r.post('/listing-changes/:id/:verdict{approve|refuse}', only, async (c) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const approve = c.req.param('verdict') === 'approve';
    let answer: string | null = null;
    if (approve && found.blocked) return page(c, found, '', [{ field: 'answer', message: found.blocked }]);
    if (!approve) {
      const raw = str(await c.req.parseBody(), 'answer', CHANGE.answerMax * 4);
      answer = changeAnswer(raw);
      if (!answer) return page(c, found, raw, [{ field: 'answer', message: `Say why in ${CHANGE.answerMin} to ${CHANGE.answerMax} characters.` }]);
    }
    const deps = c.var.deps;
    const now = deps.now();
    const by = c.var.staff!.memberId;
    const { l } = found;
    const decided = await deps.db.transaction(async (tx) => {
      const row = await decideChange(tx, found.c.id, by, approve, answer, now);
      if (!row) return false;
      if (approve) await applyChange(tx, row, now);
      await audit(tx, { actorId: by, actorKind: 'staff', action: 'listing.change_decided', target: `listing:${l.id}`, detail: { id: row.id, what: row.what, approved: approve } }, now);
      await emit(tx, 'listing.change_decided', { id: row.id, hadPromises: l.promises.length > 0 }, now);
      if (approve) await emit(tx, 'listing.changed', { listingId: l.id }, now);
      if (approve && row.what === 'category') await emit(tx, 'listing.moved', { listingId: l.id, from: l.primaryCategoryId }, now);
      return true;
    });
    if (!decided) return notFound(c);
    return c.redirect(`/listing-changes?done=${approve ? 'approved' : 'refused'}`, 303);
  });

  return r;
}
