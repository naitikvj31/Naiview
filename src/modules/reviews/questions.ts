/**
 * The question bank (section 55, K11): extra questions staff add to the review form. One person asks for a change and
 * another approves it. A question's words never change once approved: new words are a new version, and the old one closes.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit } from '../../platform/store';
import { allNeeds } from '../catalog';
import { PARTS } from './domain';
import { BANK, type ChangeKind, checkQuestionText, checkWhy, type ExtraAnswer, type ExtraQuestion, hasRoom, meets, type QuestionKind, sameWords, tidyLine } from './question-rules';
import { formQuestions, questionChanges, reviews } from './tables';

export type BankQuestion = typeof formQuestions.$inferSelect;
export type BankChange = typeof questionChanges.$inferSelect;

/** Questions for every category first, then the category's own, each in the order staff set. */
const ORDER = [sql`${formQuestions.categoryId} is not null`, asc(formQuestions.sort), asc(formQuestions.createdAt)];
const ASKED = { id: formQuestions.id, text: formQuestions.text, kind: formQuestions.kind };
const askedIn = (categoryId: string) => and(eq(formQuestions.state, 'live'), or(isNull(formQuestions.categoryId), eq(formQuestions.categoryId, categoryId)));

/** The extra questions a new review in this category meets. */
export const liveQuestions = (db: Db, categoryId: string): Promise<ExtraQuestion[]> => db.select(ASKED).from(formQuestions).where(askedIn(categoryId)).orderBy(...ORDER);

/** For a review sent back: the questions it answered, in the words it answered, then any newer ones it never met. */
export async function questionsToFix(db: Db, categoryId: string, answers: readonly ExtraAnswer[]): Promise<ExtraQuestion[]> {
  if (!answers.length) return liveQuestions(db, categoryId);
  const [live, old] = await Promise.all([
    db.select({ ...ASKED, family: formQuestions.family }).from(formQuestions).where(askedIn(categoryId)).orderBy(...ORDER),
    db.select({ family: formQuestions.family }).from(formQuestions).where(inArray(formQuestions.id, answers.map((a) => a.id))),
  ]);
  const met = new Set(old.map((q) => q.family));
  return [...answers.map(({ id, text, kind }) => ({ id, text, kind })), ...live.filter((q) => !met.has(q.family)).map(({ id, text, kind }) => ({ id, text, kind }))];
}

/** The words of these questions, whatever became of them since. */
export async function questionWords(db: Db, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  return new Map((await db.select({ id: formQuestions.id, text: formQuestions.text }).from(formQuestions).where(inArray(formQuestions.id, ids))).map((q) => [q.id, q.text]));
}

// ---- On the desk --------------------------------------------------------------------------------------

/** What a scope shows: live and off questions, those for every category first. `null` is every category. */
export const bankQuestions = (db: Db, categoryId: string | null): Promise<BankQuestion[]> =>
  db
    .select()
    .from(formQuestions)
    .where(and(inArray(formQuestions.state, ['live', 'off']), categoryId ? or(isNull(formQuestions.categoryId), eq(formQuestions.categoryId, categoryId)) : isNull(formQuestions.categoryId)))
    .orderBy(...ORDER);

/** How many reviews, in any state, answered each question. */
export async function questionAnswerCounts(db: Db, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const cols = Object.fromEntries(ids.map((id, i) => [`q${i}`, sql<number>`count(*) filter (where ${reviews.extraAnswers} @> ${JSON.stringify([{ id }])}::jsonb)`.mapWith(Number)]));
  // The same words as reviews_extra_idx, so only reviews that answered something are read.
  const [row] = await db.select(cols).from(reviews).where(sql`${reviews.extraAnswers} <> '[]'::jsonb`);
  return new Map(ids.map((id, i) => [id, row?.[`q${i}`] ?? 0]));
}

export const changesWaiting = (db: Db): Promise<BankChange[]> => db.select().from(questionChanges).where(eq(questionChanges.status, 'waiting')).orderBy(asc(questionChanges.askedAt));

export async function lastBankChange(db: Db): Promise<BankChange | null> {
  const [row] = await db.select().from(questionChanges).where(eq(questionChanges.status, 'approved')).orderBy(desc(questionChanges.decidedAt)).limit(1);
  return row ?? null;
}

/** One writer at a time: the limit and the order depend on every question at once. */
const lockBank = (tx: Db) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('question-bank'))`);

interface Asked {
  categoryId: string | null;
  text: string;
}

const FULL: FieldError = { field: 'text', message: `A review would ask more than ${BANK.perReview} extra questions, the most we allow. Turn one off first.` };
const taken = (text: string): FieldError => ({ field: 'text', message: `“${text}” is already on the form.` });

/** Why this question can't join the ones asked, if it can't. */
function clash(others: readonly Asked[], q: Asked, joins: boolean): FieldError | null {
  if (others.some((o) => meets(o.categoryId, q.categoryId) && sameWords(o.text, q.text))) return taken(q.text);
  return joins && !hasRoom(others, q.categoryId) ? FULL : null;
}

const liveNow = (tx: Db) => tx.select().from(formQuestions).where(eq(formQuestions.state, 'live')).orderBy(...ORDER);

export type AskInput =
  | { what: 'add'; categoryId: string | null; kind: QuestionKind | null; text: string; why: string }
  | { what: 'change'; questionId: string; text: string; place: number; why: string }
  | { what: 'on' | 'off'; questionId: string; why: string };

export type AskResult = { kind: 'ok'; ref: string } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'waiting' } | { kind: 'gone' };

/** One person asks. Nothing on the form changes until another approves. */
export async function askChange(deps: Deps, staffId: string, input: AskInput): Promise<AskResult> {
  const now = deps.now();
  const needs = input.what === 'on' || input.what === 'off' ? [] : await allNeeds(deps.db);
  return deps.db.transaction(async (tx): Promise<AskResult> => {
    await lockBank(tx);
    const [live, waiting] = await Promise.all([liveNow(tx), changesWaiting(tx)]);
    const [q] = input.what === 'add' ? [] : await tx.select().from(formQuestions).where(eq(formQuestions.id, input.questionId)).limit(1);
    if (input.what !== 'add') {
      if (!q || q.state !== (input.what === 'on' ? 'off' : 'live')) return { kind: 'gone' };
      if (waiting.some((w) => w.questionId === q.id)) return { kind: 'waiting' };
    }
    const errors = [...('text' in input ? checkQuestionText(input.text) : []), ...checkWhy(input.why)];
    const text = 'text' in input ? tidyLine(input.text) : q!.text;
    const kind = input.what === 'add' ? input.kind : q!.kind;
    const categoryId = input.what === 'add' ? input.categoryId : q!.categoryId;
    if (!kind) errors.unshift({ field: 'kind', message: 'Choose how people answer it.' });
    let place: number | null = null;
    if (input.what === 'change') {
      const scope = live.filter((x) => x.categoryId === categoryId);
      if (!(Number.isInteger(input.place) && input.place >= 1 && input.place <= scope.length)) errors.push({ field: 'place', message: 'Choose its place from the list.' });
      else if (scope[input.place - 1]?.id !== q!.id) place = input.place;
      if (!errors.length && place === null && text === q!.text) errors.push({ field: 'text', message: 'Nothing has changed yet. Change the words or the place, then send.' });
    }
    if (input.what !== 'off' && !errors.some((e) => e.field === 'text')) {
      const fixed = [...PARTS.map(([, label]) => label), ...needs.filter((n) => meets(n.categoryId, categoryId)).map((n) => n.name)];
      const others = live.filter((x) => x.id !== q?.id);
      // What others have asked for counts too, so two people can't both ask for the last place.
      const joining = waiting.filter((w) => w.what === 'add' || w.what === 'on');
      const renamed = waiting.filter((w) => w.what === 'change');
      const problem =
        input.what === 'on' || text === q?.text ? null : fixed.some((f) => sameWords(f, text)) ? taken(text) : null;
      const found = problem ?? clash([...others, ...joining, ...renamed], { categoryId, text }, false) ?? (input.what === 'change' ? null : clash([...others, ...joining], { categoryId, text }, true));
      if (found) errors.push(found);
    }
    if (errors.length || !kind) return { kind: 'invalid', errors };
    const ref = `QB-${randomId(6).toUpperCase()}`;
    await tx.insert(questionChanges).values({
      id: uuidv7(now.getTime()), ref, what: input.what, questionId: q?.id ?? null, categoryId, kind, text, place, reason: tidyLine(input.why), status: 'waiting', askedBy: staffId, askedAt: now,
    });
    await log(tx, staffId, ref, 'asked', { what: input.what, text, ...(categoryId ? { categoryId } : {}) }, now);
    return { kind: 'ok', ref };
  });
}

const log = (tx: Db, staffId: string, ref: string, did: string, detail: Record<string, unknown>, now: Date) =>
  audit(tx, { actorId: staffId, actorKind: 'staff', action: `review.question_${did}`, target: `question:${ref}`, detail }, now);

export type DecideResult = 'approved' | 'same' | 'full' | 'taken' | 'gone';

/** A second person approves, and the form asks it from then on. The limit is checked again: others may have gone live since. */
export async function approveChange(deps: Deps, staffId: string, ref: string): Promise<DecideResult> {
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<DecideResult> => {
    await lockBank(tx);
    const [w] = await tx.select().from(questionChanges).where(eq(questionChanges.ref, ref)).limit(1).for('update');
    if (w?.status !== 'waiting') return 'gone';
    if (w.askedBy === staffId) return 'same';
    const live = await liveNow(tx);
    const [q] = w.questionId ? await tx.select().from(formQuestions).where(eq(formQuestions.id, w.questionId)).limit(1).for('update') : [];
    if (w.what !== 'add' && q?.state !== (w.what === 'on' ? 'off' : 'live')) return 'gone';
    if (w.what !== 'off') {
      const problem = clash(live.filter((x) => x.id !== q?.id), w, w.what !== 'change');
      if (problem) return problem === FULL ? 'full' : 'taken';
    }
    await tx.update(questionChanges).set({ status: 'approved', decidedBy: staffId, decidedAt: now }).where(eq(questionChanges.id, w.id));
    const last = Math.max(0, ...live.filter((x) => x.categoryId === w.categoryId).map((x) => x.sort)) + 1;
    let id = q?.id ?? '';
    if (w.what === 'off' || w.what === 'on') {
      await tx.update(formQuestions).set(w.what === 'off' ? { state: 'off' } : { state: 'live', sort: last }).where(eq(formQuestions.id, id));
    } else if (!q || q.text !== w.text) {
      id = uuidv7(now.getTime());
      if (q) await tx.update(formQuestions).set({ state: 'replaced' }).where(eq(formQuestions.id, q.id));
      await tx.insert(formQuestions).values({
        id, family: q?.family ?? id, version: (q?.version ?? 0) + 1, categoryId: w.categoryId, kind: w.kind, text: w.text, state: 'live', sort: q?.sort ?? last, changeId: w.id, createdAt: now,
      });
    }
    if (w.place) await putAt(tx, w.categoryId, id, w.place);
    await log(tx, staffId, ref, 'approved', { what: w.what, text: w.text, ...(q && q.text !== w.text ? { was: q.text } : {}) }, now);
    return 'approved';
  });
}

async function putAt(tx: Db, categoryId: string | null, id: string, place: number): Promise<void> {
  const scope = (await liveNow(tx)).filter((x) => x.categoryId === categoryId);
  const ids = scope.map((x) => x.id).filter((x) => x !== id);
  ids.splice(place - 1, 0, id);
  for (const [i, x] of ids.entries()) await tx.update(formQuestions).set({ sort: i + 1 }).where(eq(formQuestions.id, x));
}

/** The one who asked withdraws it, or a second person turns it down. Nothing on the form changes. */
export async function closeChange(deps: Deps, staffId: string, ref: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [w] = await tx.select().from(questionChanges).where(eq(questionChanges.ref, ref)).limit(1).for('update');
    if (w?.status !== 'waiting') return false;
    await tx.update(questionChanges).set({ status: 'closed', decidedBy: staffId, decidedAt: now }).where(eq(questionChanges.id, w.id));
    await log(tx, staffId, ref, 'closed', { what: w.what, text: w.text }, now);
    return true;
  });
}

const WHAT: Record<ChangeKind, string> = { add: 'Add', change: 'Change', on: 'Turn on', off: 'Turn off' };
export const changeWhat = (w: Pick<BankChange, 'what' | 'text'>): string => `${WHAT[w.what]} “${w.text}”`;
