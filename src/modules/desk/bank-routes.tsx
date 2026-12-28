/** The question bank (K11): one person asks for a change to the review form's extra questions, another approves it. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { allCategories, type CategoryRow } from '../catalog';
import { approveChange, askChange, type AskResult, type BankQuestion, bankQuestions, changesWaiting, closeChange, lastBankChange, questionAnswerCounts } from '../reviews';
import { namesOf, requireStaff } from '../staff';
import { type BankForm, BankPage } from './bank-views';
import { QUESTION_BANK, shell } from './shell';

const DONE: Record<string, { text: string; ok: boolean }> = {
  asked: { text: 'Sent for approval. The form stays as it is until someone else on the desk approves.', ok: true },
  approved: { text: 'Approved. New reviews follow it from now on.', ok: true },
  closed: { text: 'Closed. Nothing on the form changed.', ok: true },
  same: { text: 'You asked for this one, so someone else approves it.', ok: false },
  full: { text: 'Not approved: a review would ask more than 4 extra questions. Turn one off first.', ok: false },
  taken: { text: 'Not approved: a question with those words is already on the form.', ok: false },
  waiting: { text: 'That question already has a change waiting. Decide it first.', ok: false },
  gone: { text: 'Someone already changed that one.', ok: false },
};

const BLANK: BankForm = { text: '', kind: '', place: '', why: '' };
const REF = ':ref{QB-[0-9A-Z]{6}}';

export function bankRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(QUESTION_BANK);

  /** The category in the address: null for every category, undefined when there is none by that name. */
  const scopeOf = async (c: Ctx): Promise<{ cats: CategoryRow[]; cat: CategoryRow | null | undefined }> => {
    const cats = await allCategories(c.var.deps.db);
    const slug = c.req.query('category') || 'all';
    return { cats, cat: slug === 'all' ? null : cats.find((x) => x.slug === slug) };
  };

  async function page(c: Ctx, scope: { cats: CategoryRow[]; cat: CategoryRow | null }, o: { editing?: BankQuestion; form?: BankForm; errors?: FieldError[] } = {}) {
    const deps = c.var.deps;
    const me = c.var.staff!.memberId;
    const [questions, waiting, last] = await Promise.all([bankQuestions(deps.db, scope.cat?.id ?? null), changesWaiting(deps.db), lastBankChange(deps.db)]);
    const editId = c.req.query('edit');
    const found = o.editing ?? questions.find((q) => q.id === editId && q.categoryId === (scope.cat?.id ?? null));
    const editing = found && !waiting.some((w) => w.questionId === found.id) ? found : null;
    const [answers, names, words] = await Promise.all([
      questionAnswerCounts(deps.db, questions.map((q) => q.id)),
      namesOf(deps, [...new Set([...waiting.map((w) => w.askedBy), ...(last ? [last.askedBy, last.decidedBy!] : [])])]),
      Promise.all([...new Set(waiting.map((w) => w.categoryId))].map((id) => bankQuestions(deps.db, id))),
    ]);
    const today = new Map(words.flat().map((q) => [q.id, q.text]));
    const catName = new Map(scope.cats.map((x) => [x.id, x.name]));
    const who = (id: string) => (id === me ? 'you' : (names.get(id) ?? 'a former colleague'));
    const place = editing ? questions.filter((q) => q.state === 'live' && q.categoryId === editing.categoryId).findIndex((q) => q.id === editing.id) + 1 : 0;
    return renderDesk(
      c,
      'Question bank',
      <BankPage
        categories={scope.cats}
        category={scope.cat}
        questions={questions}
        answers={answers}
        waiting={waiting.map((w) => ({
          w,
          by: who(w.askedBy),
          mine: w.askedBy === me,
          now: w.questionId ? (today.get(w.questionId) ?? null) : null,
          scope: w.categoryId ? (catName.get(w.categoryId) ?? 'A removed category') : 'Every category',
        }))}
        editing={editing}
        form={o.form ?? (editing ? { ...BLANK, text: editing.text, place: String(place) } : BLANK)}
        errors={o.errors ?? []}
        last={last ? { at: last.decidedAt!, by: who(last.askedBy), approver: who(last.decidedBy!) } : null}
        done={o.errors?.length ? undefined : DONE[c.req.query('done') ?? '']}
        csrf={csrfToken(c)}
      />,
      { shell: await shell(c, '/question-bank'), status: o.errors?.length ? 422 : 200 },
    );
  }

  const readForm = async (c: Ctx): Promise<{ form: BankForm; go: string }> => {
    const b = await c.req.parseBody();
    return { form: { text: str(b, 'text', 200), kind: str(b, 'kind', 10), place: str(b, 'place', 3), why: str(b, 'why', 1200) }, go: str(b, 'go', 10) };
  };
  const back = (c: Ctx, cat: CategoryRow | null, done: string, ref = '') => c.redirect(`/question-bank?category=${cat?.slug ?? 'all'}&done=${done}${ref ? `#${ref}` : ''}`, 303);
  const answer = (c: Ctx, scope: { cats: CategoryRow[]; cat: CategoryRow | null }, res: AskResult, o: { editing?: BankQuestion; form: BankForm }) =>
    res.kind === 'invalid' ? page(c, scope, { ...o, errors: res.errors }) : res.kind === 'ok' ? back(c, scope.cat, 'asked', res.ref) : back(c, scope.cat, res.kind);

  r.get('/question-bank', only, async (c) => {
    const { cats, cat } = await scopeOf(c);
    return cat === undefined ? notFound(c) : page(c, { cats, cat });
  });

  r.post('/question-bank', only, async (c) => {
    const { cats, cat } = await scopeOf(c);
    if (cat === undefined) return notFound(c);
    const { form } = await readForm(c);
    const kind = form.kind === 'stars' || form.kind === 'thumbs' ? form.kind : null;
    const res = await askChange(c.var.deps, c.var.staff!.memberId, { what: 'add', categoryId: cat?.id ?? null, kind, text: form.text, why: form.why });
    return answer(c, { cats, cat }, res, { form });
  });

  r.post('/question-bank/questions/:id', only, async (c) => {
    const { cats, cat } = await scopeOf(c);
    if (cat === undefined) return notFound(c);
    const editing = (await bankQuestions(c.var.deps.db, cat?.id ?? null)).find((q) => q.id === c.req.param('id') && q.categoryId === (cat?.id ?? null));
    if (!editing) return back(c, cat, 'gone');
    const { form: sent, go } = await readForm(c);
    const by = c.var.staff!.memberId;
    if (go === 'on' || go === 'off') {
      const res = await askChange(c.var.deps, by, { what: go, questionId: editing.id, why: sent.why });
      return answer(c, { cats, cat }, res, { editing, form: { ...sent, text: sent.text || editing.text, place: sent.place || '1' } });
    }
    // A question alone in its category has one place, and the form doesn't ask for it.
    const form = { ...sent, place: sent.place || '1' };
    const res = await askChange(c.var.deps, by, { what: 'change', questionId: editing.id, text: form.text, place: Number(form.place), why: form.why });
    return answer(c, { cats, cat }, res, { editing, form });
  });

  r.post(`/question-bank/changes/${REF}/approve`, only, async (c) => {
    const res = await approveChange(c.var.deps, c.var.staff!.memberId, c.req.param('ref'));
    return c.redirect(`/question-bank?done=${res}`, 303);
  });

  r.post(`/question-bank/changes/${REF}/close`, only, async (c) => {
    const ok = await closeChange(c.var.deps, c.var.staff!.memberId, c.req.param('ref'));
    return c.redirect(`/question-bank?done=${ok ? 'closed' : 'gone'}`, 303);
  });

  return r;
}
