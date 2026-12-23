/** Listing fixes (K06): suggestions the business didn't fix in time, or said were right. The desk checks the source. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, emit } from '../../platform/store';
import { charCount, formatDate, hostBelongsTo, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, TextArea } from '../../views/ui';
import { decideFix, FIX, FIX_FIELD_LABEL, type FixRow, fixByRef, fixesToCheck, isFixRef, type ListingRow, listingById, listingsByIds } from '../catalog';
import { requireStaff } from '../staff';
import { CATALOG, shell } from './shell';

const DONE: Record<string, string> = {
  right: 'Done. The note is on the product page within 15 minutes, and we emailed the business.',
  page: 'Done. Nothing changed on the page, and we emailed the business.',
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

function FixesPage(props: { items: { fix: FixRow; product: string }[]; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Listing fixes</h1>
          <p class="sub">Buyers’ suggestions the business didn’t fix in {FIX.days} days, or said were right. Check the source, then decide.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card tag="section" label="To check">
        {props.items.length ? (
          <div class="tbl-wrap">
            <table class="tbl tbl-cards">
              <thead>
                <tr>
                  <th>Suggestion</th>
                  <th>Product</th>
                  <th>Why it’s here</th>
                </tr>
              </thead>
              <tbody>
                {props.items.map(({ fix, product }) => (
                  <tr>
                    <td data-label="Suggestion">
                      <a href={`/listing-fixes/${fix.ref}`}>
                        {FIX_FIELD_LABEL[fix.field]}: {fix.suggested}
                      </a>
                    </td>
                    <td data-label="Product">{product}</td>
                    <td data-label="Why it’s here">
                      {fix.status === 'kept' ? <Chip tone="neutral">Business says it’s right</Chip> : <Chip tone="warn">{fix.answeredAt ? 'Answered' : 'No answer in time'}</Chip>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="p">Nothing to check.</p>
        )}
      </Card>
    </>
  );
}

function FixCheckPage(props: { fix: FixRow; l: ListingRow; note: string; errors: FieldError[]; csrf: string }) {
  const { fix, l } = props;
  const own = l.websiteDomain ? hostBelongsTo(hostOf(fix.sourceUrl), l.websiteDomain) : false;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">
            {FIX_FIELD_LABEL[fix.field]} on {l.name}
          </h1>
          <p class="sub">
            {fix.ref} · suggested {formatDate(fix.createdAt)}
          </p>
        </div>
      </div>
      <div class="desk-grid">
        <Card tag="section" label="The suggestion">
          <h2 class="h2">The suggestion</h2>
          <KeyValue
            rows={[
              ['Shown now', fix.shown ?? 'Nothing yet'],
              ['Suggested', fix.suggested],
              ['Source', fix.sourceUrl],
              ['Business', fix.status === 'kept' ? `Says it’s right: “${fix.answer ?? ''}”` : l.vendorId ? 'Didn’t answer in time' : 'Nobody has claimed this listing'],
            ]}
          />
          <p class="small">{own ? 'The source is on the business’s own website.' : 'The source is not on the business’s own website. Check it’s current and about this product.'}</p>
          <p class="p">
            <a href={fix.sourceUrl} rel="nofollow noopener noreferrer" target="_blank">
              Open the source
            </a>
          </p>
        </Card>
        <Card tag="section" label="Decide">
          <h2 class="h2">Decide</h2>
          <ErrorSummary errors={props.errors} />
          <form method="post" action={`/listing-fixes/${fix.ref}/right`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextArea
              id="note"
              label="Our note for the product page"
              hint={`${FIX.valueMin} to ${FIX.valueMax} characters. Buyers see it as “Checked by NaiView” until the business updates its details.`}
              value={props.note}
              rows={2}
              maxlength={FIX.valueMax}
              error={errFor(props.errors, 'note')}
            />
            <div>
              <Button type="submit">The suggestion is right</Button>
            </div>
          </form>
          <form method="post" action={`/listing-fixes/${fix.ref}/page`}>
            <CsrfField token={props.csrf} />
            <Button type="submit" kind="secondary">
              The page is right
            </Button>
          </form>
        </Card>
      </div>
    </>
  );
}

export function fixDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(CATALOG);

  r.get('/listing-fixes', only, async (c) => {
    const db = c.var.deps.db;
    const now = c.var.deps.now();
    const fixes = await fixesToCheck(db, now);
    const names = new Map((await listingsByIds(db, [...new Set(fixes.map((f) => f.listingId))])).map((l) => [l.id, l.name]));
    const items = fixes.map((fix) => ({ fix, product: names.get(fix.listingId) ?? 'Removed listing' }));
    return renderDesk(c, 'Listing fixes', <FixesPage items={items} done={DONE[c.req.query('done') ?? '']} />, { shell: await shell(c, '/listing-fixes') });
  });

  /** The fix in the address while it still waits for the desk, with its listing. */
  async function load(c: Ctx): Promise<{ fix: FixRow; l: ListingRow } | null> {
    const ref = c.req.param('ref') ?? '';
    const fix = isFixRef(ref) ? await fixByRef(c.var.deps.db, ref) : undefined;
    const waiting = fix && (fix.status === 'kept' || (fix.status === 'open' && fix.dueAt <= c.var.deps.now()));
    const l = waiting ? await listingById(c.var.deps.db, fix.listingId) : undefined;
    return fix && l ? { fix, l } : null;
  }

  const page = async (c: Ctx, found: { fix: FixRow; l: ListingRow }, note: string, errors: FieldError[]) =>
    renderDesk(c, `Listing fix ${found.fix.ref}`, <FixCheckPage fix={found.fix} l={found.l} note={note} errors={errors} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/listing-fixes'),
      status: errors.length ? 422 : 200,
    });

  r.get('/listing-fixes/:ref', only, async (c) => {
    const found = await load(c);
    return found ? page(c, found, `${FIX_FIELD_LABEL[found.fix.field]}: ${found.fix.suggested}`, []) : notFound(c);
  });

  r.post('/listing-fixes/:ref/:verdict{right|page}', only, async (c) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const right = c.req.param('verdict') === 'right';
    const note = right ? tidyText(str(await c.req.parseBody(), 'note', FIX.valueMax * 4)).replace(/\s+/g, ' ') : null;
    if (note !== null && (charCount(note) < FIX.valueMin || charCount(note) > FIX.valueMax)) {
      return page(c, found, note, [{ field: 'note', message: `Write the note in ${FIX.valueMin} to ${FIX.valueMax} characters.` }]);
    }
    const deps = c.var.deps;
    const now = deps.now();
    const by = c.var.staff!.memberId;
    const decided = await deps.db.transaction(async (tx) => {
      const row = await decideFix(tx, found.fix.id, by, right, note, now);
      if (!row) return false;
      await audit(tx, { actorId: by, actorKind: 'staff', action: 'listing.fix_decided', target: `listing:${found.l.id}`, detail: { ref: row.ref, right } }, now);
      if (found.l.vendorId) await emit(tx, 'listing.fix_checked', { id: row.id }, now);
      if (right) await emit(tx, 'listing.changed', { listingId: found.l.id }, now);
      return true;
    });
    if (!decided) return notFound(c);
    return c.redirect(`/listing-fixes?done=${right ? 'right' : 'page'}`, 303);
  });

  return r;
}
