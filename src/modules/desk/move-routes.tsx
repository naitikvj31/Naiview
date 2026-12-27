/** Moving a review to the right product (C17). Only a trust lead does it. */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { auditPage } from '../../platform/store';
import { renderDesk } from '../../views/desk';
import { checkMove, type MoveForm, moveReview } from '../reviews';
import { namesOf, requireStaff } from '../staff';
import { type Move, ReviewMovesPage } from './move-views';
import { shell, SOURCE_FIXERS } from './shell';

const EMPTY: MoveForm = { review: '', to: '', reason: '' };

const REFUSED: Record<string, FieldError> = {
  missing: { field: 'review', message: 'No published review has that ID.' },
  'no-product': { field: 'to', message: 'No product page has that address.' },
  same: { field: 'to', message: 'The review is already on that product.' },
  'other-company': { field: 'to', message: 'That product is another company’s. A review moves only between one company’s products.' },
  already: { field: 'to', message: 'The reviewer already has a review of that product, so this one can’t go there.' },
};

async function moves(c: Ctx): Promise<Move[]> {
  const rows = await auditPage(c.var.deps.db, { who: 'staff', prefixes: ['review.moved'], since: null, before: null, limit: 10 });
  const names = await namesOf(c.var.deps, [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))]);
  return rows.map((r) => {
    const d = (r.detail ?? {}) as Record<string, unknown>;
    const text = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : '');
    return { at: r.at, by: names.get(r.actorId ?? '') ?? 'Removed staff member', review: r.target ?? '', from: text('from'), to: text('to'), reason: text('reason') };
  });
}

export function moveRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SOURCE_FIXERS);

  const page = async (c: Ctx, form: MoveForm, errors: FieldError[]) =>
    renderDesk(c, 'Move a review', <ReviewMovesPage csrf={csrfToken(c)} form={form} errors={errors} moves={await moves(c)} done={c.req.query('done') === 'moved' ? 'Review moved. The reviewer has an email, and both products’ numbers update.' : undefined} />, {
      shell: await shell(c, '/review-moves'),
      status: errors.length ? 422 : 200,
    });

  r.get('/review-moves', only, (c) => page(c, EMPTY, []));

  r.post('/review-moves', only, async (c) => {
    const b = await c.req.parseBody();
    const form: MoveForm = { review: str(b, 'review', 40), to: str(b, 'to', 200), reason: str(b, 'reason', 2000) };
    const v = checkMove(form);
    if (!v.ok) return page(c, form, v.errors);
    const out = await moveReview(c.var.deps, c.var.staff!.memberId, v.value);
    if (out !== 'ok') return page(c, form, [REFUSED[out]!]);
    return c.redirect('/review-moves?done=moved#move', 303);
  });

  return r;
}
