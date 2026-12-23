/** Suggested fixes, the business side (K06, G11, G12): see what a buyer says is wrong, fix it or say it's right. */
import type { Hono } from 'hono';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { type FieldError, str } from '../../platform/forms';
import { csrfToken } from '../../platform/http/middleware';
import { audit } from '../../platform/store';
import { charCount, formatDate, tidyText } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, TextArea } from '../../views/ui';
import { answerFix, FIX, FIX_FIELD_LABEL, type FixRow, fixByRef, type ListingRow, listingBySlug, openFixesFor } from '../catalog';
import { requireViewer } from '../identity';
import { canEditListing } from './domain';
import { sourceWords } from './fix-mail';
import * as svc from './service';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const DONE: Record<string, string> = {
  fixed: 'Thanks. The suggestion is closed.',
  kept: 'Sent. The desk checks the buyer’s source against your reason.',
};

const STATUS: Record<FixRow['status'], [string, 'neutral' | 'ok' | 'warn' | 'bad']> = {
  open: ['Waiting for you', 'warn'],
  fixed: ['You fixed it', 'ok'],
  kept: ['With the desk', 'neutral'],
  right: ['Checked: your page was right', 'ok'],
  changed: ['Checked: our note is on your page', 'bad'],
};

export function fixRoutes(r: Hono<AppEnv>) {
  /** The listing in the address, if the viewer may edit it. Anyone else gets a 404. */
  async function load(c: Ctx): Promise<ListingRow | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    return l && canEditListing(await svc.roleFor(c.var.deps, c.var.viewer!.id, l)) ? l : null;
  }

  r.get('/business/listings/:slug/fixes', requireViewer('business'), async (c) => {
    const l = await load(c);
    if (!l) return notFound(c);
    const open = await openFixesFor(c.var.deps.db, [l.id]);
    return render(c, { ...META, title: `Suggested fixes for ${l.name} | NaiView` }, <FixListPage l={l} items={open} />);
  });

  const page = async (c: Ctx, l: ListingRow, fix: FixRow, o: { errors?: FieldError[]; answer?: string } = {}, status: 200 | 409 | 422 = 200) =>
    render(
      c,
      { ...META, title: `Suggested fix ${fix.ref} | NaiView` },
      <FixPage l={l} fix={fix} errors={o.errors ?? []} answer={o.answer ?? ''} done={DONE[c.req.query('done') ?? '']} csrf={csrfToken(c)} />,
      status,
    );

  async function loadFix(c: Ctx): Promise<{ l: ListingRow; fix: FixRow } | null> {
    const l = await load(c);
    const fix = l ? await fixByRef(c.var.deps.db, c.req.param('ref') ?? '') : undefined;
    return l && fix && fix.listingId === l.id ? { l, fix } : null;
  }

  r.get('/business/listings/:slug/fixes/:ref', requireViewer('business'), async (c) => {
    const found = await loadFix(c);
    return found ? page(c, found.l, found.fix) : notFound(c);
  });

  r.post('/business/listings/:slug/fixes/:ref/:answer{fixed|kept}', requireViewer('business'), async (c) => {
    const found = await loadFix(c);
    if (!found) return notFound(c);
    const { l, fix } = found;
    const answer = c.req.param('answer') as 'fixed' | 'kept';
    const note = answer === 'kept' ? tidyText(str(await c.req.parseBody(), 'answer', FIX.answerMax * 4)) : null;
    if (note !== null) {
      const n = charCount(note);
      if (n < FIX.answerMin || n > FIX.answerMax) return page(c, l, fix, { errors: [{ field: 'answer', message: `Say why it’s right in ${FIX.answerMin} to ${FIX.answerMax} characters.` }], answer: note }, 422);
    }
    const deps = c.var.deps;
    const now = deps.now();
    const done = await deps.db.transaction(async (tx) => {
      if (!(await answerFix(tx, fix.id, c.var.viewer!.id, answer, note, now))) return false;
      await audit(tx, { actorId: c.var.viewer!.id, actorKind: 'user', action: `listing.fix_${answer}`, target: `listing:${l.id}`, detail: { ref: fix.ref } }, now);
      return true;
    });
    if (!done) return page(c, l, fix, { errors: [{ field: 'answer', message: 'This suggestion is already answered.' }] }, 409);
    return c.redirect(`/business/listings/${l.slug}/fixes/${fix.ref}?done=${answer}`, 303);
  });
}

function FixListPage(props: { l: ListingRow; items: FixRow[] }) {
  const base = `/business/listings/${props.l.slug}`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <p class="small">
        <a href={base}>{props.l.name}</a> › Suggested fixes
      </p>
      <div class="stack stack-xs">
        <h1 class="h1">Suggested fixes</h1>
        <p class="sub">Buyers who think a fact on your page is wrong. You have {FIX.days} days to fix it or tell us it’s right; then we check their source.</p>
      </div>
      {props.items.length ? (
        <ul class="stack stack-sm">
          {props.items.map((f) => (
            <li>
              <Card>
                <div class="row row-between">
                  <div class="stack stack-xs">
                    <h2 class="h3">
                      <a href={`${base}/fixes/${f.ref}`}>
                        {FIX_FIELD_LABEL[f.field]}: {f.suggested}
                      </a>
                    </h2>
                    <p class="small muted">
                      {f.ref} · answer by {formatDate(f.dueAt)}
                    </p>
                  </div>
                  <Chip tone="warn">Waiting for you</Chip>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <p class="p">No suggestions are waiting for you.</p>
        </Card>
      )}
    </div>
  );
}

function FixPage(props: { l: ListingRow; fix: FixRow; errors: FieldError[]; answer: string; done?: string; csrf: string }) {
  const { l, fix } = props;
  const base = `/business/listings/${l.slug}`;
  const [label, tone] = STATUS[fix.status];
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <p class="small">
        <a href={base}>{l.name}</a> › <a href={`${base}/fixes`}>Suggested fixes</a> › {fix.ref}
      </p>
      <div class="stack stack-xs">
        <h1 class="h1">A buyer suggested a fix</h1>
        <p class="sub">
          {fix.ref} · <Chip tone={tone}>{label}</Chip>
        </p>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      <Card label="The suggestion">
        <KeyValue
          rows={[
            ['Field', FIX_FIELD_LABEL[fix.field]],
            ['Shown now', fix.shown ?? 'Nothing yet'],
            ['Suggested', fix.suggested],
            ['Where they saw it', sourceWords(fix.sourceUrl)],
            ['Answer by', formatDate(fix.dueAt)],
          ]}
        />
        <p class="small">The buyer’s name stays private. Open their source to check it yourself.</p>
        <p class="p">
          <a href={fix.sourceUrl} rel="nofollow noopener noreferrer" target="_blank">
            Open the source
          </a>
        </p>
      </Card>
      {fix.status === 'open' ? (
        <div class="cards">
          <Card label="It was wrong">
            <h2 class="h2">It was wrong</h2>
            <p class="p">Change it in your details, then close the suggestion.</p>
            <div class="row">
              <LinkButton href={`${base}/details`} kind="secondary">
                Edit details
              </LinkButton>
              <form method="post" action={`${base}/fixes/${fix.ref}/fixed`}>
                <CsrfField token={props.csrf} />
                <Button>I’ve fixed it</Button>
              </form>
            </div>
          </Card>
          <Card label="It’s right">
            <h2 class="h2">It’s right as it is</h2>
            <form method="post" action={`${base}/fixes/${fix.ref}/kept`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <TextArea id="answer" label="Why it’s right" hint={`${FIX.answerMin} to ${FIX.answerMax} characters. The desk reads this with the buyer’s source.`} value={props.answer} error={errFor(props.errors, 'answer')} rows={3} maxlength={FIX.answerMax} />
              <div>
                <Button kind="secondary">Tell NaiView it’s right</Button>
              </div>
            </form>
          </Card>
        </div>
      ) : fix.answer ? (
        <Card label="Your answer">
          <h2 class="h2">Your answer</h2>
          <p class="p">{fix.answer}</p>
        </Card>
      ) : null}
    </div>
  );
}
