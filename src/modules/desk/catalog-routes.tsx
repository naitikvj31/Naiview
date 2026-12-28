/** The Trust lead's catalog work: suspending or retiring a listing (A07) and keeping a category's needs (A08). */
import { Hono } from 'hono';
import { randomId } from '../../platform/crypto';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, auditTrail, emit } from '../../platform/store';
import { charCount, tidyText } from '../../platform/text';
import { notFound } from '../../views/errors';
import { renderDesk } from '../../views/desk';
import {
  addNeed, allCategories, type CategoryRow, categoryListingIds, changeNeed, checkNeed, declineDraft, deleteNeed, deskListings, draftsWaiting, listedAt, type ListingRow, type ListingStanding,
  listingBySlug, logosOf, moveNeedUp, type NeedChange, needById, type NeedRow, needsOf, promiseCounts, publishDraft, requestOf, setStanding, standingOf,
} from '../catalog';
import { personFor } from '../identity';
import { needAnswerCounts, statusCounts } from '../reviews';
import { namesOf, requireStaff } from '../staff';
import {
  DECLINE, DraftPage, type DraftView, type HistoryLine, type ListingLine, ListingPage, ListingsPage, type NeedFormValues, type NeedLine, NeedsPage, standingLabel, type StandingForm,
} from './catalog-views';
import { CATALOG, shell } from './shell';

const STANDINGS: readonly ListingStanding[] = ['live', 'suspended', 'discontinued'];
const REASON = { min: 10, max: 200 } as const;
const NOTE_MAX = 500;

const LISTING_DONE: Record<ListingStanding, (name: string) => string> = {
  live: (n) => `${n} is live again.`,
  suspended: (n) => `${n} is suspended. Its owners have an email.`,
  discontinued: (n) => `${n} is marked no longer sold.`,
};

const DRAFT_DONE: Record<string, (name: string) => string> = {
  published: (n) => `${n} is live. The business has an email.`,
  declined: (n) => `${n} wasn’t added. The business has an email with your reason.`,
};

const NEED_DONE: Record<string, string> = {
  added: 'Need added.',
  changed: 'Saved. The address stays the same.',
  moved: 'Moved up.',
  deleted: 'Need deleted.',
  used: 'That need has answers or promises now, so it stays.',
};

/** Why a listing changed, as its history on the desk says it. */
function historyText(a: { action: string; detail: Record<string, unknown> }, by: string, listing: ListingRow): string {
  if (a.action === 'listing.claimed') return `Claimed by ${listing.companyName}`;
  if (a.action === 'listing.requested') return `Listed by ${listing.companyName}`;
  if (a.action === 'listing.published') return `Checked and published by ${by}`;
  if (a.action === 'listing.details') {
    const changed = (a.detail as { changed?: string[] }).changed ?? [];
    return changed.length ? `Details changed by ${listing.companyName}: ${changed.join(', ')}` : `Details saved by ${listing.companyName}, nothing changed`;
  }
  if (a.action === 'listing.logo_decided') return a.detail.approved ? `Logo approved by ${by}` : `Logo refused by ${by}`;
  if (a.action === 'listing.logo_removed') return `Logo removed by ${listing.companyName}`;
  const d = a.detail as { to?: ListingStanding; reason?: string; note?: string };
  if (a.action === 'listing.logo_taken_down') return `Logo taken down by ${by}: ${d.reason}`;
  const why = d.reason ?? d.note;
  if (d.to === 'suspended') return `Suspended by ${by}${why ? `: ${why}` : ''}`;
  if (d.to === 'discontinued') return `Marked no longer sold by ${by}${why ? `: ${why}` : ''}`;
  return `Live again, by ${by}${why ? `: ${why}` : ''}`;
}

function checkStanding(f: StandingForm, current: ListingStanding): { ok: true; to: ListingStanding; reason: string; note: string } | { ok: false; errors: FieldError[] } {
  const to = STANDINGS.find((s) => s === f.standing);
  const reason = tidyText(f.reason).replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
  const note = tidyText(f.note);
  const errors: FieldError[] = [];
  if (!to) errors.push({ field: 'standing', message: 'Choose a state.' });
  else if (to === current) errors.push({ field: 'standing', message: `It’s already ${standingLabel(to).toLowerCase()}. Choose another state to change it.` });
  if (to === 'suspended' && (charCount(reason) < REASON.min || charCount(reason) > REASON.max)) {
    errors.push({ field: 'reason', message: `Finish the sentence for the owner in ${REASON.min} to ${REASON.max} characters.` });
  }
  if (to !== 'suspended' && charCount(note) > NOTE_MAX) errors.push({ field: 'note', message: `Keep the note under ${NOTE_MAX} characters.` });
  if (errors.length || !to) return { ok: false, errors };
  return { ok: true, to, reason: to === 'suspended' ? reason : '', note: to === 'suspended' ? '' : note };
}

export function catalogRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(CATALOG);

  // ---- Listings -----------------------------------------------------------------------------------

  r.get('/listings', only, async (c) => {
    const db = c.var.deps.db;
    const q = tidyText(c.req.query('q') ?? '').slice(0, 80);
    const [found, cats, drafts] = await Promise.all([deskListings(db, q), allCategories(db), draftsWaiting(db)]);
    const names = new Map(cats.map((x) => [x.id, x.name]));
    const lines: ListingLine[] = found.map((l) => ({ listing: l, standing: standingOf(l)!, category: names.get(l.primaryCategoryId) ?? '' }));
    const waiting = drafts.map((d) => ({ listing: d.listing, category: names.get(d.listing.primaryCategoryId) ?? '', askedAt: d.request.createdAt }));
    const doneOn = c.req.query('l') ? await listingBySlug(db, c.req.query('l')!) : undefined;
    const done = doneOn ? DRAFT_DONE[c.req.query('done') ?? '']?.(doneOn.name) : undefined;
    return renderDesk(c, 'Listings', <ListingsPage q={q} lines={lines} drafts={waiting} done={done} />, { shell: await shell(c, '/listings') });
  });

  // ---- New listings a business asked for --------------------------------------------------------------

  async function draftPage(c: Ctx, l: ListingRow, o: { reason?: string; errors?: FieldError[] } = {}) {
    const deps = c.var.deps;
    const req = await requestOf(deps.db, l.id);
    if (!req || req.declinedAt) return notFound(c);
    const [cats, who, same] = await Promise.all([allCategories(deps.db), personFor(deps, req.requestedBy), listedAt(deps.db, l.websiteDomain)]);
    const draft: DraftView = {
      listing: l,
      category: cats.find((x) => x.id === l.primaryCategoryId)?.name ?? '',
      askedAt: req.createdAt,
      askedBy: who ? { name: who.name, emailMasked: who.emailMasked } : null,
      sameSite: same,
    };
    return renderDesk(c, l.name, <DraftPage draft={draft} reason={o.reason ?? ''} errors={o.errors ?? []} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/listings'),
      status: o.errors?.length ? 422 : 200,
    });
  }

  const draftOf = async (c: Ctx) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    return l?.state === 'draft' ? l : undefined;
  };

  r.post('/listings/:slug/publish', only, async (c) => {
    const deps = c.var.deps;
    const l = await draftOf(c);
    if (!l) return notFound(c);
    const now = deps.now();
    const done = await deps.db.transaction(async (tx) => {
      if (!(await publishDraft(tx, l.id, now))) return false;
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'listing.published', target: `listing:${l.id}` }, now);
      await emit(tx, 'listing.changed', { listingId: l.id }, now);
      await emit(tx, 'listing.published', { listingId: l.id }, now);
      return true;
    });
    return c.redirect(done ? `/listings?done=published&l=${l.slug}` : '/listings', 303);
  });

  r.post('/listings/:slug/decline', only, async (c) => {
    const deps = c.var.deps;
    const l = await draftOf(c);
    if (!l) return notFound(c);
    const raw = str(await c.req.parseBody(), 'reason', 600);
    const reason = tidyText(raw).replace(/\s+/g, ' ').replace(/^because\s+/i, '').replace(/[.\s]+$/, '');
    if (charCount(reason) < DECLINE.min || charCount(reason) > DECLINE.max) {
      return draftPage(c, l, { reason: raw, errors: [{ field: 'reason', message: `Finish the sentence for the business in ${DECLINE.min} to ${DECLINE.max} characters.` }] });
    }
    const now = deps.now();
    const done = await deps.db.transaction(async (tx) => {
      if (!(await declineDraft(tx, l.id, reason, now))) return false;
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'listing.declined', target: `listing:${l.id}`, detail: { reason } }, now);
      await emit(tx, 'listing.declined', { listingId: l.id }, now);
      return true;
    });
    return c.redirect(done ? `/listings?done=declined&l=${l.slug}` : '/listings', 303);
  });

  async function listingPage(c: Ctx, l: ListingRow, o: { form?: StandingForm; errors?: FieldError[]; done?: string } = {}) {
    const deps = c.var.deps;
    const standing = standingOf(l)!;
    const [counts, cats, standingTrail, detailsTrail, logos] = await Promise.all([
      statusCounts(deps.db, [l.id]),
      allCategories(deps.db),
      auditTrail(deps.db, `listing:${l.id}`, ['listing.requested', 'listing.published', 'listing.claimed', 'listing.standing']),
      // Fetched apart, so a business saving often never pushes a suspension out of view.
      auditTrail(deps.db, `listing:${l.id}`, ['listing.details', 'listing.logo_decided', 'listing.logo_removed', 'listing.logo_taken_down'], 5),
      logosOf(deps.db, l.id),
    ]);
    const trail = [...standingTrail, ...detailsTrail].sort((a, b) => a.seq - b.seq);
    const staff = await namesOf(deps, [...new Set(trail.filter((a) => a.actorKind === 'staff' && a.actorId).map((a) => a.actorId!))]);
    const history: HistoryLine[] = trail.map((a) => ({ at: a.at, text: historyText(a, staff.get(a.actorId ?? '') ?? 'a former colleague', l) }));
    return renderDesk(
      c,
      l.name,
      <ListingPage
        listing={l}
        standing={standing}
        category={cats.find((x) => x.id === l.primaryCategoryId)?.name ?? ''}
        published={counts[l.id]?.published ?? 0}
        history={history}
        form={o.form ?? { standing: '', reason: '', note: '' }}
        errors={o.errors ?? []}
        csrf={csrfToken(c)}
        done={o.done}
        siteUrl={deps.config.siteUrl}
        logoId={logos.live?.id}
      />,
      { shell: await shell(c, '/listings'), status: o.errors?.length ? 422 : 200 },
    );
  }

  r.get('/listings/:slug', only, async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (l?.state === 'draft') return draftPage(c, l);
    if (!l || !standingOf(l)) return notFound(c);
    const done = STANDINGS.find((s) => s === c.req.query('done'));
    return listingPage(c, l, { done: done ? LISTING_DONE[done](l.name) : undefined });
  });

  r.post('/listings/:slug/state', only, async (c) => {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug'));
    const current = l ? standingOf(l) : null;
    if (!l || !current) return notFound(c);
    const body = await c.req.parseBody();
    const form: StandingForm = { standing: str(body, 'standing', 20), reason: str(body, 'reason', 600), note: str(body, 'note', 1500) };
    const checked = checkStanding(form, current);
    if (!checked.ok) return listingPage(c, l, { form, errors: checked.errors });
    const now = deps.now();
    const by = c.var.staff!.memberId;
    const changed = await deps.db.transaction(async (tx) => {
      const before = await setStanding(tx, l.id, checked.to, now);
      if (!before) return false;
      const caseId = checked.to === 'suspended' ? `S-${randomId(6).toUpperCase()}` : undefined;
      await audit(
        tx,
        { actorId: by, actorKind: 'staff', action: 'listing.standing', target: `listing:${l.id}`, detail: { from: before.state, to: checked.to, reason: checked.reason || undefined, note: checked.note || undefined, caseId } },
        now,
      );
      await emit(tx, 'listing.changed', { listingId: l.id }, now);
      if (caseId) await emit(tx, 'listing.suspended', { listingId: l.id, reason: checked.reason, caseId }, now);
      return true;
    });
    // Someone else changed it a moment ago: show the page as it is now.
    if (!changed) return c.redirect(`/listings/${l.slug}`, 303);
    return c.redirect(`/listings/${l.slug}?done=${checked.to}`, 303);
  });

  // ---- Needs --------------------------------------------------------------------------------------

  async function needLines(c: Ctx, cat: CategoryRow): Promise<NeedLine[]> {
    const db = c.var.deps.db;
    const list = await needsOf(db, cat.id);
    const ids = list.map((n) => n.id);
    const [answers, promises] = await Promise.all([needAnswerCounts(db, categoryListingIds(db, cat.id), ids), promiseCounts(db, cat.id, ids)]);
    return list.map((n) => ({ need: n, answers: answers.get(n.id) ?? 0, promises: promises.get(n.id) ?? 0 }));
  }

  async function needsPage(c: Ctx, cat: CategoryRow, o: { editing?: NeedRow | null; form?: NeedFormValues; errors?: FieldError[]; done?: string } = {}) {
    const db = c.var.deps.db;
    const [cats, lines] = await Promise.all([allCategories(db), needLines(c, cat)]);
    const editing = o.editing ?? null;
    return renderDesk(
      c,
      'Needs',
      <NeedsPage
        categories={cats}
        category={cat}
        lines={lines}
        editing={editing}
        form={o.form ?? (editing ? { name: editing.name, phrase: editing.phrase } : { name: '', phrase: '' })}
        errors={o.errors ?? []}
        csrf={csrfToken(c)}
        done={o.done}
      />,
      { shell: await shell(c, '/needs'), status: o.errors?.length ? 422 : 200 },
    );
  }

  const categoryOf = async (c: Ctx, slug: string | undefined) => {
    const cats = await allCategories(c.var.deps.db);
    return cats.find((x) => x.slug === slug) ?? (slug ? undefined : cats[0]);
  };
  const needsDone = (c: Ctx, cat: CategoryRow, what: keyof typeof NEED_DONE) => c.redirect(`/needs?category=${cat.slug}&done=${what}`, 303);
  const formOf = async (c: Ctx): Promise<NeedFormValues> => {
    const body = await c.req.parseBody();
    return { name: str(body, 'name', 100), phrase: str(body, 'phrase', 200) };
  };
  const NEED_ERROR: Record<Exclude<NeedChange['kind'], 'ok' | 'gone'>, FieldError> = {
    full: { field: 'name', message: 'This category has 8 needs. Delete or rename one first.' },
    taken: { field: 'name', message: 'This category already has a need with that name.' },
  };

  /** Changes to needs show on category, need and product pages: clear their cached copies. */
  const changedIn = (tx: Parameters<typeof emit>[0], categoryId: string, now: Date) => emit(tx, 'category.changed', { categoryId }, now);

  r.get('/needs', only, async (c) => {
    const cat = await categoryOf(c, c.req.query('category'));
    if (!cat) return notFound(c);
    const editId = c.req.query('edit');
    const editing = editId ? ((await needsOf(c.var.deps.db, cat.id)).find((n) => n.id === editId) ?? null) : null;
    return needsPage(c, cat, { editing, done: NEED_DONE[c.req.query('done') ?? ''] });
  });

  r.post('/needs', only, async (c) => {
    const deps = c.var.deps;
    const cat = await categoryOf(c, c.req.query('category'));
    if (!cat) return notFound(c);
    const form = await formOf(c);
    const checked = checkNeed(form);
    if (!checked.ok) return needsPage(c, cat, { form, errors: checked.errors });
    const now = deps.now();
    const result = await deps.db.transaction(async (tx) => {
      const added = await addNeed(tx, cat.id, checked.value, now);
      if (added.kind !== 'ok') return added;
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'need.added', target: `category:${cat.id}`, detail: { need: added.need.id, name: added.need.name } }, now);
      await changedIn(tx, cat.id, now);
      return added;
    });
    if (result.kind === 'gone') return notFound(c);
    if (result.kind !== 'ok') return needsPage(c, cat, { form, errors: [NEED_ERROR[result.kind]] });
    return needsDone(c, cat, 'added');
  });

  /** The need and its category, for the actions on one need. */
  const needAndCategory = async (c: Ctx) => {
    const need = await needById(c.var.deps.db, c.req.param('id') ?? '');
    const cat = need ? (await allCategories(c.var.deps.db)).find((x) => x.id === need.categoryId) : undefined;
    return need && cat ? { need, cat } : null;
  };

  r.post('/needs/:id/edit', only, async (c) => {
    const deps = c.var.deps;
    const found = await needAndCategory(c);
    if (!found) return notFound(c);
    const { need, cat } = found;
    const form = await formOf(c);
    const checked = checkNeed(form);
    if (!checked.ok) return needsPage(c, cat, { editing: need, form, errors: checked.errors });
    const others = (await needsOf(deps.db, cat.id)).filter((n) => n.id !== need.id);
    if (others.some((n) => n.name.toLowerCase() === checked.value.name.toLowerCase())) return needsPage(c, cat, { editing: need, form, errors: [NEED_ERROR.taken] });
    const now = deps.now();
    await deps.db.transaction(async (tx) => {
      if ((await changeNeed(tx, need.id, checked.value)).kind !== 'ok') return;
      await audit(
        tx,
        { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'need.changed', target: `category:${cat.id}`, detail: { need: need.id, from: [need.name, need.phrase], to: [checked.value.name, checked.value.phrase] } },
        now,
      );
      await changedIn(tx, cat.id, now);
    });
    return needsDone(c, cat, 'changed');
  });

  r.post('/needs/:id/up', only, async (c) => {
    const deps = c.var.deps;
    const found = await needAndCategory(c);
    if (!found) return notFound(c);
    const now = deps.now();
    await deps.db.transaction(async (tx) => {
      if (!(await moveNeedUp(tx, found.need.id))) return;
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'need.moved', target: `category:${found.cat.id}`, detail: { need: found.need.id } }, now);
      await changedIn(tx, found.cat.id, now);
    });
    return needsDone(c, found.cat, 'moved');
  });

  r.post('/needs/:id/delete', only, async (c) => {
    const deps = c.var.deps;
    const found = await needAndCategory(c);
    if (!found) return notFound(c);
    const { need, cat } = found;
    const now = deps.now();
    const deleted = await deps.db.transaction(async (tx) => {
      // Reviewers' answers are counted inside the transaction, just before the delete that checks promises itself.
      const answers = await needAnswerCounts(tx, categoryListingIds(tx, cat.id), [need.id]);
      if ((answers.get(need.id) ?? 0) > 0) return false;
      if (!(await deleteNeed(tx, need.id))) return false;
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'need.deleted', target: `category:${cat.id}`, detail: { need: need.id, name: need.name, slug: need.slug } }, now);
      await changedIn(tx, cat.id, now);
      return true;
    });
    return needsDone(c, cat, deleted ? 'deleted' : 'used');
  });

  return r;
}
