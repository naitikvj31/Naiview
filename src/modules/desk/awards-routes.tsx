/** Award season (W07) on the desk: build the draft, hold a product, a second person approves, take an award away. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, EDGE_TAG } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit } from '../../platform/store';
import { charCount, toCsv } from '../../platform/text';
import { notFound } from '../../views/errors';
import { renderDesk } from '../../views/desk';
import { approveDraft, AWARD_KINDS, AWARDS, type AwardKind, buildDraft, deskSeason, holdProduct, removeWin } from '../discovery';
import { namesOf, requireStaff } from '../staff';
import { type AwardForms, AwardSeasonPage, RESULT, resultNote, scoreText } from './awards-views';
import { REASON } from './people-views';
import { AWARDS_RUN, shell } from './shell';

const DONE: Record<string, string> = {
  built: 'Draft built. A second person approves it.',
  approved: 'Winners list approved. Each award shows from the announcement.',
  held: 'Product held. The draft was built again, so a second person approves it.',
  released: 'Product let back in. The draft was built again, so a second person approves it.',
  removed: 'Award taken away. Its check page says so now.',
};

const REFUSED: Record<string, string> = {
  early: 'Reviews still count for this season. Build the draft after the cut-off.',
  approved: 'This season’s list is approved and can’t change.',
  same_person: 'You built this list, so a second person approves it.',
  none: 'There’s no draft to approve yet.',
};

function reasonOf(raw: string, optional: boolean): { ok: true; reason: string | null } | { ok: false; error: string } {
  const reason = raw.trim().replace(/\s+/g, ' ');
  if (!reason && optional) return { ok: true, reason: null };
  const n = charCount(reason);
  if (n < REASON.min) return { ok: false, error: `Write a reason of at least ${REASON.min} characters.` };
  if (n > REASON.max) return { ok: false, error: `Keep the reason under ${REASON.max} characters.` };
  return { ok: true, reason };
}

async function page(c: Ctx, forms: AwardForms = { form: '' }, status: 200 | 422 = 200) {
  const deps = c.var.deps;
  const d = await deskSeason(deps);
  const ids = [d.row?.builtBy, d.row?.approvedBy, ...d.holds.map((h) => h.by)].filter((x): x is string => !!x);
  const kind = (AWARD_KINDS as string[]).includes(c.req.query('award') ?? '') ? (c.req.query('award') as AwardKind) : 'top_rated';
  return renderDesk(
    c,
    `Award season ${d.season.label}`,
    <AwardSeasonPage
      d={d}
      me={c.var.staff!.memberId}
      names={await namesOf(deps, [...new Set(ids)])}
      category={c.req.query('category') ?? ''}
      kind={kind}
      now={deps.now()}
      csrf={csrfToken(c)}
      forms={forms}
      done={DONE[c.req.query('done') ?? '']}
      refused={REFUSED[c.req.query('refused') ?? '']}
    />,
    { shell: await shell(c, '/awards'), status },
  );
}

export function awardRoutes() {
  const r = new Hono<AppEnv>();
  const run = requireStaff(AWARDS_RUN);

  r.get('/awards', run, (c) => page(c));

  // The whole draft, still under embargo: staff only, never cached, and each download logged.
  r.get('/awards.csv', run, async (c) => {
    const deps = c.var.deps;
    const now = deps.now();
    const d = await deskSeason(deps);
    if (!d.row) return notFound(c);
    const lines = d.row.lines;
    const cats = new Map(d.categories.map((x) => [x.id, x.name]));
    await audit(deps.db, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'awards.exported', target: `season:${d.season.id}`, detail: { rows: lines.length } }, now);
    const csv = toCsv([
      ['Season', 'Category', 'Award', 'Product', 'Score', 'Verified reviews', 'Rank', 'Result', 'Note'],
      ...lines.map((l) => [d.season.label, cats.get(l.categoryId) ?? '', AWARDS[l.kind].name, l.name, scoreText(l.kind, l.value), l.count, l.rank ?? '', RESULT[l.result][0], resultNote(l)]),
    ]);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="naiview-awards-${d.season.id}.csv"`);
    c.header('Cache-Control', 'private, no-store');
    return c.body(csv);
  });

  r.post('/awards/build', run, async (c) => {
    const res = await buildDraft(c.var.deps, c.var.staff!.memberId);
    return c.redirect(res === 'built' ? '/awards?done=built' : `/awards?refused=${res}`, 303);
  });

  r.post('/awards/approve', run, async (c) => {
    const res = await approveDraft(c.var.deps, c.var.staff!.memberId);
    if (res === 'approved') await c.var.deps.edge.purge([EDGE_TAG.awards]);
    return c.redirect(res === 'approved' ? '/awards?done=approved' : `/awards?refused=${res === 'already' ? 'approved' : res}`, 303);
  });

  r.post('/awards/hold', run, async (c) => {
    const body = await c.req.parseBody();
    const product = str(body, 'product', 120).trim().toLowerCase();
    const raw = str(body, 'reason', REASON.max * 2);
    const forms: AwardForms = { form: 'hold', product, reason: raw };
    if (!/^[a-z0-9-]{1,120}$/.test(product)) return page(c, { ...forms, field: 'product', error: 'Write the product’s address, such as patang-crm.' }, 422);
    const checked = reasonOf(raw, true);
    if (!checked.ok) return page(c, { ...forms, field: 'reason', error: checked.error }, 422);
    const res = await holdProduct(c.var.deps, c.var.staff!.memberId, { slug: product, reason: checked.reason });
    if (res === 'no_product') return page(c, { ...forms, field: 'product', error: 'No product has this address.' }, 422);
    if (res === 'approved') return c.redirect('/awards?refused=approved', 303);
    return c.redirect(`/awards?done=${res}`, 303);
  });

  r.post('/awards/remove', run, async (c) => {
    const body = await c.req.parseBody();
    const code = str(body, 'code', 16).trim();
    const raw = str(body, 'reason', REASON.max * 2);
    const forms: AwardForms = { form: 'remove', code, reason: raw };
    const normal = /^b_[0-9a-z]{6}$/i.test(code) ? `b_${code.slice(2).toUpperCase()}` : '';
    if (!normal) return page(c, { ...forms, field: 'code', error: 'Write the badge code, such as b_7K2QXM.' }, 422);
    const checked = reasonOf(raw, false);
    if (!checked.ok || !checked.reason) return page(c, { ...forms, field: 'reason', error: checked.ok ? 'Write a reason.' : checked.error }, 422);
    const done = await removeWin(c.var.deps, c.var.staff!.memberId, { code: normal, reason: checked.reason });
    if (!done) return page(c, { ...forms, field: 'code', error: 'No live award has this code.' }, 422);
    // Every cached copy of the awards page and of the badge picture goes now, not when it would have expired.
    await c.var.deps.edge.purge([EDGE_TAG.awards]);
    return c.redirect('/awards?done=removed', 303);
  });

  return r;
}
