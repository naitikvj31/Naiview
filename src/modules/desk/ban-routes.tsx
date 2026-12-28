/** Bans (B14): a second trust lead approves or sends back another's ask, and a third decides the one appeal. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { approveBan, banByRef, decideBanAppeal, LOCK_APPEAL, sendBackBan } from '../identity';
import { activeWith, namesOf, requireStaff } from '../staff';
import { type BanAnswerForm, BanDeskPage } from './ban-views';
import { LOCK, shell } from './shell';

const ID = /^[a-z0-9]{8}$/;

const DONE: Record<string, string> = {
  banned: 'Banned. Every session ended, and they have an email with the reason and their appeal link.',
  sent_back: 'Sent back. Nothing changed for them.',
  gone: 'Someone already decided that one.',
};

export function banDeskRoutes() {
  const r = new Hono<AppEnv>();
  const leads = requireStaff(LOCK);

  const page = async (c: Ctx, o: { form?: BanAnswerForm; errors?: FieldError[]; problem?: string } = {}) => {
    const deps = c.var.deps;
    const b = await banByRef(deps.db, c.req.param('id') ?? '');
    if (!b) return notFound(c);
    const names = await namesOf(deps, [b.askedBy, b.decidedBy, b.appealDecidedBy].filter((x): x is string => !!x));
    const errors = o.errors ?? [];
    return renderDesk(
      c,
      `Ban ${b.ref}`,
      <BanDeskPage
        b={b}
        names={names}
        me={c.var.staff!.memberId}
        form={o.form ?? { outcome: '', answer: '' }}
        errors={errors}
        problem={o.problem}
        csrf={csrfToken(c)}
        done={DONE[c.req.query('done') ?? '']}
      />,
      { shell: await shell(c, b.state === 'waiting' ? '/approvals' : '/appeals'), status: errors.length || o.problem ? 422 : 200 },
    );
  };

  r.get('/bans/:id', leads, (c) => page(c));

  r.post('/bans/:id/approve', leads, async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return notFound(c);
    const res = await approveBan(c.var.deps, id, c.var.staff!.memberId, (await activeWith(c.var.deps, LOCK)).map((m) => m.id));
    if (res.kind === 'same-person') return page(c, { problem: 'You asked for this ban, so a trust lead other than you approves it.' });
    if (res.kind === 'refused') return page(c, { problem: res.message });
    return c.redirect(`/bans/${id}?done=${res.kind === 'ok' ? 'banned' : 'gone'}`, 303);
  });

  r.post('/bans/:id/send-back', leads, async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return notFound(c);
    const done = await sendBackBan(c.var.deps, id, c.var.staff!.memberId);
    return c.redirect(`/bans/${id}?done=${done ? 'sent_back' : 'gone'}`, 303);
  });

  r.post('/bans/:id/decide', leads, async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return notFound(c);
    const body = await c.req.parseBody();
    const form: BanAnswerForm = { outcome: str(body, 'outcome', 10), answer: str(body, 'answer', LOCK_APPEAL.answerMax * 4) };
    const res = await decideBanAppeal(c.var.deps, { publicId: id, by: c.var.staff!.memberId, ...form });
    if (res.kind === 'invalid') return page(c, { form, errors: res.errors });
    if (res.kind === 'own') return page(c, { form, problem: 'You asked for or approved this ban, so a trust lead with no part in it decides the appeal.' });
    return c.redirect(`/appeals?done=${res.kind === 'ok' ? 'decided' : 'gone'}`, 303);
  });

  return r;
}
