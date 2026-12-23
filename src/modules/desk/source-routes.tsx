/** Review sources (Z07). Trust leads and admins read it; only a trust lead corrects a review's source. */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { auditPage } from '../../platform/store';
import { renderDesk } from '../../views/desk';
import { reviewSources } from '../insights';
import { checkSourceFix, correctSource, type SourceFixForm } from '../reviews';
import { namesOf, requireStaff } from '../staff';
import { shell, SOURCE_FIXERS, SOURCE_VIEW } from './shell';
import { type Correction, ReviewSourcesPage } from './source-views';

const DONE: Record<string, string> = {
  fixed: 'Source corrected. The product’s numbers and pages update with it.',
  same: 'That review already has that source, so nothing changed.',
};

const EMPTY: SourceFixForm = { review: '', to: '', reason: '' };

async function corrections(c: Ctx): Promise<Correction[]> {
  const rows = await auditPage(c.var.deps.db, { who: 'staff', prefixes: ['review.source_corrected'], since: null, before: null, limit: 10 });
  const names = await namesOf(c.var.deps, [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))]);
  return rows.map((r) => {
    const d = (r.detail ?? {}) as Record<string, unknown>;
    const text = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : '');
    return { at: r.at, by: names.get(r.actorId ?? '') ?? 'Removed staff member', review: r.target ?? '', from: text('from'), to: text('to'), reason: text('reason') };
  });
}

export function sourceRoutes() {
  const r = new Hono<AppEnv>();

  const page = async (c: Ctx, form: SourceFixForm, errors: FieldError[]) => {
    const [d, list] = await Promise.all([reviewSources(c.var.deps), corrections(c)]);
    const role = c.var.staff!.role;
    const canFix = !!role && SOURCE_FIXERS.includes(role);
    return renderDesk(
      c,
      'Review sources',
      <ReviewSourcesPage d={d} siteUrl={c.var.deps.config.siteUrl} canFix={canFix} csrf={csrfToken(c)} corrections={list} form={form} errors={errors} done={DONE[c.req.query('done') ?? '']} />,
      { shell: await shell(c, '/review-sources'), status: errors.length ? 422 : 200 },
    );
  };

  r.get('/review-sources', requireStaff(SOURCE_VIEW), (c) => page(c, EMPTY, []));

  r.post('/review-sources/correct', requireStaff(SOURCE_FIXERS), async (c) => {
    const b = await c.req.parseBody();
    const form: SourceFixForm = { review: str(b, 'review', 40), to: str(b, 'to', 20), reason: str(b, 'reason', 2000) };
    const v = checkSourceFix(form);
    if (!v.ok) return page(c, form, v.errors);
    const out = await correctSource(c.var.deps, c.var.staff!.memberId, v.value.publicId, v.value.to, v.value.reason);
    if (out === 'missing') return page(c, form, [{ field: 'review', message: 'No published review has that ID.' }]);
    return c.redirect(`/review-sources?done=${out === 'ok' ? 'fixed' : 'same'}#correct`, 303);
  });

  return r;
}
